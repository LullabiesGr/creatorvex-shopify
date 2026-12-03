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
 check ((kind='pro' and credits=0 and amount_cents in (699,1499)) or (kind='credits' and credits between 10 and 1000 and amount_cents=credits*20))
);
create index if not exists cv_billing_checkouts_shop on creatorvex.billing_checkouts(shop,created_at desc);
alter table creatorvex.billing_sessions enable row level security;
alter table creatorvex.billing_checkouts enable row level security;
revoke all on creatorvex.billing_sessions,creatorvex.billing_checkouts from public,anon,authenticated;
