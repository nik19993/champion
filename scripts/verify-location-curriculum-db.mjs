// Focused isolated RLS and event-task persistence checks; never connects to Supabase.
// Usage: node scripts/verify-location-curriculum-db.mjs PGLITE_MODULE
// Synthetic table subset; Auth/Storage and booking constraints are not covered here.
import fs from "node:fs/promises";
import path from "node:path";
import assert from "node:assert/strict";
import { pathToFileURL, fileURLToPath } from "node:url";
import { taskForGroup } from "../lib/domain/curriculum.ts";
const modulePath=process.argv[2];
const {PGlite}=modulePath?await import(pathToFileURL(modulePath).href):await import("@electric-sql/pglite");
const root=fileURLToPath(new URL("../",import.meta.url));
const db=new PGlite();
let checks=0;
try {
 await db.exec(await fs.readFile(path.join(root,"supabase/tests/fixtures/location-curriculum.sql"),"utf8"));
 const scalar=async(sql,args=[]) => (await db.query(sql,args)).rows[0].value;
 const owner=async()=>{await db.exec("reset role");await db.query("select set_config('request.jwt.claims','{}',false)");};
 const identity=async(id,aal="aal1")=>{await owner();await db.query("select set_config('request.jwt.claims',$1,false)",[JSON.stringify({sub:id,aal})]);await db.exec("set role authenticated");};
 const check=(actual,expected,message)=>{assert.deepEqual(actual,expected,message);checks++;};
 const denied=async(sql,args=[])=>{await assert.rejects(db.query(sql,args),error=>error.code==="42501");checks++;};
 const admin="00000000-0000-4000-8000-000000000001";
 const scopes=["Junior","A","B","C","U16","U17"];
 const staff=new Map();
 await db.query("insert into profiles(id,role,status) values($1,'admin','active')",[admin]);
 await db.query("update profiles set role='admin',status='active',must_change_password=false where id=$1",[admin]);
 for(const scope of scopes){
   const id=await scalar("insert into profiles(full_name) values($1) returning id as value",[`Synthetic ${scope}`]);
   staff.set(scope,id);await db.query("update profiles set status='active',must_change_password=false where id=$1",[id]);
 }
 const groups=new Map();
 await identity(admin,"aal2");
 for(const scope of scopes.filter(scope=>!scope.startsWith("U"))){
   await owner();
   const row=(await db.query("insert into groups(code,group_kind,team_suffix) values($1,'location',$2) returning *",[`Локація № 9998 ${scope}`,scope])).rows[0];
   groups.set(scope,row);
 }
 await owner();
 for(const age of [16,17]) {
   const row=(await db.query("insert into groups(code,display_code,age,display_age,group_kind,team_suffix) values($1,$1,$2,$2,'age','A') returning *",[`U${age}A`,age])).rows[0];
   groups.set(`U${age}`,row);
 }
 for(const scope of scopes) await db.query("insert into coach_group_assignments(coach_id,group_id) values($1,$2)",[staff.get(scope),groups.get(scope).id]);
 for(let age=6;age<=17;age++) for(const phase of ["attack","defence"]) for(const level of ["individual","group","team"]) for(const context of ["play","standard"]) {
   await db.query("insert into methodology_tasks(phase,level,context,title,age_from,age_to,audience) values($1,$2,$3,$4,$5,$5,'field')",[phase,level,context,`Synthetic U${age} ${phase} ${level} ${context}`,age]);
 }
 await db.exec("insert into methodology_tasks(phase,level,title,age_from,age_to,audience,goalkeeper_stage) values('attack','individual','Synthetic goalkeeper',6,8,'goalkeeper','A'); insert into methodology_tasks(phase,level,title,age_from,age_to,audience,is_active) values('attack','individual','Synthetic inactive',7,7,'field',false)");
 const catalog=(await db.query("select * from methodology_tasks")).rows;
 const catalogHash=()=>scalar("select md5(string_agg(to_jsonb(t)::text,',' order by t.id)) as value from methodology_tasks t");
 const untouchedPolicyHash=()=>scalar("select md5(string_agg(to_jsonb(p)::text,',' order by p.tablename,p.policyname)) as value from pg_policies p where schemaname='public' and policyname<>'tasks_location_read'");
 const originalHash=await catalogHash(),originalPolicies=await untouchedPolicyHash();
 const visible=async()=> (await db.query("select id from methodology_tasks where is_active order by id")).rows.map(row=>row.id);
 const mainBefore=new Map();
 for(const scope of ["U16","U17"]) {await identity(staff.get(scope));mainBefore.set(scope,await visible());}
 await owner();await db.exec(await fs.readFile(path.join(root,"supabase/migrations/20261129195350_location_curriculum_access.sql"),"utf8"));
 await db.exec("begin;"+(await fs.readFile(path.join(root,"supabase/migrations/20261130182834_location_age_bands_and_numbered_junior.sql"),"utf8")).split("alter table public.groups add column")[0]+"commit;");
 check(await catalogHash(),originalHash,"the migration changes no catalog rows");
 check(await untouchedPolicyHash(),originalPolicies,"all other RLS policies remain byte-for-byte unchanged");
 check(await scalar("select location_min_age as value from (select private.location_min_age('A') as location_min_age) x"),6,"membership age bands stay unchanged");
 check(await scalar("select private.location_min_age('Junior') is null as value"),true,"Junior has no invented membership age band");
 const ranges={Junior:[7,7],A:[6,8],B:[9,10],C:[11,13]};
 let sequence=0,saved=0;
 for(const scope of scopes) {
   const group=groups.get(scope),coach=staff.get(scope);
   await identity(coach);
   const [min,max]=ranges[scope]??[Number(scope.slice(1)),Number(scope.slice(1))];
   const expected=catalog.filter(task=>task.is_active&&task.audience==="field"&&task.age_from===task.age_to&&task.age_from>=min&&task.age_to<=max).map(task=>task.id).sort();
   check(await visible(),expected,`${scope}: real RLS returns the complete approved range`);
   for(const use of ["program","planning"]) check(catalog.filter(task=>taskForGroup(task,group,use)).map(task=>task.id).sort(),expected,`${scope}: ${use} agrees with real RLS`);
   if(mainBefore.has(scope)) {check(await visible(),mainBefore.get(scope),`${scope}: its own catalog is unchanged`);continue;}
   for(let age=6;age<=18;age++) check(await scalar("select private.has_assigned_age($1) as value",[age]),age>=min&&age<=max,`${scope}: shared methodology/material access at U${age}`);
   for(const taskId of expected) {
     const start=new Date(Date.UTC(2098,0,1,8,sequence++*90)).toISOString();
     const event=(await db.query("insert into events(group_id,event_type,start_at,duration_minutes,task_id,coach_id,created_by) values($1,'training',$2,60,$3,$4,$4) returning id,task_id",[group.id,start,taskId,coach])).rows[0];
     check(event.task_id,taskId,`${scope}: insert training with the chosen task`);
     const reloaded=(await db.query("select e.task_id,e.group_id,t.title from events e join methodology_tasks t on t.id=e.task_id where e.id=$1",[event.id])).rows[0];
     check(reloaded,{task_id:taskId,group_id:group.id,title:catalog.find(task=>task.id===taskId).title},`${scope}: reopen training with its task under coach RLS`);
     saved++;
   }
   const foreign=groups.get(scope==="A"?"B":"A");
   await denied("insert into events(group_id,event_type,start_at,duration_minutes,task_id,coach_id,created_by) values($1,'training','2099-01-01 08:00:00Z',60,$2,$3,$3)",[foreign.id,expected[0],coach]);
   await owner();await db.query("update coach_group_assignments set is_active=false where coach_id=$1",[coach]);
   await identity(coach);
   check(await visible(),[],`${scope}: revoked assignment removes catalog access`);
   check(await scalar("select private.has_assigned_age($1) as value",[min]),false,`${scope}: revoked assignment removes material access`);
   await denied("insert into events(group_id,event_type,start_at,duration_minutes,task_id,coach_id,created_by) values($1,'training','2099-01-01 08:00:00Z',60,$2,$3,$3)",[group.id,expected[0],coach]);
   await owner();await db.query("update coach_group_assignments set is_active=true where coach_id=$1",[coach]);
   await db.query("update profiles set status='suspended' where id=$1",[coach]);
   await identity(coach);check(await visible(),[],`${scope}: suspended coach has no catalog access`);
   check(await scalar("select private.has_assigned_age($1) as value",[min]),false,`${scope}: suspended coach has no methodology access`);
   await owner();await db.query("update profiles set status='active' where id=$1",[coach]);
 }
 await owner();
 check(await catalogHash(),originalHash,"all tasks including U16/U17 retain every original field");
 check(await scalar("select count(*)::int as value from events"),saved,"all synthetic saves persist exactly once");
 await db.exec("set role anon");
 await denied("select private.location_curriculum_age_matches('Junior',7)");
 console.log(`PASS: ${checks} RLS/persistence assertions; ${saved} synthetic trainings saved and reopened; no real accounts or live data used.`);
}catch(error){console.error(error.message,error.cause?.code??error.code);process.exitCode=1;}finally{await db.close();}
