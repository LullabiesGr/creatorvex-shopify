alter table creatorvex.billing_promos drop constraint billing_promos_percent_off_check, add constraint billing_promos_percent_off_check check (percent_off between 1 and 100);
alter table creatorvex.billing_checkouts drop constraint billing_checkouts_amount_cents_check, add constraint billing_checkouts_amount_cents_check check (amount_cents >= 0);
