import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { OTP_COOLDOWN_MS, evaluateOtpCache } from '../src/services/otp-relay.ts';

describe('OTP cooldown cache evaluation (Unix epoch ms)', () => {
  const nowMs = 1_766_700_000_000;

  it('hits only when lastFetchedMs is within 15,000 ms', () => {
    const fresh = evaluateOtpCache(nowMs - 4_200, nowMs);
    assert.equal(fresh.hit, true);
    assert.equal(fresh.remainingSeconds, 11);

    const edge = evaluateOtpCache(nowMs - (OTP_COOLDOWN_MS - 1), nowMs);
    assert.equal(edge.hit, true);
    assert.equal(edge.remainingSeconds, 1);
  });

  it('misses when cache is 15s, 16s, or 14 days old', () => {
    assert.deepEqual(evaluateOtpCache(nowMs - OTP_COOLDOWN_MS, nowMs), {
      hit: false,
      remainingSeconds: 0,
    });
    assert.deepEqual(evaluateOtpCache(nowMs - 16_000, nowMs), {
      hit: false,
      remainingSeconds: 0,
    });
    assert.deepEqual(evaluateOtpCache(nowMs - 14 * 86_400 * 1000, nowMs), {
      hit: false,
      remainingSeconds: 0,
    });
  });

  it('rejects corrupt, zero, seconds-unit, or future timestamps', () => {
    assert.deepEqual(evaluateOtpCache(0, nowMs), { hit: false, remainingSeconds: 0 });
    assert.deepEqual(evaluateOtpCache(null, nowMs), { hit: false, remainingSeconds: 0 });
    assert.deepEqual(evaluateOtpCache('not-a-timestamp', nowMs), { hit: false, remainingSeconds: 0 });
    // Seconds instead of milliseconds must never look valid
    assert.deepEqual(evaluateOtpCache(Math.floor(nowMs / 1000), nowMs), {
      hit: false,
      remainingSeconds: 0,
    });
    // Future timestamps rejected
    assert.deepEqual(evaluateOtpCache(nowMs + 5_000, nowMs), {
      hit: false,
      remainingSeconds: 0,
    });
  });
});
