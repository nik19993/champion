// Usage: node scripts/verify-location-curriculum-ui.mjs ESBUILD_MODULE PLAYWRIGHT_MODULE CHROMIUM_PATH
// Real components with isolated synthetic persistence; every network request is intercepted.
import assert from "node:assert/strict";
import { readFile, mkdtemp, rm } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { pathToFileURL, fileURLToPath } from "node:url";

if (process.argv.length < 5) throw Error("Pass esbuild, playwright and Chromium paths.");
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const { build } = await import(pathToFileURL(resolve(process.argv[2])).href);
const { chromium } = await import(pathToFileURL(resolve(process.argv[3])).href);
const directory = await mkdtemp(join(tmpdir(), "champion-curriculum-"));
let browser;
let checks = 0;
const check = (actual, expected, message) => { assert.deepEqual(actual, expected, message); checks++; };
const ranges = { Junior: [7, 7], A: [6, 8], B: [9, 10], C: [11, 13], U16: [16, 16], U17: [17, 17] };
try {
  const bundle = join(directory, "fixture.js");
  await build({ entryPoints: [join(root, "tests/ui/location-curriculum-fixture.jsx")], outfile: bundle, bundle: true, platform: "browser", format: "esm", jsx: "automatic", tsconfig: join(root, "tsconfig.json"), define: { "process.env.NODE_ENV": '"test"' }, alias: { "next/image": join(root, "tests/ui/image-stub.jsx") } });
  const source = await readFile(bundle);
  const css = await readFile(join(root, "app/globals.css"));
  browser = await chromium.launch({ executablePath: resolve(process.argv[4]), headless: true, args: ["--no-sandbox", "--disable-dev-shm-usage"] });
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.context().route("**/*", async route => {
    const url = new URL(route.request().url());
    if (url.origin !== "https://curriculum-check.test") throw Error(`Unexpected external request: ${url.origin}`);
    if (url.pathname === "/fixture.js") return route.fulfill({ body: source, contentType: "application/javascript" });
    if (url.pathname === "/style.css") return route.fulfill({ body: css, contentType: "text/css" });
    return route.fulfill({ body: '<!doctype html><html lang="uk"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"><div id="root"></div><script type="module" src="/fixture.js"></script></html>', contentType: "text/html" });
  });
  await page.goto("https://curriculum-check.test");
  const expectedTasks = async (scope, phase) => page.evaluate(({ scope, min, max, phase }) => curriculumQa.tasks.filter(task => (scope === "Junior" ? task.audience === "kids" : task.audience === "field" && task.age_from >= min && task.age_to <= max) && (!phase || task.phase === phase)), { scope, min: ranges[scope][0], max: ranges[scope][1], phase });
  const cases = [["Junior", 7], ["A", 6], ["A", 7], ["A", 8], ...[9, 10].map(age => ["B", age]), ...[11, 12, 13].map(age => ["C", age])];
  let saved = 0;
  for (const [scope, age] of cases) {
    console.log(`Checking ${scope} U${age}`);
    await page.locator(".calendar-day.today .calendar-plus").click();
    await page.getByLabel("Група події").selectOption(`group-${scope}`);
    const select = page.getByLabel("Навчальне завдання", { exact: true });
    const expected = await expectedTasks(scope);
    await select.locator("option").nth(expected.length).waitFor({ state: "attached" });
    check(await select.locator("option").evaluateAll(options => options.map(option => option.value).filter(Boolean).sort()), expected.map(task => task.id).sort(), `${scope}: all phases, levels and contexts in the picker`);
    const taskId = scope === "Junior" ? "kids-1" : `task-${age}-${saved % 2 ? "defence" : "attack"}-${saved % 3 ? "group" : "individual"}-${saved % 2 ? "play" : "standard"}`;
    await select.selectOption(taskId);
    check(await page.locator('input[type="file"]').isEnabled(), true, `${scope}: selected task also enables its document field`);
    await page.getByRole("button", { name: "Створити подію", exact: true }).click();
    await page.locator(".modal-body").waitFor({ state: "hidden" });
    saved++;
    check(await page.evaluate(() => curriculumQa.db.events.length), saved, `${scope}: exactly one event is persisted`);
    check(await page.evaluate(() => { const row = curriculumQa.db.events.at(-1); return { groupId: row.group_id, taskId: row.task_id }; }), { groupId: `group-${scope}`, taskId }, `${scope}: save carries the task ID and correct group`);
    await page.reload();
    await page.getByLabel("Команда").selectOption("__all_coach_groups__");
    await page.locator(".calendar-event").filter({ hasText: `Лок. №16 ${scope === "Junior" ? "Kids" : scope}` }).last().click();
    check(await page.getByRole("dialog").innerText().then(text=>text.includes(scope.startsWith("U")?`${scope}A`:`Лок. №16 ${scope === "Junior" ? "Kids" : scope}`)), true, `${scope}: correct group after reload`);
    check(await page.getByLabel("Навчальне завдання", { exact: true }).inputValue(), taskId, `${scope}: correct task after reload`);
    await page.getByRole("button", { name: "Закрити", exact: true }).click();
  }
  // Changing category must clear a previously chosen task before the next save.
  await page.locator(".calendar-day.today .calendar-plus").click();
  await page.getByLabel("Група події").selectOption("group-A");
  await page.getByLabel("Навчальне завдання", { exact: true }).selectOption("task-8-attack-individual-play");
  await page.getByLabel("Група події").selectOption("group-Junior");
  check(await page.getByLabel("Навчальне завдання", { exact: true }).inputValue(), "", "changing A to Junior clears the incompatible U8 selection");
  check(await page.getByLabel("Навчальне завдання", { exact: true }).locator('option[value^="task-8-"]').count(), 0, "Junior offers no U8 tasks after a category change");
  await page.getByRole("button", { name: "Закрити", exact: true }).click();

  for (const scope of ["U16", "U17"]) {
    await page.locator(".calendar-day.today .calendar-plus").click();
    await page.getByLabel("Група події").selectOption(`group-${scope}`);
    const expected = await expectedTasks(scope);
    check(await page.getByLabel("Навчальне завдання", { exact: true }).locator("option").evaluateAll(options => options.map(option => option.value).filter(Boolean).sort()), expected.map(task => task.id).sort(), `${scope}: primary catalog remains separate and unchanged`);
    await page.getByRole("button", { name: "Закрити", exact: true }).click();
  }

  await page.getByRole("button", { name: "Тест: методика", exact: true }).click();
  await page.getByRole("tab", { name: "Програма занять", exact: true }).click();
  for (const scope of Object.keys(ranges)) {
    await page.getByLabel("Команда").selectOption(`group-${scope}`);
    check(await page.getByRole("heading", { name: "Вікову програму цієї групи ще не визначено", exact: true }).count(), 0, `${scope}: program is available`);
    if (scope === "Junior") {
      check(await page.locator(".text-block").count(),25,"Kids: own handbook programme only");
      check(await page.locator(".task-trigger").count(),0,"Kids: U7 tasks are excluded from the programme");
      continue;
    }
    for (const phase of ["attack", "defence"]) {
      await page.getByRole("button", { name: phase === "attack" ? "Тактика нападу" : "Тактика захисту", exact: true }).click();
      const expected = await expectedTasks(scope, phase);
      check((await page.locator(".task-trigger b").allTextContents()).sort(), expected.map(task => task.title).sort(), `${scope}: complete ${phase} program matches the planning picker`);
    }
  }
  check(await page.evaluate(() => curriculumQa.db.events.length), saved, "read-only methodology checks never change saved events");
  check(errors, [], "no uncaught browser errors");
  console.log(`PASS: ${checks} isolated location curriculum browser assertions; ${saved} trainings saved and reopened after reload.`);
} finally { await browser?.close(); await rm(directory, { recursive: true, force: true }); }
