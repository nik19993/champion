-- Approved replacement of the old, incomplete uniform requests. Player data stays intact.
set local lock_timeout = '5s';
delete from public.uniform_requests;

alter table public.uniform_catalog_items
  add column sku text unique,
  add column unit_price numeric(10,2) check (unit_price between 0 and 999999.99),
  add column colors text[] not null default '{}',
  add column image_key text,
  add column supports_number boolean not null default false,
  add column supports_surname boolean not null default false,
  add column number_print_price numeric(10,2) check (number_print_price between 0 and 999999.99),
  add column surname_print_price numeric(10,2) not null default 100 check (surname_print_price between 0 and 999999.99);

alter table public.uniform_requests
  drop constraint uniform_requests_player_id_key,
  add column last_operation_id uuid,
  add column creation_operation_id uuid unique;
create unique index uniform_one_open_order_per_player on public.uniform_requests(player_id) where status <> 'issued';
create index uniform_requests_player_history on public.uniform_requests(player_id,created_at desc);

alter table public.uniform_request_items
  drop constraint uniform_request_items_request_id_catalog_item_id_key,
  add column item_name text not null default '',
  add column color text not null default '',
  add column unit_price numeric(10,2) check (unit_price between 0 and 999999.99),
  add column print_number smallint check (print_number between 0 and 99),
  add column surname_print text,
  add column number_print_price numeric(10,2) check (number_print_price between 0 and 999999.99),
  add column surname_print_price numeric(10,2) not null default 0 check (surname_print_price between 0 and 999999.99);
create index uniform_items_request_idx on public.uniform_request_items(request_id);
create index uniform_items_catalog_idx on public.uniform_request_items(catalog_item_id);

-- Prices and colours supplied in the club's catalogue photo. Number printing is unquoted.
update public.uniform_catalog_items set is_active=false;
do $seed$
declare r record; target uuid;
begin
  for r in select * from (values
    ('match-shirt','Ігрова футболка','Футболка',740,array['Жовтий','Чорний'],'match-shirt',true,true,1),
    ('shorts','Шорти','Шорти',450,array['Чорний','Жовтий'],'shorts',false,false,2),
    ('socks','Гетри','Гетри',260,array['Жовтий','Чорний'],'socks',false,false,3),
    ('cotton-shirt','Футболка ХБ','Футболка ХБ',300,array['Жовтий'],'cotton-shirt',true,false,4),
    ('windbreaker','Вітрівка','Вітровка',750,array['Чорний'],'windbreaker',false,false,5),
    ('training-suit','Тренувальний костюм','Спортивний костюм',1450,array['Чорний'],'training-suit',false,false,6),
    ('travel-suit','Вихідний костюм','Вихідний костюм',1800,array['Жовто-чорний'],'travel-suit',false,false,7),
    ('backpack','Рюкзак','Рюкзак',1000,array['Чорний'],'backpack',false,false,8)
  ) as seed(sku,name,old_name,price,colors,image_key,numbered,surnamed,position) loop
    select id into target from public.uniform_catalog_items c where c.sku=r.sku or lower(c.name)=lower(r.old_name) order by (c.sku=r.sku) desc nulls last limit 1;
    if target is null then
      insert into public.uniform_catalog_items(name) values(r.name) returning id into target;
    end if;
    update public.uniform_catalog_items set sku=r.sku,name=r.name,unit_price=r.price,colors=r.colors,
      image_key=r.image_key,supports_number=r.numbered,supports_surname=r.surnamed,number_print_price=null,surname_print_price=100,
      sizes=case when r.sku='backpack' then array['Єдиний розмір'] else array['3XS','XXS','XS','S','M','L'] end,
      sort_order=r.position,is_active=true where id=target;
  end loop;
end $seed$;
alter table public.uniform_catalog_items add constraint uniform_active_catalog_complete check
  (not is_active or (unit_price is not null and cardinality(colors)>0 and cardinality(sizes)>0));

-- All order mutations go through checked atomic RPCs, including administrator status changes.
revoke insert,update,delete on public.uniform_requests,public.uniform_request_items from authenticated,anon;

create or replace function public.save_uniform_request(p_player_id uuid,p_number smallint,p_surname_print text,p_items jsonb)
returns uuid language plpgsql security invoker set search_path='' as $legacy$
begin raise exception 'UNIFORM_FORM_UPDATED' using errcode='22023'; end;
$legacy$;

create function private.save_uniform_order(p_player_id uuid,p_items jsonb,p_submit boolean,p_operation_id uuid,p_expected_updated_at timestamptz)
returns public.uniform_requests language plpgsql security definer set search_path='' as $order$
declare
  v_group uuid; v_coach boolean; v_admin boolean; v_order public.uniform_requests%rowtype;
  v_catalog public.uniform_catalog_items%rowtype; v_old public.uniform_request_items%rowtype;
  v_item jsonb; v_ready jsonb:='[]'; v_size text; v_color text; v_surname text; v_number smallint; v_quantity integer; v_id uuid;
begin
  if (select auth.uid()) is null or not (select private.is_active_user()) then raise exception 'UNAUTHORIZED' using errcode='42501'; end if;
  v_admin := (select private.is_admin());
  select role='coach' into v_coach from public.profiles where id=(select auth.uid());
  select group_id into v_group from public.players where id=p_player_id and is_active for update;
  if v_group is null or not (v_admin or (coalesce(v_coach,false) and (select private.has_group(v_group)))) then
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
end $order$;
revoke all on function private.save_uniform_order(uuid,jsonb,boolean,uuid,timestamptz) from public,anon;
grant execute on function private.save_uniform_order(uuid,jsonb,boolean,uuid,timestamptz) to authenticated,service_role;
create function public.save_uniform_order(p_player_id uuid,p_items jsonb,p_submit boolean,p_operation_id uuid,p_expected_updated_at timestamptz default null)
returns public.uniform_requests language sql security invoker set search_path='' as $wrapper$
  select private.save_uniform_order(p_player_id,p_items,p_submit,p_operation_id,p_expected_updated_at);
$wrapper$;
revoke all on function public.save_uniform_order(uuid,jsonb,boolean,uuid,timestamptz) from public,anon;
grant execute on function public.save_uniform_order(uuid,jsonb,boolean,uuid,timestamptz) to authenticated,service_role;

create function private.manage_uniform_order(p_order_id uuid,p_status text,p_note text,p_number_prices jsonb,p_operation_id uuid,p_expected_updated_at timestamptz)
returns public.uniform_requests language plpgsql security definer set search_path='' as $manage$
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
    or exists(select 1 from public.uniform_request_items where request_id=v_order.id and (size='' or color='' or unit_price is null))) then
    raise exception 'UNIFORM_INCOMPLETE_ORDER' using errcode='22023';
  end if;
  if p_status in ('preparing','issued') and exists(select 1 from public.uniform_request_items where request_id=v_order.id and print_number is not null and number_print_price is null) then
    raise exception 'UNIFORM_PRINT_PRICE_REQUIRED' using errcode='22023';
  end if;
  update public.uniform_requests set status=p_status::public.uniform_status,admin_note=nullif(btrim(p_note),''),
    updated_by=(select auth.uid()),last_operation_id=p_operation_id where id=v_order.id returning * into v_order;
  return v_order;
end $manage$;
revoke all on function private.manage_uniform_order(uuid,text,text,jsonb,uuid,timestamptz) from public,anon;
grant execute on function private.manage_uniform_order(uuid,text,text,jsonb,uuid,timestamptz) to authenticated,service_role;
create function public.manage_uniform_order(p_order_id uuid,p_status text,p_note text,p_number_prices jsonb,p_operation_id uuid,p_expected_updated_at timestamptz)
returns public.uniform_requests language sql security invoker set search_path='' as $wrapper$
  select private.manage_uniform_order(p_order_id,p_status,p_note,p_number_prices,p_operation_id,p_expected_updated_at);
$wrapper$;
revoke all on function public.manage_uniform_order(uuid,text,text,jsonb,uuid,timestamptz) from public,anon;
grant execute on function public.manage_uniform_order(uuid,text,text,jsonb,uuid,timestamptz) to authenticated,service_role;
