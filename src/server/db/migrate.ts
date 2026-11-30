/**
 * Migration runner.
 *
 * Applies db/migrations/*.sql in filename order, once each, inside a transaction,
 * under a PostgreSQL advisory lock so concurrent instances cannot race.
 */
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { PoolClient } from 'pg';
import { getPool } from './pool.js';
import { logger } from '../lib/logger.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '../../..');
export const migrationsDir = process.env.MIGRATIONS_DIR ?? path.join(repoRoot, 'db', 'migrations');

const LOCK_KEY = 'rofi_cinema_migrations';
/** Archived foreign tables are moved here: preserved for the operator, never exposed by the API schema. */
const LEGACY_SCHEMA = 'legacy_archive';

/**
 * Columns our schema depends on for row level security. A table that exists
 * with a different shape was created by an earlier, unrelated schema: the
 * `create table if not exists` statements in 0001 keep it silently and the RLS
 * migration then fails on a missing column.
 */
const EXPECTED_COLUMNS: Array<{ table: string; column: string }> = [
  { table: 'users', column: 'id' },
  { table: 'profiles', column: 'user_id' },
  { table: 'sessions', column: 'user_id' },
  { table: 'subscriptions', column: 'user_id' },
  { table: 'invoices', column: 'user_id' },
  { table: 'projects', column: 'user_id' },
  { table: 'episodes', column: 'user_id' },
  { table: 'scenes', column: 'user_id' },
  { table: 'shots', column: 'user_id' },
  { table: 'storyboards', column: 'user_id' },
  { table: 'assets', column: 'user_id' },
  { table: 'characters', column: 'user_id' },
  { table: 'character_assets', column: 'user_id' },
  { table: 'timelines', column: 'user_id' },
  { table: 'timeline_clips', column: 'user_id' },
  { table: 'renders', column: 'user_id' },
  { table: 'generation_jobs', column: 'user_id' },
  { table: 'credit_ledger', column: 'user_id' },
];

/**
 * Rename (never drop) tables left by an earlier schema so 0001 can create the
 * shape the application expects. Rows are preserved under `legacy_<table>_<ts>`
 * and the rename is reported in the log, so an operator can inspect or migrate
 * the old data afterwards.
 */
async function parkIncompatibleLegacyTables(client: PoolClient): Promise<string[]> {
  const columns = await client.query<{ table_name: string; column_name: string; data_type: string }>(
    `select table_name, column_name, data_type
       from information_schema.columns
      where table_schema = 'public'`,
  );
  const byTable = new Map<string, Map<string, string>>();
  for (const row of columns.rows) {
    const shape = byTable.get(row.table_name) ?? new Map<string, string>();
    shape.set(row.column_name, row.data_type);
    byTable.set(row.table_name, shape);
  }

  const epoch = new Date().toISOString().replace(/[^0-9]/g, '').slice(0, 14);
  const parked: string[] = [];
  for (const { table, column } of EXPECTED_COLUMNS) {
    const shape = byTable.get(table);
    if (!shape) continue;
    if (shape.get(column) === 'uuid') continue;
    const legacy = `legacy_${table}_${epoch}`;
    const statement = await client.query<{ move: string; rename: string; harden: string }>(
      `select format('alter table public.%I set schema %I', $1::text, $3::text) as move,
              format('alter table %I.%I rename to %I', $3::text, $1::text, $2::text) as rename,
              format('alter table %I.%I enable row level security', $3::text, $2::text) as harden`,
      [table, legacy, LEGACY_SCHEMA],
    );
    await client.query(`create schema if not exists ${LEGACY_SCHEMA}`);
    await client.query(statement.rows[0]!.move);
    await client.query(statement.rows[0]!.rename);
    // Defence in depth: deny-all RLS on the archive, which lives outside `public`.
    await client.query(statement.rows[0]!.harden);
    parked.push(`${table} -> ${LEGACY_SCHEMA}.${legacy}`);
    logger.warn('migration.legacy_table_parked', { table, parkedAs: `${LEGACY_SCHEMA}.${legacy}` });
  }
  return parked;
}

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

    const parked = await parkIncompatibleLegacyTables(client);
    if (parked.length > 0) {
      // 0001 must run again so the parked tables are recreated in our shape.
      await client.query(`delete from schema_migrations where id = '0001_schema.sql'`);
      logger.warn('migration.schema_reapplied', { reason: 'legacy tables parked', parked });
    }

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
