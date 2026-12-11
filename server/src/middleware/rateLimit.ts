import { NextFunction, Request, Response } from 'express';
import { AppError } from '../utils/errors';

interface RateLimitEntry {
  count: number;
  resetAt: number;
}

interface RateLimiterOptions {
  windowMs: number;
  maxRequests: number;
  message?: string;
}

export function createRateLimiter(options: RateLimiterOptions) {
  const store = new Map<string, RateLimitEntry>();
  const message =
    options.message || 'Too many AI requests. Please wait a moment before trying again.';

  const middleware = (req: Request, res: Response, next: NextFunction) => {
    const userId = (req as { user?: { id?: string } }).user?.id;
    const key = userId ? `user:${userId}` : `ip:${req.ip || 'unknown'}`;
    const now = Date.now();

    const existing = store.get(key);
    if (!existing || existing.resetAt <= now) {
      if (store.size > 500) {
        for (const [entryKey, entry] of store.entries()) {
          if (entry.resetAt <= now) store.delete(entryKey);
        }
      }
      store.set(key, { count: 1, resetAt: now + options.windowMs });
      return next();
    }

    if (existing.count >= options.maxRequests) {
      const retryAfterSeconds = Math.ceil((existing.resetAt - now) / 1000);
      res.setHeader('Retry-After', String(Math.max(retryAfterSeconds, 1)));
      return next(new AppError(message, 429));
    }

    existing.count += 1;
    return next();
  };

  middleware.reset = () => {
    store.clear();
  };

  return middleware;
}
