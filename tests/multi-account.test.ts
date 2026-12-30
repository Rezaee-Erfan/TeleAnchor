import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  getMemberAccountsMinimal,
  memberHasAccountAccess,
  migrateLegacySingleAccountIfNeeded,
  toAccountMemberView,
  toAccountOwnerView,
} from '../src/services/db.ts';
import type { TelegramAccountRecord } from '../src/types.ts';

/**
 * Minimal in-memory D1 mock supporting the SQL queries used by db.ts
 * for unit testing multi-account migration and member scoping.
 */
function createMockD1() {
  const appConfig = new Map<string, string>();
  const telegramAccounts = new Map<string, TelegramAccountRecord>();
  const members = new Map<string, { id: string; name: string }>();
  const memberAccounts = new Set<string>(); // `${member_id}|${account_id}`

  function makeStmt(sql: string, bindings: unknown[] = []) {
    const normalized = sql.replace(/\s+/g, ' ').trim();
    return {
      bind(...args: unknown[]) {
        return makeStmt(sql, args);
      },
      async first<T = unknown>(): Promise<T | null> {
        if (normalized.startsWith('SELECT COUNT(*) as cnt FROM telegram_accounts')) {
          return { cnt: telegramAccounts.size } as T;
        }
        if (normalized.startsWith('SELECT 1 as ok FROM member_accounts WHERE member_id = ? AND account_id = ?')) {
          const [mid, aid] = bindings as [string, string];
          return memberAccounts.has(`${mid}|${aid}`) ? ({ ok: 1 } as T) : null;
        }
        return null;
      },
      async all<T = unknown>(): Promise<{ results: T[] }> {
        if (normalized.startsWith('SELECT key, value FROM app_config WHERE key IN')) {
          const results: Array<{ key: string; value: string }> = [];
          for (const k of bindings as string[]) {
            if (appConfig.has(k)) {
              results.push({ key: k, value: appConfig.get(k)! });
            }
          }
          return { results: results as T[] };
        }
        if (normalized === 'SELECT id FROM members') {
          return {
            results: Array.from(members.values()).map((m) => ({ id: m.id })) as T[],
          };
        }
        if (normalized.includes('FROM telegram_accounts ta INNER JOIN member_accounts ma')) {
          const [mid] = bindings as [string];
          const results: Array<{
            id: string;
            label: string;
            session_status: string;
            session_created_at: string | null;
            created_at: string;
          }> = [];
          for (const acc of telegramAccounts.values()) {
            if (memberAccounts.has(`${mid}|${acc.id}`)) {
              results.push({
                id: acc.id,
                label: acc.label,
                session_status: acc.session_status,
                session_created_at: acc.session_created_at,
                created_at: acc.created_at,
              });
            }
          }
          return { results: results as T[] };
        }
        return { results: [] };
      },
      async run() {
        if (normalized.startsWith('INSERT INTO telegram_accounts')) {
          const [
            id,
            label,
            authStringEnc,
            displayName,
            username,
            maskedPhone,
            userId,
            sessionStatus,
            lastPingAt,
            createdAt,
          ] = bindings as [string, string, string, string, string, string, string, 'active' | 'expired' | 'unlinked', string, string];
          telegramAccounts.set(id, {
            id,
            label,
            api_id_enc: null,
            api_hash_enc: null,
            auth_string_enc: authStringEnc,
            display_name: displayName,
            username,
            masked_phone: maskedPhone,
            user_id: userId,
            session_status: sessionStatus,
            session_created_at: null,
            last_ping_at: lastPingAt,
            last_otp_code_enc: null,
            last_otp_received_at: 0,
            last_otp_fetched_at: 0,
            created_at: createdAt,
          });
          return { success: true, meta: { changes: 1 } };
        }
        if (normalized.startsWith('INSERT OR IGNORE INTO member_accounts')) {
          const [mid, aid] = bindings as [string, string];
          memberAccounts.add(`${mid}|${aid}`);
          return { success: true, meta: { changes: 1 } };
        }
        if (normalized.startsWith(`DELETE FROM app_config WHERE key = '`)) {
          const match = normalized.match(/key = '([^']+)'/);
          if (match) appConfig.delete(match[1]);
          return { success: true, meta: { changes: 1 } };
        }
        return { success: true, meta: { changes: 0 } };
      },
    };
  }

  return {
    appConfig,
    telegramAccounts,
    members,
    memberAccounts,
    db: {
      prepare: (sql: string) => makeStmt(sql),
      async batch(stmts: Array<{ run: () => Promise<unknown> }>) {
        const out = [];
        for (const s of stmts) out.push(await s.run());
        return out;
      },
    } as unknown as D1Database,
  };
}

describe('multi-account migration and scoping', () => {
  it('migrates legacy v1 app_config session to telegram_accounts and links all members', async () => {
    const mock = createMockD1();
    mock.appConfig.set('api_id_enc', 'v1:global-id');
    mock.appConfig.set('api_hash_enc', 'v1:global-hash');
    mock.appConfig.set('auth_string_enc', 'v1:legacy-session');
    mock.appConfig.set('tg_first_name', 'Ali');
    mock.appConfig.set('tg_masked_phone', '+989••••••11');
    mock.appConfig.set('tg_username', 'ali_support');
    mock.appConfig.set('tg_user_id', '42');
    mock.appConfig.set('session_status', 'active');
    mock.appConfig.set('last_otp_code_enc', 'v1:old-otp');

    mock.members.set('m1', { id: 'm1', name: 'Agent 1' });
    mock.members.set('m2', { id: 'm2', name: 'Agent 2' });

    const migrated = await migrateLegacySingleAccountIfNeeded(mock.db);
    assert.equal(migrated, true);
    assert.equal(mock.telegramAccounts.size, 1);

    const [primary] = Array.from(mock.telegramAccounts.values());
    assert.equal(primary.label, 'Primary Account');
    assert.equal(primary.auth_string_enc, 'v1:legacy-session');
    assert.equal(primary.display_name, 'Ali');
    assert.equal(primary.masked_phone, '+989••••••11');
    assert.equal(primary.session_status, 'active');

    // Legacy session & OTP keys removed, global API keys preserved
    assert.equal(mock.appConfig.has('auth_string_enc'), false);
    assert.equal(mock.appConfig.has('last_otp_code_enc'), false);
    assert.equal(mock.appConfig.get('api_id_enc'), 'v1:global-id');
    assert.equal(mock.appConfig.get('api_hash_enc'), 'v1:global-hash');

    // Both existing members are linked
    assert.equal(mock.memberAccounts.has(`m1|${primary.id}`), true);
    assert.equal(mock.memberAccounts.has(`m2|${primary.id}`), true);

    // Running migration a second time is a no-op
    const secondRun = await migrateLegacySingleAccountIfNeeded(mock.db);
    assert.equal(secondRun, false);
  });

  it('enforces least-privilege member account visibility and access checks', async () => {
    const mock = createMockD1();
    mock.telegramAccounts.set('a1', {
      id: 'a1',
      label: 'Support Line',
      api_id_enc: null,
      api_hash_enc: null,
      auth_string_enc: 'enc1',
      display_name: 'Support',
      username: 'secret_user',
      masked_phone: '+141••••••99',
      user_id: '100',
      session_status: 'active',
      session_created_at: null,
      last_ping_at: null,
      last_otp_code_enc: null,
      last_otp_received_at: 0,
      last_otp_fetched_at: 0,
      created_at: '2025-01-01T00:00:00Z',
    });
    mock.telegramAccounts.set('a2', {
      id: 'a2',
      label: 'Executive Backup',
      api_id_enc: 'custom-id',
      api_hash_enc: 'custom-hash',
      auth_string_enc: 'enc2',
      display_name: 'Exec',
      username: 'exec_private',
      masked_phone: '+447••••••88',
      user_id: '200',
      session_status: 'expired',
      session_created_at: null,
      last_ping_at: null,
      last_otp_code_enc: null,
      last_otp_received_at: 0,
      last_otp_fetched_at: 0,
      created_at: '2025-01-01T01:00:00Z',
    });
    mock.memberAccounts.add('m1|a1');

    assert.equal(await memberHasAccountAccess(mock.db, 'm1', 'a1'), true);
    assert.equal(await memberHasAccountAccess(mock.db, 'm1', 'a2'), false);

    const minimal = await getMemberAccountsMinimal(mock.db, 'm1');
    assert.deepEqual(minimal, [
      { id: 'a1', label: 'Support Line', status: 'active', warmupStatus: 'ready' },
    ]);
    assert.equal('maskedPhone' in minimal[0], false);
    assert.equal('username' in minimal[0], false);
    assert.equal('sessionCreatedAt' in minimal[0], false);
    assert.equal('sessionAgeSeconds' in minimal[0], false);
    assert.equal('warmupRemainingSeconds' in minimal[0], false);
    assert.equal('createdAt' in minimal[0], false);

    const ownerView = toAccountOwnerView(mock.telegramAccounts.get('a2')!);
    assert.equal(ownerView.hasCustomApi, true);
    assert.equal(ownerView.sessionStatus, 'expired');
    assert.equal(ownerView.warmupStatus, 'ready');

    const memberView = toAccountMemberView(mock.telegramAccounts.get('a1')!);
    assert.deepEqual(Object.keys(memberView).sort(), [
      'id',
      'label',
      'status',
      'warmupStatus',
    ]);
  });
});
