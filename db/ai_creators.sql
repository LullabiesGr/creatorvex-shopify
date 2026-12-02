create table if not exists creatorvex.ai_creators (
 id uuid primary key default gen_random_uuid(),
 shop text references creatorvex.shop_accounts(shop) on delete cascade,
 name text not null check(length(name) between 1 and 80),
 prompt text not null default '' check(length(prompt)<=4000),
 gender text, age integer check(age between 18 and 100),
 image_url text, storage_path text,
 image_bytes bytea check(octet_length(image_bytes) between 12 and 10485760),
 image_mime text check(image_mime in ('image/jpeg','image/png','image/webp')),
 is_default boolean not null default false,
 status text not null default 'submitting' check(status in ('submitting','queued','in_progress','completed','failed','submission_unknown')),
 provider_job_id text unique, idempotency_key uuid,
 credits_charged integer not null default 0 check(credits_charged between 0 and 1),
 error_message text, created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 check ((is_default and shop is null and credits_charged=0 and idempotency_key is null) or (not is_default and shop is not null and idempotency_key is not null)),
 check (status<>'completed' or (image_bytes is not null and image_mime is not null)),
 unique(shop,idempotency_key)
);
create index if not exists cv_creators_shop on creatorvex.ai_creators(shop,created_at desc);
create index if not exists cv_creators_pending on creatorvex.ai_creators(updated_at) where status in ('submitting','queued','in_progress');
alter table creatorvex.ai_creators enable row level security;
revoke all on creatorvex.ai_creators from public,anon,authenticated;
alter table creatorvex.ai_creators add column if not exists deleted_at timestamptz;
