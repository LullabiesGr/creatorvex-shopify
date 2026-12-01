-- Apply once to a dedicated Supabase Postgres project (SQL editor).
-- No browser grants or exposed REST API. Backend accesses via Postgres only.
create schema if not exists creatorvex;
revoke all on schema creatorvex from public, anon, authenticated;
create table if not exists creatorvex.concept_sets (
 id uuid primary key default gen_random_uuid(),
 shop text not null,
 product jsonb not null,
 concepts jsonb,
 created_at timestamptz not null default now()
);
create index if not exists cv_concepts_shop on creatorvex.concept_sets(shop, created_at desc);
create table if not exists creatorvex.jobs (
 id uuid primary key default gen_random_uuid(),
 shop text not null,
 concept_set_id uuid not null references creatorvex.concept_sets(id) on delete cascade,
 concept_index integer not null check (concept_index between 0 and 3),
 idempotency_key uuid not null,
 status text not null check (status in ('submitting','queued','in_progress','completed','failed','nsfw','canceled','submission_unknown')),
 provider_id text,
 prompt text,
 video_url text,
 error text,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 unique(shop,idempotency_key)
);
create index if not exists cv_jobs_shop on creatorvex.jobs(shop,created_at desc);
alter table creatorvex.concept_sets enable row level security;
alter table creatorvex.jobs enable row level security;
revoke all on all tables in schema creatorvex from public, anon, authenticated;

alter table creatorvex.concept_sets add column if not exists purpose text not null default 'advertising';
alter table creatorvex.jobs add column if not exists model_id text not null default 'seedance25', add column if not exists duration integer not null default 5, add column if not exists aspect_ratio text not null default '9:16', add column if not exists resolution text not null default '720p', add column if not exists publish_status text not null default 'not_published', add column if not exists shopify_file_id text, add column if not exists publish_error text;

-- Apply before deploying the credit-wallet code.
create table if not exists creatorvex.shop_accounts (
 shop text primary key,
 shopify_id text not null,
 store_name text,
 email text,
 credits integer not null default 10 check (credits >= 0),
 created_at timestamptz not null default now(),
 last_seen_at timestamptz not null default now(),
 uninstalled_at timestamptz
);
create table if not exists creatorvex.credit_ledger (
 id bigint generated always as identity primary key,
 shop text not null references creatorvex.shop_accounts(shop) on delete cascade,
 job_id uuid,
 kind text not null check (kind in ('welcome','generation','refund')),
 delta integer not null check (delta <> 0),
 created_at timestamptz not null default now(),
 check ((kind = 'welcome' and job_id is null and delta > 0) or (kind = 'generation' and job_id is not null and delta < 0) or (kind = 'refund' and job_id is not null and delta > 0))
);
create unique index if not exists cv_credit_welcome on creatorvex.credit_ledger(shop) where kind='welcome';
create unique index if not exists cv_credit_job on creatorvex.credit_ledger(shop,job_id,kind) where job_id is not null;
create unique index if not exists cv_shopify_account_id on creatorvex.shop_accounts(shopify_id);
alter table creatorvex.shop_accounts enable row level security;
alter table creatorvex.credit_ledger enable row level security;
revoke all on creatorvex.shop_accounts,creatorvex.credit_ledger from public,anon,authenticated;
revoke all on sequence creatorvex.credit_ledger_id_seq from public,anon,authenticated;

create table if not exists creatorvex.billing_sessions (
 shop text primary key references creatorvex.shop_accounts(shop) on delete cascade,
 token_ciphertext text not null,
 expires_at timestamptz not null,
 refresh_expires_at timestamptz not null,
 updated_at timestamptz not null default now()
);
create table if not exists creatorvex.billing_checkouts (
 id uuid primary key default gen_random_uuid(),
 shop text not null references creatorvex.shop_accounts(shop) on delete cascade,
 kind text not null check (kind in ('pro','credits')),
 credits integer not null default 0,
 amount_cents integer not null check (amount_cents > 0),
 test boolean not null,
 charge_id text unique,
 confirmation_ciphertext text,
 status text not null default 'creating' check(status in ('creating','pending','active','credited','declined','expired','canceled','unknown')),
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 check ((kind='pro' and credits=0 and amount_cents=699) or (kind='credits' and credits between 10 and 1000 and amount_cents=credits*20))
);
create index if not exists cv_billing_checkouts_shop on creatorvex.billing_checkouts(shop,created_at desc);
alter table creatorvex.billing_sessions enable row level security;
alter table creatorvex.billing_checkouts enable row level security;
revoke all on creatorvex.billing_sessions,creatorvex.billing_checkouts from public,anon,authenticated;
