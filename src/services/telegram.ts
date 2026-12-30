import {
  Api,
  Client,
  StorageMemory,
  errors as MtkrutoErrors,
  handleMigrationError,
  setLogVerbosity,
  transportProviderWebSocket,
} from '@mtkruto/browser';
import type { ActiveSessionInfo, Env, TelegramAccountMeta } from '../types.ts';
import {
  base64ToBytes,
  bytesToBase64,
  decryptSecret,
  encryptSecret,
  maskPhoneNumber,
} from './crypto.ts';
import {
  createAccountRecord,
  getAccountById,
  getConfigs,
  resolveEncryptionKey,
  setAccountSessionCreatedAt,
  setAccountStatus,
  setConfigs,
  updateAccountMetaAndPing,
  updateAccountSession,
} from './db.ts';
import { scanLatestOtpFromMessages } from './otp-parser.ts';

// Keep MTProto debug logs silent so nothing sensitive hits Worker observability logs.
setLogVerbosity(0);

const TELEGRAM_SERVICE_USER_ID = 777000n;
const CLIENT_APP_VERSION = 'TeleAnchor 2.0';
const CLIENT_DEVICE_MODEL = 'Cloudflare Worker';

export type TelegramErrorCode =
  | 'session_expired'
  | 'session_unlinked'
  | 'invalid_auth_string'
  | 'invalid_api_id'
  | 'invalid_phone'
  | 'invalid_code'
  | 'code_expired'
  | 'password_needed'
  | 'invalid_2fa_password'
  | 'flood_wait'
  | 'no_otp_found'
  | 'account_not_found'
  | 'cannot_kill_current'
  | 'generic';

export class TelegramServiceError extends Error {
  readonly code: TelegramErrorCode;
  readonly httpStatus: number;
  readonly retryAfterSeconds?: number;

  constructor(code: TelegramErrorCode, message: string, httpStatus = 502, retryAfterSeconds?: number) {
    super(message);
    this.name = 'TelegramServiceError';
    this.code = code;
    this.httpStatus = httpStatus;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

export function isSessionExpiredError(err: unknown): boolean {
  return (
    err instanceof MtkrutoErrors.AuthKeyUnregistered ||
    err instanceof MtkrutoErrors.AuthKeyInvalid ||
    err instanceof MtkrutoErrors.AuthKeyDuplicated ||
    err instanceof MtkrutoErrors.SessionRevoked ||
    err instanceof MtkrutoErrors.SessionExpired ||
    err instanceof MtkrutoErrors.UserDeactivated ||
    err instanceof MtkrutoErrors.UserDeactivatedBan
  );
}

export function mapTelegramError(err: unknown): TelegramServiceError {
  if (err instanceof TelegramServiceError) return err;

  if (err instanceof MtkrutoErrors.FloodWait) {
    const wait = Math.max(1, Math.ceil(err.seconds || 30));
    return new TelegramServiceError('flood_wait', `Telegram flood wait: ${wait}s`, 429, wait);
  }
  if (isSessionExpiredError(err)) {
    return new TelegramServiceError(
      'session_expired',
      'Telegram session expired or was revoked.',
      401
    );
  }
  if (err instanceof MtkrutoErrors.SessionPasswordNeeded) {
    return new TelegramServiceError(
      'password_needed',
      'Two-step verification password is required.',
      400
    );
  }
  if (err instanceof MtkrutoErrors.PasswordHashInvalid) {
    return new TelegramServiceError('invalid_2fa_password', 'Incorrect 2FA password.', 401);
  }
  if (err instanceof MtkrutoErrors.PhoneCodeInvalid || err instanceof MtkrutoErrors.PhoneCodeEmpty) {
    return new TelegramServiceError('invalid_code', 'Invalid verification code.', 400);
  }
  if (err instanceof MtkrutoErrors.PhoneCodeExpired) {
    return new TelegramServiceError('code_expired', 'Verification code expired.', 400);
  }
  if (err instanceof MtkrutoErrors.PhoneNumberInvalid) {
    return new TelegramServiceError('invalid_phone', 'Invalid phone number.', 400);
  }
  if (err instanceof MtkrutoErrors.ApiIdInvalid) {
    return new TelegramServiceError('invalid_api_id', 'Invalid Telegram API ID or hash.', 400);
  }

  const msg = err instanceof Error ? err.message : 'Telegram request failed';
  return new TelegramServiceError('generic', msg, 502);
}

function createWorkerClient(params: {
  storage?: StorageMemory;
  apiId?: number;
  apiHash?: string;
  authString?: string;
}): Client {
  return new Client({
    storage: params.storage ?? new StorageMemory(),
    apiId: params.apiId,
    apiHash: params.apiHash,
    authString: params.authString,
    transportProvider: transportProviderWebSocket({ wss: true }),
    disableUpdates: true,
    appVersion: CLIENT_APP_VERSION,
    deviceModel: CLIENT_DEVICE_MODEL,
  });
}

async function safeDisconnect(client: Client): Promise<void> {
  try {
    await client.disconnect();
  } catch {
    // Ignore disconnect errors during stateless teardown
  }
}

function extractAccountMeta(me: {
  id: number;
  firstName: string;
  lastName?: string;
  username?: string;
  phoneNumber?: string;
}): TelegramAccountMeta {
  const fullName = [me.firstName, me.lastName].filter(Boolean).join(' ').trim();
  return {
    firstName: fullName || 'Telegram Account',
    maskedPhone: maskPhoneNumber(me.phoneNumber),
    username: me.username ?? '',
    userId: String(me.id),
  };
}

export interface StoredTelegramCredentials {
  apiId: number;
  apiHash: string;
  authString: string;
}

export async function loadGlobalApiCredentials(
  env: Env
): Promise<{ apiId: number; apiHash: string }> {
  const cfg = await getConfigs(env.DB, ['api_id_enc', 'api_hash_enc']);
  if (!cfg.api_id_enc || !cfg.api_hash_enc) {
    throw new TelegramServiceError('invalid_api_id', 'Global Telegram API credentials are not set.', 409);
  }
  const { key } = await resolveEncryptionKey(env);
  const [apiIdStr, apiHash] = await Promise.all([
    decryptSecret(cfg.api_id_enc, key),
    decryptSecret(cfg.api_hash_enc, key),
  ]);
  const apiId = Number(apiIdStr);
  if (!Number.isInteger(apiId) || apiId <= 0 || !apiHash) {
    throw new TelegramServiceError('invalid_api_id', 'Global Telegram API credentials are invalid.', 409);
  }
  return { apiId, apiHash };
}

export async function loadCredentials(
  env: Env,
  accountId: string
): Promise<StoredTelegramCredentials & { label: string }> {
  const account = await getAccountById(env.DB, accountId);
  if (!account) {
    throw new TelegramServiceError('account_not_found', 'Telegram account not found.', 404);
  }
  const { key } = await resolveEncryptionKey(env);
  let apiIdStr: string;
  let apiHash: string;

  if (account.api_id_enc && account.api_hash_enc) {
    [apiIdStr, apiHash] = await Promise.all([
      decryptSecret(account.api_id_enc, key),
      decryptSecret(account.api_hash_enc, key),
    ]);
  } else {
    const globalApi = await loadGlobalApiCredentials(env);
    apiIdStr = String(globalApi.apiId);
    apiHash = globalApi.apiHash;
  }

  const authString = await decryptSecret(account.auth_string_enc, key);
  const apiId = Number(apiIdStr);
  if (!Number.isInteger(apiId) || apiId <= 0 || !apiHash || !authString) {
    throw new TelegramServiceError('session_unlinked', 'Stored Telegram credentials are invalid.', 409);
  }
  return { apiId, apiHash, authString, label: account.label };
}

async function withConnectedClient<T>(
  env: Env,
  accountId: string,
  fn: (client: Client) => Promise<T>
): Promise<T> {
  const creds = await loadCredentials(env, accountId);
  const client = createWorkerClient({
    apiId: creds.apiId,
    apiHash: creds.apiHash,
    authString: creds.authString,
  });

  try {
    await client.connect();
    return await fn(client);
  } catch (err) {
    if (isSessionExpiredError(err)) {
      await setAccountStatus(env.DB, accountId, 'expired');
    }
    throw mapTelegramError(err);
  } finally {
    await safeDisconnect(client);
  }
}

function extractCurrentSessionCreatedAtFromList(
  sessions: ReadonlyArray<{ isCurrent: boolean; id: string; date: number }>
): string | null {
  const current = sessions.find((s) => s.isCurrent) ?? sessions.find((s) => s.id === '0');
  if (!current || typeof current.date !== 'number' || !Number.isFinite(current.date) || current.date <= 0) {
    return null;
  }
  return new Date(Math.floor(current.date) * 1000).toISOString();
}

/**
 * Best-effort lookup of the current authorization's real creation time (`date_created`).
 * Never throws so transient failures do not block login or health pings.
 */
async function fetchCurrentSessionCreatedAt(client: Client): Promise<string | null> {
  try {
    const sessions = await client.getAuthorizationSessions();
    return extractCurrentSessionCreatedAtFromList(sessions);
  } catch {
    return null;
  }
}

/**
 * Operation 1: Verify an imported MTKruto auth string and return metadata + real session creation date.
 * Used during Setup Wizard Mode 1 and Owner re-link flow.
 */
export async function validateAndInspectAuthString(params: {
  apiId: number;
  apiHash: string;
  authString: string;
}): Promise<{ meta: TelegramAccountMeta; sessionCreatedAt: string | null }> {
  const trimmed = params.authString.trim();
  if (trimmed.length < 16) {
    throw new TelegramServiceError('invalid_auth_string', 'Auth string is too short.', 400);
  }
  const client = createWorkerClient({
    apiId: params.apiId,
    apiHash: params.apiHash,
  });
  try {
    try {
      await client.importAuthString(trimmed);
    } catch {
      throw new TelegramServiceError('invalid_auth_string', 'Invalid MTKruto auth string.', 400);
    }
    await client.connect();
    const me = await client.getMe();
    const sessionCreatedAt = await fetchCurrentSessionCreatedAt(client);
    return {
      meta: extractAccountMeta(me),
      sessionCreatedAt,
    };
  } catch (err) {
    throw mapTelegramError(err);
  } finally {
    await safeDisconnect(client);
  }
}

export interface OtpDebugInfo {
  source: 'live' | 'cache';
  resolvedChatId: string | null;
  linkedUserId: string | null;
  fetchedCount: number;
  newestMessageId: number | null;
  newestMessageDate: number | null;
  matchedMessageId: number | null;
  matchedMessageDate: number | null;
  matchedByRule: string | null;
  textLength: number | null;
  newerUnparsedMessageAt: number | null;
}

export interface LiveOtpResult {
  code: string;
  receivedAt: number;
  ageSeconds: number;
  debug: OtpDebugInfo;
}

/**
 * Operation 2: Fetch the latest 5/6-digit Telegram login OTP from peer 777000 ONLY.
 * Strictly reads only service notification messages — never accesses any user chat.
 */
export async function fetchLatestLoginCode(
  env: Env,
  accountId: string
): Promise<LiveOtpResult> {
  return withConnectedClient(env, accountId, async (client) => {
    const account = await getAccountById(env.DB, accountId);
    const linkedUserId = account?.user_id || null;

    const history = await client.invoke({
      _: 'messages.getHistory',
      peer: {
        _: 'inputPeerUser',
        user_id: TELEGRAM_SERVICE_USER_ID,
        access_hash: 0n,
      },
      offset_id: 0,
      offset_date: 0,
      add_offset: 0,
      limit: 10,
      max_id: 0,
      min_id: 0,
      hash: 0n,
    });

    if (history._ === 'messages.messagesNotModified') {
      throw new TelegramServiceError('no_otp_found', 'No login code found.', 404);
    }

    const candidates: Array<{ id: number; text: string; date: number; fromId: string | null }> = [];
    for (const msg of history.messages) {
      if (msg._ !== 'message') continue;
      if (msg.out) continue;
      // Strict peer assertion: accept ONLY incoming messages in chat 777000
      if (
        msg.peer_id._ !== 'peerUser' ||
        BigInt(msg.peer_id.user_id) !== TELEGRAM_SERVICE_USER_ID
      ) {
        continue;
      }
      // If from_id is populated, strictly assert sender is ALSO 777000
      let fromId: string | null = null;
      if (msg.from_id) {
        if (
          msg.from_id._ !== 'peerUser' ||
          BigInt(msg.from_id.user_id) !== TELEGRAM_SERVICE_USER_ID
        ) {
          continue;
        }
        fromId = '777000';
      }
      // Plain text message ONLY — never stringify message objects, entities, or metadata
      if (typeof msg.message === 'string' && msg.message.length > 0) {
        candidates.push({ id: msg.id, text: msg.message, date: msg.date, fromId });
      }
    }

    const scan = scanLatestOtpFromMessages(candidates);
    // Safe zero-PII diagnostic log for Worker observability (never logs text, phone, or OTP digits).
    console.log(
      JSON.stringify({
        event: 'otp_scan',
        accountId,
        linkedUserId,
        resolvedChatId: '777000',
        scanned: scan.scanned,
        newestMessageId: scan.newestMessageId,
        newestDate: scan.newestDate,
        matchedMessageId: scan.matchedMessageId,
        matchedDate: scan.match?.receivedAt ?? null,
        matchedByRule: scan.matchedByRule,
        textLength: scan.matchedTextLength,
        newestMatched: scan.newestMatched,
        newestHasOtpDigits: scan.newestHasOtpDigits,
        newerUnparsedMessageAt: scan.newerUnparsedMessageAt,
      })
    );

    if (!scan.match) {
      throw new TelegramServiceError(
        'no_otp_found',
        'No recent login code found in service notifications (777000).',
        404
      );
    }

    const nowSec = Math.floor(Date.now() / 1000);
    return {
      code: scan.match.code,
      receivedAt: scan.match.receivedAt,
      ageSeconds: Math.max(0, nowSec - scan.match.receivedAt),
      debug: {
        source: 'live',
        resolvedChatId: '777000',
        linkedUserId,
        fetchedCount: scan.scanned,
        newestMessageId: scan.newestMessageId,
        newestMessageDate: scan.newestDate,
        matchedMessageId: scan.matchedMessageId,
        matchedMessageDate: scan.match.receivedAt,
        matchedByRule: scan.matchedByRule,
        textLength: scan.matchedTextLength,
        newerUnparsedMessageAt: scan.newerUnparsedMessageAt,
      },
    };
  });
}

/**
 * Operation 3: Lightweight keep-alive ping using getMe() to keep the anchor session alive.
 * Backfills `session_created_at` automatically if it is currently null in D1.
 */
export async function pingSession(env: Env, accountId: string): Promise<TelegramAccountMeta> {
  const existing = await getAccountById(env.DB, accountId);
  const needsCreatedAt = !existing?.session_created_at;

  const { meta, sessionCreatedAt } = await withConnectedClient(env, accountId, async (client) => {
    const me = await client.getMe();
    const createdAt = needsCreatedAt ? await fetchCurrentSessionCreatedAt(client) : null;
    return { meta: extractAccountMeta(me), sessionCreatedAt: createdAt };
  });
  await updateAccountMetaAndPing(env.DB, accountId, meta, sessionCreatedAt);
  return meta;
}

/**
 * Operation 4a: List all active Telegram authorization sessions (Owner-only).
 * Also updates `session_created_at` from the current session's `date_created`.
 */
export async function listActiveSessions(
  env: Env,
  accountId: string
): Promise<ActiveSessionInfo[]> {
  const { mapped, currentCreatedAt } = await withConnectedClient(env, accountId, async (client) => {
    const sessions = await client.getAuthorizationSessions();
    const createdAt = extractCurrentSessionCreatedAtFromList(sessions);
    return {
      currentCreatedAt: createdAt,
      mapped: sessions.map((s) => ({
        hash: s.id,
        deviceModel: s.deviceModel || 'Unknown device',
        platform: s.platform || 'Unknown',
        systemVersion: s.systemVersion || '',
        appName: s.appName || 'Telegram',
        appVersion: s.appVersion || '',
        country: s.country || '',
        region: s.region || '',
        ip: s.ipAddress || '',
        dateCreated: s.date,
        dateActive: s.lastActivity,
        current: s.isCurrent,
      })),
    };
  });
  if (currentCreatedAt) {
    await setAccountSessionCreatedAt(env.DB, accountId, currentCreatedAt);
  }
  return mapped;
}

/**
 * Operation 4b: Terminate a single Telegram authorization session (Owner-only Kill-Switch).
 * Refuses to terminate the current anchor session unless explicitly requested.
 */
export async function terminateSession(
  env: Env,
  accountId: string,
  hash: string,
  allowCurrent = false
): Promise<void> {
  if (!/^-?\d+$/.test(hash)) {
    throw new TelegramServiceError('generic', 'Invalid session hash.', 400);
  }
  return withConnectedClient(env, accountId, async (client) => {
    if (!allowCurrent) {
      const sessions = await client.getAuthorizationSessions();
      const target = sessions.find((s) => s.id === hash);
      if (target?.isCurrent) {
        throw new TelegramServiceError(
          'cannot_kill_current',
          'Cannot terminate the current anchor session.',
          400
        );
      }
    }
    await client.removeAuthorizationSession(hash);
  });
}

/**
 * Operation 4c: Terminate ALL other active sessions except this anchor session.
 */
export async function terminateAllOtherSessions(env: Env, accountId: string): Promise<void> {
  return withConnectedClient(env, accountId, async (client) => {
    await client.removeAuthorizationSessions();
  });
}

// ---------------------------------------------------------------------------
// Stateless Multi-Step Direct Login Helpers (StorageMemory Snapshot <-> JSON)
// ---------------------------------------------------------------------------

function encodeStorageValue(val: unknown): unknown {
  if (typeof val === 'bigint') {
    return { __ta: 'bigint', v: val.toString() };
  }
  if (val instanceof Uint8Array) {
    return { __ta: 'bytes', v: bytesToBase64(val) };
  }
  if (val instanceof ArrayBuffer) {
    return { __ta: 'bytes', v: bytesToBase64(new Uint8Array(val)) };
  }
  if (val instanceof Date) {
    return { __ta: 'date', v: val.getTime() };
  }
  if (val instanceof Map) {
    const entries: Array<[unknown, unknown]> = [];
    for (const [mk, mv] of val.entries()) {
      entries.push([encodeStorageValue(mk), encodeStorageValue(mv)]);
    }
    return { __ta: 'map', v: entries };
  }
  if (Array.isArray(val)) {
    return val.map(encodeStorageValue);
  }
  if (typeof val === 'object' && val !== null) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val)) {
      if (v !== undefined) {
        out[k] = encodeStorageValue(v);
      }
    }
    return out;
  }
  return val;
}

function decodeStorageValue(val: unknown): unknown {
  if (Array.isArray(val)) {
    return val.map(decodeStorageValue);
  }
  if (typeof val === 'object' && val !== null) {
    const rec = val as Record<string, unknown>;
    if (rec.__ta === 'bigint' && typeof rec.v === 'string') {
      return BigInt(rec.v);
    }
    if (rec.__ta === 'bytes' && typeof rec.v === 'string') {
      return base64ToBytes(rec.v);
    }
    if (rec.__ta === 'date' && typeof rec.v === 'number') {
      return new Date(rec.v);
    }
    if (rec.__ta === 'map' && Array.isArray(rec.v)) {
      const m = new Map<unknown, unknown>();
      for (const pair of rec.v as Array<[unknown, unknown]>) {
        m.set(decodeStorageValue(pair[0]), decodeStorageValue(pair[1]));
      }
      return m;
    }
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(rec)) {
      out[k] = decodeStorageValue(v);
    }
    return out;
  }
  return val;
}

/**
 * Losslessly serializable MTKruto Storage adapter for stateless Workers.
 *
 * CRITICAL: `isMemory` MUST return `false`!
 * In @mtkruto/browser (`0_storage_operations.js`), `StorageOperations.commit()` and
 * `StorageValue.set()/commit()` short-circuit as no-ops when `storage.isMemory === true`.
 * That prevented `auth` (`dc` + `authKey`) from being written into the backing Map during
 * `auth.sendCode`, causing step 2 (`auth.signIn`) to generate a new `authKey` on the
 * default DC and fail with `PHONE_CODE_EXPIRED`.
 */
export class SerializableStorage extends StorageMemory {
  override get isMemory(): boolean {
    return false;
  }

  override branch(id: string): SerializableStorage {
    const branched = super.branch(id);
    return new Proxy(branched, {
      get(target, prop, receiver) {
        if (prop === 'isMemory') return false;
        const value = Reflect.get(target, prop, receiver);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    }) as unknown as SerializableStorage;
  }

  exportDump(): string {
    const entries: Array<[string, unknown]> = [];
    for (const [k, v] of this.map.entries()) {
      entries.push([k, encodeStorageValue(v)]);
    }
    return JSON.stringify(entries);
  }

  static fromDump(serialized: string): SerializableStorage {
    const storage = new SerializableStorage();
    const entries = JSON.parse(serialized) as Array<[string, unknown]>;
    for (const [k, v] of entries) {
      storage.map.set(k, decodeStorageValue(v));
    }
    return storage;
  }
}

export { SerializableStorage as SerializableStorageMemory };

export function serializeStorageMap(storage: SerializableStorage): string {
  return storage.exportDump();
}

export function deserializeStorageMap(serialized: string): SerializableStorage {
  return SerializableStorage.fromDump(serialized);
}

export interface DirectLoginState {
  stage: 'awaiting_code' | 'awaiting_2fa';
  phone: string;
  phoneCodeHash: string;
  apiId: number;
  apiHash: string;
  hasCustomApi?: boolean;
  label?: string;
  targetAccountId?: string;
  storageDump: string;
  ownerPasswordHash?: string;
  ownerPasswordSalt?: string;
  purpose: 'setup' | 'account_add' | 'account_relink';
}

export async function startDirectLoginStep(params: {
  apiId: number;
  apiHash: string;
  phone: string;
}): Promise<{ phoneCodeHash: string; storageDump: string }> {
  const storage = new SerializableStorage();
  const client = createWorkerClient({
    storage,
    apiId: params.apiId,
    apiHash: params.apiHash,
  });

  let phoneCodeHash = '';
  try {
    await client.connect();
    let sentCode: Api.auth_sentCode | null = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        sentCode = Api.as(
          'auth.sentCode',
          await client.invoke({
            _: 'auth.sendCode',
            phone_number: params.phone,
            api_id: params.apiId,
            api_hash: params.apiHash,
            settings: { _: 'codeSettings' },
          })
        );
        break;
      } catch (err) {
        if (err instanceof MtkrutoErrors.Migrate && attempt < 2) {
          await client[handleMigrationError](err);
          continue;
        }
        throw err;
      }
    }
    if (!sentCode) {
      throw new TelegramServiceError('generic', 'Failed to request Telegram login code.', 502);
    }
    phoneCodeHash = sentCode.phone_code_hash;
    await client.storage.commit(true);
  } catch (err) {
    throw mapTelegramError(err);
  } finally {
    await safeDisconnect(client);
  }

  // Snapshot strictly AFTER disconnect so final authKey, post-migrate dc, and serverSalt are flushed.
  const authRecord = storage.get<{ dc?: string | null; authKey?: Uint8Array | null }>(['auth']);
  if (!authRecord || !authRecord.dc || !(authRecord.authKey instanceof Uint8Array) || authRecord.authKey.byteLength === 0) {
    throw new TelegramServiceError(
      'generic',
      'Failed to persist Telegram authorization key for login handshake.',
      500
    );
  }

  return {
    phoneCodeHash,
    storageDump: serializeStorageMap(storage),
  };
}

export type VerifyCodeOutcome =
  | {
      status: 'signed_in';
      authString: string;
      meta: TelegramAccountMeta;
      sessionCreatedAt: string | null;
    }
  | {
      status: 'password_required';
      storageDump: string;
    };

export async function verifyDirectLoginCodeStep(
  state: DirectLoginState,
  code: string
): Promise<VerifyCodeOutcome> {
  const storage = deserializeStorageMap(state.storageDump);
  const client = createWorkerClient({
    storage,
    apiId: state.apiId,
    apiHash: state.apiHash,
  });

  let passwordRequired = false;
  let signedInResult: {
    authString: string;
    meta: TelegramAccountMeta;
    sessionCreatedAt: string | null;
  } | null = null;

  try {
    await client.connect();
    let auth: Api.auth_Authorization;
    try {
      auth = await client.invoke({
        _: 'auth.signIn',
        phone_number: state.phone,
        phone_code: code,
        phone_code_hash: state.phoneCodeHash,
      });
    } catch (err) {
      if (err instanceof MtkrutoErrors.SessionPasswordNeeded) {
        passwordRequired = true;
        await client.storage.commit(true);
      } else {
        throw err;
      }
    }

    if (!passwordRequired) {
      if (auth!._ === 'auth.authorizationSignUpRequired') {
        throw new TelegramServiceError(
          'generic',
          'This phone number is not registered on Telegram yet.',
          400
        );
      }

      const userId = Number(Api.as('auth.authorization', auth!).user.id);
      await client.storage.auth.update((v) => {
        v.userId = userId;
        v.isBot = false;
      });
      await client.storage.commit(true);

      const authString = await client.exportAuthString();
      const me = await client.getMe();
      const sessionCreatedAt = await fetchCurrentSessionCreatedAt(client);
      signedInResult = {
        authString,
        meta: extractAccountMeta(me),
        sessionCreatedAt,
      };
    }
  } catch (err) {
    throw mapTelegramError(err);
  } finally {
    await safeDisconnect(client);
  }

  if (passwordRequired) {
    return {
      status: 'password_required',
      storageDump: serializeStorageMap(storage),
    };
  }
  return {
    status: 'signed_in',
    ...signedInResult!,
  };
}

export async function verifyDirectLogin2FAStep(
  state: DirectLoginState,
  password: string
): Promise<{ authString: string; meta: TelegramAccountMeta; sessionCreatedAt: string | null }> {
  const storage = deserializeStorageMap(state.storageDump);
  const client = createWorkerClient({
    storage,
    apiId: state.apiId,
    apiHash: state.apiHash,
  });

  try {
    await client.connect();
    const result = await client.checkPassword(password);
    if (result.type === 'invalidPassword') {
      throw new TelegramServiceError('invalid_2fa_password', 'Incorrect 2FA password.', 401);
    }
    const authString = await client.exportAuthString();
    const me = await client.getMe();
    const sessionCreatedAt = await fetchCurrentSessionCreatedAt(client);
    return {
      authString,
      meta: extractAccountMeta(me),
      sessionCreatedAt,
    };
  } catch (err) {
    throw mapTelegramError(err);
  } finally {
    await safeDisconnect(client);
  }
}

/**
 * Persist global API credentials during initial Setup Wizard or Owner Settings update.
 */
export async function saveGlobalApiCredentials(
  env: Env,
  apiId: number,
  apiHash: string
): Promise<void> {
  const { key } = await resolveEncryptionKey(env);
  const [apiIdEnc, apiHashEnc] = await Promise.all([
    encryptSecret(String(apiId), key),
    encryptSecret(apiHash, key),
  ]);
  await setConfigs(env.DB, [
    ['api_id_enc', apiIdEnc],
    ['api_hash_enc', apiHashEnc],
  ]);
}

/**
 * Encrypt and persist a new or re-linked Telegram account into telegram_accounts.
 */
export async function persistLinkedSession(
  env: Env,
  params: {
    label: string;
    apiId?: number;
    apiHash?: string;
    storeCustomApi?: boolean;
    authString: string;
    meta: TelegramAccountMeta;
    sessionCreatedAt?: string | null;
    targetAccountId?: string;
  }
): Promise<string> {
  const { key } = await resolveEncryptionKey(env);
  const authStringEnc = await encryptSecret(params.authString, key);
  let apiIdEnc: string | null = null;
  let apiHashEnc: string | null = null;

  if (params.storeCustomApi && params.apiId && params.apiHash) {
    [apiIdEnc, apiHashEnc] = await Promise.all([
      encryptSecret(String(params.apiId), key),
      encryptSecret(params.apiHash, key),
    ]);
  }

  if (params.targetAccountId) {
    await updateAccountSession(env.DB, params.targetAccountId, {
      label: params.label || undefined,
      apiIdEnc,
      apiHashEnc,
      authStringEnc,
      meta: params.meta,
      sessionCreatedAt: params.sessionCreatedAt ?? null,
    });
    return params.targetAccountId;
  }

  const created = await createAccountRecord(env.DB, {
    label: params.label || params.meta.firstName || 'Telegram Account',
    apiIdEnc,
    apiHashEnc,
    authStringEnc,
    meta: params.meta,
    sessionCreatedAt: params.sessionCreatedAt ?? null,
  });
  return created.id;
}
