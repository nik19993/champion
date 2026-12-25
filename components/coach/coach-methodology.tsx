"use client";

import { useWorkspaceRefresh, workspaceRefreshBlocked } from "@/lib/browser/use-automatic-refresh";

import { isKidsGroup, locationCurriculumRange, taskForGroup, taskLabel, TASK_SELECT } from "@/lib/domain/curriculum";
import { groupAge, groupCode } from "@/lib/domain/seasons";

import type { SupabaseClient } from "@supabase/supabase-js";
import { ChevronDown, FileText, Library, Shield, Swords } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { EmptyState, GroupSelect, LoadingState, Pill, SearchField, StatusMessage, Tabs, WorkspaceHeader } from "@/components/common/workspace-ui";
import { LEVEL_LABELS, normalizedSearch } from "@/lib/domain/format";
import type { FileAsset, GroupSummary, MethodologyLevel, MethodologyPhase, MethodologySection, MethodologyTask, TerminologyEntry, TrainingStructure } from "@/lib/domain/types";
import { openPrivateFile } from "@/lib/supabase/files";
import { TrainingStructurePanel as StructurePanel } from "@/components/coach/training-structure-panel";

interface Props { client: SupabaseClient; groups: GroupSummary[]; }
type MethodologyTab = "structure" | "terms" | "program" | "library";

interface MaterialRow { id: string; task_id: string; age_from: number; age_to: number; file_assets?: FileAsset | FileAsset[] | null; }

async function loadAllTerms(client: SupabaseClient) {
  const rows: TerminologyEntry[] = [];
  for (let offset = 0; ; offset += 500) {
    const result = await client.from("terminology_entries").select("id, term, definition, category, source, is_active").eq("is_active", true).order("term").order("id").range(offset, offset + 499);
    if (result.error) return { data: null, error: result.error };
    const page = (result.data ?? []) as TerminologyEntry[];
    rows.push(...page);
    if (page.length < 500) return { data: rows, error: null };
  }
}

export function CoachMethodology({ client, groups }: Props) {
  const loadRequest = useRef(0);
  const [tab, setTab] = useState<MethodologyTab>("structure");
  const [groupId, setGroupId] = useState(groups[0]?.id ?? "");
  const [terms, setTerms] = useState<TerminologyEntry[]>([]);
  const [tasks, setTasks] = useState<MethodologyTask[]>([]);
  const [structures, setStructures] = useState<TrainingStructure[]>([]);
  const [materials, setMaterials] = useState<MaterialRow[]>([]);
  const [sections, setSections] = useState<MethodologySection[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (silent = false) => {
    const ticket = ++loadRequest.current;
    if (!silent) setLoading(true); setError(null);
    const [termResult, taskResult, structureResult, materialResult, sectionResult] = await Promise.all([
      loadAllTerms(client),
      client.from("methodology_tasks").select(TASK_SELECT).eq("is_active", true).order("sort_order"),
      client.from("training_structures").select("id, name, age_from, age_to, max_duration_minutes, is_active, training_structure_steps(id, structure_id, position, duration_minutes, is_optional, title, description)").eq("is_active", true).order("age_from"),
      client.from("methodology_materials").select("id, task_id, age_from, age_to, file_assets(*)"),
      client.from("methodology_sections").select("id, title, description, sort_order, is_active, bundled_key, methodology_section_materials(id, updated_at, section_id, file_asset_id, title, description, is_active, file_assets(*))").eq("is_active", true).order("sort_order").order("title"),
    ]);
    if (ticket !== loadRequest.current || (silent && workspaceRefreshBlocked(document))) return;
    setLoading(false);
    if (termResult.error || taskResult.error || structureResult.error || materialResult.error || sectionResult.error) { setError("Не вдалося завантажити методичну базу."); return; }
    setTerms((termResult.data ?? []) as TerminologyEntry[]);
    setTasks((taskResult.data ?? []) as MethodologyTask[]);
    setStructures((structureResult.data ?? []) as unknown as TrainingStructure[]);
    setMaterials((materialResult.data ?? []) as unknown as MaterialRow[]);
    setSections((sectionResult.data ?? []) as unknown as MethodologySection[]);
  }, [client]);
  useEffect(() => { const requests = loadRequest; void load(); return () => { requests.current++; }; }, [load]);
  const refresh = useCallback(() => load(true), [load]);
  useWorkspaceRefresh(refresh, !loading);
  useEffect(() => { if (!groupId && groups[0]) setGroupId(groups[0].id); }, [groupId, groups]);
  const group = groups.find((item) => item.id === groupId) ?? groups[0];
  const isGoalkeeperGroup = group?.group_kind === "goalkeeper";
  const age = groupAge(group) ?? locationCurriculumRange(group)?.min ?? (isGoalkeeperGroup ? 6 : null);

  return <div className="workspace-stack"><WorkspaceHeader title="Методика" description="Структура заняття, термінологія, програма занять і матеріали" actions={tab !== "terms" && groups.length ? <GroupSelect groups={groups} value={groupId} onChange={setGroupId} /> : undefined} /><Tabs label="Методичні розділи" value={tab} onChange={setTab} items={[{ value: "structure", label: "Структура заняття" }, { value: "terms", label: "Термінологія" }, { value: "program", label: "Програма занять" }, { value: "library", label: "Матеріали" }]} />{error && <StatusMessage kind="error">{error}</StatusMessage>}{loading ? <LoadingState label="Завантажуємо методику…" /> : tab === "terms" ? <TerminologyPanel terms={terms} /> : tab === "library" ? <MethodologyLibrary client={client} sections={sections} /> : isGoalkeeperGroup && tab === "structure" ? <GoalkeeperMethodologyNotice groupCode={groupCode(group)} section={tab} /> : age === null ? <EmptyState title="Вікову програму цієї групи ще не визначено">Вікові межі цієї категорії ще не задано. Термінологія й загальні матеріали доступні.</EmptyState> : tab === "program" ? <><KidsTaskCatalogue client={client} tasks={tasks.filter(task => task.audience === "kids" && taskForGroup(task,group))} materials={materials} />{!isKidsGroup(group) && <ProgramPanel client={client} groupName={groupCode(group)} tasks={tasks.filter(task => task.audience !== "kids" && taskForGroup(task,group))} materials={materials} />}</> : <StructurePanel age={age} structures={structures} />}</div>;
}

function GoalkeeperMethodologyNotice({ groupCode, section }: { groupCode: string; section: "program" | "structure" }) {
  return <EmptyState title={`${section === "program" ? "Програму" : "Структуру заняття"} для «${groupCode}» ще не наповнено`}>Воротарська група працює як окрема команда. Її методичне наповнення не змішується з віковими програмами U6–U17.</EmptyState>;
}

function TerminologyPanel({ terms }: { terms: TerminologyEntry[] }) {
  const [query, setQuery] = useState("");
  const filtered = useMemo(() => {
    const needle = normalizedSearch(query);
    if (!needle) return terms;
    return terms.filter((entry) => normalizedSearch(`${entry.term} ${entry.definition} ${entry.category}`).includes(needle));
  }, [query, terms]);
  return <section className="panel-section terminology-panel"><div className="section-title-row"><div><p className="eyebrow">Пошук під час набору</p><h2>Футбольні терміни</h2></div><Pill tone="plum">{terms.length} термінів</Pill></div><SearchField value={query} onChange={setQuery} placeholder="Введіть слово або його частину" label="Пошук терміна" />{filtered.length ? <div className="term-list">{filtered.map((entry) => <article key={entry.id}><div><h3>{entry.term}</h3><Pill tone="neutral">{entry.category}</Pill></div><p>{entry.definition}</p>{entry.source && <small>Джерело: {entry.source}</small>}</article>)}</div> : <EmptyState title="Відповідних термінів не знайдено">Спробуйте іншу частину слова.</EmptyState>}</section>;
}

function MethodologyLibrary({ client, sections }: { client: SupabaseClient; sections: MethodologySection[] }) {
  const [query, setQuery] = useState("");
  const visible = useMemo(() => {
    const needle = normalizedSearch(query);
    if (!needle) return sections;
    return sections.filter((section) => normalizedSearch(`${section.title} ${section.description ?? ""} ${(section.methodology_section_materials ?? []).filter(material => material.is_active).map((material) => `${material.title ?? ""} ${material.description ?? ""}`).join(" ")}`).includes(needle));
  }, [query, sections]);
  return <section className="panel-section methodology-library"><div className="section-title-row"><div><p className="eyebrow">Матеріали поза програмою завдань</p><h2>Методична бібліотека</h2></div><Pill tone="plum">{sections.length} розділів</Pill></div><SearchField value={query} onChange={setQuery} placeholder="Пошук розділу або матеріалу" />{visible.length ? <div className="methodology-section-list">{visible.map((section) => <article key={section.id}><div className="methodology-library-heading"><span className="tile-icon plum"><Library /></span><div><h3>{section.title}</h3>{section.description && <p>{section.description}</p>}</div></div>{section.bundled_key === "tactics-20261024" && <div className="file-list"><a href="/materials/Champion_Tactics_20261024.pdf" target="_blank" rel="noopener noreferrer">Тактика футболу — PDF</a><a href="/materials/Champion_Tactics_20261024.docx" download>Тактика футболу — Word</a></div>}{(section.methodology_section_materials ?? []).filter(material => material.is_active).length ? <div className="file-list">{(section.methodology_section_materials ?? []).filter(material => material.is_active).map((material) => { const assets = Array.isArray(material.file_assets) ? material.file_assets : material.file_assets ? [material.file_assets] : []; const asset = assets[0]; return asset ? <button type="button" key={material.id} onClick={() => void openPrivateFile(client, asset)}><FileText /><span><b>{material.title || asset.original_name}</b>{material.description && <small>{material.description}</small>}</span></button> : null; })}</div> : section.bundled_key ? null : <p className="muted">У цьому розділі матеріалів ще немає.</p>}</article>)}</div> : <EmptyState title="Матеріалів не знайдено">Спробуйте інше слово або зверніться до адміністратора.</EmptyState>}</section>;
}

function ProgramPanel({ client, groupName, tasks, materials }: { client: SupabaseClient; groupName: string; tasks: MethodologyTask[]; materials: MaterialRow[] }) {
  const [query, setQuery] = useState("");
  const [phase, setPhase] = useState<MethodologyPhase>("attack");
  const [context, setContext] = useState("all");
  const [openTask, setOpenTask] = useState<string | null>(null);
  const visible = useMemo(() => tasks.filter((task) => task.phase === phase && (context === "all" || (task.context ?? "play") === context) && normalizedSearch(`${task.title} ${task.component ?? ""} ${task.description ?? ""}`).includes(normalizedSearch(query))), [phase, context, query, tasks]);
  const grouped = (["individual", "group", "team"] as MethodologyLevel[]).map((level) => ({ level, tasks: visible.filter((task) => task.level === level) }));
  return <section className="panel-section"><div className="phase-switch"><button type="button" className={phase === "attack" ? "active" : ""} onClick={() => setPhase("attack")}><Swords />Тактика нападу</button><button type="button" className={phase === "defence" ? "active" : ""} onClick={() => setPhase("defence")}><Shield />Тактика захисту</button></div><label className="compact-field"><span>Ігрові ситуації</span><select value={context} onChange={event => setContext(event.target.value)}><option value="all">Усі завдання</option><option value="play">Ігрові епізоди</option><option value="standard">Стандартні положення</option></select></label><SearchField value={query} onChange={setQuery} placeholder="Пошук навчального завдання" />{grouped.map((section) => <section className="task-level" key={section.level}><h2>{LEVEL_LABELS[section.level]} тактика</h2>{section.tasks.length ? <div className="task-list">{section.tasks.map((task) => { const taskMaterials = materials.filter((material) => material.task_id === task.id && material.age_from <= task.age_to && material.age_to >= task.age_from).flatMap((row) => Array.isArray(row.file_assets) ? row.file_assets : row.file_assets ? [row.file_assets] : []); const open = openTask === task.id; return <article key={task.id} className={open ? "open" : ""}><button type="button" className="task-trigger" onClick={() => setOpenTask(open ? null : task.id)}><span><b>{taskLabel(task)}</b></span><ChevronDown /></button>{open && <div className="task-content"><h3>Методичні матеріали</h3>{taskMaterials.length ? <div className="file-list">{taskMaterials.map((asset) => <button type="button" key={asset.id} onClick={() => void openPrivateFile(client, asset)}><FileText /><span>{asset.original_name}</span></button>)}</div> : <p className="muted">Документів до завдання ще немає.</p>}</div>}</article>; })}</div> : <p className="muted">Для {groupName} завдань у цьому рівні ще немає.</p>}</section>)}</section>;
}

function KidsTaskCatalogue({ client, tasks, materials }: { client: SupabaseClient; tasks: MethodologyTask[]; materials: MaterialRow[] }) {
  const [query, setQuery] = useState("");
  const visible = tasks.filter(task => normalizedSearch(`${task.title} ${task.component ?? ""}`).includes(normalizedSearch(query)));
  const categories = [...new Set(visible.map(task => task.component || "Завдання Kids"))];
  if (!tasks.length) return null;
  return <section className="panel-section"><h2>Kids. Завдання для дітей 5–7 років</h2><SearchField value={query} onChange={setQuery} placeholder="Пошук завдань Kids" />{categories.map(category => <section key={category} className="task-level"><h3>{category}</h3><div className="task-list">{visible.filter(task => (task.component || "Завдання Kids") === category).map(task => <article className="text-block" key={task.id}><p>{task.title}</p>{materials.filter(material => material.task_id === task.id).flatMap(material => Array.isArray(material.file_assets) ? material.file_assets : material.file_assets ? [material.file_assets] : []).map(asset => <button type="button" className="text-action" key={asset.id} onClick={() => void openPrivateFile(client, asset)}>{asset.original_name}</button>)}</article>)}</div></section>)}</section>;
}
