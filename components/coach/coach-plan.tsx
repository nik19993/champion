"use client";
import { additionalEventTask, eventTaskLabel, ADDITIONAL_TASK_SELECT } from "@/lib/domain/event-tasks";
import { saveKidsEvent, kidsEventSaveError } from "@/lib/supabase/kids-events";
import { EventMaterials } from "@/components/common/event-materials";
import { prepareTrainingDocument, type PreparedTrainingDocument } from "@/lib/browser/prepare-training-document";
import { TRAINING_DOCUMENT_ACCEPT, trainingDocumentType, trainingDocumentSize, trainingDocumentError } from "@/lib/domain/training-document";
import { attachEventMaterial } from "@/lib/supabase/event-materials";
import { fixedTrainingVenue } from "@/lib/domain/location-groups";

import { TrainingRegisterModal } from "@/components/coach/training-register";
import { ClubWeeklySchedule } from "@/components/common/club-weekly-schedule";
import { trainingRegisterLabel, trainingRegisterState, type TrainingRegisterCompletion } from "@/lib/domain/training-register";
import { isKidsGroup, retainedEventTask, taskForGroup, taskLabel, TASK_SELECT } from "@/lib/domain/curriculum";
import { groupAge, groupCode } from "@/lib/domain/seasons";
import { durationInput, durationMinutes } from "@/lib/domain/event-duration";
import { VenueBookingSelector } from "@/components/common/venue-booking-selector";
import { OFFLINE_MESSAGE, useAutomaticRefresh } from "@/lib/browser/use-automatic-refresh";
import { venueConflictMessage } from "@/lib/supabase/venue-conflict-message";
import { effectiveVenuePart, eventVenueLabel, isAwayVenue, normalizeVenuePart, VENUE_SELECT, type VenuePart } from "@/lib/domain/venue-booking";

import { CoachAnnouncements } from "@/components/coach/coach-announcements";
import type { SupabaseClient } from "@supabase/supabase-js";
import { Check, ChevronLeft, ChevronRight, Clock3, FileText, MapPin, Plus, Repeat2, Trash2, Users } from "lucide-react";
import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { EmptyState, GroupSelect, LoadingState, Modal, Pill, StatusMessage, Tabs } from "@/components/common/workspace-ui";
import { DraftStatus, type DraftState } from "@/components/common/save-feedback";
import { MonthlyStarThemeBanner } from "@/components/star/monthly-star";
import { combineKyivDateTime, EVENT_LABELS, formatDate, formatDateTime, formatTime, kyivDateKey, kyivMonthBounds, safeError, toKyivDateInput, toKyivTimeInput } from "@/lib/domain/format";
import type { EventItem, FileAsset, GroupSummary, MethodologyTask, Profile, Venue } from "@/lib/domain/types";
import { ATTENDANCE_QUEUE_CHANGED_EVENT, enqueueAttendance, persistAttendance, queuedAttendance, type AttendanceQueueItem } from "@/lib/offline/attendance-queue";
import { clearDraft, draftKey, readDraft, writeDraft } from "@/lib/offline/drafts";
import { uploadPrivateFile } from "@/lib/supabase/files";

interface Props { client: SupabaseClient; profile: Profile; groups: GroupSummary[]; }
type PlanTab = "plan" | "schedule";
const PLAN_TABS: Array<{ value: PlanTab; label: string }> = [
  { value: "plan", label: "Мій план" },
  { value: "schedule", label: "Розклад" },
];
type EventMode = { kind: "view" | "edit" | "create"; event?: EventItem; date?: string };

interface EventDraft {
  groupId?: string;
  eventType: EventItem["event_type"];
  date: string;
  time: string;
  duration: string;
  venueId: string;
  venuePart?: VenuePart;
  taskId: string;
  secondaryTaskId?: string;
  idempotencyKey?: string;
  title: string;
  notes: string;
  selectedNeeds: OrganizationalNeedOption[];
  otherNeed: string;
  comment: string;
  needsSubstitute: boolean;
}

const ORGANIZATIONAL_NEED_OPTIONS = ["Підготовка поля", "Автобус", "Оператор", "Лікар", "Документи", "Інше"] as const;
const ALL_COACH_GROUPS = "__all_coach_groups__";
type OrganizationalNeedOption = typeof ORGANIZATIONAL_NEED_OPTIONS[number];

function supportsOrganizationalNeeds(eventType: EventItem["event_type"]) {
  return eventType === "oblast" || eventType === "ukraine" || eventType === "tournament";
}

function supportsBehaviorCards(eventType: EventItem["event_type"]) {
  return eventType === "training";
}

function parseOrganizationalNeeds(value?: string | null) {
  const selected: OrganizationalNeedOption[] = [];
  const other: string[] = [];
  for (const rawPart of (value ?? "").split(/[;\n]/)) {
    const part = rawPart.trim();
    if (!part) continue;
    if (ORGANIZATIONAL_NEED_OPTIONS.slice(0, -1).includes(part as Exclude<OrganizationalNeedOption, "Інше">)) {
      selected.push(part as OrganizationalNeedOption);
    } else {
      const detail = part.replace(/^Інше:\s*/i, "").trim();
      if (detail) other.push(detail);
    }
  }
  if (other.length) selected.push("Інше");
  return { selected: [...new Set(selected)], other: other.join("; ") };
}

function serializeOrganizationalNeeds(selected: OrganizationalNeedOption[], other: string) {
  const values = ORGANIZATIONAL_NEED_OPTIONS
    .filter((option) => option !== "Інше" && selected.includes(option))
    .map(String);
  if (selected.includes("Інше") && other.trim()) values.push(`Інше: ${other.trim()}`);
  return values.join("; ");
}

function startOfMonth(date: Date) { return new Date(date.getFullYear(), date.getMonth(), 1); }
function plainDateKey(date: Date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function attendanceSessions(event: EventItem) {
  const value = event.attendance_sessions;
  return Array.isArray(value) ? value : value ? [value] : [];
}

function calendarCells(month: Date) {
  const first = startOfMonth(month);
  const leading = (first.getDay() + 6) % 7;
  const count = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  const result: Array<Date | null> = Array.from({ length: leading }, () => null);
  for (let day = 1; day <= count; day += 1) result.push(new Date(month.getFullYear(), month.getMonth(), day));
  while (result.length % 7) result.push(null);
  return result;
}

export function CoachPlan(props: Props) {
  const [tab, setTab] = useState<PlanTab>("plan");
  return <div className="workspace-stack">
    <Tabs items={PLAN_TABS} value={tab} onChange={setTab} label="Розділи плану тренера" />
    <div hidden={tab !== "plan"} className="workspace-stack"><CoachAnnouncements key={props.profile.id} client={props.client} /><CoachCalendarPlan {...props} /></div>
    {tab === "schedule" && <ClubWeeklySchedule mode="coach" client={props.client} coachId={props.profile.id} />}
  </div>;
}

function CoachCalendarPlan({ client, profile, groups }: Props) {
  const [selectedGroupId, setSelectedGroupId] = useState(groups[0]?.id ?? "");
  const [month, setMonth] = useState(() => startOfMonth(new Date(`${kyivDateKey(new Date())}T12:00:00`)));
  const [events, setEvents] = useState<EventItem[]>([]);
  const [venues, setVenues] = useState<Venue[]>([]);
  const [tasks, setTasks] = useState<MethodologyTask[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [eventMode, setEventMode] = useState<EventMode | null>(null);
  const [attendanceEvent, setAttendanceEvent] = useState<EventItem | null>(null);
  const [registerEvent, setRegisterEvent] = useState<EventItem | null>(null);
  const [openedAt] = useState(() => Date.now());
  const calendarRequest = useRef(0);

  useEffect(() => {
    if (!selectedGroupId && groups[0]) setSelectedGroupId(groups[0].id);
    if (selectedGroupId && selectedGroupId !== ALL_COACH_GROUPS && !groups.some((group) => group.id === selectedGroupId)) setSelectedGroupId(groups[0]?.id ?? "");
  }, [groups, selectedGroupId]);

  const load = useCallback(async (silent = false) => {
    const request = ++calendarRequest.current;
    if (!groups.length) { setLoading(false); return; }
    if (!silent) setLoading(true);
    setError(null);
    const today = new Date();
    const selectedBounds = kyivMonthBounds(month);
    const selectedStart = new Date(selectedBounds.start);
    const selectedEnd = new Date(selectedBounds.end);
    const overdueStart = new Date(today); overdueStart.setDate(today.getDate() - 45);
    const rangeStart = new Date(Math.min(selectedStart.getTime(), overdueStart.getTime()));
    const tomorrow = new Date(today); tomorrow.setDate(today.getDate() + 2);
    const rangeEnd = new Date(Math.max(selectedEnd.getTime(), tomorrow.getTime()));
    const groupIds = groups.map((group) => group.id);
    const [eventResult, venueResult, taskResult, queue] = await Promise.all([
      client.from("events").select(`id, updated_at, group_id, event_type, start_at, duration_minutes, venue_id, venue_part, task_id, coach_id, title, notes, organizational_need, coach_comment, needs_substitute, substitute_coach_id, original_start_at, is_rescheduled, status, groups(code, display_code, cohort_birth_year, season, age, group_kind), venues(name, parent_venue_id), methodology_tasks(title, component, description), ${ADDITIONAL_TASK_SELECT}, attendance_sessions(id, completed_at, server_version), training_register_completions(completed_at, completed_by, attendance_version, present_count, player_count, card_count, club_card_count)`).in("group_id", groupIds).gte("start_at", rangeStart.toISOString()).lt("start_at", rangeEnd.toISOString()).neq("status", "cancelled").order("start_at"),
      client.from("venues").select(VENUE_SELECT).eq("is_active", true).order("name"),
      client.from("methodology_tasks").select(TASK_SELECT).eq("is_active", true).order("sort_order"),
      queuedAttendance(profile.id).catch(() => null),
    ]);
    if (request !== calendarRequest.current) return;
    setLoading(false);
    if (eventResult.error || venueResult.error || taskResult.error) {
      setError("Не вдалося завантажити план. Перевірте з’єднання і повторіть.");
      return;
    }
    setEvents(((eventResult.data ?? []) as unknown as EventItem[]).map((event) => ({ ...event, attendance_sync: queue === null ? "unknown" : queue.some((item) => item.eventId === event.id) ? "pending" : "synced" })));
    setVenues((venueResult.data ?? []) as Venue[]);
    setTasks((taskResult.data ?? []) as MethodologyTask[]);
  }, [client, groups, month, profile.id]);

  const refreshCalendar = useCallback(() => load(true), [load]);
  const online = useAutomaticRefresh(refreshCalendar, groups.length > 0);
  useEffect(() => { const requests = calendarRequest; void load(); return () => { requests.current++; }; }, [load]);
  useEffect(() => {
    const changed = () => { void load(true); };
    window.addEventListener(ATTENDANCE_QUEUE_CHANGED_EVENT, changed);
    return () => window.removeEventListener(ATTENDANCE_QUEUE_CHANGED_EVENT, changed);
  }, [load]);

  const todayKey = kyivDateKey(new Date());
  const todayEvents = useMemo(() => events.filter((event) => kyivDateKey(event.start_at) === todayKey), [events, todayKey]);
  const unfinished = useMemo(() => events.filter((event) => new Date(event.start_at).getTime() < openedAt && (supportsBehaviorCards(event.event_type) ? !trainingRegisterState(event).completed : !attendanceSessions(event).some((session) => session.completed_at))), [events, openedAt]);
  const monthKey = plainDateKey(month).slice(0, 7);
  const monthEvents = useMemo(() => events.filter((event) => (selectedGroupId === ALL_COACH_GROUPS || event.group_id === selectedGroupId) && groups.some((group) => group.id === event.group_id) && kyivDateKey(event.start_at).startsWith(monthKey)), [events, groups, selectedGroupId, monthKey]);

  function openAttendance(event: EventItem) {
    setEventMode(null);
    if (supportsBehaviorCards(event.event_type)) setRegisterEvent(event);
    else setAttendanceEvent(event);
  }

  function registerCompleted(completion: TrainingRegisterCompletion) {
    setRegisterEvent(null);
    setEventMode(null);
    setNotice(`✓ Облік завершено · присутні ${completion.present_count} із ${completion.player_count} · жовтих карток ${completion.card_count} · карток клубу ${completion.club_card_count ?? 0}`);
    void load(true);
  }


  if (loading) return online ? <LoadingState label="Завантажуємо план…" /> : <p className="muted" role="status">{OFFLINE_MESSAGE}</p>;
  if (!groups.length) return <EmptyState title="Команди ще не призначені">Адміністратор має призначити вам щонайменше одну команду.</EmptyState>;

  return <div className="workspace-stack">
    {!online ? <p className="muted" role="status">{OFFLINE_MESSAGE}</p> : error && <StatusMessage kind="error">{error}</StatusMessage>}
    {notice && <StatusMessage kind={notice.startsWith("Очікує синхронізації") ? "warning" : "success"}>{notice}</StatusMessage>}
    <MonthlyStarThemeBanner client={client} />

    <section className="panel-section"><div className="section-title-row"><div><p className="eyebrow">Усі закріплені команди</p><h2>Сьогодні</h2></div><Pill tone="teal">{todayEvents.length} подій</Pill></div>{todayEvents.length ? <div className="event-card-grid">{todayEvents.map((event) => <EventCard event={event} key={event.id} onOpen={() => setEventMode({ kind: "view", event })} />)}</div> : <EmptyState title="Сьогодні подій немає" />}</section>

    {unfinished.length > 0 && <section className="panel-section attention-section"><div className="section-title-row"><div><p className="eyebrow">Потребує дії</p><h2>Потрібно завершити</h2></div><Pill tone="warning">{unfinished.length}</Pill></div><div className="event-card-grid">{unfinished.map((event) => <button type="button" className="unfinished-card" key={event.id} onClick={() => openAttendance(event)}><span>{supportsBehaviorCards(event.event_type) ? trainingRegisterLabel(event) : "Присутність не збережена"}</span><b>{groupCode(event.groups)} · {formatDateTime(event.start_at)}</b></button>)}</div></section>}

    <section className="panel-section calendar-panel"><div className="section-title-row calendar-tools"><div><p className="eyebrow">Планування</p><h2>{selectedGroupId === ALL_COACH_GROUPS ? "Усі мої групи" : "Моя група"}</h2></div><GroupSelect groups={groups} value={selectedGroupId} onChange={setSelectedGroupId} allOption={{ value: ALL_COACH_GROUPS, label: "Усі мої групи" }} /></div><div className="month-switcher"><button type="button" aria-label="Попередній місяць" onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() - 1, 1))}><ChevronLeft /></button><strong>{new Intl.DateTimeFormat("uk-UA", { month: "long", year: "numeric" }).format(month)}</strong><button type="button" aria-label="Наступний місяць" onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() + 1, 1))}><ChevronRight /></button></div><Calendar month={month} events={monthEvents} onCreate={(date) => setEventMode({ kind: "create", date })} onEdit={(event) => setEventMode({ kind: "edit", event })} /></section>

    {eventMode?.kind === "view" && eventMode.event && <EventDetails client={client} event={eventMode.event} onClose={() => setEventMode(null)} onAttendance={() => { if (eventMode.event) openAttendance(eventMode.event); }} />}
    {(eventMode?.kind === "create" || eventMode?.kind === "edit") && <EventEditor key={`${eventMode.kind}:${eventMode.event?.id ?? eventMode.date ?? "new"}`} client={client} profile={profile} groups={groups} initialGroupId={selectedGroupId === ALL_COACH_GROUPS ? "" : selectedGroupId} event={eventMode.event} isCreating={eventMode.kind === "create"} initialDate={eventMode.date} venues={venues} tasks={tasks} onClose={() => setEventMode(null)} onCreateSimilar={(source) => setEventMode({ kind: "create", event: source, date: toKyivDateInput(new Date()) })} onPersisted={() => { void load(true); }} onSaved={(text) => { setEventMode(null); setNotice(text ?? "Подію збережено."); void load(); }} onAttendance={openAttendance} />}
    {attendanceEvent && <AttendanceModal client={client} profile={profile} event={attendanceEvent} onClose={() => setAttendanceEvent(null)} onSaved={(attendanceSynced) => {
      setAttendanceEvent(null);
      setNotice(attendanceSynced ? "Присутність збережено." : "Очікує синхронізації. Присутність збережена на пристрої.");
      void load(true);
    }} />}
    {registerEvent && <TrainingRegisterModal client={client} profile={profile} event={registerEvent} onClose={() => setRegisterEvent(null)} onChanged={() => { void load(true); }} onCompleted={registerCompleted} />}

  </div>;
}

function registerActionLabel(event: EventItem) {
  if (!supportsBehaviorCards(event.event_type)) return "Присутність";
  return trainingRegisterState(event).attendanceSaved ? "Переглянути / виправити відмітки" : "Присутність і картки";
}

function TrainingRegisterBadge({ event }: { event: EventItem }) {
  if (!supportsBehaviorCards(event.event_type)) return null;
  return <span className={`training-register-badge${trainingRegisterState(event).completed ? " completed" : ""}`}>{trainingRegisterLabel(event)}</span>;
}

function EventCard({ event, onOpen }: { event: EventItem; onOpen: () => void }) {
  return <button type="button" className="event-card" onClick={onOpen}><span className="event-time">{formatTime(event.start_at)}</span><div><div className="event-card-heading"><b>{EVENT_LABELS[event.event_type]}</b><Pill tone="plum">{groupCode(event.groups)}</Pill></div><p>{eventTaskLabel(event)}</p><small><MapPin size={14} />{eventVenueLabel(event.venues?.name, event.venue_part, Boolean(event.venues?.parent_venue_id))}</small><TrainingRegisterBadge event={event} /></div></button>;
}

function Calendar({ month, events, onCreate, onEdit }: { month: Date; events: EventItem[]; onCreate: (date: string) => void; onEdit: (event: EventItem) => void }) {
  const cells = calendarCells(month);
  return <div className="calendar-wrap"><div className="calendar-weekdays">{["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Нд"].map((day) => <span key={day}>{day}</span>)}</div><div className="calendar-grid">{cells.map((date, index) => {
    if (!date) return <div className="calendar-day empty" key={`empty-${index}`} />;
    const dateKey = plainDateKey(date);
    const dayEvents = events.filter((event) => kyivDateKey(event.start_at) === dateKey);
    const isToday = dateKey === kyivDateKey(new Date());
    return <div className={`calendar-day${isToday ? " today" : ""}`} key={dateKey}><div className="calendar-date-row"><span>{date.getDate()}</span><button type="button" className="calendar-plus" aria-label={`Додати подію ${formatDate(`${dateKey}T12:00:00Z`)}`} onClick={() => onCreate(dateKey)}><Plus /></button></div><div className="calendar-events">{dayEvents.map((event) => <button type="button" className={`calendar-event ${event.event_type}`} aria-label={`${EVENT_LABELS[event.event_type]} · ${groupCode(event.groups)} · ${formatTime(event.start_at)}`} title={`${groupCode(event.groups)} · ${EVENT_LABELS[event.event_type]}`} key={event.id} onClick={() => onEdit(event)}><b>{formatTime(event.start_at)}</b><span>{EVENT_LABELS[event.event_type]}</span><small>{groupCode(event.groups)}</small><TrainingRegisterBadge event={event} /></button>)}</div></div>;
  })}</div></div>;
}

function EventDetails({ client, event, onClose, onAttendance }: { client: SupabaseClient; event: EventItem; onClose: () => void; onAttendance: () => void }) {
  const footer = <div className="event-tracking-actions">
    <button type="button" className="primary-action" onClick={onAttendance}><Users size={18} />{registerActionLabel(event)}</button>
  </div>;
  return <Modal title={`${EVENT_LABELS[event.event_type]} · ${groupCode(event.groups)}`} onClose={onClose} footer={footer}><TrainingRegisterBadge event={event} /><div className="detail-list"><div><Clock3 /><span><b>{formatDateTime(event.start_at)}</b><small>{event.duration_minutes} хвилин · час за Києвом</small></span></div><div><MapPin /><span><b>{eventVenueLabel(event.venues?.name, event.venue_part, Boolean(event.venues?.parent_venue_id))}</b></span></div><div><FileText /><span><b>{event.groups?.group_kind === "goalkeeper" ? "Завдання заняття" : "Навчальне завдання"}</b><small>{eventTaskLabel(event, "Не вибрано")}</small></span></div></div>{event.notes && <div className="text-block"><h3>Завдання тренера</h3><p>{event.notes}</p></div>}{event.organizational_need && <div className="text-block"><h3>Організаційні потреби</h3><p>{event.organizational_need}</p></div>}<EventMaterials client={client} eventId={event.id} taskId={event.task_id} secondaryTaskId={additionalEventTask(event)?.task_id} /></Modal>;
}

function EventEditor({ client, profile, groups, initialGroupId, event, isCreating, initialDate, venues, tasks, onClose, onCreateSimilar, onPersisted, onSaved, onAttendance }: { client: SupabaseClient; profile: Profile; groups: GroupSummary[]; initialGroupId: string; event?: EventItem; isCreating: boolean; initialDate?: string; venues: Venue[]; tasks: MethodologyTask[]; onClose: () => void; onCreateSimilar: (event: EventItem) => void; onPersisted: () => void; onSaved: (message?: string) => void; onAttendance: (event: EventItem) => void }) {
  const [persistedEvent, setPersistedEvent] = useState<EventItem | null>(!isCreating && event ? event : null);
  const creating = !persistedEvent;
  const [groupId, setGroupId] = useState(event?.group_id ?? initialGroupId);
  const group = groups.find((item) => item.id === groupId);
  const age = groupAge(group);
  const availableTasks = tasks.filter((task) => taskForGroup(task, group, "planning"));
  const savedTask = retainedEventTask(persistedEvent ?? undefined, group);
  const previousTaskOption = savedTask && savedTask.id !== null && !availableTasks.some((task) => task.id === savedTask.id) ? savedTask : null;
  const canEdit = Boolean(group) && (creating || profile.role === "admin" || persistedEvent?.coach_id === profile.id);
  const [removal, setRemoval] = useState<"delete" | "cancel" | null>(null);
  const [eventType, setEventType] = useState<EventItem["event_type"]>(event?.event_type ?? "training");
  const [date, setDate] = useState(isCreating && initialDate ? initialDate : event ? toKyivDateInput(event.start_at) : toKyivDateInput(new Date()));
  const [time, setTime] = useState(event ? toKyivTimeInput(event.start_at) : "17:00");
  const [duration, setDuration] = useState(() => durationInput(event?.duration_minutes ?? 75));
  const [venueId, setVenueId] = useState(
    event ? event.venue_id ?? "" : venues.find((venue) => !venue.parent_venue_id && !isAwayVenue(venue))?.id ?? "",
  );
  const [venuePart, setVenuePart] = useState<VenuePart>(normalizeVenuePart(event?.venue_part));
  const fixedVenueId = fixedTrainingVenue(group, eventType);
  const bookingVenueId = fixedVenueId ?? venueId;
  const bookingPart = fixedVenueId ? "whole" : venuePart;
  const [venueBlocked, setVenueBlocked] = useState(false);
  const [taskId, setTaskId] = useState(() => isCreating && group?.group_kind !== "goalkeeper" && !availableTasks.some((task) => task.id === event?.task_id) ? "" : event?.task_id ?? "");
  const [idempotencyKey, setIdempotencyKey] = useState(() => crypto.randomUUID());
  const initialExtra = additionalEventTask(event);
  const [secondaryTaskId, setSecondaryTaskId] = useState(() => isKidsGroup(group) && (!isCreating || availableTasks.some(task => task.id === initialExtra?.task_id)) ? initialExtra?.task_id ?? "" : "");
  const [showSecondTask, setShowSecondTask] = useState(Boolean(secondaryTaskId));
  const selectedSecondaryTask = availableTasks.find(task => task.id === secondaryTaskId);
  const retainedSecondary = additionalEventTask(persistedEvent);
  const retainedSecondaryText = Array.isArray(retainedSecondary?.methodology_tasks) ? retainedSecondary.methodology_tasks[0] : retainedSecondary?.methodology_tasks;
  const secondaryLabel = selectedSecondaryTask ? taskLabel(selectedSecondaryTask)
    : retainedSecondary?.task_id === secondaryTaskId && retainedSecondaryText
      ? taskLabel(retainedSecondaryText) : null;
  const [title, setTitle] = useState(event?.title ?? "");
  const customTask = savedTask?.id === null && !taskId;
  const selectedTask = availableTasks.find((task) => task.id === taskId);
  const selectedTaskLabel = selectedTask ? taskLabel(selectedTask) : previousTaskOption?.id === taskId ? previousTaskOption.label : null;
  const [notes, setNotes] = useState(event?.notes ?? "");
  const initialNeeds = parseOrganizationalNeeds(event?.organizational_need);
  const [selectedNeeds, setSelectedNeeds] = useState<OrganizationalNeedOption[]>(initialNeeds.selected);
  const [otherNeed, setOtherNeed] = useState(initialNeeds.other);
  const [comment, setComment] = useState(event?.coach_comment ?? "");
  const [needsSubstitute, setNeedsSubstitute] = useState(event?.needs_substitute ?? false);
  const [file, setFile] = useState<File | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const documentRequest = useRef<AbortController | null>(null);
  const [preparingDocument, setPreparingDocument] = useState(false);
  const [preparedDocument, setPreparedDocument] = useState<PreparedTrainingDocument | null>(null);
  const [documentUrl, setDocumentUrl] = useState<string | null>(null);
  const pendingUpload = useRef<{ file: File; asset: FileAsset } | null>(null);
  const [materialsRevision, setMaterialsRevision] = useState(0);
  const [usageCount, setUsageCount] = useState(0);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [draftReady, setDraftReady] = useState(false);
  const [draftState, setDraftState] = useState<DraftState>("idle");
  const saveNoticeRef = useRef<HTMLDivElement>(null);
  const isConflict = message?.startsWith("Конфлікт") ?? false;
  const [eventDraftKey] = useState(() => draftKey(profile.id, `event:${!isCreating && event ? event.id : `new:${(event?.group_id ?? initialGroupId) || "group"}:${initialDate ?? date}`}`));
  const [initialDraft] = useState<EventDraft>(() => ({ groupId, eventType, date, time, duration, venueId, venuePart, taskId, secondaryTaskId, idempotencyKey, title, notes, selectedNeeds, otherNeed, comment, needsSubstitute }));
  const currentDraft = useMemo<EventDraft>(() => ({ groupId, eventType, date, time, duration, venueId, venuePart, taskId, secondaryTaskId, idempotencyKey, title, notes, selectedNeeds, otherNeed, comment, needsSubstitute }), [groupId, comment, date, duration, eventType, needsSubstitute, notes, otherNeed, selectedNeeds, taskId, secondaryTaskId, idempotencyKey, time, title, venueId, venuePart]);
  const currentDraftSerialized = JSON.stringify(currentDraft);
  const initialDraftSerialized = JSON.stringify(initialDraft);

  const applyDraft = useCallback((value: EventDraft) => {
    if (creating && value.groupId !== undefined) setGroupId(groups.some((item) => item.id === value.groupId) ? value.groupId : "");
    setEventType(value.eventType);
    setDate(value.date);
    setTime(value.time);
    setDuration(durationInput(value.duration));
    setVenueId(value.venueId);
    setVenuePart(normalizeVenuePart(value.venuePart));
    setTaskId(value.taskId);
    setSecondaryTaskId(value.secondaryTaskId ?? "");
    if (creating && value.idempotencyKey) setIdempotencyKey(value.idempotencyKey);
    setShowSecondTask(Boolean(value.secondaryTaskId));
    setTitle(value.title);
    setNotes(value.notes);
    setSelectedNeeds(value.selectedNeeds);
    setOtherNeed(value.otherNeed);
    setComment(value.comment);
    setNeedsSubstitute(value.needsSubstitute);
  }, [groups, creating, setGroupId, setEventType, setDate, setTime, setDuration, setVenueId, setVenuePart, setTaskId, setTitle, setNotes, setSelectedNeeds, setOtherNeed, setComment, setNeedsSubstitute]);

  const restoredDraftKey = useRef<string | null>(null);
  useEffect(() => {
    if (restoredDraftKey.current === eventDraftKey) return;
    restoredDraftKey.current = eventDraftKey;
    const local = readDraft<EventDraft>(eventDraftKey);
    if (local && JSON.stringify(local.value) !== initialDraftSerialized) {
      applyDraft(local.value);
      setDraftState("restored");
    }
    setDraftReady(true);
  }, [applyDraft, eventDraftKey, initialDraftSerialized]);

  useEffect(() => {
    if (!draftReady) return;
    if (isCreating && persistedEvent) { clearDraft(eventDraftKey); setDraftState("idle"); return; }
    if (currentDraftSerialized === initialDraftSerialized) {
      clearDraft(eventDraftKey);
      setDraftState("idle");
      return;
    }
    setDraftState((state) => state === "restored" ? state : "saving");
    const timer = window.setTimeout(() => {
      if (writeDraft(eventDraftKey, profile.id, currentDraft)) setDraftState((state) => state === "restored" ? state : "saved");
    }, 400);
    return () => window.clearTimeout(timer);
  }, [currentDraft, currentDraftSerialized, draftReady, eventDraftKey, initialDraftSerialized, isCreating, persistedEvent, profile.id]);

  useEffect(() => {
    if (!message) return;
    const frame = window.requestAnimationFrame(() => {
      saveNoticeRef.current?.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [message]);

  useEffect(() => {
    if (!taskId || !group) { setUsageCount(0); return; }
    let active = true;
    void client.from("task_usage").select("usage_count").eq("group_id", group.id).eq("task_id", taskId).maybeSingle().then(({ data }) => { if (active) setUsageCount(data?.usage_count ?? 0); });
    return () => { active = false; };
  }, [client, group, taskId]);

  useEffect(() => () => { documentRequest.current?.abort(); }, []);
  useEffect(() => {
    if (!file) { setDocumentUrl(null); return; }
    const url = URL.createObjectURL(file);
    setDocumentUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  async function chooseFile(chosen: File | null) {
    documentRequest.current?.abort();
    const request = new AbortController();
    documentRequest.current = request;
    pendingUpload.current = null;
    setMessage(null); setFile(null); setPreparedDocument(null);
    if (!chosen) { setPreparingDocument(false); return; }
    setPreparingDocument(true);
    try {
      const prepared = await prepareTrainingDocument(chosen, { signal: request.signal });
      if (request.signal.aborted) return;
      setFile(prepared.file); setPreparedDocument(prepared);
    } catch (error) {
      if (request.signal.aborted) return;
      if (fileInputRef.current) fileInputRef.current.value = "";
      setMessage(trainingDocumentError(error));
    } finally { if (!request.signal.aborted) setPreparingDocument(false); }
  }

  async function attachSelectedDocument(target: EventItem) {
    if (!file || !group) return;
    const targetTask = tasks.find((task) => task.id === target.task_id);
    const contextAge = isKidsGroup(group) ? 7 : group.group_kind === "location" ? targetTask?.age_from ?? null : age;
    let asset = pendingUpload.current?.file === file ? pendingUpload.current.asset : null;
    if (!asset || asset.context_group_id !== group.id || asset.context_age !== contextAge) {
      asset = await uploadPrivateFile(client, file, { bucket: "task-documents", ownerId: profile.id, groupId: group.id, age: contextAge, contextType: "event_task_material" });
      pendingUpload.current = { file, asset };
    }
    await attachEventMaterial(client, target.id, group.group_kind === "goalkeeper" ? null : target.task_id ?? null, asset.id);
    pendingUpload.current = null;
    setFile(null); setPreparedDocument(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
    setMaterialsRevision((value) => value + 1);
  }

  const canAttachToSaved = Boolean(persistedEvent && canEdit && persistedEvent.event_type === "training"
    && eventType === "training" && persistedEvent.group_id === groupId && (persistedEvent.task_id ?? "") === taskId
    && (additionalEventTask(persistedEvent)?.task_id ?? "") === secondaryTaskId);

  async function attachDocument() {
    if (busy || preparingDocument || !file || !persistedEvent || !canAttachToSaved) return;
    setBusy(true); setMessage(null);
    try {
      await attachSelectedDocument(persistedEvent);
      setMessage("Документ прикріплено. Він доступний після оновлення сторінки та повторного входу.");
    } catch (error) {
      setMessage(`Документ не прикріплено. ${safeError(error)} Повторіть прикріплення.`);
    } finally { setBusy(false); }
  }

  async function persist() {
    if (busy || preparingDocument) return;
    const venue = venues.find((item) => item.id === bookingVenueId);
    const away = isAwayVenue(venue);
    const part = effectiveVenuePart(venue, bookingPart);
    if (venueBlocked && !away) { setMessage(await venueConflictMessage(client, bookingVenueId, combineKyivDateTime(date, time), durationMinutes(duration) ?? 60, part, persistedEvent?.id ?? null, "Конфлікт: обрана частина майданчика зайнята. Виберіть іншу частину або час.")); return; }
    if (eventType === "training" && customTask && !title.trim()) { setMessage("Вкажіть завдання заняття."); return; }
    if (!group || !canEdit) { setMessage("Виберіть призначену вам групу та перевірте право редагування події."); return; }
    if (eventType === "training" && group.group_kind !== "goalkeeper" && taskId && !selectedTaskLabel) { setMessage("Оберіть завдання з актуального переліку цієї групи або очистьте попередній вибір."); return; }
    if (eventType === "training" && isKidsGroup(group)) {
      if (!taskId && !customTask) { setMessage("Оберіть принаймні одне завдання для заняття Kids."); return; }
      if (secondaryTaskId && (!taskId || secondaryTaskId === taskId)) { setMessage("Оберіть два різні завдання."); return; }
      if (secondaryTaskId && !secondaryLabel) { setMessage("Друге завдання недоступне. Виберіть його з актуального переліку або приберіть."); return; }
    }
    const minutes = durationMinutes(duration);
    if (minutes == null) { setMessage("Вкажіть цілу тривалість від 15 до 360 хвилин."); return; }
    if (file && eventType === "training") {
      try { trainingDocumentType(file); } catch (error) { setMessage(trainingDocumentError(error)); return; }
      if (!taskId && group.group_kind !== "goalkeeper" && !customTask) { setMessage("Виберіть навчальне завдання для документа."); return; }
    }
    setBusy(true); setMessage(null);
    try {
      const nextStart = combineKyivDateTime(date, time);
      const rescheduled = !!persistedEvent && new Date(nextStart).getTime() !== new Date(persistedEvent.start_at).getTime();
      const organizationalNeed = supportsOrganizationalNeeds(eventType) ? serializeOrganizationalNeeds(selectedNeeds, otherNeed) : "";
      const eventTitle = eventType !== "training" ? event?.title ?? null
        : customTask ? title.trim() || null
        : savedTask?.id && savedTask.id === taskId ? persistedEvent?.title ?? null
        : selectedTaskLabel ?? (group.group_kind === "goalkeeper" ? title.trim() || event?.title || null : null);
      const payload = {
        group_id: group.id,
        event_type: eventType,
        start_at: nextStart,
        duration_minutes: minutes,
        venue_id: bookingVenueId || null,
        venue_part: part,
        task_id: eventType === "training" && taskId ? taskId : null,
        coach_id: profile.id,
        title: eventTitle,
        notes: notes || null,
        organizational_need: organizationalNeed || null,
        coach_comment: comment || null,
        needs_substitute: needsSubstitute,
        original_start_at: creating ? null : rescheduled ? persistedEvent?.original_start_at ?? persistedEvent?.start_at ?? null : persistedEvent?.original_start_at ?? null,
        is_rescheduled: creating ? false : rescheduled || persistedEvent?.is_rescheduled || false,
        updated_by: profile.id,
        ...(creating ? { created_by: profile.id, idempotency_key: idempotencyKey } : {}),
      };
      const nextSecondary = eventType === "training" && isKidsGroup(group) ? secondaryTaskId || null : null;
      const result = isKidsGroup(group)
        ? await saveKidsEvent(client, creating ? null : persistedEvent!.id, payload, nextSecondary, persistedEvent?.updated_at)
        : creating
          ? await client.from("events").insert(payload).select("id").single()
          : await client.from("events").update(payload).eq("id", persistedEvent!.id).select("id").single();
      if (result.error) {
        const fallback = kidsEventSaveError(result.error) ?? safeError(result.error, away ? "Подію не збережено." : "Подію не збережено. Перевірте конфлікти часу й поля.");
        setMessage(!away && result.error.code === "23P01" ? await venueConflictMessage(client, bookingVenueId, nextStart, minutes, part, persistedEvent?.id ?? null, fallback) : fallback);
        return;
      }
      const savedId = result.data.id as string;
      const savedEvent: EventItem = { ...persistedEvent, ...payload, id: savedId,
        updated_at: "updated_at" in result.data ? result.data.updated_at as string : persistedEvent?.updated_at,
        status: persistedEvent?.status ?? "scheduled", groups: group, venues: venue ?? null,
        methodology_tasks: eventType === "training" ? selectedTask ?? (savedTask?.id === taskId ? persistedEvent?.methodology_tasks : null) : null,
        event_additional_tasks: nextSecondary ? { task_id: nextSecondary, methodology_tasks: selectedSecondaryTask ?? retainedSecondary?.methodology_tasks ?? null } : null };
      setPersistedEvent(savedEvent);
      clearDraft(eventDraftKey);
      onPersisted();
      await client.from("operational_items").delete().eq("group_id", group.id).eq("item_type", "conflict").eq("status", "todo").eq("created_by", profile.id);
      const operational = [
        needsSubstitute ? { item_type: "coach_substitution", title: "Потрібна заміна тренера", comment: comment || null } : null,
        organizationalNeed ? { item_type: "organizational_need", title: "Організаційні потреби", comment: organizationalNeed } : null,
        comment ? { item_type: "comment", title: "Коментар тренера", comment } : null,
      ].filter(Boolean).map((item) => ({ ...item, group_id: group.id, event_id: savedId, status: "todo", due_at: nextStart, created_by: profile.id, dedupe_key: `${savedId}:${(item as { item_type: string }).item_type}` }));
      if (operational.length) await client.from("operational_items").upsert(operational, { onConflict: "dedupe_key" });
      if (!creating) {
        const activeTypes = new Set(operational.map((item) => (item as { item_type: string }).item_type));
        for (const itemType of ["coach_substitution", "organizational_need", "comment"] as const) {
          if (!activeTypes.has(itemType)) await client.from("operational_items").delete().eq("event_id", savedId).eq("item_type", itemType).eq("status", "todo").eq("created_by", profile.id);
        }
      }
      if (eventType === "training" && file) {
        try {
          await attachSelectedDocument(savedEvent);
        } catch (uploadError) {
          setMessage(`Подію збережено, але документ не прикріплено. ${safeError(uploadError)} Натисніть «Прикріпити документ», щоб повторити спробу.`);
          return;
        }
      }
      clearDraft(eventDraftKey);
      setDraftState("idle");
      onSaved(eventType === "training" && file ? "Подію та документ збережено." : undefined);
    } catch (error) {
      setMessage(`Не вдалося завершити збереження. ${safeError(error)} Повторіть спробу.`);
    } finally { setBusy(false); }
  }

  function save(eventForm: FormEvent) {
    eventForm.preventDefault();
    void persist();
  }

  async function requestRemoval() {
    if (!persistedEvent || !canEdit || busy) return;
    setBusy(true); setMessage(null);
    try {
      const result = await client.from("attendance_sessions").select("id").eq("event_id", persistedEvent.id).maybeSingle();
      if (result.error) throw result.error;
      setRemoval(result.data ? "cancel" : "delete");
    } catch { setMessage("Не вдалося перевірити подію. Нічого не видалено; повторіть спробу."); }
    finally { setBusy(false); }
  }

  async function remove() {
    if (!persistedEvent || !group || !canEdit || !removal || busy) return;
    setBusy(true); setMessage(null);
    try {
      const query = removal === "cancel"
        ? client.from("events").update({ status: "cancelled", updated_by: profile.id })
        : client.from("events").delete();
      const result = await query.eq("id", persistedEvent.id).eq("group_id", persistedEvent.group_id).select("id").single();
      if (result.error) {
        setRemoval(null);
        setMessage(result.error.code === "23503"
          ? "Для події вже збережено присутність. Натисніть «Прибрати з календаря» повторно, щоб підтвердити скасування зі збереженням історії."
          : "Подію не прибрано. Оновіть календар і перевірте, чи це ваша подія та чи маєте ви доступ до групи.");
        return;
      }
      if (result.data?.id !== persistedEvent.id) throw new Error("Event change was not confirmed");
      clearDraft(eventDraftKey);
      onSaved(removal === "cancel" ? "Подію скасовано. Присутність та історія збережені." : "Подію видалено.");
    } catch { setMessage("Подію не прибрано. Перевірте з’єднання й повторіть спробу."); }
    finally { setBusy(false); }
  }

  if (removal && persistedEvent) return <Modal title={removal === "cancel" ? "Скасувати подію?" : "Видалити подію?"} onClose={() => !busy && setRemoval(null)} footer={<><button type="button" className="secondary-action" disabled={busy} onClick={() => setRemoval(null)}>Залишити подію</button><button type="button" className="danger-action" disabled={busy} onClick={() => void remove()}>{busy ? "Виконується…" : removal === "cancel" ? "Підтвердити скасування" : "Підтвердити видалення"}</button></>}>
    <p><b>{group ? groupCode(group) : "Група"} · {EVENT_LABELS[persistedEvent.event_type]}</b><br />{formatDateTime(persistedEvent.start_at)}</p>
    <p>{removal === "cancel" ? "Подія зникне з активного календаря. Збережена присутність, матеріали та історія залишаться в застосунку." : "Подію буде видалено з календаря. Цю дію не можна скасувати."}</p>
    {message && <StatusMessage kind="error">{message}</StatusMessage>}
  </Modal>;

  const footer = <>
    {message && <div ref={saveNoticeRef} className="event-editor-feedback" tabIndex={-1}><StatusMessage kind={message.startsWith("Документ прикріплено.") ? "success" : isConflict ? "error" : "warning"}>{message}</StatusMessage></div>}
    <button type="button" className="secondary-action" disabled={busy} onClick={onClose}>{creating ? "Скасувати" : "Закрити вікно"}</button>
    {persistedEvent && !creating && <button type="button" className="danger-action" onClick={() => void requestRemoval()} disabled={busy || !canEdit}><Trash2 size={17} />Прибрати з календаря</button>}
    {persistedEvent && !creating && <button type="button" className="secondary-action" onClick={() => onCreateSimilar(persistedEvent)} disabled={busy}><Repeat2 size={17} />Створити подібне</button>}
    <button form="event-form" className="primary-action" disabled={busy || preparingDocument || !canEdit}>{preparingDocument ? "Стискання документа…" : busy ? "Збереження…" : creating ? "Створити подію" : "Зберегти зміни"}</button>
  </>;
  return <Modal title={persistedEvent && !creating ? `Редагування · ${group ? groupCode(group) : ""}` : `Нова подія · ${group ? groupCode(group) : ""}`} onClose={() => { if (!busy) onClose(); }} wide footer={footer}><form id="event-form" className="event-editor-form" onSubmit={save}><div className="span-2"><DraftStatus state={draftState} onClear={draftState !== "idle" ? () => { clearDraft(eventDraftKey); applyDraft(initialDraft); setDraftState("idle"); } : undefined} /></div>{!creating && !canEdit && <StatusMessage kind="warning">Редагувати та прибирати цю подію може її тренер або адміністратор.</StatusMessage>}<fieldset className="form-grid event-editor-fields" disabled={busy || preparingDocument || (!creating && !canEdit)}>{creating && <label className="span-2"><span>Група події</span><select value={groupId} required onChange={(e) => { setGroupId(e.target.value); setTaskId(""); setSecondaryTaskId(""); setShowSecondTask(false); setTitle(""); void chooseFile(null); }}><option value="" disabled>Виберіть групу</option>{groups.map((item) => <option value={item.id} key={item.id}>{groupCode(item)}</option>)}</select></label>}<label><span>Тип події</span><select value={eventType} onChange={(e) => setEventType(e.target.value as EventItem["event_type"])}>{Object.entries(EVENT_LABELS).map(([value, label]) => <option value={value} key={value}>{label}</option>)}</select></label><label><span>Дата</span><input type="date" value={date} onChange={(e) => setDate(e.target.value)} required /></label><label><span>Час (Київ)</span><input type="time" value={time} onChange={(e) => setTime(e.target.value)} required /></label><label><span>Тривалість, хв</span><input type="text" inputMode="numeric" pattern="[0-9]+" value={duration} onChange={(e) => { if (/^\d*$/.test(e.target.value)) setDuration(durationInput(e.target.value)); }} onBlur={() => setDuration(durationInput(duration))} aria-label="Тривалість у хвилинах" required /><small className="field-hint">Цілі хвилини, від 15 до 360.</small></label><VenueBookingSelector client={client} venues={venues} venueId={bookingVenueId} part={bookingPart} locked={Boolean(fixedVenueId)} startAt={date && time ? combineKyivDateTime(date, time) : null} minutes={durationMinutes(duration)} excludeEventId={!creating ? persistedEvent?.id : null} checkAvailability={creating || persistedEvent?.status === "scheduled"} onVenueChange={(id) => { setVenueId(id); setVenuePart("whole"); }} onPartChange={setVenuePart} onBlockedChange={setVenueBlocked} />{eventType === "training" && <><label className="span-2"><span>Навчальне завдання</span><select aria-label="Навчальне завдання" value={taskId} onChange={(e) => setTaskId(e.target.value)}><option value="">{savedTask?.id === null ? "Залишити збережене завдання" : "Не вибрано"}</option>{previousTaskOption && <option value={previousTaskOption.id}>{previousTaskOption.label} (раніше вибране)</option>}{group?.group_kind !== "goalkeeper" && taskId && !selectedTaskLabel && <option value={taskId} disabled>Попереднє завдання недоступне</option>}{availableTasks.filter(task => !isKidsGroup(group) || task.id !== secondaryTaskId).map((task) => <option key={task.id} value={task.id}>{taskLabel(task)}</option>)}</select>{selectedTaskLabel && <p className="task-selection-text">{selectedTaskLabel}</p>}{group && group.group_kind !== "goalkeeper" && !availableTasks.length && !previousTaskOption && <small className="field-hint">Готових навчальних завдань для цієї групи немає.</small>}{taskId && <small className="field-hint">Ця команда вже використовувала завдання {usageCount} разів.</small>}{isKidsGroup(group) && <small className="field-hint">Можна обрати одне або два різні завдання.</small>}</label>{isKidsGroup(group) && (showSecondTask ? <label className="span-2"><span>Друге навчальне завдання (необов’язково)</span><select aria-label="Друге навчальне завдання" value={secondaryTaskId} onChange={e => setSecondaryTaskId(e.target.value)}><option value="">Не додавати друге завдання</option>{retainedSecondary && secondaryTaskId === retainedSecondary.task_id && !availableTasks.some(task => task.id === secondaryTaskId) && <option value={secondaryTaskId}>{secondaryLabel || "Раніше вибране завдання"}</option>}{availableTasks.filter(task => task.id !== taskId).map(task => <option key={task.id} value={task.id}>{taskLabel(task)}</option>)}</select>{secondaryLabel && <p className="task-selection-text">{secondaryLabel}</p>}<button type="button" className="text-action" onClick={() => { setSecondaryTaskId(""); setShowSecondTask(false); }}>Прибрати друге завдання</button></label> : <div className="span-2"><button type="button" className="secondary-action" disabled={!taskId} onClick={() => setShowSecondTask(true)}>Додати друге завдання</button></div>)}{customTask && <label className="span-2"><span>Збережене завдання заняття</span><input value={title} onChange={(e) => setTitle(e.target.value)} required /></label>}<label className="span-2"><span>Документ із вправами</span><input ref={fileInputRef} type="file" accept={TRAINING_DOCUMENT_ACCEPT} disabled={!customTask && !taskId && group?.group_kind !== "goalkeeper"} onChange={(e) => void chooseFile(e.target.files?.[0] ?? null)} /><small className="field-hint">PDF, Word (.docx), JPG, PNG або WebP · до 1 МБ після автоматичного стискання.</small>{preparingDocument && <small className="field-hint" role="status">Спробуємо стиснути документ. Зачекайте…</small>}{preparedDocument && <small className="field-hint" role="status">{preparedDocument.file.size < preparedDocument.originalSize ? `Стиснуто: ${trainingDocumentSize(preparedDocument.originalSize)} → ${trainingDocumentSize(preparedDocument.file.size)}.` : `Стискання перевірено: ${trainingDocumentSize(preparedDocument.file.size)}. Менший оригінал залишено.`} {preparedDocument.note}</small>}{documentUrl && <a href={documentUrl} target="_blank" rel="noopener noreferrer" className="field-hint">Переглянути файл перед прикріпленням</a>}{!customTask && !taskId && group?.group_kind !== "goalkeeper" && <small className="field-hint">Спочатку виберіть навчальне завдання.</small>}{file && <small className="field-hint" role="status">Вибрано «{file.name}». Документ ще не прикріплено. {canAttachToSaved ? "Натисніть «Прикріпити документ» або «Зберегти зміни»." : creating ? "Натисніть «Створити подію», щоб зберегти заняття разом із документом." : "Збережіть зміни заняття разом із документом."}</small>}</label>{persistedEvent && <div className="span-2"><button type="button" className="secondary-action" disabled={busy || !file || !canAttachToSaved} onClick={() => void attachDocument()}>Прикріпити документ</button></div>}{persistedEvent && <EventMaterials client={client} eventId={persistedEvent.id} taskId={persistedEvent.task_id} secondaryTaskId={additionalEventTask(persistedEvent)?.task_id} revision={materialsRevision} />}</>}<label className="span-2"><span>Завдання тренера</span><textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={3} /></label>{supportsOrganizationalNeeds(eventType) && <fieldset className="span-2 organizational-needs"><legend>Організаційні потреби</legend><p>Позначте все, що потрібно підготувати для цієї події.</p><div className="checkbox-grid">{ORGANIZATIONAL_NEED_OPTIONS.map((option) => <label className="check-field" key={option}><input type="checkbox" checked={selectedNeeds.includes(option)} onChange={(input) => setSelectedNeeds((current) => input.target.checked ? [...current, option] : current.filter((item) => item !== option))} /><span>{option}</span></label>)}</div>{selectedNeeds.includes("Інше") && <label className="other-need"><span>Уточніть іншу потребу</span><input value={otherNeed} onChange={(input) => setOtherNeed(input.target.value)} required /></label>}</fieldset>}
          <label className="span-2">
            <span id="coach-event-comment-label">Коментар для адміністратора</span>
            <textarea
              aria-labelledby="coach-event-comment-label"
              aria-describedby="coach-event-comment-hint"
              value={comment}
              onChange={(e) => setComment(e.target.value)}
              rows={2}
            />
            <small className="field-hint" id="coach-event-comment-hint">
              Необов’язково. Коментар з’явиться в «Загальному звіті» адміністратора.
            </small>
          </label>
          <label className="check-field span-2"><input type="checkbox" checked={needsSubstitute} onChange={(e) => setNeedsSubstitute(e.target.checked)} /><span>Потрібна заміна тренера</span></label></fieldset>{persistedEvent && !creating && <div className="span-2 event-tracking-actions"><TrainingRegisterBadge event={persistedEvent} /><button type="button" className="primary-action" onClick={() => onAttendance(persistedEvent)}><Users size={18} />{registerActionLabel(persistedEvent)}</button></div>}</form></Modal>;
}

function AttendanceModal({ client, profile, event, onClose, onSaved }: { client: SupabaseClient; profile: Profile; event: EventItem; onClose: () => void; onSaved: (attendanceSynced: boolean) => void }) {
  const [players, setPlayers] = useState<Array<{ id: string; full_name: string }>>([]);
  const [records, setRecords] = useState<Record<string, "present" | "absent">>({});
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void Promise.all([
      client.rpc("event_player_roster", { p_event_id: event.id }),
      client.from("attendance_sessions").select("id, attendance_records(player_id, status)").eq("event_id", event.id).maybeSingle(),
    ]).then(([playerResult, sessionResult]) => {
      if (!active) return;
      const list = ((playerResult.data ?? []) as Array<{ id: string; full_name: string; historical?: boolean }>).filter((row) => !row.historical);
      const existing = ((sessionResult.data as unknown as { attendance_records?: Array<{ player_id: string; status: "present" | "absent" }> } | null)?.attendance_records ?? []);
      const initial: Record<string, "present" | "absent"> = {};
      for (const player of list) {
        initial[player.id] = existing.find((item) => item.player_id === player.id)?.status ?? "present";
      }
      setPlayers(list);
      setRecords(initial);
      if (playerResult.error || sessionResult.error) {
        setLoadFailed(true);
        setMessage("Склад або попередні відмітки не завантажено. Закрийте вікно і повторіть спробу.");
      }
      setLoading(false);
    });
    return () => { active = false; };
  }, [client, event.group_id, event.id]);

  function markAllPresent() {
    setRecords(Object.fromEntries(players.map((player) => [player.id, "present"])));
  }

  async function save() {
    if (loadFailed || loading) return;
    setBusy(true);
    setMessage(null);
    const item: AttendanceQueueItem = {
      idempotencyKey: crypto.randomUUID(),
      eventId: event.id,
      completedBy: profile.id,
      createdAt: new Date().toISOString(),
      records: players.map((player) => ({
        player_id: player.id,
        status: records[player.id] ?? "present",
        note: "",
      })),
    };
    if (!navigator.onLine) {
      try {
        await enqueueAttendance(item);
        setMessage("Збережено офлайн. Дані синхронізуються після відновлення мережі.");
        window.setTimeout(() => onSaved(false), 800);
      } catch {
        setMessage("Не вдалося створити офлайн-чергу. Не закривайте вікно та повторіть після відновлення мережі.");
      }
      setBusy(false);
      return;
    }
    try {
      await persistAttendance(client, item);
      setBusy(false);
      onSaved(true);
    } catch {
      try {
        await enqueueAttendance(item);
        setMessage("Сервер недоступний. Присутність безпечно додано до черги синхронізації.");
        window.setTimeout(() => onSaved(false), 1000);
      } catch {
        setMessage("Сервер і офлайн-черга недоступні. Дані залишилися на екрані — повторіть збереження після відновлення мережі.");
      }
      setBusy(false);
    }
  }

  const presentCount = Object.values(records).filter((status) => status === "present").length;
  const absentCount = Math.max(0, players.length - presentCount);

  return <Modal title={`Присутність · ${groupCode(event.groups)}`} onClose={onClose} wide footer={<><button className="secondary-action" type="button" onClick={onClose}>Скасувати</button><button className="primary-action" type="button" onClick={() => void save()} disabled={busy || loading || loadFailed}>{busy ? "Збереження…" : "Зберегти присутність"}</button></>}>
    {loading ? <LoadingState /> : players.length ? <div className="attendance-list">
      <div className="attendance-help">
        <div><b>Відмітьте кожного гравця</b><p>Присутність можна зберегти до початку, на початку або після події.</p></div>
        <div className="attendance-summary"><Pill tone="teal">{presentCount} присутні</Pill><Pill tone={absentCount ? "warning" : "neutral"}>{absentCount} відсутні</Pill></div>
        <button className="secondary-action small" type="button" onClick={markAllPresent}><Check size={16} />Усі присутні</button>
      </div>
      {players.map((player) => {
        const status = records[player.id] ?? "present";
        return <article className={`attendance-row ${status}`} key={player.id}>
          <div className="attendance-player-name"><b>{player.full_name}</b><small>{status === "present" ? "Присутній" : "Відсутній"}</small></div>
          <div className="attendance-status-choice" role="group" aria-label={`Присутність · ${player.full_name}`}>
            <button type="button" className={status === "present" ? "selected present" : ""} aria-pressed={status === "present"} onClick={() => setRecords((value) => ({ ...value, [player.id]: "present" }))}><Check size={16} />Присутній</button>
            <button type="button" className={status === "absent" ? "selected absent" : ""} aria-pressed={status === "absent"} onClick={() => setRecords((value) => ({ ...value, [player.id]: "absent" }))}>Відсутній</button>
          </div>
        </article>;
      })}
    </div> : <EmptyState title="У команді немає активних гравців" />}
    {message && <StatusMessage kind="warning">{message}</StatusMessage>}
  </Modal>;
}
