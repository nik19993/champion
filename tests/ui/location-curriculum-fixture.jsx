// Synthetic browser state only; never connects to Supabase or real accounts.
import { useState } from "react";
import { CoachMethodology } from "../../components/coach/coach-methodology";
import { createRoot } from "react-dom/client";
import { CoachPlan } from "../../components/coach/coach-plan";

const profile = { id: "coach-test", full_name: "Тестовий тренер", role: "coach", status: "active" };
const groups = [
  ...["Junior", "A", "B", "C"].map(category => ({ id: `group-${category}`, code: `Локація № 16 ${category}`, group_kind: "location", age: null, display_age: null, team_suffix: category, location_id: "location-test", location: { id: "location-test", school_number: 16, name: "ЗОШ № 16", venue_id: "venue-test" } })),
  ...[16, 17].map(age => ({ id: `group-U${age}`, code: `U${age}A`, group_kind: "age", age, display_age: age, team_suffix: "A" })),
];
const tasks = [];
for (let age = 6; age <= 17; age++) for (const phase of ["attack", "defence"]) for (const level of ["individual", "group", "team"]) for (const context of ["play", "standard"]) {
  const id = `task-${age}-${phase}-${level}-${context}`;
  tasks.push({ id, title: `U${age} ${phase} ${level} ${context}`, phase, level, context, is_active: true, audience: "field", age_from: age, age_to: age });
}
const initial = { events: [], file_assets: [], event_materials: [], methodology_materials: [] };
const db = JSON.parse(localStorage.getItem("curriculum-qa") ?? "null") ?? initial;
db.venues = [{ id: "venue-test", name: "Тестовий зал", is_active: true, venue_type: "hall" }];
db.methodology_tasks = tasks;
const qa = { db, groups, tasks, calls: [], mode: "normal", persist: () => localStorage.setItem("curriculum-qa", JSON.stringify(db)) };
window.curriculumQa = qa;

class Query {
  constructor(table) { this.table = table; this.filters = []; this.op = "read"; }
  select(columns, options) { this.columns = columns; this.options = options; return this; }
  eq(key, value) { this.filters.push(row => row[key] === value); return this; }
  neq(key, value) { this.filters.push(row => row[key] !== value); return this; }
  in(key, values) { this.filters.push(row => values.includes(row[key])); return this; }
  gte(key, value) { this.filters.push(row => row[key] >= value); return this; }
  lt(key, value) { this.filters.push(row => row[key] < value); return this; }
  lte(key, value) { this.filters.push(row => row[key] <= value); return this; }
  or() { return this; }
  order() { return this; }
  range(from, to) { this.page = [from, to]; return this; }
  single() { this.one = true; return this; }
  maybeSingle() { this.one = true; this.optional = true; return this; }
  insert(payload) { this.op = "insert"; this.payload = payload; return this; }
  update(payload) { this.op = "update"; this.payload = payload; return this; }
  upsert(payload) { this.op = "upsert"; this.payload = payload; return this; }
  delete() { this.op = "delete"; return this; }
  then(ok, fail) { return Promise.resolve().then(() => this.run()).then(ok, fail); }
  run() {
    qa.calls.push({ table: this.table, op: this.op, payload: this.payload });
    if (qa.mode === "read-error" && this.table === "event_materials" && this.op === "read") return { error: Error("Synthetic read error"), data: null };
    let rows = (db[this.table] ?? []).filter(row => this.filters.every(filter => filter(row)));
    if (this.op === "insert" || this.op === "upsert") {
      rows = (Array.isArray(this.payload) ? this.payload : [this.payload]).map(payload => ({ ...payload, id: payload.id ?? crypto.randomUUID(), status: payload.status ?? "scheduled", groups: groups.find(group => group.id === payload.group_id), methodology_tasks: tasks.find(task => task.id === payload.task_id), venues: { name: "Тестовий зал" } }));
      (db[this.table] ??= []).push(...rows);
    } else if (this.op === "update") rows.forEach(row => Object.assign(row, this.payload, { groups: groups.find(group => group.id === (this.payload.group_id ?? row.group_id)), methodology_tasks: tasks.find(task => task.id === (this.payload.task_id ?? row.task_id)) }));
    else if (this.op === "delete") db[this.table] = (db[this.table] ?? []).filter(row => !rows.includes(row));
    if (this.op !== "read") qa.persist();
    if (this.columns?.includes("file_assets(")) rows = rows.map(row => ({ ...row, file_assets: db.file_assets.find(asset => asset.id === row.file_asset_id) ?? null }));
    if (this.options?.head) return { data: null, count: rows.length, error: null };
    if (this.page) rows = rows.slice(this.page[0], this.page[1] + 1);
    if (this.one) return { data: rows[0] ?? null, error: !rows.length && !this.optional ? Error("Missing fixture row") : null };
    return { data: structuredClone(rows), error: null };
  }
}

const client = {
  from: table => new Query(table),
  rpc: async (name, args) => {
    qa.calls.push({ rpc: name, args });
    if (name === "venue_booking_conflicts") return { data: [], error: null };
    if (name.startsWith("attach_event")) {
      if (qa.mode === "attach-error") return { error: Error("Synthetic attach failure") };
      if (!db.event_materials.some(row => row.event_id === args.p_event_id && row.file_asset_id === args.p_file_asset_id)) db.event_materials.push({ id: crypto.randomUUID(), event_id: args.p_event_id, file_asset_id: args.p_file_asset_id });
      qa.persist(); return { data: null, error: null };
    }
    return { data: [], error: null };
  },
  storage: { from: bucket => ({
    upload: async (path, file, options) => { qa.calls.push({ storage: "upload", bucket, path, name: file.name, mime: options.contentType }); return { error: null }; },
    remove: async () => ({ error: null }),
    createSignedUrl: async () => ({ data: { signedUrl: "https://documents-check.test/synthetic-document" }, error: null }),
  }) },
  functions: { invoke: async (name, { body }) => {
    db.file_assets.find(asset => asset.id === body.file_asset_id).scan_status = "clean";
    qa.persist(); return { data: { status: "clean" }, error: null };
  } },
};
function App() {
  const [view, setView] = useState("plan");
  return <><nav><button type="button" onClick={() => setView("plan")}>Тест: планування</button><button type="button" onClick={() => setView("methodology")}>Тест: методика</button></nav>{view === "plan" ? <CoachPlan client={client} profile={profile} groups={groups} /> : <CoachMethodology client={client} groups={groups} />}</>;
}
createRoot(document.getElementById("root")).render(<App />);
