/**
 * Database-backed fixed-window rate limiting.
 * Subject keys are hashed so raw IP addresses are not retained.
 */
import { createHash } from 'node:crypto';
import { withSystem } from '../db/pool.js';
import { hasDatabase } from '../config.js';
import { logger } from './logger.js';

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
}

export function subjectKey(prefix: string, value: string): string {
  return `${prefix}:${createHash('sha256').update(value).digest('hex').slice(0, 40)}`;
}

export async function consumeRateLimit(
  bucketKey: string,
  limit: number,
  windowSeconds: number,
): Promise<RateLimitResult> {
  if (!hasDatabase()) {
    // Without a database the request cannot be authenticated anyway; the auth
    // layer returns a clear configuration error.
    return { allowed: true, remaining: limit, retryAfterSeconds: 0 };
  }
  try {
    return await withSystem(async (client) => {
      const result = await client.query<{ counter: number; window_start: Date }>(
        `insert into rate_limits (bucket_key, window_start, counter)
         values ($1, to_timestamp(floor(extract(epoch from now()) / $2) * $2), 1)
         on conflict (bucket_key, window_start)
         do update set counter = rate_limits.counter + 1
         returning counter, window_start`,
        [bucketKey, windowSeconds],
      );
      const row = result.rows[0];
      const counter = row?.counter ?? 1;
      const windowStart = row?.window_start ?? new Date();
      const resetAt = windowStart.getTime() + windowSeconds * 1000;
      return {
        allowed: counter <= limit,
        remaining: Math.max(0, limit - counter),
        retryAfterSeconds: Math.max(1, Math.ceil((resetAt - Date.now()) / 1000)),
      };
    });
  } catch (error) {
    logger.error('ratelimit.unavailable', { error, bucketKey });
    return { allowed: true, remaining: limit, retryAfterSeconds: 0 };
  }
}

export async function cleanupRateLimits(): Promise<void> {
  try {
    await withSystem(async (client) => {
      await client.query(`delete from rate_limits where window_start < now() - interval '1 day'`);
    });
  } catch {
    /* best effort */
  }
}
