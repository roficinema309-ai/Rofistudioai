/**
 * Migration runner.
 *
 * Applies db/migrations/*.sql in filename order, once each, inside a transaction,
 * under a PostgreSQL advisory lock so concurrent instances cannot race.
 */
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getPool } from './pool.js';
import { logger } from '../lib/logger.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '../../..');
export const migrationsDir = process.env.MIGRATIONS_DIR ?? path.join(repoRoot, 'db', 'migrations');

const LOCK_KEY = 'rofi_cinema_migrations';

export interface MigrationResult {
  applied: string[];
  skipped: number;
}

export async function runMigrations(): Promise<MigrationResult> {
  const pool = getPool();
  const client = await pool.connect();
  const applied: string[] = [];
  let skipped = 0;

  try {
    await client.query('select pg_advisory_lock(hashtext($1))', [LOCK_KEY]);
    await client.query(`
      create table if not exists schema_migrations (
        id text primary key,
        applied_at timestamptz not null default now(),
        duration_ms integer not null default 0
      )
    `);

    const files = (await readdir(migrationsDir)).filter((name) => name.endsWith('.sql')).sort();
    const done = new Set(
      (await client.query<{ id: string }>('select id from schema_migrations')).rows.map((row) => row.id),
    );

    for (const file of files) {
      if (done.has(file)) {
        skipped += 1;
        continue;
      }
      const sql = await readFile(path.join(migrationsDir, file), 'utf8');
      const started = Date.now();
      try {
        await client.query('begin');
        await client.query(sql);
        await client.query('insert into schema_migrations (id, duration_ms) values ($1, $2)', [
          file,
          Date.now() - started,
        ]);
        await client.query('commit');
        applied.push(file);
        logger.info('migration.applied', { file, durationMs: Date.now() - started });
      } catch (error) {
        await client.query('rollback');
        logger.error('migration.failed', { file, error });
        throw error;
      }
    }
    return { applied, skipped };
  } finally {
    try {
      await client.query('select pg_advisory_unlock(hashtext($1))', [LOCK_KEY]);
    } catch {
      /* releasing on a broken connection is unnecessary: the lock is session scoped */
    }
    client.release();
  }
}
