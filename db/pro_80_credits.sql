alter table creatorvex.pro_credit_grants add column if not exists allocated_credits integer not null default 100 check(allocated_credits in (80,100));
alter table creatorvex.pro_credit_grants alter column allocated_credits set default 80;
alter table creatorvex.pro_credit_grants alter column remaining set default 80;
alter table creatorvex.pro_credit_grants add constraint cv_pro_grant_allocation check(remaining<=allocated_credits);
