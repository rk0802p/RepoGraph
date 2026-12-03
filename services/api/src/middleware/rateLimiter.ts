import type { NextFunction, Request, Response } from 'express';
import { config } from '../config/index.js';

export interface RateLimiterOptions {
  windowMs: number;
  maxRequests: number;
  keyPrefix?: string;
  enabled?: boolean;
}

interface BucketEntry {
  count: number;
  resetAt: number;
}

function isTestRunner(): boolean {
  return (
    config.nodeEnv === 'test' ||
    Boolean(process.env.NODE_TEST_CONTEXT) ||
    process.argv.some((arg) => arg === '--test' || arg.endsWith('.test.ts'))
  );
}

/**
 * Lightweight fixed-window in-memory rate limiter middleware.
 * Automatically disabled in test environment unless `enabled: true` is passed.
 */
export function createRateLimiter(options: RateLimiterOptions) {
  const {
    windowMs,
    maxRequests,
    keyPrefix = 'rl',
    enabled = !isTestRunner(),
  } = options;

  const buckets = new Map<string, BucketEntry>();

  return (req: Request, res: Response, next: NextFunction): void => {
    if (!enabled) {
      next();
      return;
    }

    const now = Date.now();

    // Periodic pruning when map grows
    if (buckets.size > 1000) {
      for (const [key, entry] of buckets.entries()) {
        if (entry.resetAt <= now) {
          buckets.delete(key);
        }
      }
    }

    const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
    const bucketKey = `${keyPrefix}:${clientIp}`;
    const existing = buckets.get(bucketKey);

    if (!existing || existing.resetAt <= now) {
      buckets.set(bucketKey, { count: 1, resetAt: now + windowMs });
      next();
      return;
    }

    if (existing.count >= maxRequests) {
      const retryAfterSec = Math.max(1, Math.ceil((existing.resetAt - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      res.status(429).json({
        error: 'Too many requests. Please retry later.',
        retryAfterSeconds: retryAfterSec,
      });
      return;
    }

    existing.count += 1;
    next();
  };
}
