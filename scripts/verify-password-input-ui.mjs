// Usage: node scripts/verify-password-input-ui.mjs ESBUILD_MODULE PLAYWRIGHT_MODULE CHROMIUM_PATH [--reproduce]
// Real first-entry and recovery forms; synthetic Auth only. No accounts or emails.
import assert from "node:assert/strict";
import { readFile, mkdtemp, rm } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath, pathToFileURL } from "node:url";

if (process.argv.length < 5) throw Error("Pass esbuild, Playwright and Chromium paths.");
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const { build } = await import(pathToFileURL(resolve(process.argv[2])).href);
const { chromium } = await import(pathToFileURL(resolve(process.argv[3])).href);
const directory = await mkdtemp(join(tmpdir(), "champion-password-input-"));
const password = " Test-Only!pAss 7 ";
let browser, checks = 0;
const check = (ok, message) => { assert.ok(ok, message); checks++; };
try {
  const bundle = join(directory, "fixture.js"), stub = join(root, "tests/ui/password-input-stubs.jsx");
  await build({
    entryPoints: [join(root, "tests/ui/password-input-fixture.jsx")], outfile: bundle,
    bundle: true, platform: "browser", format: "iife", jsx: "automatic", tsconfig: join(root, "tsconfig.json"),
    define: { "process.env.NODE_ENV": '"test"' },
    alias: { "next/image": join(root, "tests/ui/image-stub.jsx"), "next/link": stub,
      "@/lib/supabase/client": stub, "@/components/auth/mfa-gate": stub },
  });
  const js = await readFile(bundle), css = await readFile(join(root, "app/globals.css"));
  browser = await chromium.launch({ executablePath: resolve(process.argv[4]), headless: true, args: ["--no-sandbox", "--disable-dev-shm-usage"] });
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const errors = [], external = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.route("**/*", route => {
    const url = new URL(route.request().url());
    if (url.origin !== "https://password-input.test") { external.push(url.origin); return route.abort(); }
    if (url.pathname === "/fixture.js") return route.fulfill({ body: js, contentType: "application/javascript" });
    if (url.pathname === "/style.css") return route.fulfill({ body: css, contentType: "text/css" });
    if (url.pathname.endsWith(".jpg")) return route.fulfill({ body: '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>', contentType: "image/svg+xml" });
    return route.fulfill({ body: '<!doctype html><html lang="uk"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"><div id="root"></div><script src="/fixture.js"></script></html>', contentType: "text/html" });
  });
  const fields = page.locator('input[type="password"]'), submitButton = page.locator('button[type="submit"]');
  async function fresh(flow, mode = "success") {
    await page.goto(`https://password-input.test/?flow=${flow}`);
    await fields.first().waitFor();
    await page.evaluate(mode => { passwordInputQa.mode = mode; }, mode);
  }
  async function silentFill(first = password, second = first) {
    await page.evaluate(({ first, second }) => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
      const inputs = document.querySelectorAll('input[type="password"]');
      setter.call(inputs[0], first); setter.call(inputs[1], second);
    }, { first, second });
  }
  const submit = () => page.locator("form").evaluate(form => form.requestSubmit());
  async function waitFinished(flow) {
    if (flow === "reset") await page.getByRole("heading", { name: "Пароль оновлено" }).waitFor();
    else {
      await page.getByRole("heading", { name: "Власний пароль збережено", exact: true }).waitFor();
      await page.getByRole("button", { name: "Перейти до застосунку", exact: true }).click();
      await page.waitForFunction(() => passwordInputQa.finished);
    }
  }
  for (const flow of ["first", "reset"]) {
    await fresh(flow); await silentFill(); await submit();
    if (process.argv.includes("--reproduce")) {
      console.log(JSON.stringify({ flow, updateCalls: await page.evaluate(() => passwordInputQa.updates.length), error: await page.locator('[role="alert"]').textContent() }));
      continue;
    }
    await waitFinished(flow);
    check(await page.evaluate(password => passwordInputQa.updates[0].password === password, password), `${flow}: silent autofill uses the exact password, including spaces`);
    check(await page.evaluate(() => passwordInputQa.completions === 1), `${flow}: finishes the profile after the password update`);
    check(await page.evaluate(password => ![localStorage, sessionStorage].flatMap(store => Object.values(store)).some(value => String(value).includes(password)), password), `${flow}: never writes passwords to browser storage`);
    await fresh(flow); await fields.first().fill(password); await fields.nth(1).fill(password); await submit();
    await waitFinished(flow);
    check(await page.evaluate(password => passwordInputQa.updates.length === 1 && passwordInputQa.updates[0].password === password, password), `${flow}: manual entry also saves the exact password`);
    await fresh(flow); await silentFill("longlonglongpassword"); await submit();
    await page.locator('[role="alert"]').filter({ hasText: "Пароль має містити" }).waitFor();
    check(await page.evaluate(() => passwordInputQa.updates.length === 0), `${flow}: rejects passwords that do not meet the configured policy`);
    for (const [mode, expected] of [["network", "Не вдалося з’єднатися"], ["rejected", "Пароль має містити"]]) {
      await fresh(flow, mode); await silentFill(); await submit();
      await page.locator('[role="alert"]').filter({ hasText: expected }).waitFor();
      check(await fields.first().inputValue() === password && await fields.nth(1).inputValue() === password, `${flow}/${mode}: failed save retains both values`);
      check(await submitButton.isEnabled(), `${flow}/${mode}: failed save releases the button`);
      check(await page.evaluate(() => passwordInputQa.completions === 0), `${flow}/${mode}: profile is not completed after a failed password update`);
    }
    await fresh(flow); await silentFill(password, `${password}different`); await submit();
    await page.getByText("Паролі не збігаються.", { exact: true }).waitFor();
    check(await page.evaluate(() => passwordInputQa.updates.length === 0), `${flow}: rejects mismatched native values before Auth`);
    await fresh(flow, "pending"); await silentFill();
    await page.locator("form").evaluate(form => { form.requestSubmit(); form.requestSubmit(); });
    check(await page.evaluate(() => passwordInputQa.updates.length === 1), `${flow}: repeated submit sends one request`);
    check(await submitButton.isDisabled(), `${flow}: busy request disables the button`);
    await page.evaluate(() => { passwordInputQa.mode = "success"; passwordInputQa.release(); });
    await waitFinished(flow);
    for (const mode of ["profile", "profile-network"]) {
      await fresh(flow, mode); await silentFill(); await submit();
      await page.locator('[role="alert"]').filter({ hasText: "Пароль уже змінено" }).waitFor();
      check(await submitButton.isEnabled(), `${flow}/${mode}: failed profile completion can be retried`);
      await page.evaluate(() => { passwordInputQa.mode = "success"; }); await submit();
      await waitFinished(flow);
      check(await page.evaluate(() => passwordInputQa.updates.length === 1 && passwordInputQa.completions === 2), `${flow}/${mode}: retry only completes the profile, without setting the same password twice`);
    }
    await fresh(flow);
    for (const width of [320, 390, 1280]) {
      await page.setViewportSize({ width, height: 850 });
      check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `${flow}: fits ${width}px`);
    }
  }
  if (!process.argv.includes("--reproduce")) {
    for (const [guard, text] of [["invalid", "Посилання недійсне"], ["network", "Посилання недійсне"], ["mfa", "Потрібне підтвердження MFA"]]) {
      await page.goto(`https://password-input.test/?flow=reset&guard=${guard}`);
      await page.getByText(text, { exact: true }).waitFor();
      check(await fields.count() === 0, `${guard}: recovery never exposes a password form before authorization`);
      check(await page.evaluate(() => passwordInputQa.updates.length === 0), `${guard}: recovery does not update a password before authorization`);
    }
    check(external.length === 0, "no external requests or real Auth calls");
    check(errors.length === 0, `no runtime errors: ${errors.join("; ")}`);
    console.log(`PASS: ${checks} isolated password-input checks; no real accounts or emails.`);
  }
} finally { await browser?.close(); await rm(directory, { recursive: true, force: true }); }
