/**
 * Object storage.
 *
 * Media never lives on the application disk: containers are ephemeral and the
 * hosting plan provides no persistent volume. Two drivers are supported:
 *   supabase - Supabase Storage over its REST API (production)
 *   local    - development only, writes under .data/uploads
 * When nothing is configured the platform reports "not configured" and refuses
 * to store files rather than pretending to.
 */
import { createHmac, randomUUID } from 'node:crypto';
import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { config } from '../config.js';
import { AppError } from '../http/errors.js';
import { logger } from '../lib/logger.js';

export interface StorageHealth {
  driver: string;
  configured: boolean;
  detail: string;
}

export interface StorageAdapter {
  readonly driver: string;
  isConfigured(): boolean;
  upload(key: string, data: Buffer, contentType: string): Promise<void>;
  signedUrl(key: string, expiresInSeconds: number): Promise<string>;
  remove(key: string): Promise<void>;
  healthCheck(): Promise<StorageHealth>;
}

class NoStorageAdapter implements StorageAdapter {
  readonly driver = 'none';
  isConfigured(): boolean {
    return false;
  }
  async upload(): Promise<void> {
    throw new AppError(
      503,
      'STORAGE_NOT_CONFIGURED',
      'Object storage is not configured, so files cannot be uploaded yet.',
    );
  }
  async signedUrl(): Promise<string> {
    throw new AppError(503, 'STORAGE_NOT_CONFIGURED', 'Object storage is not configured.');
  }
  async remove(): Promise<void> {
    throw new AppError(503, 'STORAGE_NOT_CONFIGURED', 'Object storage is not configured.');
  }
  async healthCheck(): Promise<StorageHealth> {
    return { driver: this.driver, configured: false, detail: 'STORAGE_DRIVER is not set.' };
  }
}

class SupabaseStorageAdapter implements StorageAdapter {
  readonly driver = 'supabase';
  constructor(
    private readonly baseUrl: string,
    private readonly serviceKey: string,
    private readonly bucket: string,
  ) {}

  isConfigured(): boolean {
    return Boolean(this.baseUrl && this.serviceKey && this.bucket);
  }

  private headers(extra: Record<string, string> = {}): Record<string, string> {
    return { authorization: `Bearer ${this.serviceKey}`, apikey: this.serviceKey, ...extra };
  }

  async upload(key: string, data: Buffer, contentType: string): Promise<void> {
    const response = await fetch(`${this.baseUrl}/storage/v1/object/${this.bucket}/${key}`, {
      method: 'POST',
      headers: this.headers({ 'content-type': contentType, 'x-upsert': 'true' }),
      body: new Uint8Array(data),
    });
    if (!response.ok) {
      const detail = await response.text().catch(() => '');
      logger.error('storage.upload_failed', { status: response.status, detail: detail.slice(0, 300) });
      throw new AppError(502, 'STORAGE_UPLOAD_FAILED', 'The file could not be stored.');
    }
  }

  async signedUrl(key: string, expiresInSeconds: number): Promise<string> {
    const response = await fetch(`${this.baseUrl}/storage/v1/object/sign/${this.bucket}/${key}`, {
      method: 'POST',
      headers: this.headers({ 'content-type': 'application/json' }),
      body: JSON.stringify({ expiresIn: expiresInSeconds }),
    });
    if (!response.ok) {
      throw new AppError(502, 'STORAGE_SIGN_FAILED', 'A media link could not be created.');
    }
    const payload = (await response.json()) as { signedURL?: string };
    if (!payload.signedURL) {
      throw new AppError(502, 'STORAGE_SIGN_FAILED', 'A media link could not be created.');
    }
    return `${this.baseUrl}/storage/v1${payload.signedURL}`;
  }

  async remove(key: string): Promise<void> {
    const response = await fetch(`${this.baseUrl}/storage/v1/object/${this.bucket}/${key}`, {
      method: 'DELETE',
      headers: this.headers(),
    });
    if (!response.ok && response.status !== 404) {
      throw new AppError(502, 'STORAGE_DELETE_FAILED', 'The file could not be removed.');
    }
  }

  async healthCheck(): Promise<StorageHealth> {
    if (!this.isConfigured()) {
      return { driver: this.driver, configured: false, detail: 'Supabase storage credentials are incomplete.' };
    }
    try {
      const response = await fetch(`${this.baseUrl}/storage/v1/bucket/${this.bucket}`, { headers: this.headers() });
      return {
        driver: this.driver,
        configured: true,
        detail: response.ok ? 'Bucket reachable.' : `Bucket check returned ${response.status}.`,
      };
    } catch (error) {
      return {
        driver: this.driver,
        configured: true,
        detail: `Bucket check failed: ${error instanceof Error ? error.message : 'unknown error'}`,
      };
    }
  }
}

/** Development-only driver. Never used in production. */
class LocalStorageAdapter implements StorageAdapter {
  readonly driver = 'local';
  private readonly root = path.resolve(process.cwd(), '.data', 'uploads');

  isConfigured(): boolean {
    return !config.isProd;
  }

  private resolve(key: string): string {
    const safe = key.replace(/[^a-zA-Z0-9._/-]/g, '');
    const full = path.resolve(this.root, safe);
    if (!full.startsWith(this.root)) {
      throw new AppError(400, 'INVALID_KEY', 'Invalid storage key.');
    }
    return full;
  }

  private sign(key: string, expires: number): string {
    return createHmac('sha256', config.sessionSecret || 'dev').update(`${key}:${expires}`).digest('hex').slice(0, 32);
  }

  async upload(key: string, data: Buffer): Promise<void> {
    const target = this.resolve(key);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, data);
  }

  async signedUrl(key: string, expiresInSeconds: number): Promise<string> {
    const expires = Math.floor(Date.now() / 1000) + expiresInSeconds;
    return `/api/media/local/${encodeURIComponent(key)}?expires=${expires}&sig=${this.sign(key, expires)}`;
  }

  async remove(key: string): Promise<void> {
    try {
      await unlink(this.resolve(key));
    } catch {
      /* already gone */
    }
  }

  async healthCheck(): Promise<StorageHealth> {
    return {
      driver: this.driver,
      configured: this.isConfigured(),
      detail: 'Development storage on the local disk; media is lost when the container restarts.',
    };
  }

  verifySignature(key: string, expires: number, signature: string): boolean {
    if (!Number.isFinite(expires) || expires < Math.floor(Date.now() / 1000)) return false;
    return this.sign(key, expires) === signature;
  }

  async read(key: string): Promise<Buffer> {
    return readFile(this.resolve(key));
  }
}

let adapter: StorageAdapter | null = null;

export function storage(): StorageAdapter {
  if (adapter) return adapter;
  const { driver, supabaseUrl, supabaseServiceKey, bucket } = config.storage;
  if (driver === 'supabase') {
    adapter = new SupabaseStorageAdapter(supabaseUrl ?? '', supabaseServiceKey ?? '', bucket ?? '');
  } else if (driver === 'local' && !config.isProd) {
    adapter = new LocalStorageAdapter();
  } else {
    if (driver === 'local' && config.isProd) {
      logger.warn('storage.local_rejected_in_production', {
        hint: 'Set STORAGE_DRIVER=supabase with a bucket for production media.',
      });
    }
    adapter = new NoStorageAdapter();
  }
  return adapter;
}

export function localStorageAdapter(): LocalStorageAdapter | null {
  const current = storage();
  return current instanceof LocalStorageAdapter ? current : null;
}

export function buildStorageKey(userId: string, kind: string, filename: string): string {
  const ext = path.extname(filename).toLowerCase().replace(/[^a-z0-9.]/g, '').slice(0, 10);
  return `${userId}/${kind}/${randomUUID()}${ext}`;
}
