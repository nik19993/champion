"use client";

import type { SupabaseClient } from "@supabase/supabase-js";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { LoadingState, Modal, SearchField, StatusMessage } from "@/components/common/workspace-ui";
import { saveGoalkeeperMembership } from "@/lib/supabase/goalkeeper-membership";
import { membershipError } from "@/lib/domain/group-memberships";
import { groupCode } from "@/lib/domain/seasons";
import type { GroupSummary, Player, Profile } from "@/lib/domain/types";
import type { MembershipLabel } from "@/lib/supabase/group-roster";

export function PlayerMemberships({ client, player, profile, groups, onSaved }: { client: SupabaseClient; player: Player; profile?: Profile; groups: GroupSummary[]; onSaved?: () => void }) {
  const [labels, setLabels] = useState<MembershipLabel[]>([]);
  const [options, setOptions] = useState<Array<{ group_id: string; code: string }>>([]);
  const [selected, setSelected] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const request = useRef(0);
  const inFlight = useRef(false);
  const role = profile?.role;
  const invalidate = useCallback(() => { request.current++; }, []);
  const groupIds = groups.filter(group => group.group_kind === "goalkeeper").map(group => group.id).sort().join(",");
  const load = useCallback(async () => {
    const version = ++request.current;
    setLoading(true); setMessage(null);
    try {
      const result = await client.rpc("player_group_labels", { p_player_id: player.id }).abortSignal(AbortSignal.timeout(20000));
      if (result.error || !Array.isArray(result.data)) throw result.error ?? new Error("INVALID_RESPONSE");
      const rows = result.data as MembershipLabel[];
      const current = rows.find(row => !row.is_primary)?.group_id ?? "";
      const permitted = player.is_active && (role === "admin" || (role === "coach" && current && groupIds.split(",").includes(current)));
      let choices: Array<{ group_id: string; code: string }> = [];
      if (permitted) {
        const available = await client.rpc("goalkeeper_group_options", { p_player_id: player.id }).abortSignal(AbortSignal.timeout(20000));
        if (available.error || !Array.isArray(available.data)) throw available.error ?? new Error("INVALID_RESPONSE");
        choices = available.data as typeof choices;
      }
      if (version !== request.current) return;
      setLabels(rows); setSelected(current); setOptions(choices);
    } catch (error) { if (version === request.current) { setLabels([]); setOptions([]); setMessage(membershipError(error)); } }
    finally { if (version === request.current) setLoading(false); }
  }, [client, player.id, player.is_active, role, groupIds]);
  useEffect(() => { void load(); return invalidate; }, [load, invalidate]);
  const current = labels.find(row => !row.is_primary)?.group_id ?? "";
  const canManage = Boolean(player.is_active && (role === "admin" || (role === "coach" && current && groupIds.split(",").includes(current))));
  const canSave = canManage && !loading && !busy && options.length > 0;
  async function save(next: string) {
    if (!canManage || inFlight.current || loading || next === current) return;
    inFlight.current = true;
    setBusy(true); setMessage(null); setNotice(null);
    try {
      await saveGoalkeeperMembership(client, player.id, next || null, current || null);
      setConfirmRemove(false);
      setNotice(next ? "Воротарську групу змінено. Основна група збережена." : "Гравця прибрано лише з воротарської групи.");
      if (onSaved) onSaved(); else await load();
    } catch (error) { setMessage(membershipError(error)); }
    finally { inFlight.current = false; setBusy(false); }
  }
  return <section className="profile-section"><h3>Групи гравця</h3>{loading ? <LoadingState /> : <>
    <p><b>Основна група:</b> {labels.find(row => row.is_primary)?.code ?? "Не призначено"}</p>
    <p><b>Воротарська група:</b> {labels.find(row => !row.is_primary)?.code ?? "Не призначено"}</p>
    {canManage && <div className="form-stack"><label><span>Воротарська група для переведення</span><select aria-label="Воротарська група для переведення" disabled={!canSave} value={selected} onChange={event => { setSelected(event.target.value); setNotice(null); }}><option value="">Оберіть групу</option>{options.map(group => <option key={group.group_id} value={group.group_id}>{group.code}</option>)}</select></label><div className="membership-actions"><button className="secondary-action" type="button" disabled={!canSave || !selected || selected === current} onClick={() => void save(selected)}>{busy ? "Збереження…" : current ? "Перевести до воротарської групи" : "Зарахувати до воротарської групи"}</button>{current && <button className="danger-action" type="button" disabled={busy} onClick={() => { setMessage(null); setConfirmRemove(true); }}>Прибрати з воротарської групи</button>}</div></div>}
    <p className="muted">Склади незалежні: вилучення з однієї групи не вилучає гравця з іншої. Профіль та історія занять зберігаються.</p>
  </>}{notice && <StatusMessage kind="success">{notice}</StatusMessage>}{message && <><StatusMessage kind="error">{message}</StatusMessage><button className="text-action" disabled={busy} onClick={() => void load()}>Оновити склад груп</button></>}
    {confirmRemove && <Modal title="Прибрати з воротарської групи?" onClose={() => !busy && setConfirmRemove(false)} footer={<><button className="secondary-action" disabled={busy} onClick={() => setConfirmRemove(false)}>Скасувати</button><button className="primary-action" disabled={busy} onClick={() => void save("")}>{busy ? "Збереження…" : "Підтвердити вилучення"}</button></>}><p>Участь у воротарській групі завершиться. Гравець залишиться в основній групі, якщо він до неї зарахований. Його профіль та історія занять збережуться.</p>{message && <StatusMessage kind="error">{message}</StatusMessage>}</Modal>}
  </section>;
}

interface Candidate { id: string; full_name: string; birth_date: string | null; birth_year: number | null; groups?: {code:string;display_code?:string|null}|null; }

export function EnrollGoalkeeper({ client, group, onSaved }: { client: SupabaseClient; group: GroupSummary; onSaved: () => void }) {
  const [open, setOpen] = useState(false);
  const [players, setPlayers] = useState<Candidate[]>([]);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [search, setSearch] = useState("");
  const [playerId, setPlayerId] = useState("");
  const [error, setError] = useState<string | null>(null);
  const candidates = useMemo(() => players.filter((player) => player.full_name.toLocaleLowerCase("uk").includes(search.trim().toLocaleLowerCase("uk"))), [players, search]);
  async function begin() {
    setOpen(true); setLoading(true); setError(null); setPlayerId(""); setSearch("");
    try {
      const [rows, memberships] = await Promise.all([
        client.from("players").select("id,full_name,birth_date,birth_year,groups(code,display_code)").eq("is_active",true).order("full_name").limit(5000),
        client.from("player_group_memberships").select("player_id").is("active_to",null).limit(5000),
      ]);
      if (rows.error || memberships.error) throw rows.error ?? memberships.error;
      const assigned = new Set((memberships.data ?? []).map((row) => row.player_id));
      setPlayers(((rows.data ?? []) as unknown as Candidate[]).filter((row) => !assigned.has(row.id)));
    } catch (caught) { setError(membershipError(caught)); }
    finally { setLoading(false); }
  }
  async function save() {
    if (!playerId || busy || loading || error) return;
    setBusy(true);
    try {
      const result = await client.rpc("set_player_goalkeeper_group", { p_player_id: playerId, p_group_id: group.id, p_expected_group_id: null });
      if (result.error) throw result.error;
      setOpen(false); onSaved();
    } catch (caught) { setError(membershipError(caught)); }
    finally { setBusy(false); }
  }
  return <><button className="secondary-action" type="button" onClick={() => void begin()}>Додати наявного гравця</button>{open && <Modal title={`Додати до ${groupCode(group)}`} onClose={() => !busy && setOpen(false)} footer={<><button className="secondary-action" disabled={busy} onClick={() => setOpen(false)}>Скасувати</button><button className="primary-action" disabled={busy || loading || !playerId || Boolean(error)} onClick={() => void save()}>{busy ? "Збереження…" : "Додати до групи"}</button></>}>
    <p>Виберіть гравця вікової команди. Його основна група та профіль зберігаються.</p>
    {loading ? <LoadingState /> : <div className="form-stack"><SearchField value={search} onChange={setSearch} placeholder="Прізвище або ім’я" /><label><span>Гравець</span><select value={playerId} onChange={(event) => setPlayerId(event.target.value)}><option value="">Виберіть гравця</option>{candidates.map((player) => <option key={player.id} value={player.id}>{player.full_name} · {player.birth_date?.slice(0,4) ?? player.birth_year ?? "—"} · {groupCode(player.groups)}</option>)}</select></label><p className="muted">Показано гравців без воротарської групи. Змінити вже призначену групу можна у профілі гравця.</p></div>}
    {error && <StatusMessage kind="error">{error}</StatusMessage>}
  </Modal>}</>;
}
