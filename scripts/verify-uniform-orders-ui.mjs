// Actual React forms with synthetic, persisted browser adapters. No real accounts/network.
// Usage: node scripts/verify-uniform-orders-ui.mjs ESBUILD_MODULE PLAYWRIGHT_MODULE CHROMIUM_PATH
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath,pathToFileURL} from 'node:url';
const root=fileURLToPath(new URL('../',import.meta.url));
const {build}=await import(pathToFileURL(resolve(process.argv[2])).href);
const {chromium}=await import(pathToFileURL(resolve(process.argv[3])).href);
const temp=await fs.mkdtemp(join(tmpdir(),'champion-uniform-ui-'));
let browser,checks=0;
const check=(actual,expected,message)=>{assert.deepEqual(actual,expected,message);checks++;};
try{
 await build({entryPoints:[join(root,'tests/ui/uniform-orders-fixture.jsx')],outfile:join(temp,'fixture.js'),bundle:true,format:'iife',platform:'browser',jsx:'automatic',tsconfig:join(root,'tsconfig.json'),define:{'process.env.NODE_ENV':'"test"'}});
 const js=await fs.readFile(join(temp,'fixture.js')),css=await fs.readFile(join(root,'app/globals.css')),photo=await fs.readFile(join(root,'public/equipment/champion-catalog-2026-clear.webp'));
 const assets=new Map(await Promise.all(['gksave-cyclone.webp','gksave-first.webp','gksave-prime.webp','gksave-wildsave.webp'].map(async name=>['/equipment/'+name,await fs.readFile(join(root,'public/equipment',name))])));
 browser=await chromium.launch({executablePath:resolve(process.argv[4]),headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
 const page=await browser.newPage({viewport:{width:1280,height:900}}),errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',route=>{const url=new URL(route.request().url());assert.equal(url.origin,'https://uniform-check.test');if(url.pathname==='/fixture.js')return route.fulfill({body:js,contentType:'application/javascript'});if(url.pathname==='/style.css')return route.fulfill({body:css,contentType:'text/css'});if(url.pathname.startsWith('/equipment/'))return route.fulfill({body:assets.get(url.pathname)??photo,contentType:'image/webp'});return route.fulfill({body:'<!doctype html><html lang="uk"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/style.css"><style>.uniform-qa{max-width:1160px;margin:20px auto;padding:16px}.uniform-qa>nav{display:flex;gap:10px;margin-bottom:20px}</style><div id="root"></div><script src="/fixture.js"></script></html>',contentType:'text/html'});});
 await page.goto('https://uniform-check.test');await page.getByRole('heading',{name:'Замовлення форми',exact:true}).waitFor();
 check(await page.locator('.uniform-product-card').count(),8,'eight real catalogue products');
 await page.getByRole('button',{name:'Надіслати заявку',exact:true}).click();await page.getByRole('alert').filter({hasText:'Оберіть хоча б одну'}).waitFor();
 check(await page.evaluate(()=>window.uniformQa.calls.length),0,'empty order never submitted');
 const shirt=page.locator('.uniform-product-card').filter({has:page.getByRole('heading',{name:'Ігрова футболка',exact:true})});
 await shirt.getByRole('checkbox',{name:'Обрати',exact:true}).check();
 await page.getByRole('button',{name:'Надіслати заявку',exact:true}).click();await page.getByRole('alert').filter({hasText:'оберіть колір і розмір'}).waitFor();checks++;
 await shirt.getByRole('radio',{name:'Жовтий',exact:true}).click();await shirt.getByLabel('Ігрова футболка: розмір 1',{exact:true}).selectOption('S');
 await shirt.getByLabel('Ігрова футболка: кількість 1',{exact:true}).fill('2');await shirt.getByLabel('Ігрова футболка: номер 1',{exact:true}).fill('1');
 await shirt.getByRole('checkbox',{name:/Прізвище/}).check();
 await shirt.getByRole('button',{name:'Ще колір або розмір',exact:true}).click();
 await shirt.getByRole('radiogroup',{name:'Ігрова футболка: колір 2',exact:true}).getByRole('radio',{name:'Чорний',exact:true}).click();
 await shirt.getByLabel('Ігрова футболка: розмір 2',{exact:true}).selectOption('M');await shirt.getByLabel('Ігрова футболка: номер 2',{exact:true}).fill('9');
 const bag=page.locator('.uniform-product-card').filter({has:page.getByRole('heading',{name:'Рюкзак',exact:true})});await bag.getByRole('checkbox',{name:'Обрати',exact:true}).check();
 check(await bag.getByRole('combobox').count(),0,'single-size backpack requires no artificial size choice');
 await page.getByRole('button',{name:'Зберегти чернетку',exact:true}).click();await page.getByText('Чернетку збережено. Вона не потрапляє до закупівлі.',{exact:true}).waitFor();
 check(await page.evaluate(()=>window.uniformQa.db.uniform_requests[0].status),'not_ordered');
 await page.reload();await shirt.getByLabel('Ігрова футболка: номер 1',{exact:true}).waitFor();check(await shirt.getByLabel('Ігрова футболка: номер 1',{exact:true}).inputValue(),'1','saved draft reopens after refresh');
 for(const mode of ['null','wrong','error']){
  await page.evaluate(mode=>window.uniformQa.mode=mode,mode);await page.getByRole('button',{name:'Надіслати заявку',exact:true}).click();await page.getByRole('alert').filter({hasText:'Збереження не підтверджено'}).waitFor();
  check(await shirt.getByLabel('Ігрова футболка: кількість 1',{exact:true}).inputValue(),'2',`${mode}: failed request retains data`);
 }
 await page.evaluate(()=>window.uniformQa.mode=null);await page.getByRole('button',{name:'Надіслати заявку',exact:true}).click();await page.getByText(/Заявку надіслано адміністратору/).waitFor();
 check(await page.evaluate(()=>window.uniformQa.db.uniform_requests.length),1,'retry does not duplicate order');
 const order=await page.evaluate(()=>window.uniformQa.db.uniform_requests[0]);check(order.uniform_request_items.length,3);check(order.uniform_request_items[0].surname_print,'Тестовий');
 await page.getByRole('button',{name:'Тест: адміністратор',exact:true}).click();await page.getByRole('heading',{name:'Що потрібно замовити',exact:true}).waitFor();
 check(await page.locator('.uniform-summary-table tbody tr').count(),3);check(await page.locator('.uniform-fulfillment-card').getByText('Нанести №1',{exact:true}).count(),1);check(await page.getByText(/Тренер: Тестовий Тренер/).count(),1);
 const card=page.locator('.uniform-fulfillment-card');await card.getByLabel('Коментар',{exact:true}).fill('Погодити нанесення');await card.getByRole('button',{name:'Зберегти',exact:true}).click();await card.locator('.save-state-label.saved').waitFor();checks++;
 await card.getByLabel('Стан замовлення',{exact:true}).selectOption('preparing');await card.getByRole('button',{name:'Зберегти',exact:true}).click();await card.getByRole('alert').filter({hasText:'Вкажіть ціну нанесення номера'}).waitFor();
 check(await page.evaluate(()=>window.uniformQa.db.uniform_requests[0].status),'requested','unquoted numbers block preparation');
 await card.getByLabel('Ціна номера 1: Жовтий S',{exact:true}).fill('0');await card.getByLabel('Ціна номера 9: Чорний M',{exact:true}).fill('0');await card.getByRole('button',{name:'Зберегти',exact:true}).click();await page.getByRole('heading',{name:'Нових заявок на форму немає',exact:true}).waitFor();
 check(await page.locator('.uniform-summary-table').count(),0,'prepared order removed from procurement');
 await page.getByRole('tab',{name:/Підготовка й видача/}).click();await card.getByLabel('Стан замовлення',{exact:true}).waitFor();
 for(const width of [320,390,768,1280]){await page.setViewportSize({width,height:900});check(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,`${width}: admin has no page overflow`);}
 await page.screenshot({path:'/tmp/champion-uniform-admin-qa.png',fullPage:true});
 await card.getByLabel('Стан замовлення',{exact:true}).selectOption('issued');await card.getByRole('button',{name:'Зберегти',exact:true}).click();await page.getByText('Видачу збережено в архіві.',{exact:true}).waitFor();
 await page.getByRole('tab',{name:/Архів видач/}).click();await card.getByText('Нанести №1',{exact:true}).waitFor();checks++;
 await page.getByRole('button',{name:'Тест: тренер',exact:true}).click();await page.getByText('Раніше видане екіпірування (1)',{exact:true}).waitFor();
 check(await page.locator('.uniform-product-card.selected').count(),0,'issued order allows a new order');
 for(const width of [320,390,768,1280]){await page.setViewportSize({width,height:900});check(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,`${width}: coach has no page overflow`);}
 await page.setViewportSize({width:390,height:844});await page.screenshot({path:'/tmp/champion-uniform-coach-qa.png',fullPage:true});
 await bag.getByRole('checkbox',{name:'Обрати',exact:true}).check();await page.getByRole('button',{name:'Надіслати заявку',exact:true}).click();await page.getByText(/Заявку надіслано адміністратору/).waitFor();
 check(await page.evaluate(()=>window.uniformQa.db.uniform_requests.length),2,'repeat equipment order keeps issue history');
 // Catalogue removal: failure never hides an item, while past orders keep their snapshots.
 await page.getByRole('button',{name:'Тест: адміністратор',exact:true}).click();
 const catalogEntry=name=>page.locator('.uniform-catalog-entry').filter({has:page.getByRole('heading',{name,exact:true})});
 const removeDialog=page.getByRole('dialog',{name:'Видалити позицію форми?',exact:true});
 await catalogEntry('Шорти').getByRole('button',{name:'Видалити',exact:true}).click();await removeDialog.getByRole('button',{name:'Скасувати',exact:true}).click();
 check(await page.evaluate(()=>window.uniformQa.calls.filter(c=>c.name==='delete_uniform_catalog_item').length),0,'cancelling removal sends no mutation');
 await catalogEntry('Шорти').getByRole('button',{name:'Видалити',exact:true}).click();
 for(const mode of ['null','wrong','error']){
  await page.evaluate(mode=>window.uniformQa.mode=mode,mode);await removeDialog.getByRole('button',{name:'Видалити позицію',exact:true}).click();await removeDialog.getByRole('alert').waitFor();
  check(await catalogEntry('Шорти').count(),1,`${mode}: no false catalogue removal`);check(await page.evaluate(()=>window.uniformQa.db.uniform_catalog_items.some(c=>c.id==='catalog-1')),true);
 }
 await page.evaluate(()=>{window.uniformQa.mode=null;window.uniformQa.db.uniform_catalog_items.find(c=>c.id==='catalog-1').updated_at='2099-01-01T00:00:00Z';});
 await removeDialog.getByRole('button',{name:'Видалити позицію',exact:true}).click();await removeDialog.getByRole('alert').filter({hasText:'Оновіть каталог'}).waitFor();check(await catalogEntry('Шорти').count(),1,'stale catalogue version is not deleted');
 await removeDialog.getByRole('button',{name:'Оновити каталог',exact:true}).click();await removeDialog.waitFor({state:'hidden'});await catalogEntry('Шорти').waitFor();checks++;
 await catalogEntry('Шорти').getByRole('button',{name:'Видалити',exact:true}).click();await removeDialog.getByRole('button',{name:'Видалити позицію',exact:true}).click();await removeDialog.waitFor({state:'hidden'});
 check(await catalogEntry('Шорти').count(),0,'unused entry disappears immediately');check(await page.evaluate(()=>window.uniformQa.db.uniform_catalog_items.some(c=>c.id==='catalog-1')),false,'unused entry actually removed');
 await page.reload();await page.getByRole('button',{name:'Тест: адміністратор',exact:true}).click();check(await catalogEntry('Шорти').count(),0,'deleted item stays gone after refresh');
 const snapshot=await page.evaluate(()=>JSON.stringify(window.uniformQa.db.uniform_requests.map(o=>({id:o.id,status:o.status,items:o.uniform_request_items.map(item=>({...item,uniform_catalog_items:undefined}))}))));
 await page.getByRole('combobox',{name:'Позиція форми',exact:true}).selectOption('catalog-0');
 await catalogEntry('Ігрова футболка').getByRole('button',{name:'Видалити',exact:true}).click();await removeDialog.getByRole('button',{name:'Видалити позицію',exact:true}).click();await removeDialog.waitFor({state:'hidden'});
 check(await catalogEntry('Ігрова футболка').count(),0,'referenced entry also disappears from admin catalogue');check(await page.getByRole('combobox',{name:'Позиція форми',exact:true}).inputValue(),'all','removed item filter resets');
 check(await page.evaluate(()=>window.uniformQa.db.uniform_catalog_items.find(c=>c.id==='catalog-0').is_active),false,'referenced row retired');
 check(await page.evaluate(()=>JSON.stringify(window.uniformQa.db.uniform_requests.map(o=>({id:o.id,status:o.status,items:o.uniform_request_items.map(item=>({...item,uniform_catalog_items:undefined}))})))),snapshot,'all order statuses, prices and printing survive');
 await page.getByRole('tab',{name:/Архів видач/}).click();await page.locator('.uniform-fulfillment-card').getByText('Нанести №1',{exact:true}).waitFor();checks++;
 await catalogEntry('Рюкзак').getByRole('button',{name:'Видалити',exact:true}).click();await removeDialog.getByRole('button',{name:'Видалити позицію',exact:true}).click();await removeDialog.waitFor({state:'hidden'});
 for(const width of [320,390,1280]){await page.setViewportSize({width,height:900});check(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,`${width}: catalogue actions do not overflow`);}
 await page.getByRole('button',{name:'Тест: тренер',exact:true}).click();const retiredBag=page.locator('.uniform-product-card.retired').filter({has:page.getByRole('heading',{name:'Рюкзак',exact:true})});await retiredBag.waitFor();checks++;
 await retiredBag.getByRole('checkbox',{name:'Обрано',exact:true}).click();check(await retiredBag.count(),0,'a removed catalogue item can be removed from an existing draft');
 await page.locator('.uniform-player-picker select').selectOption('player-b');await page.locator('.uniform-product-card').first().waitFor();
 check(await page.locator('.uniform-product-card').getByRole('heading',{name:'Рюкзак',exact:true}).count(),0,'deleted product not offered in a new order');
 check(await page.locator('.uniform-product-card').getByRole('heading',{name:'Ігрова футболка',exact:true}).count(),0,'issued product remains historical only');
 // Goalkeeper catalogue remains separate while sharing one player basket.
 await page.getByRole('tab',{name:'Для воротарів',exact:true}).click();
 check(await page.locator('.uniform-product-card').count(),4,'four glove models in a separate catalogue');
 check(await page.locator('.uniform-coach-page > [role=tablist]').count(),1,'catalogue tabs are at the top of the coach page');
 check(await page.locator('.uniform-glove-art').count(),4,'all four glove photos are rendered for the coach');
 check(await page.locator('.uniform-glove-art').evaluateAll(els=>Promise.all(els.map(el=>new Promise(resolve=>{const image=new Image();image.onload=()=>resolve([image.naturalWidth,image.naturalHeight]);image.onerror=()=>resolve(null);image.src=el.style.backgroundImage.slice(5,-2);})))),[[1000,1000],[1000,1000],[1000,1000],[1000,1000]],'every model photo actually decodes from its asset');
 const gloves=page.locator('.uniform-product-card').filter({has:page.getByRole('heading',{name:'GK SAVE Cyclone grip',exact:true})});
 check(await gloves.getByText('Ціна уточнюється',{exact:true}).count(),1,'unknown price is never shown as free');
 await gloves.getByRole('checkbox',{name:'Обрати',exact:true}).check();
 check(await gloves.getByLabel('GK SAVE Cyclone grip: розмір 1',{exact:true}).locator('option').allTextContents(),['Оберіть розмір','7','8','9','10'],'supplied glove sizes only');
 await gloves.getByLabel('GK SAVE Cyclone grip: розмір 1',{exact:true}).selectOption('7');
 await page.getByRole('tab',{name:'Для польових гравців',exact:true}).click();
 check(await page.locator('.uniform-basket').getByText('GK SAVE Cyclone grip',{exact:true}).count(),1,'basket survives catalogue switching');
 check(await page.locator('.uniform-basket').innerText().then(text=>text.includes('Попередня сума: Ціна уточнюється')),true,'unknown total is explicit');
 const cotton=page.locator('.uniform-product-card').filter({has:page.getByRole('heading',{name:'Футболка ХБ',exact:true})});await cotton.getByRole('checkbox',{name:'Обрати',exact:true}).check();await cotton.getByLabel('Футболка ХБ: розмір 1',{exact:true}).selectOption('S');
 await page.getByRole('button',{name:'Надіслати заявку',exact:true}).click();await page.getByText(/Заявку надіслано адміністратору/).waitFor();checks++;
 await page.getByRole('button',{name:'Тест: адміністратор',exact:true}).click();
 check(await page.locator('.uniform-summary-table').getByText('GK SAVE Cyclone grip',{exact:true}).count(),0,'general procurement excludes goalkeeper quantities from a mixed order');
 await page.getByRole('tab',{name:'Для воротарів',exact:true}).click();
 check(await page.locator('.uniform-summary-table tbody tr').count(),1,'goalkeeper procurement contains only the goalkeeper line');
 const gloveOrder=page.locator('.uniform-fulfillment-card').filter({has:page.getByRole('heading',{name:'Інший Гравець',exact:true})});
 check(await gloveOrder.getByText('Футболка ХБ',{exact:true}).count(),1,'mixed player order remains complete in both catalogues');
 await gloveOrder.getByLabel('Стан замовлення',{exact:true}).selectOption('preparing');
 await gloveOrder.getByRole('button',{name:'Зберегти',exact:true}).click();await gloveOrder.getByRole('alert').filter({hasText:'Уточніть ціну кожної позиції'}).waitFor();checks++;
 await gloveOrder.getByLabel('Ціна екіпірування: GK SAVE Cyclone grip 7',{exact:true}).fill('500');
 await gloveOrder.getByRole('button',{name:'Зберегти',exact:true}).click();await page.getByRole('tab',{name:/Підготовка й видача/}).click();await gloveOrder.getByRole('heading',{name:'Інший Гравець',exact:true}).waitFor();
 check(await gloveOrder.getByText('1 × 500 грн',{exact:true}).count(),1,'agreed quote is displayed on the order');

 await page.getByRole('tab',{name:'Для воротарів',exact:true}).click();
 check(await page.locator('.uniform-catalog-entry').count(),4,'administrator sees the goalkeeper catalogue separately');
 check(await page.locator('.uniform-glove-art').count(),4,'all four glove photos are rendered for the administrator');
 check(await page.locator('.uniform-catalog-settings').isVisible(),true,'catalogue is visible without expanding settings');
 await page.locator('.uniform-catalog-entry').first().getByRole('button',{name:'Редагувати',exact:true}).click();
 const editor=page.getByRole('dialog',{name:'Редагувати позицію форми',exact:true});
 check(await editor.getByLabel('Ціна за 1 шт., грн',{exact:true}).inputValue(),'','empty catalogue price is retained');
 check(await editor.getByLabel('Ціна за 1 шт., грн',{exact:true}).evaluate(el=>el.required),false,'unknown goalkeeper price is allowed');
 await editor.getByRole('button',{name:'Закрити',exact:true}).click();
 await page.getByRole('button',{name:'Тест: без гравців',exact:true}).click();await page.getByRole('tab',{name:'Для воротарів',exact:true}).click();await page.locator('.uniform-glove-art').first().waitFor();
 check(await page.locator('.uniform-glove-art').count(),4,'coach with no players can still browse glove photos');
 check(await page.getByRole('button',{name:'Надіслати заявку',exact:true}).count(),0,'no order can be submitted without a player');
 check(errors,[],'no uncaught browser errors');
 console.log(`PASS: ${checks} trainer/admin persistence, validation, procurement, pricing, retry and responsive browser checks.`);
}finally{if(browser)await browser.close();await fs.rm(temp,{recursive:true,force:true});}
