begin;

-- Owner-approved temporary timetable from the calendar week 2026-11-30–2026-12-06.
-- This reference timetable is independent of events, attendance and memberships.
-- Keep the historical Monday group B exactly as approved; do not move players.
lock table public.location_schedule_entries in share row exclusive mode;

create temporary table approved_location_schedule
  (like public.location_schedule_entries including constraints)
  on commit drop;

insert into approved_location_schedule
  (id, school_number, sort_order, group_name, coach_names, weekly_slots)
values
  ('school-5-kids', 5, 1, 'Kids', array['Тригуба Віталій'],
    '[{"weekday":3,"start_time":"18:00","end_time":"19:00"},{"weekday":5,"start_time":"18:00","end_time":"19:00"}]'),
  ('school-15-a', 15, 1, 'A', array['Сапрун Станіслав'],
    '[{"weekday":2,"start_time":"16:00","end_time":"17:00"},{"weekday":4,"start_time":"16:00","end_time":"17:00"}]'),
  ('school-15-b', 15, 2, 'B', array['Сапрун Станіслав'],
    '[{"weekday":2,"start_time":"17:00","end_time":"18:00"},{"weekday":4,"start_time":"17:00","end_time":"18:00"}]'),
  ('school-15-c', 15, 3, 'C', array['Сапрун Станіслав'],
    '[{"weekday":2,"start_time":"18:00","end_time":"19:00"},{"weekday":4,"start_time":"18:00","end_time":"19:00"}]'),
  ('school-15-kids', 15, 4, 'Kids', array['Кондзьолка Андрій'],
    '[{"weekday":2,"start_time":"19:00","end_time":"20:00"},{"weekday":4,"start_time":"19:00","end_time":"20:00"}]'),
  ('school-16-kids', 16, 1, 'Kids', array['Чистух Максим'],
    '[{"weekday":4,"start_time":"17:00","end_time":"18:00"}]'),
  ('school-16-b', 16, 2, 'B', array['Чистух Максим'],
    '[{"weekday":4,"start_time":"18:00","end_time":"19:00"}]'),
  ('school-16-a', 16, 3, 'A', array['Чистух Максим'],
    '[{"weekday":4,"start_time":"19:00","end_time":"20:00"}]'),
  ('school-21-a', 21, 1, 'A', array['Кандибал Данило'],
    '[{"weekday":1,"start_time":"19:15","end_time":"20:15"},{"weekday":6,"start_time":"13:30","end_time":"14:30"}]'),
  ('school-21-b', 21, 2, 'B', array['Кандибал Данило'],
    '[{"weekday":1,"start_time":"18:00","end_time":"19:15"}]'),
  ('school-21-c', 21, 3, 'C', array['Кандибал Данило'],
    '[{"weekday":6,"start_time":"14:45","end_time":"15:45"}]'),
  ('school-21-kids', 21, 4, 'Kids', array['Кандибал Данило'],
    '[{"weekday":3,"start_time":"18:00","end_time":"19:00"},{"weekday":5,"start_time":"18:00","end_time":"19:00"}]'),
  ('school-21-kids-2', 21, 5, 'Kids 2', array['Кандибал Данило'],
    '[{"weekday":3,"start_time":"19:00","end_time":"20:00"},{"weekday":5,"start_time":"19:00","end_time":"20:00"}]');

-- Refuse to overwrite any timetable edited after the reviewed six-entry snapshot.
-- A fresh installation or an already-applied identical timetable is also safe.
do $$
declare
  current_hash text;
  approved_hash text;
begin
  select md5(coalesce(jsonb_agg(to_jsonb(s) order by id), '[]'::jsonb)::text)
    into current_hash from public.location_schedule_entries s;
  select md5(jsonb_agg(to_jsonb(s) order by id)::text)
    into approved_hash from approved_location_schedule s;
  if current_hash not in ('186fb0bd5a185c3e122eaba61764354c', md5('[]'), approved_hash) then
    raise exception 'Location timetable has changed since review; refusing to overwrite it';
  end if;
end $$;

delete from public.location_schedule_entries old
where not exists (select 1 from approved_location_schedule new where new.id = old.id);

insert into public.location_schedule_entries
  (id, school_number, sort_order, group_name, coach_names, weekly_slots)
select id, school_number, sort_order, group_name, coach_names, weekly_slots
from approved_location_schedule
on conflict (id) do update set
  school_number = excluded.school_number,
  sort_order = excluded.sort_order,
  group_name = excluded.group_name,
  coach_names = excluded.coach_names,
  weekly_slots = excluded.weekly_slots;

commit;
