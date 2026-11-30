// Isolated real-component checks with synthetic data and intercepted network.
// Usage: node scripts/verify-location-debts-ui.mjs ESBUILD_MODULE PLAYWRIGHT_MODULE CHROMIUM
import assert from 'node:assert/strict';
import {readFile,mkdtemp,rm} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {pathToFileURL,fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('../',import.meta.url));
const {build}=await import(pathToFileURL(resolve(process.argv[2])).href);
const {chromium}=await import(pathToFileURL(resolve(process.argv[3])).href);
const directory=await mkdtemp(join(tmpdir(),'champion-debts-'));
let browser,checks=0;
const check=(actual,expected,label)=>{assert.deepEqual(actual,expected,label);checks++;};
try{
 const bundle=join(directory,'fixture.js');
 await build({entryPoints:[join(root,'tests/ui/location-debts-fixture.jsx')],outfile:bundle,bundle:true,platform:'browser',format:'esm',jsx:'automatic',tsconfig:join(root,'tsconfig.json'),define:{'process.env.NODE_ENV':'"test"'},alias:{'next/image':join(root,'tests/ui/image-stub.jsx')}});
 const [js,css,emblem]=await Promise.all([readFile(bundle),readFile(join(root,'app/globals.css')),readFile(join(root,'public/champion-club-emblem.jpg'))]);
 browser=await chromium.launch({executablePath:resolve(process.argv[4]),headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
 const page=await browser.newPage({viewport:{width:390,height:844},acceptDownloads:true});page.setDefaultTimeout(15000);
 const errors=[];page.on('pageerror',error=>errors.push(error.message));
 await page.route('**/*',async route=>{
  const url=new URL(route.request().url());if(url.origin!=='https://location-debts.test')throw Error('External request '+url.origin);
  if(url.pathname==='/fixture.js')return route.fulfill({body:js,contentType:'application/javascript'});
  if(url.pathname==='/style.css')return route.fulfill({body:css,contentType:'text/css'});
  if(url.pathname==='/champion-club-emblem.jpg')return route.fulfill({body:emblem,contentType:'image/jpeg'});
  return route.fulfill({body:'<!doctype html><html lang="uk"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"><div id="root"></div><script type="module" src="/fixture.js"></script></html>',contentType:'text/html'});
 });
 await page.goto('https://location-debts.test');
 const card=page.locator('.export-grid article').filter({has:page.getByRole('heading',{name:/^Заборгованість гравців/})});
 await card.getByText('Не сплатили: 2',{exact:true}).waitFor();checks++;
 const month=page.getByLabel('Місяць заборгованості',{exact:true});const currentMonth=await month.inputValue();
 const download=async name=>{const waiting=page.waitForEvent('download');await card.getByRole('button',{name,exact:true}).click();return await readFile(await(await waiting).path());};
 const csv=(await download('CSV')).toString('utf8');
 check(csv.indexOf('Ярема Данило')<csv.indexOf('Андрух Марко'),true,'CSV has school 2 before school 15, rather than global surname order');
 check(csv.includes('Коваль Артем'),false,'paid player is excluded');check((csv.match(/Ярема Данило/g)??[]).length,1,'goalkeeper membership never duplicates a child');
 check(csv.includes('Лок. №2 A')&&csv.includes('Лок. №15 B'),true,'CSV uses short location names');
 await page.evaluate(()=>{locationDebtsQa.text=[];});const pdf=await download('Завантажити PDF');
 check(pdf.subarray(0,5).toString(),'%PDF-','complete PDF is downloaded');
 const text=await page.evaluate(()=>locationDebtsQa.text);
 check(text.some(t=>t==='Не сплатили: 2'),true,'PDF and card show the same unique count');
 check(text.indexOf('Ярема Данило')<text.indexOf('Андрух Марко'),true,'PDF lists debtors under their groups');
 await page.locator('.workspace-header select').selectOption('group:school15');await card.getByText('Не сплатили: 1',{exact:true}).waitFor();checks++;
 await page.locator('.workspace-header select').selectOption('all');await card.getByText('Не сплатили: 2',{exact:true}).waitFor();
 await month.fill('2026-01');await card.getByText('Не сплатили: 0',{exact:true}).waitFor();checks++;
 await page.evaluate(()=>{locationDebtsQa.text=[];});await download('Завантажити PDF');check(await page.evaluate(()=>locationDebtsQa.text.some(t=>t.includes('Заборгованостей за вибраний місяць немає'))),true,'zero debt PDF reports no arrears');
 await page.evaluate(()=>{locationDebtsQa.mode='payment-error';});await month.fill(currentMonth);await card.getByRole('alert').waitFor();
 check(await card.getByRole('button',{name:'CSV',exact:true}).isDisabled(),true,'payment error cannot export a false debt list');
 check(await card.getByText('Не сплатили: —',{exact:true}).count(),1,'error is not misrepresented as zero debt');
 await page.evaluate(()=>{locationDebtsQa.mode='normal';});await card.getByRole('button',{name:'Повторити',exact:true}).click();await card.getByText('Не сплатили: 2',{exact:true}).waitFor();
 for(const width of [320,390,1280]){await page.setViewportSize({width,height:900});check(await card.evaluate(el=>el.scrollWidth<=el.clientWidth+1),true,`debt card fits ${width}px`);}
 await page.getByRole('button',{name:'Тест: створення груп',exact:true}).click();
 for(const school of [5,21]){
  await page.getByRole('button',{name:'Додати групу',exact:true}).click();
  await page.getByText('Локація',{exact:true}).locator('..').locator('select').selectOption(`school-${school}`);
  await page.getByText('Категорія групи',{exact:true}).locator('..').locator('select').selectOption('Junior');
  await page.getByLabel('Номер групи Junior',{exact:true}).fill('2');
  await page.getByRole('button',{name:'Створити групу',exact:true}).click();await page.getByRole('dialog').waitFor({state:'hidden'});
  check(await page.evaluate(()=>locationDebtsQa.created?.display_code),`Лок. №${school} Junior 2`,'numbered Junior created through the real form');
  check(await page.evaluate(()=>locationDebtsQa.calls.filter(c=>c.rpc==='create_location_group').at(-1)?.args.p_team_number),2,'form sends team number to the server');
 }
 check(errors,[],'no browser errors');console.log(`PASS: ${checks} monthly debt export, counts and numbered Junior form checks.`);
}finally{await browser?.close();await rm(directory,{recursive:true,force:true});}
