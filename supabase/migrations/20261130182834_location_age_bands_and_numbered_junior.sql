-- Location age bands, short display names and numbered Junior teams.
-- Existing IDs, canonical first-team codes, rosters, events and task rows stay intact.
set local lock_timeout='5s';

create or replace function private.location_min_age(category text) returns integer
language sql immutable set search_path='' as $$
  select case category when 'A' then 6 when 'B' then 9 when 'C' then 11 end;
$$;
create or replace function private.location_max_age(category text) returns integer
language sql immutable set search_path='' as $$
  select case category when 'A' then 8 when 'B' then 10 when 'C' then 13 end;
$$;
create or replace function private.location_curriculum_age_matches(category text, requested_age integer)
returns boolean language sql immutable set search_path='' as $$
  select coalesce(case category when 'Junior' then requested_age=7
    when 'A' then requested_age between 6 and 8
    when 'B' then requested_age between 9 and 10
    when 'C' then requested_age between 11 and 13 else false end,false);
$$;

alter table public.groups add column team_number smallint not null default 1;
alter table public.groups add constraint groups_team_number_check check (
  team_number between 1 and 99 and ((group_kind='location' and team_suffix='Junior') or team_number=1)
);
alter table public.groups drop constraint groups_shape_v6;
alter table public.groups add constraint groups_shape_v7 check (
  (group_kind='age' and age is not null and age between 6 and 17
    and ((age in (6,7) and team_suffix is null and code='U'||age::text)
      or (team_suffix is not null and team_suffix ~ '^[A-Z]$' and code='U'||age::text||team_suffix)))
  or (group_kind='goalkeeper' and age is null and team_suffix is not null
    and team_suffix in ('A','B','C') and code='Воротарі '||team_suffix)
  or (group_kind='location' and age is null and display_age is null and cohort_birth_year is null
    and team_suffix is not null and team_suffix in ('A','B','C','Junior')
    and code ~ '^Локація № [1-9][0-9]{0,3} (A|B|C|Junior)( [2-9]| [1-9][0-9])?$'
    and code='Локація № '||split_part(code,' ',3)||' '||team_suffix
      ||case when team_number>1 then ' '||team_number::text else '' end)
);
drop index public.groups_location_category_key;
create unique index groups_location_category_key on public.groups(location_id,team_suffix,team_number)
where group_kind='location';
update public.groups set display_code='Лок. №'||split_part(code,' ',3)||' '||team_suffix
  ||case when team_number>1 then ' '||team_number::text else '' end
where group_kind='location';

CREATE OR REPLACE FUNCTION private.create_location_group(p_school_number integer, p_category text, p_request_id uuid, p_location_name text, p_venue_id uuid, p_team_number integer)
 RETURNS public.groups
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  category text := case when lower(btrim(p_category))='junior' then 'Junior' else upper(btrim(coalesce(p_category,''))) end;
  target public.groups%rowtype;
  v_team_number integer := p_team_number;
  place public.club_locations%rowtype;
  selected_venue uuid;
begin
  if not (select private.is_admin()) then raise exception 'MFA_REQUIRED' using errcode='42501'; end if;
  if p_school_number is null or p_school_number not between 1 and 9999 or category not in ('A','B','C','Junior') or p_request_id is null or v_team_number is null or v_team_number not between 1 and 99 or (category<>'Junior' and v_team_number<>1) then
    raise exception 'INVALID_LOCATION_GROUP' using errcode='22023';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(6321092026);
  select * into target from public.groups where id=p_request_id;
  if found then
    if target.group_kind<>'location' or target.team_suffix is distinct from category or target.team_number is distinct from v_team_number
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
  if exists(select 1 from public.groups where location_id=place.id and team_suffix=category and groups.team_number=v_team_number) then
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
  insert into public.groups(id,code,display_code,age,team_suffix,group_kind,location_id,team_number,is_active)
  values(p_request_id,'Локація № '||p_school_number::text||' '||category||case when v_team_number>1 then ' '||v_team_number::text else '' end,'Лок. №'||p_school_number::text||' '||category||case when v_team_number>1 then ' '||v_team_number::text else '' end,null,category,'location',place.id,v_team_number,true)
  returning * into target;
  insert into public.audit_log(actor_id,action,entity_type,entity_id,new_values)
  values((select auth.uid()),'create','groups',target.id,jsonb_build_object('code',target.code,'location_id',place.id));
  return target;
end; $function$;

revoke all on function private.create_location_group(integer,text,uuid,text,uuid,integer) from public,anon;
grant execute on function private.create_location_group(integer,text,uuid,text,uuid,integer) to authenticated,service_role;

-- The original five-argument API continues to create/replay team 1.
create or replace function private.create_location_group(p_school_number integer,p_category text,p_request_id uuid,p_location_name text,p_venue_id uuid)
returns public.groups language sql security definer set search_path='' as $$
  select private.create_location_group(p_school_number,p_category,p_request_id,p_location_name,p_venue_id,1);
$$;
create function public.create_location_group(p_school_number integer,p_category text,p_request_id uuid,p_location_name text,p_venue_id uuid,p_team_number integer)
returns public.groups language sql security invoker set search_path='' as $$
  select private.create_location_group(p_school_number,p_category,p_request_id,p_location_name,p_venue_id,p_team_number);
$$;
revoke all on function public.create_location_group(integer,text,uuid,text,uuid,integer) from public,anon;
grant execute on function public.create_location_group(integer,text,uuid,text,uuid,integer) to authenticated,service_role;

-- Only the B/C upload age bands change; ownership, primary teams, photos,
-- goalkeepers and the existing Junior branch keep their current restrictions.
alter policy file_assets_owner_insert on public.file_assets with check (((owner_id = ( SELECT auth.uid() AS uid)) AND (( SELECT private.is_admin() AS is_admin) OR ((context_group_id IS NOT NULL) AND ( SELECT private.has_group(file_assets.context_group_id) AS has_group) AND (((bucket = 'player-photos'::text) AND (context_type = 'player_photo'::text) AND (context_age IS NULL)) OR ((bucket = 'task-documents'::text) AND (EXISTS ( SELECT 1
   FROM groups g
  WHERE ((g.id = file_assets.context_group_id) AND (((g.group_kind = 'age'::text) AND (file_assets.context_age = COALESCE(g.display_age, g.age))) OR ((g.group_kind = 'goalkeeper'::text) AND (file_assets.context_age IS NULL)) OR ((g.group_kind = 'location'::text) AND (((g.team_suffix = 'A'::text) AND ((file_assets.context_age >= 6) AND (file_assets.context_age <= 8))) OR ((g.team_suffix = 'B'::text) AND ((file_assets.context_age >= 9) AND (file_assets.context_age <= 10))) OR ((g.team_suffix = 'C'::text) AND ((file_assets.context_age >= 11) AND (file_assets.context_age <= 13))) OR ((g.team_suffix = 'Junior'::text) AND ((file_assets.context_age IS NULL) OR ((file_assets.context_age >= 6) AND (file_assets.context_age <= 17))))))))))))))));
notify pgrst,'reload schema';
