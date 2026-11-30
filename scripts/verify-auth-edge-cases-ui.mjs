// Real AuthGate/LoginForm with synthetic responses. No account or external API is used.
// Usage: node scripts/verify-auth-edge-cases-ui.mjs ESBUILD PLAYWRIGHT CHROMIUM [--reproduce]
import {readFile,mkdtemp,rm} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath,pathToFileURL} from 'node:url';
import assert from 'node:assert/strict';
const root=fileURLToPath(new URL('../',import.meta.url));
const {build}=await import(pathToFileURL(resolve(process.argv[2])).href);
const {chromium}=await import(pathToFileURL(resolve(process.argv[3])).href);
const directory=await mkdtemp(join(tmpdir(),'champion-auth-edge-'));
const reproduce=process.argv.includes('--reproduce');
let browser,checks=0;
const check=(actual,expected,label)=>{assert.deepEqual(actual,expected,label);checks++;};
try{
 const out=join(directory,'fixture.js');
 await build({entryPoints:[join(root,'tests/ui/login-input-fixture.jsx')],outfile:out,bundle:true,platform:'browser',format:'iife',jsx:'automatic',tsconfig:join(root,'tsconfig.json'),define:{'process.env.NODE_ENV':'"test"'},alias:{'next/image':join(root,'tests/ui/image-stub.jsx'),'@/lib/supabase/client':join(root,'tests/ui/login-input-auth-client.js'),'@/components/layout/app-shell':join(root,'tests/ui/login-input-stubs.jsx'),'@/components/auth/mfa-gate':join(root,'tests/ui/login-input-stubs.jsx'),'@/components/auth/password-change':join(root,'tests/ui/login-input-stubs.jsx')}});
 const js=await readFile(out),css=await readFile(join(root,'app/globals.css'));
 browser=await chromium.launch({executablePath:resolve(process.argv[4]),headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
 const make=async(mode='invalid',storage='normal')=>{
  const context=await browser.newContext({viewport:{width:390,height:844}});
  if(storage!=='normal')await context.addInitScript(({storage})=>{
   const method=storage==='read-denied'?'getItem':'setItem',original=Storage.prototype[method];
   Storage.prototype[method]=function(key,...args){if(key==='champion:shared-device')throw new DOMException('Synthetic storage restriction','SecurityError');return original.call(this,key,...args);};
  },{storage});
  const page=await context.newPage(),errors=[];page.setDefaultTimeout(5000);page.on('pageerror',e=>errors.push(e.message));
  await page.clock.install();
  await page.route('**/*',route=>{
   const url=new URL(route.request().url());if(url.origin!=='https://auth-edge.test')throw Error('Unexpected request '+url.origin);
   if(url.pathname==='/fixture.js')return route.fulfill({body:js,contentType:'application/javascript'});
   if(url.pathname==='/style.css')return route.fulfill({body:css,contentType:'text/css'});
   return route.fulfill({body:'<!doctype html><html lang="uk"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"><div id="root"></div><script src="/fixture.js"></script></html>',contentType:'text/html'});
  });
  await page.goto('https://auth-edge.test/?mode='+mode);return{page,context,errors};
 };
 const results=[];
 for(const storage of ['read-denied','write-denied']){
  const{page,context,errors}=await make('invalid',storage);
  if(storage==='write-denied'){
   await page.locator('input[name=email]').fill('qa@example.test');await page.locator('input[name=password]').fill('Synthetic!Only2026');
   await page.evaluate(()=>{loginInputQa.mode='success';});await page.getByRole('button',{name:'Увійти',exact:true}).click();
   await page.getByText('Вхід підтверджено',{exact:true}).waitFor();
  }
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  results.push({case:storage,runtimeErrors:errors,loginVisible:await page.locator('input[name=email]').count()});
  if(!reproduce){check(errors,[],storage+' is handled without crashing');if(storage==='read-denied')check(await page.locator('input[name=email]').count(),1,'login remains usable with restricted storage');}
  await context.close();
 }
 for(const mode of ['session-pending','profile-pending']){
  const{page,context,errors}=await make(mode);await page.getByText('Перевіряємо захищений доступ…',{exact:true}).waitFor();
  await page.clock.fastForward(35000);
  results.push({case:mode,stuckChecking:await page.getByText('Перевіряємо захищений доступ…',{exact:true}).count()===1,runtimeErrors:errors});
  if(!reproduce){
   check(await page.getByText('Перевіряємо захищений доступ…',{exact:true}).count(),0,mode+' has a bounded wait');check(await page.getByRole('button',{name:'Повторити перевірку',exact:true}).count(),1,'retry is available');
   if(mode==='session-pending'){
    await page.evaluate(()=>{loginInputQa.mode='invalid';});await page.getByRole('button',{name:'Повторити перевірку',exact:true}).click();await page.locator('input[name=email]').fill('retained@example.test');
    await page.evaluate(()=>{for(const done of loginInputQa.pendingSessions)done({data:{session:{user:{id:'synthetic-coach'}}},error:null});});
    check(await page.locator('input[name=email]').inputValue(),'retained@example.test','late previous-session result cannot replace the new form');
   }else{
    await page.evaluate(()=>{loginInputQa.mode='suspended';});await page.getByRole('button',{name:'Повторити перевірку',exact:true}).click();await page.getByText('Доступ призупинено. Зверніться до адміністратора.',{exact:true}).waitFor();
    await page.evaluate(()=>{for(const done of loginInputQa.pendingProfiles)done({data:{id:'synthetic-coach',role:'coach',status:'active',must_change_password:false},error:null});});
    check(await page.getByText('Вхід підтверджено',{exact:true}).count(),0,'a late active-profile reply cannot bypass a newer suspended profile');
    check(await page.getByText('Доступ призупинено. Зверніться до адміністратора.',{exact:true}).count(),1,'the latest permission check remains authoritative');
   }
  }
  await context.close();
 }
 if(reproduce){console.log(JSON.stringify({reproduced:results}));}
 else{
  for(const[mode,text]of [['session-error','Не вдалося відновити сесію. Спробуйте увійти ще раз.'],['profile-error','Не вдалося перевірити профіль. Спробуйте увійти ще раз.'],['profile-missing','Профіль ще не створено. Зверніться до адміністратора.'],['suspended','Доступ призупинено. Зверніться до адміністратора.'],['invited','Доступ очікує активації адміністратором.'],['admin','Потрібна перевірка адміністратора'],['first-password','Потрібна зміна пароля']]){
   const{page,context,errors}=await make(mode);await page.getByText(text,{exact:true}).waitFor();check(errors,[],mode+' has no uncaught error');check(await page.getByText('Вхід підтверджено',{exact:true}).count(),0,mode+' cannot bypass its access gate');await context.close();
  }
  const{page,context,errors}=await make('profile-missing');await page.getByText('Профіль ще не створено. Зверніться до адміністратора.',{exact:true}).waitFor();
  await page.evaluate(()=>{loginInputQa.mode='signout-error';});await page.getByRole('button',{name:'Повернутися до входу',exact:true}).click();await page.getByRole('alert').waitFor();
  check(await page.getByRole('button',{name:'Повернутися до входу',exact:true}).isEnabled(),true,'signout failure releases the retry control');check(errors,[],'signout failure is handled');
  await page.evaluate(()=>{loginInputQa.mode='invalid';});await page.getByRole('button',{name:'Повернутися до входу',exact:true}).click();await page.locator('input[name=email]').waitFor();checks++;
  await context.close();
  console.log(`PASS: ${checks} browser storage, bounded session checks and access-gate cases.`);
 }
}finally{await browser?.close();await rm(directory,{recursive:true,force:true});}
