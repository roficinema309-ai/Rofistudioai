/**
 * Owner Center API.
 *
 * Every route here is owner-only and enforced server-side by `requireOwner()`,
 * not merely hidden in the UI. Configuration that used to be hard-coded -
 * provider enablement, model costs, credit costs, video policy, limits - lives
 * in the database and is edited from here.
 *
 * Credentials are never stored or returned in plaintext: a provider row only
 * references the *name* of the environment variable that holds its secret.
 */
import { Router } from 'express';
import { z } from 'zod';
import { withSystem } from '../db/pool.js';
import { authenticate, handler, requireOwner } from '../http/middleware.js';
import { parse, pagination, uuid } from '../http/validation.js';
import { AppError } from '../http/errors.js';
import { recordAudit } from '../lib/audit.js';
import { SETTING_KEYS, listSettings, setSetting, videoPolicy } from '../lib/settings.js';
import { listModels, listProviders } from '../providers/registry.js';
import { SeedanceVideoAdapter, adapterFor } from '../providers/adapters.js';
import type { ModelCapabilities } from '../providers/types.js';

export const ownerRouter = Router();
ownerRouter.use(authenticate(true), requireOwner());

const ENV_NAME = /^[A-Z][A-Z0-9_]{1,99}$/;

async function auditAction(
  req: Parameters<typeof handler>[0] extends never ? never : any,
  action: string,
  entityType: string,
  entityId: string | null,
  metadata?: Record<string, unknown>,
) {
  const auth = req.auth!;
  await recordAudit({
    action,
    actorUserId: auth.userId,
    actorRole: auth.role,
    entityType,
    entityId,
    requestId: req.requestId,
    metadata: metadata ?? {},
  });
}

ownerRouter.get(
  '/owner/overview',
  handler(async (_req, res) => {
    const overview = await withSystem(async (client) => {
      const counts = await client.query(
        `select
           (select count(*)::int from users) as users,
           (select count(*)::int from users where role = 'owner') as owners,
           (select count(*)::int from projects where deleted_at is null) as projects,
           (select count(*)::int from episodes) as episodes,
           (select count(*)::int from scenes) as scenes,
           (select count(*)::int from shots) as shots,
           (select count(*)::int from characters) as characters,
           (select count(*)::int from assets where status <> 'deleted') as assets,
           (select count(*)::int from generation_jobs) as jobs,
           (select count(*)::int from generation_jobs where status = 'failed') as failed_jobs,
           (select count(*)::int from generation_jobs where status = 'queued') as queued_jobs`,
      );
      const credits = await client.query(
        `select coalesce(sum(delta), 0)::int as net,
                coalesce(sum(case when delta < 0 then -delta else 0 end), 0)::int as consumed
           from credit_ledger`,
      );
      const recentFailures = await client.query(
        `select id, user_id, kind, provider_key, model_id, error_code, error_message, created_at
           from generation_jobs where status = 'failed'
          order by created_at desc limit 5`,
      );
      const migrations = await client.query('select count(*)::int as applied from schema_migrations');
      return {
        counts: counts.rows[0],
        credits: credits.rows[0],
        recentFailures: recentFailures.rows,
        migrationsApplied: migrations.rows[0]?.applied ?? 0,
      };
    });
    const [providers, policy] = await Promise.all([listProviders(), videoPolicy()]);
    res.json({
      overview,
      providers: providers.map((p) => ({ key: p.key, displayName: p.displayName, status: p.status, enabled: p.enabled })),
      videoPolicy: policy,
    });
  }),
);

ownerRouter.get(
  '/owner/users',
  handler(async (req, res) => {
    const { limit, offset } = parse(pagination, req.query, 'pagination');
    const { q } = parse(z.object({ q: z.string().trim().max(120).optional() }), req.query, 'search');
    const users = await withSystem(async (client) => {
      const params: unknown[] = [];
      let where = '';
      if (q) {
        params.push(`%${q}%`);
        where = `where u.email ilike $1`;
      }
      params.push(limit, offset);
      const result = await client.query(
        `select u.id, u.email, u.role, u.status, u.created_at, u.last_login_at,
                p.display_name, p.locale,
                credit_balance(u.id) as credit_balance,
                (select count(*)::int from projects pr where pr.user_id = u.id and pr.deleted_at is null) as project_count
           from users u
           left join profiles p on p.user_id = u.id
           ${where}
          order by u.created_at desc
          limit $${params.length - 1} offset $${params.length}`,
        params,
      );
      return result.rows;
    });
    res.json({ users });
  }),
);

ownerRouter.patch(
  '/owner/users/:id',
  handler(async (req, res) => {
    const id = parse(uuid, req.params.id, 'user id');
    const body = parse(
      z.object({
        role: z.enum(['user', 'owner']).optional(),
        status: z.enum(['active', 'suspended']).optional(),
      }),
      req.body,
      'user update',
    );
    if (body.role === undefined && body.status === undefined) {
      throw new AppError(400, 'NOTHING_TO_UPDATE', 'Provide a role or a status to change.');
    }
    const user = await withSystem(async (client) => {
      const result = await client.query(
        `update users set
           role = coalesce($2, role),
           status = coalesce($3, status),
           updated_at = now()
         where id = $1
         returning id, email, role, status`,
        [id, body.role ?? null, body.status ?? null],
      );
      return result.rows[0] ?? null;
    });
    if (!user) throw new AppError(404, 'USER_NOT_FOUND', 'That user does not exist.');
    await auditAction(req, 'owner.user.update', 'user', id, { role: body.role, status: body.status });
    res.json({ user });
  }),
);

ownerRouter.post(
  '/owner/users/:id/credits',
  handler(async (req, res) => {
    const id = parse(uuid, req.params.id, 'user id');
    const body = parse(
      z.object({
        amount: z.number().int().min(1).max(1_000_000),
        note: z.string().trim().max(300).optional(),
        idempotencyKey: z.string().trim().min(8).max(120).optional(),
      }),
      req.body,
      'credit grant',
    );
    const key = body.idempotencyKey ?? `owner-grant:${id}:${Date.now()}`;
    const result = await withSystem(async (client) => {
      const exists = await client.query('select 1 from users where id = $1', [id]);
      if (exists.rows.length === 0) throw new AppError(404, 'USER_NOT_FOUND', 'That user does not exist.');
      const granted = await client.query('select credit_grant($1, $2, $3, $4, $5, $6, $7::jsonb) as balance', [
        id,
        body.amount,
        'grant',
        key,
        body.note ?? 'Owner credit grant',
        req.auth!.userId,
        JSON.stringify({ source: 'owner_center' }),
      ]);
      return granted.rows[0]?.balance ?? 0;
    });
    await auditAction(req, 'owner.credits.grant', 'user', id, { amount: body.amount, key });
    res.status(201).json({ balance: Number(result) });
  }),
);

ownerRouter.get(
  '/owner/providers',
  handler(async (_req, res) => {
    const providers = await withSystem(async (client) => {
      const result = await client.query(
        `select provider_key, display_name, category, adapter, base_url, credential_env_var, is_enabled,
                config, notes, updated_at
           from provider_config order by category, provider_key`,
      );
      return result.rows;
    });
    const live = await listProviders();
    res.json({
      providers: providers.map((row) => ({
        ...row,
        capabilities: live.find((p) => p.key === row.provider_key)?.capabilities ?? [],
        status: live.find((p) => p.key === row.provider_key)?.status ?? 'not_configured',
        generationImplemented: live.find((p) => p.key === row.provider_key)?.generationImplemented ?? false,
      })),
    });
  }),
);

ownerRouter.patch(
  '/owner/providers/:key',
  handler(async (req, res) => {
    const key = String(req.params.key ?? '');
    const body = parse(
      z.object({
        isEnabled: z.boolean().optional(),
        credentialEnvVar: z.string().trim().max(100).nullish(),
        baseUrl: z.string().trim().url().max(300).nullish(),
        notes: z.string().trim().max(1000).nullish(),
        config: z.record(z.string(), z.unknown()).optional(),
      }),
      req.body,
      'provider update',
    );
    if (body.credentialEnvVar && !ENV_NAME.test(body.credentialEnvVar)) {
      throw new AppError(400, 'INVALID_ENV_VAR', 'The credential variable must look like GEMINI_API_KEY.');
    }
    const provider = await withSystem(async (client) => {
      const result = await client.query(
        `update provider_config set
           is_enabled = coalesce($2, is_enabled),
           credential_env_var = case when $3::boolean then $4 else credential_env_var end,
           base_url = case when $5::boolean then $6 else base_url end,
           notes = case when $7::boolean then $8 else notes end,
           config = case when $9::boolean then $10::jsonb else config end,
           updated_at = now()
         where provider_key = $1
         returning provider_key, display_name, is_enabled, credential_env_var, base_url, notes, updated_at`,
        [
          key,
          body.isEnabled ?? null,
          body.credentialEnvVar !== undefined,
          body.credentialEnvVar ?? null,
          body.baseUrl !== undefined,
          body.baseUrl ?? null,
          body.notes !== undefined,
          body.notes ?? null,
          body.config !== undefined,
          JSON.stringify(body.config ?? {}),
        ],
      );
      return result.rows[0] ?? null;
    });
    if (!provider) throw new AppError(404, 'PROVIDER_NOT_FOUND', 'That provider is not registered.');
    await auditAction(req, 'owner.provider.update', 'provider_config', key, {
      isEnabled: body.isEnabled,
      credentialEnvVar: body.credentialEnvVar,
    });
    res.json({ provider });
  }),
);

ownerRouter.get(
  '/owner/models',
  handler(async (_req, res) => {
    const models = await withSystem(async (client) => {
      const result = await client.query(
        `select id, provider_key, model_id, display_name, version, capability,
                description_ar, description_en, docs_url,
                min_duration_seconds, max_duration_seconds, supported_durations,
                supports_reference_images, supports_image_to_video,
                supports_first_last_frame, supports_reference_video, supports_reference_audio,
                supports_generate_audio, supports_edit_video, supports_extend_video, supports_draft_mode,
                credit_cost, is_enabled, integration_verified, verified_at, config
           from model_registry order by provider_key, capability, sort_order, model_id`,
      );
      return result.rows;
    });
    const live = await listModels();
    res.json({
      models: models.map((row) => {
        const view = live.find((m) => m.providerKey === row.provider_key && m.modelId === row.model_id);
        return {
          ...row,
          status: view?.status ?? 'not_configured',
          available: view?.available ?? false,
          resolutions: view?.resolutions ?? [],
          aspectRatios: view?.aspectRatios ?? [],
        };
      }),
    });
  }),
);

interface ModelVerifyRow {
  id: string;
  provider_key: string;
  model_id: string;
  min_duration_seconds: number | null;
  max_duration_seconds: number | null;
  supported_durations: number[] | null;
  supports_image_to_video: boolean;
  supports_reference_images: boolean;
  supports_first_last_frame: boolean;
  supports_reference_video: boolean;
  supports_reference_audio: boolean;
  supports_generate_audio: boolean;
  supports_edit_video: boolean;
  supports_extend_video: boolean;
  supports_draft_mode: boolean;
  config: Record<string, unknown> | null;
}

/**
 * Prove one model version against the live provider before it is offered for
 * generation. This performs a real (small) provider call, so it is owner-only
 * and only marks the model verified when the provider actually accepted it.
 */
ownerRouter.post(
  '/owner/models/:id/verify',
  handler(async (req, res) => {
    const id = parse(uuid, req.params.id, 'model id');
    const row = await withSystem(async (client) => {
      const result = await client.query<ModelVerifyRow>(
        `select id, provider_key, model_id, min_duration_seconds, max_duration_seconds, supported_durations,
                supports_image_to_video, supports_reference_images, supports_first_last_frame,
                supports_reference_video, supports_reference_audio, supports_generate_audio,
                supports_edit_video, supports_extend_video, supports_draft_mode, config
           from model_registry where id = $1`,
        [id],
      );
      return result.rows[0] ?? null;
    });
    if (!row) throw new AppError(404, 'MODEL_NOT_FOUND', 'That model is not registered.');
    const adapter = adapterFor(row.provider_key);
    if (!adapter) {
      throw new AppError(409, 'PROVIDER_NOT_REGISTERED', 'The provider for this model is not registered in this build.');
    }
    if (!(adapter instanceof SeedanceVideoAdapter)) {
      throw new AppError(409, 'VERIFICATION_UNSUPPORTED', 'This provider exposes no verification call in this build.');
    }
    const config = (row.config ?? {}) as Record<string, unknown>;
    const asStrings = (value: unknown): string[] =>
      Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string') : [];
    const capabilities: ModelCapabilities = {
      modelId: row.model_id,
      minDurationSeconds: row.min_duration_seconds,
      maxDurationSeconds: row.max_duration_seconds,
      supportedDurations: row.supported_durations ?? [],
      resolutions: asStrings(config.resolutions),
      aspectRatios: asStrings(config.aspect_ratios),
      supportsImageToVideo: row.supports_image_to_video,
      supportsReferenceImages: row.supports_reference_images,
      supportsFirstLastFrame: row.supports_first_last_frame,
      supportsReferenceVideo: row.supports_reference_video,
      supportsReferenceAudio: row.supports_reference_audio,
      supportsGenerateAudio: row.supports_generate_audio,
      supportsEditVideo: row.supports_edit_video,
      supportsExtendVideo: row.supports_extend_video,
      supportsDraftMode: row.supports_draft_mode,
    };
    const outcome = await adapter.verifyModel(capabilities);
    if (outcome.ok) {
      await withSystem((client) =>
        client.query(
          `update model_registry
              set integration_verified = true, verified_at = now(),
                  config = coalesce(config, '{}'::jsonb) || $2::jsonb, updated_at = now()
            where id = $1`,
          [
            id,
            JSON.stringify({
              verification: {
                taskId: outcome.taskId ?? null,
                at: new Date().toISOString(),
                detail: outcome.detail,
              },
            }),
          ],
        ),
      );
    }
    await auditAction(req, 'owner.model.verify', 'model_registry', id, {
      ok: outcome.ok,
      taskId: outcome.taskId ?? null,
    });
    res.status(outcome.ok ? 200 : 502).json({ ok: outcome.ok, detail: outcome.detail, taskId: outcome.taskId ?? null });
  }),
);

ownerRouter.patch(
  '/owner/models/:id',
  handler(async (req, res) => {
    const id = parse(uuid, req.params.id, 'model id');
    const body = parse(
      z.object({
        displayName: z.string().trim().max(160).optional(),
        creditCost: z.number().int().min(0).max(100000).optional(),
        isEnabled: z.boolean().optional(),
        supportedDurations: z.array(z.number().int().positive().max(36000)).max(30).optional(),
        minDurationSeconds: z.number().int().min(1).max(36000).nullish(),
        maxDurationSeconds: z.number().int().min(1).max(36000).nullish(),
        supportsReferenceImages: z.boolean().optional(),
        supportsImageToVideo: z.boolean().optional(),
      }),
      req.body,
      'model update',
    );
    const model = await withSystem(async (client) => {
      const result = await client.query(
        `update model_registry set
           display_name = coalesce($2, display_name),
           credit_cost = coalesce($3, credit_cost),
           is_enabled = coalesce($4, is_enabled),
           supported_durations = case when $5::boolean then $6::int[] else supported_durations end,
           min_duration_seconds = case when $7::boolean then $8 else min_duration_seconds end,
           max_duration_seconds = case when $9::boolean then $10 else max_duration_seconds end,
           supports_reference_images = coalesce($11, supports_reference_images),
           supports_image_to_video = coalesce($12, supports_image_to_video),
           updated_at = now()
         where id = $1
         returning id, provider_key, model_id, display_name, credit_cost, is_enabled, supported_durations`,
        [
          id,
          body.displayName ?? null,
          body.creditCost ?? null,
          body.isEnabled ?? null,
          body.supportedDurations !== undefined,
          body.supportedDurations ?? [],
          body.minDurationSeconds !== undefined,
          body.minDurationSeconds ?? null,
          body.maxDurationSeconds !== undefined,
          body.maxDurationSeconds ?? null,
          body.supportsReferenceImages ?? null,
          body.supportsImageToVideo ?? null,
        ],
      );
      return result.rows[0] ?? null;
    });
    if (!model) throw new AppError(404, 'MODEL_NOT_FOUND', 'That model is not registered.');
    await auditAction(req, 'owner.model.update', 'model_registry', id, {
      creditCost: body.creditCost,
      isEnabled: body.isEnabled,
    });
    res.json({ model });
  }),
);

ownerRouter.get(
  '/owner/settings',
  handler(async (_req, res) => {
    const settings = await listSettings();
    const policy = await videoPolicy();
    res.json({ settings, videoPolicy: policy, knownKeys: Object.values(SETTING_KEYS) });
  }),
);

ownerRouter.put(
  '/owner/settings',
  handler(async (req, res) => {
    const body = parse(
      z.object({ key: z.string().trim().min(1).max(80), value: z.unknown() }),
      req.body,
      'setting',
    );
    const known = Object.values(SETTING_KEYS) as string[];
    if (!known.includes(body.key)) {
      throw new AppError(400, 'UNKNOWN_SETTING', `"${body.key}" is not an editable platform setting.`);
    }
    await setSetting(body.key, body.value, req.auth!.userId);
    await auditAction(req, 'owner.setting.update', 'system_settings', body.key, { value: body.value });
    const settings = await listSettings();
    res.json({ settings, videoPolicy: await videoPolicy() });
  }),
);

ownerRouter.get(
  '/owner/jobs',
  handler(async (req, res) => {
    const { limit, offset } = parse(pagination, req.query, 'pagination');
    const { status } = parse(
      z.object({ status: z.enum(['queued', 'running', 'succeeded', 'failed', 'canceled']).optional() }),
      req.query,
      'filters',
    );
    const jobs = await withSystem(async (client) => {
      const params: unknown[] = [];
      let where = '';
      if (status) {
        params.push(status);
        where = `where j.status = $1`;
      }
      params.push(limit, offset);
      const result = await client.query(
        `select j.id, j.user_id, u.email, j.project_id, j.kind, j.provider_key, j.model_id, j.status,
                j.cost_credits, j.reserved_credits, j.settled_credits, j.error_code, j.error_message,
                j.attempts, j.created_at, j.started_at, j.finished_at
           from generation_jobs j
           left join users u on u.id = j.user_id
           ${where}
          order by j.created_at desc
          limit $${params.length - 1} offset $${params.length}`,
        params,
      );
      return result.rows;
    });
    res.json({ jobs });
  }),
);

ownerRouter.get(
  '/owner/audit',
  handler(async (req, res) => {
    const { limit, offset } = parse(pagination, req.query, 'pagination');
    const { action, outcome } = parse(
      z.object({
        action: z.string().trim().max(80).optional(),
        outcome: z.enum(['success', 'denied', 'failure']).optional(),
      }),
      req.query,
      'filters',
    );
    const logs = await withSystem(async (client) => {
      const params: unknown[] = [];
      const where: string[] = [];
      if (action) {
        params.push(`%${action}%`);
        where.push(`action ilike $${params.length}`);
      }
      if (outcome) {
        params.push(outcome);
        where.push(`outcome = $${params.length}`);
      }
      params.push(limit, offset);
      const result = await client.query(
        `select id, actor_user_id, actor_role, action, entity_type, entity_id, outcome, ip_address, request_id, metadata, created_at
           from audit_logs
           ${where.length ? `where ${where.join(' and ')}` : ''}
          order by created_at desc
          limit $${params.length - 1} offset $${params.length}`,
        params,
      );
      return result.rows;
    });
    res.json({ logs });
  }),
);

ownerRouter.get(
  '/owner/plans',
  handler(async (_req, res) => {
    const plans = await withSystem(async (client) => {
      const result = await client.query(
        `select id, code, name_ar, name_en, price_cents, currency, monthly_credits, max_projects,
                max_episodes_per_project, max_video_seconds, is_active, sort_order
           from plans order by sort_order asc`,
      );
      return result.rows;
    });
    res.json({ plans });
  }),
);

ownerRouter.patch(
  '/owner/plans/:id',
  handler(async (req, res) => {
    const id = parse(uuid, req.params.id, 'plan id');
    const body = parse(
      z.object({
        priceCents: z.number().int().min(0).max(10_000_000).optional(),
        monthlyCredits: z.number().int().min(0).max(10_000_000).optional(),
        maxProjects: z.number().int().min(1).max(10000).optional(),
        maxVideoSeconds: z.number().int().min(1).max(36000).optional(),
        isActive: z.boolean().optional(),
      }),
      req.body,
      'plan update',
    );
    const plan = await withSystem(async (client) => {
      const result = await client.query(
        `update plans set
           price_cents = coalesce($2, price_cents),
           monthly_credits = coalesce($3, monthly_credits),
           max_projects = coalesce($4, max_projects),
           max_video_seconds = coalesce($5, max_video_seconds),
           is_active = coalesce($6, is_active),
           updated_at = now()
         where id = $1
         returning id, code, price_cents, monthly_credits, max_projects, max_video_seconds, is_active`,
        [id, body.priceCents ?? null, body.monthlyCredits ?? null, body.maxProjects ?? null, body.maxVideoSeconds ?? null, body.isActive ?? null],
      );
      return result.rows[0] ?? null;
    });
    if (!plan) throw new AppError(404, 'PLAN_NOT_FOUND', 'That plan does not exist.');
    await auditAction(req, 'owner.plan.update', 'plans', id, { ...body });
    res.json({ plan });
  }),
);
