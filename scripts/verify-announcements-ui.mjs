// Actual admin and coach components with synthetic data and no external requests.
// node scripts/verify-announcements-ui.mjs ESBUILD PLAYWRIGHT CHROMIUM
import assert from 'node:assert/strict';
import {readFile,mkdtemp,rm} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath,pathToFileURL} from 'node:url';
const root=fileURLToPath(new URL('../',import.meta.url));
const {build}=await import(pathToFileURL(resolve(process.argv[2])).href);
const {chromium}=await import(pathToFileURL(resolve(process.argv[3])).href);
const directory=await mkdtemp(join(tmpdir(),'champion-announcements-'));
let browser,checks=0;const check=(a,b,label)=>{assert.deepEqual(a,b,label);checks++;};
try{
 const bundle=join(directory,'fixture.js');
 await build({entryPoints:[join(root,'tests/ui/announcements-fixture.jsx')],outfile:bundle,bundle:true,platform:'browser',format:'esm',jsx:'automatic',tsconfig:join(root,'tsconfig.json'),define:{'process.env.NODE_ENV':'"test"'},alias:{'next/image':join(root,'tests/ui/image-stub.jsx')}});
 const [js,css]=await Promise.all([readFile(bundle),readFile(join(root,'app/globals.css'))]);
 browser=await chromium.launch({executablePath:resolve(process.argv[4]),headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
 const page=await browser.newPage({viewport:{width:1280,height:900}});page.setDefaultTimeout(12000);
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',route=>{const u=new URL(route.request().url());assert.equal(u.origin,'https://announcements.test');
  if(u.pathname==='/fixture.js')return route.fulfill({body:js,contentType:'application/javascript'});
  if(u.pathname==='/style.css')return route.fulfill({body:css,contentType:'text/css'});
  return route.fulfill({body:'<!doctype html><html lang="uk"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"><div id="root"></div><script type="module" src="/fixture.js"></script></html>',contentType:'text/html'});
 });
 await page.goto('https://announcements.test');
 const text=page.getByLabel('Текст оголошення',{exact:true});await text.waitFor();
 check(await page.locator('#announcement-editor textarea').count(),1,'one announcement text field');
 check(await page.getByLabel('Назва',{exact:true}).count(),0,'no separate title input');
 await text.fill('Збори тренерів\nПочаток о 18:00.');await page.getByLabel('Попросити позначити ознайомлення',{exact:true}).check();
 await page.getByLabel('Усі тренери',{exact:true}).uncheck();await page.getByLabel('Андрій Тестовий',{exact:true}).check();
 await page.getByRole('button',{name:'Створити оголошення',exact:true}).click();await page.getByText(/Оголошення збережено/).waitFor();
 check(await page.evaluate(()=>announcementQa.calls.filter(c=>c.name==='save_announcement').length),1,'atomic save uses one request');
 await page.getByRole('heading',{name:'Не підтвердили ознайомлення — 1',exact:true}).waitFor();
 check(await page.locator('.announcement-recipients').isVisible(),true,'pending recipients are visible without expanding any block');
 check(await page.locator('.announcement-recipients').getByText('Андрій Тестовий',{exact:true}).count(),1,'the targeted trainer is pending');
 check(await page.locator('.announcement-recipients').getByText('Богдан Тестовий',{exact:true}).count(),0,'nonrecipients are not falsely pending');
 await page.getByRole('button',{name:'Тест: тренер',exact:true}).click();await page.locator('.announcement-card').waitFor();
 check(await page.locator('.announcement-card .announcement-text').innerText(),'Збори тренерів\nПочаток о 18:00.','the coach sees one copy of the text');
 check(await page.locator('.announcement-card').evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(255, 241, 242)','announcements have the requested red tint');
 check(await page.locator('[aria-label="Оголошення адміністратора"]').evaluate(el=>el.parentElement.firstElementChild===el),true,'announcement is first in the plan even without assigned groups');
 await page.getByRole('tab',{name:'Розклад',exact:true}).click();
 check(await page.locator('.announcement-card').isVisible(),false,'plan content is hidden in the schedule tab');
 await page.getByRole('tab',{name:'Мій план',exact:true}).click();
 check(await page.locator('.announcement-card').isVisible(),true,'red notice returns first in My Plan');
 await page.evaluate(()=>{announcementQa.mode='null';});await page.getByRole('button',{name:'Ознайомлений',exact:true}).click();await page.getByRole('alert').waitFor();
 check(await page.getByRole('button',{name:'Ознайомлений',exact:true}).count(),1,'empty acknowledgement response cannot show false success');
 await page.evaluate(()=>{announcementQa.mode=null;});await page.getByRole('button',{name:'Ознайомлений',exact:true}).click();await page.locator('.announcement-confirmed').waitFor();checks++;
 await page.getByRole('button',{name:'Тест: адміністратор',exact:true}).click();await page.getByRole('heading',{name:'Ознайомилися — 1',exact:true}).waitFor();
 check(await page.getByRole('heading',{name:'Не підтвердили ознайомлення — 0',exact:true}).count(),1,'the administrator sees updated acknowledgement');
 await page.evaluate(()=>{announcementQa.mode='recipient-error';});await page.getByRole('button',{name:'Оновити ознайомлення',exact:true}).click();await page.getByRole('alert').waitFor();
 check(await page.locator('.announcement-recipients').getByRole('heading').count(),0,'a failed check does not claim zero pending trainers');
 await page.evaluate(()=>{announcementQa.mode=null;});await page.getByRole('button',{name:'Оновити ознайомлення',exact:true}).click();await page.getByRole('heading',{name:'Ознайомилися — 1',exact:true}).waitFor();
 await page.getByRole('button',{name:'Редагувати',exact:true}).click();check(await text.inputValue(),'Збори тренерів\nПочаток о 18:00.','editing keeps all text in one field');
 await text.fill('Збори тренерів\nНовий час — 19:00.');await page.getByRole('button',{name:'Зберегти зміни',exact:true}).click();await page.getByText(/Оголошення збережено/).waitFor();
 await page.getByRole('heading',{name:'Не підтвердили ознайомлення — 1',exact:true}).waitFor();checks++;
 for(const width of [320,390,768,1280]){await page.setViewportSize({width,height:900});check(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true,`admin fits ${width}px`);}
 await page.getByRole('button',{name:'Тест: тренер',exact:true}).click();await page.getByRole('button',{name:'Ознайомлений',exact:true}).waitFor();
 for(const width of [320,390,768,1280]){await page.setViewportSize({width,height:900});check(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true,`coach fits ${width}px`);}
 check(errors,[],'no browser errors');console.log(`PASS: ${checks} announcement editing, read/unread, placement, error and responsive checks.`);
}finally{await browser?.close();await rm(directory,{recursive:true,force:true});}
