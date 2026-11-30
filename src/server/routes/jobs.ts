/** Generation jobs API: submit, inspect and cancel. Credits are reserved on submit. */
import { Router } from 'express';
import { z } from 'zod';
import { authenticate, handler, rateLimit } from '../http/middleware.js';
import { parse, pagination, uuid } from '../http/validation.js';
import { cancelJob, createJob, getJob, listJobs } from '../jobs/service.js';
import { recordAudit } from '../lib/audit.js';

export const jobsRouter = Router();
jobsRouter.use(authenticate(true));

const createJobSchema = z.object({
  kind: z.enum(['text', 'image', 'video', 'audio', 'render']),
  providerKey: z.string().trim().min(1).max(60),
  modelId: z.string().trim().min(1).max(120),
  projectId: uuid.nullish(),
  shotId: uuid.nullish(),
  input: z.record(z.string(), z.unknown()).default({}),
  idempotencyKey: z.string().trim().min(8).max(120).optional(),
});

jobsRouter.post(
  '/jobs',
  rateLimit({ bucket: 'jobs:create', limit: 40, windowSeconds: 600 }),
  handler(async (req, res) => {
    const auth = req.auth!;
    const body = parse(createJobSchema, req.body, 'generation request');
    const job = await createJob({
      userId: auth.userId,
      isOwner: auth.isOwner,
      kind: body.kind,
      providerKey: body.providerKey,
      modelId: body.modelId,
      projectId: body.projectId ?? null,
      shotId: body.shotId ?? null,
      input: body.input,
      idempotencyKey: body.idempotencyKey ?? null,
    });
    await recordAudit({
      action: 'job.create',
      actorUserId: auth.userId,
      actorRole: auth.role,
      entityType: 'generation_job',
      entityId: job.id,
      requestId: req.requestId,
      metadata: { kind: job.kind, provider: job.providerKey, model: job.modelId, cost: job.costCredits },
    });
    res.status(201).json({ job });
  }),
);

jobsRouter.get(
  '/jobs',
  handler(async (req, res) => {
    const auth = req.auth!;
    const { limit, offset } = parse(pagination, req.query, 'pagination');
    const { status } = parse(
      z.object({ status: z.enum(['queued', 'running', 'succeeded', 'failed', 'canceled']).optional() }),
      req.query,
      'filters',
    );
    const jobs = await listJobs(auth.userId, auth.isOwner, { limit, offset, status });
    res.json({ jobs });
  }),
);

jobsRouter.get(
  '/jobs/:id',
  handler(async (req, res) => {
    const auth = req.auth!;
    const id = parse(uuid, req.params.id, 'job id');
    const job = await getJob(auth.userId, auth.isOwner, id);
    res.json({ job });
  }),
);

jobsRouter.post(
  '/jobs/:id/cancel',
  handler(async (req, res) => {
    const auth = req.auth!;
    const id = parse(uuid, req.params.id, 'job id');
    const job = await cancelJob(auth.userId, auth.isOwner, id);
    await recordAudit({
      action: 'job.cancel',
      actorUserId: auth.userId,
      actorRole: auth.role,
      entityType: 'generation_job',
      entityId: id,
      requestId: req.requestId,
    });
    res.json({ job });
  }),
);
