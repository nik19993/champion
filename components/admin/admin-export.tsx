"use client";

import { useWorkspaceRefresh } from "@/lib/browser/use-automatic-refresh";

import { OPERATIONAL_REPORT_SELECT, operationalReportRow } from "@/lib/domain/operational-report";
import { operationalItemIsVisible } from "@/lib/domain/event-visibility";

import { monthlyDebtReport } from "@/lib/domain/monthly-debts";
import { loadMonthlyPayments } from "@/lib/supabase/monthly-debts";
import { groupCode, groupLabel } from "@/lib/domain/seasons";
import { groupedRoster, type GroupedRoster } from "@/lib/domain/group-memberships";
import { firstRelation } from "@/lib/domain/operational-report";
import { createPlayerProfilePdf } from "@/lib/domain/player-profile-pdf";
import { assessmentLabel, playerProfileHistory, profileExportRange, type ProfileExportFilter, type ProfilePhysicalResult, type ProfileActivityResult } from "@/lib/domain/player-profile-report";

import type { SupabaseClient } from "@supabase/supabase-js";
import { Download, FileJson } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { EmptyState, Pill, StatusMessage, WorkspaceHeader } from "@/components/common/workspace-ui";
import { encryptBackup } from "@/lib/domain/backup";
import { groupPlayerIds, loadActiveRosterMemberships, loadActiveRosterPlayers, loadGroupPlayers } from "@/lib/supabase/group-roster";
import { collectApplicationBackup, APPLICATION_BACKUP_TABLES } from "@/lib/domain/application-backup";
import { downloadBlob, downloadText, formatDate, formatMonth, kyivDateKey, toCsv, toMonthInput, UNIFORM_STATUS_LABELS } from "@/lib/domain/format";
import { loadUniformOrders } from "@/lib/supabase/uniform";
import { uniformItemName, uniformTotals } from "@/lib/domain/uniform";
import { createMonthlyStarAwardPdf } from "@/lib/domain/monthly-star-award-pdf";
import { createGroupedRosterReportPdf, createTableReportPdf } from "@/lib/domain/report-pdf";
import type { GroupSummary, Player, Profile } from "@/lib/domain/types";

import { GroupScopeSelect } from "@/components/common/group-scope-select";
import { groupScopeOptions, groupsInScope } from "@/lib/domain/location-groups";

interface Props { client: SupabaseClient; profile: Profile; groups: GroupSummary[]; }
type ExportKind = "group" | "player" | "tests" | "activity" | "monthly-star" | "debts" | "uniform" | "operations" | "backup";

interface MonthlyStarExportRow {
  player_id: string;
  players: { id: string; full_name: string };
  groups: { code: string };
  monthly_star_themes: { title: string };
}

interface CurrentPhotoRow {
  player_id: string;
  file_assets: { bucket: string; object_path: string; scan_status: string };
}

const ROSTER_PLAYER_SELECT = "id, group_id, full_name, birth_date, birth_year, position, dominant_foot, coach_note, coach_note_author_id, coach_note_author_name, coach_note_updated_at, is_active, groups(code, display_code, cohort_birth_year, season)";

interface LoadedRoster {
  groupId: string;
  sourceGroups: GroupSummary[];
  players: Player[] | null;
  report: GroupedRoster<Player> | null;
}

function playerGroupCode(player: Player) {
  return groupCode(player.groups);
}

function rosterOverlapNote({ totalPlayers, totalMemberships }: GroupedRoster<Player>) {
  return totalMemberships > totalPlayers
    ? `Сума по групах: ${totalMemberships}. Гравця, який входить до кількох груп, у загальній кількості враховано один раз.`
    : undefined;
}

function RosterExportSummary({ roster, allGroups, onRetry }: { roster: LoadedRoster | null; allGroups: boolean; onRetry: () => void }) {
  if (!roster) return <p role="status">Завантажуємо список гравців…</p>;
  if (!roster.players || (allGroups && !roster.report)) return (
    <div className="export-roster-summary">
      <p role="alert">{roster.players ? "Не вдалося завантажити повний склад усіх груп." : "Не вдалося завантажити список гравців."}</p>
      <button type="button" className="secondary-action small" onClick={onRetry}>Повторити</button>
    </div>
  );
  if (!allGroups || !roster.report) return null;
  const report = roster.report;
  const note = rosterOverlapNote(report);
  return (
    <div className="export-roster-summary">
      <p className="export-roster-total"><strong>Усього гравців: {report.totalPlayers}</strong><span>Груп у звіті: {report.groups.length}</span></p>
      <details>
        <summary>Кількість гравців у кожній групі</summary>
        <table aria-label="Кількість гравців у кожній групі">
          <thead><tr><th scope="col">Група</th><th scope="col">Гравців</th></tr></thead>
          <tbody>{report.groups.map((group) => <tr key={group.id}><th scope="row">{group.label}</th><td>{group.players.length}</td></tr>)}</tbody>
        </table>
        {note && <p className="export-roster-note">{note}</p>}
      </details>
    </div>
  );
}

export function AdminExport({ client, profile, groups }: Props) {
  const [scope, setScope] = useState("all");
  const scopedGroups = useMemo(() => groupsInScope(groups, scope), [groups, scope]);
  const groupId = scope.startsWith("group:") ? scope.slice(6) : "";
  const [loadedRoster, setLoadedRoster] = useState<LoadedRoster | null>(null);
  const [rosterRequest, setRosterRequest] = useState(0);
  const [playerId, setPlayerId] = useState("");
  const [debtMonth, setDebtMonth] = useState(() => toMonthInput());
  const [debtState, setDebtState] = useState<{ roster: LoadedRoster; month: string; report: ReturnType<typeof monthlyDebtReport> | null; error: string | null } | null>(null);
  const [starMonth, setStarMonth] = useState(() => toMonthInput());
  const [profilePeriod, setProfilePeriod] = useState<ProfileExportFilter["mode"]>("all");
  const [profileYear, setProfileYear] = useState(() => String(new Date().getFullYear()));
  const [profileFrom, setProfileFrom] = useState("");
  const [profileTo, setProfileTo] = useState("");
  const [message, setMessage] = useState<{ kind: "success" | "error" | "warning"; text: string } | null>(null);
  const [busy, setBusy] = useState<ExportKind | null>(null);
  const refreshRoster = useCallback(() => { setRosterRequest(value => value + 1); }, []);
  useWorkspaceRefresh(refreshRoster, !busy);
  const allGroups = !scope.startsWith("group:");
  const selectionLabel = groupScopeOptions(groups).find((option) => option.value === scope)?.label ?? "Групи";
  const selectionFileLabel = selectionLabel.replaceAll("/", "_");
  const roster = loadedRoster?.groupId === scope && loadedRoster.sourceGroups === groups ? loadedRoster : null;
  const players = roster?.players ?? [];

  useEffect(() => {
    if (!groups.length) return;
    let active = true;
    void (async () => {
      const day = kyivDateKey(new Date());
      const [playersResult, membershipsResult] = await Promise.allSettled([
        scope === "all" ? loadActiveRosterPlayers(client, ROSTER_PLAYER_SELECT) : Promise.all(scopedGroups.map((item) => loadGroupPlayers(client, item.id, ROSTER_PLAYER_SELECT).then((result) => {
          if (result.error) throw result.error;
          return (result.data ?? []) as unknown as Player[];
        }))).then((pages) => [...new Map(pages.flat().map((player) => [player.id, player])).values()]),
        allGroups ? loadActiveRosterMemberships(client, scopedGroups.map((item) => item.id), day) : Promise.resolve([]),
      ]);
      if (!active) return;
      const rows = playersResult.status === "fulfilled" ? playersResult.value.sort((left, right) => (
        playerGroupCode(left).localeCompare(playerGroupCode(right), "uk-UA")
        || left.full_name.localeCompare(right.full_name, "uk-UA")
      )) : null;
      const report = allGroups && rows && membershipsResult.status === "fulfilled"
        ? groupedRoster(scopedGroups.map((item) => ({ id: item.id, label: groupCode(item) })), rows, membershipsResult.value, day)
        : null;
      setLoadedRoster({ groupId: scope, sourceGroups: groups, players: rows, report });
      setPlayerId((current) => rows?.some((item) => item.id === current) ? current : rows?.[0]?.id ?? "");
    })();
    return () => { active = false; };
  }, [allGroups, client, groupId, groups, scopedGroups, scope, rosterRequest]);

  const currentDebt = debtState?.roster === roster && debtState?.month === debtMonth ? debtState : null;
  const debtReport = currentDebt?.report ?? null;
  useEffect(() => {
    if (!roster?.players || !/^\d{4}-(0[1-9]|1[0-2])$/.test(debtMonth)) return;
    let active = true;
    void (async () => {
      try {
        const payments = await loadMonthlyPayments(client, roster.players!.map(player => player.id), debtMonth);
        if (allGroups && !roster.report) throw new Error("Не вдалося завантажити розподіл гравців за групами.");
        const sections = roster.report?.groups ?? scopedGroups.map(group => ({ id: group.id, label: groupCode(group), players: roster.players! }));
        const report = monthlyDebtReport(sections, payments);
        if (active) setDebtState({ roster, month: debtMonth, report, error: null });
      } catch (error) {
        if (active) setDebtState({ roster, month: debtMonth, report: null, error: error instanceof Error ? error.message : "Не вдалося завантажити оплати." });
      }
    })();
    return () => { active = false; };
  }, [allGroups, client, debtMonth, roster, scopedGroups]);

  function retryRoster() {
    setLoadedRoster(null);
    setRosterRequest((request) => request + 1);
  }

  function selectGroup(nextGroupId: string) {
    setLoadedRoster(null);
    setMessage(null);
    setScope(nextGroupId);
  }

  async function scopePlayerIds() {
    if (scope === "all") return null;
    const ids = await Promise.all(scopedGroups.map((item) => groupPlayerIds(client, item.id)));
    return [...new Set(ids.flat())];
  }

  async function audit(kind: ExportKind, filters: Record<string, unknown>) {
    await client.from("export_jobs").insert({
      export_type: kind,
      filters: {
        ...filters,
        group_id: allGroups ? null : groupId,
        all_groups: scope === "all",
        scope,
        group_ids: scopedGroups.map((item) => item.id),
      },
      status: "completed",
      created_by: profile.id,
      completed_at: new Date().toISOString(),
    });
  }

  async function exportGroup(format: "csv" | "pdf") {
    const report = roster?.report;
    if (!roster?.players || busy === "group" || (format === "pdf" && allGroups && !report)) return;
    setBusy("group");
    setMessage(null);
    try {
      if (format === "pdf" && allGroups && report) {
        const pdf = await createGroupedRosterReportPdf({
          title: "Список гравців усіх груп",
          subtitle: `Активні гравці · Станом на ${formatDate(report.day)}`,
          totalPlayers: report.totalPlayers,
          summaryNote: rosterOverlapNote(report),
          headers: ["№", "ПІБ", "Дата\nнародження", "Рік\nнародження", "Амплуа", "Провідна\nнога"],
          columnWeights: [0.48, 2.25, 1.42, 1.42, 1.21, 1.12],
          groups: report.groups.map((item) => ({
            label: item.label,
            rows: item.players.map((player, index) => [
              index + 1, player.full_name, player.birth_date?.split("-").reverse().join(".") ?? "",
              player.birth_date?.slice(0, 4) || player.birth_year || "", player.position ?? "", player.dominant_foot ?? "",
            ]),
          })),
        });
        downloadBlob(`ЧЕМПІОН_${selectionFileLabel}_гравці.pdf`, pdf);
        setMessage({ kind: "success", text: "PDF зі зведенням і списками груп завантажено." });
        await audit("group", { format, rows: report.totalMemberships, unique_players: report.totalPlayers, groups: report.groups.length });
        return;
      }
      const rows = players.map((player) => ({
        "Група": playerGroupCode(player),
        "ПІБ": player.full_name,
        "Дата народження": player.birth_date ? formatDate(player.birth_date) : "",
        "Рік народження": player.birth_date ? new Date(player.birth_date).getFullYear() : player.birth_year ?? "",
        "Амплуа": player.position ?? "",
        "Провідна нога": player.dominant_foot ?? "",
      }));
      if (format === "csv") {
        downloadText(`ЧЕМПІОН_${selectionFileLabel}_гравці.csv`, toCsv(rows), "text/csv;charset=utf-8");
      } else {
        const pdf = await createTableReportPdf({
          title: `Список команди ${selectionLabel}`,
          subtitle: selectionLabel,
          headers: ["Група", "ПІБ", "Дата народження", "Рік народження", "Амплуа", "Провідна нога"],
          rows: rows.map(Object.values),
          columnWeights: [0.8, 2.1, 1.2, 1.1, 1.3, 1.2],
          emptyMessage: "Дані не внесено",
        });
        downloadBlob(`ЧЕМПІОН_${selectionFileLabel}_гравці.pdf`, pdf);
        setMessage({ kind: "success", text: "PDF зі списком гравців завантажено." });
      }
      await audit("group", { format, rows: rows.length });
    } catch (error) {
      setMessage({ kind: "error", text: error instanceof Error ? error.message : "Не вдалося сформувати список гравців." });
    } finally {
      setBusy(null);
    }
  }

  async function exportPlayer() {
    const player = players.find((item) => item.id === playerId);
    if (!player || busy) return;
    const filter: ProfileExportFilter = { mode: profilePeriod, year: profileYear, from: profileFrom, to: profileTo };
    try { profileExportRange(filter); } catch (error) { setMessage({ kind: "error", text: (error as Error).message }); return; }
    setBusy("player");
    setMessage(null);
    try {
      // Paginate the complete history rather than accepting the Data API's first 1000 rows.
      async function historyRows(table: "physical_test_results" | "game_activity_results", fields: string, order: string) {
        const rows: unknown[] = [];
        for (let offset = 0; ; offset += 1000) {
          const result = await client.from(table).select(fields).eq("player_id", player!.id).order(order, { ascending: true }).order("id", { ascending: true }).range(offset, offset + 999);
          if (result.error) throw new Error("Не вдалося завантажити історію результатів для PDF.");
          rows.push(...(result.data ?? []));
          if ((result.data ?? []).length < 1000) return rows;
        }
      }
      const [guardianResult, tests, activity, photoResult] = await Promise.all([
        client.from("guardians").select("full_name, relation, phone, email").eq("player_id", player.id),
        historyRows("physical_test_results", "measured_on, metric_name, field_name, value, unit", "measured_on"),
        historyRows("game_activity_results", "period, metric_name, value", "period"),
        Promise.resolve(client.from("player_photos").select("file_assets!inner(bucket, object_path, scan_status)").eq("player_id", player.id).eq("is_current", true).eq("file_assets.scan_status", "clean").maybeSingle()).catch(() => ({ data: null, error: { message: "Photo unavailable" } })),
      ]);
      if (guardianResult.error) throw new Error("Контакти профілю для PDF не завантажено.");
      const guardians = guardianResult.data ?? [];
      let photo: Blob | null = null;
      let photoWarning = Boolean(photoResult.error);
      const asset = firstRelation((photoResult.data as unknown as { file_assets?: CurrentPhotoRow["file_assets"] | CurrentPhotoRow["file_assets"][] } | null)?.file_assets);
      if (asset?.scan_status === "clean") {
        try { const download = await client.storage.from(asset.bucket).download(asset.object_path); photo = download.data; photoWarning ||= Boolean(download.error || !photo); }
        catch { photoWarning = true; }
      }
      const history = playerProfileHistory(tests as ProfilePhysicalResult[], activity as ProfileActivityResult[], filter);
      const playerGroup = firstRelation(player.groups);
      const { pdf, photoUnavailable, emblemUnavailable } = await createPlayerProfilePdf({
        fullName: player.full_name,
        details: [
          ["Дата народження", player.birth_date ? assessmentLabel(player.birth_date) : player.birth_year ? `${player.birth_year} (повна дата невідома)` : "Не внесено"],
          ["Група", playerGroup ? groupLabel(playerGroup) : "Не вказано"],
          ["Амплуа", player.position || "Не внесено"],
          ["Сезон", playerGroup?.season || "Не вказано"],
          ["Провідна нога", player.dominant_foot || "Не внесено"],
        ],
        coachNote: player.coach_note || "Характеристику не внесено.",
        coachNoteAt: player.coach_note_updated_at ? formatDate(player.coach_note_updated_at) : undefined,
        coachNoteAuthor: player.coach_note_author_name ?? undefined,
        rangeLabel: history.range.label, history, photo,
        guardians: guardians.map((guardian) => [guardian.relation, guardian.full_name, guardian.phone, guardian.email].filter(Boolean).join(" · ")),
      });
      downloadBlob(`ЧЕМПІОН_профіль_${player.full_name}.pdf`, pdf);
      await audit("player", { player_id: player.id, format: "pdf", period: history.range.label });
      const warnings = [photoWarning || photoUnavailable ? "Фото тимчасово недоступне." : "", emblemUnavailable ? "Емблема тимчасово недоступна." : "", history.undatedExcluded ? "Записи без точної дати доступні в режимі «Уся історія»." : ""].filter(Boolean);
      setMessage({ kind: warnings.length ? "warning" : "success", text: `PDF профілю ${player.full_name} завантажено.${warnings.length ? ` ${warnings.join(" ")}` : ""}` });
    } catch (error) {
      setMessage({ kind: "error", text: error instanceof Error ? error.message : "PDF профілю не сформовано." });
    } finally {
      setBusy(null);
    }
  }

  async function exportDataset(kind: "tests" | "activity", format: "csv" | "pdf") {
    setBusy(kind);
    setMessage(null);
    try {
      let query = kind === "tests"
        ? client.from("physical_test_results").select("measured_on, metric_name, field_name, value, unit, players!inner(full_name, birth_date, birth_year, group_id, groups(code, display_code, cohort_birth_year, season))")
        : client.from("game_activity_results").select("period, metric_name, value, players!inner(full_name, birth_date, birth_year, group_id, groups(code, display_code, cohort_birth_year, season))");
      const ids = await scopePlayerIds();
      if (ids?.length) query = query.in("player_id", ids);
      const result = ids && !ids.length ? { data: [], error: null } : await query;
      if (result.error) throw new Error("Не вдалося сформувати експорт.");
      const raw = (result.data ?? []) as unknown as Array<{
        measured_on?: string;
        period?: string;
        metric_name: string;
        field_name?: string;
        value: string;
        unit?: string | null;
        players: { full_name: string; birth_date: string | null; birth_year: number | null; groups: { code: string; display_code?: string | null } };
      }>;
      const rows = raw.map((row) => kind === "tests"
        ? { "Група": groupCode(row.players.groups), "Гравець": row.players.full_name, "Дата народження": row.players.birth_date ? formatDate(row.players.birth_date) : "", "Рік народження": row.players.birth_year ?? "", "Дата": row.measured_on ?? "", "Тест": row.metric_name, "Поле результату": row.field_name ?? "", "Значення": row.value, "Одиниця": row.unit ?? "" }
        : { "Група": groupCode(row.players.groups), "Гравець": row.players.full_name, "Дата народження": row.players.birth_date ? formatDate(row.players.birth_date) : "", "Рік народження": row.players.birth_year ?? "", "Період": row.period ?? "", "Показник": row.metric_name, "Значення": row.value });
      if (format === "csv") {
        downloadText(`ЧЕМПІОН_${selectionFileLabel}_${kind}.csv`, toCsv(rows), "text/csv;charset=utf-8");
      } else {
        const isTests = kind === "tests";
        const pdf = await createTableReportPdf({
          title: isTests ? "Тестування фізичної підготовленості" : "Складові ігрової діяльності",
          subtitle: selectionLabel,
          headers: isTests
            ? ["Група", "Гравець", "Дата народження", "Рік народження", "Дата", "Тест", "Поле результату", "Значення", "Одиниця"]
            : ["Група", "Гравець", "Дата народження", "Рік народження", "Період", "Показник", "Значення"],
          rows: rows.map(Object.values),
          columnWeights: isTests ? [0.8, 1.8, 1.1, 1.0, 1.1, 1.5, 1.5, 0.9, 0.8] : [0.8, 1.8, 1.1, 1.0, 1.1, 2.2, 0.9],
          emptyMessage: "Дані не внесено",
        });
        downloadBlob(`ЧЕМПІОН_${selectionFileLabel}_${kind}.pdf`, pdf);
        setMessage({ kind: "success", text: rows.length ? "PDF-звіт завантажено." : "PDF-звіт завантажено з повідомленням «Дані не внесено»." });
      }
      await audit(kind, { format, rows: rows.length });
    } catch (error) {
      setMessage({ kind: "error", text: error instanceof Error ? error.message : "PDF-звіт не сформовано." });
    } finally {
      setBusy(null);
    }
  }

  async function exportDebts(format: "csv" | "pdf") {
    if (!debtReport || busy === "debts") return;
    setBusy("debts");
    setMessage(null);
    try {
      const rows = debtReport.groups.flatMap(group => group.players.map(player => ({
        "Група": group.label,
        "Гравець": player.full_name,
        "Місяць": formatMonth(debtMonth),
        "Оплата": "Не сплачено",
      })));
      if (format === "csv") {
        downloadText(`ЧЕМПІОН_${selectionFileLabel}_заборгованість_${debtMonth}.csv`, toCsv(rows), "text/csv;charset=utf-8");
      } else {
        const pdf = await createGroupedRosterReportPdf({
          title: "Заборгованість за групами",
          subtitle: `${selectionLabel} · ${formatMonth(debtMonth)}`,
          totalPlayers: debtReport.totalPlayers,
          totalLabel: "Не сплатили",
          summaryTitle: "Заборгованість за групами",
          countColumnLabel: "Не сплатили",
          groupsHeading: "Боржники за групами",
          emptyMessage: "Заборгованостей за вибраний місяць немає.",
          headers: ["№", "Гравець", "Місяць", "Оплата"],
          groups: debtReport.groups.map(group => ({ label: group.label, rows: group.players.map((player, index) => [index + 1, player.full_name, formatMonth(debtMonth), "Не сплачено"]) })),
          columnWeights: [0.4, 3, 1.5, 1.2],
        });
        downloadBlob(`ЧЕМПІОН_${selectionFileLabel}_заборгованість_${debtMonth}.pdf`, pdf);
      }
      await audit("debts", { format, players: debtReport.totalPlayers, month: `${debtMonth}-01`, grouped: true });
      setMessage({ kind: "success", text: rows.length ? "Звіт про заборгованість за групами завантажено." : "Заборгованостей за вибраний місяць немає." });
    } catch (error) {
      setMessage({ kind: "error", text: error instanceof Error ? error.message : "Звіт про заборгованість не сформовано." });
    } finally { setBusy(null); }
  }

  async function exportMonthlyStars() {
    setBusy("monthly-star");
    setMessage(null);
    try {
      let awardQuery = client
        .from("monthly_star_awards")
        .select("player_id, players!inner(id, full_name), groups!inner(code, display_code, cohort_birth_year, season), monthly_star_themes!inner(title)")
        .eq("month", `${starMonth}-01`)
        .is("revoked_at", null);
      if (scope !== "all") awardQuery = awardQuery.in("group_id", scopedGroups.map((item) => item.id));
      const awardResult = scope !== "all" && !scopedGroups.length ? { data: [], error: null } : await awardQuery;
      if (awardResult.error) throw new Error("Не вдалося завантажити перелік нагороджених гравців.");

      const awards = ((awardResult.data ?? []) as unknown as MonthlyStarExportRow[]).sort((left, right) => (
        groupCode(left.groups).localeCompare(groupCode(right.groups), "uk-UA")
        || left.players.full_name.localeCompare(right.players.full_name, "uk-UA")
      ));
      if (!awards.length) {
        const pdf = await createTableReportPdf({
          title: "Нагороди «Зірка місяця»",
          subtitle: `${formatMonth(starMonth)} · ${selectionLabel}`,
          headers: ["Стан"],
          rows: [],
          emptyMessage: "Дані не внесено",
        });
        downloadBlob(`ЧЕМПІОН_Зірка_місяця_${starMonth}_${selectionFileLabel}_звіт.pdf`, pdf);
        await audit("monthly-star", { month: `${starMonth}-01`, format: "pdf-empty", awards: 0, sheets: 1 });
        setMessage({ kind: "success", text: "PDF завантажено з повідомленням «Дані не внесено»." });
        return;
      }

      const playerIds = [...new Set(awards.map((award) => award.player_id))];
      const photoResult = await client
        .from("player_photos")
        .select("player_id, file_assets!inner(bucket, object_path, scan_status)")
        .in("player_id", playerIds)
        .eq("is_current", true)
        .eq("file_assets.scan_status", "clean");
      if (photoResult.error) throw new Error("Не вдалося перевірити фотографії нагороджених гравців.");

      const currentPhotos = new Map(
        ((photoResult.data ?? []) as unknown as CurrentPhotoRow[]).map((photo) => [photo.player_id, photo.file_assets]),
      );
      const missingPhotoAwards = awards.filter((award) => !currentPhotos.has(award.player_id));
      if (missingPhotoAwards.length) {
        const playersWithoutPhotos = [...new Set(missingPhotoAwards.map((award) => `${award.players.full_name} (${groupCode(award.groups)})`))];
        setMessage({ kind: "error", text: `PDF не сформовано. Додайте фото у профілі: ${playersWithoutPhotos.join(", ")}.` });
        return;
      }

      const downloadedPhotos = await Promise.all(awards.map(async (award) => {
        const asset = currentPhotos.get(award.player_id)!;
        const result = await client.storage.from(asset.bucket).download(asset.object_path);
        return { award, photo: result.error ? null : result.data };
      }));
      const unavailablePhotos = downloadedPhotos.filter((item) => !item.photo);
      if (unavailablePhotos.length) {
        const playerNames = [...new Set(unavailablePhotos.map(({ award }) => `${award.players.full_name} (${groupCode(award.groups)})`))];
        setMessage({ kind: "error", text: `PDF не сформовано. Не вдалося завантажити фото: ${playerNames.join(", ")}. Перевірте фото у профілі.` });
        return;
      }

      const pdf = await createMonthlyStarAwardPdf(downloadedPhotos.map(({ award, photo }) => ({
        fullName: award.players.full_name,
        groupCode: groupCode(award.groups),
        themeTitle: award.monthly_star_themes.title,
        photo: photo!,
      })));
      const awardCountsByGroup = awards.reduce((counts, award) => counts.set(groupCode(award.groups), (counts.get(groupCode(award.groups)) ?? 0) + 1), new Map<string, number>());
      const sheetCount = [...awardCountsByGroup.values()].reduce((total, count) => total + Math.ceil(count / 2), 0);
      downloadBlob(`ЧЕМПІОН_Зірка_місяця_${starMonth}_${selectionFileLabel}_A4_2xA5.pdf`, pdf);
      await audit("monthly-star", { month: `${starMonth}-01`, format: "pdf-a4-two-a5", awards: awards.length, sheets: sheetCount });
      setMessage({ kind: "success", text: `PDF A4 сформовано: ${awards.length} нагород на ${sheetCount} арк.` });
    } catch (error) {
      setMessage({ kind: "error", text: error instanceof Error ? error.message : "PDF нагород не сформовано." });
    } finally {
      setBusy(null);
    }
  }

  async function exportUniform() {
    setBusy("uniform"); setMessage(null);
    try {
    const ids = await scopePlayerIds();
    const orders = await loadUniformOrders(client, ids ?? undefined);
    const rows = orders.flatMap((request) => {
      return (request.uniform_request_items ?? []).map((item) => {
        const total = uniformTotals([item]);
        return { "Заявка": request.id, "Гравець": request.players?.full_name ?? "", "Команда": request.players?.groups ? groupCode(request.players.groups) : "", "Тренер": request.requester?.full_name ?? "", "Позиція": uniformItemName(item), "Колір": item.color ?? "", "Розмір": item.size, "Кількість": item.quantity, "Ціна за 1 шт., грн": item.unit_price ?? "Уточнюється", "Нанести номер": item.print_number ?? "", "Нанести прізвище": item.surname_print ?? "", "Номер за 1 шт., грн": item.print_number == null ? "" : item.number_print_price ?? "Уточнюється", "Прізвище за 1 шт., грн": item.surname_print ? item.surname_print_price ?? 0 : "", "Сума позиції, грн": total.unknown ? `${total.total} + уточнення` : total.total, "Стан": UNIFORM_STATUS_LABELS[request.status], "Коментар адміністратора": request.admin_note ?? "" };
      });
    });
    downloadText(`ЧЕМПІОН_${selectionFileLabel}_форма.csv`, toCsv(rows), "text/csv;charset=utf-8");
    await audit("uniform", { format: "csv" });
    } catch { setMessage({ kind: "error", text: "Не вдалося сформувати звіт про форму." }); }
    finally { setBusy(null); }
  }

  async function exportOperations() {
    if (busy === "operations") return;
    setBusy("operations"); setMessage(null);
    try {
      const start = new Date();
      start.setDate(start.getDate() - 30);
      let query = client.from("operational_items").select(OPERATIONAL_REPORT_SELECT).neq("item_type", "conflict").neq("item_type", "reschedule").gte("created_at", start.toISOString());
      if (scope !== "all") query = query.in("group_id", scopedGroups.map((item) => item.id));
      const result = scope !== "all" && !scopedGroups.length ? { data: [], error: null } : await query.order("created_at", { ascending: false });
      if (result.error) throw result.error;
      const rows = ((result.data ?? []) as unknown as import("@/lib/domain/types").OperationalItem[]).filter(operationalItemIsVisible).map((item) => { const row = operationalReportRow(item); return { "Дата": row.date, "Вікова група": row.group, "Тренер": row.coach, "Що потрібно зробити / коментар": row.action, "Подія / ситуація": row.context, "Стан": row.status }; });
      downloadText(`ЧЕМПІОН_${selectionFileLabel}_операційний_звіт.csv`, toCsv(rows), "text/csv;charset=utf-8");
      await audit("operations", { period_days: 30, format: "csv" });
    } catch {
      setMessage({ kind: "error", text: "Не вдалося сформувати звіт. Перевірте з’єднання й повторіть спробу." });
    } finally { setBusy(null); }
  }

  async function backup() {
    const passphrase = window.prompt("Задайте пароль резервної копії (щонайменше 12 символів). Збережіть його окремо: відновити втрачений пароль неможливо.");
    if (!passphrase) return;
    if (passphrase.length < 12) { setMessage({ kind: "error", text: "Пароль резервної копії має містити щонайменше 12 символів." }); return; }
    setBusy("backup");
    setMessage(null);
    try {
      const data = await collectApplicationBackup(client, profile.id);
      const encrypted = await encryptBackup(JSON.stringify(data), passphrase);
      downloadText(`ЧЕМПІОН_backup_${new Date().toISOString().slice(0, 10)}.encrypted.json`, JSON.stringify(encrypted), "application/json");
      await audit("backup", { tables: APPLICATION_BACKUP_TABLES.length, format: "encrypted-json", cipher: encrypted.cipher });
      setMessage({ kind: "success", text: "Зашифровану копію даних застосунку завантажено. Файли й облікові записи потребують окремої резервної копії." });
    } catch (error) {
      setMessage({ kind: "error", text: error instanceof Error ? error.message : "Резервну копію не сформовано." });
    } finally {
      setBusy(null);
    }
  }

  const cards: Array<{ kind: ExportKind; title: string; badge?: React.ReactNode; description: string; details?: React.ReactNode; actions: React.ReactNode }> = [
    {
      kind: "group",
      title: allGroups ? "Список усіх груп" : "Список команди",
      description: "Група, ПІБ, рік народження, амплуа та провідна нога.",
      details: <RosterExportSummary roster={roster} allGroups={allGroups} onRetry={retryRoster} />,
      actions: <><button onClick={() => void exportGroup("pdf")} disabled={busy === "group" || !roster?.players || (allGroups && !roster.report)}><Download />Завантажити PDF</button><button onClick={() => void exportGroup("csv")} disabled={busy === "group" || !roster?.players}><Download />CSV</button></>,
    },
    { kind: "player", title: "Профіль гравця", description: "Фото, характеристика тренера та динаміка результатів за датами. Контакти батьків збережено.", actions: <><div className="profile-export-period"><label><span>Період профілю</span><select aria-label="Період профілю" value={profilePeriod} onChange={(event) => setProfilePeriod(event.target.value as ProfileExportFilter["mode"])}><option value="all">Уся історія</option><option value="year">Окремий рік</option><option value="range">Діапазон дат</option></select></label>{profilePeriod === "year" && <label><span>Рік результатів</span><input aria-label="Рік результатів" type="number" min={1900} max={2199} value={profileYear} onChange={(event) => setProfileYear(event.target.value)} /></label>}{profilePeriod === "range" && <><label><span>Від дати</span><input aria-label="Від дати" type="date" value={profileFrom} onChange={(event) => setProfileFrom(event.target.value)} /></label><label><span>До дати</span><input aria-label="До дати" type="date" value={profileTo} onChange={(event) => setProfileTo(event.target.value)} /></label></>}</div><button onClick={() => void exportPlayer()} disabled={!playerId || busy === "player"}><Download />Завантажити PDF</button></> },
    { kind: "tests", title: "Тестування фізичної підготовленості", description: "Первинні результати вибраних груп без автоматичного рейтингу.", actions: <><button onClick={() => void exportDataset("tests", "pdf")} disabled={busy === "tests"}><Download />Завантажити PDF</button><button onClick={() => void exportDataset("tests", "csv")} disabled={busy === "tests"}><Download />CSV</button></> },
    { kind: "activity", title: "Складові ігрової діяльності", description: "Структуровані результати вибраних груп без загальної оцінки 50/50.", actions: <><button onClick={() => void exportDataset("activity", "pdf")} disabled={busy === "activity"}><Download />Завантажити PDF</button><button onClick={() => void exportDataset("activity", "csv")} disabled={busy === "activity"}><Download />CSV</button></> },
    { kind: "monthly-star", title: "Нагороди «Зірка місяця»", description: "Один PDF: дві вертикальні нагороди A5 для переможців групи поруч на одному горизонтальному аркуші A4. Фото автоматично береться з профілю гравця.", actions: <><label className="export-month-field"><span>Місяць нагородження</span><input type="month" value={starMonth} onChange={(event) => setStarMonth(event.target.value)} /></label><button onClick={() => void exportMonthlyStars()} disabled={!starMonth || busy === "monthly-star"}><Download />Завантажити PDF A4</button></> },
    { kind: "debts", title: "Заборгованість гравців", badge: <Pill tone="warning">{debtReport ? `Не сплатили: ${debtReport.totalPlayers}` : "Не сплатили: —"}</Pill>, description: "За вибраний місяць, окремо за кожною групою.", details: currentDebt?.error ? <div><p role="alert">{currentDebt.error}</p><button type="button" className="secondary-action small" onClick={retryRoster}>Повторити</button></div> : !debtReport ? <p role="status">Завантажуємо відомості про оплату…</p> : undefined, actions: <><label className="export-month-field"><span>Місяць оплати</span><input aria-label="Місяць заборгованості" type="month" value={debtMonth} onChange={event => setDebtMonth(event.target.value)} required /></label><button onClick={() => void exportDebts("pdf")} disabled={!debtReport || busy === "debts"}><Download />Завантажити PDF</button><button onClick={() => void exportDebts("csv")} disabled={!debtReport || busy === "debts"}><Download />CSV</button></> },
    { kind: "uniform", title: "Запити на форму", description: "Позиції, розміри, номери та стан підготовки у вибраних групах.", actions: <button onClick={() => void exportUniform()}><Download />CSV</button> },
    { kind: "operations", title: "План і загальний звіт", description: "Операційні ситуації вибраних груп за останні 30 днів.", actions: <button onClick={() => void exportOperations()}><Download />CSV</button> },
    { kind: "backup", title: "Адміністративна резервна копія", description: "Зашифрована копія даних застосунку. Файли та облікові записи зберігаються окремо.", actions: <button onClick={() => void backup()} disabled={busy !== null}><FileJson />Зашифрований JSON</button> },
  ];

  return <div className="workspace-stack">
    <WorkspaceHeader eyebrow="Друк і файли" title="Експорт" description="Файли містять дату формування, вибрані групи та назву клубу" actions={groups.length ? <GroupScopeSelect groups={groups} value={scope} onChange={selectGroup} /> : undefined} />
    {message && <StatusMessage kind={message.kind}>{message.text}</StatusMessage>}
    <section className="export-player-select"><label><span>Гравець для профілю</span><select value={playerId} onChange={(event) => setPlayerId(event.target.value)}><option value="">Оберіть гравця</option>{players.map((player) => <option value={player.id} key={player.id}>{player.full_name}{allGroups ? ` · ${playerGroupCode(player)}` : ""}</option>)}</select></label><Pill tone="plum">{selectionLabel}</Pill></section>
    {groups.length ? <div className="export-grid">{cards.map((card) => <article key={card.kind}><div><h2 className={card.badge ? "export-debt-title" : undefined}>{card.title}{card.badge}</h2><p>{card.description}</p></div>{card.details}<div className="export-actions">{card.actions}</div>{busy === card.kind && <small>Формування…</small>}</article>)}</div> : <EmptyState title="Групи не налаштовано" />}
  </div>;
}
