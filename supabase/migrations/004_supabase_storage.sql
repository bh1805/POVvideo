-- Private Supabase Storage bucket for POV robotics clips (replaces Cloudflare R2)
-- Note: On the Supabase Free plan, the global Storage upload limit is 50 MB even
-- when a bucket allows 500 MB (524288000 bytes). Upgrade to Pro to accept >50 MB uploads.
insert into storage.buckets (
  id,
  name,
  public,
  file_size_limit,
  allowed_mime_types
)
values (
  'pov-clips',
  'pov-clips',
  false,
  524288000,
  array['video/mp4', 'video/quicktime', 'video/webm']
)
on conflict (id) do update
set
  name = excluded.name,
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

-- Authenticated users can upload clips only under their own auth user ID prefix:
--   <user_id>/<filename>
drop policy if exists "pov_clips_insert_own_prefix" on storage.objects;
create policy "pov_clips_insert_own_prefix"
on storage.objects
for insert
to authenticated
with check (
  bucket_id = 'pov-clips'
  and (storage.foldername(name))[1] = (select auth.jwt()->>'sub')
);

-- Authenticated users can read / download / sign known clip paths for playback
-- without granting bucket-wide directory listing (list / list_v2).
drop policy if exists "pov_clips_select_authenticated" on storage.objects;
create policy "pov_clips_select_authenticated"
on storage.objects
for select
to authenticated
using (
  bucket_id = 'pov-clips'
  and storage.allow_any_operation(array[
    'storage.object.get_authenticated',
    'storage.object.get_authenticated_info',
    'storage.object.sign',
    'storage.object.sign_many'
  ])
);
