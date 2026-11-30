-- 0001_schema.sql
-- ROFI CINEMA AI - core schema.
-- Conventions:
--   * uuid primary keys generated in-database (gen_random_uuid, PG13+ core).
--   * every user-owned table carries user_id so row level security can scope it.
--   * credit_ledger is append-only; balances are derived, never stored on users.
--   * timestamps are timestamptz in UTC.

-- ---------------------------------------------------------------------------
-- helpers
-- ---------------------------------------------------------------------------
create or replace function set_updated_at() returns trigger
language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- identity
-- ---------------------------------------------------------------------------
create table if not exists users (
  id uuid primary key default gen_random_uuid(),
  email text not null,
  password_hash text not null,
  role text not null default 'user' check (role in ('user', 'owner')),
  status text not null default 'active' check (status in ('active', 'suspended', 'deleted')),
  email_verified_at timestamptz,
  last_login_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists users_email_unique on users (lower(email));
create index if not exists users_role_idx on users (role);

create table if not exists profiles (
  user_id uuid primary key references users(id) on delete cascade,
  display_name text not null default '',
  locale text not null default 'ar' check (locale in ('ar', 'en')),
  avatar_url text,
  country text,
  timezone text not null default 'UTC',
  bio text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Opaque session tokens: only the sha256 hash is stored.
create table if not exists sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  token_hash text not null unique,
  user_agent text,
  ip_address text,
  expires_at timestamptz not null,
  revoked_at timestamptz,
  last_seen_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);
create index if not exists sessions_user_idx on sessions (user_id);
create index if not exists sessions_expiry_idx on sessions (expires_at);

-- ---------------------------------------------------------------------------
-- billing catalogue
-- ---------------------------------------------------------------------------
create table if not exists plans (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  name_ar text not null,
  name_en text not null,
  description_ar text,
  description_en text,
  price_cents integer not null default 0 check (price_cents >= 0),
  currency text not null default 'USD',
  monthly_credits integer not null default 0 check (monthly_credits >= 0),
  max_projects integer,
  max_episodes_per_project integer,
  max_video_seconds integer,
  features jsonb not null default '{}'::jsonb,
  is_active boolean not null default true,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  plan_id uuid not null references plans(id) on delete restrict,
  status text not null check (status in ('active', 'trialing', 'past_due', 'canceled', 'expired')),
  provider text,
  provider_subscription_id text,
  current_period_start timestamptz,
  current_period_end timestamptz,
  cancel_at_period_end boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists subscriptions_user_idx on subscriptions (user_id);
create unique index if not exists subscriptions_provider_unique
  on subscriptions (provider, provider_subscription_id)
  where provider_subscription_id is not null;

create table if not exists invoices (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  subscription_id uuid references subscriptions(id) on delete set null,
  number text unique,
  amount_cents integer not null default 0 check (amount_cents >= 0),
  currency text not null default 'USD',
  status text not null default 'draft' check (status in ('draft', 'open', 'paid', 'void', 'uncollectible')),
  provider text,
  provider_invoice_id text,
  hosted_invoice_url text,
  paid_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists invoices_user_idx on invoices (user_id, created_at desc);
create unique index if not exists invoices_provider_unique
  on invoices (provider, provider_invoice_id)
  where provider_invoice_id is not null;

-- ---------------------------------------------------------------------------
-- production hierarchy: project -> episode -> scene -> shot
-- ---------------------------------------------------------------------------
create table if not exists projects (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  title text not null,
  description text,
  kind text not null default 'film'
    check (kind in ('film', 'series', 'ad', 'image', 'video', 'audio', 'custom')),
  ad_category text,
  language text not null default 'ar' check (language in ('ar', 'en')),
  aspect_ratio text not null default '16:9',
  target_duration_seconds integer check (target_duration_seconds is null or target_duration_seconds > 0),
  status text not null default 'draft'
    check (status in ('draft', 'in_progress', 'review', 'completed', 'archived')),
  cover_asset_id uuid,
  settings jsonb not null default '{}'::jsonb,
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists projects_user_idx on projects (user_id, created_at desc);
create index if not exists projects_user_live_idx on projects (user_id) where deleted_at is null;

create table if not exists episodes (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade,
  episode_number integer not null default 1 check (episode_number > 0),
  title text not null,
  synopsis text,
  target_duration_seconds integer check (target_duration_seconds is null or target_duration_seconds > 0),
  status text not null default 'draft'
    check (status in ('draft', 'in_progress', 'review', 'completed', 'archived')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (project_id, episode_number)
);
create index if not exists episodes_project_idx on episodes (project_id, episode_number);
create index if not exists episodes_user_idx on episodes (user_id);

create table if not exists scenes (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id) on delete cascade,
  episode_id uuid references episodes(id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade,
  scene_number integer not null default 1 check (scene_number > 0),
  title text,
  description text,
  location text,
  time_of_day text,
  mood text,
  visual_direction text,
  duration_seconds integer check (duration_seconds is null or duration_seconds > 0),
  status text not null default 'draft'
    check (status in ('draft', 'in_progress', 'ready', 'archived')),
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists scenes_episode_idx on scenes (episode_id, scene_number);
create index if not exists scenes_project_idx on scenes (project_id);
create index if not exists scenes_user_idx on scenes (user_id);

create table if not exists shots (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id) on delete cascade,
  episode_id uuid references episodes(id) on delete cascade,
  scene_id uuid references scenes(id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade,
  shot_number integer not null default 1 check (shot_number > 0),
  description text,
  camera_angle text,
  camera_movement text,
  lens text,
  duration_seconds numeric(10, 2) check (duration_seconds is null or duration_seconds > 0),
  dialogue text,
  notes text,
  status text not null default 'draft'
    check (status in ('draft', 'storyboarded', 'queued', 'generating', 'ready', 'failed', 'approved')),
  storyboard_asset_id uuid,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists shots_scene_idx on shots (scene_id, shot_number);
create index if not exists shots_project_idx on shots (project_id);
create index if not exists shots_user_idx on shots (user_id);

create table if not exists storyboards (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id) on delete cascade,
  episode_id uuid references episodes(id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade,
  title text,
  status text not null default 'draft'
    check (status in ('draft', 'in_review', 'approved', 'archived')),
  shots_snapshot jsonb not null default '[]'::jsonb,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists storyboards_project_idx on storyboards (project_id);
create index if not exists storyboards_user_idx on storyboards (user_id);

-- ---------------------------------------------------------------------------
-- media
-- ---------------------------------------------------------------------------
create table if not exists assets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  project_id uuid references projects(id) on delete set null,
  kind text not null check (kind in ('image', 'video', 'audio', 'document', 'render', 'other')),
  source text not null default 'upload' check (source in ('upload', 'generation', 'render')),
  storage_driver text,
  storage_key text,
  mime_type text,
  byte_size bigint check (byte_size is null or byte_size >= 0),
  width integer,
  height integer,
  duration_seconds numeric(10, 2),
  checksum text,
  status text not null default 'pending'
    check (status in ('pending', 'ready', 'failed', 'deleted')),
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists assets_user_idx on assets (user_id, created_at desc);
create index if not exists assets_project_idx on assets (project_id);
create index if not exists assets_kind_idx on assets (user_id, kind);

-- ---------------------------------------------------------------------------
-- character bible
-- ---------------------------------------------------------------------------
create table if not exists characters (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  project_id uuid references projects(id) on delete cascade,
  name text not null,
  role text,
  identity text,
  age_description text,
  appearance text,
  wardrobe text,
  personality text,
  voice_assignment text,
  continuity_notes text,
  attributes jsonb not null default '{}'::jsonb,
  reference_prompt text,
  seed text,
  is_locked boolean not null default false,
  primary_asset_id uuid references assets(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists characters_user_idx on characters (user_id, created_at desc);
create index if not exists characters_project_idx on characters (project_id);

create table if not exists character_assets (
  id uuid primary key default gen_random_uuid(),
  character_id uuid not null references characters(id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade,
  asset_id uuid references assets(id) on delete set null,
  kind text not null default 'reference'
    check (kind in ('reference', 'wardrobe', 'expression', 'voice')),
  label text,
  is_canonical boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists character_assets_character_idx on character_assets (character_id);
create index if not exists character_assets_user_idx on character_assets (user_id);

-- ---------------------------------------------------------------------------
-- provider + model registry (owner controlled)
-- ---------------------------------------------------------------------------
create table if not exists provider_config (
  id uuid primary key default gen_random_uuid(),
  provider_key text not null unique,
  display_name text not null,
  category text not null check (category in ('llm', 'image', 'video', 'audio')),
  adapter text not null,
  base_url text,
  credentials_encrypted text,
  credential_env_var text,
  is_enabled boolean not null default false,
  config jsonb not null default '{}'::jsonb,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists model_registry (
  id uuid primary key default gen_random_uuid(),
  provider_key text not null references provider_config(provider_key) on delete cascade,
  model_id text not null,
  display_name text not null,
  capability text not null check (capability in ('text', 'image', 'video', 'audio')),
  min_duration_seconds integer,
  max_duration_seconds integer,
  supported_durations integer[] not null default '{}'::integer[],
  supports_reference_images boolean not null default false,
  supports_image_to_video boolean not null default false,
  credit_cost integer not null default 0 check (credit_cost >= 0),
  is_enabled boolean not null default true,
  config jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (provider_key, model_id)
);
create index if not exists model_registry_capability_idx on model_registry (capability, is_enabled);

create table if not exists system_settings (
  key text primary key,
  value jsonb not null,
  updated_by uuid references users(id) on delete set null,
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- generation jobs + credit ledger
-- ---------------------------------------------------------------------------
create table if not exists generation_jobs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  project_id uuid references projects(id) on delete set null,
  shot_id uuid references shots(id) on delete set null,
  kind text not null check (kind in ('text', 'image', 'video', 'audio', 'render')),
  provider_key text,
  model_id text,
  status text not null default 'queued'
    check (status in ('queued', 'running', 'succeeded', 'failed', 'canceled')),
  input jsonb not null default '{}'::jsonb,
  output jsonb,
  error_code text,
  error_message text,
  cost_credits integer not null default 0 check (cost_credits >= 0),
  reserved_credits integer not null default 0 check (reserved_credits >= 0),
  settled_credits integer,
  provider_job_id text,
  attempts integer not null default 0,
  max_attempts integer not null default 1 check (max_attempts > 0),
  idempotency_key text,
  created_at timestamptz not null default now(),
  started_at timestamptz,
  finished_at timestamptz,
  updated_at timestamptz not null default now()
);
create unique index if not exists generation_jobs_idempotency_unique
  on generation_jobs (user_id, idempotency_key)
  where idempotency_key is not null;
create index if not exists generation_jobs_queue_idx on generation_jobs (status, created_at);
create index if not exists generation_jobs_user_idx on generation_jobs (user_id, created_at desc);

create table if not exists credit_ledger (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  kind text not null
    check (kind in ('grant', 'purchase', 'reserve', 'settle', 'refund', 'adjust', 'expire')),
  delta integer not null,
  ref_type text,
  ref_id uuid,
  idempotency_key text not null unique,
  note text,
  created_by uuid references users(id) on delete set null,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  constraint credit_ledger_sign check (
    (kind in ('grant', 'purchase', 'refund', 'adjust') and delta <> 0)
    or (kind = 'reserve' and delta < 0)
    or (kind = 'expire' and delta < 0)
    or (kind = 'settle')
  )
);
create index if not exists credit_ledger_user_idx on credit_ledger (user_id, created_at desc);
create unique index if not exists credit_ledger_one_reserve_per_job
  on credit_ledger (ref_id) where kind = 'reserve' and ref_type = 'job';
create unique index if not exists credit_ledger_one_settle_per_job
  on credit_ledger (ref_id) where kind = 'settle' and ref_type = 'job';
create unique index if not exists credit_ledger_one_refund_per_job
  on credit_ledger (ref_id) where kind = 'refund' and ref_type = 'job';

-- The ledger is append-only: no updates, no deletes, ever.
create or replace function credit_ledger_immutable() returns trigger
language plpgsql as $$
begin
  raise exception 'credit_ledger_append_only' using
    hint = 'Credit history cannot be modified. Insert a compensating entry instead.';
end;
$$;
drop trigger if exists credit_ledger_no_update on credit_ledger;
create trigger credit_ledger_no_update
  before update or delete on credit_ledger
  for each row execute function credit_ledger_immutable();

-- ---------------------------------------------------------------------------
-- editing
-- ---------------------------------------------------------------------------
create table if not exists timelines (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id) on delete cascade,
  episode_id uuid references episodes(id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade,
  title text,
  status text not null default 'draft'
    check (status in ('draft', 'in_progress', 'rendered', 'archived')),
  fps integer not null default 24 check (fps between 1 and 120),
  aspect_ratio text not null default '16:9',
  duration_seconds numeric(10, 2) not null default 0,
  settings jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists timelines_project_idx on timelines (project_id);
create index if not exists timelines_user_idx on timelines (user_id);

create table if not exists timeline_clips (
  id uuid primary key default gen_random_uuid(),
  timeline_id uuid not null references timelines(id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade,
  track text not null default 'video' check (track in ('video', 'audio', 'voice', 'overlay')),
  asset_id uuid references assets(id) on delete set null,
  shot_id uuid references shots(id) on delete set null,
  position_seconds numeric(10, 2) not null default 0 check (position_seconds >= 0),
  duration_seconds numeric(10, 2) not null default 0 check (duration_seconds >= 0),
  in_point_seconds numeric(10, 2) not null default 0,
  out_point_seconds numeric(10, 2),
  order_index integer not null default 0,
  transitions jsonb not null default '{}'::jsonb,
  effects jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists timeline_clips_timeline_idx on timeline_clips (timeline_id, track, order_index);
create index if not exists timeline_clips_user_idx on timeline_clips (user_id);

create table if not exists renders (
  id uuid primary key default gen_random_uuid(),
  timeline_id uuid not null references timelines(id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade,
  job_id uuid references generation_jobs(id) on delete set null,
  status text not null default 'queued'
    check (status in ('queued', 'running', 'succeeded', 'failed', 'canceled')),
  output_asset_id uuid references assets(id) on delete set null,
  settings jsonb not null default '{}'::jsonb,
  error_message text,
  created_at timestamptz not null default now(),
  started_at timestamptz,
  finished_at timestamptz
);
create index if not exists renders_timeline_idx on renders (timeline_id, created_at desc);
create index if not exists renders_user_idx on renders (user_id);

-- ---------------------------------------------------------------------------
-- platform operations
-- ---------------------------------------------------------------------------
create table if not exists audit_logs (
  id uuid primary key default gen_random_uuid(),
  actor_user_id uuid references users(id) on delete set null,
  actor_role text,
  action text not null,
  entity_type text,
  entity_id text,
  outcome text not null default 'success' check (outcome in ('success', 'denied', 'failure')),
  ip_address text,
  user_agent text,
  request_id text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists audit_logs_created_idx on audit_logs (created_at desc);
create index if not exists audit_logs_actor_idx on audit_logs (actor_user_id, created_at desc);
create index if not exists audit_logs_action_idx on audit_logs (action, created_at desc);

-- Fixed-window counters. Keyed by hashed subject so raw IPs are not required.
create table if not exists rate_limits (
  bucket_key text not null,
  window_start timestamptz not null,
  counter integer not null default 0,
  primary key (bucket_key, window_start)
);

-- ---------------------------------------------------------------------------
-- updated_at triggers
-- ---------------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array[
    'users', 'profiles', 'plans', 'subscriptions', 'projects', 'episodes', 'scenes',
    'shots', 'storyboards', 'assets', 'characters', 'provider_config', 'model_registry',
    'generation_jobs', 'timelines', 'timeline_clips'
  ] loop
    execute format('drop trigger if exists %I on %I', t || '_set_updated_at', t);
    execute format(
      'create trigger %I before update on %I for each row execute function set_updated_at()',
      t || '_set_updated_at', t
    );
  end loop;
end;
$$;
