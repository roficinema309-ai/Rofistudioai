-- 0004_credit_functions.sql
-- Credit ledger operations.
--
-- Every credit mutation is a single transactional function:
--   reserve -> the user's balance is held before work starts
--   settle  -> the hold is replaced by the real cost (delta = reserved - actual)
--   refund  -> the hold is returned when the provider fails
--
-- Idempotency is enforced by unique keys on credit_ledger and by per-user
-- advisory locks, so a retried request can never deduct twice.

create or replace function credit_balance(p_user_id uuid)
returns integer language sql stable as $$
  select coalesce(sum(delta), 0)::int from credit_ledger where user_id = p_user_id
$$;

create or replace function credit_has_entry(p_key text)
returns boolean language sql stable as $$
  select exists (select 1 from credit_ledger where idempotency_key = p_key)
$$;

-- ---------------------------------------------------------------------------
-- reserve
-- ---------------------------------------------------------------------------
create or replace function credit_reserve(
  p_user_id uuid,
  p_job_id uuid,
  p_amount integer,
  p_key text
) returns integer language plpgsql as $$
declare
  v_balance integer;
begin
  if p_amount < 0 then
    raise exception 'invalid_amount' using detail = 'reserve amount must be >= 0';
  end if;

  perform pg_advisory_xact_lock(hashtext('credit:' || p_user_id::text));

  if credit_has_entry(p_key) then
    return credit_balance(p_user_id);
  end if;

  select coalesce(sum(delta), 0)::int into v_balance from credit_ledger where user_id = p_user_id;

  if p_amount = 0 then
    update generation_jobs set reserved_credits = 0 where id = p_job_id;
    return v_balance;
  end if;

  if v_balance < p_amount then
    raise exception 'insufficient_credits'
      using detail = format('balance=%s required=%s', v_balance, p_amount);
  end if;

  insert into credit_ledger (user_id, kind, delta, ref_type, ref_id, idempotency_key, note)
  values (p_user_id, 'reserve', -p_amount, 'job', p_job_id, p_key, 'Reserved for generation job');

  update generation_jobs set reserved_credits = p_amount where id = p_job_id;

  return v_balance - p_amount;
end;
$$;

-- ---------------------------------------------------------------------------
-- settle (success path)
-- ---------------------------------------------------------------------------
create or replace function credit_settle(
  p_job_id uuid,
  p_actual integer,
  p_key text
) returns integer language plpgsql as $$
declare
  v_user uuid;
  v_reserved integer;
  v_delta integer;
  v_balance integer;
begin
  select user_id, reserved_credits into v_user, v_reserved
    from generation_jobs where id = p_job_id for update;

  if v_user is null then
    raise exception 'job_not_found' using detail = p_job_id::text;
  end if;
  if p_actual < 0 then
    raise exception 'invalid_amount' using detail = 'settled cost must be >= 0';
  end if;

  perform pg_advisory_xact_lock(hashtext('credit:' || v_user::text));

  if exists (select 1 from credit_ledger where ref_type = 'job' and ref_id = p_job_id and kind = 'settle') then
    return credit_balance(v_user);
  end if;

  v_delta := v_reserved - p_actual;

  insert into credit_ledger (user_id, kind, delta, ref_type, ref_id, idempotency_key, note)
  values (v_user, 'settle', v_delta, 'job', p_job_id, p_key,
          format('Settled generation cost (%s credits)', p_actual));

  update generation_jobs
     set settled_credits = p_actual,
         reserved_credits = 0,
         cost_credits = p_actual
   where id = p_job_id;

  return credit_balance(v_user);
end;
$$;

-- ---------------------------------------------------------------------------
-- refund (failure / cancellation path)
-- ---------------------------------------------------------------------------
create or replace function credit_refund(
  p_job_id uuid,
  p_key text,
  p_reason text default null
) returns integer language plpgsql as $$
declare
  v_user uuid;
  v_reserved integer;
begin
  select user_id, reserved_credits into v_user, v_reserved
    from generation_jobs where id = p_job_id for update;

  if v_user is null then
    raise exception 'job_not_found' using detail = p_job_id::text;
  end if;

  perform pg_advisory_xact_lock(hashtext('credit:' || v_user::text));

  if exists (select 1 from credit_ledger where ref_type = 'job' and ref_id = p_job_id and kind = 'refund') then
    return credit_balance(v_user);
  end if;

  if v_reserved > 0 then
    insert into credit_ledger (user_id, kind, delta, ref_type, ref_id, idempotency_key, note)
    values (v_user, 'refund', v_reserved, 'job', p_job_id, p_key,
            coalesce(p_reason, 'Refunded reservation'));
  end if;

  update generation_jobs set reserved_credits = 0 where id = p_job_id;

  return credit_balance(v_user);
end;
$$;

-- ---------------------------------------------------------------------------
-- grant / adjustment (signup credits, purchases, owner adjustments)
-- ---------------------------------------------------------------------------
create or replace function credit_grant(
  p_user_id uuid,
  p_amount integer,
  p_kind text,
  p_key text,
  p_note text default null,
  p_created_by uuid default null,
  p_metadata jsonb default '{}'::jsonb
) returns integer language plpgsql as $$
begin
  if p_kind not in ('grant', 'purchase', 'adjust', 'expire') then
    raise exception 'invalid_kind' using detail = p_kind;
  end if;
  if p_amount = 0 then
    raise exception 'invalid_amount' using detail = 'amount must not be zero';
  end if;

  perform pg_advisory_xact_lock(hashtext('credit:' || p_user_id::text));

  if credit_has_entry(p_key) then
    return credit_balance(p_user_id);
  end if;

  insert into credit_ledger (user_id, kind, delta, ref_type, idempotency_key, note, created_by, metadata)
  values (p_user_id, p_kind, p_amount, 'manual', p_key, p_note, p_created_by, p_metadata);

  return credit_balance(p_user_id);
end;
$$;

-- ---------------------------------------------------------------------------
-- queue claim: one row at a time, never handed to two workers
-- ---------------------------------------------------------------------------
create or replace function job_claim()
returns setof generation_jobs language plpgsql as $$
declare
  v_row generation_jobs;
begin
  update generation_jobs j
     set status = 'running',
         attempts = j.attempts + 1,
         started_at = coalesce(j.started_at, now()),
         updated_at = now()
   where j.id = (
     select id from generation_jobs
      where status = 'queued'
      order by created_at
      limit 1
      for update skip locked
   )
  returning * into v_row;

  if v_row.id is null then
    return;
  end if;
  return next v_row;
end;
$$;

-- ---------------------------------------------------------------------------
-- usage summary for dashboards
-- ---------------------------------------------------------------------------
create or replace function credit_summary(p_user_id uuid)
returns table (balance integer, held integer, spent_30d integer, granted_30d integer)
language sql stable as $$
  select
    -- all-time balance
    coalesce((select sum(delta) from credit_ledger where user_id = p_user_id), 0)::int as balance,
    -- credits currently held by queued/running jobs
    coalesce((select sum(reserved_credits) from generation_jobs
               where user_id = p_user_id and status in ('queued', 'running')), 0)::int as held,
    -- last 30 days
    coalesce((select -sum(delta) from credit_ledger
               where user_id = p_user_id and kind = 'settle' and delta < 0
                 and created_at > now() - interval '30 days'), 0)::int as spent_30d,
    coalesce((select sum(delta) from credit_ledger
               where user_id = p_user_id and kind in ('grant', 'purchase', 'adjust') and delta > 0
                 and created_at > now() - interval '30 days'), 0)::int as granted_30d;
$$;
