/**
 * Projects and the production hierarchy: project → episode → scene → shot,
 * plus storyboard snapshots. Every query runs under the caller's RLS context,
 * so one user can never read or write another user's records.
 */
import { Router } from 'express';
import { z } from 'zod';
import { withUser } from '../db/pool.js';
import { authenticate, handler, rateLimit } from '../http/middleware.js';
import { parse, pagination, uuid } from '../http/validation.js';
import { AppError } from '../http/errors.js';
import { recordAudit } from '../lib/audit.js';

export const projectsRouter = Router();
projectsRouter.use(authenticate(true));

const projectKind = z.enum(['film', 'series', 'ad', 'image', 'video', 'audio', 'custom']);
const projectStatus = z.enum(['draft', 'in_progress', 'review', 'completed', 'archived']);
const sceneStatus = z.enum(['draft', 'in_progress', 'ready', 'archived']);
const shotStatus = z.enum(['draft', 'storyboarded', 'queued', 'generating', 'ready', 'failed', 'approved']);

const adCategories = [
  'product',
  'luxury',
  'cinematic',
  'fashion',
  'food',
  'automotive',
  'real_estate',
  'technology',
  'corporate',
  'social_media',
  'storytelling',
  'promotional',
  'custom',
] as const;

projectsRouter.get(
  '/projects',
  handler(async (req, res) => {
    const auth = req.auth!;
    const { limit, offset } = parse(pagination, req.query, 'pagination');
    const filters = parse(
      z.object({ kind: projectKind.optional(), status: projectStatus.optional(), q: z.string().trim().max(120).optional() }),
      req.query,
      'filters',
    );
    const rows = await withUser(auth.userId, auth.isOwner, async (client) => {
      const params: unknown[] = [];
      const where: string[] = ['p.deleted_at is null'];
      if (filters.kind) {
        params.push(filters.kind);
        where.push(`p.kind = $${params.length}`);
      }
      if (filters.status) {
        params.push(filters.status);
        where.push(`p.status = $${params.length}`);
      }
      if (filters.q) {
        params.push(`%${filters.q}%`);
        where.push(`p.title ilike $${params.length}`);
      }
      params.push(limit, offset);
      const result = await client.query(
        `select p.id, p.title, p.description, p.kind, p.ad_category, p.language, p.aspect_ratio,
                p.target_duration_seconds, p.status, p.cover_asset_id, p.created_at, p.updated_at,
                (select count(*)::int from episodes e where e.project_id = p.id) as episode_count,
                (select count(*)::int from scenes s where s.project_id = p.id) as scene_count,
                (select count(*)::int from shots sh where sh.project_id = p.id) as shot_count,
                (select count(*)::int from assets a where a.project_id = p.id and a.status <> 'deleted') as asset_count
           from projects p
          where ${where.join(' and ')}
          order by p.updated_at desc
          limit $${params.length - 1} offset $${params.length}`,
        params,
      );
      return result.rows;
    });
    res.json({
      projects: rows.map((row) => ({
        id: row.id,
        title: row.title,
        description: row.description,
        kind: row.kind,
        adCategory: row.ad_category,
        language: row.language,
        aspectRatio: row.aspect_ratio,
        targetDurationSeconds: row.target_duration_seconds,
        status: row.status,
        coverAssetId: row.cover_asset_id,
        counts: {
          episodes: Number(row.episode_count ?? 0),
          scenes: Number(row.scene_count ?? 0),
          shots: Number(row.shot_count ?? 0),
          assets: Number(row.asset_count ?? 0),
        },
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      })),
    });
  }),
);

const createProjectSchema = z.object({
  title: z.string().trim().min(2).max(160),
  description: z.string().trim().max(2000).nullish(),
  kind: projectKind.default('film'),
  adCategory: z.enum(adCategories).nullish(),
  language: z.enum(['ar', 'en']).default('ar'),
  aspectRatio: z.enum(['16:9', '9:16', '1:1', '4:5', '2.39:1']).default('16:9'),
  targetDurationSeconds: z.number().int().positive().max(36000).nullish(),
});

projectsRouter.post(
  '/projects',
  rateLimit({ bucket: 'projects:create', limit: 30, windowSeconds: 3600 }),
  handler(async (req, res) => {
    const auth = req.auth!;
    const body = parse(createProjectSchema, req.body, 'project');
    const project = await withUser(auth.userId, auth.isOwner, async (client) => {
      const result = await client.query(
        `insert into projects (user_id, title, description, kind, ad_category, language, aspect_ratio, target_duration_seconds)
         values ($1, $2, $3, $4, $5, $6, $7, $8)
         returning id, title, status, created_at`,
        [
          auth.userId,
          body.title,
          body.description ?? null,
          body.kind,
          body.adCategory ?? null,
          body.language,
          body.aspectRatio,
          body.targetDurationSeconds ?? null,
        ],
      );
      return result.rows[0];
    });
    await recordAudit({
      action: 'project.create',
      actorUserId: auth.userId,
      actorRole: auth.role,
      entityType: 'project',
      entityId: project.id,
      requestId: req.requestId,
    });
    res.status(201).json({ project });
  }),
);

projectsRouter.get(
  '/projects/:id',
  handler(async (req, res) => {
    const auth = req.auth!;
    const id = parse(uuid, req.params.id, 'project id');
    const project = await withUser(auth.userId, auth.isOwner, async (client) => {
      const result = await client.query('select * from projects where id = $1 and deleted_at is null', [id]);
      return result.rows[0] ?? null;
    });
    if (!project) throw new AppError(404, 'PROJECT_NOT_FOUND', 'That project does not exist.');
    res.json({ project });
  }),
);

const updateProjectSchema = z.object({
  title: z.string().trim().min(2).max(160).optional(),
  description: z.string().trim().max(2000).nullish(),
  status: projectStatus.optional(),
  adCategory: z.enum(adCategories).nullish(),
  aspectRatio: z.enum(['16:9', '9:16', '1:1', '4:5', '2.39:1']).optional(),
  targetDurationSeconds: z.number().int().positive().max(36000).nullish(),
  settings: z.record(z.string(), z.unknown()).optional(),
});

projectsRouter.patch(
  '/projects/:id',
  handler(async (req, res) => {
    const auth = req.auth!;
    const id = parse(uuid, req.params.id, 'project id');
    const body = parse(updateProjectSchema, req.body, 'project update');
    const project = await withUser(auth.userId, auth.isOwner, async (client) => {
      const result = await client.query(
        `update projects set
           title = coalesce($2, title),
           description = case when $3::boolean then $4 else description end,
           status = coalesce($5, status),
           ad_category = case when $6::boolean then $7 else ad_category end,
           aspect_ratio = coalesce($8, aspect_ratio),
           target_duration_seconds = case when $9::boolean then $10 else target_duration_seconds end,
           settings = case when $11::boolean then $12::jsonb else settings end,
           updated_at = now()
         where id = $1 and deleted_at is null
         returning *`,
        [
          id,
          body.title ?? null,
          body.description !== undefined,
          body.description ?? null,
          body.status ?? null,
          body.adCategory !== undefined,
          body.adCategory ?? null,
          body.aspectRatio ?? null,
          body.targetDurationSeconds !== undefined,
          body.targetDurationSeconds ?? null,
          body.settings !== undefined,
          JSON.stringify(body.settings ?? {}),
        ],
      );
      return result.rows[0] ?? null;
    });
    if (!project) throw new AppError(404, 'PROJECT_NOT_FOUND', 'That project does not exist.');
    res.json({ project });
  }),
);

projectsRouter.delete(
  '/projects/:id',
  handler(async (req, res) => {
    const auth = req.auth!;
    const id = parse(uuid, req.params.id, 'project id');
    const updated = await withUser(auth.userId, auth.isOwner, async (client) => {
      const result = await client.query(
        `update projects set deleted_at = now(), status = 'archived' where id = $1 and deleted_at is null returning id`,
        [id],
      );
      return result.rows.length > 0;
    });
    if (!updated) throw new AppError(404, 'PROJECT_NOT_FOUND', 'That project does not exist.');
    await recordAudit({
      action: 'project.delete',
      actorUserId: auth.userId,
      actorRole: auth.role,
      entityType: 'project',
      entityId: id,
      requestId: req.requestId,
    });
    res.json({ ok: true });
  }),
);

/* ---------------------------------- episodes --------------------------------- */

const episodeSchema = z.object({
  episodeNumber: z.number().int().positive().optional(),
  title: z.string().trim().min(1).max(160),
  synopsis: z.string().trim().max(4000).nullish(),
  targetDurationSeconds: z.number().int().positive().max(36000).nullish(),
});

projectsRouter.get(
  '/projects/:id/episodes',
  handler(async (req, res) => {
    const auth = req.auth!;
    const projectId = parse(uuid, req.params.id, 'project id');
    const episodes = await withUser(auth.userId, auth.isOwner, async (client) => {
      const result = await client.query(
        `select id, episode_number, title, synopsis, target_duration_seconds, status, created_at, updated_at
           from episodes where project_id = $1 order by episode_number asc`,
        [projectId],
      );
      return result.rows;
    });
    res.json({ episodes });
  }),
);

projectsRouter.post(
  '/projects/:id/episodes',
  handler(async (req, res) => {
    const auth = req.auth!;
    const projectId = parse(uuid, req.params.id, 'project id');
    const body = parse(episodeSchema, req.body, 'episode');
    const episode = await withUser(auth.userId, auth.isOwner, async (client) => {
      const next = await client.query<{ next: number }>(
        'select coalesce(max(episode_number), 0) + 1 as next from episodes where project_id = $1',
        [projectId],
      );
      const result = await client.query(
        `insert into episodes (project_id, user_id, episode_number, title, synopsis, target_duration_seconds)
         values ($1, $2, $3, $4, $5, $6)
         returning id, episode_number, title, status`,
        [
          projectId,
          auth.userId,
          body.episodeNumber ?? Number(next.rows[0]?.next ?? 1),
          body.title,
          body.synopsis ?? null,
          body.targetDurationSeconds ?? null,
        ],
      );
      return result.rows[0];
    });
    res.status(201).json({ episode });
  }),
);

projectsRouter.patch(
  '/episodes/:id',
  handler(async (req, res) => {
    const auth = req.auth!;
    const id = parse(uuid, req.params.id, 'episode id');
    const body = parse(
      episodeSchema.partial().extend({ status: z.enum(['draft', 'in_progress', 'review', 'completed', 'archived']).optional() }),
      req.body,
      'episode update',
    );
    const episode = await withUser(auth.userId, auth.isOwner, async (client) => {
      const result = await client.query(
        `update episodes set
           title = coalesce($2, title),
           synopsis = case when $3::boolean then $4 else synopsis end,
           target_duration_seconds = case when $5::boolean then $6 else target_duration_seconds end,
           status = coalesce($7, status),
           updated_at = now()
         where id = $1
         returning id, episode_number, title, status`,
        [
          id,
          body.title ?? null,
          body.synopsis !== undefined,
          body.synopsis ?? null,
          body.targetDurationSeconds !== undefined,
          body.targetDurationSeconds ?? null,
          body.status ?? null,
        ],
      );
      return result.rows[0] ?? null;
    });
    if (!episode) throw new AppError(404, 'EPISODE_NOT_FOUND', 'That episode does not exist.');
    res.json({ episode });
  }),
);

projectsRouter.delete(
  '/episodes/:id',
  handler(async (req, res) => {
    const auth = req.auth!;
    const id = parse(uuid, req.params.id, 'episode id');
    const removed = await withUser(auth.userId, auth.isOwner, async (client) => {
      const result = await client.query('delete from episodes where id = $1 returning id', [id]);
      return result.rows.length > 0;
    });
    if (!removed) throw new AppError(404, 'EPISODE_NOT_FOUND', 'That episode does not exist.');
    res.json({ ok: true });
  }),
);

/* ----------------------------------- scenes ---------------------------------- */

const sceneSchema = z.object({
  episodeId: uuid.nullish(),
  sceneNumber: z.number().int().positive().optional(),
  title: z.string().trim().min(1).max(160),
  description: z.string().trim().max(4000).nullish(),
  location: z.string().trim().max(160).nullish(),
  timeOfDay: z.string().trim().max(60).nullish(),
  mood: z.string().trim().max(60).nullish(),
  visualDirection: z.string().trim().max(2000).nullish(),
  durationSeconds: z.number().int().positive().max(3600).nullish(),
});

projectsRouter.get(
  '/projects/:id/scenes',
  handler(async (req, res) => {
    const auth = req.auth!;
    const projectId = parse(uuid, req.params.id, 'project id');
    const scenes = await withUser(auth.userId, auth.isOwner, async (client) => {
      const result = await client.query(
        `select id, project_id, episode_id, scene_number, title, description, location, time_of_day, mood,
                visual_direction, duration_seconds, status, created_at, updated_at
           from scenes where project_id = $1 order by scene_number asc`,
        [projectId],
      );
      return result.rows;
    });
    res.json({ scenes });
  }),
);

projectsRouter.post(
  '/projects/:id/scenes',
  handler(async (req, res) => {
    const auth = req.auth!;
    const projectId = parse(uuid, req.params.id, 'project id');
    const body = parse(sceneSchema, req.body, 'scene');
    const scene = await withUser(auth.userId, auth.isOwner, async (client) => {
      const next = await client.query<{ next: number }>(
        'select coalesce(max(scene_number), 0) + 1 as next from scenes where project_id = $1',
        [projectId],
      );
      const result = await client.query(
        `insert into scenes (project_id, episode_id, user_id, scene_number, title, description, location,
                             time_of_day, mood, visual_direction, duration_seconds)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
         returning id, scene_number, title, status`,
        [
          projectId,
          body.episodeId ?? null,
          auth.userId,
          body.sceneNumber ?? Number(next.rows[0]?.next ?? 1),
          body.title,
          body.description ?? null,
          body.location ?? null,
          body.timeOfDay ?? null,
          body.mood ?? null,
          body.visualDirection ?? null,
          body.durationSeconds ?? null,
        ],
      );
      return result.rows[0];
    });
    res.status(201).json({ scene });
  }),
);

projectsRouter.patch(
  '/scenes/:id',
  handler(async (req, res) => {
    const auth = req.auth!;
    const id = parse(uuid, req.params.id, 'scene id');
    const body = parse(sceneSchema.partial().extend({ status: sceneStatus.optional() }), req.body, 'scene update');
    const scene = await withUser(auth.userId, auth.isOwner, async (client) => {
      const result = await client.query(
        `update scenes set
           title = coalesce($2, title),
           description = case when $3::boolean then $4 else description end,
           location = case when $5::boolean then $6 else location end,
           time_of_day = case when $7::boolean then $8 else time_of_day end,
           mood = case when $9::boolean then $10 else mood end,
           visual_direction = case when $11::boolean then $12 else visual_direction end,
           duration_seconds = case when $13::boolean then $14 else duration_seconds end,
           status = coalesce($15, status),
           updated_at = now()
         where id = $1
         returning id, scene_number, title, status`,
        [
          id,
          body.title ?? null,
          body.description !== undefined,
          body.description ?? null,
          body.location !== undefined,
          body.location ?? null,
          body.timeOfDay !== undefined,
          body.timeOfDay ?? null,
          body.mood !== undefined,
          body.mood ?? null,
          body.visualDirection !== undefined,
          body.visualDirection ?? null,
          body.durationSeconds !== undefined,
          body.durationSeconds ?? null,
          body.status ?? null,
        ],
      );
      return result.rows[0] ?? null;
    });
    if (!scene) throw new AppError(404, 'SCENE_NOT_FOUND', 'That scene does not exist.');
    res.json({ scene });
  }),
);

projectsRouter.delete(
  '/scenes/:id',
  handler(async (req, res) => {
    const auth = req.auth!;
    const id = parse(uuid, req.params.id, 'scene id');
    const removed = await withUser(auth.userId, auth.isOwner, async (client) => {
      const result = await client.query('delete from scenes where id = $1 returning id', [id]);
      return result.rows.length > 0;
    });
    if (!removed) throw new AppError(404, 'SCENE_NOT_FOUND', 'That scene does not exist.');
    res.json({ ok: true });
  }),
);

/* ------------------------------------ shots ---------------------------------- */

const shotSchema = z.object({
  sceneId: uuid.nullish(),
  episodeId: uuid.nullish(),
  shotNumber: z.number().int().positive().optional(),
  description: z.string().trim().max(4000).nullish(),
  cameraAngle: z.string().trim().max(80).nullish(),
  cameraMovement: z.string().trim().max(80).nullish(),
  lens: z.string().trim().max(80).nullish(),
  durationSeconds: z.number().positive().max(600).nullish(),
  dialogue: z.string().trim().max(4000).nullish(),
  notes: z.string().trim().max(2000).nullish(),
});

projectsRouter.get(
  '/projects/:id/shots',
  handler(async (req, res) => {
    const auth = req.auth!;
    const projectId = parse(uuid, req.params.id, 'project id');
    const { sceneId } = parse(z.object({ sceneId: uuid.optional() }), req.query, 'filters');
    const shots = await withUser(auth.userId, auth.isOwner, async (client) => {
      const params: unknown[] = [projectId];
      let filter = '';
      if (sceneId) {
        params.push(sceneId);
        filter = 'and scene_id = $2';
      }
      const result = await client.query(
        `select id, project_id, episode_id, scene_id, shot_number, description, camera_angle, camera_movement,
                lens, duration_seconds, dialogue, notes, status, storyboard_asset_id, created_at, updated_at
           from shots where project_id = $1 ${filter} order by shot_number asc`,
        params,
      );
      return result.rows;
    });
    res.json({ shots });
  }),
);

projectsRouter.post(
  '/projects/:id/shots',
  handler(async (req, res) => {
    const auth = req.auth!;
    const projectId = parse(uuid, req.params.id, 'project id');
    const body = parse(shotSchema, req.body, 'shot');
    const shot = await withUser(auth.userId, auth.isOwner, async (client) => {
      const next = await client.query<{ next: number }>(
        'select coalesce(max(shot_number), 0) + 1 as next from shots where project_id = $1',
        [projectId],
      );
      const result = await client.query(
        `insert into shots (project_id, episode_id, scene_id, user_id, shot_number, description, camera_angle,
                            camera_movement, lens, duration_seconds, dialogue, notes)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
         returning id, shot_number, status`,
        [
          projectId,
          body.episodeId ?? null,
          body.sceneId ?? null,
          auth.userId,
          body.shotNumber ?? Number(next.rows[0]?.next ?? 1),
          body.description ?? null,
          body.cameraAngle ?? null,
          body.cameraMovement ?? null,
          body.lens ?? null,
          body.durationSeconds ?? null,
          body.dialogue ?? null,
          body.notes ?? null,
        ],
      );
      return result.rows[0];
    });
    res.status(201).json({ shot });
  }),
);

projectsRouter.patch(
  '/shots/:id',
  handler(async (req, res) => {
    const auth = req.auth!;
    const id = parse(uuid, req.params.id, 'shot id');
    const body = parse(shotSchema.partial().extend({ status: shotStatus.optional() }), req.body, 'shot update');
    const shot = await withUser(auth.userId, auth.isOwner, async (client) => {
      const result = await client.query(
        `update shots set
           description = case when $2::boolean then $3 else description end,
           camera_angle = case when $4::boolean then $5 else camera_angle end,
           camera_movement = case when $6::boolean then $7 else camera_movement end,
           lens = case when $8::boolean then $9 else lens end,
           duration_seconds = case when $10::boolean then $11 else duration_seconds end,
           dialogue = case when $12::boolean then $13 else dialogue end,
           notes = case when $14::boolean then $15 else notes end,
           status = coalesce($16, status),
           updated_at = now()
         where id = $1
         returning id, shot_number, status`,
        [
          id,
          body.description !== undefined,
          body.description ?? null,
          body.cameraAngle !== undefined,
          body.cameraAngle ?? null,
          body.cameraMovement !== undefined,
          body.cameraMovement ?? null,
          body.lens !== undefined,
          body.lens ?? null,
          body.durationSeconds !== undefined,
          body.durationSeconds ?? null,
          body.dialogue !== undefined,
          body.dialogue ?? null,
          body.notes !== undefined,
          body.notes ?? null,
          body.status ?? null,
        ],
      );
      return result.rows[0] ?? null;
    });
    if (!shot) throw new AppError(404, 'SHOT_NOT_FOUND', 'That shot does not exist.');
    res.json({ shot });
  }),
);

projectsRouter.delete(
  '/shots/:id',
  handler(async (req, res) => {
    const auth = req.auth!;
    const id = parse(uuid, req.params.id, 'shot id');
    const removed = await withUser(auth.userId, auth.isOwner, async (client) => {
      const result = await client.query('delete from shots where id = $1 returning id', [id]);
      return result.rows.length > 0;
    });
    if (!removed) throw new AppError(404, 'SHOT_NOT_FOUND', 'That shot does not exist.');
    res.json({ ok: true });
  }),
);

/* --------------------------------- storyboards -------------------------------- */

projectsRouter.get(
  '/projects/:id/storyboards',
  handler(async (req, res) => {
    const auth = req.auth!;
    const projectId = parse(uuid, req.params.id, 'project id');
    const storyboards = await withUser(auth.userId, auth.isOwner, async (client) => {
      const result = await client.query(
        `select id, project_id, episode_id, title, status, shots_snapshot, notes, created_at, updated_at
           from storyboards where project_id = $1 order by created_at desc`,
        [projectId],
      );
      return result.rows;
    });
    res.json({ storyboards });
  }),
);

/** Snapshot the current shots of a project (or one scene) into a storyboard. */
projectsRouter.post(
  '/projects/:id/storyboards',
  handler(async (req, res) => {
    const auth = req.auth!;
    const projectId = parse(uuid, req.params.id, 'project id');
    const body = parse(
      z.object({
        title: z.string().trim().min(1).max(160).optional(),
        episodeId: uuid.nullish(),
        sceneId: uuid.nullish(),
        notes: z.string().trim().max(2000).nullish(),
      }),
      req.body,
      'storyboard',
    );
    const storyboard = await withUser(auth.userId, auth.isOwner, async (client) => {
      const params: unknown[] = [projectId];
      let filter = '';
      if (body.sceneId) {
        params.push(body.sceneId);
        filter = 'and scene_id = $2';
      }
      const shots = await client.query(
        `select shot_number, description, camera_angle, camera_movement, lens, duration_seconds, dialogue, status
           from shots where project_id = $1 ${filter} order by shot_number asc`,
        params,
      );
      const result = await client.query(
        `insert into storyboards (project_id, episode_id, user_id, title, shots_snapshot, notes)
         values ($1, $2, $3, $4, $5::jsonb, $6)
         returning id, title, status, created_at`,
        [
          projectId,
          body.episodeId ?? null,
          auth.userId,
          body.title ?? 'Storyboard',
          JSON.stringify(shots.rows),
          body.notes ?? null,
        ],
      );
      return result.rows[0];
    });
    res.status(201).json({ storyboard });
  }),
);
