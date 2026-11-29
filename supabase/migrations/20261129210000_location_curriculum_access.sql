-- Change location curriculum access only. Player age bands, task rows, events,
-- primary U16/U17 curricula and goalkeeper access remain unchanged.
create function private.location_curriculum_age_matches(category text, requested_age integer)
returns boolean language sql immutable set search_path='' as $$
  select coalesce(case category
    when 'Junior' then requested_age = 7
    when 'A' then requested_age between 7 and 8
    when 'B' then requested_age between 9 and 12
    when 'C' then requested_age between 13 and 17
    else false
  end, false);
$$;
revoke all on function private.location_curriculum_age_matches(text,integer) from public,anon;
grant execute on function private.location_curriculum_age_matches(text,integer) to authenticated,service_role;

alter policy tasks_location_read on public.methodology_tasks using (
  is_active and audience='field' and age_from=age_to and exists (
    select 1 from public.groups g where g.group_kind='location' and g.is_active
      and (select private.has_group(g.id))
      and private.location_curriculum_age_matches(g.team_suffix,age_from)
  )
);

create or replace function private.has_assigned_age(requested_age integer)
returns boolean language sql stable security definer set search_path='' as $$
  select (select private.is_active_user()) and exists (
    select 1 from public.groups g where g.is_active and (select private.has_group(g.id))
      and (coalesce(g.display_age,g.age)=requested_age
        or (g.group_kind='location' and private.location_curriculum_age_matches(g.team_suffix,requested_age)))
  );
$$;
