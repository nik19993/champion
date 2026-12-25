// Synthetic PostgreSQL/RLS/booking checks. No production account or data is used.
// node scripts/verify-kids-tasks-db.mjs PGLITE_MODULE
import assert from 'node:assert/strict';
import {readFile,readdir} from 'node:fs/promises';
import {join,dirname,resolve} from 'node:path';
import {pathToFileURL,fileURLToPath} from 'node:url';
import {taskForGroup} from '../lib/domain/curriculum.ts';
const root=fileURLToPath(new URL('../',import.meta.url));
const modulePath=resolve(process.argv[2]);
const {PGlite}=await import(pathToFileURL(modulePath).href);
const {btree_gist}=await import(pathToFileURL(join(dirname(modulePath),'contrib/btree_gist.js')).href);
const db=new PGlite({extensions:{btree_gist}});
let checks=0,sequence=0;
const check=(a,b,label)=>{assert.deepEqual(a,b,label);checks++;};
const rows=async(q,args=[]) => (await db.query(q,args)).rows;
const scalar=async(q,args=[]) => (await rows(q,args))[0].value;
const reject=async(q,args,pattern,label)=>{await assert.rejects(db.query(q,args),pattern,label);checks++;};
const owner=async()=>{await db.exec("reset role;select set_config('request.jwt.claims','{}',false)");};
const identity=async(id,aal='aal1')=>{await owner();await db.query("select set_config('request.jwt.claims',$1,false)",[JSON.stringify({sub:id,aal})]);await db.exec('set role authenticated');};
try{
 await db.exec(await readFile(join(root,'supabase/tests/fixtures/kids-two-tasks.sql'),'utf8'));
 const users={};for(const name of ['admin','kids','other','peer','main7','main16','main17'])users[name]=await scalar("insert into profiles(full_name,role)values($1,$2)returning id value",[name,name==='admin'?'admin':'coach']);
 const groups={};for(const name of ['kids','other','main7','main16','main17']){
  const age=name.startsWith('main')?Number(name.slice(4)):null;
  groups[name]=(await rows("insert into groups(code,group_kind,team_suffix,age,display_age)values($1,$2,$3,$4,$4)returning *",[name,age?'age':'location',age?'A':'Junior',age]))[0];
  await db.query('insert into coach_group_assignments(coach_id,group_id)values($1,$2)',[users[name],groups[name].id]);
 }
 await db.query('insert into coach_group_assignments(coach_id,group_id)values($1,$2)',[users.peer,groups.kids.id]);
 const original={};for(const age of [7,8,16,17])original[age]=await scalar("insert into methodology_tasks(phase,level,title,age_from,age_to)values('attack','individual',$1,$2,$2)returning id value",[`Original U${age}`,age]);
 const oldCatalog=await rows('select * from methodology_tasks order by id');
 const legacy=await scalar("insert into events(group_id,event_type,start_at,duration_minutes,coach_id,task_id,title)values($1,'training','2097-01-01',60,$2,$3,'Legacy')returning id value",[groups.kids.id,users.kids,original[7]]);
 const legacyBefore=(await rows('select * from events where id=$1',[legacy]))[0];
 const migration=(await readdir(join(root,'supabase/migrations'))).find(name=>name.endsWith('_kids_catalog_and_two_tasks.sql'));
 assert.ok(migration);await db.exec(await readFile(join(root,'supabase/migrations',migration),'utf8'));
 // Historical selections are created under the previous policy in this isolated database.
 const legacySecond=await scalar("insert into events(group_id,event_type,start_at,duration_minutes,coach_id,task_id,title)values($1,'training','2097-01-02',60,$2,(select id from methodology_tasks where audience='kids' and sort_order=25),'Legacy secondary')returning id value",[groups.kids.id,users.kids]);
 await db.query('insert into event_additional_tasks(event_id,task_id)values($1,$2)',[legacySecond,original[7]]);
 const legacySecondBefore=(await rows('select * from events where id=$1',[legacySecond]))[0];
 const restriction=(await readdir(join(root,'supabase/migrations'))).find(name=>name.endsWith('_kids_catalog_only.sql'));
 assert.ok(restriction);await db.exec(await readFile(join(root,'supabase/migrations',restriction),'utf8'));
 check((await rows('select * from events where id=$1',[legacySecond]))[0],legacySecondBefore,'catalog restriction preserves legacy secondary event');
 check((await rows('select task_id from event_additional_tasks where event_id=$1',[legacySecond]))[0].task_id,original[7],'legacy U7 secondary is retained');

 check(await rows('select * from methodology_tasks where audience<>$1 order by id',['kids']),oldCatalog,'all original task fields preserved');
 check((await rows('select * from events where id=$1',[legacy]))[0],legacyBefore,'legacy training retained byte for byte');
 const source=JSON.parse(await readFile(join(root,'supabase/seed-data/kids-tasks-5-7.json'),'utf8'));
 const kidsTasks=await rows("select * from methodology_tasks where audience='kids' order by sort_order");
 check(kidsTasks.map(t=>({category:t.component,title:t.title})),source,'all 25 exact document tasks and categories');
 check(kidsTasks.length,25,'source has 25 tasks');
 const catalog=await rows('select * from methodology_tasks');
 const visible=async()=>rows('select id from methodology_tasks where is_active order by id');
 for(const who of ['kids','main7','main16','main17']){
  await identity(users[who]);
  const expected=catalog.filter(t=>taskForGroup(t,groups[who],'planning')).map(t=>t.id).sort();
  check((await visible()).map(t=>t.id),[...new Set([...expected,...(who==='kids'?[original[7]]:[])])].sort(),`${who}: RLS allows its catalogue plus retained historical labels`);
  if(who.startsWith('main'))check(expected,[original[who.slice(4)]],`${who}: its previous catalogue is unchanged`);
 }
 await identity(users.other);
 check((await visible()).map(t=>t.id),kidsTasks.map(t=>t.id).sort(),'Kids coach without historical U7 sees exactly the 25 handbook tasks');
 await identity(users.kids);
 const payload=(task=kidsTasks[0].id)=>({group_id:groups.kids.id,event_type:'training',start_at:new Date(Date.UTC(2098,0,1,8,sequence++*90)).toISOString(),duration_minutes:60,venue_id:null,venue_part:'whole',task_id:task,title:'Synthetic Kids training',notes:null,organizational_need:null,coach_comment:null,needs_substitute:false,idempotency_key:crypto.randomUUID()});
 const save=async(values,extra=null,id=null,version=null)=>scalar('select public.save_kids_event($1,$2,$3,$4) value',[id,JSON.stringify(values),extra,version]);
 const retainedPrimary=await save({...payload(original[7]),start_at:new Date(legacyBefore.start_at).toISOString(),title:'Legacy'},null,legacy,legacyBefore.updated_at);
 check(retainedPrimary.task_id,original[7],'historical primary U7 can be retained when editing its event');
 const retainedSecondary=await save({...payload(kidsTasks[24].id),start_at:new Date(legacySecondBefore.start_at).toISOString(),title:'Legacy secondary'},original[7],legacySecond,legacySecondBefore.updated_at);
 check(retainedSecondary.secondary_task_id,original[7],'historical secondary U7 can be retained when editing its event');
 for(const task of kidsTasks){
  const p=payload(task.id),saved=await save(p);
  check(saved.task_id,task.id,'save each source task');
  check((await rows('select task_id from events where id=$1',[saved.id]))[0].task_id,task.id,'reopen each saved source task');
 }
 const p=payload(),pair=await save(p,kidsTasks[1].id);
 check((await rows('select task_id from event_additional_tasks where event_id=$1',[pair.id]))[0].task_id,kidsTasks[1].id,'second task persisted under real coach RLS');
 check(await save(p,kidsTasks[1].id),pair,'lost-response retry returns the original event without a duplicate');
 const before=await scalar('select count(*)::int value from events');
 await reject('select public.save_kids_event(null,$1,$2,null)',[JSON.stringify({...p,notes:'Different draft'}),kidsTasks[1].id],/IDEMPOTENCY_CONFLICT/,'changed retry cannot falsely acknowledge stale values');
 for(const [task,extra,pattern]of[[kidsTasks[0].id,kidsTasks[0].id,/TASKS_MUST_DIFFER/],[null,kidsTasks[1].id,/KIDS_TASK_REQUIRED/],[kidsTasks[0].id,original[16],/TASK_NOT_AVAILABLE/],[original[8],null,/TASK_NOT_AVAILABLE/],[original[7],null,/TASK_NOT_AVAILABLE/],[kidsTasks[0].id,original[7],/TASK_NOT_AVAILABLE/]]){
  await reject('select public.save_kids_event(null,$1,$2,null)',[JSON.stringify(payload(task)),extra],pattern,'invalid tasks reject the entire save');
  check(await scalar('select count(*)::int value from events'),before,'failed save created no parent event');
 }
 await reject('select public.save_kids_event(null,$1,$2,null)',[JSON.stringify({...payload(),start_at:p.start_at}),kidsTasks[2].id],/conflicting key|exclusion constraint/,'booking conflict rolls back event and additional task');
 check(await scalar('select count(*)::int value from events'),before,'booking failure creates no partial event');
 await reject('insert into event_additional_tasks(event_id,task_id)values($1,$2)',[pair.id,kidsTasks[2].id],/permission denied/,'coach cannot bypass the atomic API');
 await reject('delete from event_additional_tasks where event_id=$1',[pair.id],/permission denied/,'direct delete cannot bypass parent version checks');
 await reject('update events set task_id=$1 where id=$2',[kidsTasks[1].id,pair.id],/INVALID_ADDITIONAL_TASK/,'legacy primary update cannot duplicate the secondary');
 const removed=await save(p,null,pair.id,pair.updated_at);
 check(await rows('select * from event_additional_tasks where event_id=$1',[pair.id]),[],'second task can be removed');
 await reject('select public.save_kids_event($1,$2,$3,$4)',[pair.id,JSON.stringify(p),kidsTasks[2].id,pair.updated_at],/EVENT_CHANGED_RELOAD/,'stale edit rejected');
 const restored=await save(p,kidsTasks[1].id,pair.id,removed.updated_at);
 const swapped=await save({...p,task_id:kidsTasks[1].id},kidsTasks[0].id,pair.id,restored.updated_at);
 check(swapped.task_id,kidsTasks[1].id,'two task positions can be exchanged atomically');
 check((await rows('select task_id from event_additional_tasks where event_id=$1',[pair.id]))[0].task_id,kidsTasks[0].id,'exchanged secondary retained');
 await identity(users.peer);
 check((await rows('select * from event_additional_tasks where event_id=$1',[pair.id])).length,1,'assigned peer may read');
 await reject('select public.save_kids_event($1,$2,null,$3)',[pair.id,JSON.stringify(p),swapped.updated_at],/EVENT_ACCESS_REQUIRED/,'assigned peer cannot edit another coach’s event');
 await identity(users.other);check(await rows('select * from event_additional_tasks where event_id=$1',[pair.id]),[],'foreign group cannot read the saved second task');
 await reject('select public.save_kids_event($1,$2,null,$3)',[pair.id,JSON.stringify(p),swapped.updated_at],/EVENT_ACCESS_REQUIRED/,'foreign coach cannot edit');
 await identity(users.admin);
 await reject('select public.save_kids_event($1,$2,null,$3)',[pair.id,JSON.stringify(p),swapped.updated_at],/EVENT_ACCESS_REQUIRED/,'administrator without MFA cannot edit');
 check(await rows('select * from event_additional_tasks where event_id=$1',[pair.id]),[],'administrator without MFA cannot read');
 await identity(users.admin,'aal2');check((await rows('select * from event_additional_tasks where event_id=$1',[pair.id])).length,1,'MFA administrator can read both tasks');
 await owner();await db.query("update methodology_tasks set is_active=false where id in($1,$2)",[kidsTasks[0].id,kidsTasks[1].id]);
 await identity(users.kids);
 check((await rows('select id from methodology_tasks where id in($1,$2)order by id',[kidsTasks[0].id,kidsTasks[1].id])).length,2,'historical primary and secondary labels remain readable');
 const retained=await save({...p,task_id:kidsTasks[1].id,notes:'Retain historical choices'},kidsTasks[0].id,pair.id,swapped.updated_at);
 check(retained.secondary_task_id,kidsTasks[0].id,'unchanged inactive selections remain editable');
 await reject('select public.save_kids_event(null,$1,$2,null)',[JSON.stringify(payload(kidsTasks[1].id)),kidsTasks[0].id],/TASK_NOT_AVAILABLE/,'new training cannot copy inactive tasks');
 await owner();await db.query('update methodology_tasks set is_active=true where id in($1,$2)',[kidsTasks[0].id,kidsTasks[1].id]);
 const asset=await scalar("insert into file_assets(owner_id,bucket,scan_status,context_group_id,context_age)values($1,'task-documents','clean',$2,7)returning id value",[users.kids,groups.kids.id]);
 await identity(users.kids);
 await db.query('select private.attach_event_task_material($1,$2,$3)',[pair.id,kidsTasks[0].id,asset]);
 check((await rows('select task_id from methodology_materials where file_asset_id=$1',[asset]))[0].task_id,kidsTasks[0].id,'document can be linked to the selected secondary task');
 await reject('select private.attach_event_task_material($1,$2,$3)',[pair.id,kidsTasks[2].id,asset],/permission denied/,'unselected task cannot receive this event’s file');
 const usage=await scalar('select usage_count value from task_usage where group_id=$1 and task_id=$2',[groups.kids.id,kidsTasks[0].id]);
 check(usage,2,'usage includes primary and secondary selections once per event');
 await owner();await db.query("update profiles set status='suspended' where id=$1",[users.kids]);
 await identity(users.kids);check(await visible(),[],'suspended coach cannot read the new catalogue');
 await reject('select public.save_kids_event(null,$1,null,null)',[JSON.stringify(payload())],/EVENT_ACCESS_REQUIRED/,'suspended coach cannot save');
 await owner();await db.query("update profiles set status='active' where id=$1",[users.kids]);await db.query('update coach_group_assignments set is_active=false where coach_id=$1',[users.kids]);
 await identity(users.kids);check(await rows('select * from event_additional_tasks'),[],'revocation removes saved secondary-task access');
 await reject('select public.save_kids_event(null,$1,null,null)',[JSON.stringify(payload())],/EVENT_ACCESS_REQUIRED/,'revoked coach cannot save');
 await owner();await db.exec('set role anon');await reject('select public.save_kids_event(null,$1,null,null)',[JSON.stringify(payload())],/permission denied/,'anonymous execution denied');
 console.log(`PASS: ${checks} Kids source, RLS/MFA, atomic persistence, retry, concurrency, file, booking and preservation checks.`);
}finally{await db.close();}
