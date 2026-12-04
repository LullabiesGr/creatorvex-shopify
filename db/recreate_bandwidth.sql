alter table creatorvex.recreate_videos add column if not exists poster bytea;
create table if not exists creatorvex.recreate_r2_deletions (
 object_key text primary key, queued_at timestamptz not null default now()
);
alter table creatorvex.recreate_r2_deletions enable row level security;
revoke all on creatorvex.recreate_r2_deletions from public,anon,authenticated;
create or replace function creatorvex.queue_recreate_r2_delete() returns trigger
language plpgsql set search_path = '' as $$
begin
 if old.status='published' and (tg_op='DELETE' or new.status is distinct from old.status or new.digest is distinct from old.digest) then
  insert into creatorvex.recreate_r2_deletions(object_key)
  values('recreate-cache/v1/'||old.id::text||'/'||old.digest||'.mp4')
  on conflict(object_key) do update set queued_at=now();
 end if;
 if tg_op='DELETE' then return old; end if;
 return new;
end;
$$;
drop trigger if exists recreate_r2_delete on creatorvex.recreate_videos;
create trigger recreate_r2_delete after update of status,digest or delete on creatorvex.recreate_videos for each row execute function creatorvex.queue_recreate_r2_delete();
