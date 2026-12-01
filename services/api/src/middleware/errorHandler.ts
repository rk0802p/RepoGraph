import { Request, Response, NextFunction } from 'express';
import { config } from '../config/index.js';

export interface AppError extends Error {
  statusCode?: number;
  details?: unknown;
}

export function errorHandler(
  err: AppError,
  _req: Request,
  res: Response,
  _next: NextFunction
): void {
  const statusCode = err.statusCode || 500;
  const isProdInternalError = config.nodeEnv === 'production' && statusCode >= 500;
  const message = isProdInternalError
    ? 'Internal Server Error'
    : err.message || 'Internal Server Error';

  console.error(`[Error] ${statusCode} - ${err.message || 'Internal Server Error'}`, err.stack);

  res.status(statusCode).json({
    status: 'error',
    statusCode,
    message,
    ...(!isProdInternalError && err.details ? { details: err.details } : {}),
    timestamp: new Date().toISOString(),
  });
}
