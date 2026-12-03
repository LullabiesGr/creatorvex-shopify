alter table creatorvex.scene_previews add column if not exists auto_preview boolean not null default false;
alter table creatorvex.scene_previews add column if not exists started_at timestamptz;
create unique index if not exists cv_auto_preview_once on creatorvex.scene_previews(concept_set_id,concept_index) where auto_preview;
create index if not exists cv_auto_preview_queue on creatorvex.scene_previews(created_at) where auto_preview and status='processing' and started_at is null;
