export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
}

/**
 * Lightweight D1-backed fixed-window rate limiter.
 * Safe across stateless Worker isolates.
 */
export async function checkRateLimit(
  db: D1Database,
  bucket: string,
  limit: number,
  windowMs: number
): Promise<RateLimitResult> {
  const now = Date.now();
  const resetAt = now + windowMs;

  const existing = await db
    .prepare('SELECT count, window_start, reset_at FROM rate_limits WHERE bucket = ?')
    .bind(bucket)
    .first<{ count: number; window_start: number; reset_at: number }>();

  if (!existing || existing.reset_at <= now) {
    await db
      .prepare(
        `INSERT INTO rate_limits (bucket, count, window_start, reset_at)
         VALUES (?, 1, ?, ?)
         ON CONFLICT(bucket) DO UPDATE SET
           count = 1,
           window_start = excluded.window_start,
           reset_at = excluded.reset_at`
      )
      .bind(bucket, now, resetAt)
      .run();

    return {
      allowed: true,
      remaining: Math.max(0, limit - 1),
      retryAfterSeconds: 0,
    };
  }

  if (existing.count >= limit) {
    const retryAfterSeconds = Math.max(1, Math.ceil((existing.reset_at - now) / 1000));
    return {
      allowed: false,
      remaining: 0,
      retryAfterSeconds,
    };
  }

  await db
    .prepare('UPDATE rate_limits SET count = count + 1 WHERE bucket = ?')
    .bind(bucket)
    .run();

  return {
    allowed: true,
    remaining: Math.max(0, limit - (existing.count + 1)),
    retryAfterSeconds: 0,
  };
}

export async function resetRateLimit(db: D1Database, bucket: string): Promise<void> {
  await db.prepare('DELETE FROM rate_limits WHERE bucket = ?').bind(bucket).run();
}

export async function purgeExpiredRateLimits(db: D1Database): Promise<void> {
  await db.prepare('DELETE FROM rate_limits WHERE reset_at <= ?').bind(Date.now()).run();
}
