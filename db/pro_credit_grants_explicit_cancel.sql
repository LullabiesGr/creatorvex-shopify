-- Preserve all grant and ledger history; distinguish explicit cancellations without prorated refunds.
alter table creatorvex.pro_credit_grants add column if not exists non_prorated_cancelled_at timestamptz;
