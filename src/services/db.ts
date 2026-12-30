import type {
  ActorType,
  AuditAction,
  AuditLogRecord,
  AuditStatus,
  Env,
  MemberPublic,
  MemberRecord,
  SessionStatus,
  TelegramAccountMemberView,
  TelegramAccountMeta,
  TelegramAccountOwnerView,
  TelegramAccountRecord,
  WarmupStatus,
} from '../types.ts';
import { generateBase64Key } from './crypto.ts';

const SCHEMA_STATEMENTS: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS app_config (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS mtproto_temp_state (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    expires_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_mtproto_temp_state_expires ON mtproto_temp_state (expires_at)`,
  `CREATE TABLE IF NOT EXISTS members (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    access_key_hash TEXT NOT NULL UNIQUE,
    key_prefix TEXT NOT NULL,
    is_active INTEGER NOT NULL DEFAULT 1,
    max_uses INTEGER,
    used_count INTEGER NOT NULL DEFAULT 0,
    expires_at TEXT,
    created_at TEXT NOT NULL,
    last_used_at TEXT
  )`,
  `CREATE INDEX IF NOT EXISTS idx_members_active ON members (is_active)`,
  `CREATE TABLE IF NOT EXISTS telegram_accounts (
    id TEXT PRIMARY KEY,
    label TEXT NOT NULL,
    api_id_enc TEXT,
    api_hash_enc TEXT,
    auth_string_enc TEXT NOT NULL,
    display_name TEXT,
    username TEXT,
    masked_phone TEXT,
    user_id TEXT,
    session_status TEXT NOT NULL DEFAULT 'active' CHECK (session_status IN ('active', 'expired', 'unlinked')),
    session_created_at TEXT,
    last_ping_at TEXT,
    last_otp_code_enc TEXT,
    last_otp_received_at INTEGER NOT NULL DEFAULT 0,
    last_otp_fetched_at INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_telegram_accounts_status ON telegram_accounts (session_status)`,
  `CREATE TABLE IF NOT EXISTS member_accounts (
    member_id TEXT NOT NULL,
    account_id TEXT NOT NULL,
    PRIMARY KEY (member_id, account_id),
    FOREIGN KEY (member_id) REFERENCES members(id) ON DELETE CASCADE,
    FOREIGN KEY (account_id) REFERENCES telegram_accounts(id) ON DELETE CASCADE
  )`,
  `CREATE INDEX IF NOT EXISTS idx_member_accounts_account ON member_accounts (account_id)`,
  `CREATE TABLE IF NOT EXISTS audit_logs (
    id TEXT PRIMARY KEY,
    actor_type TEXT NOT NULL CHECK (actor_type IN ('owner', 'member', 'system')),
    actor_id TEXT,
    actor_name TEXT,
    action TEXT NOT NULL CHECK (action IN (
      'otp_fetch',
      'login',
      'session_kill',
      'member_created',
      'member_updated',
      'member_deleted',
      'session_linked',
      'settings_updated',
      'keepalive_ping',
      'setup_completed'
    )),
    status TEXT NOT NULL CHECK (status IN ('success', 'failed')),
    ip_address TEXT,
    user_agent TEXT,
    details TEXT,
    account_id TEXT,
    account_label TEXT,
    created_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_audit_logs_created_at ON audit_logs (created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_audit_logs_action ON audit_logs (action)`,
  `CREATE TABLE IF NOT EXISTS rate_limits (
    bucket TEXT PRIMARY KEY,
    count INTEGER NOT NULL,
    window_start INTEGER NOT NULL,
    reset_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_rate_limits_reset_at ON rate_limits (reset_at)`,
];

// Isolate-level cache flag: schema DDL & one-time v1->v2 migration are idempotent.
let schemaEnsured = false;

export function resetSchemaCacheForTests(): void {
  schemaEnsured = false;
}

async function ensureAuditLogAccountColumns(db: D1Database): Promise<void> {
  const { results } = await db
    .prepare('PRAGMA table_info(audit_logs)')
    .all<{ name: string }>();
  const cols = new Set(results.map((r) => r.name));
  if (!cols.has('account_id')) {
    await db.prepare('ALTER TABLE audit_logs ADD COLUMN account_id TEXT').run();
  }
  if (!cols.has('account_label')) {
    await db.prepare('ALTER TABLE audit_logs ADD COLUMN account_label TEXT').run();
  }
  await db
    .prepare('CREATE INDEX IF NOT EXISTS idx_audit_logs_account_id ON audit_logs (account_id)')
    .run();
}

/**
 * Backward-compatible v1 -> v2 auto-migration.
 * If an existing single-account session is found in app_config and telegram_accounts is empty,
 * migrate it as "Primary Account", link all existing members, and remove the legacy session key.
 * Global api_id_enc / api_hash_enc remain in app_config as defaults for new accounts.
 */
export async function migrateLegacySingleAccountIfNeeded(db: D1Database): Promise<boolean> {
  const countRow = await db
    .prepare('SELECT COUNT(*) as cnt FROM telegram_accounts')
    .first<{ cnt: number }>();
  if ((countRow?.cnt ?? 0) > 0) return false;

  const legacy = await getConfigs(db, [
    'auth_string_enc',
    'tg_first_name',
    'tg_masked_phone',
    'tg_username',
    'tg_user_id',
    'session_status',
    'last_ping_at',
  ]);
  const authStringEnc = legacy.auth_string_enc?.trim();
  if (!authStringEnc) return false;

  const accountId = crypto.randomUUID();
  const now = new Date().toISOString();
  const status: SessionStatus =
    legacy.session_status === 'active' ||
    legacy.session_status === 'expired' ||
    legacy.session_status === 'unlinked'
      ? legacy.session_status
      : 'active';

  await db
    .prepare(
      `INSERT INTO telegram_accounts (
        id, label, api_id_enc, api_hash_enc, auth_string_enc,
        display_name, username, masked_phone, user_id,
        session_status, last_ping_at, last_otp_code_enc,
        last_otp_received_at, last_otp_fetched_at, created_at
      ) VALUES (?, ?, NULL, NULL, ?, ?, ?, ?, ?, ?, ?, NULL, 0, 0, ?)`
    )
    .bind(
      accountId,
      'Primary Account',
      authStringEnc,
      legacy.tg_first_name ?? 'Telegram Account',
      legacy.tg_username ?? '',
      legacy.tg_masked_phone ?? 'Hidden',
      legacy.tg_user_id ?? '',
      status,
      legacy.last_ping_at ?? now,
      now
    )
    .run();

  const { results: members } = await db
    .prepare('SELECT id FROM members')
    .all<{ id: string }>();
  if (members.length > 0) {
    const linkStmts = members.map((m) =>
      db
        .prepare('INSERT OR IGNORE INTO member_accounts (member_id, account_id) VALUES (?, ?)')
        .bind(m.id, accountId)
    );
    await db.batch(linkStmts);
  }

  // Remove legacy single-session keys while keeping global api_id_enc / api_hash_enc.
  await db.batch([
    db.prepare(`DELETE FROM app_config WHERE key = 'auth_string_enc'`),
    db.prepare(`DELETE FROM app_config WHERE key = 'last_otp_code_enc'`),
    db.prepare(`DELETE FROM app_config WHERE key = 'last_otp_received_at'`),
    db.prepare(`DELETE FROM app_config WHERE key = 'last_otp_fetched_at'`),
  ]);

  return true;
}

async function ensureTelegramAccountColumns(db: D1Database): Promise<void> {
  const { results } = await db
    .prepare('PRAGMA table_info(telegram_accounts)')
    .all<{ name: string }>();
  const cols = new Set(results.map((r) => r.name));
  if (!cols.has('session_created_at')) {
    await db.prepare('ALTER TABLE telegram_accounts ADD COLUMN session_created_at TEXT').run();
  }
}

export async function ensureSchema(db: D1Database): Promise<void> {
  if (schemaEnsured) return;
  const statements = SCHEMA_STATEMENTS.map((sql) => db.prepare(sql));
  await db.batch(statements);
  await ensureAuditLogAccountColumns(db);
  await ensureTelegramAccountColumns(db);
  await migrateLegacySingleAccountIfNeeded(db);
  schemaEnsured = true;
}

export async function getConfig(db: D1Database, key: string): Promise<string | null> {
  const row = await db
    .prepare('SELECT value FROM app_config WHERE key = ?')
    .bind(key)
    .first<{ value: string }>();
  return row ? row.value : null;
}

export async function getConfigs(
  db: D1Database,
  keys: readonly string[]
): Promise<Record<string, string | null>> {
  if (keys.length === 0) return {};
  const placeholders = keys.map(() => '?').join(', ');
  const { results } = await db
    .prepare(`SELECT key, value FROM app_config WHERE key IN (${placeholders})`)
    .bind(...keys)
    .all<{ key: string; value: string }>();

  const out: Record<string, string | null> = {};
  for (const k of keys) out[k] = null;
  for (const row of results) out[row.key] = row.value;
  return out;
}

export async function setConfig(db: D1Database, key: string, value: string): Promise<void> {
  const now = new Date().toISOString();
  await db
    .prepare(
      `INSERT INTO app_config (key, value, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
    )
    .bind(key, value, now)
    .run();
}

export async function setConfigs(
  db: D1Database,
  entries: ReadonlyArray<readonly [string, string]>
): Promise<void> {
  if (entries.length === 0) return;
  const now = new Date().toISOString();
  const stmts = entries.map(([key, value]) =>
    db
      .prepare(
        `INSERT INTO app_config (key, value, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
      )
      .bind(key, value, now)
  );
  await db.batch(stmts);
}

export async function resolveEncryptionKey(
  env: Env
): Promise<{ key: string; source: 'env' | 'db' }> {
  const envSecret = env.MASTER_SECRET?.trim();
  if (envSecret && envSecret.length > 0) {
    return { key: envSecret, source: 'env' };
  }
  let stored = await getConfig(env.DB, 'fallback_encryption_key');
  if (!stored) {
    const candidate = generateBase64Key();
    const now = new Date().toISOString();
    await env.DB.prepare(
      `INSERT OR IGNORE INTO app_config (key, value, updated_at) VALUES ('fallback_encryption_key', ?, ?)`
    )
      .bind(candidate, now)
      .run();
    stored = await getConfig(env.DB, 'fallback_encryption_key');
  }
  if (!stored) {
    throw new Error('Failed to initialize encryption key');
  }
  return { key: stored, source: 'db' };
}

export async function resolveCookieSecret(env: Env): Promise<string> {
  const envSecret = env.MASTER_SECRET?.trim();
  if (envSecret && envSecret.length > 0) {
    return `cookie:${envSecret}`;
  }
  let stored = await getConfig(env.DB, 'cookie_secret');
  if (!stored) {
    const candidate = generateBase64Key();
    const now = new Date().toISOString();
    await env.DB.prepare(
      `INSERT OR IGNORE INTO app_config (key, value, updated_at) VALUES ('cookie_secret', ?, ?)`
    )
      .bind(candidate, now)
      .run();
    stored = await getConfig(env.DB, 'cookie_secret');
  }
  if (!stored) {
    throw new Error('Failed to initialize cookie signing secret');
  }
  return stored;
}

export async function isAppInitialized(db: D1Database): Promise<boolean> {
  const val = await getConfig(db, 'is_initialized');
  return val === 'true';
}

// ---------------------------------------------------------------------------
// Telegram Accounts (Multi-Account)
// ---------------------------------------------------------------------------

export const WARMUP_24H_SECONDS = 86_400;
export const WARMUP_48H_SECONDS = 172_800;

export interface WarmupInfo {
  sessionAgeSeconds: number;
  warmupStatus: WarmupStatus;
  warmupRemainingSeconds: number;
}

/**
 * Compute Telegram session warm-up status using real `session_created_at`
 * (Telegram `date_created`), falling back to D1 `created_at` only if null/invalid.
 */
export function computeWarmupStatus(
  sessionCreatedAt: string | null | undefined,
  rowCreatedAt: string,
  nowMs = Date.now()
): WarmupInfo {
  const parsedSession = sessionCreatedAt ? Date.parse(sessionCreatedAt) : NaN;
  const parsedRow = Date.parse(rowCreatedAt);
  const baseMs = !Number.isNaN(parsedSession)
    ? parsedSession
    : !Number.isNaN(parsedRow)
    ? parsedRow
    : nowMs;

  const sessionAgeSeconds = Math.max(0, Math.floor((nowMs - baseMs) / 1000));
  if (sessionAgeSeconds < WARMUP_24H_SECONDS) {
    return {
      sessionAgeSeconds,
      warmupStatus: 'warming',
      warmupRemainingSeconds: WARMUP_24H_SECONDS - sessionAgeSeconds,
    };
  }
  if (sessionAgeSeconds < WARMUP_48H_SECONDS) {
    return {
      sessionAgeSeconds,
      warmupStatus: 'verifying',
      warmupRemainingSeconds: 0,
    };
  }
  return {
    sessionAgeSeconds,
    warmupStatus: 'ready',
    warmupRemainingSeconds: 0,
  };
}

export function toAccountOwnerView(
  row: TelegramAccountRecord,
  nowMs = Date.now()
): TelegramAccountOwnerView {
  const warmup = computeWarmupStatus(row.session_created_at, row.created_at, nowMs);
  return {
    id: row.id,
    label: row.label,
    displayName: row.display_name || 'Telegram Account',
    username: row.username || '',
    maskedPhone: row.masked_phone || 'Hidden',
    sessionStatus: row.session_status,
    sessionCreatedAt: row.session_created_at ?? null,
    sessionAgeSeconds: warmup.sessionAgeSeconds,
    warmupStatus: warmup.warmupStatus,
    warmupRemainingSeconds: warmup.warmupRemainingSeconds,
    lastPingAt: row.last_ping_at,
    createdAt: row.created_at,
    hasCustomApi: Boolean(row.api_id_enc && row.api_hash_enc),
  };
}

export function toAccountMemberView(
  row: {
    id: string;
    label: string;
    session_status: SessionStatus;
    session_created_at?: string | null;
    created_at?: string;
  },
  nowMs = Date.now()
): TelegramAccountMemberView {
  const warmup = computeWarmupStatus(
    row.session_created_at ?? null,
    row.created_at ?? new Date(nowMs).toISOString(),
    nowMs
  );
  return {
    id: row.id,
    label: row.label,
    status: row.session_status,
    warmupStatus: warmup.warmupStatus,
  };
}

export async function listAccounts(db: D1Database): Promise<TelegramAccountRecord[]> {
  const { results } = await db
    .prepare('SELECT * FROM telegram_accounts ORDER BY created_at ASC')
    .all<TelegramAccountRecord>();
  return results;
}

export async function listActiveAccounts(db: D1Database): Promise<TelegramAccountRecord[]> {
  const { results } = await db
    .prepare(`SELECT * FROM telegram_accounts WHERE session_status = 'active' ORDER BY created_at ASC`)
    .all<TelegramAccountRecord>();
  return results;
}

export async function getAccountById(
  db: D1Database,
  id: string
): Promise<TelegramAccountRecord | null> {
  return db
    .prepare('SELECT * FROM telegram_accounts WHERE id = ?')
    .bind(id)
    .first<TelegramAccountRecord>();
}

export async function createAccountRecord(
  db: D1Database,
  input: {
    id?: string;
    label: string;
    apiIdEnc: string | null;
    apiHashEnc: string | null;
    authStringEnc: string;
    meta: TelegramAccountMeta;
    sessionCreatedAt?: string | null;
  }
): Promise<TelegramAccountRecord> {
  const id = input.id ?? crypto.randomUUID();
  const now = new Date().toISOString();
  await db
    .prepare(
      `INSERT INTO telegram_accounts (
        id, label, api_id_enc, api_hash_enc, auth_string_enc,
        display_name, username, masked_phone, user_id,
        session_status, session_created_at, last_ping_at, last_otp_code_enc,
        last_otp_received_at, last_otp_fetched_at, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, NULL, 0, 0, ?)`
    )
    .bind(
      id,
      input.label,
      input.apiIdEnc,
      input.apiHashEnc,
      input.authStringEnc,
      input.meta.firstName,
      input.meta.username,
      input.meta.maskedPhone,
      input.meta.userId,
      input.sessionCreatedAt ?? null,
      now,
      now
    )
    .run();

  return (await getAccountById(db, id)) as TelegramAccountRecord;
}

export async function updateAccountSession(
  db: D1Database,
  accountId: string,
  input: {
    label?: string;
    apiIdEnc?: string | null;
    apiHashEnc?: string | null;
    authStringEnc: string;
    meta: TelegramAccountMeta;
    sessionCreatedAt?: string | null;
  }
): Promise<void> {
  const now = new Date().toISOString();
  if (input.label !== undefined) {
    await db
      .prepare(
        `UPDATE telegram_accounts
         SET label = ?,
             api_id_enc = COALESCE(?, api_id_enc),
             api_hash_enc = COALESCE(?, api_hash_enc),
             auth_string_enc = ?,
             display_name = ?,
             username = ?,
             masked_phone = ?,
             user_id = ?,
             session_status = 'active',
             session_created_at = ?,
             last_ping_at = ?,
             last_otp_code_enc = NULL,
             last_otp_received_at = 0,
             last_otp_fetched_at = 0
         WHERE id = ?`
      )
      .bind(
        input.label,
        input.apiIdEnc ?? null,
        input.apiHashEnc ?? null,
        input.authStringEnc,
        input.meta.firstName,
        input.meta.username,
        input.meta.maskedPhone,
        input.meta.userId,
        input.sessionCreatedAt ?? null,
        now,
        accountId
      )
      .run();
    return;
  }

  await db
    .prepare(
      `UPDATE telegram_accounts
       SET api_id_enc = COALESCE(?, api_id_enc),
           api_hash_enc = COALESCE(?, api_hash_enc),
           auth_string_enc = ?,
           display_name = ?,
           username = ?,
           masked_phone = ?,
           user_id = ?,
           session_status = 'active',
           session_created_at = ?,
           last_ping_at = ?,
           last_otp_code_enc = NULL,
           last_otp_received_at = 0,
           last_otp_fetched_at = 0
       WHERE id = ?`
    )
    .bind(
      input.apiIdEnc ?? null,
      input.apiHashEnc ?? null,
      input.authStringEnc,
      input.meta.firstName,
      input.meta.username,
      input.meta.maskedPhone,
      input.meta.userId,
      input.sessionCreatedAt ?? null,
      now,
      accountId
    )
    .run();
}

export async function updateAccountMetaAndPing(
  db: D1Database,
  accountId: string,
  meta: TelegramAccountMeta,
  sessionCreatedAt?: string | null
): Promise<void> {
  const now = new Date().toISOString();
  await db
    .prepare(
      `UPDATE telegram_accounts
       SET display_name = ?,
           username = ?,
           masked_phone = ?,
           user_id = ?,
           session_status = 'active',
           session_created_at = COALESCE(?, session_created_at),
           last_ping_at = ?
       WHERE id = ?`
    )
    .bind(
      meta.firstName,
      meta.username,
      meta.maskedPhone,
      meta.userId,
      sessionCreatedAt ?? null,
      now,
      accountId
    )
    .run();
}

export async function setAccountSessionCreatedAt(
  db: D1Database,
  accountId: string,
  sessionCreatedAt: string
): Promise<void> {
  await db
    .prepare('UPDATE telegram_accounts SET session_created_at = ? WHERE id = ?')
    .bind(sessionCreatedAt, accountId)
    .run();
}

export async function setAccountStatus(
  db: D1Database,
  accountId: string,
  status: SessionStatus
): Promise<void> {
  await db
    .prepare('UPDATE telegram_accounts SET session_status = ? WHERE id = ?')
    .bind(status, accountId)
    .run();
}

export async function deleteAccountById(db: D1Database, accountId: string): Promise<void> {
  await db.batch([
    db.prepare('DELETE FROM member_accounts WHERE account_id = ?').bind(accountId),
    db.prepare('DELETE FROM telegram_accounts WHERE id = ?').bind(accountId),
  ]);
}

// ---------------------------------------------------------------------------
// Member <-> Account Scoping
// ---------------------------------------------------------------------------

export async function getMemberAccountIds(db: D1Database, memberId: string): Promise<string[]> {
  const { results } = await db
    .prepare('SELECT account_id FROM member_accounts WHERE member_id = ?')
    .bind(memberId)
    .all<{ account_id: string }>();
  return results.map((r) => r.account_id);
}

export async function getMemberAccountsMinimal(
  db: D1Database,
  memberId: string
): Promise<TelegramAccountMemberView[]> {
  const { results } = await db
    .prepare(
      `SELECT ta.id, ta.label, ta.session_status, ta.session_created_at, ta.created_at
       FROM telegram_accounts ta
       INNER JOIN member_accounts ma ON ma.account_id = ta.id
       WHERE ma.member_id = ?
       ORDER BY ta.created_at ASC`
    )
    .bind(memberId)
    .all<{
      id: string;
      label: string;
      session_status: SessionStatus;
      session_created_at: string | null;
      created_at: string;
    }>();
  return results.map((row) => toAccountMemberView(row));
}

export async function memberHasAccountAccess(
  db: D1Database,
  memberId: string,
  accountId: string
): Promise<boolean> {
  const row = await db
    .prepare(
      'SELECT 1 as ok FROM member_accounts WHERE member_id = ? AND account_id = ? LIMIT 1'
    )
    .bind(memberId, accountId)
    .first<{ ok: number }>();
  return row?.ok === 1;
}

export async function setMemberAccounts(
  db: D1Database,
  memberId: string,
  accountIds: readonly string[]
): Promise<void> {
  const uniqueIds = Array.from(new Set(accountIds));
  const stmts: D1PreparedStatement[] = [
    db.prepare('DELETE FROM member_accounts WHERE member_id = ?').bind(memberId),
    ...uniqueIds.map((accId) =>
      db
        .prepare('INSERT OR IGNORE INTO member_accounts (member_id, account_id) VALUES (?, ?)')
        .bind(memberId, accId)
    ),
  ];
  await db.batch(stmts);
}

export async function filterExistingAccountIds(
  db: D1Database,
  accountIds: readonly string[]
): Promise<string[]> {
  const unique = Array.from(new Set(accountIds.filter((id) => typeof id === 'string' && id.trim())));
  if (unique.length === 0) return [];
  const placeholders = unique.map(() => '?').join(', ');
  const { results } = await db
    .prepare(`SELECT id FROM telegram_accounts WHERE id IN (${placeholders})`)
    .bind(...unique)
    .all<{ id: string }>();
  return results.map((r) => r.id);
}

// ---------------------------------------------------------------------------
// MTProto temp state (multi-step direct phone login handshake)
// ---------------------------------------------------------------------------

const TEMP_STATE_TTL_MS = 10 * 60 * 1000;

export async function purgeExpiredTempState(db: D1Database): Promise<void> {
  await db
    .prepare('DELETE FROM mtproto_temp_state WHERE expires_at <= ?')
    .bind(Date.now())
    .run();
}

export async function clearAllTempState(db: D1Database): Promise<void> {
  await db.prepare('DELETE FROM mtproto_temp_state').run();
}

export async function setTempState(
  db: D1Database,
  key: string,
  value: string,
  ttlMs = TEMP_STATE_TTL_MS
): Promise<void> {
  const expiresAt = Date.now() + ttlMs;
  await db
    .prepare(
      `INSERT INTO mtproto_temp_state (key, value, expires_at)
       VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, expires_at = excluded.expires_at`
    )
    .bind(key, value, expiresAt)
    .run();
}

export async function getTempState(db: D1Database, key: string): Promise<string | null> {
  const row = await db
    .prepare('SELECT value, expires_at FROM mtproto_temp_state WHERE key = ?')
    .bind(key)
    .first<{ value: string; expires_at: number }>();
  if (!row) return null;
  if (row.expires_at <= Date.now()) {
    await db.prepare('DELETE FROM mtproto_temp_state WHERE key = ?').bind(key).run();
    return null;
  }
  return row.value;
}

export async function deleteTempStateByPrefix(db: D1Database, prefix: string): Promise<void> {
  await db
    .prepare('DELETE FROM mtproto_temp_state WHERE key LIKE ?')
    .bind(`${prefix}%`)
    .run();
}

// ---------------------------------------------------------------------------
// Members
// ---------------------------------------------------------------------------

export function toMemberPublic(row: MemberRecord, accountIds: string[] = []): MemberPublic {
  return {
    id: row.id,
    name: row.name,
    keyPrefix: row.key_prefix,
    isActive: row.is_active === 1,
    maxUses: row.max_uses,
    usedCount: row.used_count,
    expiresAt: row.expires_at,
    createdAt: row.created_at,
    lastUsedAt: row.last_used_at,
    accountIds,
  };
}

export async function listMembers(db: D1Database): Promise<MemberPublic[]> {
  const [{ results: members }, { results: links }] = await Promise.all([
    db.prepare('SELECT * FROM members ORDER BY created_at DESC').all<MemberRecord>(),
    db.prepare('SELECT member_id, account_id FROM member_accounts').all<{
      member_id: string;
      account_id: string;
    }>(),
  ]);

  const map = new Map<string, string[]>();
  for (const link of links) {
    const arr = map.get(link.member_id) ?? [];
    arr.push(link.account_id);
    map.set(link.member_id, arr);
  }
  return members.map((m) => toMemberPublic(m, map.get(m.id) ?? []));
}

export async function getMemberById(db: D1Database, id: string): Promise<MemberRecord | null> {
  return db.prepare('SELECT * FROM members WHERE id = ?').bind(id).first<MemberRecord>();
}

export async function getMemberByKeyHash(
  db: D1Database,
  accessKeyHash: string
): Promise<MemberRecord | null> {
  return db
    .prepare('SELECT * FROM members WHERE access_key_hash = ?')
    .bind(accessKeyHash)
    .first<MemberRecord>();
}

export async function createMember(
  db: D1Database,
  input: {
    id: string;
    name: string;
    accessKeyHash: string;
    keyPrefix: string;
    maxUses: number | null;
    expiresAt: string | null;
    accountIds: string[];
  }
): Promise<MemberPublic> {
  const now = new Date().toISOString();
  await db
    .prepare(
      `INSERT INTO members (
        id, name, access_key_hash, key_prefix, is_active, max_uses, used_count, expires_at, created_at
      ) VALUES (?, ?, ?, ?, 1, ?, 0, ?, ?)`
    )
    .bind(
      input.id,
      input.name,
      input.accessKeyHash,
      input.keyPrefix,
      input.maxUses,
      input.expiresAt,
      now
    )
    .run();

  if (input.accountIds.length > 0) {
    await setMemberAccounts(db, input.id, input.accountIds);
  }

  return {
    id: input.id,
    name: input.name,
    keyPrefix: input.keyPrefix,
    isActive: true,
    maxUses: input.maxUses,
    usedCount: 0,
    expiresAt: input.expiresAt,
    createdAt: now,
    lastUsedAt: null,
    accountIds: Array.from(new Set(input.accountIds)),
  };
}

export function isMemberUsable(member: MemberRecord): { ok: true } | { ok: false; reason: string } {
  if (member.is_active !== 1) {
    return { ok: false, reason: 'member_revoked' };
  }
  if (member.expires_at) {
    const expMs = Date.parse(member.expires_at);
    if (!Number.isNaN(expMs) && expMs <= Date.now()) {
      return { ok: false, reason: 'member_expired' };
    }
  }
  if (member.max_uses !== null && member.used_count >= member.max_uses) {
    return { ok: false, reason: 'member_limit_reached' };
  }
  return { ok: true };
}

export async function consumeMemberUse(db: D1Database, memberId: string): Promise<boolean> {
  const nowIso = new Date().toISOString();
  const result = await db
    .prepare(
      `UPDATE members
       SET used_count = used_count + 1,
           last_used_at = ?
       WHERE id = ?
         AND is_active = 1
         AND (expires_at IS NULL OR expires_at > ?)
         AND (max_uses IS NULL OR used_count < max_uses)`
    )
    .bind(nowIso, memberId, nowIso)
    .run();
  return (result.meta?.changes ?? 0) > 0;
}

// ---------------------------------------------------------------------------
// Audit logs (with account_id & account_label)
// ---------------------------------------------------------------------------

export async function recordAuditLog(
  db: D1Database,
  entry: {
    actorType: ActorType;
    actorId?: string | null;
    actorName?: string | null;
    action: AuditAction;
    status: AuditStatus;
    ipAddress?: string | null;
    userAgent?: string | null;
    details?: string | null;
    accountId?: string | null;
    accountLabel?: string | null;
  }
): Promise<void> {
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const safeUa = entry.userAgent ? entry.userAgent.slice(0, 256) : null;
  const safeDetails = entry.details ? entry.details.slice(0, 512) : null;

  await db
    .prepare(
      `INSERT INTO audit_logs (
        id, actor_type, actor_id, actor_name, action, status,
        ip_address, user_agent, details, account_id, account_label, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      id,
      entry.actorType,
      entry.actorId ?? null,
      entry.actorName ?? null,
      entry.action,
      entry.status,
      entry.ipAddress ?? null,
      safeUa,
      safeDetails,
      entry.accountId ?? null,
      entry.accountLabel ?? null,
      now
    )
    .run();
}

export async function listAuditLogs(
  db: D1Database,
  opts: { action?: string; actorType?: string; accountId?: string; limit?: number } = {}
): Promise<AuditLogRecord[]> {
  const conditions: string[] = [];
  const params: Array<string | number> = [];

  if (opts.action && opts.action !== 'all') {
    conditions.push('action = ?');
    params.push(opts.action);
  }
  if (opts.actorType && opts.actorType !== 'all') {
    conditions.push('actor_type = ?');
    params.push(opts.actorType);
  }
  if (opts.accountId && opts.accountId !== 'all') {
    conditions.push('account_id = ?');
    params.push(opts.accountId);
  }

  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const limit = Math.min(Math.max(opts.limit ?? 100, 1), 250);
  params.push(limit);

  const { results } = await db
    .prepare(`SELECT * FROM audit_logs ${where} ORDER BY created_at DESC LIMIT ?`)
    .bind(...params)
    .all<AuditLogRecord>();
  return results;
}
