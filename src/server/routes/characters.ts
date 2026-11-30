/**
 * Character Bible: canonical identity, appearance, wardrobe, voice and the
 * reference assets used for continuity across shots and scenes.
 */
import { Router } from 'express';
import { z } from 'zod';
import { withUser } from '../db/pool.js';
import { authenticate, handler, rateLimit } from '../http/middleware.js';
import { parse, pagination, uuid } from '../http/validation.js';
import { AppError } from '../http/errors.js';
import { recordAudit } from '../lib/audit.js';

export const charactersRouter = Router();
charactersRouter.use(authenticate(true));

const characterSchema = z.object({
  projectId: uuid.nullish(),
  name: z.string().trim().min(1).max(120),
  role: z.string().trim().max(120).nullish(),
  identity: z.string().trim().max(2000).nullish(),
  ageDescription: z.string().trim().max(120).nullish(),
  appearance: z.string().trim().max(4000).nullish(),
  wardrobe: z.string().trim().max(4000).nullish(),
  personality: z.string().trim().max(2000).nullish(),
  voiceAssignment: z.string().trim().max(120).nullish(),
  continuityNotes: z.string().trim().max(4000).nullish(),
  attributes: z.record(z.string(), z.unknown()).optional(),
  referencePrompt: z.string().trim().max(4000).nullish(),
  seed: z.string().trim().max(120).nullish(),
  isLocked: z.boolean().optional(),
});

charactersRouter.get(
  '/characters',
  handler(async (req, res) => {
    const auth = req.auth!;
    const { limit, offset } = parse(pagination, req.query, 'pagination');
    const { projectId } = parse(z.object({ projectId: uuid.optional() }), req.query, 'filters');
    const characters = await withUser(auth.userId, auth.isOwner, async (client) => {
      const params: unknown[] = [];
      let filter = '';
      if (projectId) {
        params.push(projectId);
        filter = 'and project_id = $1';
      }
      params.push(limit, offset);
      const result = await client.query(
        `select id, project_id, name, role, identity, age_description, appearance, wardrobe, personality,
                voice_assignment, continuity_notes, attributes, reference_prompt, seed, is_locked,
                primary_asset_id, created_at, updated_at
           from characters ${filter ? `where true ${filter}` : ''}
          order by created_at desc limit $${params.length - 1} offset $${params.length}`,
        params,
      );
      return result.rows;
    });
    res.json({ characters });
  }),
);

charactersRouter.post(
  '/characters',
  rateLimit({ bucket: 'characters:create', limit: 120, windowSeconds: 3600 }),
  handler(async (req, res) => {
    const auth = req.auth!;
    const body = parse(characterSchema, req.body, 'character');
    const character = await withUser(auth.userId, auth.isOwner, async (client) => {
      const result = await client.query(
        `insert into characters (user_id, project_id, name, role, identity, age_description, appearance, wardrobe,
                                 personality, voice_assignment, continuity_notes, attributes, reference_prompt, seed, is_locked)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::jsonb, $13, $14, $15)
         returning id, name, is_locked, created_at`,
        [
          auth.userId,
          body.projectId ?? null,
          body.name,
          body.role ?? null,
          body.identity ?? null,
          body.ageDescription ?? null,
          body.appearance ?? null,
          body.wardrobe ?? null,
          body.personality ?? null,
          body.voiceAssignment ?? null,
          body.continuityNotes ?? null,
          JSON.stringify(body.attributes ?? {}),
          body.referencePrompt ?? null,
          body.seed ?? null,
          body.isLocked ?? false,
        ],
      );
      return result.rows[0];
    });
    await recordAudit({
      action: 'character.create',
      actorUserId: auth.userId,
      actorRole: auth.role,
      entityType: 'character',
      entityId: character.id,
      requestId: req.requestId,
    });
    res.status(201).json({ character });
  }),
);

charactersRouter.get(
  '/characters/:id',
  handler(async (req, res) => {
    const auth = req.auth!;
    const id = parse(uuid, req.params.id, 'character id');
    const payload = await withUser(auth.userId, auth.isOwner, async (client) => {
      const result = await client.query('select * from characters where id = $1', [id]);
      const character = result.rows[0];
      if (!character) return null;
      const assets = await client.query(
        `select ca.id, ca.asset_id, ca.kind, ca.label, ca.is_canonical, ca.created_at,
                a.mime_type, a.storage_key, a.width, a.height, a.status
           from character_assets ca
           left join assets a on a.id = ca.asset_id
          where ca.character_id = $1
          order by ca.is_canonical desc, ca.created_at asc`,
        [id],
      );
      return { character, assets: assets.rows };
    });
    if (!payload) throw new AppError(404, 'CHARACTER_NOT_FOUND', 'That character does not exist.');
    res.json(payload);
  }),
);

charactersRouter.patch(
  '/characters/:id',
  handler(async (req, res) => {
    const auth = req.auth!;
    const id = parse(uuid, req.params.id, 'character id');
    const body = parse(characterSchema.partial(), req.body, 'character update');
    const character = await withUser(auth.userId, auth.isOwner, async (client) => {
      const result = await client.query(
        `update characters set
           name = coalesce($2, name),
           role = case when $3::boolean then $4 else role end,
           identity = case when $5::boolean then $6 else identity end,
           age_description = case when $7::boolean then $8 else age_description end,
           appearance = case when $9::boolean then $10 else appearance end,
           wardrobe = case when $11::boolean then $12 else wardrobe end,
           personality = case when $13::boolean then $14 else personality end,
           voice_assignment = case when $15::boolean then $16 else voice_assignment end,
           continuity_notes = case when $17::boolean then $18 else continuity_notes end,
           attributes = case when $19::boolean then $20::jsonb else attributes end,
           reference_prompt = case when $21::boolean then $22 else reference_prompt end,
           seed = case when $23::boolean then $24 else seed end,
           is_locked = coalesce($25, is_locked),
           updated_at = now()
         where id = $1
         returning id, name, is_locked, updated_at`,
        [
          id,
          body.name ?? null,
          body.role !== undefined,
          body.role ?? null,
          body.identity !== undefined,
          body.identity ?? null,
          body.ageDescription !== undefined,
          body.ageDescription ?? null,
          body.appearance !== undefined,
          body.appearance ?? null,
          body.wardrobe !== undefined,
          body.wardrobe ?? null,
          body.personality !== undefined,
          body.personality ?? null,
          body.voiceAssignment !== undefined,
          body.voiceAssignment ?? null,
          body.continuityNotes !== undefined,
          body.continuityNotes ?? null,
          body.attributes !== undefined,
          JSON.stringify(body.attributes ?? {}),
          body.referencePrompt !== undefined,
          body.referencePrompt ?? null,
          body.seed !== undefined,
          body.seed ?? null,
          body.isLocked ?? null,
        ],
      );
      return result.rows[0] ?? null;
    });
    if (!character) throw new AppError(404, 'CHARACTER_NOT_FOUND', 'That character does not exist.');
    res.json({ character });
  }),
);

charactersRouter.delete(
  '/characters/:id',
  handler(async (req, res) => {
    const auth = req.auth!;
    const id = parse(uuid, req.params.id, 'character id');
    const removed = await withUser(auth.userId, auth.isOwner, async (client) => {
      const result = await client.query('delete from characters where id = $1 returning id', [id]);
      return result.rows.length > 0;
    });
    if (!removed) throw new AppError(404, 'CHARACTER_NOT_FOUND', 'That character does not exist.');
    res.json({ ok: true });
  }),
);

/** Link an uploaded asset (reference image) to a character. */
charactersRouter.post(
  '/characters/:id/assets',
  handler(async (req, res) => {
    const auth = req.auth!;
    const characterId = parse(uuid, req.params.id, 'character id');
    const body = parse(
      z.object({
        assetId: uuid,
        kind: z.enum(['reference', 'portrait', 'wardrobe', 'expression', 'other']).default('reference'),
        label: z.string().trim().max(120).nullish(),
        isCanonical: z.boolean().default(false),
      }),
      req.body,
      'character asset',
    );
    const link = await withUser(auth.userId, auth.isOwner, async (client) => {
      const owned = await client.query('select id from characters where id = $1', [characterId]);
      if (owned.rows.length === 0) throw new AppError(404, 'CHARACTER_NOT_FOUND', 'That character does not exist.');
      const asset = await client.query('select id from assets where id = $1 and status <> $2', [body.assetId, 'deleted']);
      if (asset.rows.length === 0) throw new AppError(404, 'ASSET_NOT_FOUND', 'That asset does not exist.');
      if (body.isCanonical) {
        await client.query('update character_assets set is_canonical = false where character_id = $1', [characterId]);
      }
      const result = await client.query(
        `insert into character_assets (character_id, user_id, asset_id, kind, label, is_canonical)
         values ($1, $2, $3, $4, $5, $6)
         returning id, asset_id, kind, label, is_canonical, created_at`,
        [characterId, auth.userId, body.assetId, body.kind, body.label ?? null, body.isCanonical],
      );
      if (body.isCanonical) {
        await client.query('update characters set primary_asset_id = $2, updated_at = now() where id = $1', [
          characterId,
          body.assetId,
        ]);
      }
      return result.rows[0];
    });
    res.status(201).json({ characterAsset: link });
  }),
);

charactersRouter.delete(
  '/characters/:id/assets/:linkId',
  handler(async (req, res) => {
    const auth = req.auth!;
    const characterId = parse(uuid, req.params.id, 'character id');
    const linkId = parse(uuid, req.params.linkId, 'character asset id');
    const removed = await withUser(auth.userId, auth.isOwner, async (client) => {
      const result = await client.query('delete from character_assets where id = $1 and character_id = $2 returning id', [
        linkId,
        characterId,
      ]);
      return result.rows.length > 0;
    });
    if (!removed) throw new AppError(404, 'CHARACTER_ASSET_NOT_FOUND', 'That character asset link does not exist.');
    res.json({ ok: true });
  }),
);
