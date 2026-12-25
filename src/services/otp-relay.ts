import type { Env, OtpResult } from '../types.ts';
import { decryptSecret, encryptSecret } from './crypto.ts';
import { getAccountById, resolveEncryptionKey } from './db.ts';
import { type OtpDebugInfo, TelegramServiceError, fetchLatestLoginCode } from './telegram.ts';

export const OTP_COOLDOWN_SECONDS = 15;
export const OTP_COOLDOWN_MS = OTP_COOLDOWN_SECONDS * 1000;
const MIN_VALID_EPOCH_MS = 1_000_000_000_000; // 2001-09-09 in ms (rejects seconds or corrupt values)

/**
 * Pure cache freshness check strictly in Unix epoch milliseconds.
 * Any missing, non-ms, future, or >= 15_000ms-old timestamp is treated as expired.
 */
export function evaluateOtpCache(
  lastFetchedMsRaw: unknown,
  nowMs: number
): { hit: boolean; remainingSeconds: number } {
  const lastFetchedMs = Number(lastFetchedMsRaw);
  if (
    !Number.isSafeInteger(lastFetchedMs) ||
    lastFetchedMs < MIN_VALID_EPOCH_MS ||
    lastFetchedMs > nowMs
  ) {
    return { hit: false, remainingSeconds: 0 };
  }
  const elapsedMs = nowMs - lastFetchedMs;
  if (elapsedMs >= OTP_COOLDOWN_MS) {
    return { hit: false, remainingSeconds: 0 };
  }
  return {
    hit: true,
    remainingSeconds: Math.max(1, Math.ceil((OTP_COOLDOWN_MS - elapsedMs) / 1000)),
  };
}

/**
 * Normalize a stored `last_otp_received_at` value (ms in v2.0.4+, seconds in legacy rows)
 * strictly to Unix seconds for API responses.
 */
function storedReceivedAtToSeconds(raw: unknown, fallbackSec: number): number {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return fallbackSec;
  return n >= MIN_VALID_EPOCH_MS ? Math.floor(n / 1000) : Math.floor(n);
}

/**
 * Fetch the latest Telegram login OTP for a specific account
 * with a strict 15-second per-account cooldown & encrypted cache.
 * All cache timestamps in D1 are strictly integer Unix epoch milliseconds (`Date.now()`).
 */
export async function fetchOtpWithCooldown(
  env: Env,
  accountId: string,
  options: { force?: boolean } = {}
): Promise<
  OtpResult & {
    cooldownSeconds: number;
    accountId: string;
    accountLabel: string;
    debug: OtpDebugInfo;
  }
> {
  const account = await getAccountById(env.DB, accountId);
  if (!account) {
    throw new TelegramServiceError('account_not_found', 'Telegram account not found.', 404);
  }

  const nowMs = Date.now();
  const nowSec = Math.floor(nowMs / 1000);
  const cacheState = evaluateOtpCache(account.last_otp_fetched_at, nowMs);

  if (!options.force && account.last_otp_code_enc && cacheState.hit) {
    try {
      const { key } = await resolveEncryptionKey(env);
      const code = await decryptSecret(account.last_otp_code_enc, key);
      const receivedAtSec = storedReceivedAtToSeconds(account.last_otp_received_at, nowSec);
      return {
        code,
        receivedAt: receivedAtSec,
        ageSeconds: Math.max(0, nowSec - receivedAtSec),
        cached: true,
        cooldownSeconds: cacheState.remainingSeconds,
        accountId: account.id,
        accountLabel: account.label,
        debug: {
          source: 'cache',
          resolvedChatId: '777000',
          linkedUserId: account.user_id || null,
          fetchedCount: 0,
          newestMessageId: null,
          newestMessageDate: null,
          matchedMessageId: null,
          matchedMessageDate: receivedAtSec,
          matchedByRule: null,
          textLength: null,
          newerUnparsedMessageAt: null,
        },
      };
    } catch {
      // Cache unreadable (e.g., rotated MASTER_SECRET); fall through to live fetch.
    }
  }

  const fresh = await fetchLatestLoginCode(env, accountId);
  const { key } = await resolveEncryptionKey(env);
  const encCode = await encryptSecret(fresh.code, key);
  const receivedAtMs = Math.floor(fresh.receivedAt * 1000);

  await env.DB.prepare(
    `UPDATE telegram_accounts
     SET last_otp_code_enc = ?,
         last_otp_received_at = ?,
         last_otp_fetched_at = ?,
         session_status = 'active'
     WHERE id = ?`
  )
    .bind(encCode, receivedAtMs, nowMs, accountId)
    .run();

  return {
    code: fresh.code,
    receivedAt: fresh.receivedAt,
    ageSeconds: fresh.ageSeconds,
    cached: false,
    cooldownSeconds: OTP_COOLDOWN_SECONDS,
    accountId: account.id,
    accountLabel: account.label,
    debug: fresh.debug,
  };
}
