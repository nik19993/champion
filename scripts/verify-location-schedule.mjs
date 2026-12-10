// Isolated PostgreSQL/RLS and actual React component checks; no production requests.
// node scripts/verify-location-schedule.mjs ESBUILD PLAYWRIGHT CHROMIUM PGLITE [BEFORE_JSON]
import assert from 'node:assert/strict';
import {readFile,readdir,mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
const root=fileURLToPath(new URL('../',import.meta.url));
const {build}=await import(pathToFileURL(resolve(process.argv[2])).href);
const {chromium}=await import(pathToFileURL(resolve(process.argv[3])).href);
const {PGlite}=await import(pathToFileURL(resolve(process.argv[5])).href);
const directory=await mkdtemp(join(tmpdir(),'champion-location-schedule-'));
const db=new PGlite();let browser,checks=0;
const check=(a,b,label)=>{assert.deepEqual(a,b,label);checks++;};
const admin='00000000-0000-0000-0000-000000000001',coach='00000000-0000-0000-0000-000000000002',suspended='00000000-0000-0000-0000-000000000003';
const identity=async(id,aal='aal2')=>db.exec(`reset role; select set_config('request.jwt.claims','${JSON.stringify({sub:id,aal})}',false); set role authenticated;`);
const reject=async(sql,match,label)=>{await assert.rejects(db.exec(sql),match,label);checks++;};
const semantic=rows=>rows.flatMap(row=>row.weekly_slots.map(slot=>JSON.stringify([row.school_number,row.group_name,row.coach_names,slot.weekday,slot.start_time,slot.end_time]))).sort();
try{
 await db.exec(`create role anon; create role authenticated; create role service_role bypassrls; create schema private; create schema auth;
 create table public.profiles(id uuid primary key,role text,status text);
 insert into public.profiles values ('${admin}','admin','active'),('${coach}','coach','active'),('${suspended}','admin','suspended');
 create function auth.jwt() returns jsonb language sql stable as $$select coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb$$;
 create function auth.uid() returns uuid language sql stable as $$select (auth.jwt()->>'sub')::uuid$$;
 create function private.is_admin() returns boolean language sql stable security definer set search_path='' as $$select coalesce(auth.jwt()->>'aal','aal1')='aal2' and exists(select 1 from public.profiles where id=auth.uid() and role='admin' and status='active')$$;
 create function private.set_updated_at() returns trigger language plpgsql set search_path='' as $$begin new.updated_at=now();return new;end$$;
 grant usage on schema public,private,auth to authenticated; grant execute on function private.is_admin() to authenticated;
 create table events(id text primary key);insert into events values('calendar-event');
 create table club_schedule_slots(id text primary key);insert into club_schedule_slots values('main-slot');`);
 await db.exec(await readFile(join(root,'supabase/migrations/20261116214851_admin_location_schedule.sql'),'utf8'));
 if(process.argv[6])for(const row of JSON.parse(await readFile(resolve(process.argv[6]),'utf8')))await db.query('insert into location_schedule_entries(id,school_number,sort_order,group_name,coach_names,weekly_slots)values($1,$2,$3,$4,$5,$6)',[row.id,row.school_number,row.sort_order,row.group_name,row.coach_names,JSON.stringify(row.weekly_slots)]);
 const seed=await readFile(join(root,'supabase/migrations/20261208185435_temporary_location_weekly_schedule.sql'),'utf8');
 await db.exec(seed);
 let rows=(await db.query('select * from location_schedule_entries order by school_number,sort_order,id')).rows;
 check(rows.length,13,'thirteen approved group entries');check(semantic(rows).length,21,'twenty-one approved occurrences');
 await db.exec(seed);check((await db.query('select * from location_schedule_entries order by school_number,sort_order,id')).rows,rows,'seed replay is idempotent');
 await identity(coach);check((await db.query('select * from location_schedule_entries')).rows.length,0,'coach cannot read');
 await identity(admin);check((await db.query('select * from location_schedule_entries')).rows.length,13,'MFA administrator can read');
 await db.exec("reset role;update location_schedule_entries set group_name='Changed after review' where id='school-5-kids'");
 await reject(seed,/changed since review/,'old seed refuses to replace a newer edit');await db.exec('rollback');
 await db.exec("update location_schedule_entries set group_name='Kids' where id='school-5-kids'");
 const editable=(await readdir(join(root,'supabase/migrations'))).find(name=>name.endsWith('_editable_location_schedule.sql'));
 assert.ok(editable);await db.exec(await readFile(join(root,'supabase/migrations',editable),'utf8'));
 const expanded=(await db.query('select * from location_schedule_entries order by school_number,sort_order,id')).rows;
 check(expanded.length,21,'each occurrence is independently editable');check(semantic(expanded),semantic(rows),'all names, groups, schools and times preserved');
 check(rows.every(row=>expanded.some(next=>next.id===row.id)),true,'all original IDs retained');
 rows=JSON.parse(JSON.stringify(expanded));
 const valid=JSON.stringify([{weekday:3,start_time:'17:00',end_time:'18:00'}]);
 const insert=(id,slots=valid)=>`insert into location_schedule_entries(id,school_number,group_name,coach_names,weekly_slots)values('${id}',2,'A',array['Тест Тренер'],'${slots}'::jsonb)`;
 for(const [id,aal,label]of[[coach,'aal1','coach'],[admin,'aal1','administrator without MFA'],[suspended,'aal2','suspended administrator']]){
  await identity(id,aal);check((await db.query('select * from location_schedule_entries')).rows.length,0,`${label} cannot read`);
  await reject(insert('forbidden'),/row-level security/,`${label} cannot insert`);
  check((await db.query("update location_schedule_entries set group_name='Forbidden' returning id")).rows.length,0,`${label} cannot update`);
  await reject("select public.remove_location_schedule_entry('school-5-kids',null)",/MFA_REQUIRED/,`${label} cannot remove`);
 }
 await identity(admin);await reject("delete from location_schedule_entries where id='school-5-kids'",/permission denied/,'unverified direct deletion not granted');
 for(const slots of [[],[{weekday:0,start_time:'17:00',end_time:'18:00'}],[{weekday:8,start_time:'17:00',end_time:'18:00'}],[{weekday:'2',start_time:'17:00',end_time:'18:00'}],[{weekday:2.5,start_time:'17:00',end_time:'18:00'}],[{weekday:2,start_time:'25:00',end_time:'18:00'}],[{weekday:2,start_time:'17:00',end_time:'17:00'}],[{weekday:2,start_time:'17:00',end_time:'16:00'}],[{weekday:2,start_time:'17:00',end_time:'18:00'},{weekday:4,start_time:'17:00',end_time:'18:00'}]])await reject(insert('invalid',JSON.stringify(slots)),/check constraint/,'invalid slot is rejected');
 await db.exec(insert('isolated-new'));checks++;
 const inserted=(await db.query("select * from location_schedule_entries where id='isolated-new'")).rows[0];
 await db.exec("update location_schedule_entries set group_name='B' where id='isolated-new'");
 const changed=(await db.query("select * from location_schedule_entries where id='isolated-new'")).rows[0];
 check(changed.updated_at>inserted.updated_at,true,'every edit updates the concurrency version');
 await reject("select public.remove_location_schedule_entry('isolated-new',null)",/LOCATION_SCHEDULE_CHANGED/,'missing deletion version rejected');
 await reject(`select public.remove_location_schedule_entry('isolated-new','${inserted.updated_at.toISOString()}')`,/LOCATION_SCHEDULE_CHANGED/,'stale deletion version rejected');
 check((await db.query('select public.remove_location_schedule_entry($1,$2) result',['isolated-new',changed.updated_at])).rows[0].result,{id:'isolated-new',removed:true},'checked delete confirms exact ID');
 check((await db.query('select public.remove_location_schedule_entry($1,$2) result',['isolated-new',changed.updated_at])).rows[0].result,{id:'isolated-new',removed:true},'lost-response deletion retry is idempotent');
 const thu=rows.find(row=>row.school_number===15&&row.group_name==='A'&&row.weekly_slots[0].weekday===4);
 const tue=rows.find(row=>row.school_number===15&&row.group_name==='A'&&row.weekly_slots[0].weekday===2);
 await db.query('update location_schedule_entries set weekly_slots=$1 where id=$2',[JSON.stringify([{weekday:2,start_time:'15:30',end_time:'16:30'}]),tue.id]);
 check(JSON.parse(JSON.stringify((await db.query('select * from location_schedule_entries where id=$1',[thu.id])).rows[0])),thu,'editing Tuesday leaves Thursday unchanged');
 await db.exec('reset role');
 check((await db.query('select * from events')).rows,[{id:'calendar-event'}],'calendar unchanged');
 check((await db.query('select * from club_schedule_slots')).rows,[{id:'main-slot'}],'main timetable unchanged');

 const bundle=join(directory,'fixture.js');
 await build({entryPoints:[join(root,'tests/ui/location-schedule-fixture.jsx')],outfile:bundle,bundle:true,platform:'browser',format:'esm',jsx:'automatic',tsconfig:join(root,'tsconfig.json'),define:{'process.env.NODE_ENV':'"test"'}});
 const[js,baseCss,componentCss]=await Promise.all([readFile(bundle),readFile(join(root,'app/globals.css')),readFile(join(directory,'fixture.css'))]);
 browser=await chromium.launch({executablePath:resolve(process.argv[4]),headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
 const page=await browser.newPage({viewport:{width:1280,height:900}});page.setDefaultTimeout(10000);
 const errors=[];page.on('pageerror',error=>errors.push(error.message));
 await page.addInitScript(entries=>{window.locationScheduleQa={entries,fail:location.hash==='#fail',requests:0};},[...rows].reverse());
 await page.route('**/*',route=>{const u=new URL(route.request().url());assert.equal(u.origin,'https://location-schedule.test');
  if(u.pathname==='/fixture.js')return route.fulfill({body:js,contentType:'application/javascript'});
  if(u.pathname==='/style.css')return route.fulfill({body:Buffer.concat([baseCss,componentCss]),contentType:'text/css'});
  return route.fulfill({body:'<!doctype html><html lang="uk"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"><div id="root"></div><script type="module" src="/fixture.js"></script></html>',contentType:'text/html'});
 });
 await page.goto('https://location-schedule.test');await page.getByRole('heading',{name:'Понеділок',exact:true}).waitFor();
 check(await page.getByRole('heading').allTextContents(),['Понеділок','Вівторок','Середа','Четвер','П’ятниця','Субота','Неділя'],'seven days in order like the main timetable');
 check(await page.locator('tbody tr').count(),21,'every approved occurrence visible');
 const thursday=page.getByRole('table',{name:'Розклад локацій · Четвер',exact:true});
 check(await thursday.getByRole('rowheader').allTextContents(),['Школа №15','Школа №16'],'numeric school order');
 check(await thursday.locator('tbody tr').evaluateAll(rows=>rows.map(row=>[...row.querySelectorAll('[data-label]')].map(cell=>cell.textContent))),[
 ['16:00–17:00','A','Сапрун Станіслав'],['17:00–18:00','B','Сапрун Станіслав'],['18:00–19:00','C','Сапрун Станіслав'],['19:00–20:00','Kids','Кондзьолка Андрій'],['17:00–18:00','Kids','Чистух Максим'],['18:00–19:00','B','Чистух Максим'],['19:00–20:00','A','Чистух Максим']],'approved Thursday times unchanged');
 const filters=page.getByRole('region',{name:'Фільтри розкладу локацій'});
 check(await filters.getByRole('combobox').count(),4,'same four filters as the main timetable');
 for(const[label,value,count]of[['День','4',7],['Група',JSON.stringify([15,'A']),2],['Тренер','Сапрун Станіслав',6],['Локація','16',3]]){await filters.getByLabel(label,{exact:true}).selectOption(value);check(await page.locator('tbody tr').count(),count,`${label} filters actual rows`);await filters.getByLabel(label,{exact:true}).selectOption('');}
 await filters.getByLabel('День',{exact:true}).selectOption('7');check(await page.getByText('Занять немає.',{exact:true}).count(),1,'empty day is clearly shown');await filters.getByLabel('День',{exact:true}).selectOption('');
 for(const width of[320,390,768,1280]){await page.setViewportSize({width,height:900});check(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true,`timetable fits ${width}px`);check(await page.locator('tbody tr').count(),21,`${width}px retains all rows`);}
 await page.setViewportSize({width:1280,height:900});
 const editor=page.getByRole('dialog'),save=()=>editor.getByRole('button',{name:'Зберегти',exact:true}).click();
 const entryRow=(day,school,group)=>page.getByRole('table',{name:`Розклад локацій · ${day}`,exact:true}).locator('tbody').filter({has:page.getByRole('rowheader',{name:`Школа №${school}`,exact:true})}).getByRole('row').filter({has:page.locator('[data-label="Група"] strong').getByText(group,{exact:true})});
 const tueA=entryRow('Вівторок',15,'A');
 await tueA.getByRole('button',{name:'Редагувати',exact:true}).click();await editor.getByLabel('Початок',{exact:true}).fill('15:30');await editor.getByLabel('Завершення',{exact:true}).fill('16:30');await save();await editor.waitFor({state:'hidden'});
 check(await tueA.locator('[data-label="Час"]').innerText(),'15:30–16:30','individual time edited');check(await entryRow('Четвер',15,'A').locator('[data-label="Час"]').innerText(),'16:00–17:00','other weekday unchanged');
 await page.evaluate(()=>{locationScheduleQa.optionsFail=true;});await page.getByRole('button',{name:'Додати заняття',exact:true}).click();await editor.getByRole('alert').waitFor();await page.evaluate(()=>{locationScheduleQa.optionsFail=false;});await editor.getByRole('button',{name:'Повторити',exact:true}).click();await editor.getByLabel('Локація',{exact:true}).selectOption('2');await editor.getByLabel('Група',{exact:true}).selectOption('A');await editor.getByLabel('День тижня',{exact:true}).selectOption('3');for(const name of ['Кондзьолка Андрій Васильович','Сапрун Станіслав Теодозійович','Тригуба Віталій Вікторович'])check(await editor.getByLabel('Тренер',{exact:true}).getByRole('option',{name,exact:true}).count(),1,'coach option preserves the full patronymic');await editor.getByLabel('Тренер',{exact:true}).selectOption('Гевчук Богдан');
 await editor.getByLabel('Завершення',{exact:true}).fill('16:00');await save();await editor.getByRole('alert').filter({hasText:'пізніше'}).waitFor();check(await editor.locator('footer').getByRole('alert').count(),1,'validation is next to save');await editor.getByLabel('Завершення',{exact:true}).fill('18:00');
 for(const width of[320,390,768,1280]){await page.setViewportSize({width,height:900});check(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true,`editor fits ${width}px`);}
 for(const mode of['null','wrong','error']){await page.evaluate(mode=>{locationScheduleQa.mode=mode;},mode);await save();await editor.getByRole('alert').waitFor();check(await editor.getByLabel('Група',{exact:true}).inputValue(),'A',`${mode} response preserves draft`);check(await page.evaluate(()=>locationScheduleQa.entries.length),21,`${mode} response does not create a row`);}
 await page.evaluate(()=>{locationScheduleQa.mode='lost-response';});await save();await editor.getByRole('alert').waitFor();check(await page.evaluate(()=>locationScheduleQa.entries.length),22,'response loss occurs after one creation');await page.evaluate(()=>{locationScheduleQa.mode=null;});await save();await editor.waitFor({state:'hidden'});check(await page.locator('tbody tr').count(),22,'retry preserves exactly one new occurrence');
 const wedA=entryRow('Середа',2,'A');await wedA.getByRole('button',{name:'Скопіювати',exact:true}).click();await editor.getByLabel('День тижня',{exact:true}).selectOption('5');await save();await editor.waitFor({state:'hidden'});check(await page.locator('tbody tr').count(),23,'copy creates a separate occurrence');check(await wedA.count(),1,'copy retains the original');
 const friA=entryRow('П’ятниця',2,'A');await friA.getByRole('button',{name:'Прибрати',exact:true}).click();const calls=await page.evaluate(()=>locationScheduleQa.calls.length);await editor.getByRole('button',{name:'Скасувати',exact:true}).click();check(await page.evaluate(()=>locationScheduleQa.calls.length),calls,'cancel removal performs no write');
 await friA.getByRole('button',{name:'Прибрати',exact:true}).click();for(const mode of['null','wrong','error','mfa']){await page.evaluate(mode=>{locationScheduleQa.mode=mode;},mode);await editor.getByRole('button',{name:'Прибрати',exact:true}).click();await editor.getByRole('alert').waitFor();check(await friA.count(),1,`${mode} cannot falsely remove a row`);}await page.evaluate(()=>{locationScheduleQa.mode=null;});await editor.getByRole('button',{name:'Прибрати',exact:true}).click();await editor.waitFor({state:'hidden'});check(await page.locator('tbody tr').count(),22,'checked removal succeeds');
 await wedA.getByRole('button',{name:'Прибрати',exact:true}).click();await editor.getByRole('button',{name:'Прибрати',exact:true}).click();await editor.waitFor({state:'hidden'});check(await page.locator('tbody tr').count(),21,'only added test occurrences removed');
 await tueA.getByRole('button',{name:'Редагувати',exact:true}).click();await editor.getByLabel('Початок',{exact:true}).fill('15:45');await page.evaluate(()=>{const row=locationScheduleQa.entries.find(row=>row.school_number===15&&row.group_name==='A'&&row.weekly_slots[0].weekday===2);row.updated_at='2099-01-01T00:00:00Z';row.group_name='Server update';});await save();await editor.getByRole('alert').filter({hasText:'вже змінили'}).waitFor();check(await editor.getByLabel('Початок',{exact:true}).inputValue(),'15:45','concurrent edit preserves local input');await editor.getByRole('button',{name:'Скасувати',exact:true}).click();
 await page.reload();await page.getByRole('heading',{name:'Понеділок',exact:true}).waitFor();check(await page.locator('tbody tr').count(),21,'all saved data survives refresh');
 await page.goto('https://location-schedule.test/#fail');await page.reload();await page.getByRole('alert').waitFor();await page.evaluate(()=>{locationScheduleQa.fail=false;});await page.getByRole('button',{name:'Повторити завантаження',exact:true}).click();await page.getByRole('heading',{name:'Понеділок',exact:true}).waitFor();check(await page.locator('tbody tr').count(),21,'read failure can be retried');
 check(errors,[],'no browser errors');console.log(`PASS: ${checks} location timetable, RLS/MFA, CRUD, concurrency, preservation and responsive checks.`);
}finally{await browser?.close();await db.close();await rm(directory,{recursive:true,force:true});}
