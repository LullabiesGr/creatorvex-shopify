create table if not exists creatorvex.scene_previews (
 id uuid primary key default gen_random_uuid(), shop text not null references creatorvex.shop_accounts(shop) on delete cascade,
 concept_set_id uuid not null references creatorvex.concept_sets(id) on delete cascade,
 concept_index integer not null check(concept_index between 0 and 3), idempotency_key uuid not null,
 direction text not null default '' check(length(direction)<=500), status text not null check(status in ('processing','completed','failed')),
 image_bytes bytea check(octet_length(image_bytes) between 12 and 5242880), error_message text,
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 unique(shop,idempotency_key), check(status<>'completed' or image_bytes is not null)
);
create index if not exists cv_previews_shop on creatorvex.scene_previews(shop,concept_set_id,created_at desc);
create index if not exists cv_previews_pending on creatorvex.scene_previews(updated_at) where status='processing';
alter table creatorvex.scene_previews enable row level security;
revoke all on creatorvex.scene_previews from public,anon,authenticated;
create table if not exists creatorvex.showcase_plays (
 shop text not null references creatorvex.shop_accounts(shop) on delete cascade,
 play_id uuid not null, product_id text not null, file_id text not null,
 started_at timestamptz not null default now(), completed_at timestamptz, cart_added_at timestamptz,
 primary key(shop,play_id)
);
create index if not exists cv_plays_shop_time on creatorvex.showcase_plays(shop,started_at desc);
alter table creatorvex.showcase_plays enable row level security;
revoke all on creatorvex.showcase_plays from public,anon,authenticated;
