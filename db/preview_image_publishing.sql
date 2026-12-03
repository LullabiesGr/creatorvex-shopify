alter table creatorvex.scene_previews add column if not exists shopify_file_id text;
alter table creatorvex.scene_previews add column if not exists image_publish_status text not null default 'not_published' check(image_publish_status in ('not_published','uploading','processing','ready','linking','failed','unknown'));
alter table creatorvex.scene_previews add column if not exists gallery_published boolean not null default false;
alter table creatorvex.scene_previews add column if not exists image_publish_error text;
