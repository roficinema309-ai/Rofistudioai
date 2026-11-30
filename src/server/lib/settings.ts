/** Runtime platform settings, owned by the Owner Center (never hard-coded in the UI). */
import type { Queryable } from '../db/pool.js';
import { withSystem } from '../db/pool.js';

export const SETTING_KEYS = {
  signupGrant: 'credits.signup_grant',
  supportedDurations: 'video.supported_durations',
  maxShotSeconds: 'video.max_shot_seconds',
  durationPolicy: 'video.duration_policy',
  signupEnabled: 'signup.enabled',
  platformName: 'platform.name',
  defaultLocale: 'platform.default_locale',
  workerConcurrency: 'jobs.worker_concurrency',
} as const;

export async function getSetting<T>(key: string, fallback: T, client?: Queryable): Promise<T> {
  const run = async (db: Queryable) => {
    const result = await db.query<{ value: unknown }>('select value from system_settings where key = $1', [key]);
    return (result.rows[0]?.value as T | undefined) ?? fallback;
  };
  try {
    return client ? await run(client) : await withSystem(run);
  } catch {
    return fallback;
  }
}

export async function getSettings(keys: string[]): Promise<Record<string, unknown>> {
  try {
    return await withSystem(async (client) => {
      const result = await client.query<{ key: string; value: unknown }>(
        'select key, value from system_settings where key = any($1::text[])',
        [keys],
      );
      return Object.fromEntries(result.rows.map((row) => [row.key, row.value]));
    });
  } catch {
    return {};
  }
}

export async function listSettings(): Promise<Array<{ key: string; value: unknown; updatedAt: string }>> {
  return withSystem(async (client) => {
    const result = await client.query<{ key: string; value: unknown; updated_at: Date }>(
      'select key, value, updated_at from system_settings order by key',
    );
    return result.rows.map((row) => ({
      key: row.key,
      value: row.value,
      updatedAt: row.updated_at.toISOString(),
    }));
  });
}

export async function setSetting(key: string, value: unknown, updatedBy: string | null): Promise<void> {
  await withSystem(async (client) => {
    await client.query(
      `insert into system_settings (key, value, updated_by, updated_at)
       values ($1, $2::jsonb, $3, now())
       on conflict (key) do update
         set value = excluded.value, updated_by = excluded.updated_by, updated_at = now()`,
      [key, JSON.stringify(value), updatedBy],
    );
  });
}

export interface VideoPolicy {
  supportedDurations: number[];
  maxShotSeconds: number;
  policy: string;
}

/** The duration model: long videos are decomposed into per-shot generations. */
export async function videoPolicy(): Promise<VideoPolicy> {
  const [durations, maxShot, policy] = await Promise.all([
    getSetting<number[]>(SETTING_KEYS.supportedDurations, [8, 15, 30, 45, 60]),
    getSetting<number>(SETTING_KEYS.maxShotSeconds, 8),
    getSetting<string>(SETTING_KEYS.durationPolicy, 'decompose'),
  ]);
  return {
    supportedDurations: Array.isArray(durations) ? durations : [8, 15, 30, 45, 60],
    maxShotSeconds: typeof maxShot === 'number' && maxShot > 0 ? maxShot : 8,
    policy,
  };
}
