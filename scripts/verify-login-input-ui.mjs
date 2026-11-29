// Usage: node scripts/verify-login-input-ui.mjs ESBUILD_MODULE PLAYWRIGHT_MODULE CHROMIUM_PATH [--reproduce]
// Real login components, synthetic Auth responses, and no external requests.
import assert from "node:assert/strict";
import { readFile, mkdtemp, rm } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath, pathToFileURL } from "node:url";

if (process.argv.length < 5) throw Error("Pass esbuild, Playwright and Chromium paths.");
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const { build } = await import(pathToFileURL(resolve(process.argv[2])).href);
const { chromium } = await import(pathToFileURL(resolve(process.argv[3])).href);
const directory = await mkdtemp(join(tmpdir(), "champion-login-input-"));
const address = "QA.User@example.test", normalizedAddress = address.toLowerCase();
const password = " Test-Only!pAss  ";
let browser, checks = 0;
const check = (ok, message) => { assert.ok(ok, message); checks++; };
try {
  const bundle = join(directory, "fixture.js");
  await build({
    entryPoints: [join(root, "tests/ui/login-input-fixture.jsx")], outfile: bundle,
    bundle: true, platform: "browser", format: "iife", jsx: "automatic", tsconfig: join(root, "tsconfig.json"),
    define: { "process.env.NODE_ENV": '"test"' },
    alias: {
      "next/image": join(root, "tests/ui/image-stub.jsx"),
      "@/lib/supabase/client": join(root, "tests/ui/login-input-auth-client.js"),
      "@/components/layout/app-shell": join(root, "tests/ui/login-input-stubs.jsx"),
      "@/components/auth/mfa-gate": join(root, "tests/ui/login-input-stubs.jsx"),
      "@/components/auth/password-change": join(root, "tests/ui/login-input-stubs.jsx"),
    },
  });
  const js = await readFile(bundle), css = await readFile(join(root, "app/globals.css"));
  browser = await chromium.launch({ executablePath: resolve(process.argv[4]), headless: true, args: ["--no-sandbox", "--disable-dev-shm-usage"] });
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const errors = [], external = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.route("**/*", route => {
    const url = new URL(route.request().url());
    if (url.origin !== "https://login-input.test") { external.push(url.origin); return route.abort(); }
    if (url.pathname === "/fixture.js") return route.fulfill({ body: js, contentType: "application/javascript" });
    if (url.pathname === "/style.css") return route.fulfill({ body: css, contentType: "text/css" });
    if (url.pathname.endsWith(".jpg")) return route.fulfill({ body: '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>', contentType: "image/svg+xml" });
    return route.fulfill({ body: '<!doctype html><html lang="uk"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"><div id="root"></div><script src="/fixture.js"></script></html>', contentType: "text/html" });
  });
  const email = page.locator('input[type="email"]'), secret = page.locator('input[type="password"]');
  const signin = page.locator('button[type="submit"]');
  async function fresh(mode = "invalid") {
    await page.goto("https://login-input.test");
    await email.waitFor();
    await page.evaluate(mode => { loginInputQa.mode = mode; }, mode);
  }
  async function silentFill() {
    // Browser/password-manager autofill may update the DOM without React onChange.
    await page.evaluate(({ address, password }) => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
      setter.call(document.querySelector('input[type="email"]'), address);
      setter.call(document.querySelector('input[type="password"]'), password);
    }, { address, password });
  }
  const submit = () => page.locator("form").evaluate(form => form.requestSubmit());
  const retained = async () => (await email.inputValue()) === normalizedAddress && (await secret.inputValue()) === password;
  await fresh(); await silentFill(); await submit();
  await page.getByText("Неправильна електронна адреса або пароль.", { exact: true }).waitFor();
  const sent = await page.evaluate(() => loginInputQa.calls[0]);
  if (process.argv.includes("--reproduce")) {
    console.log(JSON.stringify({ silentAutofillSentCorrectly: sent.email === normalizedAddress && sent.password === password, enteredValuesRetained: await retained() }));
  } else {
    check(sent.email === normalizedAddress, "autofilled address is read from the form and normalized");
    check(sent.password === password, "autofilled password and intentional spaces are preserved exactly");
    check(await retained(), "invalid credentials do not clear the autofilled fields");
    check(await signin.isEnabled(), "the form unlocks after a rejected sign-in");
    const sameForm = await page.evaluate(() => { window.originalLoginForm = document.querySelector("form"); loginInputQa.emit("SIGNED_OUT", null); loginInputQa.emit("INITIAL_SESSION", null); loginInputQa.emit("TOKEN_REFRESHED", null); return true; });
    check(sameForm && await retained(), "repeated signed-out notifications retain the draft");
    check(await page.evaluate(() => window.originalLoginForm === document.querySelector("form")), "signed-out notifications keep the same login form mounted");
    await page.evaluate(() => { window.dispatchEvent(new Event("focus")); document.dispatchEvent(new Event("visibilitychange")); });
    check(await retained(), "focus and visibility changes preserve the entered fields");
    await fresh(); await email.fill(address); await secret.fill(password); await submit();
    await page.getByText("Неправильна електронна адреса або пароль.", { exact: true }).waitFor();
    check(await retained(), "manual entry also survives an invalid-credentials response");
    for (const [mode, message] of [
      ["network", "Не вдалося з’єднатися із сервісом входу. Перевірте інтернет і повторіть спробу."],
      ["rate", "Забагато спроб входу. Зачекайте трохи й повторіть спробу."],
      ["unconfirmed", "Електронну адресу ще не підтверджено. Зверніться до адміністратора."],
      ["server", "Сервіс входу тимчасово недоступний. Повторіть спробу трохи пізніше."],
      ["no-session", "Не вдалося підтвердити вхід. Повторіть спробу."],
    ]) {
      await fresh(mode); await silentFill(); await submit();
      await page.getByText(message, { exact: true }).waitFor();
      check(await retained(), `${mode} failure retains the draft`);
      check(await signin.isEnabled(), `${mode} failure releases the busy state`);
      check(await page.getByText("Неправильна електронна адреса або пароль.", { exact: true }).count() === 0, `${mode} failure is not mislabeled as a bad password`);
    }
    await fresh("pending"); await silentFill();
    await page.locator("form").evaluate(form => { form.requestSubmit(); form.requestSubmit(); });
    check(await page.evaluate(() => loginInputQa.calls.length) === 1, "duplicate submissions create only one Auth request");
    check(await signin.isDisabled(), "the pending request disables the submit button");
    await page.evaluate(() => { loginInputQa.mode = "invalid"; loginInputQa.release(); });
    await page.getByText("Неправильна електронна адреса або пароль.", { exact: true }).waitFor();
    check(await retained(), "a pending request cannot wipe autofilled values");
    await fresh(); await silentFill();
    await page.getByRole("button", { name: "Забули пароль?", exact: true }).click();
    await page.getByText("Якщо користувач існує, посилання для відновлення надіслано на вказану адресу.", { exact: true }).waitFor();
    check(await page.evaluate(() => loginInputQa.resetCalls.length) === 1, "recovery uses one synthetic request");
    check(await page.evaluate(() => loginInputQa.resetCalls[0].email) === normalizedAddress, "recovery reads the actual autofilled email");
    check(await retained(), "recovery preserves the draft while reporting its result");
    for (const width of [320, 390, 1280]) {
      await page.setViewportSize({ width, height: 850 });
      check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `login fits at ${width}px`);
    }
    await fresh("success"); await silentFill(); await submit();
    await page.getByText("Вхід підтверджено", { exact: true }).waitFor();
    check(await page.evaluate(() => loginInputQa.calls.length) === 1, "valid input reaches the existing Auth gate once");
    check(await page.locator('input[type="password"]').count() === 0, "the successful sign-in removes the credential form");
    check(await page.evaluate(password => ![localStorage, sessionStorage].flatMap(store => Object.values(store)).some(value => String(value).includes(password)), password), "passwords are not written to browser storage");
    check(external.length === 0, "the fixture made no requests to real services");
    check(errors.length === 0, `no runtime errors: ${errors.join("; ")}`);
    console.log(`PASS: ${checks} isolated login-input checks; no real accounts or external requests.`);
  }
} finally { await browser?.close(); await rm(directory, { recursive: true, force: true }); }
