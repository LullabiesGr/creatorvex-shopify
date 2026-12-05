alter table creatorvex.showcase_plays add column if not exists client_hash text;
create index if not exists showcase_plays_attribution_idx on creatorvex.showcase_plays(shop,client_hash,started_at desc) where client_hash is not null;
create table if not exists creatorvex.showcase_purchases (
 shop text not null, order_hash text not null, play_id uuid not null,
 purchased_at timestamptz not null default now(), amount numeric(18,4), currency text,
 primary key(shop,order_hash),
 foreign key(shop,play_id) references creatorvex.showcase_plays(shop,play_id) on delete cascade
);
alter table creatorvex.showcase_purchases enable row level security;
revoke all on creatorvex.showcase_purchases from public,anon,authenticated;
create index if not exists showcase_purchases_play_idx on creatorvex.showcase_purchases(shop,play_id);
