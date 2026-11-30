-- Synthetic schema for the numbered-team migration and its permission checks.
alter table public.groups add column cohort_birth_year integer;
alter table public.groups add column location_id uuid;
alter table public.groups add constraint groups_shape_v6 check(true);
create unique index groups_code_key on public.groups(code);
create unique index groups_location_category_key on public.groups(location_id,team_suffix) where group_kind='location';
create table public.venues(id uuid primary key default gen_random_uuid(),name text,venue_type text,is_active boolean default true,parent_venue_id uuid,created_by uuid,updated_by uuid);
create table public.club_locations(id uuid primary key default gen_random_uuid(),school_number integer unique,name text,venue_id uuid references public.venues(id),is_active boolean default true);
create table public.audit_log(id bigint generated always as identity,actor_id uuid,action text,entity_type text,entity_id uuid,new_values jsonb,metadata jsonb);
create table public.file_assets(id uuid primary key default gen_random_uuid(),owner_id uuid,bucket text,context_type text,context_group_id uuid,context_age integer);
alter table public.file_assets enable row level security;
grant select,insert,update on public.venues,public.club_locations,public.audit_log,public.file_assets to authenticated;
grant usage,select on sequence public.audit_log_id_seq to authenticated;
create policy fixture_file_read on public.file_assets for select to authenticated using(owner_id=(select auth.uid()));
create policy file_assets_owner_insert on public.file_assets for insert to authenticated with check(((owner_id = ( SELECT auth.uid() AS uid)) AND (( SELECT private.is_admin() AS is_admin) OR ((context_group_id IS NOT NULL) AND ( SELECT private.has_group(file_assets.context_group_id) AS has_group) AND (((bucket = 'player-photos'::text) AND (context_type = 'player_photo'::text) AND (context_age IS NULL)) OR ((bucket = 'task-documents'::text) AND (EXISTS ( SELECT 1
   FROM groups g
  WHERE ((g.id = file_assets.context_group_id) AND (((g.group_kind = 'age'::text) AND (file_assets.context_age = COALESCE(g.display_age, g.age))) OR ((g.group_kind = 'goalkeeper'::text) AND (file_assets.context_age IS NULL)) OR ((g.group_kind = 'location'::text) AND (((g.team_suffix = 'A'::text) AND ((file_assets.context_age >= 6) AND (file_assets.context_age <= 8))) OR ((g.team_suffix = 'B'::text) AND ((file_assets.context_age >= 9) AND (file_assets.context_age <= 12))) OR ((g.team_suffix = 'C'::text) AND ((file_assets.context_age >= 13) AND (file_assets.context_age <= 17))) OR ((g.team_suffix = 'Junior'::text) AND ((file_assets.context_age IS NULL) OR ((file_assets.context_age >= 6) AND (file_assets.context_age <= 17))))))))))))))));
CREATE OR REPLACE FUNCTION private.create_location_group(p_school_number integer, p_category text, p_request_id uuid, p_location_name text, p_venue_id uuid)
 RETURNS groups
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  category text := case when lower(btrim(p_category))='junior' then 'Junior' else upper(btrim(coalesce(p_category,''))) end;
  target public.groups%rowtype;
  place public.club_locations%rowtype;
  selected_venue uuid;
begin
  if not (select private.is_admin()) then raise exception 'MFA_REQUIRED' using errcode='42501'; end if;
  if p_school_number is null or p_school_number not between 1 and 9999 or category not in ('A','B','C','Junior') or p_request_id is null then
    raise exception 'INVALID_LOCATION_GROUP' using errcode='22023';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(6321092026);
  select * into target from public.groups where id=p_request_id;
  if found then
    if target.group_kind<>'location' or target.team_suffix is distinct from category
      or not exists(select 1 from public.club_locations where id=target.location_id and school_number=p_school_number) then
      raise exception 'INVALID_GROUP_REQUEST' using errcode='22023';
    end if;
    return target;
  end if;
  select * into place from public.club_locations where school_number=p_school_number for update;
  if not found then
    insert into public.club_locations(school_number,name)
    values(p_school_number,coalesce(nullif(btrim(p_location_name),''),'ЗОШ № '||p_school_number::text)) returning * into place;
  end if;
  if not place.is_active then raise exception 'LOCATION_INACTIVE' using errcode='22023'; end if;
  if exists(select 1 from public.groups where location_id=place.id and team_suffix=category) then
    raise exception 'GROUP_ALREADY_EXISTS' using errcode='23505';
  end if;
  if place.venue_id is null then
    if p_venue_id is null then
      insert into public.venues(name,venue_type,created_by,updated_by)
      values('Спортивний зал '||place.name,'hall',(select auth.uid()),(select auth.uid())) returning id into selected_venue;
    else
      select id into selected_venue from public.venues where id=p_venue_id and is_active and venue_type<>'away' and parent_venue_id is null for share;
      if not found then raise exception 'INVALID_LOCATION_VENUE' using errcode='22023'; end if;
    end if;
    update public.club_locations set venue_id=selected_venue where id=place.id returning * into place;
  elsif p_venue_id is not null and p_venue_id is distinct from place.venue_id then
    raise exception 'LOCATION_VENUE_CHANGED' using errcode='40001';
  end if;
  insert into public.groups(id,code,display_code,age,team_suffix,group_kind,location_id,is_active)
  values(p_request_id,'Локація № '||p_school_number::text||' '||category,'Локація № '||p_school_number::text||' '||category,null,category,'location',place.id,true)
  returning * into target;
  insert into public.audit_log(actor_id,action,entity_type,entity_id,new_values)
  values((select auth.uid()),'create','groups',target.id,jsonb_build_object('code',target.code,'location_id',place.id));
  return target;
end; $function$;
revoke all on function private.create_location_group(integer,text,uuid,text,uuid) from public,anon;
grant execute on function private.create_location_group(integer,text,uuid,text,uuid) to authenticated,service_role;
create function public.create_location_group(p_school_number integer,p_category text,p_request_id uuid,p_location_name text default null,p_venue_id uuid default null)
returns public.groups language sql security invoker set search_path='' as $$
select private.create_location_group(p_school_number,p_category,p_request_id,p_location_name,p_venue_id);
$$;
revoke all on function public.create_location_group(integer,text,uuid,text,uuid) from public,anon;
grant execute on function public.create_location_group(integer,text,uuid,text,uuid) to authenticated,service_role;
