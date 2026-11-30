/**
 * Integration tests for the ROFI CINEMA AI foundation.
 *
 * These run against a real PostgreSQL database and the real Express app - no
 * mocks, no stubbed providers. They assert the guarantees the platform claims:
 *
 *   - the API boots, health is honest about the database, and migrations ran
 *   - registration/login issue a session and the owner role comes from config
 *   - owner-only routes are enforced server-side, not just hidden in the UI
 *   - row level security keeps one user's rows invisible to another user
 *   - credits are only ever written through the append-only ledger, and the
 *     ledger always sums to the reported balance
 *   - a provider without server-side credentials refuses the job and charges
 *     nothing, instead of returning fake media
 *
 * Environment: DATABASE_URL must point at a migrated database. Run
 * `npm run migrate` first. Tests create their own users with unique emails and
 * never delete application data, so they are safe to run repeatedly.
 */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';

const RUN = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4).toString(36)}`;
const PASSWORD = 'Rofi-Foundation-Pass-2026';
const OWNER_EMAIL = `owner.${RUN}@rofi.test`;
const USER_A_EMAIL = `a.${RUN}@rofi.test`;
const USER_B_EMAIL = `b.${RUN}@rofi.test`;

// Must be set before any server module is imported, because config.ts reads the
// environment at import time.
process.env.NODE_ENV = 'test';
process.env.DATABASE_URL ??= 'postgres://rofi@127.0.0.1:5432/rofi_cinema';
process.env.SESSION_SECRET ??= 'test-session-secret-0123456789abcdef0123456789abcd';
process.env.OWNER_EMAIL = OWNER_EMAIL;
process.env.MIGRATE_ON_BOOT = 'false';
process.env.JOB_WORKER_ENABLED = 'false';

const PROVIDER_KEY_VARS = [
  'GEMINI_API_KEY',
  'SEEDANCE_API_KEY',
  'IMAGE_PROVIDER_API_KEY',
  'TTS_PROVIDER_API_KEY',
  'LLM_API_KEY',
];
const providerKeysConfigured = PROVIDER_KEY_VARS.some((name) => Boolean(process.env[name]));

interface Reply {
  status: number;
  body: any;
  cookie: string | null;
}

interface Credits {
  balance: number;
  held: number;
}

let base = '';
let server: Server | undefined;
let closePool: (() => Promise<void>) | undefined;

async function call(
  path: string,
  options: { method?: string; body?: unknown; cookie?: string | null } = {},
): Promise<Reply> {
  const headers: Record<string, string> = {};
  if (options.body !== undefined) headers['content-type'] = 'application/json';
  if (options.cookie) headers.cookie = options.cookie;

  const response = await fetch(`${base}${path}`, {
    method: options.method ?? 'GET',
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
    redirect: 'manual',
  });

  const raw = await response.text();
  let body: any = null;
  if (raw) {
    try {
      body = JSON.parse(raw);
    } catch {
      body = raw;
    }
  }
  const cookies = response.headers.getSetCookie?.() ?? [];
  const cookie = cookies.length > 0 ? cookies.map((value) => value.split(';')[0]).join('; ') : null;
  return { status: response.status, body, cookie };
}

function errorCode(body: any): string {
  return String(body?.error?.code ?? body?.code ?? '');
}

function listOf(body: any, key: string): any[] {
  if (Array.isArray(body?.[key])) return body[key];
  if (Array.isArray(body?.rows)) return body.rows;
  if (Array.isArray(body)) return body;
  return [];
}

async function register(email: string): Promise<{ cookie: string; id: string; role: string }> {
  const created = await call('/api/auth/register', {
    method: 'POST',
    body: { email, password: PASSWORD, displayName: 'Foundation Test' },
  });
  assert.equal(created.status, 201, `register ${email} failed: ${created.status} ${JSON.stringify(created.body)}`);
  assert.ok(created.cookie, 'registration must issue a session cookie');

  const me = await call('/api/auth/me', { cookie: created.cookie });
  assert.equal(me.status, 200, `/auth/me failed: ${JSON.stringify(me.body)}`);
  const user = me.body?.user ?? me.body?.profile ?? me.body;
  assert.ok(user?.id, '/auth/me must return the authenticated user id');
  return { cookie: created.cookie!, id: String(user.id), role: String(user.role) };
}

async function creditsOf(cookie: string): Promise<Credits> {
  const res = await call('/api/credits', { cookie });
  assert.equal(res.status, 200, `/credits failed: ${JSON.stringify(res.body)}`);
  return {
    balance: Number(res.body.credits.balance),
    held: Number(res.body.credits.held),
  };
}

async function ledgerOf(cookie: string): Promise<any[]> {
  const res = await call('/api/credits/ledger', { cookie });
  assert.equal(res.status, 200, `/credits/ledger failed: ${JSON.stringify(res.body)}`);
  return listOf(res.body, 'entries');
}

before(async () => {
  const { createApp } = await import('../src/server/app.js');
  const pool = await import('../src/server/db/pool.js');
  closePool = pool.closePool;

  // Throttle counters are shared across runs by design; clear them so repeated
  // test executions are not rate limited by earlier runs from the same host.
  // This is test state, not application data.
  await pool.withSystem((client) => client.query('delete from rate_limits'));

  const app = createApp();
  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', () => resolve());
  });
  const address = server!.address() as AddressInfo;
  base = `http://127.0.0.1:${address.port}`;
});

after(async () => {
  if (server) {
    await new Promise<void>((resolve) => server!.close(() => resolve()));
  }
  await closePool?.();
});

describe('health and public status', () => {
  it('reports a healthy database and applied migrations', async () => {
    const health = await call('/api/health');
    assert.equal(health.status, 200);
    assert.equal(health.body.status, 'ok');
    assert.equal(health.body.checks.database.ok, true);
    assert.ok(
      health.body.checks.database.migrations.count >= 4,
      `expected at least 4 applied migrations, got ${health.body.checks.database.migrations.count}`,
    );
    assert.ok(health.body.checks.database.migrations.latest, 'latest migration should be recorded');
  });

  it('exposes platform status without any secret material', async () => {
    const status = await call('/api/status');
    assert.equal(status.status, 200);
    assert.equal(status.body.defaultLocale, 'ar', 'Arabic is the default locale');

    const providers = listOf(status.body, 'providers');
    assert.ok(providers.length > 0, 'provider catalogue should be seeded');

    const serialized = JSON.stringify(status.body).toLowerCase();
    for (const secretish of ['api_key', 'apikey', 'secret', 'password']) {
      assert.ok(!serialized.includes(secretish), `/api/status must not leak "${secretish}"`);
    }
  });

  it('never reports a provider as available without server-side credentials', async () => {
    if (providerKeysConfigured) return; // a real key is present, availability is legitimate
    const status = await call('/api/status');
    const providers = listOf(status.body, 'providers');
    const available = providers.filter((provider) => provider.status === 'available');
    assert.deepEqual(
      available.map((provider) => provider.key),
      [],
      'no provider may claim availability while its credentials are absent',
    );
  });
});

describe('authentication, roles and authorization', () => {
  let owner: { cookie: string; id: string; role: string };
  let userA: { cookie: string; id: string; role: string };
  let userB: { cookie: string; id: string; role: string };

  it('assigns the owner role from configuration and user role otherwise', async () => {
    owner = await register(OWNER_EMAIL);
    userA = await register(USER_A_EMAIL);
    userB = await register(USER_B_EMAIL);

    assert.equal(owner.role, 'owner');
    assert.equal(userA.role, 'user');
    assert.equal(userB.role, 'user');
  });

  it('rejects unauthenticated access to protected routes', async () => {
    const anonymous = await call('/api/projects');
    assert.equal(anonymous.status, 401);
  });

  it('enforces owner-only routes on the server', async () => {
    const denied = await call('/api/owner/overview', { cookie: userA.cookie });
    assert.equal(denied.status, 403, `expected 403 for a normal user, got ${denied.status}`);

    const allowed = await call('/api/owner/overview', { cookie: owner.cookie });
    assert.equal(allowed.status, 200);
    assert.ok(allowed.body.overview, 'overview payload should be present');
    assert.ok(
      Number(allowed.body.overview.counts.users) >= 3,
      'overview should count the registered users',
    );
  });

  it('rejects a wrong password without revealing which field was wrong', async () => {
    const bad = await call('/api/auth/login', {
      method: 'POST',
      body: { email: USER_A_EMAIL, password: 'definitely-not-the-password' },
    });
    assert.equal(bad.status, 401);
    assert.equal(errorCode(bad.body), 'INVALID_CREDENTIALS');
  });

  it('rejects a duplicate registration', async () => {
    const duplicate = await call('/api/auth/register', {
      method: 'POST',
      body: { email: USER_A_EMAIL, password: PASSWORD },
    });
    assert.equal(duplicate.status, 409);
  });

  it('validates input server-side', async () => {
    const invalid = await call('/api/projects', {
      method: 'POST',
      cookie: userA.cookie,
      body: { title: '' },
    });
    assert.equal(invalid.status, 400, 'an empty project title must be rejected');
  });

  describe('row level security', () => {
    let projectId = '';

    it('creates a project owned by user A', async () => {
      const created = await call('/api/projects', {
        method: 'POST',
        cookie: userA.cookie,
        body: { title: `RLS isolation ${RUN}`, kind: 'film' },
      });
      assert.equal(created.status, 201, `project create failed: ${JSON.stringify(created.body)}`);
      projectId = String(created.body.project.id);
      assert.ok(projectId);
    });

    it('hides that project from another user entirely', async () => {
      const foreign = await call(`/api/projects/${projectId}`, { cookie: userB.cookie });
      assert.equal(foreign.status, 404, 'another user must not be able to read the project');

      const own = await call(`/api/projects/${projectId}`, { cookie: userA.cookie });
      assert.equal(own.status, 200);
    });

    it('scopes project listings to the caller', async () => {
      const mine = listOf((await call('/api/projects', { cookie: userA.cookie })).body, 'projects');
      assert.ok(mine.some((project) => project.id === projectId));

      const theirs = listOf((await call('/api/projects', { cookie: userB.cookie })).body, 'projects');
      assert.ok(!theirs.some((project) => project.id === projectId));
    });
  });

  describe('credit ledger', () => {
    it('opens every new account with a ledger that sums to its balance', async () => {
      const credits = await creditsOf(userB.cookie);
      const ledger = await ledgerOf(userB.cookie);

      // The seeded signup grant means a fresh account is not necessarily zero,
      // but the balance must always be exactly the sum of its ledger entries.
      const sum = ledger.reduce((total, entry) => total + Number(entry.delta), 0);
      assert.equal(credits.balance, sum, 'balance must equal the sum of ledger deltas');
      assert.ok(credits.balance >= 0, 'a new account cannot have a negative balance');
      assert.ok(
        ledger.some((entry) => entry.kind === 'grant'),
        'the signup grant must be recorded in the ledger',
      );
    });

    it('records an owner grant as an append-only ledger entry', async () => {
      const before = await creditsOf(userA.cookie);

      const grant = await call(`/api/owner/users/${userA.id}/credits`, {
        method: 'POST',
        cookie: owner.cookie,
        body: { amount: 50, idempotencyKey: `test-grant-${RUN}`, note: 'foundation test grant' },
      });
      assert.equal(grant.status, 201, `grant failed: ${JSON.stringify(grant.body)}`);

      const after = await creditsOf(userA.cookie);
      assert.equal(after.balance, before.balance + 50, 'the grant must add exactly its amount');

      const ledger = await ledgerOf(userA.cookie);
      assert.ok(
        ledger.some((entry) => Number(entry.delta) === 50 && entry.kind === 'grant'),
        'the grant must appear in the ledger',
      );
      const sum = ledger.reduce((total, entry) => total + Number(entry.delta), 0);
      assert.equal(after.balance, sum, 'balance must still equal the ledger sum after a grant');
    });

    it('does not double-credit a repeated idempotency key', async () => {
      const before = await creditsOf(userA.cookie);

      const repeated = await call(`/api/owner/users/${userA.id}/credits`, {
        method: 'POST',
        cookie: owner.cookie,
        body: { amount: 50, idempotencyKey: `test-grant-${RUN}`, note: 'foundation test grant' },
      });
      assert.ok(repeated.status === 201 || repeated.status === 200, `unexpected ${repeated.status}`);

      const after = await creditsOf(userA.cookie);
      assert.equal(after.balance, before.balance, 'a repeated idempotency key must not credit twice');
    });

    it('keeps one user’s ledger invisible to another user', async () => {
      const aEntries = await ledgerOf(userA.cookie);
      const bEntries = await ledgerOf(userB.cookie);
      const aIds = new Set(aEntries.map((entry) => String(entry.id)));
      const overlap = bEntries.filter((entry) => aIds.has(String(entry.id)));
      assert.deepEqual(overlap, [], 'user B must not see any of user A ledger entries');
    });
  });

  describe('generation jobs refuse to fake output', () => {
    it('rejects a real provider that has no server-side credentials and charges nothing', async () => {
      if (providerKeysConfigured) return; // credentials exist, so a job would legitimately be accepted

      const { withSystem } = await import('../src/server/db/pool.js');
      const seeded = await withSystem((client) =>
        client.query<{ provider_key: string; model_id: string }>(
          `select provider_key, model_id from model_registry
            where capability = 'video' and is_enabled = true
            order by provider_key limit 1`,
        ),
      );
      const model = seeded.rows[0];
      assert.ok(model, 'a video model must be seeded in model_registry');

      const before = await creditsOf(userA.cookie);
      const job = await call('/api/jobs', {
        method: 'POST',
        cookie: userA.cookie,
        body: {
          kind: 'video',
          providerKey: model.provider_key,
          modelId: model.model_id,
          input: { prompt: 'foundation test' },
        },
      });

      assert.equal(job.status, 409, `expected a refusal, got ${job.status} ${JSON.stringify(job.body)}`);
      assert.ok(
        ['PROVIDER_NOT_CONFIGURED', 'PROVIDER_NOT_IMPLEMENTED', 'PROVIDER_DISABLED', 'MODEL_DISABLED'].includes(
          errorCode(job.body),
        ),
        `unexpected error code: ${errorCode(job.body)}`,
      );

      const after = await creditsOf(userA.cookie);
      assert.equal(after.balance, before.balance, 'a refused job must not consume credits');
      assert.equal(after.held, before.held, 'a refused job must not hold credits');
    });

    it('reports an unknown model instead of silently substituting one', async () => {
      const unknown = await call('/api/jobs', {
        method: 'POST',
        cookie: userA.cookie,
        body: { kind: 'video', providerKey: 'veo', modelId: 'does-not-exist', input: {} },
      });
      assert.equal(unknown.status, 404);
      assert.equal(errorCode(unknown.body), 'MODEL_NOT_FOUND');
    });
  });
});

describe('editing timelines', () => {
  let cookieA = '';
  let cookieB = '';
  let timelineId = '';

  it('assembles clips and recomputes the timeline duration from them', async () => {
    const a = await register(`edit.a.${RUN}@rofi.test`);
    const b = await register(`edit.b.${RUN}@rofi.test`);
    cookieA = a.cookie;
    cookieB = b.cookie;

    const project = await call('/api/projects', {
      method: 'POST',
      cookie: cookieA,
      body: { title: 'Timeline Test Film', kind: 'film' },
    });
    assert.equal(project.status, 201, JSON.stringify(project.body));
    const projectId = String(project.body.project.id);

    const created = await call(`/api/projects/${projectId}/timelines`, {
      method: 'POST',
      cookie: cookieA,
      body: { title: 'Cut 1', fps: 24 },
    });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    timelineId = String(created.body.timeline.id);
    assert.equal(Number(created.body.timeline.duration_seconds), 0);

    const first = await call(`/api/timelines/${timelineId}/clips`, {
      method: 'POST',
      cookie: cookieA,
      body: { track: 'video', positionSeconds: 0, durationSeconds: 8 },
    });
    assert.equal(first.status, 201, JSON.stringify(first.body));
    assert.equal(Number(first.body.timeline.duration_seconds), 8);

    const second = await call(`/api/timelines/${timelineId}/clips`, {
      method: 'POST',
      cookie: cookieA,
      body: { track: 'video', positionSeconds: 8, durationSeconds: 7 },
    });
    assert.equal(second.status, 201, JSON.stringify(second.body));
    assert.equal(Number(second.body.timeline.duration_seconds), 15);

    const detail = await call(`/api/timelines/${timelineId}`, { cookie: cookieA });
    assert.equal(detail.status, 200, JSON.stringify(detail.body));
    assert.equal(detail.body.clips.length, 2);
  });

  it('keeps another user timeline invisible and unwritable', async () => {
    const read = await call(`/api/timelines/${timelineId}`, { cookie: cookieB });
    assert.equal(read.status, 404, `expected 404 for a foreign timeline, got ${read.status}`);

    const write = await call(`/api/timelines/${timelineId}/clips`, {
      method: 'POST',
      cookie: cookieB,
      body: { track: 'video', durationSeconds: 5 },
    });
    assert.equal(write.status, 404);
    assert.equal(errorCode(write.body), 'TIMELINE_NOT_FOUND');
  });
});
