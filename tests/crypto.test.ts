import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  decryptSecret,
  encryptSecret,
  generateBase64Key,
  generateMemberAccessKey,
  hashPassword,
  maskPhoneNumber,
  normalizeAccessKey,
  sha256Hex,
  signToken,
  timingSafeEqualStrings,
  verifyPassword,
  verifyToken,
} from '../src/services/crypto.ts';

describe('crypto utilities', () => {
  it('hashes and verifies passwords with PBKDF2-SHA256', async () => {
    const { hash, salt } = await hashPassword('CorrectHorseBatteryStaple!2026');
    assert.ok(hash.startsWith('pbkdf2$100000$'));
    assert.equal(await verifyPassword('CorrectHorseBatteryStaple!2026', hash, salt), true);
    assert.equal(await verifyPassword('WrongPassword', hash, salt), false);
    assert.equal(await verifyPassword('CorrectHorseBatteryStaple!2026', hash, 'AAAA'), false);
  });

  it('produces unique salts for identical passwords', async () => {
    const a = await hashPassword('same-password-123');
    const b = await hashPassword('same-password-123');
    assert.notEqual(a.salt, b.salt);
    assert.notEqual(a.hash, b.hash);
  });

  it('encrypts and decrypts secrets with AES-256-GCM', async () => {
    const key = generateBase64Key();
    const plaintext = '1BQANOTEuMTA4LjU2LjEyMw==telegram-auth-string-sample';
    const encrypted = await encryptSecret(plaintext, key);
    assert.ok(encrypted.startsWith('v1:'));
    assert.ok(!encrypted.includes(plaintext));

    const decrypted = await decryptSecret(encrypted, key);
    assert.equal(decrypted, plaintext);

    // Different IV on every encryption
    const encrypted2 = await encryptSecret(plaintext, key);
    assert.notEqual(encrypted, encrypted2);

    // Wrong key fails
    const wrongKey = generateBase64Key();
    await assert.rejects(() => decryptSecret(encrypted, wrongKey));

    // Tampered ciphertext fails
    const parts = encrypted.split(':');
    const tampered = `${parts[0]}:${parts[1]}:${parts[2].slice(0, -2)}AA`;
    await assert.rejects(() => decryptSecret(tampered, key));
  });

  it('signs and verifies HMAC-SHA256 session tokens', async () => {
    const secret = generateBase64Key();
    const exp = Math.floor(Date.now() / 1000) + 3600;
    const token = await signToken({ sub: 'owner' , exp }, secret);

    const verified = await verifyToken(token, secret);
    assert.ok(verified);
    assert.equal(verified.sub, 'owner');

    // Wrong secret fails
    assert.equal(await verifyToken(token, generateBase64Key()), null);

    // Tampered payload fails
    const [h, , s] = token.split('.');
    const fakePayload = btoa(JSON.stringify({ sub: 'owner', exp: exp + 99999 })).replace(/=+$/, '');
    assert.equal(await verifyToken(`${h}.${fakePayload}.${s}`, secret), null);

    // Expired token fails
    const expiredToken = await signToken({ sub: 'member', mid: 'm1', exp: Math.floor(Date.now() / 1000) - 5 }, secret);
    assert.equal(await verifyToken(expiredToken, secret), null);
  });

  it('generates valid human-friendly member access keys', async () => {
    const { key, prefix } = generateMemberAccessKey();
    assert.match(key, /^OTP-[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}$/);
    assert.ok(prefix.startsWith('OTP-'));
    assert.equal(normalizeAccessKey(`  ${key.toLowerCase()}  `), key);

    const hash = await sha256Hex(key);
    assert.match(hash, /^[0-9a-f]{64}$/);
  });

  it('compares strings in constant time helper and masks phone numbers', () => {
    assert.equal(timingSafeEqualStrings('abc123', 'abc123'), true);
    assert.equal(timingSafeEqualStrings('abc123', 'abc124'), false);
    assert.equal(timingSafeEqualStrings('abc123', 'abc12'), false);

    assert.equal(maskPhoneNumber('+989121234567'), '+989•••••••67');
    assert.equal(maskPhoneNumber('14155552671'), '+141••••••71');
    assert.equal(maskPhoneNumber(null), 'Hidden');
  });
});
