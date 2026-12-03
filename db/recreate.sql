alter table creatorvex.credit_ledger drop constraint credit_ledger_kind_check, drop constraint credit_ledger_check,
 add constraint credit_ledger_kind_check check (kind in ('welcome','generation','refund','community_reward')),
 add constraint credit_ledger_check check (
 (kind='welcome' and job_id is null and delta>0) or
 (kind='generation' and job_id is not null and delta<0) or
 (kind in ('refund','community_reward') and job_id is not null and delta>0));
create table creatorvex.recreate_videos (
 id uuid primary key default gen_random_uuid(),
 shop text not null references creatorvex.shop_accounts on delete cascade,
 kind text not null check(kind in ('featured','community','private')),
 status text not null check(status in ('private','pending','published','disabled','rejected','withdrawn','deleted')),
 title text not null, category text not null, direction text not null default '',
 source_job_id uuid unique references creatorvex.jobs on delete cascade,
 consent_at timestamptz, rewarded integer not null default 0,
 digest text not null, media bytea, seconds numeric not null check(seconds>0),
 position integer not null default 0, created_at timestamptz not null default now(),
 check(kind<>'community' or (source_job_id is not null and consent_at is not null)),
 check((kind='private')=(status='private'))
);
create unique index recreate_library_digest on creatorvex.recreate_videos(digest) where kind<>'private';
create index recreate_video_owner on creatorvex.recreate_videos(shop);
create table creatorvex.recreate_usage (
 job_id uuid primary key references creatorvex.jobs on delete cascade,
 video_id uuid not null references creatorvex.recreate_videos on delete cascade,
 shop text not null references creatorvex.shop_accounts on delete cascade,
 created_at timestamptz not null default now()
);
create index recreate_usage_reference on creatorvex.recreate_usage(video_id,shop,created_at);
alter table creatorvex.recreate_videos enable row level security;
alter table creatorvex.recreate_usage enable row level security;
revoke all on creatorvex.recreate_videos,creatorvex.recreate_usage from public,anon,authenticated;
