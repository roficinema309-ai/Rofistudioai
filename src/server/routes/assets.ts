/**
 * Media library. Uploads are streamed to the configured object-storage adapter
 * and recorded against the owning user/project. Media is served through
 * short-lived signed URLs, never through a public bucket path.
 */
import { Router, raw } from 'express';
import { z } from 'zod';
import { withUser } from '../db/pool.js';
import { authenticate, handler, rateLimit } from '../http/middleware.js';
import { parse, pagination, uuid } from '../http/validation.js';
import { AppError } from '../http/errors.js';
import { buildStorageKey, localStorageAdapter, storage } from '../storage/index.js';
import { recordAudit } from '../lib/audit.js';
import { logger } from '../lib/logger.js';

export const assetsRouter = Router();

const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;

const KIND_BY_MIME: Array<{ prefix: string; kind: 'image' | 'video' | 'audio' | 'document' | 'other' }> = [
  { prefix: 'image/', kind: 'image' },
  { prefix: 'video/', kind: 'video' },
  { prefix: 'audio/', kind: 'audio' },
  { prefix: 'application/pdf', kind: 'document' },
  { prefix: 'text/', kind: 'document' },
];

function kindForMime(mime: string): 'image' | 'video' | 'audio' | 'document' | 'other' {
  return KIND_BY_MIME.find((entry) => mime.startsWith(entry.prefix))?.kind ?? 'other';
}

assetsRouter.use(authenticate(true));

assetsRouter.get(
  '/assets',
  handler(async (req, res) => {
    const auth = req.auth!;
    const { limit, offset } = parse(pagination, req.query, 'pagination');
    const filters = parse(
      z.object({
        projectId: uuid.optional(),
        kind: z.enum(['image', 'video', 'audio', 'document', 'render', 'other']).optional(),
      }),
      req.query,
      'filters',
    );
    const assets = await withUser(auth.userId, auth.isOwner, async (client) => {
      const params: unknown[] = [];
      const where: string[] = [`status <> 'deleted'`];
      if (filters.projectId) {
        params.push(filters.projectId);
        where.push(`project_id = $${params.length}`);
      }
      if (filters.kind) {
        params.push(filters.kind);
        where.push(`kind = $${params.length}`);
      }
      params.push(limit, offset);
      const result = await client.query(
        `select id, project_id, kind, source, mime_type, byte_size, width, height, duration_seconds,
                status, metadata, created_at
           from assets where ${where.join(' and ')}
          order by created_at desc
          limit $${params.length - 1} offset $${params.length}`,
        params,
      );
      return result.rows;
    });
    res.json({ assets });
  }),
);

assetsRouter.post(
  '/assets/upload',
  rateLimit({ bucket: 'assets:upload', limit: 60, windowSeconds: 3600 }),
  raw({ type: () => true, limit: MAX_UPLOAD_BYTES }),
  handler(async (req, res) => {
    const auth = req.auth!;
    const meta = parse(
      z.object({
        filename: z.string().trim().min(1).max(200),
        projectId: uuid.optional(),
        label: z.string().trim().max(160).optional(),
      }),
      req.query,
      'upload metadata',
    );
    const body = req.body as unknown;
    if (!Buffer.isBuffer(body) || body.byteLength === 0) {
      throw new AppError(400, 'EMPTY_UPLOAD', 'The uploaded file is empty.');
    }
    if (body.byteLength > MAX_UPLOAD_BYTES) {
      throw new AppError(413, 'FILE_TOO_LARGE', 'Files are limited to 25 MB per upload.');
    }
    const adapter = storage();
    if (!adapter.isConfigured()) {
      throw new AppError(
        503,
        'STORAGE_NOT_CONFIGURED',
        'Object storage is not configured yet, so uploads are disabled. Ask the platform owner to configure storage.',
      );
    }
    const mimeType = String(req.headers['content-type'] ?? 'application/octet-stream').split(';')[0]!.trim();
    const kind = kindForMime(mimeType);
    const key = buildStorageKey(auth.userId, kind, meta.filename);

    await adapter.upload(key, body, mimeType);

    const asset = await withUser(auth.userId, auth.isOwner, async (client) => {
      const result = await client.query(
        `insert into assets (user_id, project_id, kind, source, storage_driver, storage_key, mime_type, byte_size, status, metadata)
         values ($1, $2, $3, 'upload', $4, $5, $6, $7, 'ready', $8::jsonb)
         returning id, kind, mime_type, byte_size, status, created_at`,
        [
          auth.userId,
          meta.projectId ?? null,
          kind,
          adapter.driver,
          key,
          mimeType,
          body.byteLength,
          JSON.stringify({ originalName: meta.filename, label: meta.label ?? null }),
        ],
      );
      return result.rows[0];
    });

    await recordAudit({
      action: 'asset.upload',
      actorUserId: auth.userId,
      actorRole: auth.role,
      entityType: 'asset',
      entityId: asset.id,
      requestId: req.requestId,
      metadata: { kind, byteSize: body.byteLength, driver: adapter.driver },
    });

    const url = await adapter.signedUrl(key, 900).catch((error) => {
      logger.warn('asset.sign_failed', { assetId: asset.id, error });
      return null;
    });
    res.status(201).json({ asset, url });
  }),
);

assetsRouter.get(
  '/assets/:id/url',
  handler(async (req, res) => {
    const auth = req.auth!;
    const id = parse(uuid, req.params.id, 'asset id');
    const expiresIn = parse(
      z.object({ expires: z.coerce.number().int().min(60).max(86400).default(900) }),
      req.query,
      'expiry',
    ).expires;
    const asset = await withUser(auth.userId, auth.isOwner, async (client) => {
      const result = await client.query<{ storage_key: string | null; status: string }>(
        'select storage_key, status from assets where id = $1',
        [id],
      );
      return result.rows[0] ?? null;
    });
    if (!asset || asset.status === 'deleted') throw new AppError(404, 'ASSET_NOT_FOUND', 'That asset does not exist.');
    if (!asset.storage_key) throw new AppError(409, 'ASSET_HAS_NO_FILE', 'That asset has no stored file yet.');
    const url = await storage().signedUrl(asset.storage_key, expiresIn);
    res.json({ url, expiresIn });
  }),
);

assetsRouter.delete(
  '/assets/:id',
  handler(async (req, res) => {
    const auth = req.auth!;
    const id = parse(uuid, req.params.id, 'asset id');
    const asset = await withUser(auth.userId, auth.isOwner, async (client) => {
      const result = await client.query<{ storage_key: string | null }>(
        `update assets set status = 'deleted', updated_at = now()
          where id = $1 and status <> 'deleted'
          returning storage_key`,
        [id],
      );
      return result.rows[0] ?? null;
    });
    if (!asset) throw new AppError(404, 'ASSET_NOT_FOUND', 'That asset does not exist.');
    if (asset.storage_key) {
      await storage().remove(asset.storage_key).catch((error) => {
        logger.warn('asset.remove_failed', { assetId: id, error });
      });
    }
    res.json({ ok: true });
  }),
);

/**
 * Development-only media endpoint for the local storage driver.
 * In production media is served from object storage via signed URLs.
 */
export const mediaRouter = Router();

mediaRouter.get(
  // Express 5 / path-to-regexp v8 require a *named* wildcard; the legacy
  // ':key(*)' form throws while the router is being built, which would prevent
  // the whole server from starting. A named wildcard yields the path segments.
  '/media/local/*key',
  handler(async (req, res) => {
    const adapter = localStorageAdapter();
    if (!adapter) throw new AppError(404, 'NOT_FOUND', 'Local media is not available.');
    const rawKey: unknown = req.params.key;
    const key = (Array.isArray(rawKey) ? rawKey.join('/') : String(rawKey ?? '')).replace(/^\/+/, '');
    const expires = Number(req.query.expires ?? 0);
    const signature = String(req.query.sig ?? '');
    if (!adapter.verifySignature(key, expires, signature)) {
      throw new AppError(403, 'INVALID_SIGNATURE', 'This media link is invalid or has expired.');
    }
    const data = await adapter.read(key).catch(() => null);
    if (!data) throw new AppError(404, 'NOT_FOUND', 'That media file does not exist.');
    res.setHeader('Cache-Control', 'private, max-age=300');
    res.send(data);
  }),
);
