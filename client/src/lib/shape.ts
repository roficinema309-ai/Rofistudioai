/**
 * Tolerant field accessor.
 *
 * Some list endpoints return raw SQL rows (snake_case) while others return
 * mapped views (camelCase). The UI reads through this helper so it binds to
 * whichever the server currently returns instead of breaking on one shape.
 */
export function pick<T = unknown>(row: unknown, key: string): T | undefined {
  if (!row || typeof row !== 'object') return undefined;
  const record = row as Record<string, unknown>;
  if (record[key] !== undefined && record[key] !== null) return record[key] as T;
  const snake = key.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`);
  const value = record[snake];
  return value === null ? undefined : (value as T);
}

export function pickAll<T = unknown>(rows: unknown, _key?: string): T[] {
  return Array.isArray(rows) ? (rows as T[]) : [];
}

export function num(value: unknown, fallback = 0): number {
  const parsed = typeof value === 'string' ? Number(value) : value;
  return typeof parsed === 'number' && Number.isFinite(parsed) ? parsed : fallback;
}
