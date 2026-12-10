// Actual components with a synthetic backend. No production reads or writes.
// node scripts/verify-workspace-refresh.mjs ESBUILD PLAYWRIGHT CHROMIUM
import assert from 'node:assert/strict';
import { readFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
const root = fileURLToPath(new URL('../', import.meta.url));
const { build } = await import(pathToFileURL(resolve(process.argv[2])).href);
const { chromium } = await import(pathToFileURL(resolve(process.argv[3])).href);
const dir = await mkdtemp(join(tmpdir(), 'champion-refresh-'));
let browser, checks = 0;
const check = (actual, expected, label) => { assert.deepEqual(actual, expected, label); checks++; };
try {
  const bundle = join(dir, 'fixture.js');
  await build({ entryPoints: [join(root, 'tests/ui/workspace-refresh-fixture.jsx')], outfile: bundle, bundle: true, platform: 'browser', format: 'esm', jsx: 'automatic', tsconfig: join(root, 'tsconfig.json'), alias: { '@/lib/supabase/client': join(root, 'tests/ui/workspace-refresh-client.js'), 'next/image': join(root, 'tests/ui/image-stub.jsx') }, define: { 'process.env.NODE_ENV': '"test"' } });
  const [js, css, extraCss] = await Promise.all([readFile(bundle), readFile(join(root, 'app/globals.css')), readFile(join(dir, 'fixture.css'))]);
  browser = await chromium.launch({ executablePath: resolve(process.argv[4]), headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  for (const role of ['admin', 'coach']) {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    page.setDefaultTimeout(10000);
    await page.clock.install();
    const errors = [];
    page.on('pageerror', e => { errors.push(e.message); console.error(`${role}: ${e.message}`); });
    await page.route('**/*', route => {
      const url = new URL(route.request().url());
      assert.equal(url.origin, 'https://workspace-refresh.test');
      if (url.pathname === '/fixture.js') return route.fulfill({ body: js, contentType: 'application/javascript' });
      if (url.pathname === '/style.css') return route.fulfill({ body: Buffer.concat([css, extraCss]), contentType: 'text/css' });
      if (/\.(jpg|png|webp)$/.test(url.pathname)) return route.fulfill({ status: 204 });
      return route.fulfill({ contentType: 'text/html', body: '<!doctype html><html lang="uk"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"><div id="root"></div><script type="module" src="/fixture.js"></script></html>' });
    });
    await page.goto(`https://workspace-refresh.test/?role=${role}`);
    try { await page.locator(role === 'admin' ? '.group-admin-card' : '.player-card').first().waitFor(); }
    catch (error) { console.error(await page.locator('body').innerText(), await page.evaluate(() => workspaceRefreshQa.calls)); throw error; }
    check(await page.locator('.account-area b').innerText(), 'Тренер Тест', `${role}: initial profile`);
    const initialRefreshes = await page.evaluate(() => workspaceRefreshQa.refreshSessions);
    const resume = async (event = 'focus') => { await page.evaluate(event => window.dispatchEvent(new Event(event)), event); };
    const add = async (id, name) => page.evaluate(({ id, name }) => { const q = workspaceRefreshQa; q.db.players.push(q.player(id, name)); }, { id, name });
    const openGroup = async () => { if (role === 'admin') await page.getByRole('button', { name: 'Відкрити групу U8A', exact: true }).click(); };
    await openGroup();
    await page.getByRole('heading', { name: 'Зразок Марко', exact: true }).waitFor();
    for (const [event, id, name] of [['focus', 'player-2', 'Новий Андрій'], ['pageshow', 'player-3', 'Новий Богдан'], ['online', 'player-4', 'Новий Віктор']]) {
      await add(id, name); await resume(event);
      await page.getByRole('heading', { name, exact: true }).waitFor();
      checks++;
    }
    const search = page.getByPlaceholder('Пошук за прізвищем або амплуа');
    await search.fill('Зразок');
    await page.evaluate(() => { workspaceRefreshQa.db.profiles[0].middle_name = 'Васильович'; workspaceRefreshQa.db.profiles[0].full_name = 'Тренер Тест Васильович'; });
    await resume();
    await page.locator('.account-area b').filter({ hasText: 'Тренер Тест Васильович' }).waitFor({ state: 'attached' }); checks++;
    check(await search.inputValue(), 'Зразок', `${role}: profile refresh retains filter`);
    check(await page.getByRole('heading', { name: 'Зразок Марко', exact: true }).count(), 1, `${role}: roster remains visible`);
    await search.fill('');
    await page.getByRole('button', { name: 'Додати гравця', exact: true }).click();
    const draft = page.getByRole('dialog').getByLabel('ПІБ', { exact: true });
    await draft.fill('Незбережений гравець');
    const calls = await page.evaluate(() => workspaceRefreshQa.calls.filter(v => v === 'players').length);
    await add('player-5', 'Новий Денис'); await resume('pageshow');
    await page.evaluate(() => new Promise(done => setTimeout(done, 50)));
    check(await draft.inputValue(), 'Незбережений гравець', `${role}: return keeps entered text`);
    check(await page.evaluate(() => workspaceRefreshQa.calls.filter(v => v === 'players').length), calls, `${role}: roster refresh pauses during editing`);
    await page.getByRole('dialog').getByRole('button', { name: 'Скасувати', exact: true }).click();
    await resume(); await page.getByRole('heading', { name: 'Новий Денис', exact: true }).waitFor(); checks++;
    await page.evaluate(() => { workspaceRefreshQa.failTables = ['profiles', 'groups', 'players']; });
    await resume(); await page.evaluate(() => new Promise(done => setTimeout(done, 80)));
    check(await page.getByRole('heading', { name: 'Зразок Марко', exact: true }).count(), 1, `${role}: network failure retains previous data`);
    check(await page.locator('.account-area b').innerText(), 'Тренер Тест Васильович', `${role}: network failure does not sign out`);
    await page.evaluate(() => { workspaceRefreshQa.failTables = []; }); await resume('online');
    if (role === 'coach') {
      await page.getByRole('tab', { name: 'Оплати', exact: true }).click();
      const row = page.locator('.payment-row').filter({ hasText: 'Зразок Марко' });
      await row.waitFor();
      const month = await page.getByLabel('Місяць', { exact: true }).inputValue();
      await page.evaluate(month => { workspaceRefreshQa.db.monthly_payments.push({ id: 'payment-1', player_id: 'player-1', month: `${month}-01`, status: 'paid', changed_at: '2026-12-10T12:00:00Z', profiles: { full_name: 'Інший тренер' } }); }, month);
      await resume('pageshow'); await row.getByRole('button', { name: 'Оплачено', exact: true }).and(page.locator('.selected')).waitFor(); checks++;
      await page.getByRole('tab', { name: /Список гравців/ }).click(); await page.locator('.player-card').first().waitFor();
    }
    // The actual 15-second timer must fetch changes even with no focus event.
    await add('player-6', 'Новий Євген');
    await page.clock.runFor(15100);
    await page.getByRole('heading', { name: 'Новий Євген', exact: true }).waitFor(); checks++;
    for (const width of [320, 390, 768, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true, `${role}: ${width}px fits`);
    }
    check(await page.evaluate(() => workspaceRefreshQa.refreshSessions), initialRefreshes, `${role}: background reads do not force token refresh`);
    if (role === 'admin') {
      await page.evaluate(() => { workspaceRefreshQa.aal = 'aal1'; }); await resume();
      await page.getByRole('heading', { name: 'Двоетапна перевірка', exact: true }).waitFor();
      check(await page.locator('.group-admin-card').count(), 0, 'lost MFA cannot reveal administrator data');
    }
    check(errors, [], `${role}: no browser errors`);
    await page.close();
  }
  console.log(`PASS: ${checks} actual workspace refresh, profile, roster, payment, draft, network, MFA and responsive checks.`);
} finally { await browser?.close(); await rm(dir, { recursive: true, force: true }); }
