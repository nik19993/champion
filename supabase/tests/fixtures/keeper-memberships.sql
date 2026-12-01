-- Synthetic subset for independent roster and permission tests. No Auth service or live data.
create role anon;create role authenticated;create role service_role bypassrls;
create schema auth;create schema private;
grant usage on schema public,auth,private to authenticated,service_role;
create function auth.uid() returns uuid language sql stable as $$select (nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'sub')::uuid$$;
create function auth.jwt() returns jsonb language sql stable as $$select coalesce(nullif(current_setting('request.jwt.claims',true),'')::jsonb,'{}')$$;
create table profiles(id uuid primary key default gen_random_uuid(),role text default 'coach',status text default 'active',full_name text default 'Synthetic coach');
create table groups(id uuid primary key default gen_random_uuid(),code text not null,display_code text,group_kind text not null,is_active boolean default true,age smallint);
create table coach_group_assignments(coach_id uuid references profiles(id),group_id uuid references groups(id),is_active boolean default true,primary key(coach_id,group_id));
create table players(id uuid primary key default gen_random_uuid(),group_id uuid not null references groups(id),full_name text default 'Synthetic player',is_active boolean default true,
  active_from date not null default ((now() at time zone 'Europe/Kyiv')::date),active_to date,created_by uuid references profiles(id),updated_by uuid references profiles(id),
  updated_at timestamptz not null default now(),birth_date date,birth_year integer,coach_note text,coach_note_author_id uuid,coach_note_author_name text,coach_note_updated_at timestamptz,
  check(active_to is null or active_to>=active_from));
create table player_group_memberships(id uuid primary key default gen_random_uuid(),player_id uuid not null references players(id) on delete restrict,group_id uuid not null references groups(id) on delete restrict,
  active_from date not null default ((now() at time zone 'Europe/Kyiv')::date),active_to date,created_by uuid references profiles(id),updated_by uuid references profiles(id),created_at timestamptz default now(),updated_at timestamptz default now(),check(active_to is null or active_to>=active_from));
create unique index player_one_open_goalkeeper_group on player_group_memberships(player_id) where active_to is null;
create table events(id uuid primary key default gen_random_uuid(),group_id uuid references groups(id),start_at timestamptz default now(),duration_minutes integer default 60,event_type text default 'training',status text default 'scheduled');
create table training_register_completions(event_id uuid primary key references events(id),completed_at timestamptz default now(),updated_at timestamptz default now());
create table audit_log(actor_id uuid,action text,entity_type text,entity_id uuid,old_values jsonb,new_values jsonb);
-- Dependencies of unchanged validator bodies included in the migration.
create table file_assets(id uuid primary key,owner_id uuid,bucket text,context_type text,context_group_id uuid,context_age integer,scan_status text);
create table evaluation_metrics(id uuid primary key,kind text,name text,is_active boolean,age_from integer,age_to integer,sort_order integer);
create table evaluation_metric_fields(id uuid primary key,metric_id uuid,label text,unit text,is_active boolean);
create table physical_test_sessions(id uuid primary key,group_id uuid,measured_on date);
create table physical_test_results(player_id uuid,measured_on date,metric_id uuid,metric_name text,field_id uuid,field_name text,unit text,session_id uuid);
create table monthly_star_themes(id uuid primary key,month date);
create table monthly_star_awards(player_id uuid,group_id uuid,month date,theme_id uuid,revoked_at timestamptz,selected_by uuid,updated_by uuid,updated_at timestamptz);
create table player_behavior_cards(player_id uuid,group_id uuid,month date,event_id uuid,occurred_on date,reason text,comment text,is_voided boolean default false,voided_at timestamptz,voided_by uuid,void_reason text,updated_at timestamptz,coach_id uuid,coach_name_snapshot text);
create table attendance_sessions(id uuid primary key,event_id uuid);
create table attendance_records(player_id uuid,session_id uuid);
create table parent_contact_actions(player_id uuid,group_id uuid,contacted_at timestamptz,coach_id uuid,created_by uuid,coach_name_snapshot text);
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
$function$

;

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
$function$

;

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
$function$

;

CREATE OR REPLACE FUNCTION private.can_manage_player_group(p_group_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select (select private.is_admin()) or (
    private.has_group(p_group_id) and exists (
      select 1 from public.profiles where id = (select auth.uid()) and role = 'coach' and status = 'active'
    )
  );
$function$

;

CREATE OR REPLACE FUNCTION private.set_updated_at()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  new.updated_at = now();
  return new;
end;
$function$

;

CREATE OR REPLACE FUNCTION private.group_player_ids(p_group_id uuid, p_on_date date DEFAULT NULL::date)
 RETURNS TABLE(player_id uuid, primary_group_code text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not ((select private.is_admin()) or (select private.has_group(p_group_id))) then
    raise exception 'GROUP_ACCESS_DENIED' using errcode='42501'; end if;
  return query select p.id,coalesce(g.display_code,g.code) from public.players p join public.groups g on g.id=p.group_id
    where p.is_active and private.player_in_group_on(p.id,p_group_id,coalesce(p_on_date,(now() at time zone 'Europe/Kyiv')::date)) order by p.full_name,p.id;
end;
$function$

;

CREATE OR REPLACE FUNCTION private.player_group_labels(p_player_id uuid)
 RETURNS TABLE(group_id uuid, code text, is_primary boolean, active_from date, active_to date)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not ((select private.is_admin()) or (select private.player_in_my_group(p_player_id))) then
    raise exception 'PLAYER_ACCESS_DENIED' using errcode='42501'; end if;
  return query select p.group_id,coalesce(g.display_code,g.code),true,p.active_from,null::date
    from public.players p join public.groups g on g.id=p.group_id where p.id=p_player_id
    union all select m.group_id,coalesce(g.display_code,g.code),false,m.active_from,m.active_to
      from public.player_group_memberships m join public.groups g on g.id=m.group_id
      where m.player_id=p_player_id and m.active_to is null;
end;
$function$

;

CREATE OR REPLACE FUNCTION private.player_in_group_on(p_player_id uuid, p_group_id uuid, p_on_date date)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists(select 1 from public.players p where p.id=p_player_id and (
    p.group_id=p_group_id or exists(select 1 from public.player_group_memberships m
      where m.player_id=p.id and m.group_id=p_group_id and m.active_from<=p_on_date
        and (m.active_to is null or p_on_date<m.active_to))
  ));
$function$

;

CREATE OR REPLACE FUNCTION private.player_in_my_group(requested_player_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists(select 1 from public.players p where p.id=requested_player_id and (
    (select private.has_group(p.group_id)) or exists(select 1 from public.player_group_memberships m
      where m.player_id=p.id and m.active_from<=(now() at time zone 'Europe/Kyiv')::date
        and (m.active_to is null or (now() at time zone 'Europe/Kyiv')::date<m.active_to)
        and (select private.has_group(m.group_id)))
  ));
$function$

;

CREATE OR REPLACE FUNCTION private.transfer_player_group(p_player_id uuid, p_target_group_id uuid, p_expected_updated_at timestamp with time zone)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare target public.players%rowtype;
begin
  if (select auth.uid()) is null then raise exception 'Group access required' using errcode='42501'; end if;
  select * into target from public.players where id=p_player_id and is_active for update;
  if target.id is null or not private.can_manage_player_group(target.group_id)
    or not private.can_manage_player_group(p_target_group_id) then
    raise exception 'Group access required' using errcode='42501';
  end if;
  if p_expected_updated_at is null or target.updated_at is distinct from p_expected_updated_at then
    raise exception 'PLAYER_CHANGED_RELOAD' using errcode='40001';
  end if;
  if p_target_group_id is null or p_target_group_id=target.group_id then
    raise exception 'DIFFERENT_GROUP_REQUIRED' using errcode='22023';
  end if;
  perform id from public.groups where id=p_target_group_id and is_active and group_kind in ('age','location') for update;
  if not found then raise exception 'ACTIVE_GROUP_REQUIRED' using errcode='22023'; end if;
  if exists(select 1 from public.players where group_id=p_target_group_id and is_active
    and lower(trim(full_name))=lower(trim(target.full_name)) and id<>p_player_id) then
    raise exception 'PLAYER_NAME_AMBIGUOUS' using errcode='23505';
  end if;
  update public.players set group_id=p_target_group_id,updated_by=(select auth.uid()) where id=p_player_id;
  insert into public.audit_log(actor_id,action,entity_type,entity_id,old_values,new_values)
    values((select auth.uid()),'transfer','players',p_player_id,
      jsonb_build_object('group_id',target.group_id),jsonb_build_object('group_id',p_target_group_id));
  return p_player_id;
end;
$function$

;

CREATE OR REPLACE FUNCTION private.validate_goalkeeper_membership()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not exists(select 1 from public.groups where id=new.group_id and group_kind='goalkeeper' and is_active)
    or not exists(select 1 from public.players p join public.groups g on g.id=p.group_id
      where p.id=new.player_id and g.group_kind in ('age','location')) then
    raise exception 'AGE_PLAYER_AND_GOALKEEPER_GROUP_REQUIRED' using errcode='23514';
  end if;
  new.updated_at:=now();
  return new;
end;
$function$

;

CREATE OR REPLACE FUNCTION public.archive_player(p_player_id uuid, p_expected_updated_at timestamp with time zone)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare target public.players%rowtype;
begin
  select * into target from public.players where id=p_player_id and is_active for update;
  if target.id is null or not private.can_manage_player_group(target.group_id) then
    raise exception 'Group access required' using errcode='42501';
  end if;
  if p_expected_updated_at is null or target.updated_at is distinct from p_expected_updated_at then
    raise exception 'PLAYER_CHANGED_RELOAD' using errcode='40001';
  end if;
  update public.players set is_active=false,active_to=greatest(current_date,active_from),updated_by=(select auth.uid()) where id=p_player_id;
end;
$function$

;

CREATE OR REPLACE FUNCTION private.require_primary_age_group()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not exists(select 1 from public.groups where id=new.group_id and group_kind in ('age','location')) then
    raise exception 'PRIMARY_AGE_GROUP_REQUIRED' using errcode='23514';
  end if;
  return new;
end;
$function$

;

CREATE OR REPLACE FUNCTION private.guard_active_group_use()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if tg_table_name='players' then
    if not new.is_active then return new; end if;
  elsif tg_table_name='player_group_memberships' then
    if new.active_to is not null and new.active_to<=(now() at time zone 'Europe/Kyiv')::date then return new; end if;
  elsif tg_table_name='events' then
    if new.status<>'scheduled' or new.start_at+make_interval(mins=>new.duration_minutes)<=now() then return new; end if;
  elsif tg_table_name='coach_group_assignments' then
    if not new.is_active then return new; end if;
  end if;
  perform 1 from public.groups where id=new.group_id and is_active for share;
  if not found then raise exception 'GROUP_INACTIVE' using errcode='23514'; end if;
  return new;
end; $function$

;

CREATE OR REPLACE FUNCTION private.invalidate_membership_register()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare changed_from date;
begin
  changed_from:=case when tg_op='UPDATE' and new.active_to is distinct from old.active_to then least(coalesce(new.active_to,'infinity'::date),coalesce(old.active_to,'infinity'::date)) else new.active_from end;
  update public.training_register_completions c set completed_at=null,updated_at=now()
    from public.events e where c.event_id=e.id and e.group_id=new.group_id
      and (e.start_at at time zone 'Europe/Kyiv')::date>=changed_from;
  return new;
end;
$function$

;
create trigger players_primary_age_group before insert or update of group_id on players for each row execute function private.require_primary_age_group();
create trigger players_guard_active_group before insert or update of group_id,is_active on players for each row execute function private.guard_active_group_use();
create trigger players_set_updated_at before update on players for each row execute function private.set_updated_at();
create trigger goalkeeper_membership_validate before insert or update on player_group_memberships for each row execute function private.validate_goalkeeper_membership();
create trigger membership_register_changed after insert or update on player_group_memberships for each row execute function private.invalidate_membership_register();
create trigger memberships_guard_active_group before insert or update of group_id,active_from,active_to on player_group_memberships for each row execute function private.guard_active_group_use();
alter table players enable row level security;
alter table player_group_memberships enable row level security;
create policy players_read_group on players for select to authenticated using ((select private.is_admin()) or (select private.player_in_my_group(id)));
create policy players_admin_all on players for all to authenticated using ((select private.is_admin())) with check((select private.is_admin()));
create policy membership_read on player_group_memberships for select to authenticated using ((select private.is_admin()) or (select private.has_group(group_id)) or (select private.player_in_my_group(player_id)));
grant select,insert,update,delete on players to authenticated;
grant select on player_group_memberships,profiles to authenticated;
revoke all on all functions in schema private from public,anon;
grant execute on all functions in schema private to authenticated,service_role;

create function public.player_group_labels(p_player_id uuid) returns table(group_id uuid,code text,is_primary boolean,active_from date,active_to date) language sql stable security invoker set search_path='' as $$select * from private.player_group_labels(p_player_id)$$;
-- Unrelated methodology permissions are denied in this focused fixture.
create function private.has_assigned_age(integer) returns boolean language sql as $$select false$$;
create table methodology_materials(file_asset_id uuid,age_from integer,age_to integer);
create table methodology_sections(id uuid,is_active boolean);
create table methodology_section_materials(file_asset_id uuid,section_id uuid,is_active boolean);
create table event_materials(file_asset_id uuid,event_id uuid);
create table player_photos(file_asset_id uuid,player_id uuid);
