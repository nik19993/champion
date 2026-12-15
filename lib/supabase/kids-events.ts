import type { SupabaseClient } from "@supabase/supabase-js";

export async function saveKidsEvent(client: SupabaseClient, eventId: string | null, values: Record<string, unknown>, secondaryTaskId: string | null, expectedUpdatedAt?: string) {
  const result = await client.rpc("save_kids_event", {
    p_event_id: eventId, p_values: values, p_secondary_task_id: secondaryTaskId,
    p_expected_updated_at: expectedUpdatedAt ?? null,
  });
  if (result.error) return { data: null, error: result.error };
  const row = result.data as { id?: string; group_id?: string; task_id?: string | null; secondary_task_id?: string | null; updated_at?: string } | null;
  if (!row || Array.isArray(row) || !row.id || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(row.id) || (eventId && row.id !== eventId)
    || row.group_id !== values.group_id || row.task_id !== values.task_id || row.secondary_task_id !== secondaryTaskId
    || !row.updated_at || Number.isNaN(Date.parse(row.updated_at))) {
    return { data: null, error: { code: "KIDS_SAVE_NOT_CONFIRMED", message: "KIDS_SAVE_NOT_CONFIRMED" } };
  }
  return { data: { id: row.id, updated_at: row.updated_at }, error: null };
}

export function kidsEventSaveError(error: unknown) {
  const message = error && typeof error === "object" && "message" in error ? String(error.message) : "";
  if (/TASKS_MUST_DIFFER/.test(message)) return "Оберіть два різні завдання.";
  if (/KIDS_TASK_REQUIRED/.test(message)) return "Оберіть принаймні одне завдання для заняття Kids.";
  if (/TASK_NOT_AVAILABLE/.test(message)) return "Одне із завдань недоступне для цієї групи. Оновіть перелік і виберіть його повторно.";
  if (/EVENT_CHANGED_RELOAD|IDEMPOTENCY_CONFLICT/.test(message)) return "Заняття вже збережено або змінено. Відкрийте його повторно перед редагуванням. Введені дані залишилися у формі.";
  if (/EVENT_ACCESS_REQUIRED/.test(message)) return "Немає доступу до редагування цього заняття. Перевірте призначення групи.";
  if (/NetworkError|Failed to fetch|FetchError/i.test(message)) return "Відповідь сервера не отримана. Збереження не підтверджено. Перевірте календар перед повторною спробою.";
  if (/KIDS_SAVE_NOT_CONFIRMED/.test(message)) return "Збереження обох завдань не підтверджено. Перевірте заняття у календарі перед повторною спробою.";
  return null;
}
