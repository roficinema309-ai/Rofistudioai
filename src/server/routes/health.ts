/** Health and public platform status endpoints. No secrets are ever exposed. */
import { Router } from 'express';
import { appliedMigrations, pingDatabase } from '../db/pool.js';
import { config } from '../config.js';
import { handler } from '../http/middleware.js';
import { listProviders } from '../providers/registry.js';
import { storage } from '../storage/index.js';
import { getSetting, videoPolicy, SETTING_KEYS } from '../lib/settings.js';

export const healthRouter = Router();

healthRouter.get(
  '/health',
  handler(async (_req, res) => {
    const database = await pingDatabase();
    const migrations = database.ok ? await appliedMigrations().catch(() => ({ count: 0, latest: null })) : { count: 0, latest: null };
    const storageHealth = await storage().healthCheck();
    const healthy = database.ok;
    res.status(healthy ? 200 : 503).json({
      status: healthy ? 'ok' : 'degraded',
      version: process.env.npm_package_version ?? '0.1.0',
      uptimeSeconds: Math.round(process.uptime()),
      checks: {
        database: {
          ok: database.ok,
          latencyMs: database.latencyMs ?? null,
          migrations,
          error: database.ok ? undefined : database.error,
        },
        storage: storageHealth,
        worker: { enabled: config.workerEnabled },
      },
    });
  }),
);

/** Public configuration the client needs before sign-in. */
healthRouter.get(
  '/status',
  handler(async (_req, res) => {
    const [providers, policy, platformName, defaultLocale, signupSetting] = await Promise.all([
      listProviders().catch(() => []),
      videoPolicy(),
      getSetting<string>(SETTING_KEYS.platformName, 'ROFI CINEMA AI'),
      getSetting<string>(SETTING_KEYS.defaultLocale, 'ar'),
      getSetting<boolean>(SETTING_KEYS.signupEnabled, true),
    ]);
    res.json({
      platformName,
      defaultLocale,
      signupEnabled: config.signupEnabled && signupSetting,
      videoPolicy: policy,
      providers: providers.map((provider) => ({
        key: provider.key,
        displayName: provider.displayName,
        category: provider.category,
        capabilities: provider.capabilities,
        status: provider.status,
      })),
    });
  }),
);
