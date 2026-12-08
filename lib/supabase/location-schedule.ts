import type { SupabaseClient } from '@supabase/supabase-js';
import { locationPayload, sameLocationValues, type LocationRow, type LocationEntry, type LocationValues } from '../domain/location-schedule.ts';

export const LOCATION_SCHEDULE_FIELDS='id, school_number, group_name, coach_names, weekly_slots, sort_order, updated_at';

export async function saveLocationSlot(client: SupabaseClient, id: string, values: LocationValues, source?: LocationRow) {
  const payload=locationPayload(values);
  if (source) {
    const current=await client.from('location_schedule_entries').select(LOCATION_SCHEDULE_FIELDS).eq('id',id).abortSignal(AbortSignal.timeout(20000)).maybeSingle();
    if (current.error) throw current.error;
    if (current.data && sameLocationValues(current.data as LocationEntry,payload)) return current.data as LocationEntry;
    if (!current.data || current.data.updated_at!==source.updated_at) throw Error('LOCATION_SCHEDULE_CHANGED');
    const saved=await client.from('location_schedule_entries').update(payload).eq('id',id).eq('updated_at',source.updated_at).select(LOCATION_SCHEDULE_FIELDS).abortSignal(AbortSignal.timeout(20000)).maybeSingle();
    if (saved.error) throw saved.error;
    if (!saved.data) throw Error('LOCATION_SCHEDULE_CHANGED');
    if (saved.data.id!==id || !sameLocationValues(saved.data as LocationEntry,payload)) throw Error('LOCATION_SAVE_NOT_CONFIRMED');
    return saved.data as LocationEntry;
  }
  const created=await client.from('location_schedule_entries').insert({id,...payload}).select(LOCATION_SCHEDULE_FIELDS).abortSignal(AbortSignal.timeout(20000)).maybeSingle();
  if (created.error?.code==='23505') {
    const saved=await client.from('location_schedule_entries').select(LOCATION_SCHEDULE_FIELDS).eq('id',id).abortSignal(AbortSignal.timeout(20000)).maybeSingle();
    if (saved.error || saved.data?.id!==id || !sameLocationValues(saved.data as LocationEntry,payload)) throw created.error;
    return saved.data as LocationEntry;
  }
  if (created.error) throw created.error;
  if (created.data?.id!==id || !sameLocationValues(created.data as LocationEntry,payload)) throw Error('LOCATION_SAVE_NOT_CONFIRMED');
  return created.data as LocationEntry;
}

export async function removeLocationSlot(client: SupabaseClient, source: LocationRow) {
  const result=await client.rpc('remove_location_schedule_entry',{p_id:source.id,p_expected_updated_at:source.updated_at}).abortSignal(AbortSignal.timeout(20000));
  if (result.error) throw result.error;
  if (result.data?.id!==source.id || result.data.removed!==true) throw Error('LOCATION_REMOVE_NOT_CONFIRMED');
}

export function locationScheduleError(error: unknown) {
  const code=String((error as {message?:string})?.message ?? '');
  if (code.includes('LOCATION_SCHEDULE_CHANGED')) return 'Це заняття вже змінили. Оновіть розклад і відкрийте актуальний запис.';
  if (code.includes('MFA_REQUIRED')) return 'Потрібен підтверджений доступ адміністратора. Перевірте вхід і повторіть спробу.';
  return 'Збереження не підтверджено. Перевірте з’єднання та повторіть спробу.';
}
