// Synthetic browser state only; never connects to Supabase or real accounts.
import sourceTasks from "../../supabase/seed-data/kids-tasks-5-7.json";
import { AdminGroups } from "../../components/admin/admin-groups";
import { useState } from "react";
import { CoachMethodology } from "../../components/coach/coach-methodology";
import { createRoot } from "react-dom/client";
import { CoachPlan } from "../../components/coach/coach-plan";

const profile = { id: "coach-test", full_name: "Тестовий тренер", role: "coach", status: "active" };
const groups = [
  ...["Junior", "A", "B", "C"].map(category => ({ id: `group-${category}`, code: `Локація № 16 ${category}`, group_kind: "location", age: null, display_age: null, team_suffix: category, location_id: "location-test", location: { id: "location-test", school_number: 16, name: "ЗОШ № 16", venue_id: "venue-test" } })),
  ...[16, 17].map(age => ({ id: `group-U${age}`, code: `U${age}A`, group_kind: "age", age, display_age: age, team_suffix: "A" })),
];
const detailedKids = new URLSearchParams(location.search).has("kids");
if (detailedKids) groups.push({ ...groups[0], id: "group-Junior2", team_number: 2, code: "Локація № 16 Junior 2" });
const tasks = [];
for (let age = 6; age <= 17; age++) for (const phase of ["attack", "defence"]) for (const level of ["individual", "group", "team"]) for (const context of ["play", "standard"]) {
  const id = `task-${age}-${phase}-${level}-${context}`;
  tasks.push({ id, title: `U${age} ${phase} ${level} ${context}`, phase, level, context, is_active: true, audience: "field", age_from: age, age_to: age });
}
if (detailedKids) tasks.push(...sourceTasks.map((task,index) => ({ id: `kids-${index+1}`, title: task.title, component: task.category, phase: "attack", level: "individual", context: "play", audience: "kids", age_from: 5, age_to: 7, is_active: true, sort_order: index })));
const initial = { events: [], file_assets: [], event_materials: [], methodology_materials: [] };
const db = JSON.parse(localStorage.getItem("curriculum-qa") ?? "null") ?? initial;
db.venues = [{ id: "venue-test", name: "Тестовий зал", is_active: true, venue_type: "hall" }];
db.methodology_tasks = tasks;
const qa = { db, groups, tasks, calls: [], mode: "normal", persist: () => localStorage.setItem("curriculum-qa", JSON.stringify(db)) };
window.curriculumQa = qa;
qa.stamp = Date.now();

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
  not() { return this; }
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
    return { data: structuredClone(rows), count: rows.length, error: null };
  }
}

const client = {
  from: table => new Query(table),
  rpc: async (name, args) => {
    qa.calls.push({ rpc: name, args });
    if (name === "venue_booking_conflicts") return { data: [], error: null };
    if (name === "save_kids_event") {
      const failure = message => ({ data: null, error: { code: "40001", message } });
      if (qa.mode === "save-error") return failure("Synthetic save failure");
      if (qa.mode === "null-save") return { data: null, error: null };
      const values = args.p_values;
      if (qa.mode === "wrong-save") return { data: { id: crypto.randomUUID(), group_id: values.group_id, task_id: values.task_id, secondary_task_id: "wrong", updated_at: new Date().toISOString() }, error: null };
      let row = args.p_event_id ? db.events.find(event => event.id === args.p_event_id) : db.events.find(event => event.idempotency_key === values.idempotency_key);
      if (args.p_event_id && (!row || row.updated_at !== args.p_expected_updated_at)) return failure("EVENT_CHANGED_RELOAD");
      if (!row || args.p_event_id) {
        if (!row) { row = { id: crypto.randomUUID(), status: "scheduled" }; db.events.push(row); }
        Object.assign(row, values, { updated_at: new Date(++qa.stamp).toISOString(), groups: groups.find(group => group.id === values.group_id), methodology_tasks: tasks.find(task => task.id === values.task_id), venues: { name: "Тестовий зал" }, event_additional_tasks: args.p_secondary_task_id ? { task_id: args.p_secondary_task_id, methodology_tasks: tasks.find(task => task.id === args.p_secondary_task_id) } : null });
        qa.persist();
      }
      if (qa.mode === "lost-save-response") return { data: null, error: { message: "NetworkError" } };
      return { data: { id: row.id, group_id: row.group_id, task_id: row.task_id ?? null, secondary_task_id: row.event_additional_tasks?.task_id ?? null, updated_at: row.updated_at }, error: null };
    }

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
  return <><nav><button type="button" onClick={() => setView("admin")}>Тест: адміністратор</button><button type="button" onClick={() => setView("plan")}>Тест: планування</button><button type="button" onClick={() => setView("methodology")}>Тест: методика</button></nav>{view === "admin" ? <AdminGroups client={client} profile={{ ...profile, role: "admin" }} groups={groups} onRefresh={() => {}} /> : view === "plan" ? <CoachPlan client={client} profile={profile} groups={groups} /> : <CoachMethodology client={client} groups={groups} />}</>;
}
createRoot(document.getElementById("root")).render(<App />);
