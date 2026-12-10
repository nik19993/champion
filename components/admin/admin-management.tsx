"use client";

import { useWorkspaceRefresh } from "@/lib/browser/use-automatic-refresh";
import { isAwayVenue, normalizeVenuePart, VENUE_SELECT, venueSupportsHalves, type VenuePart } from "@/lib/domain/venue-booking";
import { safeError } from "@/lib/domain/format";

import { groupCode } from "@/lib/domain/seasons";

import type { SupabaseClient } from "@supabase/supabase-js";
import { ChevronDown, Copy, KeyRound, MapPinned, Pencil, RefreshCw, Trash2, Users } from "lucide-react";
import { FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { AssignmentRequestError, loadCoachUsers, saveCoachAssignment } from "@/lib/supabase/admin-coach-assignment";
import { Accordion, LoadingState, Modal, Pill, StatusMessage, WorkspaceHeader } from "@/components/common/workspace-ui";
import { SaveStateLabel, UndoLastChange, type SaveState } from "@/components/common/save-feedback";
import { EvaluationManagement } from "@/components/admin/evaluation-management";
import { InventoryManagement } from "@/components/admin/inventory-management";
import { MethodologyManagement } from "@/components/admin/admin-management-methodology";
import { MonthlyStarManagement } from "@/components/admin/monthly-star-management";
import { RecoveryCodeManagement } from "@/components/auth/recovery-code-management";
import { AnnouncementManagement } from "@/components/admin/announcement-management";
import { GroupAssignmentPicker } from "@/components/common/group-assignment-picker";
import { GroupCreation } from "@/components/admin/group-creation";
import type { GroupSummary, Profile, Venue } from "@/lib/domain/types";

interface Props { client: SupabaseClient; profile: Profile; groups: GroupSummary[]; onGroupCreated: (group: GroupSummary) => void; onMfaRequired?: () => void; }
type Section = "security" | "announcements" | "users" | "monthly-star" | "inventory" | "venues" | "evaluation" | "program" | "structure" | "terms" | "materials" | "imports";

export function AdminManagement({ client, profile, groups, onGroupCreated, onMfaRequired }: Props) {
  const [open, setOpen] = useState<Section | null>(null);
  const toggle = (value: Section) => setOpen((current) => current === value ? null : value);
  return <div className="workspace-stack"><WorkspaceHeader eyebrow="Системні налаштування" title="Керування" description="Розділи згортаються, щоб потрібна дія завжди залишалась поруч" /><div className="accordion-list"><Accordion priority="1" title="Оголошення тренерам" open={open === "announcements"} onToggle={() => toggle("announcements")}><AnnouncementManagement client={client} profile={profile} groups={groups} /></Accordion><Accordion priority="2" title="Користувачі й паролі" open={open === "users"} onToggle={() => toggle("users")}><UserManagement client={client} groups={groups} onGroupCreated={onGroupCreated} onMfaRequired={onMfaRequired} /></Accordion><Accordion priority="3" title="Зірка місяця" open={open === "monthly-star"} onToggle={() => toggle("monthly-star")}><MonthlyStarManagement client={client} profile={profile} groups={groups} /></Accordion><Accordion title="Інвентар" open={open === "inventory"} onToggle={() => toggle("inventory")}><InventoryManagement client={client} profile={profile} groups={groups} /></Accordion><Accordion title="Поля й майданчики" open={open === "venues"} onToggle={() => toggle("venues")}><VenueManagement client={client} profile={profile} /></Accordion><Accordion title="Тестування й оцінювання" open={open === "evaluation"} onToggle={() => toggle("evaluation")}><EvaluationManagement client={client} profile={profile} /></Accordion><MethodologyManagement client={client} profile={profile} groups={groups} open={open === "security" ? null : open} onOpen={toggle} /><Accordion title="Захист і відновлення доступу" open={open === "security"} onToggle={() => toggle("security")}><RecoveryCodeManagement client={client} /></Accordion></div></div>;
}

interface UserRow extends Profile { coach_group_assignments?: Array<{ group_id: string; is_active: boolean }>; }

const TEMPORARY_PASSWORD_LENGTH = 16;
const PASSWORD_CHARACTERS = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%";

function secureRandomIndex(max: number) {
  const values = new Uint32Array(1);
  window.crypto.getRandomValues(values);
  return values[0] % max;
}

function generateTemporaryPassword() {
  const characters = ["ABCDEFGHJKLMNPQRSTUVWXYZ", "abcdefghijkmnopqrstuvwxyz", "23456789", "!@#$%"]
    .map((set) => set[secureRandomIndex(set.length)]);
  while (characters.length < TEMPORARY_PASSWORD_LENGTH) {
    characters.push(PASSWORD_CHARACTERS[secureRandomIndex(PASSWORD_CHARACTERS.length)]);
  }
  for (let index = characters.length - 1; index > 0; index -= 1) {
    const target = secureRandomIndex(index + 1);
    [characters[index], characters[target]] = [characters[target], characters[index]];
  }
  return characters.join("");
}

function isStrongTemporaryPassword(password: string) {
  return password.length >= 12
    && /[a-z]/.test(password)
    && /[A-Z]/.test(password)
    && /\d/.test(password)
    && /[^A-Za-z0-9]/.test(password);
}


function adminUserError(error: unknown, fallback: string) {
  const code = error instanceof Error ? error.message : error && typeof error === "object" && "message" in error ? String(error.message) : String(error ?? "");
  if (code.includes("ASSIGNMENT_STATUS_UNKNOWN")) return "Сервер міг уже зберегти призначення, але відповідь не підтверджено. Натисніть «Перевірити стан» або повторіть цю саму дію. Перезавантажувати сторінку не потрібно.";
  if (code.includes("ASSIGNMENT_TIMEOUT")) return "Перевірка сесії триває надто довго. Спробуйте ще раз. Запит на зміну призначення не надіслано.";
  if (code.includes("MFA_REQUIRED")) return "Потрібна повторна двоетапна перевірка адміністратора. Після підтвердження ви повернетеся до цього розділу.";
  if (code.includes("EMAIL_EXISTS") || /already registered|already exists|email.*used/i.test(code)) return "Користувач із такою електронною адресою вже існує.";
  if (code.includes("PASSWORD_POLICY") || /weak.password|password.*character|password.*symbol/i.test(code)) return "Тимчасовий пароль має містити щонайменше 12 символів, велику й малу літери, цифру та спеціальний знак. Скористайтеся кнопкою «Згенерувати».";
  if (code.includes("INVALID_INPUT")) return "Перевірте обов’язкові поля, електронну адресу та тимчасовий пароль.";
  if (code.includes("COACH_GROUP_LIMIT_REACHED")) return "У групі вже двоє тренерів. Спочатку зніміть одне з призначень.";
  if (code.includes("COACH_NOT_AVAILABLE")) return "Для призначення групи тренер повинен мати активний профіль.";
  if (code.includes("GROUP_NOT_AVAILABLE")) return "Група недоступна. Оновіть список груп і повторіть дію.";
  if (code.includes("GROUP_ASSIGNMENT_FAILED")) return "Користувача не створено, тому що вибрану групу не вдалося призначити. Оновіть групи та повторіть дію.";
  if (code.includes("PROFILE_UPDATE_FAILED")) return "Користувача не створено через помилку профілю. Повторіть дію після оновлення сторінки.";
  if (code.includes("CONFIRMATION_NAME_MISMATCH")) return "Видалення не підтверджено: введене ПІБ не збігається з профілем тренера.";
  if (code.includes("ONLY_COACH_CAN_BE_DELETED") || code.includes("CANNOT_DELETE_SELF")) return "Цю дію можна застосувати лише до профілю тренера, а не до адміністратора.";
  if (code.includes("AUTH_BLOCK_FAILED")) return "Не вдалося негайно заблокувати вхід тренера. Дані не змінено; повторіть дію.";
  if (code.includes("DELETE_FINALIZATION_FAILED")) return "Видалення не завершено. Доступ тренера відновлено, дані не приховано; повторіть дію.";
  if (code.includes("AUTH_DELETE_PENDING")) return "Доступ тренера вже заблоковано й профіль закрито, але видалення Auth-акаунта потребує повторної серверної перевірки.";
  if (code.includes("SERVER_CONFIG")) return "Захищена функція не має серверного ключа Supabase. Потрібне повторне розгортання конфігурації.";
  if (code.includes("FORBIDDEN")) return "Ця дія доступна лише активному адміністратору після MFA.";
  if (code.includes("UNAUTHORIZED")) return "Сеанс завершився. Увійдіть знову й повторіть дію.";
  return fallback;
}

function UserManagement({ client, groups, onGroupCreated, onMfaRequired }: { client: SupabaseClient; groups: GroupSummary[]; onGroupCreated: (group: GroupSummary) => void; onMfaRequired?: () => void }) {
  const [users, setUsers] = useState<UserRow[]>([]);
  const [expandedUserId, setExpandedUserId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [savingAssignment, setSavingAssignment] = useState(false);
  const assignmentPending = useRef(false);
  const usersRequest = useRef(0);
  const [usersLoadFailed, setUsersLoadFailed] = useState(false);
  const [assignmentFeedback, setAssignmentFeedback] = useState<{ userId: string; kind: "success" | "error" | "warning"; text: string } | null>(null);
  const [pendingDelete, setPendingDelete] = useState<UserRow | null>(null);
  const [message, setMessage] = useState<{ kind: "success" | "error" | "warning"; text: string } | null>(null);
  const [createdCredentials, setCreatedCredentials] = useState<{ email: string; password: string } | null>(null);
  const [form, setForm] = useState({ last_name: "", first_name: "", middle_name: "", email: "", role: "coach" as "coach" | "admin", password: "", group_ids: [] as string[] });
  const load = useCallback(async (showLoading = true) => {
    const ticket = ++usersRequest.current;
    setUsersLoadFailed(false);
    if (showLoading) setLoading(true);
    try {
      const rows = await loadCoachUsers(client);
      if (ticket !== usersRequest.current) return false;
      setUsers(rows as unknown as UserRow[]);
      return true;
    } catch {
      if (ticket === usersRequest.current) { setUsersLoadFailed(true); setMessage({ kind: "error", text: "Список користувачів не оновлено. Перевірте з’єднання та повторіть спробу." }); }
      return false;
    } finally { if (ticket === usersRequest.current) setLoading(false); }
  }, [client]);

  useEffect(() => { void load(); }, [load]);
  const refresh = useCallback(async () => { await load(false); }, [load]);
  useWorkspaceRefresh(refresh, !loading && !busy && !savingAssignment && !expandedUserId && !pendingDelete);
  useEffect(() => { setForm((current) => current.password ? current : { ...current, password: generateTemporaryPassword() }); }, []);

  async function refreshProtectedSession() {
    const refreshed = await client.auth.refreshSession();
    if (refreshed.error) throw new Error("UNAUTHORIZED");
    const assurance = await client.auth.mfa.getAuthenticatorAssuranceLevel();
    if (assurance.error || assurance.data?.currentLevel !== "aal2") {
      onMfaRequired?.();
      throw new Error("MFA_REQUIRED");
    }
  }

  async function invoke(body: Record<string, unknown>) {
    await refreshProtectedSession();
    const result = await client.functions.invoke("admin-users", { body });
    const payload = result.data as { error?: string; message?: string } | null;
    if (result.error) {
      let code = payload?.error;
      const context = (result.error as { context?: Response }).context;
      if (!code && context) {
        const responsePayload = await context.clone().json().catch(() => null) as { error?: string } | null;
        code = responsePayload?.error;
      }
      throw new Error(code ?? result.error.message);
    }
    if (payload?.error) throw new Error(payload.error);
    return payload;
  }

  async function copyPassword(password: string) {
    try {
      await navigator.clipboard.writeText(password);
      setMessage({ kind: "success", text: "Тимчасовий пароль скопійовано." });
    } catch {
      setMessage({ kind: "warning", text: "Автоматичне копіювання недоступне. Виділіть пароль і скопіюйте його вручну." });
    }
  }

  async function create(event: FormEvent) {
    event.preventDefault();
    setMessage(null);
    setCreatedCredentials(null);
    if (!isStrongTemporaryPassword(form.password)) {
      setMessage({ kind: "error", text: adminUserError(new Error("PASSWORD_POLICY"), "Тимчасовий пароль не відповідає вимогам.") });
      return;
    }
    const credentials = { email: form.email.trim().toLowerCase(), password: form.password };
    setBusy(true);
    try {
      await invoke({ action: "create", ...form });
      setCreatedCredentials(credentials);
      setMessage({ kind: "success", text: "Користувача створено й вибрані групи призначено. Скопіюйте тимчасовий пароль для першого входу." });
      setForm({ last_name: "", first_name: "", middle_name: "", email: "", role: "coach", password: generateTemporaryPassword(), group_ids: [] });
      await load();
    } catch (error) {
      setMessage({ kind: "error", text: adminUserError(error, "Користувача не створено. Оновіть захищену сесію та повторіть дію.") });
    } finally {
      setBusy(false);
    }
  }

  async function setAccess(user: UserRow, enabled: boolean) { setMessage(null); try { await invoke({ action: "access", user_id: user.id, enabled }); setUsers((rows) => rows.map((row) => row.id === user.id ? { ...row, status: enabled ? "active" : "suspended" } : row)); } catch (error) { setMessage({ kind: "error", text: adminUserError(error, "Стан доступу не змінено.") }); } }
  async function resetPassword(user: UserRow) { const password = window.prompt(`Новий тимчасовий пароль для ${user.full_name} (щонайменше 12 символів, великі й малі літери, цифра та спеціальний знак):`, generateTemporaryPassword()); if (!password) return; if (!isStrongTemporaryPassword(password)) { setMessage({ kind: "error", text: adminUserError(new Error("PASSWORD_POLICY"), "Пароль не скинуто.") }); return; } try { await invoke({ action: "reset_password", user_id: user.id, password }); setCreatedCredentials({ email: user.email ?? "", password }); setMessage({ kind: "success", text: "Новий тимчасовий пароль встановлено. Скопіюйте й передайте його користувачу." }); } catch (error) { setMessage({ kind: "error", text: adminUserError(error, "Пароль не скинуто.") }); } }
  async function updateGroup(user: UserRow, groupId: string, assigned: boolean) {
    if (busy || assignmentPending.current) return;
    assignmentPending.current = true;
    usersRequest.current++;
    setSavingAssignment(true);
    setMessage(null);
    setAssignmentFeedback({ userId: user.id, kind: "warning", text: "Зберігаємо призначення…" });
    try {
      const result = await saveCoachAssignment(client, user.id, groupId, assigned);
      setUsers((rows) => rows.map((row) => {
        if (row.id !== user.id) return row;
        const remaining = (row.coach_group_assignments ?? []).filter((item) => item.group_id !== groupId);
        return { ...row, coach_group_assignments: assigned ? [...remaining, { group_id: groupId, is_active: true }] : remaining };
      }));
      setAssignmentFeedback({ userId: user.id, kind: "success", text: result.confirmedAfterRetry ? "Призначення збережено. Стан додатково перевірено на сервері." : assigned ? "Групу призначено тренеру." : "Призначення тренера знято." });
    } catch (error) {
      if (error instanceof AssignmentRequestError && error.code === "MFA_REQUIRED") onMfaRequired?.();
      setAssignmentFeedback({ userId: user.id, kind: error instanceof AssignmentRequestError && error.code === "ASSIGNMENT_STATUS_UNKNOWN" ? "warning" : "error", text: adminUserError(error, "Призначення не підтверджено. Перевірте стан і повторіть дію.") });
    } finally {
      assignmentPending.current = false;
      setSavingAssignment(false);
    }
  }

  async function verifyAssignments(user: UserRow) {
    if (busy || assignmentPending.current) return;
    assignmentPending.current = true;
    setSavingAssignment(true);
    setAssignmentFeedback({ userId: user.id, kind: "warning", text: "Перевіряємо призначення…" });
    try {
      const loaded = await load(false);
      setAssignmentFeedback({ userId: user.id, kind: loaded ? "success" : "error", text: loaded ? "Актуальні призначення завантажено із сервера." : "Не вдалося перевірити призначення. Перевірте з’єднання та повторіть спробу." });
    } finally { assignmentPending.current = false; setSavingAssignment(false); }
  }

  async function deleteCoach(user: UserRow, confirmationName: string, reason: string) {
    setBusy(true);
    setMessage(null);
    try {
      await invoke({ action: "delete", user_id: user.id, confirmation_name: confirmationName, reason });
      setPendingDelete(null);
      setExpandedUserId(null);
      await load();
      setMessage({ kind: "success", text: `Тренера ${user.full_name} видалено. Історичні дані збережено, майбутні події передано на перепризначення.` });
    } catch (error) {
      if (error instanceof Error && error.message.includes("AUTH_DELETE_PENDING")) {
        setPendingDelete(null);
        setExpandedUserId(null);
        await load();
      }
      setMessage({ kind: error instanceof Error && error.message.includes("AUTH_DELETE_PENDING") ? "warning" : "error", text: adminUserError(error, "Тренера не видалено. Повторіть дію після перевірки захищеної сесії.") });
    } finally {
      setBusy(false);
    }
  }

  const coachCounts = new Map<string, number>();
  for (const user of users) {
    for (const assignment of user.coach_group_assignments ?? []) {
      if (assignment.is_active) {
        coachCounts.set(assignment.group_id, (coachCounts.get(assignment.group_id) ?? 0) + 1);
      }
    }
  }

  return <>
    <GroupCreation client={client} groups={groups} onCreated={onGroupCreated} onMfaRequired={onMfaRequired} />
    <div className="management-grid users-management">
      <form className="form-stack management-form" onSubmit={create}>
        <h3>Новий користувач</h3>
        <div className="form-grid">
          <label><span>Прізвище</span><input value={form.last_name} onChange={(event) => setForm({ ...form, last_name: event.target.value })} required /></label>
          <label><span>Ім’я</span><input value={form.first_name} onChange={(event) => setForm({ ...form, first_name: event.target.value })} required /></label>
          <label><span>По батькові</span><input value={form.middle_name} onChange={(event) => setForm({ ...form, middle_name: event.target.value })} /></label>
          <label><span>Роль</span><select value={form.role} onChange={(event) => setForm({ ...form, role: event.target.value as "coach" | "admin" })}><option value="coach">Тренер</option><option value="admin">Адміністратор</option></select></label>
          <label className="span-2"><span>Електронна адреса</span><input type="email" value={form.email} onChange={(event) => setForm({ ...form, email: event.target.value })} required /></label>
          <label className="span-2"><span>Тимчасовий пароль</span><input type="text" minLength={12} autoComplete="new-password" value={form.password} onChange={(event) => setForm({ ...form, password: event.target.value })} required /><small className="field-help">12+ символів: велика й мала літери, цифра та спеціальний знак.</small><span className="password-field-actions"><button type="button" className="secondary-action small" onClick={() => setForm({ ...form, password: generateTemporaryPassword() })}><RefreshCw size={15} />Згенерувати</button><button type="button" className="secondary-action small" onClick={() => void copyPassword(form.password)} disabled={!form.password}><Copy size={15} />Копіювати</button></span></label>
          {form.role === "coach" && <fieldset className="span-2"><legend>Групи тренера</legend>{groups.length ? <GroupAssignmentPicker groups={groups} selected={form.group_ids} coachCounts={coachCounts} disabled={loading || busy || savingAssignment} onToggle={(groupId, assigned) => setForm((current) => ({ ...current, group_ids: assigned ? [...current.group_ids, groupId] : current.group_ids.filter((id) => id !== groupId) }))} /> : <StatusMessage kind="error">Групи не завантажено. Спочатку повторіть завантаження робочого простору.</StatusMessage>}</fieldset>}
        </div>
        <button className="primary-action" disabled={busy || savingAssignment || (form.role === "coach" && (loading || !groups.length))}><KeyRound size={18} />{busy ? "Створення…" : "Створити користувача"}</button>
        {createdCredentials && <div className="temporary-credentials" aria-live="polite"><div><b>Дані для першого входу</b><small>{createdCredentials.email}</small><code>{createdCredentials.password}</code></div><button type="button" className="secondary-action small" onClick={() => void copyPassword(createdCredentials.password)}><Copy size={15} />Копіювати пароль</button></div>}
      </form>
      <div>
        <h3 className="management-title">Користувачі</h3>
        {usersLoadFailed && <button type="button" className="secondary-action" disabled={loading || busy || savingAssignment} onClick={() => void load()}>Повторити завантаження</button>}
        <p className="user-list-help">Картки згорнуті. Для перевірки входу тренера використовуйте окреме приватне вікно браузера, щоб не завершувати сеанс адміністратора.</p>
        {message && <StatusMessage kind={message.kind}>{message.text}</StatusMessage>}
        {loading ? <LoadingState /> : <div className="user-list">{users.map((user) => {
          const assigned = (user.coach_group_assignments ?? []).filter((item) => item.is_active).map((item) => item.group_id);
          const assignedCodes = assigned.map((groupId) => { const group = groups.find((item) => item.id === groupId); return group ? groupCode(group) : null; }).filter((code): code is string => Boolean(code));
          const expanded = expandedUserId === user.id;
          const hasLogin = Boolean(user.email);
          return <article key={user.id} className={expanded ? "open" : ""}>
            <button type="button" className="user-summary-button" aria-expanded={expanded} onClick={() => setExpandedUserId(expanded ? null : user.id)}><span className="tile-icon plum"><Users /></span><span className="user-summary-copy"><b>{user.full_name}</b><small>{user.role === "admin" ? "Адміністратор" : "Тренер"} · {user.email || "службовий запис без логіна"}</small>{user.role === "coach" && <small className="user-groups-summary">{assignedCodes.length ? `Групи: ${assignedCodes.join(", ")}` : "Групи не призначено"}</small>}</span><Pill tone={!hasLogin ? "neutral" : user.status === "active" ? "success" : "danger"}>{!hasLogin ? "Без входу" : user.status === "active" ? "Доступ дозволено" : "Доступ заборонено"}</Pill><ChevronDown className="user-expand-icon" size={20} aria-hidden="true" /></button>
            {expanded && <div className="user-expanded-panel">
              {user.role === "coach" && <div className="assignment-picker">
                {assignmentFeedback?.userId === user.id && <>{savingAssignment ? <LoadingState label={assignmentFeedback.text} /> : <StatusMessage kind={assignmentFeedback.kind}>{assignmentFeedback.text}</StatusMessage>}{!savingAssignment && assignmentFeedback.kind !== "success" && <button type="button" className="secondary-action small" onClick={() => void verifyAssignments(user)}>Перевірити стан</button>}</>}
                <p className="field-help">До двох тренерів на групу. Щоб зняти призначення, приберіть позначку в картці потрібного тренера.</p>
                <GroupAssignmentPicker groups={groups} selected={assigned} coachCounts={coachCounts} disabled={busy || savingAssignment} canAdd={user.status === "active"} onToggle={(groupId, selected) => void updateGroup(user, groupId, selected)} />
              </div>}
              {hasLogin ? <div className="row-actions"><button type="button" className="secondary-action" onClick={() => void resetPassword(user)}><KeyRound size={16} />Скинути пароль</button><button type="button" className={user.status === "active" ? "danger-action" : "secondary-action"} onClick={() => void setAccess(user, user.status !== "active")}>{user.status === "active" ? "Заборонити доступ" : "Дозволити доступ"}</button></div> : <p className="muted user-login-note">Це службовий тестовий запис без облікового запису Auth. Увійти під ним неможливо.</p>}
              {user.role === "coach" && <div className="permanent-delete-row"><button type="button" className="danger-action" onClick={() => setPendingDelete(user)}><Trash2 size={16} />Видалити тренера</button><small>Окрема незворотна дія: історія занять і відвідування залишиться.</small></div>}
            </div>}
          </article>;
        })}</div>}
      </div>
    </div>
    {pendingDelete && <CoachDeletionModal client={client} user={pendingDelete} groupCodes={(pendingDelete.coach_group_assignments ?? []).filter((item) => item.is_active).map((item) => { const group = groups.find((group) => group.id === item.group_id); return group ? groupCode(group) : null; }).filter((code): code is string => Boolean(code))} busy={busy} onClose={() => setPendingDelete(null)} onConfirm={(confirmationName, reason) => void deleteCoach(pendingDelete, confirmationName, reason)} />}
  </>;
}

function CoachDeletionModal({ client, user, groupCodes, busy, onClose, onConfirm }: { client: SupabaseClient; user: UserRow; groupCodes: string[]; busy: boolean; onClose: () => void; onConfirm: (confirmationName: string, reason: string) => void }) {
  const [confirmationName, setConfirmationName] = useState("");
  const [reason, setReason] = useState("");
  const [futureEventCount, setFutureEventCount] = useState<number | null>(null);
  const [eventCountFailed, setEventCountFailed] = useState(false);

  useEffect(() => {
    let active = true;
    void client
      .from("events")
      .select("id", { count: "exact", head: true })
      .eq("coach_id", user.id)
      .eq("status", "scheduled")
      .gte("start_at", new Date().toISOString())
      .then(({ count, error }) => {
        if (!active) return;
        setEventCountFailed(Boolean(error));
        setFutureEventCount(error ? null : count ?? 0);
      });
    return () => { active = false; };
  }, [client, user.id]);

  const confirmed = confirmationName.trim() === user.full_name.trim();
  const footer = <><button type="button" className="secondary-action" onClick={onClose} disabled={busy}>Скасувати</button><button type="button" className="danger-action" disabled={busy || !confirmed || eventCountFailed || futureEventCount === null} onClick={() => onConfirm(confirmationName, reason)}><Trash2 size={17} />{busy ? "Видалення…" : "Назавжди видалити тренера"}</button></>;

  return <Modal title="Видалити тренера?" onClose={onClose} footer={footer}>
    <div className="coach-delete-confirmation">
      <StatusMessage kind="error">Це окрема незворотна дія. Заборона доступу не видаляє обліковий запис, а ця кнопка видалить Auth-акаунт тренера.</StatusMessage>
      <div className="delete-impact-list">
        <p><b>Тренер:</b> {user.full_name}</p>
        <p><b>Активні групи:</b> {groupCodes.length ? groupCodes.join(", ") : "немає"}</p>
        <p><b>Майбутні події:</b> {eventCountFailed ? "не вдалося перевірити — видалення заблоковано" : futureEventCount === null ? "перевіряємо…" : futureEventCount}</p>
      </div>
      <p className="confirmation-copy">Активні призначення груп завершаться. Майбутні події не буде видалено: вони з’являться у Плані адміністратора для перепризначення. Історичні заняття, відвідування, тести, дисциплінарні записи та ПІБ тренера залишаться.</p>
      <label><span>Для підтвердження введіть повне ПІБ: <b>{user.full_name}</b></span><input value={confirmationName} onChange={(event) => setConfirmationName(event.target.value)} autoComplete="off" /></label>
      <label><span>Причина видалення — необов’язково</span><textarea rows={3} maxLength={500} value={reason} onChange={(event) => setReason(event.target.value)} /></label>
    </div>
  </Modal>;
}

export function VenueManagement({ client, profile }: { client: SupabaseClient; profile: Profile }) {
  const [venues, setVenues] = useState<Venue[]>([]);
  const [name, setName] = useState("");
  const [type, setType] = useState("field");
  const [supportsHalves, setSupportsHalves] = useState(false);
  const [isPart, setIsPart] = useState(false);
  const [parentVenueId, setParentVenueId] = useState("");
  const [venuePart, setVenuePart] = useState<VenuePart>("left");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [saveState, setSaveState] = useState<SaveState>("idle");
  const [message, setMessage] = useState<{ kind: "success" | "error"; text: string } | null>(null);
  const [undoVenue, setUndoVenue] = useState<Venue | null>(null);
  const load = useCallback(async () => {
    const result = await client.from("venues").select(VENUE_SELECT).order("name");
    if (result.error) {
      setMessage({ kind: "error", text: "Поля й майданчики не завантажено." });
      return;
    }
    setVenues(((result.data ?? []) as Venue[]).filter((venue) => !isAwayVenue(venue)));
  }, [client]);
  useEffect(() => { void load(); }, [load]);

  function resetEditor() {
    setEditingId(null);
    setName("");
    setType("field");
    setSupportsHalves(false);
    setIsPart(false);
    setParentVenueId("");
    setVenuePart("left");
    setSaveState("idle");
  }

  function edit(venue: Venue) {
    setEditingId(venue.id);
    setName(venue.name);
    setType(venue.venue_type);
    setSupportsHalves(venue.supports_half_booking ?? false);
    setIsPart(Boolean(venue.parent_venue_id));
    setParentVenueId(venue.parent_venue_id ?? "");
    setVenuePart(venue.venue_part === "right" ? "right" : "left");
    setMessage(null);
    setSaveState("dirty");
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    if (isPart && !parentVenueId) { setMessage({ kind: "error", text: "Виберіть цілий майданчик для цієї половини." }); return; }
    setBusy(true);
    setSaveState("saving");
    setMessage(null);
    const previous = editingId ? venues.find((venue) => venue.id === editingId) ?? null : null;
    const values = { name: name.trim(), venue_type: type, supports_half_booking: supportsHalves, parent_venue_id: isPart ? parentVenueId : null, venue_part: isPart ? venuePart : "whole" };
    const result = editingId
      ? await client.from("venues").update({ ...values, updated_by: profile.id }).eq("id", editingId).select("id").single()
      : await client.from("venues").insert({ ...values, is_active: true, created_by: profile.id }).select("id").single();
    setBusy(false);
    if (result.error) {
      setSaveState("error");
      setMessage({ kind: "error", text: safeError(result.error, "Майданчик не збережено. Перевірте назву, прив’язку половини та наявну історію подій.") });
      return;
    }
    setUndoVenue(previous);
    setSaveState("saved");
    setMessage({ kind: "success", text: editingId ? "Зміни поля або майданчика збережено." : "Нове поле або майданчик додано." });
    setEditingId(null); setName(""); setType("field"); setSupportsHalves(false); setIsPart(false); setParentVenueId(""); setVenuePart("left");
    await load();
  }

  async function undoLastEdit() {
    if (!undoVenue) return;
    setBusy(true);
    const result = await client.from("venues").update({ name: undoVenue.name, venue_type: undoVenue.venue_type, supports_half_booking: undoVenue.supports_half_booking ?? false, parent_venue_id: undoVenue.parent_venue_id ?? null, venue_part: normalizeVenuePart(undoVenue.venue_part), updated_by: profile.id }).eq("id", undoVenue.id).select("id").single();
    setBusy(false);
    if (result.error) {
      setMessage({ kind: "error", text: "Останнє редагування майданчика не скасовано." });
      return;
    }
    setUndoVenue(null);
    setSaveState("saved");
    setMessage({ kind: "success", text: "Останнє редагування майданчика скасовано." });
    await load();
  }

  async function toggle(venue: Venue) {
    const result = await client.from("venues").update({ is_active: !venue.is_active, updated_by: profile.id }).eq("id", venue.id).select("id").single();
    if (result.error) {
      setMessage({ kind: "error", text: "Стан майданчика не змінено." });
      return;
    }
    setMessage({ kind: "success", text: venue.is_active ? `«${venue.name}» деактивовано.` : `«${venue.name}» активовано.` });
    await load();
  }

  const typeLabels: Record<string, string> = { field: "Поле", small_pitch: "Малий майданчик", hall: "Зал", other: "Інший ресурс" };
  return <div className="venue-management"><div className="management-grid"><form className={`form-stack management-form save-surface ${saveState}`} onSubmit={save}><div className="form-title-row"><h3>{editingId ? "Редагувати поле або майданчик" : "Додати поле або майданчик"}</h3>{editingId && <button type="button" className="secondary-action small" onClick={resetEditor}>Скасувати редагування</button>}</div><label><span>Назва</span><input value={name} onChange={(event) => { setName(event.target.value); setSaveState("dirty"); }} required /></label><label><span>Тип</span><select value={type} onChange={(event) => { setType(event.target.value); setSaveState("dirty"); }}><option value="field">Поле</option><option value="small_pitch">Малий майданчик</option><option value="hall">Зал</option><option value="other">Інший ресурс</option></select></label>{!isPart && (type === "field" || type === "small_pitch" ? <p className="field-hint">Доступне бронювання всього поля, лівої або правої половини.</p> : <label className="check-field"><input type="checkbox" checked={supportsHalves} onChange={(event) => { setSupportsHalves(event.target.checked); setSaveState("dirty"); }} /><span>Дозволити бронювання лівої та правої половин</span></label>)}<label className="check-field"><input type="checkbox" checked={isPart} onChange={(event) => { setIsPart(event.target.checked); setSaveState("dirty"); }} /><span>Цей запис — половина іншого майданчика</span></label>{isPart && <><label><span>Цілий майданчик</span><select aria-label="Цілий майданчик" value={parentVenueId} required onChange={(event) => { setParentVenueId(event.target.value); setSaveState("dirty"); }}><option value="">Виберіть майданчик</option>{venues.filter((item) => item.id !== editingId && !item.parent_venue_id && venueSupportsHalves(item)).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label><label><span>Половина</span><select aria-label="Половина" value={venuePart} onChange={(event) => { setVenuePart(event.target.value as VenuePart); setSaveState("dirty"); }}><option value="left">Ліва половина</option><option value="right">Права половина</option></select></label><p className="field-hint">Прив’язка врахує наявні події цієї половини. Якщо виникне накладка, зміни не збережуться. Назви й історія подій залишаться.</p></>}<div className="save-control"><button className={`primary-action save-action ${saveState}`} disabled={busy}>{busy ? "Збереження…" : saveState === "saved" ? "Збережено" : editingId ? "Зберегти зміни" : "Додати"}<MapPinned size={18} /></button><SaveStateLabel state={saveState} /></div></form><div className="compact-list">{venues.map((venue) => <article className={!venue.is_active ? "inactive" : ""} key={venue.id}><div><b>{venue.name}</b><small>{typeLabels[venue.venue_type] ?? venue.venue_type}{venue.parent_venue_id ? ` · ${venue.venue_part === "right" ? "права" : "ліва"} половина: ${venues.find((item) => item.id === venue.parent_venue_id)?.name ?? "майданчик"}` : venueSupportsHalves(venue) ? " · цілий / ліва / права" : ""}{venue.is_active ? "" : " · неактивний"}</small></div><div className="row-actions"><button type="button" className="secondary-action small" onClick={() => edit(venue)}><Pencil size={15} />Редагувати</button><button type="button" className="secondary-action small" onClick={() => void toggle(venue)}>{venue.is_active ? "Деактивувати" : "Активувати"}</button></div></article>)}</div></div>{message && <div className="save-message-row"><StatusMessage kind={message.kind}>{message.text}</StatusMessage>{undoVenue && message.kind === "success" && <UndoLastChange busy={busy} onUndo={undoLastEdit} />}</div>}</div>;
}
