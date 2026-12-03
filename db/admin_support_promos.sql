create table if not exists creatorvex.billing_promos (
 code text primary key check(code ~ '^[A-Z0-9][A-Z0-9_-]{2,31}$'),
 kind text not null check(kind in ('pro','credits','both')),
 percent_off integer not null check(percent_off between 1 and 90),
 cycles integer not null default 1 check(cycles between 1 and 12),
 max_uses integer check(max_uses between 1 and 100000),
 expires_at timestamptz, active boolean not null default true,
 created_at timestamptz not null default now()
);
alter table creatorvex.billing_checkouts add column if not exists promo_code text references creatorvex.billing_promos(code);
alter table creatorvex.billing_checkouts add column if not exists discount_cents integer not null default 0 check(discount_cents>=0);
alter table creatorvex.billing_checkouts add column if not exists promo_cycles integer not null default 0 check(promo_cycles between 0 and 12);
alter table creatorvex.billing_checkouts drop constraint if exists billing_checkouts_check;
alter table creatorvex.billing_checkouts add constraint billing_checkouts_price_check check(
 ((kind='pro' and credits=0 and amount_cents+discount_cents in (699,1499)) or
 (kind='credits' and credits between 10 and 1000 and amount_cents+discount_cents=credits*20))
 and ((promo_code is null and discount_cents=0 and promo_cycles=0) or
 (promo_code is not null and discount_cents>0 and ((kind='pro' and promo_cycles between 1 and 12) or (kind='credits' and promo_cycles=0))))
);
create index if not exists cv_promo_checkout on creatorvex.billing_checkouts(promo_code,shop,status) where promo_code is not null;
create table if not exists creatorvex.support_threads (
 shop text primary key references creatorvex.shop_accounts(shop) on delete cascade,
 status text not null default 'open' check(status in ('open','closed')),
 updated_at timestamptz not null default now(),
 merchant_read_at timestamptz not null default '-infinity',
 admin_read_at timestamptz not null default '-infinity'
);
create table if not exists creatorvex.support_messages (
 id uuid primary key default gen_random_uuid(),
 shop text not null references creatorvex.support_threads(shop) on delete cascade,
 sender text not null check(sender in ('merchant','admin')),
 body text not null check(length(body) between 1 and 3000),
 created_at timestamptz not null default now()
);
create index if not exists cv_support_messages on creatorvex.support_messages(shop,created_at desc,id);
alter table creatorvex.billing_promos enable row level security;
alter table creatorvex.support_threads enable row level security;
alter table creatorvex.support_messages enable row level security;
revoke all on creatorvex.billing_promos,creatorvex.support_threads,creatorvex.support_messages from public,anon,authenticated;
