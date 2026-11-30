/**
 * PostgreSQL access.
 *
 * Every query runs inside a transaction that sets the RLS context
 * (app.user_id / app.is_owner / app.system) so row level security is the last
 * line of defence behind the API's own authorization checks.
 */
import pg from 'pg';
import { config, hasDatabase } from '../config.js';
import { AppError, unavailable } from '../http/errors.js';
import { logger } from '../lib/logger.js';

const { Pool } = pg;

let pool: pg.Pool | null = null;

function buildSsl(connectionString: string): { url: string; ssl?: pg.PoolConfig['ssl'] } {
  try {
    const parsed = new URL(connectionString);
    const mode = parsed.searchParams.get('sslmode');
    if (mode) parsed.searchParams.delete('sslmode');
    if (!mode || mode === 'disable') {
      return { url: parsed.toString() };
    }
    if (config.databaseCaCert) {
      return { url: parsed.toString(), ssl: { ca: config.databaseCaCert, rejectUnauthorized: true } };
    }
    // libpq semantics for sslmode=require: encrypt without CA verification.
    logger.warn('database.ssl_without_ca', {
      hint: 'Set SUPABASE_DB_CA_CERT to verify the database certificate.',
    });
    return { url: parsed.toString(), ssl: { rejectUnauthorized: false } };
  } catch {
    return { url: connectionString };
  }
}

export function getPool(): pg.Pool {
  if (!hasDatabase()) {
    throw unavailable(
      'DATABASE_NOT_CONFIGURED',
      'The database is not configured. Set DATABASE_URL in the environment.',
    );
  }
  if (!pool) {
    const { url, ssl } = buildSsl(config.databaseUrl as string);
    pool = new Pool({
      connectionString: url,
      ssl,
      max: Number.parseInt(process.env.PG_POOL_MAX ?? '10', 10) || 10,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 10_000,
      application_name: 'rofi-cinema-ai',
    });
    pool.on('error', (error) => logger.error('database.pool_error', { error }));
  }
  return pool;
}

export async function closePool(): Promise<void> {
  if (pool) {
    await pool.end();
    pool = null;
  }
}

export type Queryable = Pick<pg.PoolClient, 'query'>;

type ContextOptions = { userId?: string | null; isOwner?: boolean; system?: boolean };

/**
 * PostgreSQL exempts superusers, BYPASSRLS roles and (without FORCE) table
 * owners from row level security. Managed providers often hand out exactly such
 * a connection string, which would silently disable every policy in 0002.
 * User-scoped transactions therefore switch to the dedicated non-privileged
 * role created by migration 0005; trusted contexts keep the session role.
 */
const APP_DB_ROLE = process.env.APP_DB_ROLE ?? 'rofi_app';
let appRoleWarningLogged = false;

async function switchToAppRole(client: pg.PoolClient, options: ContextOptions): Promise<void> {
  if (!options.userId) return;
  if (!/^[a-z_][a-z0-9_]*$/.test(APP_DB_ROLE)) {
    logger.error('database.rls_role_invalid', { role: APP_DB_ROLE });
    return;
  }
  try {
    await client.query(`set local role ${APP_DB_ROLE}`);
  } catch (error) {
    if (!appRoleWarningLogged) {
      appRoleWarningLogged = true;
      logger.warn('database.rls_role_unavailable', {
        role: APP_DB_ROLE,
        hint: 'Run migrations so the non-privileged app role exists. Until then row level security is not enforced for this connection.',
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
}

async function runInContext<T>(options: ContextOptions, fn: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await getPool().connect();
  try {
    await client.query('begin');
    await client.query(
      `select set_config('app.user_id', $1, true),
              set_config('app.is_owner', $2, true),
              set_config('app.system', $3, true)`,
      [options.userId ?? '', options.isOwner ? 'on' : 'off', options.system ? 'on' : 'off'],
    );
    await switchToAppRole(client, options);
    const result = await fn(client);
    await client.query('commit');
    return result;
  } catch (error) {
    try {
      await client.query('rollback');
    } catch {
      /* connection already broken */
    }
    throw error;
  } finally {
    client.release();
  }
}

/** Run as the authenticated user (RLS scopes rows to that user). */
export function withUser<T>(
  userId: string | null,
  isOwner: boolean,
  fn: (client: pg.PoolClient) => Promise<T>,
): Promise<T> {
  if (!userId) throw new AppError(401, 'UNAUTHENTICATED', 'Authentication required.');
  return runInContext({ userId, isOwner }, fn);
}

/** Run as a trusted server internal (auth lookups, workers, owner operations). */
export function withSystem<T>(fn: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  return runInContext({ system: true }, fn);
}

export async function pingDatabase(): Promise<{ ok: boolean; latencyMs: number; error?: string }> {
  const started = Date.now();
  try {
    await getPool().query('select 1');
    return { ok: true, latencyMs: Date.now() - started };
  } catch (error) {
    return {
      ok: false,
      latencyMs: Date.now() - started,
      error: error instanceof Error ? error.message : 'unknown error',
    };
  }
}

export async function appliedMigrations(): Promise<{ count: number; latest: string | null }> {
  try {
    const result = await getPool().query<{ id: string }>(
      `select id from schema_migrations order by id desc limit 1`,
    );
    const countResult = await getPool().query<{ count: string }>('select count(*)::text as count from schema_migrations');
    return { count: Number.parseInt(countResult.rows[0]?.count ?? '0', 10), latest: result.rows[0]?.id ?? null };
  } catch {
    return { count: 0, latest: null };
  }
}
