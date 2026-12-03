alter table creatorvex.support_threads add column if not exists contact_email text check(contact_email is null or length(contact_email) between 3 and 254);
alter table creatorvex.support_threads add column if not exists contact_updated_at timestamptz;
