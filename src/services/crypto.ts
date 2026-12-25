const encoder = new TextEncoder();
const decoder = new TextDecoder();

/**
 * Cloudflare Workers Web Crypto enforces a max of 100,000 iterations for PBKDF2.
 * Encoding the iteration count in the hash keeps verification forward-compatible.
 */
export const PBKDF2_ITERATIONS = 100_000;
const KEY_LENGTH_BITS = 256;
const SALT_LENGTH_BYTES = 16;
const GCM_IV_LENGTH_BYTES = 12;

// Unambiguous Crockford-like alphabet (no 0/O/1/I/L) for human-friendly keys.
const KEY_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

export function base64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(b64);
  const buffer = new ArrayBuffer(binary.length);
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

export function base64UrlEncode(data: Uint8Array | string): string {
  const bytes = typeof data === 'string' ? encoder.encode(data) : data;
  return bytesToBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export function base64UrlDecode(str: string): Uint8Array<ArrayBuffer> {
  const padLen = (4 - (str.length % 4)) % 4;
  const padded = str.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat(padLen);
  return base64ToBytes(padded);
}

export function randomBytes(length: number): Uint8Array<ArrayBuffer> {
  const buffer = new ArrayBuffer(length);
  const bytes = new Uint8Array(buffer);
  crypto.getRandomValues(bytes);
  return bytes;
}

export function generateBase64Key(): string {
  return bytesToBase64(randomBytes(32));
}

export function timingSafeEqualBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) {
    // Still perform constant-time work against a's length to reduce leak signal
    let diff = 1;
    for (let i = 0; i < a.length; i++) {
      diff |= a[i] ^ (b[i % (b.length || 1)] ?? 0);
    }
    return diff === 0;
  }
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

export function timingSafeEqualStrings(a: string, b: string): boolean {
  return timingSafeEqualBytes(encoder.encode(a), encoder.encode(b));
}

export async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(input));
  return bytesToHex(new Uint8Array(digest));
}

export async function hashPassword(password: string): Promise<{ hash: string; salt: string }> {
  const saltBytes = randomBytes(SALT_LENGTH_BYTES);
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    encoder.encode(password),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: saltBytes,
      iterations: PBKDF2_ITERATIONS,
      hash: 'SHA-256',
    },
    keyMaterial,
    KEY_LENGTH_BITS
  );
  const salt = bytesToBase64(saltBytes);
  const derived = bytesToBase64(new Uint8Array(bits));
  return {
    hash: `pbkdf2$${PBKDF2_ITERATIONS}$${derived}`,
    salt,
  };
}

export async function verifyPassword(
  password: string,
  storedHash: string,
  storedSalt: string
): Promise<boolean> {
  try {
    const parts = storedHash.split('$');
    if (parts.length !== 3 || parts[0] !== 'pbkdf2') return false;
    const iterations = Number(parts[1]);
    if (!Number.isInteger(iterations) || iterations < 10_000 || iterations > 1_000_000) {
      return false;
    }
    const expected = base64ToBytes(parts[2]);
    const saltBytes = base64ToBytes(storedSalt);

    const keyMaterial = await crypto.subtle.importKey(
      'raw',
      encoder.encode(password),
      'PBKDF2',
      false,
      ['deriveBits']
    );
    const bits = await crypto.subtle.deriveBits(
      {
        name: 'PBKDF2',
        salt: saltBytes,
        iterations,
        hash: 'SHA-256',
      },
      keyMaterial,
      expected.length * 8
    );
    return timingSafeEqualBytes(new Uint8Array(bits), expected);
  } catch {
    return false;
  }
}

/**
 * Derive a 256-bit AES-GCM CryptoKey from either an env MASTER_SECRET string
 * or a base64-encoded 32-byte fallback key stored in D1.
 */
async function importAesKey(secretInput: string): Promise<CryptoKey> {
  // Always hash through SHA-256 so arbitrary-length MASTER_SECRET strings produce
  // an exact 256-bit key with uniform entropy.
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(secretInput));
  return crypto.subtle.importKey(
    'raw',
    digest,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

export async function encryptSecret(plaintext: string, keyMaterial: string): Promise<string> {
  const key = await importAesKey(keyMaterial);
  const iv = randomBytes(GCM_IV_LENGTH_BYTES);
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    encoder.encode(plaintext)
  );
  return `v1:${bytesToBase64(iv)}:${bytesToBase64(new Uint8Array(ciphertext))}`;
}

export async function decryptSecret(envelope: string, keyMaterial: string): Promise<string> {
  const parts = envelope.split(':');
  if (parts.length !== 3 || parts[0] !== 'v1') {
    throw new Error('Invalid encrypted secret format');
  }
  const iv = base64ToBytes(parts[1]);
  const ciphertext = base64ToBytes(parts[2]);
  const key = await importAesKey(keyMaterial);
  const plaintext = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv },
    key,
    ciphertext
  );
  return decoder.decode(plaintext);
}

async function importHmacKey(secret: string): Promise<CryptoKey> {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(`teleanchor-hmac:${secret}`));
  return crypto.subtle.importKey(
    'raw',
    digest,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify']
  );
}

export interface SignedTokenPayload {
  sub: 'owner' | 'member';
  mid?: string;
  mname?: string;
  iat: number;
  exp: number;
  jti: string;
}

export async function signToken(
  payload: Omit<SignedTokenPayload, 'iat' | 'jti'>,
  secret: string
): Promise<string> {
  const fullPayload: SignedTokenPayload = {
    ...payload,
    iat: Math.floor(Date.now() / 1000),
    jti: bytesToHex(randomBytes(8)),
  };
  const headerB64 = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'TA1' }));
  const payloadB64 = base64UrlEncode(JSON.stringify(fullPayload));
  const signingInput = `${headerB64}.${payloadB64}`;
  const key = await importHmacKey(secret);
  const sig = await crypto.subtle.sign('HMAC', key, encoder.encode(signingInput));
  return `${signingInput}.${base64UrlEncode(new Uint8Array(sig))}`;
}

export async function verifyToken(
  token: string,
  secret: string
): Promise<SignedTokenPayload | null> {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const [headerB64, payloadB64, sigB64] = parts;
    const signingInput = `${headerB64}.${payloadB64}`;
    const key = await importHmacKey(secret);
    const sig = base64UrlDecode(sigB64);
    const valid = await crypto.subtle.verify('HMAC', key, sig, encoder.encode(signingInput));
    if (!valid) return null;

    const payload = JSON.parse(decoder.decode(base64UrlDecode(payloadB64))) as SignedTokenPayload;
    if (!payload || (payload.sub !== 'owner' && payload.sub !== 'member')) return null;
    const now = Math.floor(Date.now() / 1000);
    if (typeof payload.exp !== 'number' || payload.exp <= now) return null;
    return payload;
  } catch {
    return null;
  }
}

/**
 * Generate a high-entropy human-friendly member access key: OTP-XXXX-XXXX-XXXX
 * (12 characters from 31-symbol alphabet => ~59.4 bits of entropy, resistant to brute force with rate limiting).
 */
export function generateMemberAccessKey(): { key: string; prefix: string } {
  const groups: string[] = [];
  const bytes = randomBytes(16);
  let idx = 0;
  for (let g = 0; g < 3; g++) {
    let chunk = '';
    for (let c = 0; c < 4; c++) {
      // Rejection sampling avoidance: 256 % 31 = 8, pick bytes < 248 for uniform distribution
      let b = bytes[idx % bytes.length];
      idx++;
      while (b >= 248) {
        b = randomBytes(1)[0];
      }
      chunk += KEY_ALPHABET[b % KEY_ALPHABET.length];
    }
    groups.push(chunk);
  }
  const key = `OTP-${groups.join('-')}`;
  return {
    key,
    prefix: `OTP-${groups[0]}-••••`,
  };
}

export function normalizeAccessKey(raw: string): string {
  return raw.trim().toUpperCase().replace(/\s+/g, '');
}

export function maskPhoneNumber(phone: string | undefined | null): string {
  if (!phone) return 'Hidden';
  const cleaned = phone.replace(/[^\d+]/g, '');
  if (cleaned.length <= 5) return '***';
  const withPlus = cleaned.startsWith('+') ? cleaned : `+${cleaned}`;
  const visibleStart = withPlus.slice(0, 4);
  const visibleEnd = withPlus.slice(-2);
  const hiddenLen = Math.max(3, withPlus.length - 6);
  return `${visibleStart}${'•'.repeat(hiddenLen)}${visibleEnd}`;
}
