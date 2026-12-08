import { WEEKDAYS, slotTime } from './club-weekly-schedule.ts';

export interface LocationTime { weekday: number; start_time: string; end_time: string | null; }
export interface LocationEntry {
  id: string; school_number: number; group_name: string | null; coach_names: string[];
  weekly_slots: LocationTime[]; updated_at: string; sort_order?: number;
}
export interface LocationRow extends LocationTime {
  id: string; school_number: number; group_name: string | null; coach_names: string[]; updated_at: string;
}
export interface LocationValues extends LocationTime {
  school_number: number; group_name: string; coach_names: string[];
}

export function locationRows(entries: LocationEntry[]): LocationRow[] {
  return entries.flatMap(entry => entry.weekly_slots.map(slot => ({
    id: entry.id, school_number: entry.school_number, group_name: entry.group_name,
    coach_names: entry.coach_names, updated_at: entry.updated_at, ...slot,
  })));
}
export function locationGroupKey(row: Pick<LocationRow, 'school_number' | 'group_name'>) {
  return JSON.stringify([row.school_number, row.group_name]);
}
export function locationTimeLabel(row: LocationTime) {
  return `${slotTime(row.start_time)}${row.end_time ? `–${slotTime(row.end_time)}` : ''}`;
}
export function locationDays(rows: LocationRow[], selectedDay?: number) {
  return WEEKDAYS.flatMap((label,index) => {
    const weekday=index+1;
    if (selectedDay !== undefined && selectedDay !== weekday) return [];
    const schools = new Map<number, LocationRow[]>();
    for (const row of rows.filter(slot => slot.weekday === weekday).sort((a,b) =>
      a.school_number-b.school_number || a.start_time.localeCompare(b.start_time)
      || (a.group_name ?? '').localeCompare(b.group_name ?? '', 'uk', {numeric:true}) || a.id.localeCompare(b.id))) {
      const school=schools.get(row.school_number);
      if (school) school.push(row); else schools.set(row.school_number,[row]);
    }
    return [{ weekday, label, schools:[...schools] }];
  });
}
export function locationPayload(values: LocationValues) {
  return { school_number:values.school_number, group_name:values.group_name.trim(),
    coach_names:[...new Set(values.coach_names.map(name => name.trim()).filter(Boolean))],
    weekly_slots:[{weekday:values.weekday,start_time:slotTime(values.start_time),end_time:values.end_time ? slotTime(values.end_time) : null}] };
}
export function sameLocationValues(a: Pick<LocationEntry,'school_number' | 'group_name' | 'coach_names' | 'weekly_slots'>, b: ReturnType<typeof locationPayload>) {
  return a.school_number===b.school_number && a.group_name===b.group_name && JSON.stringify(a.coach_names)===JSON.stringify(b.coach_names)
    && a.weekly_slots.length===1 && a.weekly_slots[0].weekday===b.weekly_slots[0].weekday
    && slotTime(a.weekly_slots[0].start_time)===b.weekly_slots[0].start_time
    && (a.weekly_slots[0].end_time ? slotTime(a.weekly_slots[0].end_time!) : null)===b.weekly_slots[0].end_time;
}
export function validateLocationValues(values: LocationValues) {
  if (!Number.isInteger(values.school_number) || values.school_number<1 || values.school_number>32767) return 'Оберіть локацію.';
  if (!values.group_name.trim()) return 'Оберіть групу.';
  if (!values.coach_names.some(name => name.trim())) return 'Оберіть тренера.';
  const names=values.coach_names.map(name=>name.trim()).filter(Boolean);
  if (new Set(names).size!==names.length) return 'Оберіть різних тренерів або залиште лише одного.';
  const time=/^(?:[01]\d|2[0-3]):[0-5]\d$/;
  if (!Number.isInteger(values.weekday) || values.weekday<1 || values.weekday>7 || !time.test(values.start_time)
    || !values.end_time || !time.test(values.end_time) || values.end_time<=values.start_time) return 'Укажіть час завершення пізніше за час початку.';
  return null;
}
export function locationConflicts(values: LocationValues, rows: LocationRow[], excludeId?: string) {
  return rows.flatMap(row => {
    if (row.id===excludeId || row.weekday!==values.weekday || !row.end_time || !values.end_time
      || slotTime(row.start_time)>=values.end_time || slotTime(row.end_time)<=values.start_time) return [];
    const reasons:string[]=[];
    if (row.school_number===values.school_number) reasons.push('локація');
    if (row.school_number===values.school_number && row.group_name===values.group_name) reasons.push('група');
    if (row.coach_names.some(name => values.coach_names.includes(name))) reasons.push('тренер');
    return reasons.length ? [{row,reasons}] : [];
  });
}
