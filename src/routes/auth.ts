import { Hono } from 'hono';
import { getCookie } from 'hono/cookie';
import type { AppVariables, Env } from '../types.ts';
import {
  MEMBER_COOKIE,
  OWNER_COOKIE,
  clearMemberCookie,
  clearOwnerCookie,
  issueMemberCookie,
  issueOwnerCookie,
} from '../middleware/security.ts';
import { normalizeAccessKey, sha256Hex, verifyPassword, verifyToken } from '../services/crypto.ts';
import {
  getConfigs,
  getMemberAccountsMinimal,
  getMemberById,
  getMemberByKeyHash,
  isMemberUsable,
  recordAuditLog,
  resolveCookieSecret,
} from '../services/db.ts';
import { checkRateLimit, resetRateLimit } from '../services/rate-limit.ts';

const MEMBER_KEY_SHAPE = /^OTP-[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}$/;

export const authRoutes = new Hono<{ Bindings: Env; Variables: AppVariables }>();

authRoutes.use('*', async (c, next) => {
  if (!c.get('isInitialized')) {
    return c.json({ code: 'not_initialized', message: 'Application setup is not completed.' }, 503);
  }
  await next();
});

/**
 * Return the currently authenticated role (owner or member) without exposing any admin data to members.
 */
authRoutes.get('/me', async (c) => {
  const secret = await resolveCookieSecret(c.env);

  const ownerToken = getCookie(c, OWNER_COOKIE);
  if (ownerToken) {
    const payload = await verifyToken(ownerToken, secret);
    if (payload?.sub === 'owner') {
      return c.json({ role: 'owner' });
    }
    clearOwnerCookie(c);
  }

  const memberToken = getCookie(c, MEMBER_COOKIE);
  if (memberToken) {
    const payload = await verifyToken(memberToken, secret);
    if (payload?.sub === 'member' && payload.mid) {
      const member = await getMemberById(c.env.DB, payload.mid);
      if (member && isMemberUsable(member).ok) {
        const accounts = await getMemberAccountsMinimal(c.env.DB, member.id);
        return c.json({
          role: 'member',
          member: {
            name: member.name,
            usedCount: member.used_count,
            maxUses: member.max_uses,
            expiresAt: member.expires_at,
          },
          accounts,
        });
      }
    }
    clearMemberCookie(c);
  }

  return c.json({ code: 'unauthorized' }, 401);
});

/**
 * Unified single-page login:
 * - Member access key (OTP-XXXX-XXXX-XXXX) -> signs in as Member
 * - Owner password -> signs in as Owner
 */
authRoutes.post('/login', async (c) => {
  const ip = c.get('requestIp');
  const rl = await checkRateLimit(c.env.DB, `auth_login:${ip}`, 12, 10 * 60 * 1000);
  if (!rl.allowed) {
    return c.json({ code: 'rate_limited', retryAfterSeconds: rl.retryAfterSeconds }, 429);
  }

  let body: Record<string, unknown>;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ code: 'invalid_credentials' }, 400);
  }

  const raw = typeof body.credential === 'string' ? body.credential : '';
  if (!raw.trim()) {
    return c.json({ code: 'invalid_credentials' }, 401);
  }

  const normalizedKey = normalizeAccessKey(raw);
  const looksLikeMemberKey = MEMBER_KEY_SHAPE.test(normalizedKey);

  // 1) Check Member Access Key when formatted like OTP-XXXX-XXXX-XXXX
  if (looksLikeMemberKey) {
    const keyHash = await sha256Hex(normalizedKey);
    const member = await getMemberByKeyHash(c.env.DB, keyHash);
    if (!member) {
      await recordAuditLog(c.env.DB, {
        actorType: 'member',
        actorName: 'Unknown',
        action: 'login',
        status: 'failed',
        ipAddress: ip,
        userAgent: c.get('userAgent'),
        details: 'Invalid access key',
      });
      return c.json({ code: 'invalid_credentials', message: 'Invalid credentials.' }, 401);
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

    clearOwnerCookie(c);
    await resetRateLimit(c.env.DB, `auth_login:${ip}`);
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
      role: 'member',
      member: {
        name: member.name,
        usedCount: member.used_count,
        maxUses: member.max_uses,
        expiresAt: member.expires_at,
      },
      accounts,
    });
  }

  // 2) Check Owner Password
  const cfg = await getConfigs(c.env.DB, ['owner_password_hash', 'owner_password_salt']);
  if (
    cfg.owner_password_hash &&
    cfg.owner_password_salt &&
    (await verifyPassword(raw, cfg.owner_password_hash, cfg.owner_password_salt))
  ) {
    clearMemberCookie(c);
    await resetRateLimit(c.env.DB, `auth_login:${ip}`);
    await issueOwnerCookie(c);
    await recordAuditLog(c.env.DB, {
      actorType: 'owner',
      actorName: 'Owner',
      action: 'login',
      status: 'success',
      ipAddress: ip,
      userAgent: c.get('userAgent'),
      details: 'Owner sign-in',
    });
    return c.json({ ok: true, role: 'owner' });
  }

  await recordAuditLog(c.env.DB, {
    actorType: 'owner',
    actorName: 'Unknown',
    action: 'login',
    status: 'failed',
    ipAddress: ip,
    userAgent: c.get('userAgent'),
    details: 'Invalid password or access key',
  });
  return c.json({ code: 'invalid_credentials', message: 'Invalid credentials.' }, 401);
});

authRoutes.post('/logout', (c) => {
  clearOwnerCookie(c);
  clearMemberCookie(c);
  return c.json({ ok: true });
});
