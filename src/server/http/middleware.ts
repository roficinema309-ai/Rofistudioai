/**
 * HTTP middleware: request context, security headers, authentication,
 * authorization, rate limiting and centralised error handling.
 */
import type { ErrorRequestHandler, NextFunction, Request, RequestHandler, Response } from 'express';
import { randomUUID } from 'node:crypto';
import { ZodError } from 'zod';
import { AppError } from './errors.js';
import { logger } from '../lib/logger.js';
import { config } from '../config.js';
import { consumeRateLimit, subjectKey } from '../lib/ratelimit.js';
import { resolveSession, type SessionUser } from '../auth/session.js';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      requestId: string;
      auth?: SessionUser;
    }
  }
}

export function requestContext(): RequestHandler {
  return (req, res, next) => {
    req.requestId = randomUUID();
    res.setHeader('X-Request-Id', req.requestId);
    const started = Date.now();
    res.on('finish', () => {
      const entry = {
        requestId: req.requestId,
        method: req.method,
        path: req.path,
        status: res.statusCode,
        durationMs: Date.now() - started,
        userId: req.auth?.userId ?? null,
      };
      if (res.statusCode >= 500) logger.error('http.request', entry);
      else logger.debug('http.request', entry);
    });
    next();
  };
}

export function securityHeaders(): RequestHandler {
  const csp = [
    "default-src 'self'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    "object-src 'none'",
    "img-src 'self' data: blob:",
    "media-src 'self' blob:",
    "style-src 'self' 'unsafe-inline'",
    "script-src 'self'",
    "connect-src 'self'",
  ].join('; ');
  return (_req, res, next) => {
    res.setHeader('Content-Security-Policy', csp);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    if (config.isProd) {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    next();
  };
}

/** Wrap async route handlers so rejections reach the error handler. */
export function handler(fn: (req: Request, res: Response) => Promise<unknown> | unknown): RequestHandler {
  return (req, res, next) => {
    Promise.resolve(fn(req, res)).catch(next);
  };
}

export function authenticate(required = true): RequestHandler {
  return (req, _res, next) => {
    resolveSession(req)
      .then((user) => {
        if (user) req.auth = user;
        if (required && !user) {
          next(new AppError(401, 'AUTH_REQUIRED', 'Sign in to continue.'));
          return;
        }
        next();
      })
      .catch(next);
  };
}

export function requireOwner(): RequestHandler {
  return (req, _res, next) => {
    if (!req.auth) {
      next(new AppError(401, 'AUTH_REQUIRED', 'Sign in to continue.'));
      return;
    }
    if (!req.auth.isOwner) {
      next(new AppError(403, 'OWNER_ONLY', 'Owner access is required for this operation.'));
      return;
    }
    next();
  };
}

export interface RateLimitOptions {
  bucket: string;
  limit: number;
  windowSeconds: number;
}

/** Fixed-window rate limit keyed by user when signed in, otherwise by client IP. */
export function rateLimit(options: RateLimitOptions): RequestHandler {
  return (req, res, next) => {
    const subject = req.auth?.userId ?? req.ip ?? 'unknown';
    const key = subjectKey(options.bucket, subject);
    consumeRateLimit(key, options.limit, options.windowSeconds)
      .then((result) => {
        res.setHeader('X-RateLimit-Limit', String(options.limit));
        res.setHeader('X-RateLimit-Remaining', String(result.remaining));
        if (!result.allowed) {
          res.setHeader('Retry-After', String(result.retryAfterSeconds));
          next(new AppError(429, 'RATE_LIMITED', 'Too many requests. Try again shortly.'));
          return;
        }
        next();
      })
      .catch(next);
  };
}

function mapKnownError(error: unknown): AppError | null {
  if (error instanceof AppError) return error;
  if (error instanceof ZodError) {
    return new AppError(400, 'VALIDATION_ERROR', 'The request is invalid.', error.issues);
  }
  const candidate = error as { code?: string; message?: string; constraint?: string } | null;
  const message = candidate?.message ?? '';
  if (message.includes('insufficient_credits')) {
    return new AppError(402, 'INSUFFICIENT_CREDITS', 'You do not have enough credits for this action.');
  }
  if (message.includes('job_not_found')) {
    return new AppError(404, 'JOB_NOT_FOUND', 'That generation job does not exist.');
  }
  switch (candidate?.code) {
    case '23505':
      return new AppError(409, 'CONFLICT', 'That record already exists.');
    case '23503':
      return new AppError(400, 'INVALID_REFERENCE', 'A referenced record does not exist.');
    case '23514':
      return new AppError(400, 'INVALID_VALUE', 'A value violates a data constraint.');
    case '22P02':
      return new AppError(400, 'INVALID_INPUT', 'A malformed identifier or value was supplied.');
    case '42501':
      return new AppError(403, 'FORBIDDEN', 'You do not have access to that record.');
    default:
      return null;
  }
}

export const notFoundHandler: RequestHandler = (req, _res, next) => {
  next(new AppError(404, 'NOT_FOUND', `No route matches ${req.method} ${req.path}.`));
};

export function errorHandler(): ErrorRequestHandler {
  return (error: unknown, req: Request, res: Response, next: NextFunction) => {
    const mapped = mapKnownError(error);
    const appError =
      mapped ?? new AppError(500, 'INTERNAL_ERROR', 'An unexpected error occurred. Please try again.');
    if (appError.status >= 500) {
      logger.error('http.error', { requestId: req.requestId, path: req.path, method: req.method, error });
    } else {
      logger.debug('http.client_error', {
        requestId: req.requestId,
        path: req.path,
        code: appError.code,
        status: appError.status,
      });
    }
    if (res.headersSent) {
      next(error);
      return;
    }
    res.status(appError.status).json({
      error: {
        code: appError.code,
        message: appError.expose ? appError.message : 'An unexpected error occurred.',
        details: appError.expose ? appError.details : undefined,
        requestId: req.requestId,
      },
    });
  };
}
