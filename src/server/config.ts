/**
 * Environment configuration.
 *
 * Rules enforced here:
 *  - Secrets are read from process.env only. Nothing is written to disk and
 *    nothing is ever sent to the browser.
 *  - Missing optional integrations degrade to an explicit "not configured"
 *    state instead of a fake implementation.
 */
import { AppError } from '../http/errors.js';

function readEnv(name: string): string | undefined {
  const raw = process.env[name];
  if (raw === undefined) return undefined;
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

const isProd = process.env.NODE_ENV === 'production';

const DEV_SESSION_SECRET = 'dev-only-insecure-session-secret-do-not-use-in-production';

const sessionSecret = readEnv('SESSION_SECRET') ?? (isProd ? '' : DEV_SESSION_SECRET);

const port = Number.parseInt(readEnv('PORT') ?? '3000', 10);

export const config = {
  env: isProd ? 'production' : 'development',
  isProd,
  port: Number.isFinite(port) && port > 0 ? port : 3000,
  databaseUrl: readEnv('DATABASE_URL'),
  databaseCaCert: readEnv('SUPABASE_DB_CA_CERT')?.replace(/\\n/g, '\n'),
  sessionSecret,
  sessionCookieName: readEnv('SESSION_COOKIE_NAME') ?? 'rofi_session',
  sessionTtlDays: Math.max(1, Number.parseInt(readEnv('SESSION_TTL_DAYS') ?? '30', 10) || 30),
  ownerEmail: readEnv('OWNER_EMAIL')?.toLowerCase(),
  ownerPassword: readEnv('OWNER_PASSWORD'),
  signupEnabled: readEnv('SIGNUP_ENABLED') !== 'false',
  workerEnabled: readEnv('ENABLE_WORKER') !== 'false',
  workerPollMs: Math.max(500, Number.parseInt(readEnv('WORKER_POLL_MS') ?? '3000', 10) || 3000),
  logLevel: (readEnv('LOG_LEVEL') ?? (isProd ? 'info' : 'debug')) as 'debug' | 'info' | 'warn' | 'error',
  trustProxy: readEnv('TRUST_PROXY') !== 'false',
  storage: {
    driver: readEnv('STORAGE_DRIVER') ?? 'none',
    bucket: readEnv('STORAGE_BUCKET'),
    supabaseUrl: readEnv('SUPABASE_URL'),
    supabaseServiceKey: readEnv('SUPABASE_SERVICE_ROLE_KEY'),
  },
} as const;

export function hasDatabase(): boolean {
  return Boolean(config.databaseUrl);
}

/** Read a provider credential from the server environment (never from client input). */
export function readProviderSecret(envVarName: string | null | undefined): string | undefined {
  if (!envVarName) return undefined;
  if (!/^[A-Z][A-Z0-9_]{1,99}$/.test(envVarName)) return undefined;
  return readEnv(envVarName);
}

/**
 * Session cookies are signed with SESSION_SECRET. Refuse to issue sessions
 * with the development fallback when running in production.
 */
export function assertSessionSecret(): void {
  if (!config.sessionSecret) {
    throw new AppError(
      503,
      'SESSION_SECRET_MISSING',
      'SESSION_SECRET is not configured, so authentication is disabled.',
    );
  }
  if (config.isProd && config.sessionSecret === DEV_SESSION_SECRET) {
    throw new AppError(503, 'SESSION_SECRET_WEAK', 'SESSION_SECRET must be set to a unique value.');
  }
}

export function publicConfig() {
  return {
    env: config.env,
    signupEnabled: config.signupEnabled,
    storageConfigured: config.storage.driver !== 'none',
    databaseConfigured: hasDatabase(),
  };
}
