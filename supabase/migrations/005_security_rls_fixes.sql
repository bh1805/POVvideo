-- Security & RLS Advisor Fixes
-- 1. Fix mutable search_path on public.set_updated_at()
-- 2. Move current_user_role() into non-exposed private schema to avoid public RPC exposure
-- 3. Revoke EXECUTE from anon/authenticated on trigger functions and anon on claim_next_clip
-- 4. Wrap auth.uid() calls in (select auth.uid()) for RLS initplan performance
-- 5. Add covering index for clips.reviewed_by_id foreign key

create schema if not exists private;
revoke all on schema private from public, anon;
grant usage on schema private to authenticated, service_role;

create or replace function private.current_user_role()
returns text
language sql
stable
security definer
set search_path = ''
as $$
    select p.role
      from public.profiles p
     where p.id = (select auth.uid())
       and p.active = true;
$$;

revoke all on function private.current_user_role() from public, anon;
grant execute on function private.current_user_role() to authenticated, service_role;

-- Fix mutable search_path and revoke direct RPC execution on trigger functions
alter function public.set_updated_at() set search_path = '';
revoke all on function public.set_updated_at() from public, anon, authenticated;

alter function public.validate_annotation_verb() set search_path = '';
revoke all on function public.validate_annotation_verb() from public, anon, authenticated;

revoke all on function public.handle_new_user() from public, anon, authenticated;

-- Update claim_next_clip to use private.current_user_role() and empty search_path
create or replace function public.claim_next_clip(p_annotator_id uuid)
returns setof public.clips
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_caller_uid uuid := auth.uid();
    v_caller_role text := private.current_user_role();
    v_target_role text;
begin
    if v_caller_uid is not null then
        if v_caller_role is null or v_caller_role not in ('admin', 'annotator') then
            raise exception 'Unauthorized: only active annotators or admins can claim clips';
        end if;
        if v_caller_role = 'annotator' and v_caller_uid <> p_annotator_id then
            raise exception 'Forbidden: annotators can only claim clips for themselves';
        end if;
    end if;

    select p.role
      into v_target_role
      from public.profiles p
     where p.id = p_annotator_id
       and p.active = true;

    if v_target_role is null or v_target_role not in ('annotator', 'admin') then
        raise exception 'Invalid annotator profile id: %', p_annotator_id;
    end if;

    return query
    with next_clip as (
        select c.id
          from public.clips c
         where c.status = 'ready_for_annotation'
           and c.assigned_annotator_id is null
         order by c.created_at asc, c.id asc
         for update skip locked
         limit 1
    )
    update public.clips c
       set status = 'in_annotation',
           assigned_annotator_id = p_annotator_id,
           updated_at = now()
      from next_clip
     where c.id = next_clip.id
     returning c.*;
end;
$$;

revoke all on function public.claim_next_clip(uuid) from public, anon;
grant execute on function public.claim_next_clip(uuid) to authenticated, service_role;

-- Rebuild RLS policies with private.current_user_role() and (select auth.uid())
-- profiles policies
drop policy if exists profiles_admin_all on public.profiles;
create policy profiles_admin_all
    on public.profiles
    for all
    to authenticated
    using (private.current_user_role() = 'admin')
    with check (private.current_user_role() = 'admin');

drop policy if exists profiles_qa_select_all on public.profiles;
create policy profiles_qa_select_all
    on public.profiles
    for select
    to authenticated
    using (private.current_user_role() = 'qa');

drop policy if exists profiles_self_select on public.profiles;
create policy profiles_self_select
    on public.profiles
    for select
    to authenticated
    using (id = (select auth.uid()));

-- protocols policies
drop policy if exists protocols_admin_all on public.protocols;
create policy protocols_admin_all
    on public.protocols
    for all
    to authenticated
    using (private.current_user_role() = 'admin')
    with check (private.current_user_role() = 'admin');

drop policy if exists protocols_qa_select_all on public.protocols;
create policy protocols_qa_select_all
    on public.protocols
    for select
    to authenticated
    using (private.current_user_role() = 'qa');

drop policy if exists protocols_worker_select_active on public.protocols;
create policy protocols_worker_select_active
    on public.protocols
    for select
    to authenticated
    using (
        active = true
        and private.current_user_role() in ('annotator', 'collector')
    );

-- clips policies
drop policy if exists clips_admin_all on public.clips;
create policy clips_admin_all
    on public.clips
    for all
    to authenticated
    using (private.current_user_role() = 'admin')
    with check (private.current_user_role() = 'admin');

drop policy if exists clips_collector_select_own on public.clips;
create policy clips_collector_select_own
    on public.clips
    for select
    to authenticated
    using (
        private.current_user_role() = 'collector'
        and collector_id = (select auth.uid())
    );

drop policy if exists clips_collector_insert_own on public.clips;
create policy clips_collector_insert_own
    on public.clips
    for insert
    to authenticated
    with check (
        private.current_user_role() = 'collector'
        and collector_id = (select auth.uid())
        and status = 'uploaded'
        and assigned_annotator_id is null
        and reviewed_by_id is null
    );

drop policy if exists clips_annotator_select_assigned on public.clips;
create policy clips_annotator_select_assigned
    on public.clips
    for select
    to authenticated
    using (
        private.current_user_role() = 'annotator'
        and assigned_annotator_id = (select auth.uid())
    );

drop policy if exists clips_annotator_submit_assigned on public.clips;
create policy clips_annotator_submit_assigned
    on public.clips
    for update
    to authenticated
    using (
        private.current_user_role() = 'annotator'
        and assigned_annotator_id = (select auth.uid())
        and status = 'in_annotation'
    )
    with check (
        private.current_user_role() = 'annotator'
        and assigned_annotator_id = (select auth.uid())
        and status in ('in_annotation', 'in_qa')
    );

drop policy if exists clips_qa_select_all on public.clips;
create policy clips_qa_select_all
    on public.clips
    for select
    to authenticated
    using (private.current_user_role() = 'qa');

drop policy if exists clips_qa_review on public.clips;
create policy clips_qa_review
    on public.clips
    for update
    to authenticated
    using (
        private.current_user_role() = 'qa'
        and status in ('in_qa', 'pre_qa_failed')
    )
    with check (
        private.current_user_role() = 'qa'
        and reviewed_by_id = (select auth.uid())
        and status in ('approved', 'rejected', 'ready_for_annotation', 'in_annotation')
    );

-- annotations policies
drop policy if exists annotations_admin_all on public.annotations;
create policy annotations_admin_all
    on public.annotations
    for all
    to authenticated
    using (private.current_user_role() = 'admin')
    with check (private.current_user_role() = 'admin');

drop policy if exists annotations_qa_select_all on public.annotations;
create policy annotations_qa_select_all
    on public.annotations
    for select
    to authenticated
    using (private.current_user_role() = 'qa');

drop policy if exists annotations_annotator_select_own on public.annotations;
create policy annotations_annotator_select_own
    on public.annotations
    for select
    to authenticated
    using (
        private.current_user_role() = 'annotator'
        and annotator_id = (select auth.uid())
    );

drop policy if exists annotations_annotator_insert_assigned on public.annotations;
create policy annotations_annotator_insert_assigned
    on public.annotations
    for insert
    to authenticated
    with check (
        private.current_user_role() = 'annotator'
        and annotator_id = (select auth.uid())
        and exists (
            select 1
              from public.clips c
             where c.id = clip_id
               and c.assigned_annotator_id = (select auth.uid())
               and c.status = 'in_annotation'
        )
    );

drop policy if exists annotations_annotator_update_assigned on public.annotations;
create policy annotations_annotator_update_assigned
    on public.annotations
    for update
    to authenticated
    using (
        private.current_user_role() = 'annotator'
        and annotator_id = (select auth.uid())
        and exists (
            select 1
              from public.clips c
             where c.id = clip_id
               and c.assigned_annotator_id = (select auth.uid())
               and c.status = 'in_annotation'
        )
    )
    with check (
        private.current_user_role() = 'annotator'
        and annotator_id = (select auth.uid())
        and exists (
            select 1
              from public.clips c
             where c.id = clip_id
               and c.assigned_annotator_id = (select auth.uid())
               and c.status = 'in_annotation'
        )
    );

drop policy if exists annotations_annotator_delete_assigned on public.annotations;
create policy annotations_annotator_delete_assigned
    on public.annotations
    for delete
    to authenticated
    using (
        private.current_user_role() = 'annotator'
        and annotator_id = (select auth.uid())
        and exists (
            select 1
              from public.clips c
             where c.id = clip_id
               and c.assigned_annotator_id = (select auth.uid())
               and c.status = 'in_annotation'
        )
    );

-- Remove exposed public.current_user_role() now that all references use private schema
drop function if exists public.current_user_role();

-- Covering index for clips.reviewed_by_id foreign key
create index if not exists idx_clips_reviewed_by_id
    on public.clips (reviewed_by_id);
