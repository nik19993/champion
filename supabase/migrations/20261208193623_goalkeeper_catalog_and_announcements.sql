begin;

alter table public.uniform_catalog_items
  add column category text not null default 'general'
  check (category in ('general','goalkeeper'));
alter table public.uniform_catalog_items drop constraint uniform_active_catalog_complete;
alter table public.uniform_catalog_items add constraint uniform_active_catalog_complete check
  (not is_active or (cardinality(colors)>0 and cardinality(sizes)>0
    and (unit_price is not null or category='goalkeeper')));

insert into public.uniform_catalog_items
  (sku,name,sizes,colors,image_key,category,unit_price,supports_number,supports_surname,surname_print_price,sort_order,is_active)
values
  ('gloves-cyclone','GK SAVE Cyclone grip',array['7','8','9','10'],array['Білий / жовтий / чорний'],'gloves-cyclone','goalkeeper',null,false,false,0,210,true),
  ('gloves-first','GK SAVE First grip',array['7','8','9','10'],array['Білий / жовтий / чорний'],'gloves-first','goalkeeper',null,false,false,0,220,true),
  ('gloves-prime','GK SAVE Prime grip',array['8','9','10'],array['Білий / жовтий / чорний'],'gloves-prime','goalkeeper',null,false,false,0,230,true),
  ('gloves-wildsave','GK SAVE WILDSAVE',array['5','6'],array['Чорний / фіолетовий / бірюзовий'],'gloves-wildsave','goalkeeper',null,false,false,0,240,true)
on conflict (sku) do nothing;

-- A separately named API keeps the old six-argument API unambiguous for open tabs.
create function private.manage_uniform_order_v2(
  p_order_id uuid,p_status text,p_note text,p_number_prices jsonb,
  p_operation_id uuid,p_expected_updated_at timestamptz,p_item_prices jsonb
) returns public.uniform_requests language plpgsql security definer set search_path='' as $$
declare v_order public.uniform_requests%rowtype; v_quote jsonb; v_price numeric;
begin
  if not (select private.is_admin()) then raise exception 'MFA_REQUIRED' using errcode='42501'; end if;
  if p_operation_id is null or p_item_prices is null or jsonb_typeof(p_item_prices)<>'array'
    or jsonb_array_length(p_item_prices)>100 then raise exception 'UNIFORM_INVALID_PRICE' using errcode='22023'; end if;
  select * into v_order from public.uniform_requests where id=p_order_id for update;
  if not found then raise exception 'UNIFORM_ORDER_NOT_FOUND' using errcode='P0002'; end if;
  if v_order.last_operation_id=p_operation_id then return v_order; end if;
  if p_expected_updated_at is distinct from v_order.updated_at then raise exception 'UNIFORM_ORDER_CHANGED' using errcode='40001'; end if;
  if jsonb_array_length(p_item_prices)>0 and v_order.status not in ('requested','preparing') then
    raise exception 'UNIFORM_ORDER_LOCKED' using errcode='22023';
  end if;
  for v_quote in select value from jsonb_array_elements(p_item_prices) loop
    v_price:=(v_quote->>'price')::numeric;
    if v_price is null or not v_price between 0 and 999999.99 then raise exception 'UNIFORM_INVALID_PRICE' using errcode='22023'; end if;
    update public.uniform_request_items set unit_price=v_price,actor_id=(select auth.uid())
      where id=(v_quote->>'item_id')::uuid and request_id=v_order.id and unit_price is null;
    if not found and not exists(select 1 from public.uniform_request_items
      where id=(v_quote->>'item_id')::uuid and request_id=v_order.id and unit_price=v_price) then
      raise exception 'UNIFORM_INVALID_ITEMS' using errcode='22023';
    end if;
  end loop;
  return private.manage_uniform_order(p_order_id,p_status,p_note,p_number_prices,p_operation_id,p_expected_updated_at);
end $$;
revoke all on function private.manage_uniform_order_v2(uuid,text,text,jsonb,uuid,timestamptz,jsonb) from public,anon;
grant execute on function private.manage_uniform_order_v2(uuid,text,text,jsonb,uuid,timestamptz,jsonb) to authenticated,service_role;
create function public.manage_uniform_order_v2(
  p_order_id uuid,p_status text,p_note text,p_number_prices jsonb,
  p_operation_id uuid,p_expected_updated_at timestamptz,p_item_prices jsonb
) returns public.uniform_requests language sql security invoker set search_path='' as $$
  select private.manage_uniform_order_v2(p_order_id,p_status,p_note,p_number_prices,p_operation_id,p_expected_updated_at,p_item_prices);
$$;
revoke all on function public.manage_uniform_order_v2(uuid,text,text,jsonb,uuid,timestamptz,jsonb) from public,anon;
grant execute on function public.manage_uniform_order_v2(uuid,text,text,jsonb,uuid,timestamptz,jsonb) to authenticated,service_role;

create function private.save_announcement(
  p_id uuid,p_text text,p_ends_at timestamptz,p_ack boolean,p_targets jsonb,p_expected_updated_at timestamptz
) returns public.announcements language plpgsql security definer set search_path='' as $$
declare v_old public.announcements%rowtype; v_saved public.announcements%rowtype;
  v_text text:=btrim(p_text); v_targets jsonb; v_previous_targets jsonb;
begin
  if not (select private.is_admin()) then raise exception 'MFA_REQUIRED' using errcode='42501'; end if;
  if p_id is null or v_text is null or length(v_text) not between 1 and 10000 or p_ack is null
    or p_targets is null or jsonb_typeof(p_targets)<>'array' then raise exception 'ANNOUNCEMENT_INVALID' using errcode='22023'; end if;
  if jsonb_array_length(p_targets) not between 1 and 100 then raise exception 'ANNOUNCEMENT_INVALID_TARGETS' using errcode='22023'; end if;
  select jsonb_agg(value order by value::text) into v_targets from
    (select distinct jsonb_build_object('target_type',x.target_type,'coach_id',x.coach_id,'age',x.age,'group_id',x.group_id) value
      from jsonb_to_recordset(p_targets) as x(target_type text,coach_id uuid,age smallint,group_id uuid)) normalized;
  perform pg_advisory_xact_lock(hashtextextended('announcement:'||p_id::text,0));
  select * into v_old from public.announcements where id=p_id for update;
  if found then
    select jsonb_agg(value order by value::text) into v_previous_targets from
      (select distinct jsonb_build_object('target_type',target_type,'coach_id',coach_id,'age',age,'group_id',group_id) value
        from public.announcement_targets where announcement_id=p_id) normalized;
    if v_old.body=v_text and v_old.ends_at is not distinct from p_ends_at
      and v_old.require_acknowledgement=p_ack and v_previous_targets=v_targets then return v_old; end if;
    if p_expected_updated_at is null or p_expected_updated_at is distinct from v_old.updated_at then
      raise exception 'ANNOUNCEMENT_CHANGED' using errcode='40001';
    end if;
    update public.announcements set title=left(split_part(replace(v_text,E'\r',''),E'\n',1),120),
      body=v_text,ends_at=p_ends_at,require_acknowledgement=p_ack,updated_by=(select auth.uid()),updated_at=clock_timestamp()
      where id=p_id returning * into v_saved;
    delete from public.announcement_targets where announcement_id=p_id;
  else
    if p_expected_updated_at is not null then raise exception 'ANNOUNCEMENT_CHANGED' using errcode='40001'; end if;
    insert into public.announcements(id,title,body,ends_at,require_acknowledgement,created_by,updated_by)
      values(p_id,left(split_part(replace(v_text,E'\r',''),E'\n',1),120),v_text,p_ends_at,p_ack,(select auth.uid()),(select auth.uid())) returning * into v_saved;
  end if;
  insert into public.announcement_targets(announcement_id,target_type,coach_id,age,group_id)
    select p_id,x.target_type,x.coach_id,x.age,x.group_id
    from jsonb_to_recordset(v_targets) as x(target_type text,coach_id uuid,age smallint,group_id uuid);
  return v_saved;
end $$;
revoke all on function private.save_announcement(uuid,text,timestamptz,boolean,jsonb,timestamptz) from public,anon;
grant execute on function private.save_announcement(uuid,text,timestamptz,boolean,jsonb,timestamptz) to authenticated,service_role;
create function public.save_announcement(p_id uuid,p_text text,p_ends_at timestamptz,p_ack boolean,p_targets jsonb,p_expected_updated_at timestamptz)
returns public.announcements language sql security invoker set search_path='' as $$
  select private.save_announcement(p_id,p_text,p_ends_at,p_ack,p_targets,p_expected_updated_at);
$$;
revoke all on function public.save_announcement(uuid,text,timestamptz,boolean,jsonb,timestamptz) from public,anon;
grant execute on function public.save_announcement(uuid,text,timestamptz,boolean,jsonb,timestamptz) to authenticated,service_role;

-- Old open tabs may still use direct updates. A text change always resets receipts.
create function private.reset_announcement_acknowledgements() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
  delete from public.announcement_reads where announcement_id=new.id;
  return new;
end $$;
revoke all on function private.reset_announcement_acknowledgements() from public,anon;
create trigger announcement_text_resets_reads after update of body on public.announcements
  for each row when (old.body is distinct from new.body)
  execute function private.reset_announcement_acknowledgements();
-- All coach confirmations now pass through the version-checked, idempotent API.
revoke insert,update on public.announcement_reads from authenticated;

create function private.announcement_recipient_status(p_announcement_id uuid)
returns table(profile_id uuid,full_name text,read_at timestamptz)
language plpgsql stable security definer set search_path='' as $$
begin
  if not (select private.is_admin()) then raise exception 'MFA_REQUIRED' using errcode='42501'; end if;
  return query select p.id,p.full_name,r.read_at from public.profiles p
    left join public.announcement_reads r on r.profile_id=p.id and r.announcement_id=p_announcement_id
    where p.role='coach' and p.status='active' and exists(
      select 1 from public.announcement_targets t where t.announcement_id=p_announcement_id and (
        t.target_type='all' or (t.target_type='coach' and t.coach_id=p.id)
        or (t.target_type='group' and exists(select 1 from public.coach_group_assignments a
          where a.coach_id=p.id and a.group_id=t.group_id and a.is_active))
        or (t.target_type='age' and exists(select 1 from public.coach_group_assignments a
          join public.groups g on g.id=a.group_id where a.coach_id=p.id and a.is_active and g.is_active
          and (coalesce(g.display_age,g.age)=t.age
            or (g.group_kind='location' and private.location_curriculum_age_matches(g.team_suffix,t.age)))))
      )) order by p.full_name,p.id;
end $$;
revoke all on function private.announcement_recipient_status(uuid) from public,anon;
grant execute on function private.announcement_recipient_status(uuid) to authenticated,service_role;
create function public.announcement_recipient_status(p_announcement_id uuid)
returns table(profile_id uuid,full_name text,read_at timestamptz)
language sql stable security invoker set search_path='' as $$ select * from private.announcement_recipient_status(p_announcement_id); $$;
revoke all on function public.announcement_recipient_status(uuid) from public,anon;
grant execute on function public.announcement_recipient_status(uuid) to authenticated,service_role;

create function private.acknowledge_announcement(p_announcement_id uuid,p_expected_updated_at timestamptz)
returns public.announcement_reads language plpgsql security definer set search_path='' as $$
declare v_announcement public.announcements%rowtype; v_read public.announcement_reads%rowtype;
begin
  if not (select private.is_active_user()) or not exists(select 1 from public.profiles
    where id=(select auth.uid()) and role='coach' and status='active') then raise exception 'ANNOUNCEMENT_UNAVAILABLE' using errcode='42501'; end if;
  select * into v_announcement from public.announcements where id=p_announcement_id for share;
  if not found or not v_announcement.is_active or not v_announcement.require_acknowledgement
    or v_announcement.starts_at>now() or v_announcement.ends_at<now()
    or not private.can_read_announcement(p_announcement_id) then raise exception 'ANNOUNCEMENT_UNAVAILABLE' using errcode='42501'; end if;
  if p_expected_updated_at is distinct from v_announcement.updated_at then raise exception 'ANNOUNCEMENT_CHANGED' using errcode='40001'; end if;
  insert into public.announcement_reads(announcement_id,profile_id) values(p_announcement_id,(select auth.uid()))
    on conflict(announcement_id,profile_id) do nothing;
  select * into v_read from public.announcement_reads where announcement_id=p_announcement_id and profile_id=(select auth.uid());
  return v_read;
end $$;
revoke all on function private.acknowledge_announcement(uuid,timestamptz) from public,anon;
grant execute on function private.acknowledge_announcement(uuid,timestamptz) to authenticated,service_role;
create function public.acknowledge_announcement(p_announcement_id uuid,p_expected_updated_at timestamptz)
returns public.announcement_reads language sql security invoker set search_path='' as $$
  select private.acknowledge_announcement(p_announcement_id,p_expected_updated_at);
$$;
revoke all on function public.acknowledge_announcement(uuid,timestamptz) from public,anon;
grant execute on function public.acknowledge_announcement(uuid,timestamptz) to authenticated,service_role;

CREATE OR REPLACE FUNCTION private.manage_uniform_order(p_order_id uuid, p_status text, p_note text, p_number_prices jsonb, p_operation_id uuid, p_expected_updated_at timestamp with time zone)
 RETURNS uniform_requests
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_order public.uniform_requests%rowtype; v_quote jsonb; v_price numeric;
begin
  if not (select private.is_admin()) then raise exception 'MFA_REQUIRED' using errcode='42501'; end if;
  if p_operation_id is null or p_status is null or p_status not in ('not_ordered','requested','preparing','issued') or length(coalesce(p_note,''))>2000
    or p_number_prices is null or jsonb_typeof(p_number_prices)<>'array' or jsonb_array_length(p_number_prices)>100 then
    raise exception 'UNIFORM_INVALID_STATUS' using errcode='22023';
  end if;
  select * into v_order from public.uniform_requests where id=p_order_id for update;
  if not found then raise exception 'UNIFORM_ORDER_NOT_FOUND' using errcode='P0002'; end if;
  if v_order.last_operation_id=p_operation_id then return v_order; end if;
  if p_expected_updated_at is distinct from v_order.updated_at then raise exception 'UNIFORM_ORDER_CHANGED' using errcode='40001'; end if;
  if v_order.status='not_ordered' and p_status<>'not_ordered' then raise exception 'UNIFORM_DRAFT_REQUIRES_COACH' using errcode='22023'; end if;
  for v_quote in select value from jsonb_array_elements(p_number_prices) loop
    v_price:=(v_quote->>'price')::numeric;
    if v_price is not null and not v_price between 0 and 999999.99 then raise exception 'UNIFORM_INVALID_PRICE' using errcode='22023'; end if;
    update public.uniform_request_items set number_print_price=v_price where id=(v_quote->>'item_id')::uuid and request_id=v_order.id and print_number is not null;
    if not found then raise exception 'UNIFORM_INVALID_ITEMS' using errcode='22023'; end if;
  end loop;
  if p_status<>'not_ordered' and (not exists(select 1 from public.uniform_request_items where request_id=v_order.id)
    or exists(select 1 from public.uniform_request_items where request_id=v_order.id and (size='' or color='' or (p_status in ('preparing','issued') and unit_price is null)))) then
    raise exception 'UNIFORM_INCOMPLETE_ORDER' using errcode='22023';
  end if;
  if p_status in ('preparing','issued') and exists(select 1 from public.uniform_request_items where request_id=v_order.id and print_number is not null and number_print_price is null) then
    raise exception 'UNIFORM_PRINT_PRICE_REQUIRED' using errcode='22023';
  end if;
  update public.uniform_requests set status=p_status::public.uniform_status,admin_note=nullif(btrim(p_note),''),
    updated_by=(select auth.uid()),last_operation_id=p_operation_id where id=v_order.id returning * into v_order;
  return v_order;
end $function$;

commit;
