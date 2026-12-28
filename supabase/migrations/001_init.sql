-- Phase 1 Schema for Egocentric (POV) Robotics Video Data Platform
-- Enables Row-Level Security (RLS) across all tables for roles:
--   admin, qa, annotator, collector

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table if not exists public.profiles (
    id uuid primary key references auth.users (id) on delete cascade,
    email text not null,
    full_name text,
    role text not null check (role in ('admin', 'qa', 'annotator', 'collector')),
    rate_per_accepted_hour_usd numeric(10, 2) not null default 6.00,
    active boolean not null default true,
    created_at timestamptz not null default now()
);

create table if not exists public.protocols (
    id uuid primary key default gen_random_uuid(),
    title text not null,
    vertical text not null,
    instructions_md text not null,
    min_fps int not null default 30,
    min_height int not null default 1080,
    min_hand_visibility_pct numeric(5, 2) not null default 85.0,
    max_blur_fail_pct numeric(5, 2) not null default 15.0,
    allowed_verbs text[] not null,
    active boolean not null default true,
    created_at timestamptz not null default now(),
    constraint protocols_min_fps_positive check (min_fps > 0),
    constraint protocols_min_height_positive check (min_height > 0),
    constraint protocols_hand_vis_range check (min_hand_visibility_pct >= 0 and min_hand_visibility_pct <= 100),
    constraint protocols_blur_range check (max_blur_fail_pct >= 0 and max_blur_fail_pct <= 100)
);

create table if not exists public.clips (
    id uuid primary key default gen_random_uuid(),
    protocol_id uuid references public.protocols (id),
    collector_id uuid references public.profiles (id),
    r2_raw_key text not null,
    r2_proxy_key text,
    duration_sec numeric(10, 2),
    fps numeric(6, 2),
    width int,
    height int,
    status text not null default 'uploaded' check (
        status in (
            'uploaded',
            'processing',
            'pre_qa_failed',
            'ready_for_annotation',
            'in_annotation',
            'in_qa',
            'approved',
            'rejected'
        )
    ),
    qa_metrics jsonb not null default '{}'::jsonb,
    rejection_reason text,
    assigned_annotator_id uuid references public.profiles (id),
    reviewed_by_id uuid references public.profiles (id),
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);

create table if not exists public.annotations (
    id uuid primary key default gen_random_uuid(),
    clip_id uuid not null references public.clips (id) on delete cascade,
    annotator_id uuid references public.profiles (id),
    start_sec numeric(10, 3) not null,
    end_sec numeric(10, 3) not null,
    subtask_label text not null,
    action_verb text not null,
    target_object text not null,
    hand_used text not null check (hand_used in ('left', 'right', 'both')),
    outcome text not null check (outcome in ('success', 'failure', 'recovery')),
    notes text,
    created_at timestamptz not null default now(),
    constraint annotations_valid_time_range check (start_sec >= 0 and end_sec > start_sec)
);

-- ---------------------------------------------------------------------------
-- Indexes
-- ---------------------------------------------------------------------------

create index if not exists idx_clips_status_created_at
    on public.clips (status, created_at asc, id asc);

create index if not exists idx_clips_protocol_id
    on public.clips (protocol_id);

create index if not exists idx_clips_collector_id
    on public.clips (collector_id);

create index if not exists idx_clips_assigned_annotator_id
    on public.clips (assigned_annotator_id);

create index if not exists idx_annotations_clip_id
    on public.annotations (clip_id);

create index if not exists idx_annotations_annotator_id
    on public.annotations (annotator_id);

-- ---------------------------------------------------------------------------
-- Triggers & Helper Functions
-- ---------------------------------------------------------------------------

create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
    new.updated_at = now();
    return new;
end;
$$;

drop trigger if exists trg_clips_updated_at on public.clips;
create trigger trg_clips_updated_at
    before update on public.clips
    for each row
    execute function public.set_updated_at();

create or replace function public.validate_annotation_verb()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
    v_allowed_verbs text[];
begin
    select p.allowed_verbs
      into v_allowed_verbs
      from public.clips c
      join public.protocols p on p.id = c.protocol_id
     where c.id = new.clip_id;

    if v_allowed_verbs is not null and not (new.action_verb = any (v_allowed_verbs)) then
        raise exception 'action_verb "%" is not allowed by the clip protocol (allowed: %)',
            new.action_verb, v_allowed_verbs;
    end if;

    return new;
end;
$$;

drop trigger if exists trg_annotations_validate_verb on public.annotations;
create trigger trg_annotations_validate_verb
    before insert or update on public.annotations
    for each row
    execute function public.validate_annotation_verb();

-- SECURITY DEFINER role lookup avoids recursive RLS evaluation on public.profiles
create or replace function public.current_user_role()
returns text
language sql
stable
security definer
set search_path = public
as $$
    select p.role
      from public.profiles p
     where p.id = auth.uid()
       and p.active = true;
$$;

-- Atomically claim the oldest ready_for_annotation clip using FOR UPDATE SKIP LOCKED
create or replace function public.claim_next_clip(p_annotator_id uuid)
returns setof public.clips
language plpgsql
security definer
set search_path = public
as $$
declare
    v_caller_uid uuid := auth.uid();
    v_caller_role text := public.current_user_role();
    v_target_role text;
begin
    -- Enforce authorization for authenticated API callers while allowing service_role/direct SQL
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

revoke all on function public.claim_next_clip(uuid) from public;
grant execute on function public.claim_next_clip(uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Row-Level Security (RLS)
-- ---------------------------------------------------------------------------

alter table public.profiles enable row level security;
alter table public.protocols enable row level security;
alter table public.clips enable row level security;
alter table public.annotations enable row level security;

-- profiles policies
create policy profiles_admin_all
    on public.profiles
    for all
    to authenticated
    using (public.current_user_role() = 'admin')
    with check (public.current_user_role() = 'admin');

create policy profiles_qa_select_all
    on public.profiles
    for select
    to authenticated
    using (public.current_user_role() = 'qa');

create policy profiles_self_select
    on public.profiles
    for select
    to authenticated
    using (id = auth.uid());

-- protocols policies
create policy protocols_admin_all
    on public.protocols
    for all
    to authenticated
    using (public.current_user_role() = 'admin')
    with check (public.current_user_role() = 'admin');

create policy protocols_qa_select_all
    on public.protocols
    for select
    to authenticated
    using (public.current_user_role() = 'qa');

create policy protocols_worker_select_active
    on public.protocols
    for select
    to authenticated
    using (
        active = true
        and public.current_user_role() in ('annotator', 'collector')
    );

-- clips policies
create policy clips_admin_all
    on public.clips
    for all
    to authenticated
    using (public.current_user_role() = 'admin')
    with check (public.current_user_role() = 'admin');

create policy clips_collector_select_own
    on public.clips
    for select
    to authenticated
    using (
        public.current_user_role() = 'collector'
        and collector_id = auth.uid()
    );

create policy clips_collector_insert_own
    on public.clips
    for insert
    to authenticated
    with check (
        public.current_user_role() = 'collector'
        and collector_id = auth.uid()
        and status = 'uploaded'
        and assigned_annotator_id is null
        and reviewed_by_id is null
    );

create policy clips_annotator_select_assigned
    on public.clips
    for select
    to authenticated
    using (
        public.current_user_role() = 'annotator'
        and assigned_annotator_id = auth.uid()
    );

create policy clips_annotator_submit_assigned
    on public.clips
    for update
    to authenticated
    using (
        public.current_user_role() = 'annotator'
        and assigned_annotator_id = auth.uid()
        and status = 'in_annotation'
    )
    with check (
        public.current_user_role() = 'annotator'
        and assigned_annotator_id = auth.uid()
        and status in ('in_annotation', 'in_qa')
    );

create policy clips_qa_select_all
    on public.clips
    for select
    to authenticated
    using (public.current_user_role() = 'qa');

create policy clips_qa_review
    on public.clips
    for update
    to authenticated
    using (
        public.current_user_role() = 'qa'
        and status in ('in_qa', 'pre_qa_failed')
    )
    with check (
        public.current_user_role() = 'qa'
        and reviewed_by_id = auth.uid()
        and status in ('approved', 'rejected', 'ready_for_annotation')
    );

-- annotations policies
create policy annotations_admin_all
    on public.annotations
    for all
    to authenticated
    using (public.current_user_role() = 'admin')
    with check (public.current_user_role() = 'admin');

create policy annotations_qa_select_all
    on public.annotations
    for select
    to authenticated
    using (public.current_user_role() = 'qa');

create policy annotations_annotator_select_own
    on public.annotations
    for select
    to authenticated
    using (
        public.current_user_role() = 'annotator'
        and annotator_id = auth.uid()
    );

create policy annotations_annotator_insert_assigned
    on public.annotations
    for insert
    to authenticated
    with check (
        public.current_user_role() = 'annotator'
        and annotator_id = auth.uid()
        and exists (
            select 1
              from public.clips c
             where c.id = clip_id
               and c.assigned_annotator_id = auth.uid()
               and c.status = 'in_annotation'
        )
    );

create policy annotations_annotator_update_assigned
    on public.annotations
    for update
    to authenticated
    using (
        public.current_user_role() = 'annotator'
        and annotator_id = auth.uid()
        and exists (
            select 1
              from public.clips c
             where c.id = clip_id
               and c.assigned_annotator_id = auth.uid()
               and c.status = 'in_annotation'
        )
    )
    with check (
        public.current_user_role() = 'annotator'
        and annotator_id = auth.uid()
        and exists (
            select 1
              from public.clips c
             where c.id = clip_id
               and c.assigned_annotator_id = auth.uid()
               and c.status = 'in_annotation'
        )
    );

create policy annotations_annotator_delete_assigned
    on public.annotations
    for delete
    to authenticated
    using (
        public.current_user_role() = 'annotator'
        and annotator_id = auth.uid()
        and exists (
            select 1
              from public.clips c
             where c.id = clip_id
               and c.assigned_annotator_id = auth.uid()
               and c.status = 'in_annotation'
        )
    );
