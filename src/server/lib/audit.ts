/** Append-only audit trail. Audit failures are logged but never break a request. */
import { withSystem } from '../db/pool.js';
import { logger } from './logger.js';

export type AuditOutcome = 'success' | 'denied' | 'failure';

export interface AuditInput {
  action: string;
  actorUserId?: string | null;
  actorRole?: string | null;
  outcome?: AuditOutcome;
  entityType?: string | null;
  entityId?: string | null;
  ip?: string | null;
  userAgent?: string | null;
  requestId?: string | null;
  metadata?: Record<string, unknown>;
}

export async function recordAudit(input: AuditInput): Promise<void> {
  try {
    await withSystem(async (client) => {
      await client.query(
        `insert into audit_logs
           (actor_user_id, actor_role, action, entity_type, entity_id, outcome, ip_address, user_agent, request_id, metadata)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        [
          input.actorUserId ?? null,
          input.actorRole ?? null,
          input.action,
          input.entityType ?? null,
          input.entityId ?? null,
          input.outcome ?? 'success',
          input.ip ?? null,
          input.userAgent ? input.userAgent.slice(0, 400) : null,
          input.requestId ?? null,
          JSON.stringify(input.metadata ?? {}),
        ],
      );
    });
  } catch (error) {
    logger.error('audit.write_failed', { action: input.action, error });
  }
}
