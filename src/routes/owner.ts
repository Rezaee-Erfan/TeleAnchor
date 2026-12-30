import { Hono } from 'hono';
import type { AppVariables, Env, MemberRecord } from '../types.ts';
import {
  clearOwnerCookie,
  issueOwnerCookie,
  requireOwner,
} from '../middleware/security.ts';
import {
  decryptSecret,
  encryptSecret,
  generateMemberAccessKey,
  hashPassword,
  sha256Hex,
  verifyPassword,
} from '../services/crypto.ts';
import {
  createMember,
  deleteAccountById,
  deleteTempStateByPrefix,
  filterExistingAccountIds,
  getAccountById,
  getConfigs,
  getMemberAccountIds,
  getMemberById,
  getTempState,
  listAccounts,
  listAuditLogs,
  listMembers,
  purgeExpiredTempState,
  recordAuditLog,
  resolveEncryptionKey,
  setConfigs,
  setMemberAccounts,
  setTempState,
  toAccountOwnerView,
  toMemberPublic,
} from '../services/db.ts';
import { fetchOtpWithCooldown } from '../services/otp-relay.ts';
import { checkRateLimit, resetRateLimit } from '../services/rate-limit.ts';
import {
  type DirectLoginState,
  TelegramServiceError,
  listActiveSessions,
  loadGlobalApiCredentials,
  mapTelegramError,
  persistLinkedSession,
  pingSession,
  saveGlobalApiCredentials,
  startDirectLoginStep,
  terminateAllOtherSessions,
  terminateSession,
  validateAndInspectAuthString,
  verifyDirectLogin2FAStep,
  verifyDirectLoginCodeStep,
} from '../services/telegram.ts';

const LOGIN_FLOW_PREFIX = 'acct_login:';
const LOGIN_FLOW_TTL_MS = 10 * 60 * 1000;

export const ownerRoutes = new Hono<{ Bindings: Env; Variables: AppVariables }>();

ownerRoutes.use('*', async (c, next) => {
  if (!c.get('isInitialized')) {
    return c.json({ code: 'not_initialized', message: 'Application setup is not completed.' }, 503);
  }
  await next();
});

function telegramErrorResponse(
  c: { json: (body: unknown, status?: 400 | 401 | 403 | 404 | 409 | 429 | 502) => Response },
  err: unknown
) {
  const mapped = mapTelegramError(err);
  return c.json(
    {
      code: mapped.code,
      message: mapped.message,
      ...(mapped.retryAfterSeconds ? { retryAfterSeconds: mapped.retryAfterSeconds } : {}),
    },
    mapped.httpStatus as 400 | 401 | 403 | 404 | 409 | 429 | 502
  );
}

function sanitizeLabel(raw: unknown, fallback: string): string {
  const s = typeof raw === 'string' ? raw.trim().slice(0, 48) : '';
  return s || fallback;
}

function parseOptionalApi(body: Record<string, unknown>): {
  hasCustom: boolean;
  apiId?: number;
  apiHash?: string;
  error?: string;
} {
  const rawId = body.apiId;
  const rawHash = typeof body.apiHash === 'string' ? body.apiHash.trim() : '';
  const hasId = rawId !== undefined && rawId !== null && String(rawId).trim() !== '';
  const hasHash = rawHash.length > 0;
  if (!hasId && !hasHash) return { hasCustom: false };

  const apiId = Number(rawId);
  if (!Number.isInteger(apiId) || apiId <= 0) {
    return { hasCustom: false, error: 'invalid_api_id' };
  }
  if (!/^[0-9a-fA-F]{32}$/.test(rawHash)) {
    return { hasCustom: false, error: 'invalid_api_hash' };
  }
  return { hasCustom: true, apiId, apiHash: rawHash };
}

// ---------------------------------------------------------------------------
// Owner Authentication
// ---------------------------------------------------------------------------

ownerRoutes.post('/login', async (c) => {
  const ip = c.get('requestIp');
  const rl = await checkRateLimit(c.env.DB, `login:${ip}`, 12, 15 * 60 * 1000);
  if (!rl.allowed) {
    return c.json({ code: 'rate_limited', retryAfterSeconds: rl.retryAfterSeconds }, 429);
  }

  let body: Record<string, unknown>;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ code: 'invalid_credentials' }, 400);
  }

  const password = typeof body.password === 'string' ? body.password : '';
  if (!password) {
    return c.json({ code: 'invalid_credentials' }, 401);
  }

  const cfg = await getConfigs(c.env.DB, ['owner_password_hash', 'owner_password_salt']);
  if (!cfg.owner_password_hash || !cfg.owner_password_salt) {
    return c.json({ code: 'invalid_credentials' }, 401);
  }

  const ok = await verifyPassword(password, cfg.owner_password_hash, cfg.owner_password_salt);
  if (!ok) {
    await recordAuditLog(c.env.DB, {
      actorType: 'owner',
      actorName: 'Owner',
      action: 'login',
      status: 'failed',
      ipAddress: ip,
      userAgent: c.get('userAgent'),
      details: 'Invalid owner password',
    });
    return c.json({ code: 'invalid_credentials', message: 'Invalid password.' }, 401);
  }

  await resetRateLimit(c.env.DB, `login:${ip}`);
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
  return c.json({ ok: true });
});

ownerRoutes.post('/logout', (c) => {
  clearOwnerCookie(c);
  return c.json({ ok: true });
});

// Require Owner cookie for all routes below
ownerRoutes.use('*', requireOwner);

// ---------------------------------------------------------------------------
// Overview
// ---------------------------------------------------------------------------

ownerRoutes.get('/overview', async (c) => {
  const [accounts, keyInfo, members] = await Promise.all([
    listAccounts(c.env.DB),
    resolveEncryptionKey(c.env),
    listMembers(c.env.DB),
  ]);

  const nowMs = Date.now();
  return c.json({
    accounts: accounts.map((a) => toAccountOwnerView(a, { nowMs })),
    encryptionKeySource: keyInfo.source,
    memberStats: {
      total: members.length,
      active: members.filter((m) => m.isActive).length,
    },
  });
});

// ---------------------------------------------------------------------------
// Multi-Account Management
// ---------------------------------------------------------------------------

ownerRoutes.get('/accounts', async (c) => {
  const accounts = await listAccounts(c.env.DB);
  const nowMs = Date.now();
  return c.json({ accounts: accounts.map((a) => toAccountOwnerView(a, { nowMs })) });
});

ownerRoutes.post('/accounts/import', async (c) => {
  let body: Record<string, unknown>;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ code: 'generic', message: 'Invalid JSON body.' }, 400);
  }

  const authString = typeof body.authString === 'string' ? body.authString.trim() : '';
  if (!authString) {
    return c.json({ code: 'invalid_auth_string', message: 'Session string required.' }, 400);
  }

  const targetAccountId =
    typeof body.accountId === 'string' && body.accountId.trim()
      ? body.accountId.trim()
      : undefined;

  if (targetAccountId) {
    const existing = await getAccountById(c.env.DB, targetAccountId);
    if (!existing) {
      return c.json({ code: 'account_not_found', message: 'Account not found.' }, 404);
    }
  }

  const customApi = parseOptionalApi(body);
  if (customApi.error) {
    return c.json({ code: customApi.error, message: 'Invalid API credentials.' }, 400);
  }

  try {
    let apiId = customApi.apiId;
    let apiHash = customApi.apiHash;
    if (!customApi.hasCustom) {
      const globalApi = await loadGlobalApiCredentials(c.env);
      apiId = globalApi.apiId;
      apiHash = globalApi.apiHash;
    }

    const { meta, sessionCreatedAt } = await validateAndInspectAuthString({
      apiId: apiId!,
      apiHash: apiHash!,
      authString,
    });

    const label = sanitizeLabel(body.label, meta.firstName || 'Telegram Account');
    const savedId = await persistLinkedSession(c.env, {
      label,
      apiId: customApi.apiId,
      apiHash: customApi.apiHash,
      storeCustomApi: customApi.hasCustom,
      authString,
      meta,
      sessionCreatedAt,
      targetAccountId,
    });

    const saved = await getAccountById(c.env.DB, savedId);
    await recordAuditLog(c.env.DB, {
      actorType: 'owner',
      actorName: 'Owner',
      action: 'session_linked',
      status: 'success',
      ipAddress: c.get('requestIp'),
      userAgent: c.get('userAgent'),
      accountId: savedId,
      accountLabel: saved?.label ?? label,
      details: `${targetAccountId ? 'Re-linked' : 'Added'} via session import (${meta.maskedPhone})`,
    });

    return c.json({ ok: true, account: saved ? toAccountOwnerView(saved) : null }, targetAccountId ? 200 : 201);
  } catch (err) {
    return telegramErrorResponse(c, err);
  }
});

ownerRoutes.post('/accounts/login/start', async (c) => {
  await purgeExpiredTempState(c.env.DB);
  let body: Record<string, unknown>;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ code: 'generic', message: 'Invalid JSON body.' }, 400);
  }

  const rawPhone = typeof body.phone === 'string' ? body.phone.trim().replace(/[\s-]/g, '') : '';
  if (!/^\+?\d{7,16}$/.test(rawPhone)) {
    return c.json({ code: 'invalid_phone', message: 'Invalid phone number.' }, 400);
  }
  const phone = rawPhone.startsWith('+') ? rawPhone : `+${rawPhone}`;

  const targetAccountId =
    typeof body.accountId === 'string' && body.accountId.trim()
      ? body.accountId.trim()
      : undefined;
  let existingLabel = 'Telegram Account';
  if (targetAccountId) {
    const existing = await getAccountById(c.env.DB, targetAccountId);
    if (!existing) {
      return c.json({ code: 'account_not_found', message: 'Account not found.' }, 404);
    }
    existingLabel = existing.label;
  }

  const customApi = parseOptionalApi(body);
  if (customApi.error) {
    return c.json({ code: customApi.error, message: 'Invalid API credentials.' }, 400);
  }

  try {
    let apiId = customApi.apiId;
    let apiHash = customApi.apiHash;
    if (!customApi.hasCustom) {
      const globalApi = await loadGlobalApiCredentials(c.env);
      apiId = globalApi.apiId;
      apiHash = globalApi.apiHash;
    }

    const sent = await startDirectLoginStep({
      apiId: apiId!,
      apiHash: apiHash!,
      phone,
    });

    const flowId = crypto.randomUUID();
    const state: DirectLoginState = {
      stage: 'awaiting_code',
      phone,
      phoneCodeHash: sent.phoneCodeHash,
      apiId: apiId!,
      apiHash: apiHash!,
      hasCustomApi: customApi.hasCustom,
      label: sanitizeLabel(body.label, existingLabel),
      targetAccountId,
      storageDump: sent.storageDump,
      purpose: targetAccountId ? 'account_relink' : 'account_add',
    };

    const { key } = await resolveEncryptionKey(c.env);
    await setTempState(
      c.env.DB,
      `${LOGIN_FLOW_PREFIX}${flowId}`,
      await encryptSecret(JSON.stringify(state), key),
      LOGIN_FLOW_TTL_MS
    );

    return c.json({ ok: true, flowId });
  } catch (err) {
    return telegramErrorResponse(c, err);
  }
});

ownerRoutes.post('/accounts/login/verify', async (c) => {
  await purgeExpiredTempState(c.env.DB);
  let body: Record<string, unknown>;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ code: 'generic', message: 'Invalid JSON body.' }, 400);
  }

  const flowId = typeof body.flowId === 'string' ? body.flowId.trim() : '';
  const code = typeof body.code === 'string' ? body.code.trim().replace(/[\s-]+/g, '') : '';
  const password = typeof body.password === 'string' ? body.password : '';
  if (!flowId) {
    return c.json({ code: 'temp_state_missing', message: 'Flow ID is required.' }, 400);
  }

  const encState = await getTempState(c.env.DB, `${LOGIN_FLOW_PREFIX}${flowId}`);
  if (!encState) {
    return c.json({ code: 'temp_state_missing', message: 'Login session expired.' }, 400);
  }

  try {
    const { key } = await resolveEncryptionKey(c.env);
    const state = JSON.parse(await decryptSecret(encState, key)) as DirectLoginState;
    if (state.purpose !== 'account_add' && state.purpose !== 'account_relink') {
      throw new TelegramServiceError('generic', 'Invalid login flow state.', 400);
    }

    let authString: string;
    let meta;
    let sessionCreatedAt: string | null;

    if (state.stage === 'awaiting_code') {
      if (!code) {
        return c.json({ code: 'invalid_code', message: 'Verification code required.' }, 400);
      }
      const outcome = await verifyDirectLoginCodeStep(state, code);
      if (outcome.status === 'password_required') {
        const updated: DirectLoginState = {
          ...state,
          stage: 'awaiting_2fa',
          storageDump: outcome.storageDump,
        };
        await setTempState(
          c.env.DB,
          `${LOGIN_FLOW_PREFIX}${flowId}`,
          await encryptSecret(JSON.stringify(updated), key),
          LOGIN_FLOW_TTL_MS
        );
        return c.json({ ok: true, passwordRequired: true });
      }
      authString = outcome.authString;
      meta = outcome.meta;
      sessionCreatedAt = outcome.sessionCreatedAt;
    } else {
      if (!password) {
        return c.json({ code: 'invalid_2fa_password', message: '2FA password required.' }, 400);
      }
      const outcome = await verifyDirectLogin2FAStep(state, password);
      authString = outcome.authString;
      meta = outcome.meta;
      sessionCreatedAt = outcome.sessionCreatedAt;
    }

    const label = sanitizeLabel(state.label, meta.firstName || 'Telegram Account');
    const savedId = await persistLinkedSession(c.env, {
      label,
      apiId: state.hasCustomApi ? state.apiId : undefined,
      apiHash: state.hasCustomApi ? state.apiHash : undefined,
      storeCustomApi: Boolean(state.hasCustomApi),
      authString,
      meta,
      sessionCreatedAt,
      targetAccountId: state.targetAccountId,
    });
    await deleteTempStateByPrefix(c.env.DB, `${LOGIN_FLOW_PREFIX}${flowId}`);

    const saved = await getAccountById(c.env.DB, savedId);
    await recordAuditLog(c.env.DB, {
      actorType: 'owner',
      actorName: 'Owner',
      action: 'session_linked',
      status: 'success',
      ipAddress: c.get('requestIp'),
      userAgent: c.get('userAgent'),
      accountId: savedId,
      accountLabel: saved?.label ?? label,
      details: `${state.targetAccountId ? 'Re-linked' : 'Added'} via direct login (${meta.maskedPhone})`,
    });

    return c.json({
      ok: true,
      passwordRequired: false,
      account: saved ? toAccountOwnerView(saved) : null,
    });
  } catch (err) {
    return telegramErrorResponse(c, err);
  }
});

ownerRoutes.patch('/accounts/:id', async (c) => {
  const id = c.req.param('id');
  const existing = await getAccountById(c.env.DB, id);
  if (!existing) {
    return c.json({ code: 'account_not_found', message: 'Account not found.' }, 404);
  }
  let body: Record<string, unknown>;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ code: 'generic', message: 'Invalid JSON body.' }, 400);
  }
  const label = sanitizeLabel(body.label, existing.label);
  await c.env.DB.prepare('UPDATE telegram_accounts SET label = ? WHERE id = ?')
    .bind(label, id)
    .run();
  const updated = await getAccountById(c.env.DB, id);
  await recordAuditLog(c.env.DB, {
    actorType: 'owner',
    actorName: 'Owner',
    action: 'settings_updated',
    status: 'success',
    ipAddress: c.get('requestIp'),
    userAgent: c.get('userAgent'),
    accountId: id,
    accountLabel: label,
    details: `Renamed account to "${label}"`,
  });
  return c.json({ ok: true, account: updated ? toAccountOwnerView(updated) : null });
});

ownerRoutes.delete('/accounts/:id', async (c) => {
  const id = c.req.param('id');
  const existing = await getAccountById(c.env.DB, id);
  if (!existing) {
    return c.json({ code: 'account_not_found', message: 'Account not found.' }, 404);
  }
  await deleteAccountById(c.env.DB, id);
  await recordAuditLog(c.env.DB, {
    actorType: 'owner',
    actorName: 'Owner',
    action: 'session_kill',
    status: 'success',
    ipAddress: c.get('requestIp'),
    userAgent: c.get('userAgent'),
    accountId: id,
    accountLabel: existing.label,
    details: `Removed account "${existing.label}"`,
  });
  return c.json({ ok: true });
});

// Scoped OTP fetch (supports optional { force: true } for Owner cache bypass)
ownerRoutes.post('/accounts/:id/otp', async (c) => {
  const accountId = c.req.param('id');
  const account = await getAccountById(c.env.DB, accountId);
  if (!account) {
    return c.json({ code: 'account_not_found', message: 'Account not found.' }, 404);
  }
  let force = c.req.query('force') === '1' || c.req.query('force') === 'true';
  if (!force) {
    try {
      const text = await c.req.text();
      if (text.trim()) {
        const body = JSON.parse(text) as Record<string, unknown>;
        force = body.force === true;
      }
    } catch {
      // ignore empty/invalid body
    }
  }
  try {
    const otp = await fetchOtpWithCooldown(c.env, accountId, { force });
    await recordAuditLog(c.env.DB, {
      actorType: 'owner',
      actorName: 'Owner',
      action: 'otp_fetch',
      status: 'success',
      ipAddress: c.get('requestIp'),
      userAgent: c.get('userAgent'),
      accountId,
      accountLabel: account.label,
      details: otp.cached ? 'Returned cached OTP' : 'Fetched OTP from 777000',
    });
    return c.json(otp);
  } catch (err) {
    const mapped = mapTelegramError(err);
    await recordAuditLog(c.env.DB, {
      actorType: 'owner',
      actorName: 'Owner',
      action: 'otp_fetch',
      status: 'failed',
      ipAddress: c.get('requestIp'),
      userAgent: c.get('userAgent'),
      accountId,
      accountLabel: account.label,
      details: mapped.code,
    });
    return telegramErrorResponse(c, err);
  }
});

// Scoped Ping
ownerRoutes.post('/accounts/:id/ping', async (c) => {
  const accountId = c.req.param('id');
  const account = await getAccountById(c.env.DB, accountId);
  if (!account) {
    return c.json({ code: 'account_not_found', message: 'Account not found.' }, 404);
  }
  try {
    await pingSession(c.env, accountId);
    const updated = await getAccountById(c.env.DB, accountId);
    await recordAuditLog(c.env.DB, {
      actorType: 'owner',
      actorName: 'Owner',
      action: 'keepalive_ping',
      status: 'success',
      ipAddress: c.get('requestIp'),
      userAgent: c.get('userAgent'),
      accountId,
      accountLabel: account.label,
      details: 'Manual health check succeeded',
    });
    return c.json({ ok: true, account: updated ? toAccountOwnerView(updated) : null });
  } catch (err) {
    const mapped = mapTelegramError(err);
    await recordAuditLog(c.env.DB, {
      actorType: 'owner',
      actorName: 'Owner',
      action: 'keepalive_ping',
      status: 'failed',
      ipAddress: c.get('requestIp'),
      userAgent: c.get('userAgent'),
      accountId,
      accountLabel: account.label,
      details: mapped.code,
    });
    return telegramErrorResponse(c, err);
  }
});

// Scoped Active Sessions Kill-Switch
ownerRoutes.get('/accounts/:id/sessions', async (c) => {
  const accountId = c.req.param('id');
  const account = await getAccountById(c.env.DB, accountId);
  if (!account) {
    return c.json({ code: 'account_not_found', message: 'Account not found.' }, 404);
  }
  try {
    const sessions = await listActiveSessions(c.env, accountId);
    return c.json({ sessions });
  } catch (err) {
    return telegramErrorResponse(c, err);
  }
});

ownerRoutes.delete('/accounts/:id/sessions', async (c) => {
  const accountId = c.req.param('id');
  const account = await getAccountById(c.env.DB, accountId);
  if (!account) {
    return c.json({ code: 'account_not_found', message: 'Account not found.' }, 404);
  }
  try {
    await terminateAllOtherSessions(c.env, accountId);
    await recordAuditLog(c.env.DB, {
      actorType: 'owner',
      actorName: 'Owner',
      action: 'session_kill',
      status: 'success',
      ipAddress: c.get('requestIp'),
      userAgent: c.get('userAgent'),
      accountId,
      accountLabel: account.label,
      details: 'Terminated all other sessions',
    });
    return c.json({ ok: true });
  } catch (err) {
    const mapped = mapTelegramError(err);
    await recordAuditLog(c.env.DB, {
      actorType: 'owner',
      actorName: 'Owner',
      action: 'session_kill',
      status: 'failed',
      ipAddress: c.get('requestIp'),
      userAgent: c.get('userAgent'),
      accountId,
      accountLabel: account.label,
      details: mapped.code,
    });
    return telegramErrorResponse(c, err);
  }
});

ownerRoutes.delete('/accounts/:id/sessions/:hash', async (c) => {
  const accountId = c.req.param('id');
  const hash = c.req.param('hash');
  const account = await getAccountById(c.env.DB, accountId);
  if (!account) {
    return c.json({ code: 'account_not_found', message: 'Account not found.' }, 404);
  }
  try {
    if (hash === 'others') {
      await terminateAllOtherSessions(c.env, accountId);
    } else {
      await terminateSession(c.env, accountId, hash, false);
    }
    await recordAuditLog(c.env.DB, {
      actorType: 'owner',
      actorName: 'Owner',
      action: 'session_kill',
      status: 'success',
      ipAddress: c.get('requestIp'),
      userAgent: c.get('userAgent'),
      accountId,
      accountLabel: account.label,
      details: hash === 'others' ? 'Terminated all other sessions' : `Terminated session ${hash}`,
    });
    return c.json({ ok: true });
  } catch (err) {
    const mapped = mapTelegramError(err);
    await recordAuditLog(c.env.DB, {
      actorType: 'owner',
      actorName: 'Owner',
      action: 'session_kill',
      status: 'failed',
      ipAddress: c.get('requestIp'),
      userAgent: c.get('userAgent'),
      accountId,
      accountLabel: account.label,
      details: `${mapped.code} (${hash})`,
    });
    return telegramErrorResponse(c, err);
  }
});

// ---------------------------------------------------------------------------
// Team Members Manager (with account scoping)
// ---------------------------------------------------------------------------

ownerRoutes.get('/members', async (c) => {
  const members = await listMembers(c.env.DB);
  return c.json({ members });
});

ownerRoutes.post('/members', async (c) => {
  let body: Record<string, unknown>;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ code: 'generic', message: 'Invalid JSON body.' }, 400);
  }

  const name = typeof body.name === 'string' ? body.name.trim().slice(0, 64) : '';
  if (!name) {
    return c.json({ code: 'generic', message: 'Member label is required.' }, 400);
  }

  let requestedAccountIds: string[] = Array.isArray(body.accountIds)
    ? body.accountIds.filter((x): x is string => typeof x === 'string')
    : [];

  // If omitted and only 1 account exists, auto-assign it for frictionless mobile UX
  if (requestedAccountIds.length === 0) {
    const all = await listAccounts(c.env.DB);
    if (all.length === 1) {
      requestedAccountIds = [all[0].id];
    }
  }
  const validAccountIds = await filterExistingAccountIds(c.env.DB, requestedAccountIds);
  if (validAccountIds.length === 0) {
    return c.json({ code: 'accounts_required', message: 'Assign at least one account.' }, 400);
  }

  let maxUses: number | null = null;
  if (body.maxUses !== undefined && body.maxUses !== null && body.maxUses !== '') {
    const parsed = Number(body.maxUses);
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > 100_000) {
      return c.json({ code: 'generic', message: 'maxUses must be a positive integer.' }, 400);
    }
    maxUses = parsed;
  }

  let expiresAt: string | null = null;
  if (typeof body.expiresAt === 'string' && body.expiresAt.trim().length > 0) {
    const ms = Date.parse(body.expiresAt);
    if (Number.isNaN(ms) || ms <= Date.now()) {
      return c.json({ code: 'generic', message: 'Expiration must be a valid future date.' }, 400);
    }
    expiresAt = new Date(ms).toISOString();
  }

  const { key, prefix } = generateMemberAccessKey();
  const accessKeyHash = await sha256Hex(key);
  const id = crypto.randomUUID();

  const member = await createMember(c.env.DB, {
    id,
    name,
    accessKeyHash,
    keyPrefix: prefix,
    maxUses,
    expiresAt,
    accountIds: validAccountIds,
  });

  await recordAuditLog(c.env.DB, {
    actorType: 'owner',
    actorName: 'Owner',
    action: 'member_created',
    status: 'success',
    ipAddress: c.get('requestIp'),
    userAgent: c.get('userAgent'),
    details: `Created key ${prefix} for "${name}" (${validAccountIds.length} account${validAccountIds.length === 1 ? '' : 's'})`,
  });

  const origin = new URL(c.req.url).origin;
  return c.json(
    {
      ok: true,
      member,
      accessKey: key,
      shareUrl: `${origin}/#key=${encodeURIComponent(key)}`,
    },
    201
  );
});

ownerRoutes.patch('/members/:id', async (c) => {
  const id = c.req.param('id');
  const existing = await getMemberById(c.env.DB, id);
  if (!existing) {
    return c.json({ code: 'generic', message: 'Member not found.' }, 404);
  }

  let body: Record<string, unknown>;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ code: 'generic', message: 'Invalid JSON body.' }, 400);
  }

  const nextActive =
    typeof body.isActive === 'boolean' ? (body.isActive ? 1 : 0) : existing.is_active;
  const nextName =
    typeof body.name === 'string' && body.name.trim()
      ? body.name.trim().slice(0, 64)
      : existing.name;

  // Validate accountIds BEFORE mutating members so invalid requests never cause partial writes.
  let validAccountIds: string[] | null = null;
  if (Array.isArray(body.accountIds)) {
    validAccountIds = await filterExistingAccountIds(
      c.env.DB,
      body.accountIds.filter((x): x is string => typeof x === 'string')
    );
    if (validAccountIds.length === 0) {
      return c.json({ code: 'accounts_required', message: 'Assign at least one account.' }, 400);
    }
  }

  await c.env.DB.prepare('UPDATE members SET is_active = ?, name = ? WHERE id = ?')
    .bind(nextActive, nextName, id)
    .run();

  if (validAccountIds) {
    await setMemberAccounts(c.env.DB, id, validAccountIds);
  }

  const updated = (await getMemberById(c.env.DB, id)) as MemberRecord;
  const accountIds = await getMemberAccountIds(c.env.DB, id);
  await recordAuditLog(c.env.DB, {
    actorType: 'owner',
    actorName: 'Owner',
    action: 'member_updated',
    status: 'success',
    ipAddress: c.get('requestIp'),
    userAgent: c.get('userAgent'),
    details: `${nextActive === 1 ? 'Activated' : 'Revoked'} "${nextName}"`,
  });

  return c.json({ ok: true, member: toMemberPublic(updated, accountIds) });
});

ownerRoutes.delete('/members/:id', async (c) => {
  const id = c.req.param('id');
  const existing = await getMemberById(c.env.DB, id);
  if (!existing) {
    return c.json({ code: 'generic', message: 'Member not found.' }, 404);
  }

  await c.env.DB.batch([
    c.env.DB.prepare('DELETE FROM member_accounts WHERE member_id = ?').bind(id),
    c.env.DB.prepare('DELETE FROM members WHERE id = ?').bind(id),
  ]);
  await recordAuditLog(c.env.DB, {
    actorType: 'owner',
    actorName: 'Owner',
    action: 'member_deleted',
    status: 'success',
    ipAddress: c.get('requestIp'),
    userAgent: c.get('userAgent'),
    details: `Deleted "${existing.name}" (${existing.key_prefix})`,
  });

  return c.json({ ok: true });
});

// ---------------------------------------------------------------------------
// Audit Log
// ---------------------------------------------------------------------------

ownerRoutes.get('/audit', async (c) => {
  const action = c.req.query('action');
  const actorType = c.req.query('actorType');
  const accountId = c.req.query('accountId');
  const limitParam = Number(c.req.query('limit') || '100');
  const logs = await listAuditLogs(c.env.DB, {
    action,
    actorType,
    accountId,
    limit: Number.isFinite(limitParam) ? limitParam : 100,
  });
  return c.json({ logs });
});

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

ownerRoutes.post('/settings/password', async (c) => {
  let body: Record<string, unknown>;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ code: 'generic', message: 'Invalid JSON body.' }, 400);
  }

  const currentPassword = typeof body.currentPassword === 'string' ? body.currentPassword : '';
  const newPassword = typeof body.newPassword === 'string' ? body.newPassword : '';
  if (newPassword.length < 10) {
    return c.json({ code: 'password_too_short', message: 'New password must be at least 10 characters.' }, 400);
  }

  const cfg = await getConfigs(c.env.DB, ['owner_password_hash', 'owner_password_salt']);
  const valid =
    cfg.owner_password_hash &&
    cfg.owner_password_salt &&
    (await verifyPassword(currentPassword, cfg.owner_password_hash, cfg.owner_password_salt));
  if (!valid) {
    return c.json({ code: 'invalid_password', message: 'Current password is incorrect.' }, 401);
  }

  const { hash, salt } = await hashPassword(newPassword);
  await setConfigs(c.env.DB, [
    ['owner_password_hash', hash],
    ['owner_password_salt', salt],
  ]);
  await recordAuditLog(c.env.DB, {
    actorType: 'owner',
    actorName: 'Owner',
    action: 'settings_updated',
    status: 'success',
    ipAddress: c.get('requestIp'),
    userAgent: c.get('userAgent'),
    details: 'Owner password rotated',
  });
  await issueOwnerCookie(c);
  return c.json({ ok: true });
});

ownerRoutes.post('/settings/api', async (c) => {
  let body: Record<string, unknown>;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ code: 'generic', message: 'Invalid JSON body.' }, 400);
  }

  const apiId = Number(body.apiId);
  const apiHash = typeof body.apiHash === 'string' ? body.apiHash.trim() : '';
  if (!Number.isInteger(apiId) || apiId <= 0) {
    return c.json({ code: 'invalid_api_id', message: 'Invalid API ID.' }, 400);
  }
  if (!/^[0-9a-fA-F]{32}$/.test(apiHash)) {
    return c.json({ code: 'invalid_api_hash', message: 'Invalid API Hash.' }, 400);
  }

  await saveGlobalApiCredentials(c.env, apiId, apiHash);
  await recordAuditLog(c.env.DB, {
    actorType: 'owner',
    actorName: 'Owner',
    action: 'settings_updated',
    status: 'success',
    ipAddress: c.get('requestIp'),
    userAgent: c.get('userAgent'),
    details: 'Updated global Telegram API credentials',
  });

  return c.json({ ok: true });
});
