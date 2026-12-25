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

      // /setup serves embedded HTML
      const setupRes = await worker.fetch(new Request('https://teleanchor.example/setup'), env, ctx);
      assert.equal(setupRes.status, 200);
      assert.match(setupRes.headers.get('content-type') || '', /text\/html/i);
      const setupHtml = await setupRes.text();
      assert.ok(setupHtml.includes('TeleAnchor'));
      assert.ok(setupHtml.includes('/tokens.css'));

      // Embedded CSS and JS serve with exact MIME types
      const cssRes = await worker.fetch(new Request('https://teleanchor.example/tokens.css'), env, ctx);
      assert.equal(cssRes.status, 200);
      assert.match(cssRes.headers.get('content-type') || '', /text\/css/i);
      assert.ok((await cssRes.text()).includes('--bg-canvas'));

      const jsRes = await worker.fetch(new Request('https://teleanchor.example/ui.js'), env, ctx);
      assert.equal(jsRes.status, 200);
      assert.match(jsRes.headers.get('content-type') || '', /javascript/i);
      assert.ok((await jsRes.text()).includes('TA_UI'));
    }
  );
});
