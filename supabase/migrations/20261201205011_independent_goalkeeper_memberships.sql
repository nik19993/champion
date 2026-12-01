-- Removing one participation must not deactivate another participation.
set local lock_timeout='5s';
alter table public.players alter column group_id drop not null;
comment on column public.players.group_id is 'Current main/location group; null for goalkeeper-only players. One canonical profile is retained.';

create or replace function private.require_primary_age_group()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if new.group_id is null then
    if new.is_active and not exists(select 1 from public.player_group_memberships m join public.groups g on g.id=m.group_id
      where m.player_id=new.id and g.group_kind='goalkeeper' and g.is_active
        and (m.active_to is null or (m.active_from<m.active_to and m.active_to>(now() at time zone 'Europe/Kyiv')::date))) then
      raise exception 'ACTIVE_MEMBERSHIP_REQUIRED' using errcode='23514';
    end if;
  elsif not exists(select 1 from public.groups where id=new.group_id and group_kind in ('age','location')) then
    raise exception 'PRIMARY_AGE_GROUP_REQUIRED' using errcode='23514';
  end if;
  return new;
end; $$;

create or replace function private.validate_goalkeeper_membership()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if not exists(select 1 from public.groups where id=new.group_id and group_kind='goalkeeper'
       and (is_active or new.active_to<=(now() at time zone 'Europe/Kyiv')::date))
     or not exists(select 1 from public.players where id=new.player_id) then
    raise exception 'PLAYER_AND_GOALKEEPER_GROUP_REQUIRED' using errcode='23514';
  end if;
  new.updated_at:=now();
  return new;
end; $$;

create or replace function private.set_player_goalkeeper_group(p_player_id uuid,p_group_id uuid,p_expected_group_id uuid default null)
returns uuid language plpgsql security definer set search_path='' as $$
declare target public.players%rowtype; current_membership public.player_group_memberships%rowtype; result_id uuid; v_admin boolean;
begin
  if (select auth.uid()) is null or not (select private.is_active_user()) then raise exception 'MEMBERSHIP_ACCESS_DENIED' using errcode='42501'; end if;
  v_admin:=(select private.is_admin());
  select * into target from public.players where id=p_player_id and is_active for update;
  if target.id is null then raise exception 'ACTIVE_PLAYER_REQUIRED' using errcode='22023'; end if;
  select * into current_membership from public.player_group_memberships where player_id=p_player_id and active_to is null for update;
  if not (v_admin or (current_membership.id is not null and (select private.has_group(current_membership.group_id))
      and exists(select 1 from public.profiles where id=(select auth.uid()) and role='coach' and status='active'))) then
    raise exception 'MEMBERSHIP_ACCESS_DENIED' using errcode='42501';
  end if;
  if current_membership.group_id is not distinct from p_group_id then return current_membership.id; end if;
  if current_membership.group_id is distinct from p_expected_group_id then raise exception 'MEMBERSHIP_CHANGED_RELOAD' using errcode='40001'; end if;
  if p_group_id is not null then
    perform 1 from public.groups where id=p_group_id and is_active and group_kind='goalkeeper' for share;
    if not found then raise exception 'GOALKEEPER_GROUP_REQUIRED' using errcode='22023'; end if;
  end if;
  if current_membership.id is not null then
    update public.player_group_memberships set active_to=greatest(active_from,(now() at time zone 'Europe/Kyiv')::date),updated_by=(select auth.uid()) where id=current_membership.id;
  end if;
  if p_group_id is not null then
    insert into public.player_group_memberships(player_id,group_id,created_by,updated_by)
      values(p_player_id,p_group_id,(select auth.uid()),(select auth.uid())) returning id into result_id;
  elsif target.group_id is null then
    update public.players set is_active=false,active_to=greatest(active_from,(now() at time zone 'Europe/Kyiv')::date),updated_by=(select auth.uid()) where id=p_player_id;
  end if;
  return result_id;
end; $$;

-- A structured acknowledgement distinguishes confirmed removal from an empty response.
create function public.save_goalkeeper_membership(p_player_id uuid,p_group_id uuid,p_expected_group_id uuid)
returns jsonb language sql security invoker set search_path='' as $$
  select jsonb_build_object('player_id',p_player_id,'group_id',p_group_id,'membership_id',private.set_player_goalkeeper_group(p_player_id,p_group_id,p_expected_group_id));
$$;
revoke all on function public.save_goalkeeper_membership(uuid,uuid,uuid) from public,anon;
grant execute on function public.save_goalkeeper_membership(uuid,uuid,uuid) to authenticated,service_role;

-- Only destination labels are shared; this grants no access to the other group's roster.
create function private.goalkeeper_group_options(p_player_id uuid)
returns table(group_id uuid,code text) language plpgsql stable security definer set search_path='' as $$
begin
  if (select auth.uid()) is null or not ((select private.is_admin()) or (
    exists(select 1 from public.profiles where id=(select auth.uid()) and role='coach' and status='active')
    and exists(select 1 from public.player_group_memberships m where m.player_id=p_player_id and m.active_to is null and (select private.has_group(m.group_id)))
  )) then raise exception 'MEMBERSHIP_ACCESS_DENIED' using errcode='42501'; end if;
  return query select g.id,coalesce(g.display_code,g.code) from public.groups g where g.is_active and g.group_kind='goalkeeper' order by g.code,g.id;
end; $$;
revoke all on function private.goalkeeper_group_options(uuid) from public,anon;
grant execute on function private.goalkeeper_group_options(uuid) to authenticated,service_role;
create function public.goalkeeper_group_options(p_player_id uuid)
returns table(group_id uuid,code text) language sql stable security invoker set search_path='' as $$
  select * from private.goalkeeper_group_options(p_player_id);
$$;
revoke all on function public.goalkeeper_group_options(uuid) from public,anon;
grant execute on function public.goalkeeper_group_options(uuid) to authenticated,service_role;

create function private.archive_primary_player(p_player_id uuid,p_expected_updated_at timestamptz)
returns void language plpgsql security definer set search_path='' as $$
declare target public.players%rowtype; keep_goalkeeper boolean;
begin
  if (select auth.uid()) is null or not (select private.is_active_user()) then raise exception 'PRIMARY_GROUP_ACCESS_REQUIRED' using errcode='42501'; end if;
  select * into target from public.players where id=p_player_id and is_active for update;
  if target.id is null or target.group_id is null or not private.can_manage_player_group(target.group_id) then
    raise exception 'PRIMARY_GROUP_ACCESS_REQUIRED' using errcode='42501';
  end if;
  if p_expected_updated_at is null or target.updated_at is distinct from p_expected_updated_at then raise exception 'PLAYER_CHANGED_RELOAD' using errcode='40001'; end if;
  select exists(select 1 from public.player_group_memberships m join public.groups g on g.id=m.group_id where m.player_id=p_player_id and g.is_active and g.group_kind='goalkeeper'
    and (m.active_to is null or (m.active_from<m.active_to and m.active_to>(now() at time zone 'Europe/Kyiv')::date))) into keep_goalkeeper;
  update public.players set group_id=case when keep_goalkeeper then null else target.group_id end,is_active=keep_goalkeeper,
    active_to=case when keep_goalkeeper then null else greatest(active_from,(now() at time zone 'Europe/Kyiv')::date) end,updated_by=(select auth.uid()) where id=p_player_id;
  update public.training_register_completions c set completed_at=null,updated_at=now() from public.events e where c.event_id=e.id and e.group_id=target.group_id
    and (e.start_at at time zone 'Europe/Kyiv')::date>=(now() at time zone 'Europe/Kyiv')::date;
end; $$;
revoke all on function private.archive_primary_player(uuid,timestamptz) from public,anon;
grant execute on function private.archive_primary_player(uuid,timestamptz) to authenticated,service_role;
create or replace function public.archive_player(p_player_id uuid,p_expected_updated_at timestamptz)
returns void language sql security invoker set search_path='' as $$
  select private.archive_primary_player(p_player_id,p_expected_updated_at);
$$;
CREATE OR REPLACE FUNCTION private.group_player_ids(p_group_id uuid, p_on_date date DEFAULT NULL::date)
 RETURNS TABLE(player_id uuid, primary_group_code text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not ((select private.is_admin()) or (select private.has_group(p_group_id))) then
    raise exception 'GROUP_ACCESS_DENIED' using errcode='42501'; end if;
  return query select p.id,coalesce(g.display_code,g.code,'Без основної групи') from public.players p left join public.groups g on g.id=p.group_id
    where p.is_active and private.player_in_group_on(p.id,p_group_id,coalesce(p_on_date,(now() at time zone 'Europe/Kyiv')::date)) order by p.full_name,p.id;
end;
$function$;


CREATE OR REPLACE FUNCTION private.can_read_file_asset(requested_asset_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists (
    select 1
    from public.file_assets asset
    where asset.id = requested_asset_id
      and (
        (select private.is_admin())
        or asset.owner_id = (select auth.uid())
        or (
          asset.scan_status = 'clean'
          and (select private.is_active_user())
          and (
            (asset.context_group_id is not null and (select private.has_group(asset.context_group_id)))
            or (asset.context_age is not null and (select private.has_assigned_age(asset.context_age)))
            or exists (
              select 1 from public.methodology_materials m
              where m.file_asset_id = asset.id
                and exists (
                  select 1
                  from generate_series(m.age_from::integer, m.age_to::integer) as ages(age)
                  where (select private.has_assigned_age(ages.age))
                )
            )
            or exists (
              select 1
              from public.methodology_section_materials sm
              join public.methodology_sections s on s.id = sm.section_id
              where sm.file_asset_id = asset.id and sm.is_active and s.is_active
            )
            or exists (
              select 1 from public.event_materials em
              join public.events e on e.id = em.event_id
              where em.file_asset_id = asset.id and (select private.has_group(e.group_id))
            )
            or exists (
              select 1 from public.player_photos pp
              join public.players p on p.id = pp.player_id
              where pp.file_asset_id = asset.id and (select private.player_in_my_group(p.id))
            )
          )
        )
      )
  );
$function$;


CREATE OR REPLACE FUNCTION private.prepare_behavior_card()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  player_group_id uuid;
  event_group_id uuid;
  linked_event_type text;
  coach_name text;
begin
  if tg_op = 'UPDATE' and not (select private.is_admin()) then
    if (to_jsonb(new) - array['month', 'is_voided', 'voided_at', 'voided_by', 'void_reason', 'updated_at'])
       is distinct from
       (to_jsonb(old) - array['month', 'is_voided', 'voided_at', 'voided_by', 'void_reason', 'updated_at'])
       or old.is_voided
       or not new.is_voided
       or new.voided_by <> (select auth.uid())
       or nullif(trim(coalesce(new.void_reason, '')), '') is null then
      raise exception 'ONLY_CARD_VOIDING_IS_ALLOWED' using errcode = '42501';
    end if;
  end if;

  select player.group_id into player_group_id
  from public.players player
  where player.id = new.player_id;
  if not (private.player_in_group_on(new.player_id,new.group_id,new.occurred_on) or exists(select 1 from public.attendance_records r join public.attendance_sessions s on s.id=r.session_id where r.player_id=new.player_id and s.event_id=new.event_id)) then
    raise exception 'PLAYER_GROUP_MISMATCH' using errcode = '23514';
  end if;

  if new.event_id is null then
    raise exception 'BEHAVIOR_CARD_EVENT_REQUIRED' using errcode = '23514';
  end if;

  select event_row.group_id, event_row.event_type::text
  into event_group_id, linked_event_type
  from public.events event_row
  where event_row.id = new.event_id;
  if event_group_id is null or event_group_id <> new.group_id then
    raise exception 'EVENT_GROUP_MISMATCH' using errcode = '23514';
  end if;
  if linked_event_type <> 'training' then
    raise exception 'BEHAVIOR_CARD_TRAINING_ONLY' using errcode = '23514';
  end if;

  if tg_op = 'INSERT' and new.coach_id is null then new.coach_id := (select auth.uid()); end if;
  select profile.full_name into coach_name
  from public.profiles profile
  where profile.id = new.coach_id;
  new.coach_name_snapshot := coalesce(nullif(trim(new.coach_name_snapshot), ''), coach_name, 'Видалений тренер');
  new.updated_at := now();
  return new;
end;
$function$;


CREATE OR REPLACE FUNCTION private.prepare_parent_contact_action()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  player_group_id uuid;
  coach_name text;
begin
  select p.group_id into player_group_id from public.players p where p.id = new.player_id;
  if not private.player_in_group_on(new.player_id,new.group_id,(coalesce(new.contacted_at,now()) at time zone 'Europe/Kyiv')::date) then
    raise exception 'PLAYER_GROUP_MISMATCH' using errcode = '23514';
  end if;
  if new.coach_id is null then new.coach_id := (select auth.uid()); end if;
  if new.created_by is null then new.created_by := (select auth.uid()); end if;
  select p.full_name into coach_name from public.profiles p where p.id = new.coach_id;
  new.coach_name_snapshot := coalesce(nullif(trim(new.coach_name_snapshot), ''), coach_name, 'Видалений тренер');
  return new;
end;
$function$;


CREATE OR REPLACE FUNCTION private.validate_monthly_star_award()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  player_group_id uuid;
  theme_month date;
  active_cards integer;
begin
  select p.group_id into player_group_id from public.players p where p.id = new.player_id;
  if not (tg_op='UPDATE' and new.revoked_at is not null and new.player_id=old.player_id and new.group_id=old.group_id and new.month=old.month)
    and (not private.player_in_group_on(new.player_id,new.group_id,least((new.month+interval '1 month'-interval '1 day')::date,(now() at time zone 'Europe/Kyiv')::date))) then
    raise exception 'PLAYER_GROUP_MISMATCH' using errcode = '23514';
  end if;

  select t.month into theme_month from public.monthly_star_themes t where t.id = new.theme_id;
  if theme_month is null or theme_month <> new.month then
    raise exception 'THEME_MONTH_MISMATCH' using errcode = '23514';
  end if;

  if new.revoked_at is null then
    select count(*)::integer into active_cards
    from public.player_behavior_cards c
    where c.player_id = new.player_id and c.month = new.month and not c.is_voided;
    if active_cards >= 4 then
      raise exception 'PLAYER_INELIGIBLE_FOR_MONTHLY_STAR' using errcode = '23514';
    end if;
  end if;

  if tg_op = 'INSERT' and new.selected_by is null then new.selected_by := (select auth.uid()); end if;
  new.updated_by := (select auth.uid());
  new.updated_at := now();
  return new;
end;
$function$;


CREATE OR REPLACE FUNCTION private.validate_physical_test_result()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  player_age smallint;
  player_group_id uuid;
  selected_metric public.evaluation_metrics%rowtype;
  selected_field public.evaluation_metric_fields%rowtype;
  selected_session public.physical_test_sessions%rowtype;
begin
  select target_group.age, target_group.id
  into player_age, player_group_id
  from public.players player
  join public.groups target_group on target_group.id = player.group_id
  where player.id = new.player_id;

  if player_age is null then
    select case
      when player.birth_date is not null
        then extract(year from age(new.measured_on, player.birth_date))::smallint
      when player.birth_year is not null
        then extract(year from new.measured_on)::smallint - player.birth_year
      else null
    end
    into player_age
    from public.players player
    where player.id = new.player_id;
  end if;

  if player_age is null or player_age not between 6 and 17 then
    raise exception 'PLAYER_AGE_REQUIRED_FOR_PHYSICAL_TEST'
      using errcode = '23514';
  end if;

  if new.metric_id is not null then
    select * into selected_metric
    from public.evaluation_metrics metric
    where metric.id = new.metric_id
      and metric.kind = 'physical_preparedness'
      and metric.is_active
      and (metric.age_from is null or player_age between metric.age_from and metric.age_to);
  else
    select * into selected_metric
    from public.evaluation_metrics metric
    where metric.kind = 'physical_preparedness'
      and metric.is_active
      and lower(metric.name) = lower(trim(new.metric_name))
      and (metric.age_from is null or player_age between metric.age_from and metric.age_to)
    order by case when metric.age_from is null then 1 else 0 end, metric.sort_order, metric.id
    limit 1;
  end if;

  if selected_metric.id is null then
    raise exception 'EVALUATION_METRIC_NOT_FOUND_FOR_PLAYER_AGE: %',
      coalesce(new.metric_name, new.metric_id::text, '—')
      using errcode = '23503';
  end if;

  if new.field_id is not null then
    select * into selected_field
    from public.evaluation_metric_fields field
    where field.id = new.field_id
      and field.metric_id = selected_metric.id
      and field.is_active;
  elsif nullif(trim(coalesce(new.field_name, '')), '') is not null then
    select * into selected_field
    from public.evaluation_metric_fields field
    where field.metric_id = selected_metric.id
      and field.is_active
      and lower(field.label) = lower(trim(new.field_name));
  elsif (
    select count(*) from public.evaluation_metric_fields field
    where field.metric_id = selected_metric.id and field.is_active
  ) = 1 then
    select * into selected_field
    from public.evaluation_metric_fields field
    where field.metric_id = selected_metric.id and field.is_active
    limit 1;
  end if;

  if selected_field.id is null then
    raise exception 'EVALUATION_FIELD_NOT_FOUND: % / %',
      selected_metric.name, coalesce(new.field_name, new.field_id::text, '—')
      using errcode = '23503';
  end if;

  if new.session_id is not null then
    select * into selected_session
    from public.physical_test_sessions session
    where session.id = new.session_id;
    if selected_session.id is null
       or not private.player_in_group_on(new.player_id,selected_session.group_id,new.measured_on)
       or selected_session.measured_on <> new.measured_on then
      raise exception 'PHYSICAL_TEST_SESSION_MISMATCH'
        using errcode = '23514';
    end if;
  end if;

  new.metric_id := selected_metric.id;
  new.metric_name := selected_metric.name;
  new.field_id := selected_field.id;
  new.field_name := selected_field.label;
  new.unit := selected_field.unit;
  return new;
end;
$function$;


CREATE OR REPLACE FUNCTION public.save_player_coach_note(p_player_id uuid, p_note text)
 RETURNS timestamp with time zone
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  target_group_id uuid;
  actor_name text;
  prepared_note text;
  saved_at timestamptz := now();
begin
  select player.group_id into target_group_id
  from public.players player
  where player.id = p_player_id
    and player.is_active;

  select profile.full_name into actor_name
  from public.profiles profile
  where profile.id = (select auth.uid())
    and profile.role = 'coach'
    and profile.status = 'active';

  if not exists(select 1 from public.players where id=p_player_id and is_active)
     or actor_name is null
     or not (select private.player_in_my_group(p_player_id)) then
    raise exception 'PLAYER_COACH_NOTE_PERMISSION_DENIED'
      using errcode = '42501';
  end if;

  prepared_note := nullif(trim(coalesce(p_note, '')), '');
  if prepared_note is not null and char_length(prepared_note) > 2000 then
    raise exception 'PLAYER_COACH_NOTE_TOO_LONG'
      using errcode = '22001';
  end if;

  update public.players
  set coach_note = prepared_note,
      coach_note_author_id = (select auth.uid()),
      coach_note_author_name = actor_name,
      coach_note_updated_at = saved_at,
      updated_by = (select auth.uid())
  where id = p_player_id;

  return saved_at;
end;
$function$;


CREATE OR REPLACE FUNCTION private.save_uniform_order(p_player_id uuid, p_items jsonb, p_submit boolean, p_operation_id uuid, p_expected_updated_at timestamp with time zone)
 RETURNS uniform_requests
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_group uuid; v_coach boolean; v_admin boolean; v_order public.uniform_requests%rowtype;
  v_catalog public.uniform_catalog_items%rowtype; v_old public.uniform_request_items%rowtype;
  v_item jsonb; v_ready jsonb:='[]'; v_size text; v_color text; v_surname text; v_number smallint; v_quantity integer; v_id uuid;
begin
  if (select auth.uid()) is null or not (select private.is_active_user()) then raise exception 'UNAUTHORIZED' using errcode='42501'; end if;
  v_admin := (select private.is_admin());
  select role='coach' into v_coach from public.profiles where id=(select auth.uid());
  select group_id into v_group from public.players where id=p_player_id and is_active for update;
  if not found or not (v_admin or (coalesce(v_coach,false) and (select private.player_in_my_group(p_player_id)))) then
    raise exception 'UNIFORM_PERMISSION_DENIED' using errcode='42501';
  end if;
  if p_operation_id is null or p_submit is null or p_items is null or jsonb_typeof(p_items)<>'array' or jsonb_array_length(p_items)>100 then
    raise exception 'UNIFORM_INVALID_ITEMS' using errcode='22023';
  end if;
  -- A retry must find its committed result even when that order has since been issued.
  select * into v_order from public.uniform_requests where player_id=p_player_id and (last_operation_id=p_operation_id or creation_operation_id=p_operation_id) for update;
  if found then return v_order; end if;
  select * into v_order from public.uniform_requests where player_id=p_player_id and status<>'issued' for update;
  if found then
    if v_order.status='preparing' then raise exception 'UNIFORM_ORDER_LOCKED' using errcode='42501'; end if;
    if p_expected_updated_at is distinct from v_order.updated_at then raise exception 'UNIFORM_ORDER_CHANGED' using errcode='40001'; end if;
  elsif p_expected_updated_at is not null then
    raise exception 'UNIFORM_ORDER_CHANGED' using errcode='40001';
  end if;
  if p_submit and jsonb_array_length(p_items)=0 then raise exception 'UNIFORM_ITEM_REQUIRED' using errcode='22023'; end if;
  for v_item in select value from jsonb_array_elements(p_items) loop
    select * into v_catalog from public.uniform_catalog_items where id=(v_item->>'catalog_item_id')::uuid for share;
    if not found then raise exception 'UNIFORM_CATALOG_CHANGED' using errcode='22023'; end if;
    v_old:=null;
    if nullif(v_item->>'item_id','') is not null then
      select * into v_old from public.uniform_request_items where id=(v_item->>'item_id')::uuid and request_id=v_order.id;
      if not found or v_old.catalog_item_id<>v_catalog.id then raise exception 'UNIFORM_INVALID_ITEMS' using errcode='22023'; end if;
    end if;
    if not v_catalog.is_active then
      if v_old.id is null then raise exception 'UNIFORM_CATALOG_CHANGED' using errcode='22023'; end if;
      if v_item->>'size' is distinct from v_old.size or v_item->>'color' is distinct from v_old.color
        or (v_item->>'quantity')::integer is distinct from v_old.quantity
        or nullif(v_item->>'print_number','')::smallint is distinct from v_old.print_number
        or nullif(btrim(v_item->>'surname_print'),'') is distinct from v_old.surname_print then
        raise exception 'UNIFORM_RETIRED_ITEM_CHANGED' using errcode='22023';
      end if;
      v_ready:=v_ready||jsonb_build_array(to_jsonb(v_old)); continue;
    end if;
    if p_submit and nullif(v_item->>'expected_catalog_updated_at','')::timestamptz is distinct from v_catalog.updated_at then
      raise exception 'UNIFORM_PRICE_CHANGED' using errcode='40001';
    end if;
    v_size:=btrim(coalesce(v_item->>'size','')); v_color:=btrim(coalesce(v_item->>'color',''));
    if (v_item->>'quantity') is null or (v_item->>'quantity') !~ '^[0-9]{1,2}$' then raise exception 'UNIFORM_INVALID_QUANTITY' using errcode='22023'; end if;
    v_quantity:=(v_item->>'quantity')::integer;
    if v_quantity not between 1 and 99 then raise exception 'UNIFORM_INVALID_QUANTITY' using errcode='22023'; end if;
    if (p_submit and (v_size='' or v_color='')) or (v_size<>'' and not v_size=any(v_catalog.sizes))
      or (v_color<>'' and not v_color=any(v_catalog.colors)) then raise exception 'UNIFORM_SIZE_COLOR_REQUIRED' using errcode='22023'; end if;
    if nullif(v_item->>'print_number','') is not null and (v_item->>'print_number') !~ '^[0-9]{1,2}$' then raise exception 'UNIFORM_INVALID_NUMBER' using errcode='22023'; end if;
    v_number:=nullif(v_item->>'print_number','')::smallint;
    v_surname:=nullif(btrim(v_item->>'surname_print'),'');
    if (v_number is not null and not v_catalog.supports_number) or (v_surname is not null and not v_catalog.supports_surname)
      or length(coalesce(v_surname,''))>80 then raise exception 'UNIFORM_INVALID_PRINT' using errcode='22023'; end if;
    v_id:=coalesce(v_old.id,gen_random_uuid());
    v_ready:=v_ready||jsonb_build_array(jsonb_build_object('id',v_id,'catalog_item_id',v_catalog.id,'item_name',v_catalog.name,
      'size',v_size,'color',v_color,'quantity',v_quantity,'unit_price',v_catalog.unit_price,'print_number',v_number,'surname_print',v_surname,
      'number_print_price',case when v_number is not null then v_catalog.number_print_price else 0 end,
      'surname_print_price',case when v_surname is not null then v_catalog.surname_print_price else 0 end));
  end loop;
  if exists(select 1 from jsonb_array_elements(v_ready) x group by x->>'catalog_item_id',x->>'size',x->>'color',x->>'print_number',x->>'surname_print' having count(*)>1) then
    raise exception 'UNIFORM_DUPLICATE_ITEM' using errcode='22023';
  end if;
  if v_order.id is null then
    insert into public.uniform_requests(player_id,status,requested_by,updated_by,creation_operation_id)
      values(p_player_id,'not_ordered',(select auth.uid()),(select auth.uid()),p_operation_id) returning * into v_order;
  end if;
  delete from public.uniform_request_items where request_id=v_order.id;
  insert into public.uniform_request_items(id,request_id,catalog_item_id,item_name,size,color,quantity,unit_price,print_number,surname_print,number_print_price,surname_print_price,actor_id)
  select (x->>'id')::uuid,v_order.id,(x->>'catalog_item_id')::uuid,x->>'item_name',x->>'size',x->>'color',(x->>'quantity')::integer,
    (x->>'unit_price')::numeric,(x->>'print_number')::smallint,x->>'surname_print',(x->>'number_print_price')::numeric,(x->>'surname_print_price')::numeric,(select auth.uid())
  from jsonb_array_elements(v_ready) x;
  update public.uniform_requests set status=case when p_submit then 'requested'::public.uniform_status else 'not_ordered'::public.uniform_status end,
    number=null,surname_print=null,last_operation_id=p_operation_id,requested_by=case when p_submit then (select auth.uid()) else requested_by end,
    updated_by=(select auth.uid()) where id=v_order.id returning * into v_order;
  return v_order;
end $function$;


CREATE OR REPLACE FUNCTION private.guard_active_group_use()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if tg_table_name='players' then
    if not new.is_active then return new; end if;
    if new.group_id is null then
      perform 1 from public.player_group_memberships m join public.groups g on g.id=m.group_id
        where m.player_id=new.id and g.group_kind='goalkeeper' and g.is_active
          and (m.active_to is null or (m.active_from<m.active_to and m.active_to>(now() at time zone 'Europe/Kyiv')::date)) for share of g;
      if not found then raise exception 'ACTIVE_MEMBERSHIP_REQUIRED' using errcode='23514'; end if;
      return new;
    end if;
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
end; $function$;
