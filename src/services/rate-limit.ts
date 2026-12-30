export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
}

/**
 * Atomic D1-backed fixed-window rate limiter.
 * Safe against concurrent burst races across stateless Worker isolates.
 */
export async function checkRateLimit(
  db: D1Database,
  bucket: string,
  limit: number,
  windowMs: number
): Promise<RateLimitResult> {
  const now = Date.now();
  const resetAt = now + windowMs;

  const row = await db
    .prepare(
      `INSERT INTO rate_limits (bucket, count, window_start, reset_at)
       VALUES (?, 1, ?, ?)
       ON CONFLICT(bucket) DO UPDATE SET
         count = CASE
           WHEN rate_limits.reset_at <= excluded.window_start THEN 1
           WHEN rate_limits.count > ? THEN rate_limits.count
           ELSE rate_limits.count + 1
         END,
         window_start = CASE
           WHEN rate_limits.reset_at <= excluded.window_start THEN excluded.window_start
           ELSE rate_limits.window_start
         END,
         reset_at = CASE
           WHEN rate_limits.reset_at <= excluded.window_start THEN excluded.reset_at
           ELSE rate_limits.reset_at
         END
       RETURNING count, reset_at`
    )
    .bind(bucket, now, resetAt, limit)
    .first<{ count: number; reset_at: number }>();

  if (!row) {
    return { allowed: false, remaining: 0, retryAfterSeconds: Math.max(1, Math.ceil(windowMs / 1000)) };
  }

  if (row.count > limit) {
    const retryAfterSeconds = Math.max(1, Math.ceil((row.reset_at - now) / 1000));
    return {
      allowed: false,
      remaining: 0,
      retryAfterSeconds,
    };
  }

  return {
    allowed: true,
    remaining: Math.max(0, limit - row.count),
    retryAfterSeconds: 0,
  };
}

export async function resetRateLimit(db: D1Database, bucket: string): Promise<void> {
  await db.prepare('DELETE FROM rate_limits WHERE bucket = ?').bind(bucket).run();
}

export async function purgeExpiredRateLimits(db: D1Database): Promise<void> {
  await db.prepare('DELETE FROM rate_limits WHERE reset_at <= ?').bind(Date.now()).run();
}
