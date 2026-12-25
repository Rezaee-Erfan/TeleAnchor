export interface EmbeddedAsset {
  body: string;
  contentType: string;
  cacheControl: string;
  encoding?: 'utf8' | 'base64';
}

/**
 * Tracked empty fallback used during standard `tsc`, `wrangler dev`, and `wrangler deploy`
 * workflows (which serve files from `env.ASSETS`).
 *
 * During `npm run build:release`, esbuild aliases this module to the generated
 * `src/generated/embedded-assets.ts` containing all minified frontend assets.
 */
export const EMBEDDED_ASSETS: Record<string, EmbeddedAsset> = {};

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
  const normalized = assetPath.startsWith('/') ? assetPath : `/${assetPath}`;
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
