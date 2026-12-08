begin;
set local lock_timeout='5s';
lock table public.location_schedule_entries in share row exclusive mode;

-- Preserve every existing occurrence, including all names and times. The first
-- occurrence retains its old entry ID; additional weekdays get independent IDs.
create temporary table expanded_location_schedule on commit drop as
  select case when slot.ordinality=1 then e.id else gen_random_uuid()::text end id,
    e.school_number,e.sort_order,e.group_name,e.coach_names,
    jsonb_build_array(slot.value) weekly_slots,slot.ordinality
  from public.location_schedule_entries e
  cross join lateral jsonb_array_elements(e.weekly_slots) with ordinality slot(value,ordinality);
update public.location_schedule_entries e set weekly_slots=x.weekly_slots
  from expanded_location_schedule x where x.ordinality=1 and x.id=e.id;
insert into public.location_schedule_entries(id,school_number,sort_order,group_name,coach_names,weekly_slots)
  select id,school_number,sort_order,group_name,coach_names,weekly_slots
  from expanded_location_schedule where ordinality>1;

alter table public.location_schedule_entries add column updated_at timestamptz not null default now();
create trigger location_schedule_set_updated_at before update on public.location_schedule_entries
  for each row execute function private.set_updated_at();

create function private.valid_location_schedule_slot(slots jsonb) returns boolean
language plpgsql immutable security invoker set search_path='' as $$
declare s jsonb;
begin
  if slots is null or jsonb_typeof(slots)<>'array' then return false; end if;
  if jsonb_array_length(slots)<>1 then return false; end if;
  s:=slots->0;
  if jsonb_typeof(s)<>'object' or jsonb_typeof(s->'weekday') is distinct from 'number'
    or coalesce(s->>'weekday','') !~ '^[1-7]$' then return false; end if;
  if jsonb_typeof(s->'start_time') is distinct from 'string'
    or coalesce(s->>'start_time','') !~ '^([01][0-9]|2[0-3]):[0-5][0-9](:00)?$' then return false; end if;
  -- A pre-existing start-only reference remains readable; new editor requires an end.
  if s->>'end_time' is null then return true; end if;
  if jsonb_typeof(s->'end_time') is distinct from 'string'
    or (s->>'end_time') !~ '^([01][0-9]|2[0-3]):[0-5][0-9](:00)?$' then return false; end if;
  return left(s->>'end_time',5)>left(s->>'start_time',5);
end $$;
revoke all on function private.valid_location_schedule_slot(jsonb) from public,anon;
grant execute on function private.valid_location_schedule_slot(jsonb) to authenticated,service_role;
alter table public.location_schedule_entries add constraint location_schedule_single_slot
  check(private.valid_location_schedule_slot(weekly_slots));

grant insert,update on public.location_schedule_entries to authenticated;
create policy location_schedule_admin_insert on public.location_schedule_entries
  for insert to authenticated with check ((select private.is_admin()));
create policy location_schedule_admin_update on public.location_schedule_entries
  for update to authenticated using ((select private.is_admin())) with check ((select private.is_admin()));
create function private.remove_location_schedule_entry(p_id text,p_expected_updated_at timestamptz)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_updated_at timestamptz;
begin
  if not (select private.is_admin()) then raise exception 'MFA_REQUIRED' using errcode='42501'; end if;
  if p_id is null or btrim(p_id)='' then raise exception 'LOCATION_INVALID_ID' using errcode='22023'; end if;
  select updated_at into v_updated_at from public.location_schedule_entries where id=p_id for update;
  if not found then return jsonb_build_object('id',p_id,'removed',true); end if;
  if p_expected_updated_at is distinct from v_updated_at then raise exception 'LOCATION_SCHEDULE_CHANGED' using errcode='40001'; end if;
  delete from public.location_schedule_entries where id=p_id;
  return jsonb_build_object('id',p_id,'removed',true);
end $$;
revoke all on function private.remove_location_schedule_entry(text,timestamptz) from public,anon;
grant execute on function private.remove_location_schedule_entry(text,timestamptz) to authenticated,service_role;
create function public.remove_location_schedule_entry(p_id text,p_expected_updated_at timestamptz)
returns jsonb language sql security invoker set search_path='' as $$
  select private.remove_location_schedule_entry(p_id,p_expected_updated_at);
$$;
revoke all on function public.remove_location_schedule_entry(text,timestamptz) from public,anon;
grant execute on function public.remove_location_schedule_entry(text,timestamptz) to authenticated,service_role;

commit;
