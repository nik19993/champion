// Usage: node scripts/verify-auth-password-cycle-ui.mjs ESBUILD PLAYWRIGHT CHROMIUM [--reproduce] [--webkit]
// Real forms, AuthGate and SDK. Only synthetic identities; all requests intercepted.
import assert from 'node:assert/strict';
import { readFile, mkdtemp, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const { build } = await import(pathToFileURL(resolve(process.argv[2])).href);
const { chromium, webkit } = await import(pathToFileURL(resolve(process.argv[3])).href);
const directory = await mkdtemp(join(tmpdir(), 'champion-password-cycle-'));
const reproduce = process.argv.includes('--reproduce');
const useWebkit = process.argv.includes('--webkit');
const email = 'synthetic@example.test';
const temporaryPassword = 'Synthetic-Temporary!2026';
const ownPassword = 'Synthetic-Own!Password2026';
const user = { id: '00000000-0000-4000-8000-000000000042', aud: 'authenticated', role: 'authenticated', email, app_metadata: { providers: ['email'] }, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' };
const server = { password: temporaryPassword, mustChange: true, logins: [], updates: 0, logouts: 0, completions: 0, snapshots: [] };
let browser, checks = 0;
const check = (actual, expected, label) => { assert.deepEqual(actual, expected, label); checks++; };
function session() {
  const part = value => Buffer.from(JSON.stringify(value)).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  // This deliberately unsigned fixture token never reaches a real API.
  return { access_token: `${part({ alg: 'HS256', typ: 'JWT' })}.${part({ sub: user.id, aud: 'authenticated', role: 'authenticated', exp: now + 3600, iat: now })}.synthetic-only`, refresh_token: 'synthetic-refresh-only', token_type: 'bearer', expires_in: 3600, expires_at: now + 3600, user: { ...user, last_sign_in_at: new Date().toISOString() } };
}
try {
  const out = join(directory, 'fixture.js'), shell = join(root, 'tests/ui/auth-password-cycle-shell.jsx');
  await build({ entryPoints: [join(root, 'tests/ui/auth-password-cycle-fixture.jsx')], outfile: out, bundle: true, platform: 'browser', format: 'iife', jsx: 'automatic', tsconfig: join(root, 'tsconfig.json'), define: { 'process.env.NODE_ENV': '"test"', 'process.env.NEXT_PUBLIC_SUPABASE_URL': '"https://synthetic-cycle-qa.supabase.co"', 'process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY': '"sb_publishable_synthetic_fixture_only"' }, alias: { 'next/image': join(root, 'tests/ui/image-stub.jsx'), '@/components/layout/app-shell': shell, '@/components/auth/mfa-gate': shell } });
  const js = await readFile(out), css = await readFile(join(root, 'app/globals.css'));
  browser = await (useWebkit ? webkit : chromium).launch(useWebkit ? { headless: true } : { executablePath: resolve(process.argv[4]), headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, serviceWorkers: 'block' });
  await context.addInitScript(() => {
    window.credentialRemovals = [];
    new MutationObserver(records => {
      for (const record of records) for (const node of record.removedNodes) {
        if (!(node instanceof Element)) continue;
        const forms = node.matches('form') ? [node] : [...node.querySelectorAll('form')];
        for (const form of forms) {
          const password = form.querySelector('input[name="password"]');
          if (password) window.credentialRemovals.push({ kind: form.querySelector('input[name="email"]') ? 'login' : 'password-change', hasPassword: password.value.length > 0 });
        }
      }
    }).observe(document, { childList: true, subtree: true });
  });
  const errors = [], external = [];
  await context.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin === 'https://password-cycle.test') {
      if (url.pathname === '/fixture.js') return route.fulfill({ body: js, contentType: 'application/javascript' });
      if (url.pathname === '/style.css') return route.fulfill({ body: css, contentType: 'text/css' });
      return route.fulfill({ body: '<!doctype html><html lang="uk"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"><div id="root"></div><script src="/fixture.js"></script></html>', contentType: 'text/html' });
    }
    if (url.origin !== 'https://synthetic-cycle-qa.supabase.co') { external.push(url.origin); return route.abort(); }
    const json = (body, status = 200) => route.fulfill({ status, json: body, headers: { 'x-supabase-api-version': '2024-01-01', 'access-control-expose-headers': 'X-Supabase-Api-Version' } });
    const body = route.request().postDataJSON() ?? {};
    if (url.pathname === '/auth/v1/token') {
      server.logins.push(body.email === email && body.password === server.password);
      return body.email === email && body.password === server.password ? json(session()) : json({ code: 'invalid_credentials', message: 'Invalid login credentials' }, 400);
    }
    if (url.pathname === '/auth/v1/user') {
      if (route.request().method() === 'PUT') { server.password = body.password; server.updates++; }
      return json(user);
    }
    if (url.pathname === '/auth/v1/logout') { server.logouts++; return json({}); }
    if (url.pathname === '/rest/v1/profiles') return json([{ id: user.id, full_name: 'Тестовий тренер', email, role: 'coach', status: 'active', must_change_password: server.mustChange }]);
    if (url.pathname === '/rest/v1/rpc/complete_password_change') {
      server.snapshots.push(await route.request().frame().page().evaluate(({ email, ownPassword }) => {
        const form = document.querySelector('form');
        const username = form?.querySelector('input[autocomplete="username"]');
        return { usernameAvailable: username?.value === email, newPasswordPresent: form?.querySelector('input[name="password"]')?.value === ownPassword };
      }, { email, ownPassword }));
      server.mustChange = false; server.completions++; return json(null);
    }
    throw Error('Unexpected synthetic route ' + url.pathname);
  });
  const page = await context.newPage(); page.setDefaultTimeout(10000); page.on('pageerror', error => errors.push(error.message));
  const fillLogin = async password => {
    await page.locator('input[name="email"]').fill(email);
    await page.locator('input[name="password"]').fill(password);
    await page.locator('button[type="submit"]').click();
  };
  await page.goto('https://password-cycle.test'); await fillLogin(temporaryPassword);
  await page.getByRole('heading', { name: 'Створіть власний пароль', exact: true }).waitFor();
  check(await page.getByText('Тестовий робочий простір', { exact: true }).count(), 0, 'temporary password cannot skip the mandatory password change');
  await page.evaluate(password => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    for (const name of ['password', 'confirmation']) setter.call(document.querySelector(`input[name="${name}"]`), password);
  }, ownPassword);
  if (!reproduce) {
    check(await page.locator('input[autocomplete="username"]').inputValue(), email, 'new password is associated with the authenticated email');
    check(await page.locator('input[autocomplete="username"]').getAttribute('readonly'), '', 'the account cannot be switched in the password-change form');
    await page.getByRole('button', { name: 'Показати паролі', exact: true }).click();
    check(await page.locator('input[name="password"]').inputValue(), ownPassword, 'showing the new password preserves native autofill');
    check(await page.locator('input[name="confirmation"]').getAttribute('type'), 'text', 'both new password fields can be inspected');
    await page.getByRole('button', { name: 'Приховати паролі', exact: true }).click();
    check(await page.locator('input[name="password"]').getAttribute('type'), 'password', 'new password can be hidden again');
  }
  await page.locator('form').evaluate(form => form.requestSubmit());
  await page.waitForFunction(() => !document.querySelector('input[name="confirmation"]') || document.querySelector('input[name="confirmation"]').disabled);
  if (reproduce) {
    await page.getByRole('heading', { name: /^(Тестовий робочий простір|Власний пароль збережено)$/ }).waitFor();
    console.log(JSON.stringify({ observedBeforePasswordFormRemoval: server.snapshots[0] }));
  } else {
    await page.getByRole('heading', { name: 'Власний пароль збережено', exact: true }).waitFor();
    check(server.snapshots[0], { usernameAvailable: true, newPasswordPresent: true }, 'password manager can associate the new password with its username before form removal');
    check(server.updates, 1, 'native autofill sets the own password once');
    check(server.completions, 1, 'profile is completed once after password update');
    check(await page.getByText('Тестовий робочий простір', { exact: true }).count(), 0, 'success notice is shown before proceeding');
    check(await page.getByText('Тимчасовий пароль адміністратора більше не діє.', { exact: true }).count(), 1, 'success notice explicitly explains the temporary password expired');
  }
  const proceed = page.getByRole('button', { name: 'Перейти до застосунку', exact: true });
  if (await proceed.count()) await proceed.click();
  await page.getByRole('heading', { name: 'Тестовий робочий простір', exact: true }).waitFor();
  if (!reproduce) check(await page.evaluate(() => window.credentialRemovals), [{ kind: 'login', hasPassword: true }, { kind: 'password-change', hasPassword: true }], 'both successful forms retain native password values until removal');
  await page.getByRole('button', { name: 'Тестовий вихід', exact: true }).click();
  await fillLogin(temporaryPassword);
  try { await page.getByText('Неправильна електронна адреса або пароль.', { exact: true }).waitFor(); }
  catch (error) { console.log(JSON.stringify({ logins: server.logins, updates: server.updates, logouts: server.logouts, errorText: await page.locator('[role="alert"]').allTextContents(), runtimeErrors: errors })); throw error; }
  check(server.password, ownPassword, 'logout never changes the password');
  check(await page.locator('input[name="password"]').inputValue(), temporaryPassword, 'rejected stale autofill remains available for correction');
  await fillLogin(ownPassword); await page.getByRole('heading', { name: 'Тестовий робочий простір', exact: true }).waitFor();
  check(server.updates, 1, 'returning with the own password does not trigger another password change');
  await page.getByRole('button', { name: 'Тестовий вихід', exact: true }).click();
  await page.reload(); await fillLogin(ownPassword); await page.getByRole('heading', { name: 'Тестовий робочий простір', exact: true }).waitFor();
  check(server.logins, [true, false, true, true], 'temporary login, stale rejection and repeated own-password login follow server state across reloads');
  check(server.logouts, 2, 'both explicit logout requests reached the SDK');
  check(await page.evaluate(secret => ![localStorage, sessionStorage].flatMap(store => Object.values(store)).some(value => value.includes(secret)), ownPassword), true, 'no custom browser storage contains the password');
  check(errors, [], 'no uncaught browser errors'); check(external, [], 'no requests reach real Auth or email services');
  console.log(`PASS: ${checks} ${useWebkit ? 'WebKit' : 'Chromium'} password-change/logout/re-entry assertions.`);
} finally { await browser?.close(); await rm(directory, { recursive: true, force: true }); }
