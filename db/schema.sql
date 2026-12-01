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
