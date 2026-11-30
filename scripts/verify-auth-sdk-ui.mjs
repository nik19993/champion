// Usage: node scripts/verify-auth-sdk-ui.mjs ESBUILD PLAYWRIGHT CHROMIUM [--reproduce]
// Real SDK + real forms; synthetic identities and HTTP only, no real Auth requests.
import {readFile,mkdtemp,rm} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath,pathToFileURL} from 'node:url';
import assert from 'node:assert/strict';
const root=fileURLToPath(new URL('../',import.meta.url));
const {build}=await import(pathToFileURL(resolve(process.argv[2])).href);
const {chromium}=await import(pathToFileURL(resolve(process.argv[3])).href);
const directory=await mkdtemp(join(tmpdir(),'champion-auth-sdk-'));
let browser,checks=0;
const check=(actual,expected,label)=>{assert.deepEqual(actual,expected,label);checks++;};
try{
 const out=join(directory,'fixture.js');
 await build({entryPoints:[join(root,'tests/ui/auth-sdk-fixture.jsx')],outfile:out,bundle:true,platform:'browser',format:'iife',jsx:'automatic',tsconfig:join(root,'tsconfig.json'),define:{'process.env.NODE_ENV':'"test"','process.env.NEXT_PUBLIC_SUPABASE_URL':'"https://synthetic-auth-qa.supabase.co"','process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY':'"sb_publishable_synthetic_fixture_only"'},alias:{'next/image':join(root,'tests/ui/image-stub.jsx'),'@/components/layout/app-shell':join(root,'tests/ui/login-input-stubs.jsx'),'@/components/auth/mfa-gate':join(root,'tests/ui/login-input-stubs.jsx'),'@/components/auth/password-change':join(root,'tests/ui/login-input-stubs.jsx')}});
 const js=await readFile(out),css=await readFile(join(root,'app/globals.css'));
 browser=await chromium.launch({executablePath:resolve(process.argv[4]),headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
 const errors=[],external=[];
 const context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'});
 const installRouting=context=>context.route('**/*',route=>{
  const url=new URL(route.request().url());if(url.origin!=='https://auth-sdk.test'){external.push(url.origin);return route.abort();}
  if(url.pathname==='/fixture.js')return route.fulfill({body:js,contentType:'application/javascript'});
  if(url.pathname==='/style.css')return route.fulfill({body:css,contentType:'text/css'});
  return route.fulfill({body:'<!doctype html><html lang="uk"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"><div id="root"></div><script src="/fixture.js"></script></html>',contentType:'text/html'});
 });
 await installRouting(context);
 const page=await context.newPage();page.setDefaultTimeout(10000);page.on('pageerror',e=>errors.push(e.message));
 const email=page.locator('input[name=email]'),password=page.locator('input[name=password]'),button=page.locator('button[type=submit]');
 const address='QA.User@example.test',secret=' Synthetic!Only2026  ';
 const fresh=async(mode='invalid')=>{await page.goto('https://auth-sdk.test');await email.waitFor();await page.evaluate(mode=>{authSdkQa.mode=mode;},mode);};
 await fresh();await email.fill(`  ${address}\u00a0`);await password.fill(secret);await button.click();
 if(process.argv.includes('--reproduce')){console.log(JSON.stringify({pastedEmailBlockedBeforeRequest:await page.evaluate(()=>authSdkQa.calls.length===0),nativeEmailInvalid:await email.evaluate(el=>el.validity.typeMismatch)}));}
 else{
  await page.getByText('Неправильна електронна адреса або пароль.',{exact:true}).waitFor();
  check(await page.evaluate(()=>authSdkQa.calls[0].body.email),address.toLowerCase(),'pasted outer whitespace is normalized before validation');
  check(await page.evaluate(()=>authSdkQa.calls[0].body.password),secret,'SDK receives the password without trimming');
  await fresh();await password.fill(secret);await page.getByRole('button',{name:'Показати пароль',exact:true}).click();check(await password.getAttribute('type'),'text','password visibility is opt-in');check(await password.inputValue(),secret,'showing a password keeps its value');
  await page.getByRole('button',{name:'Приховати пароль',exact:true}).click();check(await password.getAttribute('type'),'password','password can be hidden again');check(await page.evaluate(()=>authSdkQa.calls.length),0,'visibility never submits the form');
  for(const[mode,message]of [['invalid','Неправильна електронна адреса або пароль.'],['network','Не вдалося з’єднатися із сервісом входу. Перевірте інтернет і повторіть спробу.'],['rate','Забагато спроб входу. Зачекайте трохи й повторіть спробу.'],['server','Сервіс входу тимчасово недоступний. Повторіть спробу трохи пізніше.'],['unconfirmed','Електронну адресу ще не підтверджено. Зверніться до адміністратора.'],['malformed','Не вдалося з’єднатися із сервісом входу. Перевірте інтернет і повторіть спробу.']]){
   await fresh(mode);await email.fill(address);await password.fill(secret);await button.click();await page.getByText(message,{exact:true}).waitFor();
   check(await email.inputValue(),address.toLowerCase(),mode+' keeps email');check(await password.inputValue(),secret,mode+' keeps password');check(await button.isEnabled(),true,mode+' releases the form');
  }
  await fresh('pending');await email.fill(address);await password.fill(secret);await page.clock.install();await button.click();
  check(await button.isDisabled(),true,'lost request initially disables duplicate submission');await page.clock.fastForward(21000);
  await page.getByText('Не вдалося з’єднатися із сервісом входу. Перевірте інтернет і повторіть спробу.',{exact:true}).waitFor();
  check(await button.isEnabled(),true,'real SDK request timeout releases the login form');check(await password.inputValue(),secret,'timeout preserves the draft');
  await page.evaluate(()=>{authSdkQa.mode='invalid';});await button.click();await page.getByText('Неправильна електронна адреса або пароль.',{exact:true}).waitFor();check(await page.evaluate(()=>authSdkQa.calls.length),2,'retry makes only one new SDK request');
  await fresh();await email.fill('not an email');await password.fill(secret);await button.click();check(await page.evaluate(()=>authSdkQa.calls.length),0,'invalid address never reaches Auth');
  check(await page.getByText('Перевірте правильність електронної адреси.',{exact:true}).count(),1,'invalid address has an actionable inline error');
  await fresh();await email.fill(` ${address}\u00a0`);await page.getByRole('button',{name:'Забули пароль?',exact:true}).click();await page.getByText('Якщо користувач існує, посилання для відновлення надіслано на вказану адресу.',{exact:true}).waitFor();
  check(await page.evaluate(()=>authSdkQa.calls[0].body.email),address.toLowerCase(),'recovery normalizes email without requiring a password');check(await page.evaluate(()=>authSdkQa.calls[0].path),'/auth/v1/recover','recovery is handled only by the synthetic HTTP fixture');
  for(const stale of ['expired','corrupt']){
   await page.goto('https://auth-sdk.test/?stale='+stale);await email.waitFor();
   if(stale==='expired')check(await page.evaluate(()=>localStorage.getItem('sb-synthetic-auth-qa-auth-token')),null,'rejected expired session is removed by the real SDK');
   else check(await page.evaluate(async()=> (await authSdkQa.client.auth.getSession()).data.session),null,'corrupt JSON is treated as an absent session by the real SDK');
   check(await page.getByText('Вхід підтверджено',{exact:true}).count(),0,'stale session cannot grant access');
  }
  const second=await context.newPage();await second.goto('https://auth-sdk.test');await second.locator('input[name=email]').fill('second@example.test');await second.locator('input[name=password]').fill(secret);
  await page.evaluate(()=>authSdkQa.client.auth.signOut());check(await second.locator('input[name=password]').inputValue(),secret,'another tab signing out does not clear a login draft');await second.close();
  await fresh('success');await email.fill(address);await password.fill(secret);await button.click();await page.getByText('Вхід підтверджено',{exact:true}).waitFor();check(await email.count(),0,'synthetic valid credentials complete the real SDK flow');
  check(await page.evaluate(secret=>!Object.values(localStorage).some(value=>value.includes(secret)),secret),true,'no password is saved in browser storage');
  const restricted=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'});await installRouting(restricted);
  await restricted.addInitScript(()=>{for(const method of ['getItem','setItem','removeItem'])Storage.prototype[method]=()=>{throw new DOMException('Synthetic restricted storage','SecurityError');};});
  const privatePage=await restricted.newPage();privatePage.on('pageerror',error=>errors.push(error.message));await privatePage.goto('https://auth-sdk.test');await privatePage.locator('input[name=email]').fill(address);await privatePage.locator('input[name=password]').fill(secret);
  await privatePage.evaluate(()=>{authSdkQa.mode='success';});await privatePage.locator('button[type=submit]').click();await privatePage.getByText('Вхід підтверджено',{exact:true}).waitFor();checks++;
  await privatePage.reload();await privatePage.locator('input[name=email]').waitFor();check(await privatePage.getByText('Вхід підтверджено',{exact:true}).count(),0,'restricted storage uses an ephemeral SDK session');await restricted.close();
  check(errors,[],'no uncaught browser errors');check(external,[],'no real Auth, database or email request');
  console.log(`PASS: ${checks} real-SDK login, autofill, timeout, retry, cross-tab and error cases.`);
 }
}finally{await browser?.close();await rm(directory,{recursive:true,force:true});}
