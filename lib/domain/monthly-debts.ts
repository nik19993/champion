import type { Player } from "./types.ts";

export interface MonthlyPayment { player_id: string; status: "paid" | "unpaid"; }
export interface DebtGroup { id: string; label: string; players: Pick<Player, "id" | "group_id" | "full_name">[]; }

// A missing monthly mark is unpaid, matching the payment screen. Count each
// child once, including when a goalkeeper also belongs to a primary team.
export function monthlyDebtReport(groups: DebtGroup[], payments: MonthlyPayment[]) {
  const paid = new Set(payments.filter(row => row.status === "paid").map(row => row.player_id));
  const included = new Set<string>();
  const groupIds = new Set(groups.map(group => group.id));
  const sections = [...groups].sort((a, b) => a.label.localeCompare(b.label, "uk", { numeric: true })).map(group => ({ ...group, players: group.players.filter(player => {
    if (paid.has(player.id) || included.has(player.id) || ((player.group_id != null && groupIds.has(player.group_id)) && player.group_id !== group.id)) return false;
    included.add(player.id);
    return true;
  }).sort((a, b) => a.full_name.localeCompare(b.full_name, "uk", { numeric: true }) || a.id.localeCompare(b.id)) }));
  return { totalPlayers: included.size, groups: sections.filter(group => group.players.length > 0) };
}
