import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { updateAccountSession } from '../src/services/db.ts';
import { checkRateLimit, resetRateLimit } from '../src/services/rate-limit.ts';

describe('audit fix regressions', () => {
  it('clears old custom API credentials when re-linking with global API keys', async () => {
    const captured: { sql: string; bindings: unknown[] }[] = [];
    const mockDb = {
      prepare(sql: string) {
        return {
          bind(...bindings: unknown[]) {
            return {
              async run() {
                captured.push({ sql: sql.replace(/\s+/g, ' ').trim(), bindings });
                return { success: true, meta: { changes: 1 } };
              },
            };
          },
        };
      },
    } as unknown as D1Database;

    await updateAccountSession(mockDb, 'acc-1', {
      label: 'Support',
      apiIdEnc: null,
      apiHashEnc: null,
      authStringEnc: 'v1:new-session',
      meta: { firstName: 'Alice', maskedPhone: '+141••••••00', username: 'alice', userId: '42' },
      sessionCreatedAt: '2026-12-30T00:00:00.000Z',
    });

    assert.equal(captured.length, 1);
    assert.equal(captured[0].sql.includes('COALESCE(?, api_id_enc)'), false);
    assert.equal(captured[0].sql.includes('COALESCE(?, api_hash_enc)'), false);
    assert.equal(captured[0].bindings[1], null);
    assert.equal(captured[0].bindings[2], null);

    captured.length = 0;
    await updateAccountSession(mockDb, 'acc-1', {
      apiIdEnc: null,
      apiHashEnc: null,
      authStringEnc: 'v1:new-session-2',
      meta: { firstName: 'Alice', maskedPhone: '+141••••••00', username: 'alice', userId: '42' },
      sessionCreatedAt: null,
    });
    assert.equal(captured.length, 1);
    assert.equal(captured[0].sql.includes('COALESCE(?, api_id_enc)'), false);
    assert.equal(captured[0].bindings[0], null);
    assert.equal(captured[0].bindings[1], null);
  });

  it('enforces atomic upsert-returning fixed-window rate limits including window reset', async () => {
    const store = new Map<string, { count: number; window_start: number; reset_at: number }>();

    const mockDb = {
      prepare(sql: string) {
        const normalized = sql.replace(/\s+/g, ' ').trim();
        return {
          bind(...bindings: unknown[]) {
            return {
              async first<T>() {
                assert.equal(normalized.includes('ON CONFLICT(bucket) DO UPDATE'), true);
                assert.equal(normalized.includes('RETURNING count, reset_at'), true);
                const [bucket, now, resetAt, limit] = bindings as [string, number, number, number];
                const cur = store.get(bucket);
                let next: { count: number; window_start: number; reset_at: number };
                if (!cur || cur.reset_at <= now) {
                  next = { count: 1, window_start: now, reset_at: resetAt };
                } else {
                  next = {
                    count: cur.count > limit ? cur.count : cur.count + 1,
                    window_start: cur.window_start,
                    reset_at: cur.reset_at,
                  };
                }
                store.set(bucket, next);
                return { count: next.count, reset_at: next.reset_at } as T;
              },
              async run() {
                if (normalized.startsWith('DELETE FROM rate_limits WHERE bucket = ?')) {
                  store.delete(bindings[0] as string);
                }
                return { success: true, meta: { changes: 1 } };
              },
            };
          },
        };
      },
    } as unknown as D1Database;

    const r1 = await checkRateLimit(mockDb, 'login:1.2.3.4', 2, 60_000);
    assert.equal(r1.allowed, true);
    assert.equal(r1.remaining, 1);

    const r2 = await checkRateLimit(mockDb, 'login:1.2.3.4', 2, 60_000);
    assert.equal(r2.allowed, true);
    assert.equal(r2.remaining, 0);

    const r3 = await checkRateLimit(mockDb, 'login:1.2.3.4', 2, 60_000);
    assert.equal(r3.allowed, false);
    assert.equal(r3.remaining, 0);
    assert.ok(r3.retryAfterSeconds > 0 && r3.retryAfterSeconds <= 60);

    await resetRateLimit(mockDb, 'login:1.2.3.4');
    const r4 = await checkRateLimit(mockDb, 'login:1.2.3.4', 2, 60_000);
    assert.equal(r4.allowed, true);
    assert.equal(r4.remaining, 1);
  });
});
