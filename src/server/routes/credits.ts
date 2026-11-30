/** Credits, ledger history, plans and the video duration policy. */
import { Router } from 'express';
import { z } from 'zod';
import { withUser, withSystem } from '../db/pool.js';
import { authenticate, handler } from '../http/middleware.js';
import { parse, pagination } from '../http/validation.js';
import { creditSummary, listLedger } from '../lib/credits.js';
import { videoPolicy } from '../lib/settings.js';
import { listModels } from '../providers/registry.js';

export const creditsRouter = Router();
creditsRouter.use(authenticate(true));

creditsRouter.get(
  '/credits',
  handler(async (req, res) => {
    const auth = req.auth!;
    const summary = await creditSummary(auth.userId, auth.isOwner);
    res.json({ credits: summary });
  }),
);

creditsRouter.get(
  '/credits/ledger',
  handler(async (req, res) => {
    const auth = req.auth!;
    const { limit, offset } = parse(pagination, req.query, 'pagination');
    const entries = await listLedger(auth.userId, auth.isOwner, { limit, offset });
    res.json({ entries });
  }),
);

creditsRouter.get(
  '/plans',
  handler(async (_req, res) => {
    const plans = await withSystem(async (client) => {
      const result = await client.query(
        `select code, name_ar, name_en, description_ar, description_en, price_cents, currency, monthly_credits,
                max_projects, max_episodes_per_project, max_video_seconds, features, sort_order
           from plans where is_active = true order by sort_order asc`,
      );
      return result.rows;
    });
    res.json({ plans });
  }),
);

/**
 * Video duration options. Long durations are decomposed into per-shot
 * generations - selecting 60s never means one giant provider request.
 */
creditsRouter.get(
  '/video/options',
  handler(async (_req, res) => {
    const [policy, videoModels] = await Promise.all([videoPolicy(), listModels({ capability: 'video' })]);
    res.json({
      policy,
      models: videoModels,
      plans: policy.supportedDurations.map((seconds) => ({
        durationSeconds: seconds,
        shotCount: Math.max(1, Math.ceil(seconds / policy.maxShotSeconds)),
        shotDurations: (() => {
          const shots: number[] = [];
          let remaining = seconds;
          while (remaining > 0) {
            const next = Math.min(policy.maxShotSeconds, remaining);
            shots.push(next);
            remaining -= next;
          }
          return shots;
        })(),
      })),
    });
  }),
);

creditsRouter.get(
  '/usage',
  handler(async (req, res) => {
    const auth = req.auth!;
    const usage = await withUser(auth.userId, auth.isOwner, async (client) => {
      const result = await client.query(
        `select kind, status, count(*)::int as jobs, coalesce(sum(cost_credits), 0)::int as credits
           from generation_jobs
          where created_at > now() - interval '30 days'
          group by kind, status
          order by kind, status`,
      );
      return result.rows;
    });
    res.json({ usage });
  }),
);

creditsRouter.get(
  '/media/summary',
  handler(async (req, res) => {
    const auth = req.auth!;
    const summary = await withUser(auth.userId, auth.isOwner, async (client) => {
      const result = await client.query(
        `select kind, count(*)::int as count, coalesce(sum(byte_size), 0)::bigint as bytes
           from assets where status <> 'deleted' group by kind`,
      );
      return result.rows.map((row) => ({
        kind: row.kind,
        count: Number(row.count),
        bytes: Number(row.bytes),
      }));
    });
    res.json({ summary });
  }),
);

creditsRouter.get(
  '/durations',
  handler(async (req, res) => {
    const policy = await videoPolicy();
    const requested = parse(z.object({ seconds: z.coerce.number().int().positive().max(36000) }), req.query, 'duration');
    res.json({
      requested: requested.seconds,
      maxShotSeconds: policy.maxShotSeconds,
      shotCount: Math.max(1, Math.ceil(requested.seconds / policy.maxShotSeconds)),
      supported: policy.supportedDurations.includes(requested.seconds),
    });
  }),
);
