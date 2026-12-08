// Isolated PostgreSQL/RLS and real-component layout checks; no production calls.
// node scripts/verify-location-schedule.mjs ESBUILD PLAYWRIGHT CHROMIUM PGLITE [BEFORE_JSON]
import assert from "node:assert/strict";
import { readFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const { build } = await import(pathToFileURL(resolve(process.argv[2])).href);
const { chromium } = await import(pathToFileURL(resolve(process.argv[3])).href);
const { PGlite } = await import(pathToFileURL(resolve(process.argv[5])).href);
const directory = await mkdtemp(join(tmpdir(), "champion-location-schedule-"));
const db = new PGlite();
let browser, checks = 0;
const check = (actual, expected, label) => { assert.deepEqual(actual, expected, label); checks++; };
try {
  await db.exec(`create role anon; create role authenticated; create schema private;
    create function private.is_admin() returns boolean language sql stable
      as $$select coalesce(current_setting('qa.is_admin', true), 'false') = 'true'$$;
    grant usage on schema public, private to authenticated;
    create table events (id text primary key); insert into events values ('calendar-event');
    create table club_schedule_slots (id text primary key); insert into club_schedule_slots values ('main-slot');`);
  await db.exec(await readFile(join(root, "supabase/migrations/20261116214851_admin_location_schedule.sql"), "utf8"));
  if (process.argv[6]) {
    const before = JSON.parse(await readFile(resolve(process.argv[6]), "utf8"));
    for (const row of before) await db.query(`insert into location_schedule_entries
      (id,school_number,sort_order,group_name,coach_names,weekly_slots) values ($1,$2,$3,$4,$5,$6)`,
      [row.id,row.school_number,row.sort_order,row.group_name,row.coach_names,JSON.stringify(row.weekly_slots)]);
  }
  const migration = await readFile(join(root, "supabase/migrations/20261208185435_temporary_location_weekly_schedule.sql"), "utf8");
  await db.exec(migration);
  const rows = (await db.query("select * from location_schedule_entries order by school_number,sort_order,id")).rows;
  check(rows.length, 13, "the approved timetable has thirteen group entries");
  const slots = rows.flatMap(row => row.weekly_slots.map(slot => ({ ...slot, school: row.school_number, group: row.group_name, coaches: row.coach_names })));
  check(slots.length, 21, "all twenty-one approved times are retained");
  check(slots.filter(s => s.weekday === 1).map(s => [s.group,s.start_time,s.end_time]).sort(),
    [["A","19:15","20:15"],["B","18:00","19:15"]], "Monday follows the approved sample exactly");
  check(slots.filter(s => s.weekday === 6).map(s => [s.group,s.start_time,s.end_time]).sort(),
    [["A","13:30","14:30"],["C","14:45","15:45"]], "Saturday follows the approved sample exactly");
  await db.exec(migration);
  check((await db.query("select * from location_schedule_entries order by school_number,sort_order,id")).rows, rows, "reapplying is idempotent");
  check((await db.query("select * from events")).rows, [{id:"calendar-event"}], "calendar is unchanged");
  check((await db.query("select * from club_schedule_slots")).rows, [{id:"main-slot"}], "main schedule is unchanged");
  await db.exec("set role authenticated; set qa.is_admin = 'false'");
  check((await db.query("select * from location_schedule_entries")).rows.length, 0, "a trainer cannot read the timetable");
  await db.exec("set qa.is_admin = 'true'");
  check((await db.query("select * from location_schedule_entries")).rows.length, 13, "an administrator can read the timetable");
  await db.exec("reset role; update location_schedule_entries set group_name='Changed after review' where id='school-5-kids'");
  await assert.rejects(db.exec(migration), /changed since review/); checks++;
  await db.exec("rollback");
  check((await db.query("select group_name from location_schedule_entries where id='school-5-kids'")).rows[0].group_name,
    "Changed after review", "a newer edit is protected from replacement");

  const bundle = join(directory, "fixture.js");
  await build({ entryPoints:[join(root,"tests/ui/location-schedule-fixture.jsx")], outfile:bundle,
    bundle:true,platform:"browser",format:"esm",jsx:"automatic",tsconfig:join(root,"tsconfig.json"),
    define:{"process.env.NODE_ENV":'"test"'} });
  const [js, baseCss, componentCss] = await Promise.all([
    readFile(bundle),readFile(join(root,"app/globals.css")),readFile(join(directory,"fixture.css"))]);
  browser = await chromium.launch({ executablePath:resolve(process.argv[4]),headless:true,
    args:["--no-sandbox","--disable-dev-shm-usage"] });
  const page = await browser.newPage({ viewport:{width:1280,height:900} });
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.addInitScript(entries => {
    window.locationScheduleQa = { entries, fail:location.hash === "#fail", requests:0 };
  }, [...rows].reverse());
  await page.route("**/*", async route => {
    const url = new URL(route.request().url());
    if (url.origin !== "https://location-schedule.test") throw Error(`External request: ${url.origin}`);
    if (url.pathname === "/fixture.js") return route.fulfill({body:js,contentType:"application/javascript"});
    if (url.pathname === "/style.css") return route.fulfill({body:Buffer.concat([baseCss,componentCss]),contentType:"text/css"});
    return route.fulfill({body:'<!doctype html><html lang="uk"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"><div id="root"></div><script type="module" src="/fixture.js"></script></html>',contentType:"text/html"});
  });
  await page.goto("https://location-schedule.test");
  await page.getByRole("heading",{name:"Понеділок",exact:true}).waitFor();
  check(await page.getByRole("heading").allTextContents(),
    ["Понеділок","Вівторок","Середа","Четвер","П’ятниця","Субота"], "only occupied days appear, in order");
  check(await page.locator("tbody tr").count(),21,"every approved time is visible");
  const thursday = page.getByRole("table",{name:"Розклад локацій · Четвер",exact:true});
  check(await thursday.getByRole("rowheader").allTextContents(),["Школа №15","Школа №16"],"schools use numeric order");
  check(await thursday.locator("tbody tr").allTextContents(),[
    "Школа №1516:00–17:00AСапрун Станіслав","17:00–18:00BСапрун Станіслав",
    "18:00–19:00CСапрун Станіслав","19:00–20:00KidsКондзьолка Андрій",
    "Школа №1617:00–18:00KidsЧистух Максим","18:00–19:00BЧистух Максим","19:00–20:00AЧистух Максим"
  ],"times, groups and trainers match the sample");
  check((await page.locator("body").innerText()).includes("*"),false,"no completion annotations are shown");
  for (const width of [320,390,768,1280]) {
    await page.setViewportSize({width,height:900});
    check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),true,`no overflow at ${width}px`);
    check(await page.locator("tbody tr").count(),21,`no hidden slots at ${width}px`);
  }
  await page.reload(); await page.getByRole("heading",{name:"Понеділок",exact:true}).waitFor();
  check(await page.locator("tbody tr").count(),21,"the timetable survives reload");
  await page.goto("https://location-schedule.test/#fail");
  await page.reload(); await page.getByRole("alert").waitFor();
  await page.evaluate(() => { locationScheduleQa.fail = false; });
  await page.getByRole("button",{name:"Повторити завантаження",exact:true}).click();
  await page.getByRole("heading",{name:"Понеділок",exact:true}).waitFor();
  check(await page.locator("tbody tr").count(),21,"retry recovers after a read error");
  check(errors,[],"no browser errors");
  console.log(`PASS: ${checks} location timetable, PostgreSQL/RLS and responsive layout checks.`);
} finally {
  await browser?.close(); await db.close(); await rm(directory,{recursive:true,force:true});
}
