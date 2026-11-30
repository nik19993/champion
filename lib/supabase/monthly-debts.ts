import type { SupabaseClient } from "@supabase/supabase-js";
import type { MonthlyPayment } from "@/lib/domain/monthly-debts";

export async function loadMonthlyPayments(client: SupabaseClient, playerIds: string[], month: string) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new Error("Виберіть місяць оплати.");
  const ids = [...new Set(playerIds)];
  const rows: MonthlyPayment[] = [];
  // One row per player/month is enforced by the database. Batching keeps both
  // URL length and row count below the API limit even for large club rosters.
  for (let offset = 0; offset < ids.length; offset += 200) {
    const result = await client.from("monthly_payments").select("player_id, status")
      .in("player_id", ids.slice(offset, offset + 200)).eq("month", `${month}-01`);
    if (result.error || !Array.isArray(result.data)) throw new Error("Не вдалося завантажити відомості про оплату.");
    rows.push(...(result.data ?? []) as MonthlyPayment[]);
  }
  return rows;
}
