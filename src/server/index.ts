/**
 * Server entry point.
 *
 * Startup order: validate secrets → apply migrations → bootstrap the owner
 * account (when OWNER_EMAIL/OWNER_PASSWORD are provided) → start the API on
 * 0.0.0.0:PORT → start the job worker. Shutdown closes the pool cleanly.
 */
import { config, assertSessionSecret, hasDatabase } from './config.js';
import { createApp } from './app.js';
import { closePool, withSystem } from './db/pool.js';
import { runMigrations } from './db/migrate.js';
import { hashPassword } from './lib/password.js';
import { logger } from './lib/logger.js';
import { startWorker, stopWorker } from './worker.js';

/**
 * Create or promote the owner account from environment variables. Existing
 * accounts are promoted to the owner role; the password is only set when the
 * account is created, so a rotated env password never silently resets a live
 * login.
 */
async function bootstrapOwner(): Promise<void> {
  if (!config.ownerEmail || !config.ownerPassword) {
    logger.info('owner.bootstrap_skipped', { reason: 'OWNER_EMAIL/OWNER_PASSWORD not set' });
    return;
  }
  const passwordHash = await hashPassword(config.ownerPassword);
  const result = await withSystem(async (client) => {
    const inserted = await client.query<{ id: string }>(
      `insert into users (email, password_hash, role, status, email_verified_at)
       values ($1, $2, 'owner', 'active', now())
       on conflict (email) do nothing
       returning id`,
      [config.ownerEmail, passwordHash],
    );
    if (inserted.rows.length > 0) {
      const userId = inserted.rows[0]!.id;
      await client.query(
        `insert into profiles (user_id, display_name, locale)
         values ($1, $2, 'ar')
         on conflict (user_id) do nothing`,
        [userId, 'ROFI Owner'],
      );
      await client.query(`select credit_grant($1, $2, 'grant', 'owner:bootstrap', 'Owner bootstrap credits', $1)`, [
        userId,
        5000,
      ]);
      return { created: true, userId };
    }
    const existing = await client.query<{ id: string }>(
      `update users set role = 'owner', status = 'active', updated_at = now()
        where email = $1
        returning id`,
      [config.ownerEmail],
    );
    return { created: false, userId: existing.rows[0]?.id ?? null };
  });
  logger.info('owner.bootstrap', { created: result.created, userId: result.userId });
}

async function main(): Promise<void> {
  assertSessionSecret();

  if (!hasDatabase()) {
    logger.error('startup.database_not_configured', {
      hint: 'Set DATABASE_URL (PostgreSQL). The API cannot start without a database.',
    });
    process.exitCode = 1;
    return;
  }

  const migrations = await runMigrations();
  logger.info('startup.migrations', { applied: migrations.applied.length, skipped: migrations.skipped });

  await bootstrapOwner();

  const app = createApp();
  const server = app.listen(config.port, '0.0.0.0', () => {
    logger.info('startup.listening', { port: config.port, env: config.env });
  });

  startWorker();

  const shutdown = async (signal: string) => {
    logger.info('shutdown.start', { signal });
    stopWorker();
    server.close();
    await closePool().catch((error) => logger.warn('shutdown.pool_close_failed', { error }));
    logger.info('shutdown.done');
    process.exit(0);
  };

  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('unhandledRejection', (reason) => logger.error('unhandled_rejection', { reason }));
  process.on('uncaughtException', (error) => logger.error('uncaught_exception', { error }));
}

main().catch(async (error) => {
  logger.error('startup.failed', { error });
  await closePool().catch(() => undefined);
  process.exit(1);
});
