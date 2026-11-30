#!/usr/bin/env node
/** CLI entry point: `npm run migrate` */
import { closePool, hasDatabaseReady } from './pool.js';
import { runMigrations, migrationsDir } from './migrate.js';
import { config, hasDatabase } from '../config.js';
import { logger } from '../lib/logger.js';

async function main(): Promise<void> {
  if (!hasDatabase()) {
    logger.error('migrate.database_not_configured', { hint: 'Set DATABASE_URL before migrating.' });
    process.exitCode = 1;
    return;
  }
  logger.info('migrate.start', { migrationsDir, env: config.env });
  const result = await runMigrations();
  logger.info('migrate.done', { applied: result.applied, skipped: result.skipped });
  if (result.applied.length === 0) {
    logger.info('migrate.up_to_date');
  }
  void hasDatabaseReady;
}

main()
  .catch((error) => {
    logger.error('migrate.error', { error });
    process.exitCode = 1;
  })
  .finally(async () => {
    await closePool();
  });
