-- Rename user-facing Junior location labels to Kids; stable IDs and category keys
-- preserve memberships, permissions, curricula and legacy clients.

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
  values(p_request_id,'Локація № '||p_school_number::text||' '||category||case when v_team_number>1 then ' '||v_team_number::text else '' end,'Лок. №'||p_school_number::text||' '||(case when category='Junior' then 'Kids' else category end)||case when v_team_number>1 then ' '||v_team_number::text else '' end,null,category,'location',place.id,v_team_number,true)
  returning * into target;
  insert into public.audit_log(actor_id,action,entity_type,entity_id,new_values)
  values((select auth.uid()),'create','groups',target.id,jsonb_build_object('code',target.code,'location_id',place.id));
  return target;
end; $function$
;

revoke all on function private.create_location_group(integer,text,uuid,text,uuid,integer) from public,anon;
grant execute on function private.create_location_group(integer,text,uuid,text,uuid,integer) to authenticated,service_role;

update public.groups g
set display_code = 'Лок. №'||l.school_number::text||' Kids'||case when g.team_number>1 then ' '||g.team_number::text else '' end
from public.club_locations l
where g.location_id=l.id and g.group_kind='location' and g.team_suffix='Junior'
  and g.display_code is distinct from 'Лок. №'||l.school_number::text||' Kids'||case when g.team_number>1 then ' '||g.team_number::text else '' end;
