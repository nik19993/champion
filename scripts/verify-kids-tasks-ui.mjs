// Actual components with synthetic data; every request is intercepted, with no real accounts.
import assert from 'node:assert/strict';
import { readFile, mkdtemp, rm } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL, fileURLToPath } from 'node:url';
const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const {build}=await import(pathToFileURL(resolve(process.argv[2])).href);
const {chromium}=await import(pathToFileURL(resolve(process.argv[3])).href);
const dir=await mkdtemp(join(tmpdir(),'champion-kids-'));
let browser, page, checks=0;
const check=(a,b,m)=>{assert.deepEqual(a,b,m);checks++;};
try {
  const file=join(dir,'fixture.js');
  await build({entryPoints:[join(root,'tests/ui/location-curriculum-fixture.jsx')],outfile:file,bundle:true,platform:'browser',format:'esm',jsx:'automatic',tsconfig:join(root,'tsconfig.json'),define:{'process.env.NODE_ENV':'"test"'},alias:{'next/image':join(root,'tests/ui/image-stub.jsx')}});
  const [source,css]=await Promise.all([readFile(file),readFile(join(root,'app/globals.css'))]);
  browser=await chromium.launch({executablePath:resolve(process.argv[4]),headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
  page=await browser.newPage({viewport:{width:390,height:844}});page.setDefaultTimeout(8000);
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.context().route('**/*',route=>{
    const url=new URL(route.request().url());
    if(url.origin!=='https://curriculum-check.test')throw Error(`External request: ${url}`);
    if(url.pathname==='/fixture.js')return route.fulfill({body:source,contentType:'application/javascript'});
    if(url.pathname==='/style.css')return route.fulfill({body:css,contentType:'text/css'});
    return route.fulfill({body:'<!doctype html><html lang="uk"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"><div id="root"></div><script type="module" src="/fixture.js"></script></html>',contentType:'text/html'});
  });
  await page.goto('https://curriculum-check.test/?kids=1');
  const first=()=>page.getByLabel('Навчальне завдання',{exact:true});
  const second=()=>page.getByLabel('Друге навчальне завдання',{exact:true});
  const close=()=>page.getByRole('button',{name:'Закрити',exact:true}).first().click();
  const open=async group=>{await page.locator('.calendar-day.today .calendar-plus').click();await page.getByLabel('Група події').selectOption(group);};
  const editLast=async()=>{await page.getByLabel('Команда').selectOption('__all_coach_groups__');await page.locator('.calendar-event').last().click();};
  const save=async creating=>{await page.getByRole('button',{name:creating?'Створити подію':'Зберегти зміни',exact:true}).click();await page.locator('.modal-body').waitFor({state:'hidden'});};
  for(const category of ['Junior','Junior2','A','B','C','U16','U17']){
    await open(`group-${category}`);
    const isKids=category.startsWith('Junior');
    const actual=await first().locator('option[value^="kids-"]').count();
    check(actual,isKids?25:0,`${category}: source catalog is restricted to Kids`);
    check(await page.getByRole('button',{name:'Додати друге завдання',exact:true}).count(),isKids?1:0,`${category}: optional second choice is Kids only`);
    if(isKids){
      const expected=await page.evaluate(()=>curriculumQa.tasks.filter(t=>t.audience==='kids').map(t=>`${t.title} · ${t.component}`));
      // Labels carry the complete source title/category, without truncating stored content.
      const labels=await first().locator('option[value^="kids-"]').allTextContents();
      check(labels.every((label,i)=>label.includes(expected[i].split(' · ')[0])),true,'all 25 source titles are complete');
      check(await first().locator('option[value^="task-7-"]').count(),0,'Kids picker excludes U7 tasks');
    }
    await close();
  }
  console.log('Catalog scope checked.');
  await open('group-Junior');await first().selectOption('kids-1');await save(true);
  check(await page.evaluate(()=>curriculumQa.db.events.length),1,'one-task save creates exactly one event');
  await page.reload();await editLast();
  check(await first().inputValue(),'kids-1','single source task reopens after reload');
  check(await second().count(),0,'one task does not require a second');
  await page.getByRole('button',{name:'Додати друге завдання',exact:true}).click();
  check(await second().locator('option[value="kids-1"]').count(),0,'second choice excludes first task');
  check(await second().locator('option[value^="task-"]').count(),0,'second choice excludes all field tasks');
  await second().selectOption('kids-8');
  check(await first().locator('option[value="kids-8"]').count(),0,'first choice excludes second task');
  for(const mode of ['null-save','wrong-save','save-error']){
    await page.evaluate(mode=>{curriculumQa.mode=mode;},mode);
    await page.getByRole('button',{name:'Зберегти зміни',exact:true}).click();
    await page.locator('.event-editor-feedback').waitFor();
    check(await second().inputValue(),'kids-8',`${mode}: selection is retained`);
    check(await page.evaluate(()=>curriculumQa.db.events[0].event_additional_tasks),null,`${mode}: unconfirmed save does not mutate event`);
  }
  await page.evaluate(()=>{curriculumQa.mode='normal';});await save(false);
  await page.reload();await editLast();
  check([await first().inputValue(),await second().inputValue()],['kids-1','kids-8'],'both tasks reopen after page reload');
  for(const width of [320,390,768,1280]){
    await page.setViewportSize({width,height:844});
    check(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,`no horizontal overflow at ${width}px`);
  }
  await page.getByRole('button',{name:'Створити подібне',exact:true}).click();
  check([await first().inputValue(),await second().inputValue()],['kids-1','kids-8'],'copy preserves both task choices');
  await page.getByLabel('Час (Київ)',{exact:true}).fill('19:00');
  await page.evaluate(()=>{curriculumQa.mode='lost-save-response';});
  await page.getByRole('button',{name:'Створити подію',exact:true}).click();await page.locator('.event-editor-feedback').waitFor();
  check(await page.evaluate(()=>curriculumQa.db.events.length),2,'lost response can occur after one committed event');
  const retryKey=await page.evaluate(()=>curriculumQa.calls.filter(c=>c.rpc==='save_kids_event').at(-1).args.p_values.idempotency_key);
  await page.evaluate(()=>{curriculumQa.mode='normal';});await save(true);
  check(await page.evaluate(()=>curriculumQa.db.events.length),2,'retry does not duplicate the committed event');
  check(await page.evaluate(()=>curriculumQa.calls.filter(c=>c.rpc==='save_kids_event').at(-1).args.p_values.idempotency_key),retryKey,'retry uses the same idempotency key');
  await page.reload();await editLast();
  await page.getByRole('button',{name:'Прибрати друге завдання',exact:true}).click();await save(false);
  check(await page.evaluate(()=>curriculumQa.db.events.map(e=>e.event_additional_tasks?.task_id??null)),['kids-8',null],'removing second affects only edited event');
  await open('group-Junior');await first().selectOption('kids-2');await page.getByRole('button',{name:'Додати друге завдання',exact:true}).click();await second().selectOption('kids-3');
  await page.getByLabel('Група події').selectOption('group-A');
  check(await first().inputValue(),'','group change clears primary selection');check(await second().count(),0,'group change clears second selection');await close();
  await page.getByRole('button',{name:'Тест: адміністратор',exact:true}).click();
  await page.getByRole('tab',{name:/Групи локацій/}).click();
  await page.getByRole('button',{name:'Відкрити групу Лок. №16 Kids',exact:true}).click();
  await page.locator('.group-plan-list h4').first().waitFor();
  const report=await page.locator('.group-plan-list h4').first().textContent();
  const titles=await page.evaluate(()=>[curriculumQa.tasks.find(t=>t.id==='kids-1').title,curriculumQa.tasks.find(t=>t.id==='kids-8').title]);
  check(titles.every(title=>report.includes(title)),true,'actual administrator monthly plan displays both tasks');await close();
  await page.getByRole('button',{name:'Тест: методика',exact:true}).click();await page.getByRole('tab',{name:'Програма занять',exact:true}).click();await page.getByLabel('Команда').selectOption('group-Junior');
  check(await page.locator('.text-block').count(),25,'methodology displays all source tasks');
  check(await page.locator('.task-trigger').count(),0,'Kids methodology shows no U7 tasks');
  check(await page.getByRole('button',{name:'Тактика нападу',exact:true}).count(),0,'Kids programme has no empty U7 panel');
  await page.getByLabel('Команда').selectOption('group-A');
  check(await page.getByRole('heading',{name:'Kids. Завдання для дітей 5–7 років',exact:true}).count(),0,'Kids source catalog is absent from location A methodology');
  // Old U7 selections remain visible only on their saved event; copying requires a Kids task.
  await page.evaluate(()=>{
    const first=curriculumQa.tasks.find(t=>t.id==='task-7-attack-individual-play');
    const second=curriculumQa.tasks.find(t=>t.id==='task-7-defence-individual-play');
    const template=curriculumQa.db.events[0];
    curriculumQa.db.events.push({...template,id:crypto.randomUUID(),task_id:first.id,methodology_tasks:first,event_additional_tasks:{task_id:second.id,methodology_tasks:second},title:'Historical U7',updated_at:new Date().toISOString()});
    curriculumQa.persist();
  });
  await page.reload();await editLast();
  check([await first().inputValue(),await second().inputValue()],['task-7-attack-individual-play','task-7-defence-individual-play'],'historical U7 selections remain readable');
  check(await first().locator('option[value^="task-"]').count(),1,'only the retained historical primary is offered on its original event');
  check(await second().locator('option[value^="task-"]').count(),1,'only the retained historical secondary is offered on its original event');
  await page.getByRole('button',{name:'Створити подібне',exact:true}).click();
  check(await first().inputValue(),'','copy clears historical U7 primary');
  check(await first().locator('option[value^="task-"]').count(),0,'copy offers no U7 choices');
  check(await second().count(),0,'copy clears historical U7 secondary');
  await first().selectOption('kids-2');await save(true);
  check(await page.evaluate(()=>curriculumQa.db.events.at(-1).task_id),'kids-2','copy saves a handbook task');
  check(await page.evaluate(()=>curriculumQa.db.events.at(-2).task_id),'task-7-attack-individual-play','original historical event is unchanged');
  check(errors,[],'no uncaught browser errors');
  console.log(`PASS: ${checks} browser assertions: one/two tasks, reload, copy, save failures, safe retry, scope, mobile and administrator display.`);
}catch(error){if(page)console.error((await page.locator('body').innerText()).slice(-5000));throw error;}
finally{await browser?.close();await rm(dir,{recursive:true,force:true});}
