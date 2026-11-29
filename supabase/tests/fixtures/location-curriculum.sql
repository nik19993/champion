-- Focused synthetic table/column subset for permission and event-task persistence checks.
-- Existing helper and policy definitions were verified against the working schema.
-- This fixture does not emulate Auth, Storage, booking constraints or all application tables.
create role anon;
create role authenticated;
create role service_role bypassrls;
create schema auth;
create schema private;
grant usage on schema public,auth,private to authenticated,service_role;
create function auth.uid() returns uuid language sql stable as $$
 select (nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'sub')::uuid;
$$;
create function auth.jwt() returns jsonb language sql stable as $$
 select coalesce(nullif(current_setting('request.jwt.claims',true),'')::jsonb,'{}'::jsonb);
$$;
create table public.profiles(
 id uuid primary key default gen_random_uuid(), full_name text not null default 'Synthetic coach',
 role text not null default 'coach', status text not null default 'active',must_change_password boolean default false
);
create table public.groups(
 id uuid primary key default gen_random_uuid(),code text not null,display_code text,age integer,display_age integer,
 group_kind text not null,team_suffix text,is_active boolean not null default true
);
create table public.coach_group_assignments(
 coach_id uuid references public.profiles(id),group_id uuid references public.groups(id),is_active boolean default true,
 primary key(coach_id,group_id)
);
create table public.methodology_tasks(
 id uuid primary key default gen_random_uuid(),phase text not null,level text not null,context text default 'play',
 title text not null,age_from integer not null,age_to integer not null,audience text default 'field',
 goalkeeper_stage text,is_active boolean default true
);
create table public.events(
 id uuid primary key default gen_random_uuid(),group_id uuid not null references public.groups(id),
 task_id uuid references public.methodology_tasks(id),coach_id uuid references public.profiles(id),
 created_by uuid references public.profiles(id),updated_by uuid references public.profiles(id),
 event_type text not null,start_at timestamptz not null,duration_minutes integer not null,
 status text default 'scheduled',substitute_coach_id uuid,original_start_at timestamptz,is_rescheduled boolean default false,
 title text,notes text,coach_comment text
);
create function private.location_min_age(category text) returns integer language sql immutable set search_path=''
as $$select case category when 'A' then 6 when 'B' then 9 when 'C' then 13 end$$;
create function private.location_max_age(category text) returns integer language sql immutable set search_path=''
as $$select case category when 'A' then 8 when 'B' then 12 when 'C' then 17 end$$;
CREATE OR REPLACE FUNCTION private.is_active_user()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists (
    select 1 from public.profiles p
    where p.id = (select auth.uid()) and p.status = 'active'
  );
$function$;

CREATE OR REPLACE FUNCTION private.is_admin()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select
    coalesce((select auth.jwt() ->> 'aal'), 'aal1') = 'aal2'
    and exists (
      select 1 from public.profiles p
      where p.id = (select auth.uid())
        and p.role = 'admin'
        and p.status = 'active'
    );
$function$;

CREATE OR REPLACE FUNCTION private.has_group(requested_group_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists (
    select 1
    from public.coach_group_assignments a
    join public.profiles p on p.id = a.coach_id
    where a.coach_id = (select auth.uid())
      and a.group_id = requested_group_id
      and a.is_active
      and p.status = 'active'
  );
$function$;

CREATE OR REPLACE FUNCTION private.has_assigned_age(requested_age integer)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select (select private.is_active_user()) and exists (
    select 1 from public.groups g where g.is_active and (select private.has_group(g.id))
      and (coalesce(g.display_age,g.age)=requested_age
        or (g.group_kind='location' and requested_age between private.location_min_age(g.team_suffix) and private.location_max_age(g.team_suffix)))
  );
$function$;

CREATE OR REPLACE FUNCTION private.validate_event_write()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if tg_op = 'INSERT' then
    if (select auth.uid()) is not null and not (select private.is_admin()) then
      new.created_by := (select auth.uid());
      new.updated_by := (select auth.uid());
      new.coach_id := (select auth.uid());
      new.substitute_coach_id := null;
      new.status := 'scheduled';
    end if;
    new.original_start_at := null;
    new.is_rescheduled := false;
    return new;
  end if;

  if (select auth.uid()) is not null and not (select private.is_admin()) then
    if new.group_id is distinct from old.group_id
      or new.coach_id is distinct from old.coach_id
      or new.substitute_coach_id is distinct from old.substitute_coach_id
      or (new.status is distinct from old.status and not (
        new.status = 'cancelled' and old.status in ('scheduled', 'completed')
        and old.coach_id = (select auth.uid())
        and (select private.has_group(old.group_id))
        and exists (select 1 from public.profiles p
          where p.id = (select auth.uid()) and p.role = 'coach' and p.status = 'active')
      ))
      or new.created_by is distinct from old.created_by then
      raise exception 'Coach cannot change administrative event fields' using errcode = '42501';
    end if;
    new.updated_by := (select auth.uid());
  end if;

  if new.start_at is distinct from old.start_at then
    new.original_start_at := coalesce(old.original_start_at, old.start_at);
    new.is_rescheduled := true;
  else
    new.original_start_at := old.original_start_at;
    new.is_rescheduled := old.is_rescheduled;
  end if;
  return new;
end;
$function$;

revoke all on all functions in schema private from public,anon;
grant execute on all functions in schema private to authenticated,service_role;
grant select,insert,update,delete on public.groups,public.methodology_tasks,public.events to authenticated;
grant select on public.profiles to authenticated;
alter table public.groups enable row level security;
alter table public.methodology_tasks enable row level security;
alter table public.events enable row level security;
create trigger events_00_validate_write before insert or update on public.events
for each row execute function private.validate_event_write();

create policy events_admin_all on public.events for all to authenticated using (( SELECT private.is_admin() AS is_admin)) with check (( SELECT private.is_admin() AS is_admin));

create policy events_coach_delete on public.events for delete to authenticated using ((( SELECT private.has_group(events.group_id) AS has_group) AND (coach_id = ( SELECT auth.uid() AS uid))));

create policy events_coach_insert on public.events for insert to authenticated with check ((( SELECT private.has_group(events.group_id) AS has_group) AND (coach_id = ( SELECT auth.uid() AS uid)) AND (created_by = ( SELECT auth.uid() AS uid))));

create policy events_coach_update on public.events for update to authenticated using ((( SELECT private.has_group(events.group_id) AS has_group) AND (coach_id = ( SELECT auth.uid() AS uid)))) with check ((( SELECT private.has_group(events.group_id) AS has_group) AND (coach_id = ( SELECT auth.uid() AS uid))));

create policy events_read_group on public.events for select to authenticated using ((( SELECT private.is_admin() AS is_admin) OR ( SELECT private.has_group(events.group_id) AS has_group)));

create policy groups_admin_insert on public.groups for insert to authenticated with check (( SELECT private.is_admin() AS is_admin));

create policy groups_admin_update on public.groups for update to authenticated using (( SELECT private.is_admin() AS is_admin)) with check (( SELECT private.is_admin() AS is_admin));

create policy groups_read_assigned_or_admin on public.groups for select to authenticated using ((( SELECT private.is_admin() AS is_admin) OR (is_active AND ( SELECT private.has_group(groups.id) AS has_group))));

create policy tasks_admin_all on public.methodology_tasks for all to authenticated using (( SELECT private.is_admin() AS is_admin)) with check (( SELECT private.is_admin() AS is_admin));

create policy tasks_historical_group_read on public.methodology_tasks for select to authenticated using ((EXISTS ( SELECT 1
   FROM events e
  WHERE ((e.task_id = methodology_tasks.id) AND ( SELECT private.has_group(e.group_id) AS has_group)))));

create policy tasks_location_read on public.methodology_tasks for select to authenticated using ((is_active AND (audience = 'field'::text) AND (age_from = age_to) AND (EXISTS ( SELECT 1
   FROM groups g
  WHERE ((g.group_kind = 'location'::text) AND g.is_active AND ( SELECT private.has_group(g.id) AS has_group) AND ((methodology_tasks.age_from >= private.location_min_age(g.team_suffix)) AND (methodology_tasks.age_from <= private.location_max_age(g.team_suffix))))))));

create policy tasks_staff_read on public.methodology_tasks for select to authenticated using ((( SELECT private.is_admin() AS is_admin) OR (is_active AND (EXISTS ( SELECT 1
   FROM groups g
  WHERE (( SELECT private.has_group(g.id) AS has_group) AND (((methodology_tasks.audience = 'field'::text) AND (g.group_kind = 'age'::text) AND (COALESCE(g.display_age, g.age) >= 6) AND (COALESCE(g.display_age, g.age) <= 17) AND (methodology_tasks.age_from = COALESCE(g.display_age, g.age)) AND (methodology_tasks.age_to = COALESCE(g.display_age, g.age))) OR ((methodology_tasks.audience = 'goalkeeper'::text) AND (g.group_kind = 'goalkeeper'::text) AND (methodology_tasks.goalkeeper_stage = g.team_suffix)))))))));

create policy tasks_u7_for_u6_training_read on public.methodology_tasks for select to authenticated using ((is_active AND (audience = 'field'::text) AND (age_from = 7) AND (age_to = 7) AND (EXISTS ( SELECT 1
   FROM groups g
  WHERE (g.is_active AND (g.group_kind = 'age'::text) AND (COALESCE(g.display_age, g.age) = 6) AND ( SELECT private.has_group(g.id) AS has_group))))));
