create table if not exists creatorvex.pro_credit_grants (
 id uuid primary key default gen_random_uuid(),
 shop text not null references creatorvex.shop_accounts(shop) on delete cascade,
 subscription_id text not null,
 period_start timestamptz not null,
 period_end timestamptz not null,
 remaining integer not null default 100 check(remaining between 0 and 100),
 revoked_at timestamptz,
 created_at timestamptz not null default now(),
 check(period_start < period_end),
 unique(shop,subscription_id,period_end)
);
create index if not exists cv_pro_credits_shop_period on creatorvex.pro_credit_grants(shop,period_end desc);
alter table creatorvex.pro_credit_grants enable row level security;
revoke all on creatorvex.pro_credit_grants from public,anon,authenticated;
alter table creatorvex.credit_ledger add column if not exists pro_grant_id uuid references creatorvex.pro_credit_grants(id) on delete cascade;
alter table creatorvex.credit_ledger add column if not exists pro_credits integer not null default 0 check(pro_credits>=0 and pro_credits<=abs(delta) and (pro_credits=0 or pro_grant_id is not null));
