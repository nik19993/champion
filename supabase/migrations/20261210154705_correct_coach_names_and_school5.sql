begin;
set local lock_timeout='5s';
lock table public.profiles,public.location_schedule_entries in share row exclusive mode;

create temporary table coach_name_corrections on commit drop as
select p.id,p.full_name old_name,p.last_name,p.first_name,n.middle_name,
  concat_ws(' ',n.last_name,n.first_name,n.middle_name) full_name
from (values
  ('Кондзьолка','Андрій','Васильович'),
  ('Сапрун','Станіслав','Теодозійович'),
  ('Тригуба','Віталій','Вікторович')
) n(last_name,first_name,middle_name)
join public.profiles p on p.last_name=n.last_name and p.first_name=n.first_name
where p.role='coach' and p.status='active';
do $$ begin
  if (select count(*) from coach_name_corrections)<>3
    or (select count(distinct last_name) from coach_name_corrections)<>3 then
    raise exception 'COACH_IDENTITIES_REQUIRE_REVIEW';
  end if;
  if not exists(select 1 from public.groups g join public.club_locations l on l.id=g.location_id
    where l.school_number=5 and g.group_kind='location' and g.is_active
      and g.team_suffix='Junior' and g.team_number=2) then
    raise exception 'SCHOOL5_KIDS2_GROUP_REQUIRED';
  end if;
end $$;

update public.profiles p set first_name=c.first_name,last_name=c.last_name,
  middle_name=c.middle_name,full_name=c.full_name
from coach_name_corrections c where p.id=c.id
  and (p.full_name,p.middle_name) is distinct from (c.full_name,c.middle_name);

-- The reference timetable stores display names rather than coach IDs.
-- Replace only known aliases for these three verified identities, preserving order.
with corrected as (
  select e.id,array_agg(coalesce(c.full_name,n.name) order by n.position) names
  from public.location_schedule_entries e
  cross join lateral unnest(e.coach_names) with ordinality n(name,position)
  left join coach_name_corrections c on n.name in(c.old_name,concat_ws(' ',c.last_name,c.first_name),c.full_name)
  group by e.id
)
update public.location_schedule_entries e set coach_names=c.names
from corrected c where e.id=c.id and e.coach_names is distinct from c.names;

-- Existing rows are never silently replaced if someone has edited this group.
do $$ begin
  if exists(select 1 from public.location_schedule_entries e
    cross join lateral jsonb_array_elements(e.weekly_slots) s
    where e.school_number=5 and e.group_name='Kids 2' and (s->>'weekday')::int in(3,5)
      and (left(s->>'start_time',5) is distinct from '19:00'
        or left(s->>'end_time',5) is distinct from '20:00'
        or not ('Тригуба Віталій Вікторович'=any(e.coach_names)))) then
    raise exception 'SCHOOL5_KIDS2_SCHEDULE_CHANGED';
  end if;
end $$;
insert into public.location_schedule_entries(id,school_number,sort_order,group_name,coach_names,weekly_slots)
select gen_random_uuid()::text,5,2,'Kids 2',array['Тригуба Віталій Вікторович'],
  jsonb_build_array(jsonb_build_object('weekday',d.weekday,'start_time','19:00','end_time','20:00'))
from (values(3),(5)) d(weekday)
where not exists(select 1 from public.location_schedule_entries e
  cross join lateral jsonb_array_elements(e.weekly_slots) s
  where e.school_number=5 and e.group_name='Kids 2' and (s->>'weekday')::int=d.weekday);
commit;
