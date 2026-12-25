begin;
set local lock_timeout='5s';

-- New Kids selections come only from the dedicated handbook catalogue.
-- Existing event selections remain readable through the historical-task policy.
create or replace function private.is_kids_task(p_task_id uuid)
returns boolean language sql stable set search_path='' as $$
 select exists(select 1 from public.methodology_tasks t
  where t.id=p_task_id and t.is_active and t.audience='kids')
$$;

alter policy tasks_location_read on public.methodology_tasks using (
 is_active and exists(select 1 from public.groups g
  where g.group_kind='location' and g.is_active and (select private.has_group(g.id))
   and ((audience='field' and g.team_suffix<>'Junior' and age_from=age_to
      and private.location_curriculum_age_matches(g.team_suffix,age_from))
     or (audience='kids' and g.team_suffix='Junior')))
);

notify pgrst,'reload schema';
commit;
