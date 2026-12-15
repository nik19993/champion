begin;
set local lock_timeout='5s';

-- Preserve the original events -> methodology_tasks relationship for older clients.
-- One row per event means there can be exactly one additional task.
create table public.event_additional_tasks (
  event_id uuid primary key references public.events(id) on delete cascade,
  task_id uuid not null references public.methodology_tasks(id) on delete restrict
);
create index event_additional_tasks_task_idx on public.event_additional_tasks(task_id);
alter table public.event_additional_tasks enable row level security;
revoke all on public.event_additional_tasks from public,anon,authenticated;
grant select on public.event_additional_tasks to authenticated;
grant all on public.event_additional_tasks to service_role;
create policy event_additional_tasks_read on public.event_additional_tasks for select to authenticated
using (exists(select 1 from public.events e where e.id=event_id));

alter table public.methodology_tasks drop constraint methodology_tasks_audience_check;
alter table public.methodology_tasks add constraint methodology_tasks_audience_check
check(audience in('field','goalkeeper','kids'));
alter table public.methodology_tasks drop constraint tasks_audience_stage;
alter table public.methodology_tasks add constraint tasks_audience_stage check(
 (audience in('field','kids') and goalkeeper_stage is null)
 or (audience='goalkeeper' and goalkeeper_stage in('A','B','C'))
);
alter table public.methodology_tasks drop constraint methodology_tasks_age_from_v2_check;
alter table public.methodology_tasks add constraint methodology_tasks_age_from_v2_check check(
 (audience='kids' and age_from between 5 and 7) or (audience<>'kids' and age_from between 6 and 17)
);
alter table public.methodology_tasks drop constraint methodology_tasks_age_range_v2_check;
alter table public.methodology_tasks add constraint methodology_tasks_age_range_v2_check check(
 age_to>=age_from and ((audience='kids' and age_to between 5 and 7) or (audience<>'kids' and age_to between 6 and 17))
);

alter policy tasks_location_read on public.methodology_tasks using (
 is_active and exists(select 1 from public.groups g
  where g.group_kind='location' and g.is_active and (select private.has_group(g.id))
   and ((audience='field' and age_from=age_to and private.location_curriculum_age_matches(g.team_suffix,age_from))
     or (audience='kids' and g.team_suffix='Junior')))
);
alter policy tasks_historical_group_read on public.methodology_tasks using (
 exists(select 1 from public.events e where (select private.has_group(e.group_id))
  and (e.task_id=methodology_tasks.id or exists(select 1 from public.event_additional_tasks x
    where x.event_id=e.id and x.task_id=methodology_tasks.id)))
);

create function private.is_kids_task(p_task_id uuid) returns boolean language sql stable set search_path='' as $$
 select exists(select 1 from public.methodology_tasks t where t.id=p_task_id and t.is_active
  and (t.audience='kids' or (t.audience='field' and t.age_from=7 and t.age_to=7)))
$$;
revoke all on function private.is_kids_task(uuid) from public,anon,authenticated;

create function private.guard_kids_event_tasks() returns trigger language plpgsql security definer set search_path='' as $$
declare kids boolean; extra uuid; retained boolean:=false;
begin
 select g.group_kind='location' and g.team_suffix='Junior' into kids from public.groups g where g.id=new.group_id;
 if tg_op='UPDATE' then
  retained:=old.group_id=new.group_id and old.event_type=new.event_type and old.task_id is not distinct from new.task_id;
 end if;
 if new.task_id is not null then
  if not coalesce(kids,false) and exists(select 1 from public.methodology_tasks t where t.id=new.task_id and t.audience='kids') then
   raise exception 'TASK_NOT_AVAILABLE_FOR_GROUP' using errcode='22023';
  end if;
  if kids and new.event_type='training' and not retained and not private.is_kids_task(new.task_id) then
   raise exception 'TASK_NOT_AVAILABLE_FOR_KIDS' using errcode='22023';
  end if;
 end if;
 select task_id into extra from public.event_additional_tasks where event_id=new.id;
 if extra is not null and (not coalesce(kids,false) or new.event_type<>'training' or new.task_id is null or new.task_id=extra) then
  raise exception 'INVALID_ADDITIONAL_TASK' using errcode='22023';
 end if;
 return new;
end $$;
revoke all on function private.guard_kids_event_tasks() from public,anon,authenticated;
create trigger events_02_kids_tasks before insert or update on public.events
 for each row execute function private.guard_kids_event_tasks();

create function private.guard_additional_event_task() returns trigger language plpgsql security definer set search_path='' as $$
declare parent public.events%rowtype; kids boolean;
begin
 select * into parent from public.events where id=new.event_id for update;
 select group_kind='location' and team_suffix='Junior' into kids from public.groups where id=parent.group_id;
 if not coalesce(kids,false) or parent.event_type<>'training' or parent.task_id is null then
  raise exception 'ADDITIONAL_TASK_REQUIRES_KIDS_TRAINING' using errcode='22023';
 end if;
 if parent.task_id=new.task_id then raise exception 'TASKS_MUST_DIFFER' using errcode='22023'; end if;
 if not private.is_kids_task(new.task_id) then raise exception 'TASK_NOT_AVAILABLE_FOR_KIDS' using errcode='22023'; end if;
 return new;
end $$;
revoke all on function private.guard_additional_event_task() from public,anon,authenticated;
create trigger event_additional_tasks_guard before insert or update on public.event_additional_tasks
 for each row execute function private.guard_additional_event_task();

create function private.audit_additional_event_task() returns trigger language plpgsql security definer set search_path='' as $$
begin
 insert into public.audit_log(actor_id,action,entity_type,entity_id,old_values,new_values)
 values((select auth.uid()),lower(tg_op),'event_additional_tasks',
  case when tg_op='DELETE' then old.event_id else new.event_id end,
  case when tg_op<>'INSERT' then to_jsonb(old) else null end,
  case when tg_op<>'DELETE' then to_jsonb(new) else null end);
 if tg_op='DELETE' then return old; end if;
 return new;
end $$;
revoke all on function private.audit_additional_event_task() from public,anon,authenticated;
create trigger event_additional_tasks_audit after insert or update or delete on public.event_additional_tasks
 for each row execute function private.audit_additional_event_task();

-- The original booking, active-group, field ownership and audit triggers still run.
-- The parent event and its optional additional task commit or roll back together.
create function private.save_kids_event(p_event_id uuid,p_values jsonb,p_secondary_task_id uuid,p_expected_updated_at timestamptz)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 actor uuid:=(select auth.uid()); administrator boolean:=(select private.is_admin());
 candidate public.events%rowtype; target public.events%rowtype; result_event public.events%rowtype;
 target_group public.groups%rowtype; old_extra uuid; requested jsonb; selected_coach uuid;
begin
 if actor is null or not exists(select 1 from public.profiles where id=actor and status='active'
   and (role='coach' or (role='admin' and administrator))) then
  raise exception 'EVENT_ACCESS_REQUIRED' using errcode='42501';
 end if;
 if p_values is null or jsonb_typeof(p_values)<>'object' then raise exception 'EVENT_VALUES_REQUIRED' using errcode='22023'; end if;
 candidate:=jsonb_populate_record(null::public.events,p_values);
 select * into target_group from public.groups where id=candidate.group_id and is_active
   and group_kind='location' and team_suffix='Junior' for share;
 if target_group.id is null or not (administrator or (select private.has_group(target_group.id))) then
  raise exception 'EVENT_ACCESS_REQUIRED' using errcode='42501';
 end if;
 if candidate.event_type is null then raise exception 'EVENT_TYPE_REQUIRED' using errcode='22023'; end if;
 if p_event_id is not null then
  select * into target from public.events where id=p_event_id for update;
  if target.id is null or target.group_id<>target_group.id or not(administrator or target.coach_id=actor) then
   raise exception 'EVENT_ACCESS_REQUIRED' using errcode='42501';
  end if;
  if p_expected_updated_at is null or target.updated_at is distinct from p_expected_updated_at then
   raise exception 'EVENT_CHANGED_RELOAD' using errcode='40001';
  end if;
  select task_id into old_extra from public.event_additional_tasks where event_id=target.id;
 end if;
 if candidate.event_type='training' then
  if candidate.task_id is null and not(target.id is not null and target.task_id is null and nullif(trim(candidate.title),'') is not null) then
   raise exception 'KIDS_TASK_REQUIRED' using errcode='22023';
  end if;
  if candidate.task_id is not null and not private.is_kids_task(candidate.task_id)
    and not(target.id is not null and target.event_type='training' and target.task_id=candidate.task_id) then
   raise exception 'TASK_NOT_AVAILABLE_FOR_KIDS' using errcode='22023';
  end if;
  if p_secondary_task_id is not null then
   if candidate.task_id is null or candidate.task_id=p_secondary_task_id then
    raise exception 'TASKS_MUST_DIFFER' using errcode='22023';
   end if;
   if not private.is_kids_task(p_secondary_task_id) and not(target.id is not null and target.event_type='training' and old_extra=p_secondary_task_id) then
    raise exception 'TASK_NOT_AVAILABLE_FOR_KIDS' using errcode='22023';
   end if;
  end if;
 elsif candidate.task_id is not null or p_secondary_task_id is not null then
  raise exception 'TASKS_REQUIRE_TRAINING' using errcode='22023';
 end if;
 selected_coach:=case when target.id is not null then target.coach_id else actor end;
 requested:=jsonb_build_object('group_id',target_group.id,'event_type',candidate.event_type,'start_at',candidate.start_at,
  'duration_minutes',candidate.duration_minutes,'venue_id',candidate.venue_id,'venue_part',coalesce(candidate.venue_part,'whole'),
  'task_id',candidate.task_id,'coach_id',selected_coach,'title',candidate.title,'notes',candidate.notes,
  'organizational_need',candidate.organizational_need,'coach_comment',candidate.coach_comment,
  'needs_substitute',coalesce(candidate.needs_substitute,false));
 if target.id is null then
  if candidate.idempotency_key is null then raise exception 'IDEMPOTENCY_KEY_REQUIRED' using errcode='22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended(candidate.idempotency_key::text,0));
  select * into result_event from public.events where idempotency_key=candidate.idempotency_key for update;
  if found then
   if result_event.coach_id<>actor or not(to_jsonb(result_event) @> requested)
      or (select task_id from public.event_additional_tasks where event_id=result_event.id) is distinct from p_secondary_task_id then
    raise exception 'IDEMPOTENCY_CONFLICT_RELOAD' using errcode='40001';
   end if;
  else
   insert into public.events(group_id,event_type,start_at,duration_minutes,venue_id,venue_part,task_id,coach_id,title,notes,
     organizational_need,coach_comment,needs_substitute,idempotency_key,created_by,updated_by)
   values(target_group.id,candidate.event_type,candidate.start_at,candidate.duration_minutes,candidate.venue_id,
     coalesce(candidate.venue_part,'whole'),candidate.task_id,actor,candidate.title,candidate.notes,
     candidate.organizational_need,candidate.coach_comment,coalesce(candidate.needs_substitute,false),candidate.idempotency_key,actor,actor)
   returning * into result_event;
   if p_secondary_task_id is not null then
    insert into public.event_additional_tasks(event_id,task_id) values(result_event.id,p_secondary_task_id);
   end if;
  end if;
 else
  -- Remove a changed secondary first, so exchanging the two selected tasks is valid.
  delete from public.event_additional_tasks where event_id=target.id and task_id is distinct from p_secondary_task_id;
  update public.events set event_type=candidate.event_type,start_at=candidate.start_at,duration_minutes=candidate.duration_minutes,
    venue_id=candidate.venue_id,venue_part=coalesce(candidate.venue_part,'whole'),task_id=candidate.task_id,title=candidate.title,
    notes=candidate.notes,organizational_need=candidate.organizational_need,coach_comment=candidate.coach_comment,
    needs_substitute=coalesce(candidate.needs_substitute,false),updated_by=actor
   where id=target.id returning * into result_event;
  if p_secondary_task_id is not null and old_extra is distinct from p_secondary_task_id then
   insert into public.event_additional_tasks(event_id,task_id) values(result_event.id,p_secondary_task_id);
  end if;
 end if;
 return jsonb_build_object('id',result_event.id,'group_id',result_event.group_id,'task_id',result_event.task_id,
  'secondary_task_id',p_secondary_task_id,'updated_at',result_event.updated_at);
end $$;
revoke all on function private.save_kids_event(uuid,jsonb,uuid,timestamptz) from public,anon;
grant execute on function private.save_kids_event(uuid,jsonb,uuid,timestamptz) to authenticated,service_role;
create function public.save_kids_event(p_event_id uuid,p_values jsonb,p_secondary_task_id uuid default null,p_expected_updated_at timestamptz default null)
returns jsonb language sql set search_path='' as $$
 select private.save_kids_event(p_event_id,p_values,p_secondary_task_id,p_expected_updated_at)
$$;
revoke all on function public.save_kids_event(uuid,jsonb,uuid,timestamptz) from public,anon;
grant execute on function public.save_kids_event(uuid,jsonb,uuid,timestamptz) to authenticated,service_role;

create or replace view public.task_usage with(security_invoker=true) as
 select group_id,task_id,count(*)::integer usage_count,max(start_at) last_used_at
 from (
  select group_id,task_id,start_at from public.events where task_id is not null and status<>'cancelled'
  union all
  select e.group_id,x.task_id,e.start_at from public.events e join public.event_additional_tasks x on x.event_id=e.id where e.status<>'cancelled'
 ) uses group by group_id,task_id;

-- Keep existing file validation and owner checks; Kids material context remains U7.
create or replace function private.attach_event_task_material(p_event_id uuid,p_task_id uuid,p_file_asset_id uuid)
returns void language plpgsql security definer set search_path='' as $$
declare target_group_id uuid; target_age integer; valid_task boolean; asset public.file_assets%rowtype;
begin
 select e.group_id,coalesce(g.display_age,g.age,
   case when g.group_kind='location' and g.team_suffix='Junior' then 7 else t.age_from end),
   e.task_id=p_task_id or exists(select 1 from public.event_additional_tasks x where x.event_id=e.id and x.task_id=p_task_id)
 into target_group_id,target_age,valid_task
 from public.events e join public.groups g on g.id=e.group_id join public.methodology_tasks t on t.id=p_task_id
 where e.id=p_event_id;
 if (select auth.uid()) is null or target_group_id is null or not coalesce(valid_task,false)
   or not (select private.has_group(target_group_id)) then
  raise exception 'Event task material permission denied' using errcode='42501';
 end if;
 select * into asset from public.file_assets where id=p_file_asset_id for update;
 if asset.id is null or asset.owner_id is distinct from (select auth.uid()) or asset.bucket<>'task-documents'
  or asset.scan_status<>'clean' or asset.context_group_id is distinct from target_group_id or asset.context_age is distinct from target_age then
  raise exception 'File is not a validated material for this event' using errcode='42501';
 end if;
 insert into public.event_materials(event_id,file_asset_id,source_type,actor_id)
 values(p_event_id,p_file_asset_id,'coach',(select auth.uid())) on conflict(event_id,file_asset_id) do nothing;
 insert into public.methodology_materials(task_id,age_from,age_to,file_asset_id,added_by)
 values(p_task_id,target_age,target_age,p_file_asset_id,(select auth.uid())) on conflict(task_id,file_asset_id) do nothing;
end $$;

-- Source: supplied “Футбол для дітей 5–7 років”, section 3, 25 tasks.
-- The source categories, not the legacy phase field, label this Kids catalogue.
insert into public.methodology_tasks(audience,phase,level,component,title,description,age_from,age_to,sort_order,is_active)
select 'kids','attack','individual',s.category,s.title,null,5,7,s.position,true
from (values
  (1,'Рухи та керування тілом','Навчати стрибати з відштовхуванням двома ногами та стійко приземлятися на обидві ноги.'),
  (2,'Рухи та керування тілом','Навчати виконувати невеликі стрибки на правій і лівій нозі.'),
  (3,'Рухи та керування тілом','Навчати зберігати рівновагу на одній нозі та після приземлення.'),
  (4,'Рухи та керування тілом','Навчати бігати зі зміною швидкості й напрямку.'),
  (5,'Рухи та керування тілом','Навчати гальмувати й зупинятися зі збереженням рівноваги.'),
  (6,'Рухи та керування тілом','Навчати долати прості перешкоди різними способами.'),
  (7,'Рухи та керування тілом','Навчати пересуватися, ураховуючи розташування інших дітей.'),
  (8,'Дії з м’ячем','Навчати підкидати й ловити м’яч двома руками.'),
  (9,'Дії з м’ячем','Навчати кидати та котити м’яч у визначеному напрямку або в ціль.'),
  (10,'Дії з м’ячем','Навчати спрямовувати м’яч руками партнерові та приймати його від партнера.'),
  (11,'Дії з м’ячем','Навчати вести м’яч ногами зі зміною напрямку й швидкості.'),
  (12,'Дії з м’ячем','Навчати зупиняти м’яч, що котиться.'),
  (13,'Дії з м’ячем','Навчати спрямовувати м’яч партнерові ногою, добираючи напрямок і силу удару.'),
  (14,'Дії з м’ячем','Навчати спрямовувати м’яч у ворота.'),
  (15,'Розуміння гри та взаємодія','Навчати розпізнавати власні ворота та ворота суперника.'),
  (16,'Розуміння гри та взаємодія','Навчати спрямовувати гру до воріт суперника: просуватися з м’ячем і продовжувати атаку.'),
  (17,'Розуміння гри та взаємодія','Навчати захищати власні ворота: розташовуватися між суперником і воротами, перешкоджати просуванню та ударам.'),
  (18,'Розуміння гри та взаємодія','Навчати знаходити вільне місце для отримання м’яча.'),
  (19,'Розуміння гри та взаємодія','Навчати піднімати руку й голосом повідомляти партнерові про готовність отримати передачу.'),
  (20,'Розуміння гри та взаємодія','Навчати взаємодіяти з партнером: помічати його, спрямовувати йому м’яч і допомагати продовжувати гру.'),
  (21,'Розуміння гри та взаємодія','Навчати обирати просте рішення: вести м’яч, передати партнерові або спрямувати у ворота.'),
  (22,'Сигнали, правила та спільне завдання','Навчати реагувати на свисток за попередньою домовленістю: зупинити дію та звернути увагу на тренера.'),
  (23,'Сигнали, правила та спільне завдання','Навчати розуміти коротке пояснення й відтворювати показане завдання.'),
  (24,'Сигнали, правила та спільне завдання','Навчати основних правил футболу та дотримуватися їх під час гри (грає руками лише воротар, не можна штовхатися та бити по ногах, мяч за межами поля, початок та завершення гри).'),
  (25,'Сигнали, правила та спільне завдання','Навчати узгоджувати свої дії з іншими дітьми та спільно виконувати завдання.')
) s(position,category,title)
where not exists(select 1 from public.methodology_tasks t where t.audience='kids' and t.title=s.title);

notify pgrst,'reload schema';
commit;
