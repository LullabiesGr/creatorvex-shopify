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
