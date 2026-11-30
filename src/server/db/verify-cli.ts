/**
 * Database and row level security verification.
 *
 * The API must never talk to PostgreSQL with a role that silently bypasses RLS:
 * a superuser, a role with BYPASSRLS, or a table owner without FORCE ROW LEVEL
 * SECURITY would make every policy in 0002 ineffective while the application
 * still looked healthy. Managed providers (Supabase included) often hand out
 * exactly such a connection string.
 *
 * This command inspects the live database, proves that the API's per-request
 * `SET LOCAL ROLE rofi_app` switch actually works, and exits non-zero when the
 * effective role cannot be constrained. It never writes data.
 *
 * Usage: DATABASE_URL=... npm run db:verify
 */
import { config } from '../config.js';
import { closePool, getPool } from './pool.js';

interface RoleFacts {
  current_user: string;
  session_user: string;
  rolsuper: boolean;
  rolbypassrls: boolean;
}

interface AppRoleFacts {
  rolsuper: boolean;
  rolbypassrls: boolean;
}

interface TableFacts {
  total: number;
  enabled: number;
  forced: number;
}

async function main(): Promise<void> {
  if (!config.databaseUrl) {
    console.error('DATABASE_URL is not set; cannot verify the database.');
    process.exit(2);
  }

  const target = describeTarget(config.databaseUrl);
  const pool = getPool();
  const client = await pool.connect();
  const problems: string[] = [];
  const notes: string[] = [];

  try {
    const who = (
      await client.query<RoleFacts>(
        `select current_user, session_user, r.rolsuper, r.rolbypassrls
           from pg_roles r
          where r.rolname = current_user`,
      )
    ).rows[0];
    if (!who) throw new Error('could not read the current database role');

    const appRole = (
      await client.query<AppRoleFacts>(
        `select rolsuper, rolbypassrls from pg_roles where rolname = 'rofi_app'`,
      )
    ).rows[0];

    // Switching for real is the only proof that the API's user-scoped
    // transactions run under a role the policies can constrain.
    let switchedTo: string | null = null;
    if (appRole) {
      try {
        await client.query('begin');
        await client.query('set local role rofi_app');
        switchedTo = (await client.query<{ current_user: string }>('select current_user')).rows[0]?.current_user ?? null;
      } catch (error) {
        problems.push(
          `SET LOCAL ROLE rofi_app failed, so user-scoped queries fall back to the session role: ${
            (error as Error).message
          }`,
        );
      } finally {
        await client.query('rollback');
      }
    }

    const tables = (
      await client.query<TableFacts>(
        `select count(*)::int as total,
                count(*) filter (where c.relrowsecurity)::int as enabled,
                count(*) filter (where c.relforcerowsecurity)::int as forced
           from pg_class c
           join pg_namespace n on n.oid = c.relnamespace
          where n.nspname = 'public' and c.relkind = 'r'`,
      )
    ).rows[0];
    if (!tables) throw new Error('could not read table security flags');

    // One row per table: aggregating into an array depends on the driver's type
    // parsers, which do not map every PostgreSQL array OID back to a JS array.
    const unforced = (
      await client.query<{ relname: string }>(
        `select c.relname
           from pg_class c
           join pg_namespace n on n.oid = c.relnamespace
          where n.nspname = 'public'
            and c.relkind = 'r'
            and c.relrowsecurity
            and not c.relforcerowsecurity
            and c.relname <> 'schema_migrations'
          order by c.relname`,
      )
    ).rows.map((row) => row.relname);

    const policies = (
      await client.query<{ count: number }>(
        `select count(*)::int as count from pg_policies where schemaname = 'public'`,
      )
    ).rows[0]?.count ?? 0;

    // A policy whose expression is literally `true` exposes every row to every
    // caller. That is intended for public catalog data (plans, provider
    // metadata) but is a data leak on user-owned tables - it is exactly the
    // shape of the legacy `generations` policy that allowed reading other
    // accounts' records.
    const permissiveAllowed = [
      'plans',
      'provider_config',
      'model_registry',
      'system_settings',
      'schema_migrations',
    ];
    const permissive = (
      await client.query<{ tablename: string; policyname: string }>(
        `select tablename, policyname
           from pg_policies
          where schemaname = 'public'
            and (coalesce(qual, '') = 'true' or coalesce(with_check, '') = 'true')
          order by tablename, policyname`,
      )
    ).rows;
    const leaking = permissive.filter((row) => !permissiveAllowed.includes(row.tablename));

    const migrations = await client
      .query<{ id: string }>(`select id from schema_migrations order by id`)
      .then((result) => result.rows.map((row) => row.id))
      .catch(() => {
        problems.push('schema_migrations is missing; run `npm run migrate` first.');
        return [] as string[];
      });

    // Verdict -------------------------------------------------------------
    const sessionPrivileged = who.rolsuper || who.rolbypassrls;
    const appRoleUsable = Boolean(appRole) && switchedTo === 'rofi_app';

    if (appRole && (appRole.rolsuper || appRole.rolbypassrls)) {
      problems.push('rofi_app itself is superuser or BYPASSRLS, so policies do not apply to it.');
    }
    if (!appRole) {
      if (sessionPrivileged) {
        problems.push(
          'rofi_app is missing and the connecting role is superuser/BYPASSRLS, so RLS is not enforced.',
        );
      } else {
        notes.push(
          'rofi_app is missing; policies rely on the connecting role, which is not privileged.',
        );
      }
    }
    if (tables.enabled < tables.total) {
      problems.push(`${tables.total - tables.enabled} public table(s) have RLS disabled.`);
    }
    if (leaking.length) {
      problems.push(
        `unrestricted (USING true) policies expose user data: ${leaking
          .map((row) => `${row.tablename}.${row.policyname}`)
          .join(', ')}`,
      );
    }
    if (permissive.length && !leaking.length) {
      notes.push(
        `unrestricted read policies exist only on catalog tables: ${[
          ...new Set(permissive.map((row) => row.tablename)),
        ].join(', ')}.`,
      );
    }
    if (unforced.length) {      problems.push(
        `RLS is enabled but not FORCEd on ${unforced.join(', ')}, so the owning role bypasses those policies.`,
      );
    }
    if (tables.forced < tables.enabled) {
      notes.push(
        'schema_migrations is RLS-enabled but not FORCEd: the migration runner must write it as the owning role.',
      );
    }

    // Report --------------------------------------------------------------
    console.log(`target        : ${target}`);
    console.log(
      `session role  : ${who.session_user} (superuser=${who.rolsuper}, bypassrls=${who.rolbypassrls})`,
    );
    console.log(
      `request role  : ${appRoleUsable ? 'rofi_app via SET LOCAL ROLE' : `${who.current_user} (no app role switch)`}`,
    );
    console.log(
      `app role      : ${appRole ? `present (superuser=${appRole.rolsuper}, bypassrls=${appRole.rolbypassrls})` : 'absent'}`,
    );
    console.log(
      `rls tables    : ${tables.enabled}/${tables.total} enabled, ${tables.forced} forced, ${policies} policies`,
    );
    console.log(`migrations    : ${migrations.length ? migrations.join(', ') : 'none'}`);
    for (const note of notes) console.log(`note          : ${note}`);

    if (problems.length) {
      console.error('');
      for (const problem of problems) console.error(`FAIL: ${problem}`);
      process.exitCode = 1;
      return;
    }
    console.log('');
    console.log(
      appRoleUsable
        ? 'PASS: user-scoped queries run under a non-privileged role and every policy applies.'
        : 'PASS: RLS applies to the connecting role; no privileged bypass detected.',
    );
  } finally {
    client.release();
    await closePool();
  }
}

function describeTarget(connectionString: string): string {
  try {
    const parsed = new URL(connectionString);
    return `${parsed.hostname}${parsed.pathname}`;
  } catch {
    return '(unparseable DATABASE_URL)';
  }
}

main().catch((error) => {
  console.error(`database verification crashed: ${(error as Error).message}`);
  process.exit(1);
});
