import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const BUNDLE_PATH = path.resolve(process.cwd(), 'dist', 'teleanchor-worker.mjs');

/**
 * Minimal in-memory D1 stub for exercising the uninitialized first-boot flow
 * of the bundled single-file Worker without any `env.ASSETS` binding.
 */
function createEmptyMockD1() {
  const makeStmt = () => ({
    bind() {
      return makeStmt();
    },
    async first() {
      return null;
    },
    async all() {
      return { results: [] };
    },
    async run() {
      return { success: true, meta: { changes: 0 } };
    },
  });

  return {
    prepare: () => makeStmt(),
    async batch(stmts: Array<{ run: () => Promise<unknown> }>) {
      return Promise.all(stmts.map((s) => s.run()));
    },
  } as unknown as D1Database;
}

describe('single-file release bundle (dist/teleanchor-worker.mjs)', () => {
  const exists = fs.existsSync(BUNDLE_PATH);

  it(
    'exports fetch/scheduled and serves embedded UI without env.ASSETS',
    { skip: !exists && 'dist/teleanchor-worker.mjs not built yet (run npm run build:release)' },
    async () => {
      const mod = await import(`${pathToFileURL(BUNDLE_PATH).href}?verify=${Date.now()}`);
      const worker = mod.default;
      assert.equal(typeof worker?.fetch, 'function');
      assert.equal(typeof worker?.scheduled, 'function');

      // Intentionally omit `ASSETS` to mirror single-file Cloudflare REST API upload.
      const env = { DB: createEmptyMockD1() };
      const ctx = {
        waitUntil() {},
        passThroughOnException() {},
      };

      // Health endpoint works
      const healthRes = await worker.fetch(new Request('https://teleanchor.example/api/health'), env, ctx);
      assert.equal(healthRes.status, 200);
      assert.deepEqual(await healthRes.json(), {
        ok: true,
        initialized: false,
        service: 'teleanchor',
      });

      // Root redirects uninitialized app to /setup
      const rootRes = await worker.fetch(new Request('https://teleanchor.example/'), env, ctx);
      assert.equal(rootRes.status, 302);
      assert.equal(rootRes.headers.get('location'), '/setup');

      // Legacy /owner redirects cleanly to unified single page /
      const ownerRedirect = await worker.fetch(new Request('https://teleanchor.example/owner'), env, ctx);
      assert.equal(ownerRedirect.status, 302);
      assert.equal(ownerRedirect.headers.get('location'), '/setup'); // uninitialized redirects to /setup

      // /setup serves embedded HTML with cache-busted JS/CSS references
      const setupRes = await worker.fetch(new Request('https://teleanchor.example/setup'), env, ctx);
      assert.equal(setupRes.status, 200);
      assert.match(setupRes.headers.get('content-type') || '', /text\/html/i);
      const setupHtml = await setupRes.text();
      assert.ok(setupHtml.includes('TeleAnchor'));
      assert.match(setupHtml, /\/tokens\.css\?v=[0-9a-f]{8}/);
      assert.match(setupHtml, /\/i18n\.js\?v=[0-9a-f]{8}/);
      assert.match(setupHtml, /\/setup\.js\?v=[0-9a-f]{8}/);

      // Embedded CSS and JS serve with exact MIME types and no-cache revalidation
      const cssRes = await worker.fetch(new Request('https://teleanchor.example/tokens.css?v=test'), env, ctx);
      assert.equal(cssRes.status, 200);
      assert.match(cssRes.headers.get('content-type') || '', /text\/css/i);
      assert.match(cssRes.headers.get('cache-control') || '', /no-cache/i);
      assert.ok((await cssRes.text()).includes('--bg-canvas'));

      const jsRes = await worker.fetch(new Request('https://teleanchor.example/ui.js'), env, ctx);
      assert.equal(jsRes.status, 200);
      assert.match(jsRes.headers.get('content-type') || '', /javascript/i);
      assert.match(jsRes.headers.get('cache-control') || '', /no-cache/i);
      assert.ok((await jsRes.text()).includes('TA_UI'));

      // Every data-i18n key referenced in setup.html exists in embedded i18n.js
      const i18nRes = await worker.fetch(new Request('https://teleanchor.example/i18n.js'), env, ctx);
      assert.equal(i18nRes.status, 200);
      const i18nText = await i18nRes.text();
      const keyMatches = [...setupHtml.matchAll(/data-i18n="([^"]+)"/g)].map((m) => m[1]);
      assert.ok(keyMatches.length > 0);
      for (const k of keyMatches) {
        assert.ok(i18nText.includes(`${k}:`), `Missing i18n key in bundle: ${k}`);
      }
    }
  );
});
