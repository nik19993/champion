import type { SupabaseClient } from '@supabase/supabase-js';

/** Require an explicit server acknowledgement before closing the roster editor. */
export async function saveGoalkeeperMembership(client: SupabaseClient, playerId: string, groupId: string | null, expectedGroupId: string | null) {
  const result = await client.rpc('save_goalkeeper_membership', { p_player_id: playerId, p_group_id: groupId, p_expected_group_id: expectedGroupId }).abortSignal(AbortSignal.timeout(20000));
  if (result.error) throw result.error;
  const saved = result.data as { player_id?: string; group_id?: string | null; membership_id?: string | null } | null;
  if (saved?.player_id !== playerId || saved.group_id !== groupId || (groupId ? typeof saved.membership_id !== 'string' : saved.membership_id !== null)) throw new Error('MEMBERSHIP_SAVE_NOT_CONFIRMED');
  return saved;
}
