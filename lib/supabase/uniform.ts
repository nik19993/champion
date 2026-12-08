import type { SupabaseClient } from '@supabase/supabase-js';
import type { UniformRequest } from '../domain/types';

export interface UniformOrder extends Omit<UniformRequest, 'players'> {
  players?: { id: string; full_name: string; group_id: string | null; groups?: { id: string; code: string; display_code?: string | null } | null } | null;
  requester?: { full_name: string } | null;
}

export const UNIFORM_CATALOG_SELECT = 'id, name, sizes, sort_order, is_active, sku, unit_price, colors, image_key, supports_number, supports_surname, number_print_price, surname_print_price, updated_at, deleted_at, category';
export const UNIFORM_ORDER_SELECT = `id, player_id, status, admin_note, created_at, updated_at, issued_at, players(id, full_name, group_id, groups(id, code, display_code)), requester:profiles!uniform_requests_requested_by_fkey(full_name), uniform_request_items(id, catalog_item_id, item_name, size, color, quantity, unit_price, print_number, surname_print, number_print_price, surname_print_price, uniform_catalog_items(${UNIFORM_CATALOG_SELECT}))`;

export async function loadUniformOrders(client: SupabaseClient, playerIds?: string[]) {
  if (playerIds && !playerIds.length) return [];
  const orders: UniformOrder[] = [];
  for (let offset = 0; ; offset += 200) {
    let query = client.from('uniform_requests').select(UNIFORM_ORDER_SELECT).order('created_at', { ascending: false }).order('id').range(offset, offset + 199);
    if (playerIds) query = query.in('player_id', playerIds);
    const result = await query;
    if (result.error) throw result.error;
    const page = (result.data ?? []) as unknown as UniformOrder[];
    orders.push(...page);
    if (page.length < 200) return orders;
  }
}

export async function reloadUniformOrder(client: SupabaseClient, id: string) {
  const result = await client.from('uniform_requests').select(UNIFORM_ORDER_SELECT).eq('id', id).single();
  if (result.error || !result.data?.id) throw result.error ?? new Error('UNIFORM_ORDER_NOT_FOUND');
  return result.data as unknown as UniformOrder;
}


export async function deleteUniformCatalogItem(client: SupabaseClient, item: { id: string; updated_at?: string }) {
  const result = await client.rpc('delete_uniform_catalog_item', { p_item_id: item.id, p_expected_updated_at: item.updated_at ?? null }).abortSignal(AbortSignal.timeout(20000));
  if (result.error) throw result.error;
  const removed = result.data as { id?: string; removed?: boolean; history_preserved?: boolean } | null;
  if (removed?.id !== item.id || removed.removed !== true || typeof removed.history_preserved !== 'boolean') throw new Error('UNIFORM_CATALOG_REMOVAL_NOT_CONFIRMED');
  return removed;
}

export function uniformCatalogRemovalError(error: unknown) {
  const details = error as { code?: string; message?: string };
  if (details?.code === '40001' || details?.message?.includes('UNIFORM_CATALOG_ITEM_CHANGED')) return 'Позицію вже змінили. Оновіть каталог, перевірте її та повторіть видалення.';
  if (details?.code === '42501' || details?.message?.includes('MFA_REQUIRED')) return 'Для видалення потрібен підтверджений доступ адміністратора. Перевірте вхід і повторіть спробу.';
  return 'Видалення не підтверджено. Перевірте з’єднання та повторіть спробу.';
}
