"use client";

import type { SupabaseClient } from "@supabase/supabase-js";
import { useCallback, useEffect, useState } from "react";
import { EmptyState, LoadingState, StatusMessage } from "@/components/common/workspace-ui";
import { WEEKDAYS, slotTime } from "@/lib/domain/club-weekly-schedule";
import styles from "@/components/common/club-weekly-schedule.module.css";
import locationStyles from "./admin-location-schedule.module.css";

type LocationSlot = { weekday: number; start_time: string; end_time: string | null };
type LocationEntry = {
  id: string;
  school_number: number;
  group_name: string | null;
  coach_names: string[];
  weekly_slots: LocationSlot[];
};

function scheduleDays(entries: LocationEntry[]) {
  return WEEKDAYS.flatMap((label, index) => {
    const weekday = index + 1;
    const rows = entries.flatMap((entry) => entry.weekly_slots
      .filter((slot) => slot.weekday === weekday)
      .map((slot, slotIndex) => ({ ...entry, ...slot, key: `${entry.id}-${slotIndex}` })))
      .sort((a, b) => a.school_number - b.school_number
        || a.start_time.localeCompare(b.start_time)
        || (a.group_name ?? "").localeCompare(b.group_name ?? "", "uk", { numeric: true }));
    if (!rows.length) return [];
    const schools = new Map<number, typeof rows>();
    for (const row of rows) {
      const school = schools.get(row.school_number);
      if (school) school.push(row);
      else schools.set(row.school_number, [row]);
    }
    return [{ weekday, label, schools: [...schools] }];
  });
}

export function AdminLocationSchedule({ client }: { client: SupabaseClient }) {
  const [entries, setEntries] = useState<LocationEntry[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  const load = useCallback(async (signal: AbortSignal) => {
    try {
      const { data, error } = await client.from("location_schedule_entries")
        .select("id, school_number, group_name, coach_names, weekly_slots")
        .order("school_number").order("sort_order").order("id").abortSignal(signal);
      if (error) throw error;
      if (!signal.aborted) setEntries((data ?? []) as LocationEntry[]);
    } catch {
      if (!signal.aborted) setFailed(true);
    }
  }, [client]);

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load, attempt]);

  if (failed) {
    return <section className="panel-section" aria-label="Розклад локацій">
      <StatusMessage kind="error">Не вдалося завантажити розклад локацій.</StatusMessage>
      <button className="secondary-action retry-action" type="button" onClick={() => {
        setFailed(false);
        setAttempt((value) => value + 1);
      }}>Повторити завантаження</button>
    </section>;
  }
  if (entries === null) return <LoadingState label="Завантажуємо розклад локацій…" />;
  if (entries.length === 0) return <EmptyState title="Розклад локацій ще не заповнено" />;

  return <div className={styles.week} aria-label="Розклад локацій">
    {scheduleDays(entries).map(({ weekday, label, schools }) => <section className={styles.day} key={weekday} aria-label={label}>
      <h2 className={styles.dayTitle}>{label}</h2>
      <div className={`responsive-table ${styles.schedule} ${locationStyles.locations}`}>
        <table className={`${styles.table} ${locationStyles.table}`} aria-label={`Розклад локацій · ${label}`} role="table">
          <thead role="rowgroup"><tr role="row">
            <th scope="col" role="columnheader">Локація</th>
            <th scope="col" role="columnheader">Час</th>
            <th scope="col" role="columnheader">Група</th>
            <th scope="col" role="columnheader">Тренер</th>
          </tr></thead>
          {schools.map(([school, rows]) => <tbody key={school} role="rowgroup">
            {rows.map((row, index) => <tr key={row.key} role="row">
              {index === 0 && <th scope="rowgroup" role="rowheader" rowSpan={rows.length} className={styles.venue}>Школа №{school}</th>}
              <td role="cell" data-label="Час" className={styles.time}>
                {slotTime(row.start_time)}{row.end_time && `–${slotTime(row.end_time)}`}
              </td>
              <td role="cell" data-label="Група"><strong>{row.group_name ?? "—"}</strong></td>
              <td role="cell" data-label="Тренер">{row.coach_names.join(" та ")}</td>
            </tr>)}
          </tbody>)}
        </table>
      </div>
    </section>)}
  </div>;
}
