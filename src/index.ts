import { Hono } from 'hono';
import type { AppVariables, Env } from './types.ts';
import {
  bootstrapMiddleware,
  securityHeadersMiddleware,
} from './middleware/security.ts';
import { authRoutes } from './routes/auth.ts';
import { ownerRoutes } from './routes/owner.ts';
import { portalRoutes } from './routes/portal.ts';
import { setupRoutes } from './routes/setup.ts';
import {
  ensureSchema,
  listActiveAccounts,
  purgeExpiredTempState,
  recordAuditLog,
} from './services/db.ts';
import { serveEmbeddedAsset } from './services/embedded-assets.ts';
import { purgeExpiredRateLimits } from './services/rate-limit.ts';
import { mapTelegramError, pingSession } from './services/telegram.ts';

const app = new Hono<{ Bindings: Env; Variables: AppVariables }>();

app.use('*', securityHeadersMiddleware);
app.use('*', bootstrapMiddleware);

app.get('/api/health', (c) => {
  return c.json({
    ok: true,
    initialized: c.get('isInitialized'),
    service: 'teleanchor',
  });
});

app.route('/api/setup', setupRoutes);
app.route('/api/auth', authRoutes);
app.route('/api/member', portalRoutes);
app.route('/api/portal', portalRoutes);
app.route('/api/owner', ownerRoutes);

app.all('/api/*', (c) => {
  return c.json({ code: 'not_found', message: 'Endpoint not found.' }, 404);
});

async function serveAsset(env: Env, request: Request, assetPath: string): Promise<Response> {
  if (env.ASSETS) {
    const url = new URL(request.url);
    url.pathname = assetPath;
    return env.ASSETS.fetch(new Request(url.toString(), request));
  }
  return serveEmbeddedAsset(assetPath, request) ?? new Response('Not Found', { status: 404 });
}

app.get('*', async (c) => {
  const path = c.req.path;
  const initialized = c.get('isInitialized');

  if (
    path.endsWith('.css') ||
    path.endsWith('.js') ||
    path.endsWith('.svg') ||
    path.endsWith('.png') ||
    path.endsWith('.ico') ||
    path.endsWith('.webmanifest')
  ) {
    if (c.env.ASSETS) {
      return c.env.ASSETS.fetch(c.req.raw);
    }
    return serveEmbeddedAsset(path, c.req.raw) ?? c.text('Not Found', 404);
  }

  if (!initialized) {
    if (path === '/setup' || path === '/setup.html') {
      return serveAsset(c.env, c.req.raw, '/setup.html');
    }
    return c.redirect('/setup', 302);
  }

  if (path === '/setup' || path === '/setup.html') {
    return c.text('Setup is already completed and permanently locked.', 403);
  }

  // Single unified entry page: legacy /owner and /portal redirect cleanly to /
  if (
    path === '/owner' ||
    path === '/owner/' ||
    path === '/owner.html' ||
    path === '/portal' ||
    path === '/portal/'
  ) {
    return c.redirect('/', 302);
  }

  if (path === '/' || path === '/index.html') {
    return serveAsset(c.env, c.req.raw, '/index.html');
  }

  return c.text('Not Found', 404);
});

app.onError((err, c) => {
  console.error(JSON.stringify({ event: 'unhandled_error', path: c.req.path, message: err.message }));
  return c.json({ code: 'generic', message: 'Internal server error.' }, 500);
});

export default {
  fetch: app.fetch,

  /**
   * Cloudflare Cron Trigger (every 3 days at 04:00 UTC).
   * Pings every active Telegram account sequentially with full per-account try/catch isolation.
   */
  async scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(
      (async () => {
        await ensureSchema(env.DB);
        await Promise.all([
          purgeExpiredTempState(env.DB),
          purgeExpiredRateLimits(env.DB),
        ]);

        const activeAccounts = await listActiveAccounts(env.DB);
        for (const account of activeAccounts) {
          try {
            await pingSession(env, account.id);
            await recordAuditLog(env.DB, {
              actorType: 'system',
              actorName: 'Keep-Alive',
              action: 'keepalive_ping',
              status: 'success',
              accountId: account.id,
              accountLabel: account.label,
              details: 'Scheduled ping succeeded',
            });
          } catch (err) {
            const mapped = mapTelegramError(err);
            await recordAuditLog(env.DB, {
              actorType: 'system',
              actorName: 'Keep-Alive',
              action: 'keepalive_ping',
              status: 'failed',
              accountId: account.id,
              accountLabel: account.label,
              details: `Scheduled ping failed: ${mapped.code}`,
            });
          }
        }
      })()
    );
  },
} satisfies ExportedHandler<Env>;
