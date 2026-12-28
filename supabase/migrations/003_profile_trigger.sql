-- Auto-create a least-privilege public.profiles row on new auth.users signups.
-- Role is always defaulted to 'collector' and never read from user-editable metadata.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
    insert into public.profiles (
        id,
        email,
        full_name,
        role,
        rate_per_accepted_hour_usd,
        active
    )
    values (
        new.id,
        coalesce(new.email, ''),
        coalesce(
            nullif(trim(new.raw_user_meta_data->>'full_name'), ''),
            split_part(coalesce(new.email, ''), '@', 1)
        ),
        'collector',
        6.00,
        true
    )
    on conflict (id) do nothing;

    return new;
end;
$$;

revoke all on function public.handle_new_user() from public, anon, authenticated;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
    after insert on auth.users
    for each row
    execute function public.handle_new_user();
