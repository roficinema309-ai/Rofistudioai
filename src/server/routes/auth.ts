/** Authentication, profile and session routes. */
import { Router } from 'express';
import { z } from 'zod';
import { withSystem } from '../db/pool.js';
import { config } from '../config.js';
import { authenticate, handler, rateLimit } from '../http/middleware.js';
import { parse, email, password, locale } from '../http/validation.js';
import { badRequest, conflict, forbidden, unauthorized } from '../http/errors.js';
import { hashPassword, verifyPassword, passwordPolicyError } from '../lib/password.js';
import {
  createSession,
  setSessionCookie,
  clearSessionCookie,
  revokeOtherSessions,
  revokeSession,
} from '../auth/session.js';
import { recordAudit } from '../lib/audit.js';
import { grantCredits } from '../lib/credits.js';
import { getSetting, SETTING_KEYS } from '../lib/settings.js';

export const authRouter = Router();

const registerSchema = z.object({
  email,
  password,
  displayName: z.string().trim().min(2).max(80).optional(),
  locale: locale.default('ar'),
});

authRouter.post(
  '/auth/register',
  rateLimit({ bucket: 'auth:register', limit: 8, windowSeconds: 3600 }),
  handler(async (req, res) => {
    const body = parse(registerSchema, req.body, 'registration');
    const signupEnabled = config.signupEnabled && (await getSetting<boolean>(SETTING_KEYS.signupEnabled, true));
    if (!signupEnabled) {
      throw forbidden('SIGNUP_DISABLED', 'Registration is currently closed. Contact the platform owner.');
    }
    const policyError = passwordPolicyError(body.password);
    if (policyError) throw badRequest('WEAK_PASSWORD', policyError);

    const passwordHash = await hashPassword(body.password);
    const created = await withSystem(async (client) => {
      const existing = await client.query('select id from users where email = $1', [body.email]);
      if (existing.rows.length > 0) {
        throw conflict('EMAIL_TAKEN', 'An account with this email already exists.');
      }
      const role = config.ownerEmail && config.ownerEmail.toLowerCase() === body.email ? 'owner' : 'user';
      const inserted = await client.query<{ id: string; role: string }>(
        `insert into users (email, password_hash, role) values ($1, $2, $3) returning id, role`,
        [body.email, passwordHash, role],
      );
      const userId = inserted.rows[0]!.id;
      await client.query(
        `insert into profiles (user_id, display_name, locale) values ($1, $2, $3)`,
        [userId, body.displayName ?? body.email.split('@')[0] ?? 'Creator', body.locale],
      );
      const signupGrant = await getSetting<number>(SETTING_KEYS.signupGrant, 0, client);
      if (signupGrant > 0) {
        await grantCredits(client, {
          userId,
          amount: signupGrant,
          kind: 'grant',
          key: `signup:${userId}`,
          note: 'Signup credits',
        });
      }
      return { id: userId, role };
    });

    const token = await createSession(created.id, { userAgent: req.headers['user-agent'], ip: req.ip });
    setSessionCookie(res, token);
    await recordAudit({
      action: 'auth.register',
      actorUserId: created.id,
      actorRole: created.role,
      entityType: 'user',
      entityId: created.id,
      ip: req.ip,
      userAgent: req.headers['user-agent'],
      requestId: req.requestId,
    });
    res.status(201).json({ ok: true });
  }),
);

const loginSchema = z.object({ email, password: z.string().min(1).max(200) });

authRouter.post(
  '/auth/login',
  rateLimit({ bucket: 'auth:login', limit: 12, windowSeconds: 300 }),
  handler(async (req, res) => {
    const body = parse(loginSchema, req.body, 'credentials');
    const user = await withSystem(async (client) => {
      const result = await client.query<{ id: string; password_hash: string; role: string; status: string }>(
        'select id, password_hash, role, status from users where email = $1 limit 1',
        [body.email],
      );
      return result.rows[0] ?? null;
    });

    const valid = user ? await verifyPassword(body.password, user.password_hash) : false;
    if (!user || !valid) {
      await recordAudit({
        action: 'auth.login',
        outcome: 'denied',
        ip: req.ip,
        userAgent: req.headers['user-agent'],
        requestId: req.requestId,
        metadata: { email: body.email },
      });
      throw unauthorized('INVALID_CREDENTIALS', 'Email or password is incorrect.');
    }
    if (user.status !== 'active') {
      throw forbidden('ACCOUNT_INACTIVE', 'This account is not active. Contact the platform owner.');
    }

    await withSystem((client) => client.query('update users set last_login_at = now() where id = $1', [user.id]));
    const token = await createSession(user.id, { userAgent: req.headers['user-agent'], ip: req.ip });
    setSessionCookie(res, token);
    await recordAudit({
      action: 'auth.login',
      actorUserId: user.id,
      actorRole: user.role,
      entityType: 'user',
      entityId: user.id,
      ip: req.ip,
      userAgent: req.headers['user-agent'],
      requestId: req.requestId,
    });
    res.json({ ok: true });
  }),
);

authRouter.post(
  '/auth/logout',
  authenticate(false),
  handler(async (req, res) => {
    if (req.auth) {
      await revokeSession(req.auth.sessionId);
      await recordAudit({
        action: 'auth.logout',
        actorUserId: req.auth.userId,
        actorRole: req.auth.role,
        requestId: req.requestId,
      });
    }
    clearSessionCookie(res);
    res.json({ ok: true });
  }),
);

authRouter.get(
  '/auth/me',
  authenticate(true),
  handler(async (req, res) => {
    const auth = req.auth!;
    const profile = await withSystem(async (client) => {
      const result = await client.query<{
        display_name: string;
        locale: string;
        timezone: string;
        bio: string | null;
        country: string | null;
        avatar_url: string | null;
      }>('select display_name, locale, timezone, bio, country, avatar_url from profiles where user_id = $1', [
        auth.userId,
      ]);
      return result.rows[0] ?? null;
    });
    res.json({
      user: {
        id: auth.userId,
        email: auth.email,
        role: auth.role,
        isOwner: auth.isOwner,
        displayName: profile?.display_name ?? auth.displayName,
        locale: profile?.locale ?? auth.locale,
        timezone: profile?.timezone ?? 'UTC',
        bio: profile?.bio ?? null,
        country: profile?.country ?? null,
        avatarUrl: profile?.avatar_url ?? null,
      },
    });
  }),
);

const profileSchema = z.object({
  displayName: z.string().trim().min(2).max(80).optional(),
  locale: locale.optional(),
  timezone: z.string().trim().min(2).max(60).optional(),
  bio: z.string().trim().max(500).nullish(),
  country: z.string().trim().max(60).nullish(),
});

authRouter.patch(
  '/auth/profile',
  authenticate(true),
  handler(async (req, res) => {
    const auth = req.auth!;
    const body = parse(profileSchema, req.body, 'profile');
    await withSystem(async (client) => {
      await client.query(
        `update profiles set
           display_name = coalesce($2, display_name),
           locale = coalesce($3, locale),
           timezone = coalesce($4, timezone),
           bio = case when $5::boolean then $6 else bio end,
           country = case when $7::boolean then $8 else country end,
           updated_at = now()
         where user_id = $1`,
        [
          auth.userId,
          body.displayName ?? null,
          body.locale ?? null,
          body.timezone ?? null,
          body.bio !== undefined,
          body.bio ?? null,
          body.country !== undefined,
          body.country ?? null,
        ],
      );
    });
    await recordAudit({
      action: 'profile.update',
      actorUserId: auth.userId,
      actorRole: auth.role,
      entityType: 'profile',
      entityId: auth.userId,
      requestId: req.requestId,
    });
    res.json({ ok: true });
  }),
);

authRouter.post(
  '/auth/password',
  authenticate(true),
  rateLimit({ bucket: 'auth:password', limit: 5, windowSeconds: 900 }),
  handler(async (req, res) => {
    const auth = req.auth!;
    const body = parse(
      z.object({ currentPassword: z.string().min(1).max(200), newPassword: password }),
      req.body,
      'password change',
    );
    const policyError = passwordPolicyError(body.newPassword);
    if (policyError) throw badRequest('WEAK_PASSWORD', policyError);
    const stored = await withSystem(async (client) => {
      const result = await client.query<{ password_hash: string }>('select password_hash from users where id = $1', [
        auth.userId,
      ]);
      return result.rows[0]?.password_hash ?? null;
    });
    if (!stored || !(await verifyPassword(body.currentPassword, stored))) {
      throw unauthorized('INVALID_CREDENTIALS', 'Your current password is incorrect.');
    }
    const nextHash = await hashPassword(body.newPassword);
    await withSystem((client) => client.query('update users set password_hash = $2 where id = $1', [auth.userId, nextHash]));
    await revokeOtherSessions(auth.userId, auth.sessionId);
    await recordAudit({
      action: 'auth.password_change',
      actorUserId: auth.userId,
      actorRole: auth.role,
      requestId: req.requestId,
    });
    res.json({ ok: true });
  }),
);

authRouter.get(
  '/auth/sessions',
  authenticate(true),
  handler(async (req, res) => {
    const auth = req.auth!;
    const rows = await withSystem(async (client) => {
      const result = await client.query<{
        id: string;
        user_agent: string | null;
        ip_address: string | null;
        created_at: Date;
        last_seen_at: Date | null;
      }>(
        `select id, user_agent, ip_address, created_at, last_seen_at
           from sessions where user_id = $1 and revoked_at is null and expires_at > now()
          order by created_at desc`,
        [auth.userId],
      );
      return result.rows;
    });
    res.json({
      sessions: rows.map((row) => ({
        id: row.id,
        current: row.id === auth.sessionId,
        userAgent: row.user_agent,
        ipAddress: row.ip_address,
        createdAt: row.created_at.toISOString(),
        lastSeenAt: row.last_seen_at ? row.last_seen_at.toISOString() : null,
      })),
    });
  }),
);

authRouter.delete(
  '/auth/sessions/:id',
  authenticate(true),
  handler(async (req, res) => {
    const auth = req.auth!;
    const sessionId = parse(z.object({ id: z.string().uuid() }), req.params, 'session id').id;
    const owned = await withSystem(async (client) => {
      const result = await client.query('select id from sessions where id = $1 and user_id = $2', [sessionId, auth.userId]);
      return result.rows.length > 0;
    });
    if (!owned) throw unauthorized('SESSION_NOT_FOUND', 'That session does not belong to you.');
    await revokeSession(sessionId);
    if (sessionId === auth.sessionId) clearSessionCookie(res);
    res.json({ ok: true });
  }),
);
