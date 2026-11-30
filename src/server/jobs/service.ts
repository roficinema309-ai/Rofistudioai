/**
 * Generation jobs: durable queue in PostgreSQL.
 *
 * Lifecycle: queued → running → succeeded | failed | canceled
 * Credits:   reserve on create → settle(actual) on success → refund on failure.
 *
 * No provider call is fabricated here. When a provider cannot actually generate
 * (not configured, or its adapter has no implemented call yet) the worker fails
 * the job with an explicit code and refunds the reservation.
 */
import { withSystem, withUser, type Queryable } from '../db/pool.js';
import { AppError } from '../http/errors.js';
import { logger } from '../lib/logger.js';
import { refundJob, reserveForJob, settleJob } from '../lib/credits.js';
import { resolveGenerationTarget, modelCapabilities, type GenerationTarget, type ModelView } from '../providers/registry.js';
import { SeedanceVideoAdapter, adapterFor } from '../providers/adapters.js';
import type { Capability, VideoGenerationRequest } from '../providers/types.js';

export type JobKind = 'text' | 'image' | 'video' | 'audio' | 'render';
export type JobStatus = 'queued' | 'running' | 'succeeded' | 'failed' | 'canceled';

export interface JobView {
  id: string;
  kind: JobKind;
  status: JobStatus;
  providerKey: string | null;
  modelId: string | null;
  projectId: string | null;
  shotId: string | null;
  costCredits: number;
  reservedCredits: number;
  settledCredits: number | null;
  attempts: number;
  maxAttempts: number;
  errorCode: string | null;
  errorMessage: string | null;
  input: Record<string, unknown>;
  output: Record<string, unknown> | null;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
}

interface JobRow {
  id: string;
  kind: JobKind;
  status: JobStatus;
  provider_key: string | null;
  model_id: string | null;
  project_id: string | null;
  shot_id: string | null;
  cost_credits: number;
  reserved_credits: number;
  settled_credits: number | null;
  attempts: number;
  max_attempts: number;
  error_code: string | null;
  error_message: string | null;
  input: Record<string, unknown>;
  output: Record<string, unknown> | null;
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
}

function toJobView(row: JobRow): JobView {
  return {
    id: row.id,
    kind: row.kind,
    status: row.status,
    providerKey: row.provider_key,
    modelId: row.model_id,
    projectId: row.project_id,
    shotId: row.shot_id,
    costCredits: Number(row.cost_credits ?? 0),
    reservedCredits: Number(row.reserved_credits ?? 0),
    settledCredits: row.settled_credits === null ? null : Number(row.settled_credits),
    attempts: Number(row.attempts ?? 0),
    maxAttempts: Number(row.max_attempts ?? 3),
    errorCode: row.error_code,
    errorMessage: row.error_message,
    input: row.input ?? {},
    output: row.output,
    createdAt: new Date(row.created_at).toISOString(),
    startedAt: row.started_at ? new Date(row.started_at).toISOString() : null,
    finishedAt: row.finished_at ? new Date(row.finished_at).toISOString() : null,
  };
}

const JOB_COLUMNS = `id, kind, status, provider_key, model_id, project_id, shot_id, cost_credits, reserved_credits,
  settled_credits, attempts, max_attempts, error_code, error_message, input, output, created_at, started_at, finished_at`;

export interface CreateJobInput {
  userId: string;
  isOwner: boolean;
  kind: JobKind;
  providerKey: string;
  modelId: string;
  projectId?: string | null;
  shotId?: string | null;
  input: Record<string, unknown>;
  idempotencyKey?: string | null;
}

/**
 * Create a job and reserve its credits atomically.
 * The provider must be genuinely usable, otherwise nothing is queued and no
 * credits are held.
 */
export async function createJob(input: CreateJobInput): Promise<JobView> {
  const target = await resolveGenerationTarget({
    providerKey: input.providerKey,
    modelId: input.modelId,
    capability: input.kind as Capability,
  });

  return withUser(input.userId, input.isOwner, async (client) => {
    if (input.idempotencyKey) {
      const existing = await client.query<JobRow>(
        `select ${JOB_COLUMNS} from generation_jobs where user_id = $1 and idempotency_key = $2 limit 1`,
        [input.userId, input.idempotencyKey],
      );
      if (existing.rows[0]) return toJobView(existing.rows[0]);
    }

    const inserted = await client.query<JobRow>(
      `insert into generation_jobs
         (user_id, project_id, shot_id, kind, provider_key, model_id, status, input,
          cost_credits, reserved_credits, idempotency_key)
       values ($1, $2, $3, $4, $5, $6, 'queued', $7, $8, $8, $9)
       returning ${JOB_COLUMNS}`,
      [
        input.userId,
        input.projectId ?? null,
        input.shotId ?? null,
        input.kind,
        input.providerKey,
        input.modelId,
        JSON.stringify(input.input),
        target.model.creditCost,
        input.idempotencyKey ?? null,
      ],
    );
    const job = inserted.rows[0];
    if (!job) throw new AppError(500, 'JOB_CREATE_FAILED', 'The generation job could not be created.');

    // Reserve inside the same transaction: a failure rolls the job row back.
    await reserveForJob(client, {
      userId: input.userId,
      jobId: job.id,
      amount: target.model.creditCost,
      key: `job:${job.id}:reserve`,
    });
    return toJobView(job);
  });
}

export async function listJobs(
  userId: string,
  isOwner: boolean,
  options: { limit: number; offset: number; status?: JobStatus | undefined },
): Promise<JobView[]> {
  return withUser(userId, isOwner, async (client) => {
    const params: unknown[] = [options.limit, options.offset];
    let filter = '';
    if (options.status) {
      params.push(options.status);
      filter = `and status = $3`;
    }
    const result = await client.query<JobRow>(
      `select ${JOB_COLUMNS} from generation_jobs ${filter ? `where true ${filter}` : ''}
        order by created_at desc limit $1 offset $2`,
      params,
    );
    return result.rows.map(toJobView);
  });
}

export async function getJob(userId: string, isOwner: boolean, jobId: string): Promise<JobView> {
  return withUser(userId, isOwner, async (client) => {
    const result = await client.query<JobRow>(`select ${JOB_COLUMNS} from generation_jobs where id = $1`, [jobId]);
    const row = result.rows[0];
    if (!row) throw new AppError(404, 'JOB_NOT_FOUND', 'That generation job does not exist.');
    return toJobView(row);
  });
}

export async function cancelJob(userId: string, isOwner: boolean, jobId: string): Promise<JobView> {
  return withUser(userId, isOwner, async (client) => {
    const result = await client.query<JobRow>(
      `update generation_jobs
          set status = 'canceled', finished_at = now(), error_code = 'CANCELED', error_message = 'Canceled by user.'
        where id = $1 and status in ('queued', 'running')
        returning ${JOB_COLUMNS}`,
      [jobId],
    );
    const row = result.rows[0];
    if (!row) throw new AppError(409, 'JOB_NOT_CANCELABLE', 'That job is no longer queued.');
    await refundJob(client, { jobId, key: `job:${jobId}:refund`, reason: 'canceled' });
    return toJobView(row);
  });
}

async function failJob(
  db: Queryable,
  job: JobRow,
  code: string,
  message: string,
): Promise<void> {
  await db.query(
    `update generation_jobs
        set status = 'failed', error_code = $2, error_message = $3, finished_at = now()
      where id = $1 and status = 'running'`,
    [job.id, code, message.slice(0, 500)],
  );
  await refundJob(db, { jobId: job.id, key: `job:${job.id}:refund`, reason: code });
}

/**
 * Claim and process queued jobs. Safe to call from multiple workers: claiming is
 * a single atomic SQL statement (job_claim) with SKIP LOCKED semantics.
 */
export async function processQueuedJobs(limit = 2): Promise<{ claimed: number; failed: number }> {
  const claimed = await withSystem(async (client) => {
    const result = await client.query<JobRow>(`select ${JOB_COLUMNS} from job_claim() limit $1`, [limit]);
    return result.rows;
  });
  if (claimed.length === 0) return { claimed: 0, failed: 0 };

  let failed = 0;
  for (const job of claimed) {
    try {
      if (!job.provider_key || !job.model_id) {
        await withSystem((client) => failJob(client, job, 'PROVIDER_MISSING', 'The job has no provider or model.'));
        failed += 1;
        continue;
      }
      // Resolving the target is the honest gate: it throws when the provider is
      // disabled, unconfigured, or its generation call is not implemented.
      const target = await resolveGenerationTarget({
        providerKey: job.provider_key,
        modelId: job.model_id,
        capability: job.kind as Capability,
      });
      logger.info('job.ready_for_adapter', {
        jobId: job.id,
        provider: target.provider.key,
        model: target.model.modelId,
      });
      const dispatched = await dispatchJob(job, target);
      if (dispatched === 'failed') failed += 1;
    } catch (error) {
      const providerError = error as { validation?: boolean; providerFailure?: boolean };
      const code =
        error instanceof AppError
          ? error.code
          : providerError.validation
            ? 'REQUEST_INVALID'
            : providerError.providerFailure
              ? 'PROVIDER_GENERATION_FAILED'
              : 'PROVIDER_ERROR';
      const message = error instanceof Error ? error.message : 'Generation failed.';
      logger.warn('job.failed', { jobId: job.id, code, message });
      await withSystem((client) => failJob(client, job, code, message));
      failed += 1;
    }
  }
  return { claimed: claimed.length, failed };
}

/** Settle a job that an adapter completed successfully. */
export async function completeJob(
  db: Queryable,
  jobId: string,
  actualCredits: number,
  output: Record<string, unknown>,
): Promise<void> {
  await db.query(
    `update generation_jobs set status = 'succeeded', output = $2, settled_credits = $3, finished_at = now()
      where id = $1 and status = 'running'`,
    [jobId, JSON.stringify(output), actualCredits],
  );
  await settleJob(db, { jobId, actual: actualCredits, key: `job:${jobId}:settle` });
}

type DispatchOutcome = 'pending' | 'failed';

/** Read the adapter request from the stored job input without inventing values. */
function videoRequestFromJob(job: JobRow, model: ModelView): VideoGenerationRequest {
  const input = (job.input ?? {}) as Record<string, unknown>;
  const str = (key: string): string | undefined => {
    const value = input[key];
    return typeof value === 'string' && value.trim() ? value.trim() : undefined;
  };
  const urls = (key: string): string[] | undefined => {
    const value = input[key];
    return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string') : undefined;
  };
  const duration = Number(input.durationSeconds ?? model.minDurationSeconds ?? 5);
  return {
    modelId: model.modelId,
    prompt: String(input.prompt ?? ''),
    durationSeconds: Number.isFinite(duration) && duration > 0 ? duration : 5,
    aspectRatio: str('aspectRatio') ?? model.aspectRatios[0] ?? '16:9',
    resolution: str('resolution'),
    firstFrameUrl: str('firstFrameUrl'),
    lastFrameUrl: str('lastFrameUrl'),
    referenceImageUrls: urls('referenceImageUrls'),
    referenceVideoUrls: urls('referenceVideoUrls'),
    referenceAudioUrls: urls('referenceAudioUrls'),
    generateAudio: input.generateAudio === true,
    draft: input.draft === true,
    seed: str('seed'),
  };
}

/**
 * Hand one claimed job to a real provider call. Returns 'pending' when the
 * provider accepted an asynchronous task that pollProviderJobs() will finish,
 * or 'failed' when the job was already failed and refunded.
 */
async function dispatchJob(job: JobRow, target: GenerationTarget): Promise<DispatchOutcome> {
  const adapter = adapterFor(target.provider.key);
  if (job.kind === 'video' && adapter instanceof SeedanceVideoAdapter) {
    const task = await adapter.createTask(modelCapabilities(target.model), videoRequestFromJob(job, target.model));
    if (!task.taskId) {
      await withSystem((client) =>
        failJob(client, job, 'PROVIDER_NO_TASK_ID', 'The provider accepted the request but returned no task id.'),
      );
      return 'failed';
    }
    const output = {
      provider: 'seedance',
      providerTaskId: task.taskId,
      phase: 'submitted',
      submittedAt: new Date().toISOString(),
      model: target.model.modelId,
    };
    await withSystem((client) =>
      client.query(`update generation_jobs set output = $2 where id = $1 and status = 'running'`, [
        job.id,
        JSON.stringify(output),
      ]),
    );
    logger.info('job.submitted', { jobId: job.id, providerTaskId: task.taskId });
    return 'pending';
  }
  await withSystem((client) =>
    failJob(
      client,
      job,
      'PROVIDER_CALL_NOT_IMPLEMENTED',
      'The provider adapter for this capability does not implement a generation call in this build.',
    ),
  );
  return 'failed';
}

const PROVIDER_TIMEOUT_MINUTES = 45;

/**
 * Poll jobs already submitted to an asynchronous provider. Success settles the
 * reservation, failure refunds it, and a stuck task is failed with an explicit
 * timeout instead of holding credits forever.
 */
export async function pollProviderJobs(
  limit = 10,
): Promise<{ polled: number; completed: number; failed: number }> {
  const running = await withSystem(async (client) => {
    const result = await client.query<JobRow>(
      `select ${JOB_COLUMNS} from generation_jobs
        where status = 'running' and provider_key = 'seedance' and output ? 'providerTaskId'
        order by started_at asc nulls last
        limit $1`,
      [limit],
    );
    return result.rows;
  });

  let completed = 0;
  let failed = 0;
  const adapter = adapterFor('seedance');

  for (const job of running) {
    const taskId = String((job.output as Record<string, unknown> | null)?.providerTaskId ?? '');
    if (!taskId) continue;
    const ageMinutes = job.started_at ? (Date.now() - new Date(job.started_at).getTime()) / 60000 : 0;
    if (ageMinutes > PROVIDER_TIMEOUT_MINUTES) {
      await withSystem((client) =>
        failJob(
          client,
          job,
          'PROVIDER_TIMEOUT',
          `The provider did not finish within ${PROVIDER_TIMEOUT_MINUTES} minutes.`,
        ),
      );
      failed += 1;
      continue;
    }
    if (!(adapter instanceof SeedanceVideoAdapter)) continue;
    try {
      const state = await adapter.getTask(taskId);
      if (state.status === 'succeeded') {
        if (!state.videoUrl) {
          await withSystem((client) =>
            failJob(client, job, 'PROVIDER_EMPTY_OUTPUT', 'The provider reported success without a video URL.'),
          );
          failed += 1;
          continue;
        }
        await withSystem((client) =>
          completeJob(client, job.id, job.reserved_credits, {
            ...(job.output ?? {}),
            phase: 'completed',
            videoUrl: state.videoUrl,
            completedAt: new Date().toISOString(),
          }),
        );
        completed += 1;
      } else if (state.status === 'failed') {
        await withSystem((client) =>
          failJob(
            client,
            job,
            state.errorCode ?? 'PROVIDER_GENERATION_FAILED',
            state.errorMessage ?? 'The provider failed this task.',
          ),
        );
        failed += 1;
      }
    } catch (error) {
      logger.warn('job.poll_failed', {
        jobId: job.id,
        message: error instanceof Error ? error.message : 'unknown',
      });
    }
  }
  return { polled: running.length, completed, failed };
}
