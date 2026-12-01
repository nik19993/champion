// Isolated PostgreSQL-compatible schema/RLS checks, with synthetic identities only.
// Usage: node scripts/verify-numbered-locations-db.mjs PGLITE_MODULE
import fs from "node:fs/promises";
import assert from "node:assert/strict";
import {pathToFileURL} from "node:url";
const {PGlite}=await import(pathToFileURL(process.argv[2]).href);
const db=new PGlite();
const root=new URL('../',import.meta.url);
let checks=0;
const check=(actual,expected)=>{assert.deepEqual(actual,expected);checks++;};
const scalar=async(sql,args=[]) => (await db.query(sql,args)).rows[0].value;
const owner=async()=>{await db.exec('reset role');await db.query("select set_config('request.jwt.claims','{}',false)");};
const identity=async(id,aal='aal1')=>{await owner();await db.query("select set_config('request.jwt.claims',$1,false)",[JSON.stringify({sub:id,aal})]);await db.exec('set role authenticated');};
try{
 await db.exec(await fs.readFile(new URL('supabase/tests/fixtures/location-curriculum.sql',root),'utf8'));
 await db.exec(await fs.readFile(new URL('supabase/tests/fixtures/numbered-locations.sql',root),'utf8'));
 const admin=await scalar("insert into profiles(role) values('admin') returning id as value");
 const coach=await scalar("insert into profiles(role) values('coach') returning id as value");
 await identity(admin,'aal2');
 const old=(await db.query("select * from create_location_group(5,'Junior',gen_random_uuid())")).rows[0];
 await owner();
 await db.exec('begin;'+await fs.readFile(new URL('supabase/migrations/20261130182834_location_age_bands_and_numbered_junior.sql',root),'utf8')+'commit;');
 check(await scalar('select display_code as value from groups where id=$1',[old.id]),'Лок. №5 Junior');
 await db.exec('begin;'+await fs.readFile(new URL('supabase/migrations/20261201184835_location_kids_display_names.sql',root),'utf8')+'commit;');
 check(await scalar('select display_code as value from groups where id=$1',[old.id]),'Лок. №5 Kids');
 await identity(admin,'aal2');
 const request=await scalar('select gen_random_uuid() as value');
 const second=(await db.query("select * from create_location_group(5,'Junior',$1,null,null,2)",[request])).rows[0];
 check(second.code,'Локація № 5 Junior 2');check(second.display_code,'Лок. №5 Kids 2');check(second.team_number,2);
 check(second.location_id,old.location_id);
 const replay=(await db.query("select * from create_location_group(5,'Junior',$1,null,null,2)",[request])).rows[0];check(replay.id,second.id);
 await assert.rejects(db.query("select * from create_location_group(5,'Junior',$1,null,null,3)",[request]),error=>error.code==='22023');checks++;
 await assert.rejects(db.query("select * from create_location_group(5,'Junior',gen_random_uuid(),null,null,2)"),error=>error.code==='23505');checks++;
 for(const [category,number] of [['A',2],['Junior',0],['Junior',100]]) {await assert.rejects(db.query('select * from create_location_group(5,$1,gen_random_uuid(),null,null,$2)',[category,number]),error=>error.code==='22023');checks++;}
 const b=(await db.query("select * from create_location_group(21,'B',gen_random_uuid())")).rows[0];
 const c=(await db.query("select * from create_location_group(21,'C',gen_random_uuid())")).rows[0];
 const third=(await db.query("select * from create_location_group(21,'Junior',gen_random_uuid(),null,null,2)")).rows[0];check(third.team_number,2);
 await owner();await db.query('insert into coach_group_assignments(coach_id,group_id) values($1,$2),($1,$3),($1,$4)',[coach,b.id,c.id,second.id]);
 await identity(coach);
 await assert.rejects(db.query("select * from create_location_group(29,'Junior',gen_random_uuid(),null,null,2)"),error=>error.code==='42501');checks++;
 const insert='insert into file_assets(owner_id,bucket,context_type,context_group_id,context_age) values($1,\'task-documents\',\'event_task_material\',$2,$3)';
 for(const [group,allowed,denied] of [[b,[9,10],[8,11,12]],[c,[11,12,13],[10,14,16]],[second,[7],[5]]]){
  for(const age of allowed){await db.query(insert,[coach,group.id,age]);checks++;}
  for(const age of denied){if(group===second)continue;await assert.rejects(db.query(insert,[coach,group.id,age]),error=>error.code==='42501');checks++;}
 }
 await owner();
 check(await scalar('select count(*)::int as value from groups where location_id=$1',[old.location_id]),2);
 check(await scalar("select count(*)::int as value from venues where name like '%5%'"),1);
 console.log(`PASS: ${checks} numbered Junior creation, replay, legacy API and document RLS checks.`);
}catch(error){console.error(error.message,error.code??'');process.exitCode=1;}finally{await db.close();}
