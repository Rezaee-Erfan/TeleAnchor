import type { Env, OtpResult } from '../types.ts';
import { decryptSecret, encryptSecret } from './crypto.ts';
import { getAccountById, resolveEncryptionKey } from './db.ts';
import { TelegramServiceError, fetchLatestLoginCode } from './telegram.ts';

export const OTP_COOLDOWN_SECONDS = 15;
const OTP_COOLDOWN_MS = OTP_COOLDOWN_SECONDS * 1000;

/**
 * Fetch the latest 5-digit Telegram login OTP for a specific account
 * with a strict 15-second per-account cooldown & encrypted cache.
 */
export async function fetchOtpWithCooldown(
  env: Env,
  accountId: string
): Promise<OtpResult & { cooldownSeconds: number; accountId: string; accountLabel: string }> {
  const account = await getAccountById(env.DB, accountId);
  if (!account) {
    throw new TelegramServiceError('account_not_found', 'Telegram account not found.', 404);
  }

  const nowMs = Date.now();
  const nowSec = Math.floor(nowMs / 1000);
  const lastFetchedMs = Number(account.last_otp_fetched_at || 0);
  const elapsedMs = nowMs - lastFetchedMs;

  if (
    account.last_otp_code_enc &&
    lastFetchedMs > 0 &&
    elapsedMs >= 0 &&
    elapsedMs < OTP_COOLDOWN_MS
  ) {
    try {
      const { key } = await resolveEncryptionKey(env);
      const code = await decryptSecret(account.last_otp_code_enc, key);
      const receivedAt = Number(account.last_otp_received_at || nowSec);
      const cooldownSeconds = Math.max(1, Math.ceil((OTP_COOLDOWN_MS - elapsedMs) / 1000));
      return {
        code,
        receivedAt,
        ageSeconds: Math.max(0, nowSec - receivedAt),
        cached: true,
        cooldownSeconds,
        accountId: account.id,
        accountLabel: account.label,
      };
    } catch {
      // Cache unreadable (e.g. rotated MASTER_SECRET); fall through to live fetch.
    }
  }

  const fresh = await fetchLatestLoginCode(env, accountId);
  const { key } = await resolveEncryptionKey(env);
  const encCode = await encryptSecret(fresh.code, key);

  await env.DB.prepare(
    `UPDATE telegram_accounts
     SET last_otp_code_enc = ?,
         last_otp_received_at = ?,
         last_otp_fetched_at = ?,
         session_status = 'active'
     WHERE id = ?`
  )
    .bind(encCode, fresh.receivedAt, nowMs, accountId)
    .run();

  return {
    code: fresh.code,
    receivedAt: fresh.receivedAt,
    ageSeconds: fresh.ageSeconds,
    cached: false,
    cooldownSeconds: OTP_COOLDOWN_SECONDS,
    accountId: account.id,
    accountLabel: account.label,
  };
}
