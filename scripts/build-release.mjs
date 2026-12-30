/**
 * TeleAnchor single-file release builder.
 *
 * 1. Reads and minifies all static frontend assets in `public/`.
 * 2. Writes `src/generated/embedded-assets.ts` (gitignored).
 * 3. Bundles `src/index.ts` into `dist/teleanchor-worker.mjs` with esbuild,
 *    aliasing `src/services/embedded-assets.ts` to the generated module.
 * 4. Verifies ESM exports (`default.fetch` and `default.scheduled`), prints
 *    uncompressed & gzipped sizes, and enforces the 2.5 MB gzip budget.
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { gzipSync } from 'node:zlib';
import * as esbuild from 'esbuild';

const ROOT = process.cwd();
const PUBLIC_DIR = path.join(ROOT, 'public');
const GENERATED_DIR = path.join(ROOT, 'src', 'generated');
const GENERATED_FILE = path.join(GENERATED_DIR, 'embedded-assets.ts');
const STUB_EMBEDDED_FILE = path.resolve(ROOT, 'src', 'services', 'embedded-assets.ts');
const DIST_DIR = path.join(ROOT, 'dist');
const OUT_FILE = path.join(DIST_DIR, 'teleanchor-worker.mjs');
const SHA_FILE = path.join(DIST_DIR, 'teleanchor-worker.mjs.sha256');
const MAX_GZIP_BYTES = 2.5 * 1024 * 1024; // 2.5 MB

const MIME_MAP = new Map([
  ['.html', { contentType: 'text/html; charset=utf-8', cacheControl: 'no-cache, no-store, must-revalidate' }],
  ['.css', { contentType: 'text/css; charset=utf-8', cacheControl: 'no-cache, must-revalidate' }],
  ['.js', { contentType: 'application/javascript; charset=utf-8', cacheControl: 'no-cache, must-revalidate' }],
  ['.mjs', { contentType: 'application/javascript; charset=utf-8', cacheControl: 'no-cache, must-revalidate' }],
  ['.json', { contentType: 'application/json; charset=utf-8', cacheControl: 'public, max-age=3600' }],
  ['.webmanifest', { contentType: 'application/manifest+json; charset=utf-8', cacheControl: 'public, max-age=3600' }],
  ['.svg', { contentType: 'image/svg+xml', cacheControl: 'public, max-age=86400' }],
  ['.png', { contentType: 'image/png', cacheControl: 'public, max-age=86400' }],
  ['.jpg', { contentType: 'image/jpeg', cacheControl: 'public, max-age=86400' }],
  ['.jpeg', { contentType: 'image/jpeg', cacheControl: 'public, max-age=86400' }],
  ['.webp', { contentType: 'image/webp', cacheControl: 'public, max-age=86400' }],
  ['.ico', { contentType: 'image/x-icon', cacheControl: 'public, max-age=86400' }],
  ['.woff2', { contentType: 'font/woff2', cacheControl: 'public, max-age=604800' }],
]);

const TEXT_EXTENSIONS = new Set(['.html', '.css', '.js', '.mjs', '.json', '.webmanifest', '.svg']);

function minifyHtml(html) {
  return html
    .replace(/<!--(?!\[if)[\s\S]*?-->/g, '')
    .replace(/>\s+</g, '><')
    .trim();
}

async function listFilesRecursive(dir, baseDir = dir) {
  const entries = await fs.readdir(dir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await listFilesRecursive(full, baseDir)));
    } else if (entry.isFile()) {
      files.push(path.relative(baseDir, full).replace(/\\/g, '/'));
    }
  }
  return files.sort();
}

async function generateEmbeddedAssetsModule() {
  const relFiles = await listFilesRecursive(PUBLIC_DIR);
  const assets = {};
  const assetHashes = new Map();

  // First pass: process all non-HTML assets and record short content hashes for cache-busting.
  for (const relPath of relFiles) {
    const ext = path.extname(relPath).toLowerCase();
    if (ext === '.html') continue;

    const fullPath = path.join(PUBLIC_DIR, relPath);
    const meta = MIME_MAP.get(ext) ?? {
      contentType: 'application/octet-stream',
      cacheControl: 'public, max-age=3600',
    };
    const key = `/${relPath}`;

    if (TEXT_EXTENSIONS.has(ext)) {
      const raw = await fs.readFile(fullPath, 'utf8');
      let body = raw;

      if (ext === '.js' || ext === '.mjs') {
        const result = await esbuild.transform(raw, {
          loader: 'js',
          minify: true,
          target: 'es2022',
        });
        body = result.code;
      } else if (ext === '.css') {
        const result = await esbuild.transform(raw, {
          loader: 'css',
          minify: true,
        });
        body = result.code;
      }

      const hash = createHash('sha256').update(body).digest('hex').slice(0, 8);
      assetHashes.set(key, hash);
      assets[key] = {
        body,
        contentType: meta.contentType,
        cacheControl: meta.cacheControl,
        encoding: 'utf8',
      };
    } else {
      const buf = await fs.readFile(fullPath);
      const hash = createHash('sha256').update(buf).digest('hex').slice(0, 8);
      assetHashes.set(key, hash);
      assets[key] = {
        body: buf.toString('base64'),
        contentType: meta.contentType,
        cacheControl: meta.cacheControl,
        encoding: 'base64',
      };
    }
  }

  // Second pass: minify HTML and append `?v=<hash>` to local CSS/JS references so upgrades
  // never pair new HTML with stale browser-cached JS/i18n/CSS.
  for (const relPath of relFiles) {
    const ext = path.extname(relPath).toLowerCase();
    if (ext !== '.html') continue;

    const fullPath = path.join(PUBLIC_DIR, relPath);
    const meta = MIME_MAP.get(ext);
    const key = `/${relPath}`;
    const raw = await fs.readFile(fullPath, 'utf8');
    let body = minifyHtml(raw);
    body = body.replace(/(href|src)="(\/[^"?#]+\.(?:css|js))"/g, (match, attr, assetPath) => {
      const hash = assetHashes.get(assetPath);
      return hash ? `${attr}="${assetPath}?v=${hash}"` : match;
    });

    assets[key] = {
      body,
      contentType: meta.contentType,
      cacheControl: meta.cacheControl,
      encoding: 'utf8',
    };
  }

  await fs.mkdir(GENERATED_DIR, { recursive: true });
  const source = `// Auto-generated by scripts/build-release.mjs — do not edit or commit.
export interface EmbeddedAsset {
  body: string;
  contentType: string;
  cacheControl: string;
  encoding?: 'utf8' | 'base64';
}

export const EMBEDDED_ASSETS: Record<string, EmbeddedAsset> = ${JSON.stringify(assets)};

function base64ToUint8Array(b64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(b64);
  const buffer = new ArrayBuffer(binary.length);
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function serveEmbeddedAsset(assetPath: string, request?: Request): Response | null {
  const normalized = assetPath.startsWith('/') ? assetPath : \`/\${assetPath}\`;
  const asset = EMBEDDED_ASSETS[normalized];
  if (!asset) return null;

  const headers = new Headers({
    'Content-Type': asset.contentType,
    'Cache-Control': asset.cacheControl,
  });

  if (request?.method === 'HEAD') {
    return new Response(null, { status: 200, headers });
  }

  const body = asset.encoding === 'base64' ? base64ToUint8Array(asset.body) : asset.body;
  return new Response(body, { status: 200, headers });
}
`;
  await fs.writeFile(GENERATED_FILE, source, 'utf8');
  return relFiles.length;
}

function embeddedAssetsPlugin() {
  return {
    name: 'teleanchor-embedded-assets',
    setup(build) {
      build.onResolve({ filter: /embedded-assets(\.ts)?$/ }, (args) => {
        if (args.importer === GENERATED_FILE) return null;
        const resolved = path.resolve(args.resolveDir, args.path);
        if (resolved === STUB_EMBEDDED_FILE) {
          return { path: GENERATED_FILE };
        }
        return null;
      });
    },
  };
}

function formatSize(bytes) {
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }
  return `${(bytes / 1024).toFixed(2)} KB`;
}

async function main() {
  const assetCount = await generateEmbeddedAssetsModule();
  await fs.mkdir(DIST_DIR, { recursive: true });

  await esbuild.build({
    entryPoints: [path.join(ROOT, 'src', 'index.ts')],
    outfile: OUT_FILE,
    bundle: true,
    format: 'esm',
    target: 'es2022',
    platform: 'neutral',
    minify: true,
    conditions: ['workerd', 'worker', 'browser'],
    mainFields: ['workerd', 'worker', 'module', 'main'],
    external: ['node:*', 'cloudflare:*'],
    plugins: [embeddedAssetsPlugin()],
    logLevel: 'info',
  });

  const bundleBuffer = await fs.readFile(OUT_FILE);
  const rawBytes = bundleBuffer.byteLength;
  const gzipBytes = gzipSync(bundleBuffer, { level: 9 }).byteLength;
  const sha256 = createHash('sha256').update(bundleBuffer).digest('hex');
  await fs.writeFile(SHA_FILE, `${sha256}  teleanchor-worker.mjs\n`, 'utf8');

  // Verify valid ESM with both `default.fetch` and `default.scheduled`
  const mod = await import(`${pathToFileURL(OUT_FILE).href}?t=${Date.now()}`);
  const worker = mod?.default;
  if (!worker || typeof worker.fetch !== 'function' || typeof worker.scheduled !== 'function') {
    throw new Error(
      'Release verification failed: dist/teleanchor-worker.mjs must export default { fetch, scheduled }.'
    );
  }

  console.log('');
  console.log(`Embedded assets:   ${assetCount} files`);
  console.log(`Output bundle:     dist/teleanchor-worker.mjs`);
  console.log(`Checksum file:     dist/teleanchor-worker.mjs.sha256`);
  console.log(`SHA-256:           ${sha256}`);
  console.log(`Uncompressed size: ${formatSize(rawBytes)} (${rawBytes} bytes)`);
  console.log(`Gzipped size:      ${formatSize(gzipBytes)} (${gzipBytes} bytes)`);
  console.log(`Exports verified:  default.fetch (function), default.scheduled (function)`);

  if (gzipBytes > MAX_GZIP_BYTES) {
    throw new Error(
      `Bundle gzipped size (${formatSize(gzipBytes)}) exceeds limit of ${formatSize(MAX_GZIP_BYTES)}.`
    );
  }
}

main().catch((err) => {
  console.error('\nbuild:release failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
