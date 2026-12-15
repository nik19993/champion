-- Synthetic subset for the new catalogue, atomic save, real RLS and booking exclusion.
-- Auth tokens, Storage HTTP and unrelated application workflows are not emulated.
create role anon; create role authenticated; create role service_role bypassrls;
create schema auth; create schema private;
create extension if not exists btree_gist;
grant usage on schema public,auth,private to authenticated,service_role;
create function auth.uid() returns uuid language sql stable as $$select (nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'sub')::uuid$$;
create function auth.jwt() returns jsonb language sql stable as $$select coalesce(nullif(current_setting('request.jwt.claims',true),'')::jsonb,'{}')$$;
create table profiles(id uuid primary key default gen_random_uuid(),full_name text default 'Synthetic',role text default 'coach',status text default 'active');
create table groups(id uuid primary key default gen_random_uuid(),code text,group_kind text,team_suffix text,age int,display_age int,is_active boolean default true);
create table coach_group_assignments(coach_id uuid references profiles(id),group_id uuid references groups(id),is_active boolean default true,primary key(coach_id,group_id));
create function private.has_group(gid uuid) returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.coach_group_assignments a join public.profiles p on p.id=a.coach_id where a.group_id=gid and a.coach_id=auth.uid() and a.is_active and p.status='active')
$$;
create function private.is_admin() returns boolean language sql stable security definer set search_path='' as $$
 select coalesce(auth.jwt()->>'aal','aal1')='aal2' and exists(select 1 from public.profiles where id=auth.uid() and role='admin' and status='active')
$$;
create function private.location_curriculum_age_matches(category text,age int) returns boolean language sql immutable set search_path='' as $$
 select case category when 'Junior' then age=7 when 'A' then age between 6 and 8 when 'B' then age between 9 and 10 when 'C' then age between 11 and 13 else false end
$$;
create table methodology_tasks(
 id uuid primary key default gen_random_uuid(),phase text not null,level text not null,component text,title text not null,description text,
 age_from smallint not null,age_to smallint not null,sort_order int default 0,is_active boolean default true,audience text default 'field',goalkeeper_stage text,context text default 'play',
 created_at timestamptz default now(),updated_at timestamptz default now(),
 constraint methodology_tasks_age_from_v2_check check(age_from between 6 and 17),
 constraint methodology_tasks_age_range_v2_check check(age_to between 6 and 17 and age_to>=age_from),
 constraint methodology_tasks_audience_check check(audience in('field','goalkeeper')),
 constraint tasks_audience_stage check((audience='field' and goalkeeper_stage is null)or(audience='goalkeeper' and goalkeeper_stage in('A','B','C')))
);
create table events(
 id uuid primary key default gen_random_uuid(),group_id uuid not null references groups(id),event_type text not null check(event_type in('training','oblast','ukraine','tournament','theory')),
 start_at timestamptz not null,duration_minutes int not null check(duration_minutes between 15 and 360),ends_at timestamptz not null,
 venue_id uuid,venue_part text default 'whole',task_id uuid references methodology_tasks(id),coach_id uuid not null references profiles(id),substitute_coach_id uuid,
 title text,notes text,organizational_need text,coach_comment text,needs_substitute boolean default false,original_start_at timestamptz,is_rescheduled boolean default false,
 status text default 'scheduled',idempotency_key uuid not null default gen_random_uuid() unique,created_by uuid,updated_by uuid,
 created_at timestamptz default now(),updated_at timestamptz default now(),
 constraint training_requires_task_type check(task_id is null or event_type='training'),
 constraint events_coach_booking_excl exclude using gist(coach_id with =,tstzrange(start_at,ends_at,'[)')with &&)where(status='scheduled')
);
create function private.set_end() returns trigger language plpgsql as $$begin new.ends_at=new.start_at+make_interval(mins=>new.duration_minutes);return new;end$$;
create trigger events_set_end before insert or update of start_at,duration_minutes on events for each row execute function private.set_end();
create function private.set_updated_at() returns trigger language plpgsql as $$begin new.updated_at=now();return new;end$$;
create trigger events_set_updated_at before update on events for each row execute function private.set_updated_at();
create table audit_log(id bigint generated always as identity primary key,actor_id uuid,action text,entity_type text,entity_id uuid,metadata jsonb default '{}',old_values jsonb,new_values jsonb);
create table file_assets(id uuid primary key default gen_random_uuid(),owner_id uuid,bucket text,scan_status text,context_group_id uuid,context_age int);
create table event_materials(id uuid primary key default gen_random_uuid(),event_id uuid references events(id),file_asset_id uuid references file_assets(id),source_type text,actor_id uuid,unique(event_id,file_asset_id));
create table methodology_materials(id uuid primary key default gen_random_uuid(),task_id uuid references methodology_tasks(id),file_asset_id uuid references file_assets(id),age_from int,age_to int,added_by uuid,unique(task_id,file_asset_id));
create view task_usage with(security_invoker=true)as select group_id,task_id,count(*)::int usage_count,max(start_at)last_used_at from events where task_id is not null and status<>'cancelled' group by group_id,task_id;
alter table profiles enable row level security;
alter table groups enable row level security;
alter table coach_group_assignments enable row level security;
alter table methodology_tasks enable row level security;
alter table events enable row level security;
alter table file_assets enable row level security;
alter table event_materials enable row level security;
alter table methodology_materials enable row level security;
alter table audit_log enable row level security;
create policy profiles_self on profiles for select to authenticated using(id=auth.uid() or private.is_admin());
create policy groups_read on groups for select to authenticated using(private.is_admin() or private.has_group(id));
create policy assignments_read on coach_group_assignments for select to authenticated using(coach_id=auth.uid() or private.is_admin());
create policy tasks_staff_read on methodology_tasks for select to authenticated using(private.is_admin() or(is_active and exists(select 1 from groups g where private.has_group(g.id)and audience='field' and g.group_kind='age' and age_from=coalesce(g.display_age,g.age)and age_to=age_from)));
create policy tasks_location_read on methodology_tasks for select to authenticated using(is_active and audience='field' and age_from=age_to and exists(select 1 from groups g where g.group_kind='location'and g.is_active and private.has_group(g.id)and private.location_curriculum_age_matches(g.team_suffix,age_from)));
create policy tasks_historical_group_read on methodology_tasks for select to authenticated using(exists(select 1 from events e where e.task_id=methodology_tasks.id and private.has_group(e.group_id)));
create policy events_admin_all on events for all to authenticated using(private.is_admin())with check(private.is_admin());
create policy events_read_group on events for select to authenticated using(private.is_admin() or private.has_group(group_id));
create policy events_coach_insert on events for insert to authenticated with check(private.has_group(group_id)and coach_id=auth.uid()and created_by=auth.uid());
create policy events_coach_update on events for update to authenticated using(private.has_group(group_id)and coach_id=auth.uid())with check(private.has_group(group_id)and coach_id=auth.uid());
create policy events_coach_delete on events for delete to authenticated using(private.has_group(group_id)and coach_id=auth.uid());
create policy event_materials_read on event_materials for select to authenticated using(private.is_admin()or exists(select 1 from events where id=event_id));
create policy materials_read on methodology_materials for select to authenticated using(private.is_admin()or exists(select 1 from groups g where private.has_group(g.id)and g.group_kind='location' and private.location_curriculum_age_matches(g.team_suffix,age_from)));
create policy files_read on file_assets for select to authenticated using(private.is_admin()or owner_id=auth.uid()or private.has_group(context_group_id));
create policy audit_read on audit_log for select to authenticated using(private.is_admin());
grant select on profiles,groups,coach_group_assignments,methodology_tasks,file_assets,event_materials,methodology_materials,audit_log,task_usage to authenticated;
grant select,insert,update,delete on events to authenticated;
