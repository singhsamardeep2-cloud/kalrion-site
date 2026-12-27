import type { FastifyReply, FastifyRequest } from 'fastify';
import { AppError } from './errors.js';

interface Bucket {
  count: number;
  resetAtMs: number;
}

const EXEMPT_PATHS = new Set([
  '/healthz',
  '/readyz',
  '/api/v1/healthz',
  '/api/v1/readyz',
  '/metrics'
]);

/**
 * In-memory fixed-window global API rate limiter (per client IP).
 * Emits standard X-RateLimit-* headers and Retry-After on HTTP 429.
 * Health probes and Prometheus /metrics are always exempt.
 */
export function createGlobalRateLimiter(maxPerMinute: number) {
  const buckets = new Map<string, Bucket>();
  const windowMs = 60_000;

  return async function globalRateLimitHook(
    req: FastifyRequest,
    reply: FastifyReply
  ): Promise<void> {
    const path = (req.url.split('?')[0] ?? req.url).trim();
    if (EXEMPT_PATHS.has(path)) return;

    const now = Date.now();
    // Periodically prune expired entries to keep memory bounded
    if (buckets.size > 5_000) {
      for (const [key, b] of buckets.entries()) {
        if (b.resetAtMs <= now) buckets.delete(key);
      }
    }

    const key = req.ip || 'unknown';
    let bucket = buckets.get(key);
    if (!bucket || bucket.resetAtMs <= now) {
      bucket = { count: 0, resetAtMs: now + windowMs };
      buckets.set(key, bucket);
    }

    bucket.count += 1;
    const remaining = Math.max(0, maxPerMinute - bucket.count);
    const resetEpochSec = Math.ceil(bucket.resetAtMs / 1000);

    void reply.header('x-ratelimit-limit', String(maxPerMinute));
    void reply.header('x-ratelimit-remaining', String(remaining));
    void reply.header('x-ratelimit-reset', String(resetEpochSec));

    if (bucket.count > maxPerMinute) {
      const retryAfterSec = Math.max(1, Math.ceil((bucket.resetAtMs - now) / 1000));
      void reply.header('retry-after', String(retryAfterSec));
      throw new AppError(429, 'GLOBAL_RATE_LIMITED', 'Rate limit exceeded. Please slow down.', {
        retryAfterSeconds: retryAfterSec
      });
    }
  };
}
