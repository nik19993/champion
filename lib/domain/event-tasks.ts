import { taskLabel } from "./curriculum.ts";

type TaskText = { title: string; component?: string | null; description?: string | null };
export type AdditionalEventTask = { task_id: string; methodology_tasks?: TaskText | TaskText[] | null };
export interface EventTaskContext {
  task_id?: string | null;
  title?: string | null;
  methodology_tasks?: TaskText | TaskText[] | null;
  event_additional_tasks?: AdditionalEventTask | AdditionalEventTask[] | null;
}
const one = <T>(value: T | T[] | null | undefined): T | null => (Array.isArray(value) ? value[0] : value) ?? null;

export const ADDITIONAL_TASK_SELECT = "event_additional_tasks(task_id, methodology_tasks(title, component, description))";

export function additionalEventTask(event: EventTaskContext | null | undefined) {
  return one(event?.event_additional_tasks);
}
export function eventTaskIds(event: EventTaskContext) {
  return [...new Set([event.task_id, additionalEventTask(event)?.task_id].filter((id): id is string => Boolean(id)))];
}
export function eventTaskLabels(event: EventTaskContext) {
  const first = one(event.methodology_tasks);
  const extra = one(additionalEventTask(event)?.methodology_tasks);
  return [first ? taskLabel(first) : event.title?.trim(), extra ? taskLabel(extra) : null].filter((value): value is string => Boolean(value));
}
export function eventTaskLabel(event: EventTaskContext, fallback = "Без навчального завдання") {
  return eventTaskLabels(event).join("; ") || fallback;
}
