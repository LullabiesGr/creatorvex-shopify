create table if not exists creatorvex.inspiration_videos (
 id uuid primary key default gen_random_uuid(),
 shop text not null references creatorvex.shop_accounts(shop) on delete cascade,
 title text not null check(length(title) between 1 and 80),
 category text not null check(category in ('ugc','advertising','showcase')),
 active boolean not null default false,
 position integer not null check(position between 0 and 1000000),
 source_job_id uuid,
 video_bytes bytea not null check(octet_length(video_bytes) between 12 and 15728640),
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 unique(shop,source_job_id)
);
create index if not exists cv_inspiration_order on creatorvex.inspiration_videos(shop,active,position,created_at,id);
alter table creatorvex.inspiration_videos enable row level security;
revoke all on creatorvex.inspiration_videos from public,anon,authenticated;
