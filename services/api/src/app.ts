import express, { Express } from 'express';
import cors from 'cors';
import compression from 'compression';
import { config } from './config/index.js';
import { requestLogger } from './middleware/requestLogger.js';
import { errorHandler } from './middleware/errorHandler.js';
import { createApiKeyAuth } from './middleware/auth.js';
import { apiRouter } from './routes/index.js';

function resolveCorsOrigin(corsOrigin: string): boolean | string | string[] {
  if (!corsOrigin) {
    return false;
  }
  if (corsOrigin === '*') {
    return '*';
  }
  const origins = corsOrigin
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);
  return origins.length <= 1 ? (origins[0] ?? false) : origins;
}

export function createApp(options?: { apiKey?: string }): Express {
  const app = express();
  app.set('trust proxy', config.trustProxy);
  app.disable('x-powered-by');
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    next();
  });

  // Basic Middleware
  app.use(compression() as unknown as express.RequestHandler);
  app.use(cors({ origin: resolveCorsOrigin(config.corsOrigin) }));
  app.use(express.json({ limit: '10mb' }));
  app.use(express.urlencoded({ extended: true }));
  app.use(requestLogger);

  // Mount API Router (protect /api/repositories with optional API-key auth; keep /api/health open)
  app.use('/api/repositories', createApiKeyAuth(options?.apiKey));
  app.use('/api', apiRouter);

  // 404 Handler
  app.use((_req, res) => {
    res.status(404).json({
      status: 'error',
      statusCode: 404,
      message: 'Resource not found',
    });
  });

  // Global Error Handler
  app.use(errorHandler);

  return app;
}
