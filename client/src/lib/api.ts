/** Typed fetch wrapper. Cookies carry the session; no token ever touches JS storage. */

export class ApiError extends Error {
  readonly code: string;
  readonly status: number;
  readonly details?: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

interface RequestOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  body?: unknown;
  signal?: AbortSignal;
}

export async function api<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const response = await fetch(path, {
    method: options.method ?? 'GET',
    credentials: 'include',
    headers: options.body === undefined ? { Accept: 'application/json' } : { 'Content-Type': 'application/json' },
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
    signal: options.signal,
  });

  const text = await response.text();
  const payload = text ? (JSON.parse(text) as Record<string, unknown>) : {};

  if (!response.ok) {
    const error = (payload.error ?? {}) as { code?: string; message?: string; details?: unknown };
    throw new ApiError(
      response.status,
      error.code ?? 'REQUEST_FAILED',
      error.message ?? `Request failed with status ${response.status}.`,
      error.details,
    );
  }
  return payload as T;
}

/** Upload a raw file to the media library. */
export async function uploadAsset(file: File, projectId?: string): Promise<{ asset: { id: string }; url: string | null }> {
  const query = new URLSearchParams({ filename: file.name });
  if (projectId) query.set('projectId', projectId);
  const response = await fetch(`/api/assets/upload?${query.toString()}`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': file.type || 'application/octet-stream' },
    body: file,
  });
  const text = await response.text();
  const payload = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  if (!response.ok) {
    const error = (payload.error ?? {}) as { code?: string; message?: string };
    throw new ApiError(response.status, error.code ?? 'UPLOAD_FAILED', error.message ?? 'Upload failed.');
  }
  return payload as { asset: { id: string }; url: string | null };
}

export function errorMessage(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  if (error instanceof Error) return error.message;
  return 'Unexpected error.';
}
