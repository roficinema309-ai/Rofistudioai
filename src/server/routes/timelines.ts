/**
 * Editing / assembly layer: project -> timeline -> clips.
 *
 * A long ROFI production is never one giant generation request: it is a set of
 * short shots that get assembled. The timeline is the single source of truth
 * for what a render will contain, so duration is always recomputed from the
 * clips instead of being typed in by hand.
 *
 * Every query runs under the caller's RLS context, so a timeline or clip can
 * only ever be read or written by the account that owns it.
 */
import { Router } from 'express';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import { withUser } from '../db/pool.js';
import { authenticate, handler, rateLimit } from '../http/middleware.js';
import { parse, uuid } from '../http/validation.js';
import { AppError } from '../http/errors.js';
import { recordAudit } from '../lib/audit.js';

export const timelinesRouter = Router();
timelinesRouter.use(authenticate(true));

const track = z.enum(['video', 'audio', 'voice', 'overlay']);
const timelineStatus = z.enum(['draft', 'in_progress', 'rendered', 'archived']);
const seconds = z.number().min(0).max(36000);

async function recomputeDuration(client: PoolClient, timelineId: string): Promise<void> {
  await client.query(
    `update timelines t
        set duration_seconds = coalesce((
              select max(c.position_seconds + c.duration_seconds)
                from timeline_clips c
               where c.timeline_id = t.id), 0),
            updated_at = now()
      where t.id = $1`,
    [timelineId],
  );
}

async function requireProject(client: PoolClient, projectId: string): Promise<void> {
  const project = await client.query('select id from projects where id = $1 and deleted_at is null', [
    projectId,
  ]);
  if (project.rows.length === 0) {
    throw new AppError(404, 'PROJECT_NOT_FOUND', 'That project does not exist.');
  }
}

async function loadTimeline(client: PoolClient, timelineId: string) {
  const result = await client.query('select * from timelines where id = $1', [timelineId]);
  return result.rows[0] ?? null;
}

async function loadClips(client: PoolClient, timelineId: string) {
  const result = await client.query(
    `select * from timeline_clips
      where timeline_id = $1
      order by track asc, order_index asc, position_seconds asc`,
    [timelineId],
  );
  return result.rows;
}

timelinesRouter.get(
  '/projects/:projectId/timelines',
  handler(async (req, res) => {
    const auth = req.auth!;
    const projectId = parse(uuid, req.params.projectId, 'project id');
    const timelines = await withUser(auth.userId, auth.isOwner, async (client) => {
      await requireProject(client, projectId);
      const result = await client.query(
        `select t.*,
                (select count(*)::int from timeline_clips c where c.timeline_id = t.id) as clip_count
           from timelines t
          where t.project_id = $1
          order by t.created_at desc`,
        [projectId],
      );
      return result.rows;
    });
    res.json({ timelines });
  }),
);

const createTimelineSchema = z.object({
  title: z.string().trim().min(1).max(160).nullish(),
  episodeId: uuid.nullish(),
  fps: z.number().int().min(1).max(120).optional(),
  aspectRatio: z.string().trim().min(3).max(16).optional(),
  settings: z.record(z.string(), z.unknown()).optional(),
});

timelinesRouter.post(
  '/projects/:projectId/timelines',
  rateLimit({ bucket: 'timelines:create', limit: 60, windowSeconds: 3600 }),
  handler(async (req, res) => {
    const auth = req.auth!;
    const projectId = parse(uuid, req.params.projectId, 'project id');
    const body = parse(createTimelineSchema, req.body, 'timeline');
    const timeline = await withUser(auth.userId, auth.isOwner, async (client) => {
      await requireProject(client, projectId);
      const result = await client.query(
        `insert into timelines (project_id, episode_id, user_id, title, fps, aspect_ratio, settings)
         values ($1, $2, $3, $4, coalesce($5, 24), coalesce($6, '16:9'), $7::jsonb)
         returning *`,
        [
          projectId,
          body.episodeId ?? null,
          auth.userId,
          body.title ?? null,
          body.fps ?? null,
          body.aspectRatio ?? null,
          JSON.stringify(body.settings ?? {}),
        ],
      );
      return result.rows[0];
    });
    await recordAudit({
      action: 'timeline.create',
      actorUserId: auth.userId,
      actorRole: auth.role,
      entityType: 'timeline',
      entityId: timeline.id,
      metadata: { projectId },
    });
    res.status(201).json({ timeline });
  }),
);

timelinesRouter.get(
  '/timelines/:id',
  handler(async (req, res) => {
    const auth = req.auth!;
    const id = parse(uuid, req.params.id, 'timeline id');
    const payload = await withUser(auth.userId, auth.isOwner, async (client) => {
      const timeline = await loadTimeline(client, id);
      if (!timeline) return null;
      const clips = await loadClips(client, id);
      return { timeline, clips };
    });
    if (!payload) throw new AppError(404, 'TIMELINE_NOT_FOUND', 'That timeline does not exist.');
    res.json(payload);
  }),
);

const updateTimelineSchema = z.object({
  title: z.string().trim().min(1).max(160).nullish(),
  status: timelineStatus.optional(),
  fps: z.number().int().min(1).max(120).optional(),
  aspectRatio: z.string().trim().min(3).max(16).optional(),
  settings: z.record(z.string(), z.unknown()).optional(),
});

timelinesRouter.patch(
  '/timelines/:id',
  handler(async (req, res) => {
    const auth = req.auth!;
    const id = parse(uuid, req.params.id, 'timeline id');
    const body = parse(updateTimelineSchema, req.body, 'timeline update');
    const timeline = await withUser(auth.userId, auth.isOwner, async (client) => {
      const result = await client.query(
        `update timelines set
           title = case when $2::boolean then $3 else title end,
           status = coalesce($4, status),
           fps = coalesce($5, fps),
           aspect_ratio = coalesce($6, aspect_ratio),
           settings = case when $7::boolean then $8::jsonb else settings end,
           updated_at = now()
         where id = $1
         returning *`,
        [
          id,
          body.title !== undefined,
          body.title ?? null,
          body.status ?? null,
          body.fps ?? null,
          body.aspectRatio ?? null,
          body.settings !== undefined,
          JSON.stringify(body.settings ?? {}),
        ],
      );
      return result.rows[0] ?? null;
    });
    if (!timeline) throw new AppError(404, 'TIMELINE_NOT_FOUND', 'That timeline does not exist.');
    res.json({ timeline });
  }),
);

timelinesRouter.delete(
  '/timelines/:id',
  handler(async (req, res) => {
    const auth = req.auth!;
    const id = parse(uuid, req.params.id, 'timeline id');
    const deleted = await withUser(auth.userId, auth.isOwner, async (client) => {
      const result = await client.query('delete from timelines where id = $1 returning id', [id]);
      return result.rows[0] ?? null;
    });
    if (!deleted) throw new AppError(404, 'TIMELINE_NOT_FOUND', 'That timeline does not exist.');
    await recordAudit({
      action: 'timeline.delete',
      actorUserId: auth.userId,
      actorRole: auth.role,
      entityType: 'timeline',
      entityId: id,
    });
    res.json({ deleted: true });
  }),
);

const createClipSchema = z.object({
  track: track.optional(),
  assetId: uuid.nullish(),
  shotId: uuid.nullish(),
  positionSeconds: seconds.optional(),
  durationSeconds: seconds.optional(),
  inPointSeconds: seconds.optional(),
  outPointSeconds: seconds.nullish(),
  orderIndex: z.number().int().min(0).max(100000).optional(),
  transitions: z.record(z.string(), z.unknown()).optional(),
  effects: z.record(z.string(), z.unknown()).optional(),
});

timelinesRouter.post(
  '/timelines/:id/clips',
  rateLimit({ bucket: 'timelines:clips', limit: 600, windowSeconds: 3600 }),
  handler(async (req, res) => {
    const auth = req.auth!;
    const timelineId = parse(uuid, req.params.id, 'timeline id');
    const body = parse(createClipSchema, req.body, 'clip');
    const payload = await withUser(auth.userId, auth.isOwner, async (client) => {
      const timeline = await loadTimeline(client, timelineId);
      if (!timeline) return null;
      const result = await client.query(
        `insert into timeline_clips (
           timeline_id, user_id, track, asset_id, shot_id,
           position_seconds, duration_seconds, in_point_seconds, out_point_seconds,
           order_index, transitions, effects
         ) values ($1, $2, coalesce($3, 'video'), $4, $5,
                   coalesce($6, 0), coalesce($7, 0), coalesce($8, 0), $9,
                   coalesce($10, 0), $11::jsonb, $12::jsonb)
         returning *`,
        [
          timelineId,
          auth.userId,
          body.track ?? null,
          body.assetId ?? null,
          body.shotId ?? null,
          body.positionSeconds ?? null,
          body.durationSeconds ?? null,
          body.inPointSeconds ?? null,
          body.outPointSeconds ?? null,
          body.orderIndex ?? null,
          JSON.stringify(body.transitions ?? {}),
          JSON.stringify(body.effects ?? {}),
        ],
      );
      await recomputeDuration(client, timelineId);
      const updated = await loadTimeline(client, timelineId);
      return { clip: result.rows[0], timeline: updated };
    });
    if (!payload) throw new AppError(404, 'TIMELINE_NOT_FOUND', 'That timeline does not exist.');
    res.status(201).json(payload);
  }),
);

const updateClipSchema = z.object({
  track: track.optional(),
  positionSeconds: seconds.optional(),
  durationSeconds: seconds.optional(),
  inPointSeconds: seconds.optional(),
  outPointSeconds: seconds.nullish(),
  orderIndex: z.number().int().min(0).max(100000).optional(),
  transitions: z.record(z.string(), z.unknown()).optional(),
  effects: z.record(z.string(), z.unknown()).optional(),
});

timelinesRouter.patch(
  '/timelines/:id/clips/:clipId',
  handler(async (req, res) => {
    const auth = req.auth!;
    const timelineId = parse(uuid, req.params.id, 'timeline id');
    const clipId = parse(uuid, req.params.clipId, 'clip id');
    const body = parse(updateClipSchema, req.body, 'clip update');
    const payload = await withUser(auth.userId, auth.isOwner, async (client) => {
      const result = await client.query(
        `update timeline_clips set
           track = coalesce($3, track),
           position_seconds = coalesce($4, position_seconds),
           duration_seconds = coalesce($5, duration_seconds),
           in_point_seconds = coalesce($6, in_point_seconds),
           out_point_seconds = case when $7::boolean then $8 else out_point_seconds end,
           order_index = coalesce($9, order_index),
           transitions = case when $10::boolean then $11::jsonb else transitions end,
           effects = case when $12::boolean then $13::jsonb else effects end,
           updated_at = now()
         where id = $2 and timeline_id = $1
         returning *`,
        [
          timelineId,
          clipId,
          body.track ?? null,
          body.positionSeconds ?? null,
          body.durationSeconds ?? null,
          body.inPointSeconds ?? null,
          body.outPointSeconds !== undefined,
          body.outPointSeconds ?? null,
          body.orderIndex ?? null,
          body.transitions !== undefined,
          JSON.stringify(body.transitions ?? {}),
          body.effects !== undefined,
          JSON.stringify(body.effects ?? {}),
        ],
      );
      if (result.rows.length === 0) return null;
      await recomputeDuration(client, timelineId);
      const updated = await loadTimeline(client, timelineId);
      return { clip: result.rows[0], timeline: updated };
    });
    if (!payload) throw new AppError(404, 'CLIP_NOT_FOUND', 'That clip does not exist.');
    res.json(payload);
  }),
);

timelinesRouter.delete(
  '/timelines/:id/clips/:clipId',
  handler(async (req, res) => {
    const auth = req.auth!;
    const timelineId = parse(uuid, req.params.id, 'timeline id');
    const clipId = parse(uuid, req.params.clipId, 'clip id');
    const payload = await withUser(auth.userId, auth.isOwner, async (client) => {
      const result = await client.query(
        'delete from timeline_clips where id = $1 and timeline_id = $2 returning id',
        [clipId, timelineId],
      );
      if (result.rows.length === 0) return null;
      await recomputeDuration(client, timelineId);
      const updated = await loadTimeline(client, timelineId);
      return { deleted: true, timeline: updated };
    });
    if (!payload) throw new AppError(404, 'CLIP_NOT_FOUND', 'That clip does not exist.');
    res.json(payload);
  }),
);
