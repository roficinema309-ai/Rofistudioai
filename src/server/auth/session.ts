/**
 * Session handling.
 *
 * A session is an opaque random token delivered in an httpOnly cookie. Only its
 * SHA-256 hash is stored, so a database leak does not expose usable tokens.
 */
import type { Request, Response } from 'express';
import { withSystem } from '../db/pool.js';
import { config } from '../config.js';
import { generateSessionToken, hashSessionToken } from '../lib/tokens.js';
import { logger } from '../lib/logger.js';

export type Role = 'user' | 'owner';

export interface SessionUser {
  sessionId: string;
  userId: string;
  email: string;
  role: Role;
  isOwner: boolean;
  displayName: string;
  locale: 'ar' | 'en';
}

export function readCookie(req: Request, name: string): string | null {
  const header = req.headers.cookie;
  if (!header) return null;
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index === -1) continue;
    if (part.slice(0, index).trim() !== name) continue;
    try {
      return decodeURIComponent(part.slice(index + 1).trim());
    } catch {
      return null;
    }
  }
  return null;
}

export function setSessionCookie(res: Response, token: string): void {
  res.cookie(config.sessionCookieName, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: config.isProd,
    path: '/',
    maxAge: config.sessionTtlDays * 24 * 60 * 60 * 1000,
  });
}

export function clearSessionCookie(res: Response): void {
  res.clearCookie(config.sessionCookieName, { path: '/' });
}

interface SessionRow {
  session_id: string;
  user_id: string;
  email: string;
  role: string;
  status: string;
  display_name: string | null;
  locale: string | null;
}

function toSessionUser(row: SessionRow): SessionUser {
  const role: Role = row.role === 'owner' ? 'owner' : 'user';
  return {
    sessionId: row.session_id,
    userId: row.user_id,
    email: row.email,
    role,
    isOwner: role === 'owner',
    displayName: row.display_name ?? row.email.split('@')[0] ?? 'User',
    locale: row.locale === 'en' ? 'en' : 'ar',
  };
}

/** Resolve the current session, or null. Never throws for anonymous visitors. */
export async function resolveSession(req: Request): Promise<SessionUser | null> {
  const token = readCookie(req, config.sessionCookieName);
  if (!token) return null;
  const tokenHash = hashSessionToken(token);
  try {
    return await withSystem(async (client) => {
      const result = await client.query<SessionRow>(
        `select s.id as session_id, u.id as user_id, u.email, u.role, u.status,
                p.display_name, p.locale
           from sessions s
           join users u on u.id = s.user_id
           left join profiles p on p.user_id = u.id
          where s.token_hash = $1
            and s.revoked_at is null
            and s.expires_at > now()
          limit 1`,
        [tokenHash],
      );
      const row = result.rows[0];
      if (!row) return null;
      if (row.status !== 'active') return null;
      await client.query(
        `update sessions set last_seen_at = now()
          where id = $1 and (last_seen_at is null or last_seen_at < now() - interval '5 minutes')`,
        [row.session_id],
      );
      return toSessionUser(row);
    });
  } catch (error) {
    logger.warn('session.resolve_failed', { error });
    return null;
  }
}

export async function createSession(
  userId: string,
  meta: { userAgent?: string | undefined; ip?: string | undefined },
): Promise<string> {
  const token = generateSessionToken();
  const tokenHash = hashSessionToken(token);
  await withSystem(async (client) => {
    await client.query(
      `insert into sessions (user_id, token_hash, user_agent, ip_address, expires_at)
       values ($1, $2, $3, $4, now() + ($5 || ' days')::interval)`,
      [userId, tokenHash, meta.userAgent?.slice(0, 400) ?? null, meta.ip ?? null, String(config.sessionTtlDays)],
    );
  });
  return token;
}

export async function revokeSession(sessionId: string): Promise<void> {
  await withSystem(async (client) => {
    await client.query('update sessions set revoked_at = now() where id = $1 and revoked_at is null', [sessionId]);
  });
}

export async function revokeOtherSessions(userId: string, keepSessionId: string): Promise<void> {
  await withSystem(async (client) => {
    await client.query(
      'update sessions set revoked_at = now() where user_id = $1 and id <> $2 and revoked_at is null',
      [userId, keepSessionId],
    );
  });
}

export async function cleanupExpiredSessions(): Promise<void> {
  try {
    await withSystem(async (client) => {
      await client.query(`delete from sessions where expires_at < now() - interval '7 days'`);
    });
  } catch (error) {
    logger.warn('session.cleanup_failed', { error });
  }
}
