import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { config } from '../config/index.js';

function timingSafeEquals(a: string, b: string): boolean {
  const hashA = crypto.createHash('sha256').update(a, 'utf8').digest();
  const hashB = crypto.createHash('sha256').update(b, 'utf8').digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

function extractApiKey(req: Request): string | undefined {
  const authHeader = req.headers.authorization;
  if (typeof authHeader === 'string' && authHeader.toLowerCase().startsWith('bearer ')) {
    const token = authHeader.slice(7).trim();
    if (token) return token;
  }
  const headerKey = req.headers['x-api-key'];
  if (typeof headerKey === 'string' && headerKey.trim()) {
    return headerKey.trim();
  }
  return undefined;
}

/**
 * Optional API-key authentication middleware.
 * When `expectedKey` (or `config.apiKey`) is configured, requires a matching
 * `Authorization: Bearer <key>` or `X-API-Key: <key>` header.
 * Sets `res.locals.isAuthenticatedCaller = true` when verified.
 */
export function createApiKeyAuth(expectedKey: string | undefined = config.apiKey) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!expectedKey) {
      res.locals.isAuthenticatedCaller = false;
      next();
      return;
    }

    const provided = extractApiKey(req);
    if (!provided || !timingSafeEquals(provided, expectedKey)) {
      res.status(401).json({ error: 'Unauthorized: valid API key required.' });
      return;
    }

    res.locals.isAuthenticatedCaller = true;
    next();
  };
}
