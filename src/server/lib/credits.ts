/**
 * Credit ledger helpers.
 *
 * The ledger is append-only and lives in SQL (see db/migrations/0004) so that
 * balances can never be edited directly, and so reserve → settle/refund is
 * atomic with the job row. The client can never mutate a balance: every write
 * happens inside a server transaction.
 */
import { withUser, type Queryable } from '../db/pool.js';
import { AppError } from '../http/errors.js';

export interface CreditSummary {
  balance: number;
  held: number;
  spent30d: number;
  granted30d: number;
}

export interface LedgerEntry {
  id: string;
  kind: string;
  delta: number;
  refType: string | null;
  refId: string | null;
  note: string | null;
  createdAt: string;
}

export async function creditSummary(userId: string, isOwner: boolean): Promise<CreditSummary> {
  return withUser(userId, isOwner, async (client) => {
    const result = await client.query<{ balance: number; held: number; spent_30d: number; granted_30d: number }>(
      'select balance, held, spent_30d, granted_30d from credit_summary($1)',
      [userId],
    );
    const row = result.rows[0];
    return {
      balance: Number(row?.balance ?? 0),
      held: Number(row?.held ?? 0),
      spent30d: Number(row?.spent_30d ?? 0),
      granted30d: Number(row?.granted_30d ?? 0),
    };
  });
}

export async function listLedger(
  userId: string,
  isOwner: boolean,
  options: { limit: number; offset: number },
): Promise<LedgerEntry[]> {
  return withUser(userId, isOwner, async (client) => {
    const result = await client.query<{
      id: string;
      kind: string;
      delta: number;
      ref_type: string | null;
      ref_id: string | null;
      note: string | null;
      created_at: string;
    }>(
      `select id, kind, delta, ref_type, ref_id, note, created_at
         from credit_ledger
        where user_id = $1
        order by created_at desc
        limit $2 offset $3`,
      [userId, options.limit, options.offset],
    );
    return result.rows.map((row) => ({
      id: row.id,
      kind: row.kind,
      delta: Number(row.delta),
      refType: row.ref_type,
      refId: row.ref_id,
      note: row.note,
      createdAt: new Date(row.created_at).toISOString(),
    }));
  });
}

/** Hold credits for a job. Throws 402 when the balance is insufficient. */
export async function reserveForJob(
  db: Queryable,
  input: { userId: string; jobId: string; amount: number; key: string },
): Promise<number> {
  if (input.amount <= 0) return 0;
  try {
    const result = await db.query<{ balance: number }>('select credit_reserve($1, $2, $3, $4) as balance', [
      input.userId,
      input.jobId,
      input.amount,
      input.key,
    ]);
    return Number(result.rows[0]?.balance ?? 0);
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    if (message.includes('insufficient_credits')) {
      throw new AppError(402, 'INSUFFICIENT_CREDITS', 'You do not have enough credits for this generation.');
    }
    throw error;
  }
}

/** Charge the real cost of a successful job and release the remaining hold. */
export async function settleJob(db: Queryable, input: { jobId: string; actual: number; key: string }): Promise<number> {
  const result = await db.query<{ balance: number }>('select credit_settle($1, $2, $3) as balance', [
    input.jobId,
    input.actual,
    input.key,
  ]);
  return Number(result.rows[0]?.balance ?? 0);
}

/** Release the whole hold for a failed job. */
export async function refundJob(
  db: Queryable,
  input: { jobId: string; key: string; reason?: string },
): Promise<number> {
  const result = await db.query<{ balance: number }>('select credit_refund($1, $2, $3) as balance', [
    input.jobId,
    input.key,
    input.reason ?? null,
  ]);
  return Number(result.rows[0]?.balance ?? 0);
}

/** Owner-only credit adjustment (grant/purchase/adjust). */
export async function grantCredits(
  db: Queryable,
  input: {
    userId: string;
    amount: number;
    kind: 'grant' | 'purchase' | 'adjust';
    key: string;
    note?: string | null;
    createdBy?: string | null;
  },
): Promise<number> {
  const result = await db.query<{ balance: number }>(
    'select credit_grant($1, $2, $3, $4, $5, $6) as balance',
    [input.userId, input.amount, input.kind, input.key, input.note ?? null, input.createdBy ?? null],
  );
  return Number(result.rows[0]?.balance ?? 0);
}
