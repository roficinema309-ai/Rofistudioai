/**
 * Express application assembly.
 *
 * One process serves both the JSON API under /api and the built SPA, so the
 * deployed container needs a single port. Middleware order matters:
 * headers → request context → body parsing → routes → 404 → error handler.
 */
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from './config.js';
import { errorHandler, notFoundHandler, requestContext, securityHeaders } from './http/middleware.js';
import { healthRouter } from './routes/health.js';
import { authRouter } from './routes/auth.js';
import { projectsRouter } from './routes/projects.js';
import { charactersRouter } from './routes/characters.js';
import { assetsRouter, mediaRouter } from './routes/assets.js';
import { creditsRouter } from './routes/credits.js';
import { jobsRouter } from './routes/jobs.js';
import { providersRouter } from './routes/providers.js';
import { ownerRouter } from './routes/owner.js';
import { timelinesRouter } from './routes/timelines.js';

const here = path.dirname(fileURLToPath(import.meta.url));

/**
 * The built SPA lives in dist/public. Resolve it by probing the layouts we
 * actually run in - `npm run dev:server` executes src/server/app.ts, while the
 * container runs the compiled dist/server/app.js - so both serve the same shell
 * instead of one of them answering every page request with a JSON 404.
 */
const publicDir =
  [
    path.resolve(process.cwd(), 'dist/public'),
    path.resolve(here, '../public'),
    path.resolve(here, '../../dist/public'),
  ].find((candidate) => fs.existsSync(path.join(candidate, 'index.html'))) ??
  path.resolve(process.cwd(), 'dist/public');

export function createApp(): express.Express {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', config.trustProxy);

  app.use(securityHeaders());
  app.use(requestContext());
  app.use(express.json({ limit: '1mb' }));

  app.use('/api', healthRouter);
  app.use('/api', authRouter);
  app.use('/api', projectsRouter);
  app.use('/api', charactersRouter);
  app.use('/api', assetsRouter);
  app.use('/api', mediaRouter);
  app.use('/api', creditsRouter);
  app.use('/api', jobsRouter);
  app.use('/api', providersRouter);
  app.use('/api', timelinesRouter);
  app.use('/api', ownerRouter);

  const hasClient = fs.existsSync(path.join(publicDir, 'index.html'));
  if (hasClient) {
    app.use(
      express.static(publicDir, {
        index: false,
        maxAge: '1h',
        setHeaders: (res, filePath) => {
          if (filePath.endsWith('index.html')) res.setHeader('Cache-Control', 'no-cache');
        },
      }),
    );
    // SPA fallback: every non-API GET renders the app shell.
    app.use((req, res, next) => {
      if (req.method !== 'GET' && req.method !== 'HEAD') return next();
      if (req.path.startsWith('/api/')) return next();
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(path.join(publicDir, 'index.html'));
    });
  }

  app.use(notFoundHandler);
  app.use(errorHandler());
  return app;
}
