-- COOK-001: Public Robotics Lab Showcase & 50-Hour Paid Pilot Lead Intake
-- Creates public.pilot_leads with strict insert-only public RLS (no anonymous reads)
-- and public.get_public_showcase_snapshot() for non-PII live aggregate showcase metrics.

create table if not exists public.pilot_leads (
    id uuid primary key default gen_random_uuid(),
    lab_name text not null,
    contact_name text not null,
    contact_email text not null,
    vertical text not null,
    target_hours integer not null default 50,
    min_resolution text not null default '1080p',
    min_fps integer not null default 30,
    delivery_format text not null default 'parquet_mp4',
    use_case_notes text not null default '',
    status text not null default 'new',
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    constraint pilot_leads_lab_name_len check (char_length(trim(lab_name)) >= 2 and char_length(lab_name) <= 160),
    constraint pilot_leads_contact_name_len check (char_length(trim(contact_name)) >= 2 and char_length(contact_name) <= 120),
    constraint pilot_leads_email_format check (contact_email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$' and char_length(contact_email) <= 254),
    constraint pilot_leads_vertical_len check (char_length(trim(vertical)) >= 2 and char_length(vertical) <= 80),
    constraint pilot_leads_target_hours_range check (target_hours >= 10 and target_hours <= 5000),
    constraint pilot_leads_min_resolution_check check (min_resolution in ('720p', '1080p', '1440p', '4k')),
    constraint pilot_leads_min_fps_check check (min_fps in (24, 30, 60)),
    constraint pilot_leads_delivery_format_check check (delivery_format in ('parquet_mp4', 'webdataset', 'lerobot_v2', 'custom')),
    constraint pilot_leads_notes_len check (char_length(use_case_notes) <= 2000),
    constraint pilot_leads_status_check check (status in ('new', 'reviewing', 'scoped', 'accepted', 'archived'))
);

create index if not exists idx_pilot_leads_status_created_at
    on public.pilot_leads (status, created_at desc);

drop trigger if exists trg_pilot_leads_updated_at on public.pilot_leads;
create trigger trg_pilot_leads_updated_at
    before update on public.pilot_leads
    for each row
    execute function public.set_updated_at();

alter table public.pilot_leads enable row level security;

-- Lock down grants: anonymous visitors may only INSERT new leads (no read/update/delete).
revoke all on table public.pilot_leads from anon, authenticated;
grant insert on table public.pilot_leads to anon, authenticated;
grant select, update, delete on table public.pilot_leads to authenticated;
grant all on table public.pilot_leads to service_role;

drop policy if exists pilot_leads_public_insert on public.pilot_leads;
create policy pilot_leads_public_insert
    on public.pilot_leads
    for insert
    to anon, authenticated
    with check (
        status = 'new'
        and char_length(trim(lab_name)) >= 2
        and char_length(trim(contact_name)) >= 2
        and contact_email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'
        and target_hours >= 10
        and target_hours <= 5000
    );

drop policy if exists pilot_leads_admin_select on public.pilot_leads;
create policy pilot_leads_admin_select
    on public.pilot_leads
    for select
    to authenticated
    using (private.current_user_role() = 'admin');

drop policy if exists pilot_leads_admin_update on public.pilot_leads;
create policy pilot_leads_admin_update
    on public.pilot_leads
    for update
    to authenticated
    using (private.current_user_role() = 'admin')
    with check (private.current_user_role() = 'admin');

drop policy if exists pilot_leads_admin_delete on public.pilot_leads;
create policy pilot_leads_admin_delete
    on public.pilot_leads
    for delete
    to authenticated
    using (private.current_user_role() = 'admin');

-- Read-only public aggregate snapshot for /showcase (strictly non-PII).
-- Returns live pipeline counts, QA averages, and active protocol specifications.
create or replace function public.get_public_showcase_snapshot()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
    select jsonb_build_object(
        'generated_at', now(),
        'active_protocols', (
            select count(*)::int
              from public.protocols p
             where p.active = true
        ),
        'total_clips', (
            select count(*)::int
              from public.clips
        ),
        'ready_or_in_pipeline_clips', (
            select count(*)::int
              from public.clips c
             where c.status in ('uploaded', 'processing', 'ready_for_annotation', 'in_annotation', 'in_qa')
        ),
        'approved_clips', (
            select count(*)::int
              from public.clips c
             where c.status = 'approved'
        ),
        'approved_hours', coalesce((
            select round((sum(c.duration_sec) / 3600.0)::numeric, 2)
              from public.clips c
             where c.status = 'approved'
               and c.duration_sec is not null
        ), 0.00),
        'total_annotations', (
            select count(*)::int
              from public.annotations
        ),
        'unique_verbs', (
            select count(distinct v)::int
              from (
                  select unnest(p.allowed_verbs) as v
                    from public.protocols p
                   where p.active = true
              ) verbs
        ),
        'avg_hand_visibility_pct', (
            select round(avg((c.qa_metrics->>'hand_visibility_pct')::numeric), 1)
              from public.clips c
             where jsonb_typeof(c.qa_metrics->'hand_visibility_pct') = 'number'
        ),
        'avg_blur_fail_pct', (
            select round(avg((c.qa_metrics->>'blur_fail_pct')::numeric), 1)
              from public.clips c
             where jsonb_typeof(c.qa_metrics->'blur_fail_pct') = 'number'
        ),
        'protocols', coalesce((
            select jsonb_agg(
                jsonb_build_object(
                    'id', p.id,
                    'title', p.title,
                    'vertical', p.vertical,
                    'min_fps', p.min_fps,
                    'min_height', p.min_height,
                    'min_hand_visibility_pct', p.min_hand_visibility_pct,
                    'max_blur_fail_pct', p.max_blur_fail_pct,
                    'allowed_verbs', p.allowed_verbs,
                    'instructions_md', p.instructions_md
                )
                order by p.created_at asc, p.id asc
            )
              from public.protocols p
             where p.active = true
        ), '[]'::jsonb)
    );
$$;

revoke all on function public.get_public_showcase_snapshot() from public;
grant execute on function public.get_public_showcase_snapshot() to anon, authenticated, service_role;
