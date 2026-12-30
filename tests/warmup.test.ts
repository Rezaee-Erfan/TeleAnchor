import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  WARMUP_24H_SECONDS,
  WARMUP_48H_SECONDS,
  computeWarmupStatus,
  toAccountMemberView,
  toAccountOwnerView,
} from '../src/services/db.ts';
import type { TelegramAccountRecord } from '../src/types.ts';

const NOW_MS = Date.parse('2026-12-30T12:00:00.000Z');

function makeRecord(overrides: Partial<TelegramAccountRecord> = {}): TelegramAccountRecord {
  return {
    id: 'acc-1',
    label: 'Primary',
    api_id_enc: null,
    api_hash_enc: null,
    auth_string_enc: 'enc',
    display_name: 'Alice',
    username: 'alice',
    masked_phone: '+141••••••00',
    user_id: '12345',
    session_status: 'active',
    session_created_at: null,
    last_ping_at: null,
    last_otp_code_enc: null,
    last_otp_received_at: 0,
    last_otp_fetched_at: 0,
    created_at: new Date(NOW_MS).toISOString(),
    ...overrides,
  };
}

describe('session warm-up status calculation', () => {
  it('returns warming with accurate remaining seconds for sessions younger than 24h', () => {
    const sixHoursAgo = new Date(NOW_MS - 6 * 3600 * 1000).toISOString();
    const info = computeWarmupStatus(sixHoursAgo, new Date(NOW_MS).toISOString(), NOW_MS);
    assert.equal(info.warmupStatus, 'warming');
    assert.equal(info.sessionAgeSeconds, 6 * 3600);
    assert.equal(info.warmupRemainingSeconds, WARMUP_24H_SECONDS - 6 * 3600);
  });

  it('returns verifying between 24h and 48h (inclusive of 24h, exclusive of 48h)', () => {
    const exactly24h = new Date(NOW_MS - WARMUP_24H_SECONDS * 1000).toISOString();
    const info24 = computeWarmupStatus(exactly24h, new Date(NOW_MS).toISOString(), NOW_MS);
    assert.equal(info24.warmupStatus, 'verifying');
    assert.equal(info24.sessionAgeSeconds, WARMUP_24H_SECONDS);
    assert.equal(info24.warmupRemainingSeconds, 0);

    const justUnder48h = new Date(NOW_MS - (WARMUP_48H_SECONDS - 1) * 1000).toISOString();
    const info47 = computeWarmupStatus(justUnder48h, new Date(NOW_MS).toISOString(), NOW_MS);
    assert.equal(info47.warmupStatus, 'verifying');
    assert.equal(info47.sessionAgeSeconds, WARMUP_48H_SECONDS - 1);
    assert.equal(info47.warmupRemainingSeconds, 0);
  });

  it('returns ready at and beyond 48h', () => {
    const exactly48h = new Date(NOW_MS - WARMUP_48H_SECONDS * 1000).toISOString();
    const info = computeWarmupStatus(exactly48h, new Date(NOW_MS).toISOString(), NOW_MS);
    assert.equal(info.warmupStatus, 'ready');
    assert.equal(info.sessionAgeSeconds, WARMUP_48H_SECONDS);
    assert.equal(info.warmupRemainingSeconds, 0);
  });

  it('prefers real Telegram session_created_at over fresh D1 created_at for imported sessions', () => {
    const tenDaysAgo = new Date(NOW_MS - 10 * 86_400 * 1000).toISOString();
    const freshImport = new Date(NOW_MS - 5 * 60 * 1000).toISOString();
    const record = makeRecord({
      session_created_at: tenDaysAgo,
      created_at: freshImport,
    });

    const ownerView = toAccountOwnerView(record, { nowMs: NOW_MS });
    assert.equal(ownerView.sessionCreatedAt, tenDaysAgo);
    assert.equal(ownerView.warmupStatus, 'ready');
    assert.equal(ownerView.warmupRemainingSeconds, 0);
    assert.equal(ownerView.sessionAgeSeconds, 10 * 86_400);

    const memberView = toAccountMemberView(record, { nowMs: NOW_MS });
    assert.deepEqual(memberView, {
      id: 'acc-1',
      label: 'Primary',
      status: 'active',
      warmupStatus: 'ready',
    });
  });

  it('falls back to D1 created_at when session_created_at is null or invalid', () => {
    const thirtyHoursAgo = new Date(NOW_MS - 30 * 3600 * 1000).toISOString();
    const nullRecord = makeRecord({ session_created_at: null, created_at: thirtyHoursAgo });
    const nullInfo = toAccountOwnerView(nullRecord, { nowMs: NOW_MS });
    assert.equal(nullInfo.sessionCreatedAt, null);
    assert.equal(nullInfo.warmupStatus, 'verifying');
    assert.equal(nullInfo.sessionAgeSeconds, 30 * 3600);

    const invalidInfo = computeWarmupStatus('not-a-date', thirtyHoursAgo, NOW_MS);
    assert.equal(invalidInfo.warmupStatus, 'verifying');
    assert.equal(invalidInfo.sessionAgeSeconds, 30 * 3600);
  });

  it('never leaks timestamps or session metadata in member view', () => {
    const twoHoursAgo = new Date(NOW_MS - 2 * 3600 * 1000).toISOString();
    const memberView = toAccountMemberView(
      makeRecord({ session_created_at: twoHoursAgo, created_at: twoHoursAgo }),
      { nowMs: NOW_MS }
    );
    assert.deepEqual(Object.keys(memberView).sort(), [
      'id',
      'label',
      'status',
      'warmupStatus',
    ]);
    assert.equal(memberView.warmupStatus, 'warming');
  });

  it('computes independent warm-up status for multiple accounts mapped together', () => {
    const threeDaysAgo = new Date(Date.now() - 3 * 86_400 * 1000).toISOString();
    const twoMinutesAgo = new Date(Date.now() - 2 * 60 * 1000).toISOString();
    const accounts = [
      makeRecord({ id: 'old', session_created_at: null, created_at: threeDaysAgo }),
      makeRecord({ id: 'new', session_created_at: twoMinutesAgo, created_at: twoMinutesAgo }),
    ];

    const views = accounts.map((a) => toAccountOwnerView(a));
    assert.equal(views[0].warmupStatus, 'ready');
    assert.equal(views[0].warmupRemainingSeconds, 0);
    assert.ok(views[0].sessionAgeSeconds >= 3 * 86_400 - 5);

    assert.equal(views[1].warmupStatus, 'warming');
    assert.ok(views[1].warmupRemainingSeconds > 86_000);
    assert.ok(views[1].sessionAgeSeconds < 300);
  });
});
