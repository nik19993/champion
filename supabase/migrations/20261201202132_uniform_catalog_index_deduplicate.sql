-- The baseline already has a valid single-column foreign-key index in the working database.
-- Keep the new index only on installations without that equivalent index.
set local lock_timeout = '5s';
do $deduplicate$
begin
  if exists (
    select 1 from pg_catalog.pg_index i
    join pg_catalog.pg_attribute a on a.attrelid=i.indrelid and a.attname='catalog_item_id'
    where i.indrelid='public.uniform_request_items'::regclass
      and i.indexrelid<>'public.uniform_items_catalog_idx'::regclass
      and i.indnkeyatts=1 and i.indnatts=1 and i.indkey[0]=a.attnum
      and i.indisvalid and i.indpred is null and i.indexprs is null
  ) then
    drop index public.uniform_items_catalog_idx;
  end if;
end $deduplicate$;
