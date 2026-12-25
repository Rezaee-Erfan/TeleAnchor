import { Hono } from 'hono';
import type { AppVariables, Env } from '../types.ts';
import {
  clearMemberCookie,
  issueMemberCookie,
  requireMember,
} from '../middleware/security.ts';
import { normalizeAccessKey, sha256Hex } from '../services/crypto.ts';
import {
  consumeMemberUse,
  getMemberAccountsMinimal,
  getMemberById,
  getMemberByKeyHash,
  isMemberUsable,
  memberHasAccountAccess,
  recordAuditLog,
} from '../services/db.ts';
import { fetchOtpWithCooldown } from '../services/otp-relay.ts';
import { checkRateLimit, resetRateLimit } from '../services/rate-limit.ts';
import { mapTelegramError } from '../services/telegram.ts';

export const portalRoutes = new Hono<{ Bindings: Env; Variables: AppVariables }>();

portalRoutes.use('*', async (c, next) => {
  if (!c.get('isInitialized')) {
    return c.json({ code: 'not_initialized', message: 'Application setup is not completed.' }, 503);
  }
  await next();
});

portalRoutes.post('/login', async (c) => {
  const ip = c.get('requestIp');
  const rl = await checkRateLimit(c.env.DB, `portal_login:${ip}`, 12, 5 * 60 * 1000);
  if (!rl.allowed) {
    return c.json({ code: 'rate_limited', retryAfterSeconds: rl.retryAfterSeconds }, 429);
  }

  let body: Record<string, unknown>;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ code: 'invalid_credentials', message: 'Invalid request.' }, 400);
  }

  const rawKey = typeof body.accessKey === 'string' ? body.accessKey : '';
  const normalized = normalizeAccessKey(rawKey);
  if (normalized.length < 8) {
    return c.json({ code: 'invalid_credentials', message: 'Invalid access key.' }, 401);
  }

  const hash = await sha256Hex(normalized);
  const member = await getMemberByKeyHash(c.env.DB, hash);
  if (!member) {
    await recordAuditLog(c.env.DB, {
      actorType: 'member',
      actorName: 'Unknown',
      action: 'login',
      status: 'failed',
      ipAddress: ip,
      userAgent: c.get('userAgent'),
      details: 'Invalid member access key',
    });
    return c.json({ code: 'invalid_credentials', message: 'Invalid access key.' }, 401);
  }

  const usable = isMemberUsable(member);
  if (!usable.ok) {
    await recordAuditLog(c.env.DB, {
      actorType: 'member',
      actorId: member.id,
      actorName: member.name,
      action: 'login',
      status: 'failed',
      ipAddress: ip,
      userAgent: c.get('userAgent'),
      details: `Rejected login: ${usable.reason}`,
    });
    return c.json({ code: usable.reason, message: 'Access key is no longer valid.' }, 403);
  }

  await resetRateLimit(c.env.DB, `portal_login:${ip}`);
  await issueMemberCookie(c, member.id, member.name);
  await recordAuditLog(c.env.DB, {
    actorType: 'member',
    actorId: member.id,
    actorName: member.name,
    action: 'login',
    status: 'success',
    ipAddress: ip,
    userAgent: c.get('userAgent'),
    details: 'Member sign-in',
  });

  const accounts = await getMemberAccountsMinimal(c.env.DB, member.id);
  return c.json({
    ok: true,
    member: {
      name: member.name,
      usedCount: member.used_count,
      maxUses: member.max_uses,
      expiresAt: member.expires_at,
    },
    accounts,
  });
});

portalRoutes.post('/logout', (c) => {
  clearMemberCookie(c);
  return c.json({ ok: true });
});

portalRoutes.get('/me', requireMember, async (c) => {
  const auth = c.get('auth')!;
  const member = await getMemberById(c.env.DB, auth.memberId!);
  if (!member) {
    clearMemberCookie(c);
    return c.json({ code: 'unauthorized' }, 401);
  }
  const accounts = await getMemberAccountsMinimal(c.env.DB, member.id);
  // Strict least privilege: only assigned [{ id, label, status }], never phones/usernames/unassigned.
  return c.json({
    member: {
      name: member.name,
      usedCount: member.used_count,
      maxUses: member.max_uses,
      expiresAt: member.expires_at,
    },
    accounts,
  });
});

portalRoutes.post('/otp', requireMember, async (c) => {
  const auth = c.get('auth')!;
  const memberId = auth.memberId!;
  const memberName = auth.memberName ?? 'Member';
  const ip = c.get('requestIp');

  let body: Record<string, unknown> = {};
  try {
    const text = await c.req.text();
    if (text.trim()) body = JSON.parse(text);
  } catch {
    return c.json({ code: 'generic', message: 'Invalid JSON body.' }, 400);
  }

  const rlMember = await checkRateLimit(c.env.DB, `otp_member:${memberId}`, 10, 60 * 1000);
  if (!rlMember.allowed) {
    return c.json({ code: 'rate_limited', retryAfterSeconds: rlMember.retryAfterSeconds }, 429);
  }

  const rlIp = await checkRateLimit(c.env.DB, `otp_ip:${ip}`, 20, 60 * 1000);
  if (!rlIp.allowed) {
    return c.json({ code: 'rate_limited', retryAfterSeconds: rlIp.retryAfterSeconds }, 429);
  }

  // Resolve target account strictly against member_accounts join table
  const assigned = await getMemberAccountsMinimal(c.env.DB, memberId);
  if (assigned.length === 0) {
    return c.json({ code: 'no_accounts_assigned', message: 'No accounts assigned to this key.' }, 403);
  }

  let targetAccountId = typeof body.accountId === 'string' ? body.accountId.trim() : '';
  if (!targetAccountId) {
    if (assigned.length === 1) {
      targetAccountId = assigned[0].id;
    } else {
      return c.json({ code: 'account_required', message: 'Select an account.' }, 400);
    }
  }

  const allowed = await memberHasAccountAccess(c.env.DB, memberId, targetAccountId);
  if (!allowed) {
    return c.json({ code: 'account_forbidden', message: 'Access to this account is denied.' }, 403);
  }

  const accountLabel = assigned.find((a) => a.id === targetAccountId)?.label ?? '';

  try {
    const otp = await fetchOtpWithCooldown(c.env, targetAccountId);

    if (!otp.cached) {
      const reserved = await consumeMemberUse(c.env.DB, memberId);
      if (!reserved) {
        return c.json({ code: 'member_limit_reached', message: 'Access limit reached.' }, 403);
      }
    }

    const updatedMember = await getMemberById(c.env.DB, memberId);
    await recordAuditLog(c.env.DB, {
      actorType: 'member',
      actorId: memberId,
      actorName: memberName,
      action: 'otp_fetch',
      status: 'success',
      ipAddress: ip,
      userAgent: c.get('userAgent'),
      accountId: targetAccountId,
      accountLabel: otp.accountLabel,
      details: otp.cached ? 'Returned cached OTP' : 'Fetched OTP from 777000',
    });

    // Strict data minimization: ONLY { code, receivedAt, ageSeconds } (+ cache/cooldown & own quota)
    return c.json({
      code: otp.code,
      receivedAt: otp.receivedAt,
      ageSeconds: otp.ageSeconds,
      cached: Boolean(otp.cached),
      cooldownSeconds: otp.cooldownSeconds,
      accountId: targetAccountId,
      member: updatedMember
        ? {
            usedCount: updatedMember.used_count,
            maxUses: updatedMember.max_uses,
            expiresAt: updatedMember.expires_at,
          }
        : undefined,
    });
  } catch (err) {
    const mapped = mapTelegramError(err);
    await recordAuditLog(c.env.DB, {
      actorType: 'member',
      actorId: memberId,
      actorName: memberName,
      action: 'otp_fetch',
      status: 'failed',
      ipAddress: ip,
      userAgent: c.get('userAgent'),
      accountId: targetAccountId,
      accountLabel,
      details: mapped.code,
    });
    return c.json(
      {
        code: mapped.code,
        message:
          mapped.code === 'session_expired'
            ? 'Anchor session expired.'
            : mapped.code === 'no_otp_found'
            ? 'No login code found.'
            : mapped.code === 'flood_wait'
            ? 'Rate limited by Telegram.'
            : 'Unable to retrieve login code.',
        ...(mapped.retryAfterSeconds ? { retryAfterSeconds: mapped.retryAfterSeconds } : {}),
      },
      mapped.httpStatus as 400 | 401 | 403 | 404 | 409 | 429 | 502
    );
  }
});
