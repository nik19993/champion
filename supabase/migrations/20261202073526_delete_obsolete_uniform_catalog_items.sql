-- Obsolete catalogue entries disappear from working lists without damaging orders.
set local lock_timeout='5s';
alter table public.uniform_catalog_items add column deleted_at timestamptz;
alter table public.uniform_catalog_items add constraint uniform_deleted_catalog_inactive check (deleted_at is null or not is_active);
comment on column public.uniform_catalog_items.deleted_at is 'Removed from the working catalogue; referenced order items retain their snapshots and foreign key.';

create function private.delete_uniform_catalog_item(p_item_id uuid,p_expected_updated_at timestamptz)
returns jsonb language plpgsql security definer set search_path='' as $$
declare target public.uniform_catalog_items%rowtype;
begin
  if (select auth.uid()) is null or not (select private.is_admin()) then
    raise exception 'MFA_REQUIRED' using errcode='42501';
  end if;
  if p_item_id is null then raise exception 'UNIFORM_CATALOG_ITEM_REQUIRED' using errcode='22023'; end if;
  select * into target from public.uniform_catalog_items where id=p_item_id for update;
  -- A repeated request also confirms a committed removal whose response was lost.
  if not found then return jsonb_build_object('id',p_item_id,'removed',true,'history_preserved',false); end if;
  if target.deleted_at is not null then return jsonb_build_object('id',p_item_id,'removed',true,'history_preserved',true); end if;
  if p_expected_updated_at is null or p_expected_updated_at is distinct from target.updated_at then
    raise exception 'UNIFORM_CATALOG_ITEM_CHANGED' using errcode='40001';
  end if;
  -- The catalogue row lock serializes this decision with order item validation.
  if exists(select 1 from public.uniform_request_items where catalog_item_id=p_item_id) then
    update public.uniform_catalog_items set is_active=false,deleted_at=now(),updated_by=(select auth.uid()) where id=p_item_id;
    return jsonb_build_object('id',p_item_id,'removed',true,'history_preserved',true);
  end if;
  delete from public.uniform_catalog_items where id=p_item_id;
  return jsonb_build_object('id',p_item_id,'removed',true,'history_preserved',false);
end; $$;
revoke all on function private.delete_uniform_catalog_item(uuid,timestamptz) from public,anon;
grant execute on function private.delete_uniform_catalog_item(uuid,timestamptz) to authenticated,service_role;
create function public.delete_uniform_catalog_item(p_item_id uuid,p_expected_updated_at timestamptz)
returns jsonb language sql security invoker set search_path='' as $$
  select private.delete_uniform_catalog_item(p_item_id,p_expected_updated_at);
$$;
revoke all on function public.delete_uniform_catalog_item(uuid,timestamptz) from public,anon;
grant execute on function public.delete_uniform_catalog_item(uuid,timestamptz) to authenticated,service_role;
