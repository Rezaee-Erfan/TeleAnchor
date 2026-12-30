import { Hono } from 'hono';
import type { AppVariables, Env } from '../types.ts';
import { issueOwnerCookie } from '../middleware/security.ts';
import { decryptSecret, encryptSecret, hashPassword } from '../services/crypto.ts';
import {
  clearAllTempState,
  getTempState,
  purgeExpiredTempState,
  recordAuditLog,
  resolveEncryptionKey,
  setConfigs,
  setTempState,
} from '../services/db.ts';
import { checkRateLimit } from '../services/rate-limit.ts';
import {
  type DirectLoginState,
  TelegramServiceError,
  mapTelegramError,
  persistLinkedSession,
  saveGlobalApiCredentials,
  startDirectLoginStep,
  validateAndInspectAuthString,
  verifyDirectLogin2FAStep,
  verifyDirectLoginCodeStep,
} from '../services/telegram.ts';

const TEMP_FLOW_PREFIX = 'setup:';
const TEMP_FLOW_TTL_MS = 10 * 60 * 1000;

export const setupRoutes = new Hono<{ Bindings: Env; Variables: AppVariables }>();

setupRoutes.use('*', async (c, next) => {
  if (c.get('isInitialized')) {
    return c.json({ code: 'setup_locked', message: 'Setup is permanently locked.' }, 403);
  }
  await purgeExpiredTempState(c.env.DB);
  const ip = c.get('requestIp');
  const rl = await checkRateLimit(c.env.DB, `setup:${ip}`, 30, 5 * 60 * 1000);
  if (!rl.allowed) {
    return c.json({ code: 'rate_limited', retryAfterSeconds: rl.retryAfterSeconds }, 429);
  }
  await next();
});

function validatePassword(pw: unknown): string | null {
  if (typeof pw !== 'string' || pw.length < 10) return null;
  return pw;
}

function validateApiCreds(apiIdRaw: unknown, apiHashRaw: unknown): { apiId: number; apiHash: string } | null {
  const apiId = Number(apiIdRaw);
  const apiHash = typeof apiHashRaw === 'string' ? apiHashRaw.trim() : '';
  if (!Number.isInteger(apiId) || apiId <= 0) return null;
  if (!/^[0-9a-fA-F]{32}$/.test(apiHash)) return null;
  return { apiId, apiHash };
}

function normalizePhone(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.trim().replace(/[\s-]/g, '');
  if (!/^\+?\d{7,16}$/.test(cleaned)) return null;
  return cleaned.startsWith('+') ? cleaned : `+${cleaned}`;
}

function sanitizeLabel(raw: unknown, fallback: string): string {
  const trimmed = typeof raw === 'string' ? raw.trim().slice(0, 48) : '';
  return trimmed || fallback;
}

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

setupRoutes.get('/status', (c) => c.json({ initialized: false }));

setupRoutes.post('/complete-import', async (c) => {
  let body: Record<string, unknown>;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ code: 'generic', message: 'Invalid JSON body.' }, 400);
  }

  const ownerPassword = validatePassword(body.ownerPassword);
  if (!ownerPassword) {
    return c.json({ code: 'password_too_short', message: 'Password must be at least 10 characters.' }, 400);
  }
  const apiCreds = validateApiCreds(body.apiId, body.apiHash);
  if (!apiCreds) {
    return c.json({ code: 'invalid_api_id', message: 'Invalid API ID or API Hash.' }, 400);
  }
  const authString = typeof body.authString === 'string' ? body.authString.trim() : '';
  if (!authString) {
    return c.json({ code: 'invalid_auth_string', message: 'Auth string is required.' }, 400);
  }
  const label = sanitizeLabel(body.label, 'Primary Account');

  try {
    const { meta, sessionCreatedAt } = await validateAndInspectAuthString({
      apiId: apiCreds.apiId,
      apiHash: apiCreds.apiHash,
      authString,
    });

    const { hash, salt } = await hashPassword(ownerPassword);
    await saveGlobalApiCredentials(c.env, apiCreds.apiId, apiCreds.apiHash);
    const accountId = await persistLinkedSession(c.env, {
      label,
      authString,
      meta,
      sessionCreatedAt,
    });
    await setConfigs(c.env.DB, [
      ['owner_password_hash', hash],
      ['owner_password_salt', salt],
      ['is_initialized', 'true'],
    ]);
    await clearAllTempState(c.env.DB);

    await recordAuditLog(c.env.DB, {
      actorType: 'owner',
      actorName: 'Owner',
      action: 'setup_completed',
      status: 'success',
      ipAddress: c.get('requestIp'),
      userAgent: c.get('userAgent'),
      accountId,
      accountLabel: label,
      details: 'Initialized via imported session',
    });
    await recordAuditLog(c.env.DB, {
      actorType: 'owner',
      actorName: 'Owner',
      action: 'session_linked',
      status: 'success',
      ipAddress: c.get('requestIp'),
      userAgent: c.get('userAgent'),
      accountId,
      accountLabel: label,
      details: `Linked ${meta.firstName} (${meta.maskedPhone})`,
    });

    await issueOwnerCookie(c);
    return c.json({ ok: true, accountId, account: meta });
  } catch (err) {
    return telegramErrorResponse(c, err);
  }
});

setupRoutes.post('/direct/send-code', async (c) => {
  let body: Record<string, unknown>;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ code: 'generic', message: 'Invalid JSON body.' }, 400);
  }

  const ownerPassword = validatePassword(body.ownerPassword);
  if (!ownerPassword) {
    return c.json({ code: 'password_too_short', message: 'Password must be at least 10 characters.' }, 400);
  }
  const apiCreds = validateApiCreds(body.apiId, body.apiHash);
  if (!apiCreds) {
    return c.json({ code: 'invalid_api_id', message: 'Invalid API ID or API Hash.' }, 400);
  }
  const phone = normalizePhone(body.phone);
  if (!phone) {
    return c.json({ code: 'invalid_phone', message: 'Invalid phone number.' }, 400);
  }
  const label = sanitizeLabel(body.label, 'Primary Account');

  try {
    const [{ hash, salt }, sent] = await Promise.all([
      hashPassword(ownerPassword),
      startDirectLoginStep({
        apiId: apiCreds.apiId,
        apiHash: apiCreds.apiHash,
        phone,
      }),
    ]);

    const flowId = crypto.randomUUID();
    const state: DirectLoginState = {
      stage: 'awaiting_code',
      phone,
      phoneCodeHash: sent.phoneCodeHash,
      apiId: apiCreds.apiId,
      apiHash: apiCreds.apiHash,
      label,
      storageDump: sent.storageDump,
      ownerPasswordHash: hash,
      ownerPasswordSalt: salt,
      purpose: 'setup',
    };

    const { key } = await resolveEncryptionKey(c.env);
    await setTempState(
      c.env.DB,
      `${TEMP_FLOW_PREFIX}${flowId}`,
      await encryptSecret(JSON.stringify(state), key),
      TEMP_FLOW_TTL_MS
    );

    return c.json({ ok: true, flowId });
  } catch (err) {
    return telegramErrorResponse(c, err);
  }
});

setupRoutes.post('/direct/verify-code', async (c) => {
  let body: Record<string, unknown>;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ code: 'generic', message: 'Invalid JSON body.' }, 400);
  }

  const flowId = typeof body.flowId === 'string' ? body.flowId.trim() : '';
  const code = typeof body.code === 'string' ? body.code.trim().replace(/[\s-]+/g, '') : '';
  if (!flowId || !code) {
    return c.json({ code: 'invalid_code', message: 'Flow ID and code are required.' }, 400);
  }

  const encState = await getTempState(c.env.DB, `${TEMP_FLOW_PREFIX}${flowId}`);
  if (!encState) {
    return c.json({ code: 'temp_state_missing', message: 'Login session expired.' }, 400);
  }

  try {
    const { key } = await resolveEncryptionKey(c.env);
    const state = JSON.parse(await decryptSecret(encState, key)) as DirectLoginState;
    if (state.purpose !== 'setup' || !state.ownerPasswordHash || !state.ownerPasswordSalt) {
      throw new TelegramServiceError('generic', 'Invalid login flow state.', 400);
    }

    const outcome = await verifyDirectLoginCodeStep(state, code);
    if (outcome.status === 'password_required') {
      const updatedState: DirectLoginState = {
        ...state,
        stage: 'awaiting_2fa',
        storageDump: outcome.storageDump,
      };
      await setTempState(
        c.env.DB,
        `${TEMP_FLOW_PREFIX}${flowId}`,
        await encryptSecret(JSON.stringify(updatedState), key),
        TEMP_FLOW_TTL_MS
      );
      return c.json({ ok: true, passwordRequired: true });
    }

    const label = sanitizeLabel(state.label, 'Primary Account');
    await saveGlobalApiCredentials(c.env, state.apiId, state.apiHash);
    const accountId = await persistLinkedSession(c.env, {
      label,
      authString: outcome.authString,
      meta: outcome.meta,
      sessionCreatedAt: outcome.sessionCreatedAt,
    });
    await setConfigs(c.env.DB, [
      ['owner_password_hash', state.ownerPasswordHash],
      ['owner_password_salt', state.ownerPasswordSalt],
      ['is_initialized', 'true'],
    ]);
    await clearAllTempState(c.env.DB);

    await recordAuditLog(c.env.DB, {
      actorType: 'owner',
      actorName: 'Owner',
      action: 'setup_completed',
      status: 'success',
      ipAddress: c.get('requestIp'),
      userAgent: c.get('userAgent'),
      accountId,
      accountLabel: label,
      details: 'Initialized via direct login',
    });
    await recordAuditLog(c.env.DB, {
      actorType: 'owner',
      actorName: 'Owner',
      action: 'session_linked',
      status: 'success',
      ipAddress: c.get('requestIp'),
      userAgent: c.get('userAgent'),
      accountId,
      accountLabel: label,
      details: `Linked ${outcome.meta.firstName} (${outcome.meta.maskedPhone})`,
    });

    await issueOwnerCookie(c);
    return c.json({ ok: true, passwordRequired: false, accountId, account: outcome.meta });
  } catch (err) {
    return telegramErrorResponse(c, err);
  }
});

setupRoutes.post('/direct/verify-2fa', async (c) => {
  let body: Record<string, unknown>;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ code: 'generic', message: 'Invalid JSON body.' }, 400);
  }

  const flowId = typeof body.flowId === 'string' ? body.flowId.trim() : '';
  const password = typeof body.password === 'string' ? body.password : '';
  if (!flowId || !password) {
    return c.json({ code: 'invalid_2fa_password', message: 'Flow ID and password are required.' }, 400);
  }

  const encState = await getTempState(c.env.DB, `${TEMP_FLOW_PREFIX}${flowId}`);
  if (!encState) {
    return c.json({ code: 'temp_state_missing', message: 'Login session expired.' }, 400);
  }

  try {
    const { key } = await resolveEncryptionKey(c.env);
    const state = JSON.parse(await decryptSecret(encState, key)) as DirectLoginState;
    if (state.purpose !== 'setup' || !state.ownerPasswordHash || !state.ownerPasswordSalt) {
      throw new TelegramServiceError('generic', 'Invalid login flow state.', 400);
    }

    const outcome = await verifyDirectLogin2FAStep(state, password);
    const label = sanitizeLabel(state.label, 'Primary Account');

    await saveGlobalApiCredentials(c.env, state.apiId, state.apiHash);
    const accountId = await persistLinkedSession(c.env, {
      label,
      authString: outcome.authString,
      meta: outcome.meta,
      sessionCreatedAt: outcome.sessionCreatedAt,
    });
    await setConfigs(c.env.DB, [
      ['owner_password_hash', state.ownerPasswordHash],
      ['owner_password_salt', state.ownerPasswordSalt],
      ['is_initialized', 'true'],
    ]);
    await clearAllTempState(c.env.DB);

    await recordAuditLog(c.env.DB, {
      actorType: 'owner',
      actorName: 'Owner',
      action: 'setup_completed',
      status: 'success',
      ipAddress: c.get('requestIp'),
      userAgent: c.get('userAgent'),
      accountId,
      accountLabel: label,
      details: 'Initialized via direct login + 2FA',
    });
    await recordAuditLog(c.env.DB, {
      actorType: 'owner',
      actorName: 'Owner',
      action: 'session_linked',
      status: 'success',
      ipAddress: c.get('requestIp'),
      userAgent: c.get('userAgent'),
      accountId,
      accountLabel: label,
      details: `Linked ${outcome.meta.firstName} (${outcome.meta.maskedPhone})`,
    });

    await issueOwnerCookie(c);
    return c.json({ ok: true, accountId, account: outcome.meta });
  } catch (err) {
    return telegramErrorResponse(c, err);
  }
});
