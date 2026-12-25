import type { Context, MiddlewareHandler } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import type { AppVariables, Env } from '../types.ts';
import { signToken, verifyToken } from '../services/crypto.ts';
import {
  ensureSchema,
  getMemberById,
  isAppInitialized,
  isMemberUsable,
  resolveCookieSecret,
} from '../services/db.ts';

export const OWNER_COOKIE = 'ta_owner';
export const MEMBER_COOKIE = 'ta_member';
const OWNER_SESSION_SECONDS = 60 * 60 * 24 * 7; // 7 days
const MEMBER_SESSION_SECONDS = 60 * 60 * 24 * 14; // 14 days

type AppContext = Context<{ Bindings: Env; Variables: AppVariables }>;

export function isSecureRequest(c: AppContext): boolean {
  const proto = c.req.header('x-forwarded-proto');
  if (proto) return proto.split(',')[0].trim() === 'https';
  try {
    return new URL(c.req.url).protocol === 'https:';
  } catch {
    return true;
  }
}

export async function issueOwnerCookie(c: AppContext): Promise<void> {
  const secret = await resolveCookieSecret(c.env);
  const exp = Math.floor(Date.now() / 1000) + OWNER_SESSION_SECONDS;
  const token = await signToken({ sub: 'owner', exp }, secret);
  setCookie(c, OWNER_COOKIE, token, {
    httpOnly: true,
    secure: isSecureRequest(c),
    sameSite: 'Strict',
    path: '/',
    maxAge: OWNER_SESSION_SECONDS,
  });
}

export function clearOwnerCookie(c: AppContext): void {
  deleteCookie(c, OWNER_COOKIE, { path: '/' });
}

export async function issueMemberCookie(
  c: AppContext,
  memberId: string,
  memberName: string
): Promise<void> {
  const secret = await resolveCookieSecret(c.env);
  const exp = Math.floor(Date.now() / 1000) + MEMBER_SESSION_SECONDS;
  const token = await signToken({ sub: 'member', mid: memberId, mname: memberName, exp }, secret);
  setCookie(c, MEMBER_COOKIE, token, {
    httpOnly: true,
    secure: isSecureRequest(c),
    sameSite: 'Strict',
    path: '/',
    maxAge: MEMBER_SESSION_SECONDS,
  });
}

export function clearMemberCookie(c: AppContext): void {
  deleteCookie(c, MEMBER_COOKIE, { path: '/' });
}

/**
 * Security headers applied to every response.
 */
export const securityHeadersMiddleware: MiddlewareHandler<{
  Bindings: Env;
  Variables: AppVariables;
}> = async (c, next) => {
  await next();
  c.header('X-Content-Type-Options', 'nosniff');
  c.header('X-Frame-Options', 'DENY');
  c.header('Referrer-Policy', 'no-referrer');
  c.header('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  c.header(
    'Content-Security-Policy',
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'"
  );
  if (c.req.path.startsWith('/api/')) {
    c.header('Cache-Control', 'no-store');
  }
};

/**
 * Ensures D1 schema exists and populates request metadata + initialization flag.
 */
export const bootstrapMiddleware: MiddlewareHandler<{
  Bindings: Env;
  Variables: AppVariables;
}> = async (c, next) => {
  await ensureSchema(c.env.DB);
  const ip =
    c.req.header('cf-connecting-ip') ||
    c.req.header('x-forwarded-for')?.split(',')[0].trim() ||
    'unknown';
  const ua = c.req.header('user-agent') || '';
  c.set('requestIp', ip);
  c.set('userAgent', ua);
  const initialized = await isAppInitialized(c.env.DB);
  c.set('isInitialized', initialized);
  await next();
};

/**
 * Strict Owner RBAC guard.
 */
export const requireOwner: MiddlewareHandler<{
  Bindings: Env;
  Variables: AppVariables;
}> = async (c, next) => {
  const token = getCookie(c, OWNER_COOKIE);
  if (!token) {
    return c.json({ code: 'unauthorized', message: 'Owner authentication required.' }, 401);
  }
  const secret = await resolveCookieSecret(c.env);
  const payload = await verifyToken(token, secret);
  if (!payload || payload.sub !== 'owner') {
    clearOwnerCookie(c);
    return c.json({ code: 'unauthorized', message: 'Invalid or expired owner session.' }, 401);
  }
  c.set('auth', { role: 'owner' });
  await next();
};

/**
 * Strict Member RBAC guard — re-checks live DB status (active/expiry/quota) on every request.
 */
export const requireMember: MiddlewareHandler<{
  Bindings: Env;
  Variables: AppVariables;
}> = async (c, next) => {
  const token = getCookie(c, MEMBER_COOKIE);
  if (!token) {
    return c.json({ code: 'unauthorized', message: 'Member access key required.' }, 401);
  }
  const secret = await resolveCookieSecret(c.env);
  const payload = await verifyToken(token, secret);
  if (!payload || payload.sub !== 'member' || !payload.mid) {
    clearMemberCookie(c);
    return c.json({ code: 'unauthorized', message: 'Invalid or expired session.' }, 401);
  }
  const member = await getMemberById(c.env.DB, payload.mid);
  if (!member) {
    clearMemberCookie(c);
    return c.json({ code: 'unauthorized', message: 'Member not found.' }, 401);
  }
  const usable = isMemberUsable(member);
  if (!usable.ok) {
    clearMemberCookie(c);
    return c.json({ code: usable.reason, message: 'Access key is no longer valid.' }, 403);
  }
  c.set('auth', { role: 'member', memberId: member.id, memberName: member.name });
  await next();
};
