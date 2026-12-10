"use client";

import { useWorkspaceRefresh, workspaceRefreshBlocked } from "@/lib/browser/use-automatic-refresh";

import { assessmentLabel } from "@/lib/domain/player-profile-report";

import { PlayerMemberships } from "@/components/admin/goalkeeper-membership";
import { loadGroupPlayers } from "@/lib/supabase/group-roster";
import type { SupabaseClient } from "@supabase/supabase-js";
import Image from "next/image";
import { Camera, Check, ChevronRight, ImagePlus, Mail, Phone, UserRound } from "lucide-react";
import { ChangeEvent, FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { EmptyState, GroupSelect, LoadingState, Modal, Pill, SearchField, StatusMessage, Tabs, WorkspaceHeader } from "@/components/common/workspace-ui";
import { DraftStatus, SaveStateLabel, type DraftState, type SaveState } from "@/components/common/save-feedback";
import { PlayerProfileEditor, GuardianEditor } from "@/components/coach/player-profile-editor";
import type { UniformRosterOrder } from "@/lib/domain/uniform";
import { PlayerUniformStatus } from "@/components/common/player-uniform-status";
import { groupCode } from "@/lib/domain/seasons";
import { MonthlyStarGroupPanel, PlayerAchievementBehavior } from "@/components/star/monthly-star";
import { formatDate, formatMonth, safeError, toMonthInput } from "@/lib/domain/format";
import type { FileAsset, GroupSummary, Guardian, Player, Profile } from "@/lib/domain/types";
import { CoachUniform } from "@/components/coach/coach-uniform";
import { clearDraft, draftKey, readDraft, writeDraft } from "@/lib/offline/drafts";
import { deletePrivateFile, uploadPrivateFile } from "@/lib/supabase/files";

interface Props { client: SupabaseClient; profile: Profile; groups: GroupSummary[]; }
type PlayerTab = "list" | "payments" | "uniform" | "monthly-star";
type Relation<T> = T | T[] | null;

interface PlayerWithUniform extends Player {
  uniform_requests?: Relation<UniformRosterOrder>;
  player_photos?: Array<{ is_current: boolean; file_assets?: { bucket: string; object_path: string } | null }>;
}

export function CoachPlayers({ client, profile, groups }: Props) {
  const playerRequest = useRef(0);
  const photoCache = useRef({ key: "", at: 0 });
  const [tab, setTab] = useState<PlayerTab>("list");
  const [groupId, setGroupId] = useState(groups[0]?.id ?? "");
  const [players, setPlayers] = useState<PlayerWithUniform[]>([]);
  const [photoUrls, setPhotoUrls] = useState<Record<string, string>>({});
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [newPlayerOpen, setNewPlayerOpen] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [selectedPlayer, setSelectedPlayer] = useState<PlayerWithUniform | null>(null);

  useEffect(() => { if (!groupId && groups[0]) setGroupId(groups[0].id); }, [groupId, groups]);
  const load = useCallback(async (silent = false) => {
    const ticket = ++playerRequest.current;
    if (!groupId) { setPlayers([]); setLoading(false); return; }
    if (!silent) setLoading(true); setError(null);
    const result = await loadGroupPlayers(client, groupId, "id, group_id, full_name, first_name, last_name, middle_name, birth_date, birth_year, position, dominant_foot, coach_note, coach_note_author_id, coach_note_author_name, coach_note_updated_at, is_active, updated_at, groups(code, display_code, cohort_birth_year, season), uniform_requests(id, status, uniform_request_items(catalog_item_id, item_name, quantity, uniform_catalog_items(name))), player_photos(is_current, file_assets(bucket, object_path))");
    if (ticket !== playerRequest.current || (silent && workspaceRefreshBlocked(document))) return;
    setLoading(false);
    if (result.error) { setError("Не вдалося завантажити список гравців."); return; }
    const next = (result.data ?? []) as unknown as PlayerWithUniform[];
    setPlayers(current => JSON.stringify(current) === JSON.stringify(next) ? current : next);
    const photoKey = JSON.stringify([groupId, next.map(player => [player.id, player.player_photos])]);
    if (photoKey === photoCache.current.key && Date.now() - photoCache.current.at < 480000) return;
    const urls: Record<string, string> = {};
    await Promise.all(next.map(async (player) => {
      const asset = player.player_photos?.find((photo) => photo.is_current)?.file_assets;
      if (!asset) return;
      const signed = await client.storage.from(asset.bucket).createSignedUrl(asset.object_path, 600, { transform: { width: 160, height: 160, resize: "cover" } });
      if (signed.data?.signedUrl) urls[player.id] = signed.data.signedUrl;
    }));
    if (ticket === playerRequest.current) { setPhotoUrls(urls); photoCache.current = { key: photoKey, at: Date.now() }; }
  }, [client, groupId]);
  useEffect(() => { const requests = playerRequest; void load(); return () => { requests.current++; }; }, [load]);
  const refresh = useCallback(() => load(true), [load]);
  useWorkspaceRefresh(refresh, !loading && !newPlayerOpen && !selectedPlayer);

  const filtered = useMemo(() => {
    const query = search.trim().toLocaleLowerCase("uk-UA");
    return query ? players.filter((player) => `${player.full_name} ${player.position ?? ""}`.toLocaleLowerCase("uk-UA").includes(query)) : players;
  }, [players, search]);
  const selectedGroup = groups.find((group) => group.id === groupId) ?? groups[0];

  return <div className="workspace-stack"><WorkspaceHeader title="Гравці" description="Список, щомісячні оплати, форма та «Зірка місяця»" actions={groups.length ? <><GroupSelect groups={groups} value={groupId} onChange={setGroupId} />{groups.find((group) => group.id === groupId)?.group_kind !== "goalkeeper" && <button className="secondary-action" type="button" onClick={() => setNewPlayerOpen(true)}>Додати гравця</button>}</> : undefined} /><Tabs label="Розділи гравців" value={tab} onChange={(next) => { setTab(next); if (next === "list") void load(); }} items={[{ value: "list", label: "Список гравців", badge: players.length }, { value: "payments", label: "Оплати" }, { value: "uniform", label: "Форма" }, { value: "monthly-star", label: "Зірка місяця" }]} />{notice && <StatusMessage kind="success">{notice}</StatusMessage>}{error && <StatusMessage kind="error">{error}</StatusMessage>}{loading ? <LoadingState label="Завантажуємо гравців…" /> : tab === "list" ? <><SearchField value={search} onChange={setSearch} placeholder="Пошук за прізвищем або амплуа" />{filtered.length ? <div className="player-grid">{filtered.map((player) => { return <article className="player-list-entry" key={player.id}><button className="player-card" type="button" onClick={() => setSelectedPlayer(player)}>{photoUrls[player.id] ? <Image unoptimized width={64} height={64} src={photoUrls[player.id]} alt="" /> : <span className="avatar-placeholder"><UserRound /></span>}<div><h2>{player.full_name}</h2><p>{player.birth_date ? new Date(player.birth_date).getFullYear() : player.birth_year ?? "Рік не вказано"} · {player.position || "Амплуа не вказано"}</p><PlayerUniformStatus orders={player.uniform_requests} /></div><ChevronRight aria-hidden="true" /></button></article>; })}</div> : <EmptyState title="Гравців не знайдено" />}</> : tab === "payments" ? <PaymentsPanel client={client} profile={profile} players={players} /> : tab === "uniform" ? <CoachUniform client={client} profile={profile} players={players} /> : selectedGroup ? <section className="panel-section"><MonthlyStarGroupPanel client={client} profile={profile} group={selectedGroup} /></section> : <EmptyState title="Групу не вибрано" />}{selectedPlayer && <PlayerDetails client={client} profile={profile} transferGroups={groups} contextGroupId={groupId} player={selectedPlayer} photoUrl={photoUrls[selectedPlayer.id]} onPhotoSaved={() => void load()} onProfileSaved={() => { setSelectedPlayer(null); setNotice("Зміни гравця збережено."); void load(); }} onClose={() => setSelectedPlayer(null)} />}{newPlayerOpen && <PlayerProfileEditor client={client} groupId={groupId} onClose={() => setNewPlayerOpen(false)} onSaved={() => { setNotice("Гравця додано."); void load(); }} />}</div>;
}

const PLAYER_PHOTO_SOURCE_LIMIT = 25 * 1024 * 1024;
const PLAYER_PHOTO_OUTPUT_LIMIT = 8 * 1024 * 1024;

function normalizePlayerPhoto(file: File) {
  return new Promise<File>((resolve, reject) => {
    const extension = file.name.split(".").pop()?.toLocaleLowerCase("en-US") ?? "";
    if (!file.type.startsWith("image/") && !["jpg", "jpeg", "png", "webp", "heic", "heif"].includes(extension)) {
      reject(new Error("Оберіть файл зображення."));
      return;
    }
    if (file.size > PLAYER_PHOTO_SOURCE_LIMIT) {
      reject(new Error("Початкове фото завелике. Максимальний розмір — 25 МБ."));
      return;
    }

    const objectUrl = URL.createObjectURL(file);
    const image = document.createElement("img");
    image.onload = () => {
      try {
        const longestSide = Math.max(image.naturalWidth, image.naturalHeight);
        const scale = Math.min(1, 1800 / longestSide);
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
        canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
        const context = canvas.getContext("2d");
        if (!context) throw new Error("Цей браузер не підтримує підготовку фото.");
        context.fillStyle = "#ffffff";
        context.fillRect(0, 0, canvas.width, canvas.height);
        context.imageSmoothingEnabled = true;
        context.imageSmoothingQuality = "high";
        context.drawImage(image, 0, 0, canvas.width, canvas.height);
        canvas.toBlob((blob) => {
          URL.revokeObjectURL(objectUrl);
          if (!blob) {
            reject(new Error("Фото не вдалося підготувати. Виберіть JPG, PNG або WebP."));
            return;
          }
          if (blob.size > PLAYER_PHOTO_OUTPUT_LIMIT) {
            reject(new Error("Підготовлене фото завелике. Виберіть інше зображення."));
            return;
          }
          const baseName = file.name.replace(/\.[^.]+$/, "") || "player-photo";
          resolve(new File([blob], `${baseName}.jpg`, { type: "image/jpeg", lastModified: Date.now() }));
        }, "image/jpeg", 0.9);
      } catch (error) {
        URL.revokeObjectURL(objectUrl);
        reject(error);
      }
    };
    image.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error("Цей формат фото не читається на пристрої. Виберіть JPG/PNG або зробіть нове фото камерою."));
    };
    image.src = objectUrl;
  });
}

function PlayerPhotoEditor({ client, profile, player, photoUrl, onSaved }: { client: SupabaseClient; profile: Profile; player: Player; photoUrl?: string; onSaved: () => void | Promise<void> }) {
  const cameraInput = useRef<HTMLInputElement>(null);
  const galleryInput = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ kind: "success" | "error"; text: string } | null>(null);

  async function choosePhoto(event: ChangeEvent<HTMLInputElement>) {
    const source = event.target.files?.[0];
    event.target.value = "";
    if (!source) return;
    setBusy(true);
    setMessage(null);
    let asset: FileAsset | null = null;
    try {
      const photo = await normalizePlayerPhoto(source);
      asset = await uploadPrivateFile(client, photo, {
        bucket: "player-photos",
        ownerId: profile.id,
        groupId: player.group_id,
        age: null,
        contextType: "player_photo",
      });
      const result = await client.rpc("set_player_photo", { p_player_id: player.id, p_file_asset_id: asset.id });
      if (result.error) throw result.error;
      setMessage({ kind: "success", text: "Фото гравця оновлено." });
      await onSaved();
      setOpen(false);
    } catch (error) {
      if (asset) {
        try {
          await deletePrivateFile(client, asset);
        } catch {
          /* The unattached asset remains private and can be cleaned up by an administrator. */
        }
      }
      const detail = error instanceof Error ? error.message : "";
      setMessage({
        kind: "error",
        text: detail.includes("row-level security")
          ? "Фото не завантажено через обмеження доступу. Оновіть сторінку та повторіть дію."
          : detail || "Фото не завантажено. Перевірте формат і повторіть дію.",
      });
    } finally {
      setBusy(false);
    }
  }

  return <>
    <button type="button" className="player-photo-trigger" onClick={() => { setMessage(null); setOpen(true); }} aria-label={photoUrl ? `Змінити фото гравця ${player.full_name}` : `Додати фото гравця ${player.full_name}`}>
      {photoUrl ? <Image unoptimized width={112} height={112} src={photoUrl} alt={`Фото ${player.full_name}`} /> : <span className="profile-avatar"><UserRound /></span>}
      <span className="player-photo-badge" aria-hidden="true"><Camera size={16} /></span>
    </button>
    {open && <Modal title="Фото гравця" onClose={() => !busy && setOpen(false)} footer={<button type="button" className="secondary-action" onClick={() => setOpen(false)} disabled={busy}>Закрити</button>}>
      <div className="player-photo-picker">
        <p>Зробіть фото телефоном або виберіть готове з галереї.</p>
        <input ref={cameraInput} className="sr-only" type="file" accept="image/*" capture="environment" onChange={(event) => void choosePhoto(event)} disabled={busy} />
        <input ref={galleryInput} className="sr-only" type="file" accept="image/jpeg,image/png,image/webp,image/heic,image/heif,.jpg,.jpeg,.png,.webp,.heic,.heif" onChange={(event) => void choosePhoto(event)} disabled={busy} />
        <button type="button" className="primary-action" onClick={() => cameraInput.current?.click()} disabled={busy}><Camera size={17} />{busy ? "Обробляємо…" : "Сфотографувати"}</button>
        <button type="button" className="secondary-action" onClick={() => galleryInput.current?.click()} disabled={busy}><ImagePlus size={17} />Вибрати з галереї</button>
        {message && <StatusMessage kind={message.kind}>{message.text}</StatusMessage>}
      </div>
    </Modal>}
  </>;
}

export function PlayerDetails({ client, profile, player, transferGroups = [], contextGroupId, photoUrl, onPhotoSaved, onProfileSaved, onClose }: { client: SupabaseClient; profile?: Profile; player: Player; transferGroups?: GroupSummary[]; contextGroupId?: string; photoUrl?: string; onPhotoSaved?: () => void | Promise<void>; onProfileSaved?: () => void; onClose: () => void }) {
  const [editing, setEditing] = useState(false);
  const [editingGuardian, setEditingGuardian] = useState<Guardian | "new" | null>(null);
  const [contactVersion, setContactVersion] = useState(0);
  const [profileError, setProfileError] = useState<string | null>(null);
  const [archiveConfirm, setArchiveConfirm] = useState(false);
  const [archiveBusy, setArchiveBusy] = useState(false);
  const canManage = Boolean(profile && onProfileSaved && player.is_active && (profile.role === "admin" || (player.group_id && transferGroups.some((group) => group.id === player.group_id))));
  const [transferOpen, setTransferOpen] = useState(false);
  const [targetGroupId, setTargetGroupId] = useState("");
  const [transferBusy, setTransferBusy] = useState(false);
  const destinations = transferGroups.filter(group => group.group_kind !== "goalkeeper" && group.id !== player.group_id);
  const [guardians, setGuardians] = useState<Guardian[]>([]);
  const [tests, setTests] = useState<Array<{ id: string; measured_on: string; metric_name: string; field_name: string; value: string; unit?: string | null }>>([]);
  const [activity, setActivity] = useState<Array<{ id: string; period: string; metric_name: string; value: string }>>([]);
  const [loading, setLoading] = useState(true);
  const [coachNote, setCoachNote] = useState(player.coach_note ?? "");
  const [coachNoteAuthor, setCoachNoteAuthor] = useState(player.coach_note_author_name ?? null);
  const [coachNoteUpdatedAt, setCoachNoteUpdatedAt] = useState(player.coach_note_updated_at ?? null);
  const [coachNoteBusy, setCoachNoteBusy] = useState(false);
  const [coachNoteSavedValue, setCoachNoteSavedValue] = useState(player.coach_note ?? "");
  const [coachNoteDraftReady, setCoachNoteDraftReady] = useState(false);
  const [coachNoteDraftState, setCoachNoteDraftState] = useState<DraftState>("idle");
  const [coachNoteSaveState, setCoachNoteSaveState] = useState<SaveState>("idle");
  const [coachNoteMessage, setCoachNoteMessage] = useState<{ kind: "success" | "error"; text: string } | null>(null);
  const canEditCoachNote = profile?.role === "coach" && player.is_active;
  const coachNoteDraftKey = profile ? draftKey(profile.id, `coach-note:${player.id}`) : "";

  useEffect(() => {
    const serverValue = player.coach_note ?? "";
    const local = coachNoteDraftKey ? readDraft<{ note: string }>(coachNoteDraftKey) : null;
    setCoachNote(local?.value.note ?? serverValue);
    setCoachNoteSavedValue(serverValue);
    setCoachNoteAuthor(player.coach_note_author_name ?? null);
    setCoachNoteUpdatedAt(player.coach_note_updated_at ?? null);
    setCoachNoteMessage(null);
    setCoachNoteSaveState(local && local.value.note !== serverValue ? "dirty" : "idle");
    setCoachNoteDraftState(local && local.value.note !== serverValue ? "restored" : "idle");
    setCoachNoteDraftReady(true);
  }, [coachNoteDraftKey, player.coach_note, player.coach_note_author_name, player.coach_note_updated_at]);

  useEffect(() => {
    if (!coachNoteDraftReady || !coachNoteDraftKey || !profile) return;
    if (coachNote === coachNoteSavedValue) {
      clearDraft(coachNoteDraftKey);
      setCoachNoteDraftState("idle");
      setCoachNoteSaveState((state) => state === "dirty" ? "idle" : state);
      return;
    }
    setCoachNoteSaveState((state) => state === "saving" ? state : "dirty");
    setCoachNoteDraftState("saving");
    const timer = window.setTimeout(() => {
      if (writeDraft(coachNoteDraftKey, profile.id, { note: coachNote })) setCoachNoteDraftState("saved");
    }, 400);
    return () => window.clearTimeout(timer);
  }, [coachNote, coachNoteDraftKey, coachNoteDraftReady, coachNoteSavedValue, profile]);

  useEffect(() => {
    let active = true;
    void Promise.all([
      client.from("guardians").select("id, player_id, full_name, relation, phone, email").eq("player_id", player.id).order("created_at"),
      client.from("physical_test_results").select("id, measured_on, metric_name, field_name, value, unit").eq("player_id", player.id).order("measured_on", { ascending: false }),
      client.from("game_activity_results").select("id, period, metric_name, value").eq("player_id", player.id).order("created_at", { ascending: false }),
    ]).then(([guardianResult, testResult, activityResult]) => {
      if (!active) return;
      setGuardians((guardianResult.data ?? []) as Guardian[]);
      setTests((testResult.data ?? []) as typeof tests);
      setActivity((activityResult.data ?? []) as typeof activity);
      if (guardianResult.error || testResult.error || activityResult.error) setProfileError("Частина даних профілю тимчасово недоступна. Збережені записи не змінено.");
      setLoading(false);
    }).catch(() => { if (active) { setLoading(false); setProfileError("Дані профілю не завантажено. Повторіть відкриття профілю."); } });
    return () => { active = false; };
  }, [client, player.id, contactVersion]);

  async function transfer() {
    if (!targetGroupId || transferBusy) return;
    setTransferBusy(true); setProfileError(null);
    try {
      const result = await client.rpc("transfer_player_group", { p_player_id: player.id, p_target_group_id: targetGroupId, p_expected_updated_at: player.updated_at });
      if (result.error) throw result.error;
      onProfileSaved?.(); onClose();
    } catch { setProfileError("Гравця не переведено. Перевірте доступ до обох груп, можливий збіг ПІБ та оновіть профіль."); }
    finally { setTransferBusy(false); }
  }

  async function archive() {
    if (!archiveConfirm || archiveBusy) return;
    setArchiveBusy(true); setProfileError(null);
    try {
      const result = await client.rpc("archive_player", { p_player_id: player.id, p_expected_updated_at: player.updated_at });
      if (result.error) throw result.error;
      onProfileSaved?.(); onClose();
    } catch { setProfileError("Гравця не вилучено зі складу. Оновіть його профіль і перевірте доступ."); }
    finally { setArchiveBusy(false); }
  }

  async function saveCoachNote(event: FormEvent) {
    event.preventDefault();
    if (!profile || profile.role !== "coach") return;
    setCoachNoteBusy(true);
    setCoachNoteSaveState("saving");
    setCoachNoteMessage(null);
    const result = await client.rpc("save_player_coach_note", {
      p_player_id: player.id,
      p_note: coachNote,
    });
    setCoachNoteBusy(false);
    if (result.error) {
      setCoachNoteSaveState("error");
      setCoachNoteMessage({ kind: "error", text: safeError(result.error, "Характеристику не збережено.") });
      return;
    }
    const savedNote = coachNote.trim();
    setCoachNote(savedNote);
    setCoachNoteSavedValue(savedNote);
    setCoachNoteAuthor(profile.full_name);
    setCoachNoteUpdatedAt((result.data as string | null) ?? new Date().toISOString());
    clearDraft(coachNoteDraftKey);
    setCoachNoteDraftState("idle");
    setCoachNoteSaveState("saved");
    setCoachNoteMessage({ kind: "success", text: "Коротку характеристику збережено." });
  }

  return <Modal title={player.full_name} onClose={onClose} wide footer={<button className="primary-action" type="button" onClick={onClose}>Закрити</button>}>
    <div className="player-profile-head">{canManage && profile?.role === "coach" && onPhotoSaved ? <PlayerPhotoEditor client={client} profile={profile} player={player} photoUrl={photoUrl} onSaved={onPhotoSaved} /> : photoUrl ? <Image unoptimized width={92} height={92} src={photoUrl} alt={`Фото ${player.full_name}`} /> : <span className="profile-avatar"><UserRound /></span>}<div><Pill tone="plum">{(player.group_id ? groupCode(player.groups) : "Без основної групи")}</Pill><h3>{player.position || "Амплуа не вказано"}</h3><p>{player.birth_date ? `Дата народження: ${formatDate(player.birth_date)}` : player.birth_year ? `Рік народження: ${player.birth_year}` : "Дата народження не вказана"}{player.dominant_foot ? ` · ${player.dominant_foot}` : ""}</p></div></div>
    {canManage && <div className="section-title-row player-profile-actions"><button type="button" className="secondary-action" disabled={!player.group_id} onClick={() => setEditing(true)}>Редагувати профіль</button><button type="button" className="secondary-action" disabled={!destinations.length} onClick={() => { setProfileError(null); setTransferOpen(true); }}>Перевести в іншу основну групу</button>{player.group_id && <button type="button" className="secondary-action" onClick={() => setArchiveConfirm(true)}>Прибрати з основної групи</button>}</div>}
    {profileError && <StatusMessage kind="error">{profileError}</StatusMessage>}
    <section className="profile-section parent-contacts-priority"><h3>Контакти батьків або опікунів</h3>{canManage && <button className="secondary-action" type="button" onClick={() => setEditingGuardian("new")}>Додати контакт</button>}{loading ? <LoadingState /> : guardians.length ? <div className="contact-list">{guardians.map((guardian) => <article key={guardian.id}><b>{guardian.full_name || "Ім’я не вказано"}</b><small>{guardian.relation || "Контактна особа"}</small>{guardian.phone && <a href={`tel:${guardian.phone}`}><Phone size={16} />{guardian.phone}</a>}{guardian.email && <a href={`mailto:${guardian.email}`}><Mail size={16} />{guardian.email}</a>}{!guardian.phone && !guardian.email && <span className="muted">Контакти не внесено</span>}{canManage && <button type="button" className="secondary-action" onClick={() => setEditingGuardian(guardian)}>Редагувати контакт</button>}</article>)}</div> : <p className="muted">Контакти не внесено.</p>}</section>
    <section className="profile-section coach-characteristic">
      <h3>Коротка характеристика тренера</h3>
      {canEditCoachNote ? <form className="form-stack" onSubmit={saveCoachNote}>
        <label><span className="sr-only">Коротка характеристика футболіста</span><textarea rows={5} maxLength={2000} value={coachNote} onChange={(event) => setCoachNote(event.target.value)} placeholder="Коротко опишіть сильні сторони, прогрес або робочі спостереження" /></label>
        <DraftStatus state={coachNoteDraftState} onClear={coachNoteDraftState !== "idle" ? () => { clearDraft(coachNoteDraftKey); setCoachNote(coachNoteSavedValue); setCoachNoteDraftState("idle"); setCoachNoteSaveState("idle"); } : undefined} />
        <div className="coach-characteristic-actions"><span><small className="muted">Поле необов’язкове · {coachNote.length}/2000</small><SaveStateLabel state={coachNoteSaveState} /></span><button className={`secondary-action save-action ${coachNoteSaveState}`} disabled={coachNoteBusy || coachNote === coachNoteSavedValue}>{coachNoteBusy ? "Збереження…" : coachNoteSaveState === "saved" ? "Збережено" : "Зберегти характеристику"}</button></div>
        {coachNoteMessage && <StatusMessage kind={coachNoteMessage.kind}>{coachNoteMessage.text}</StatusMessage>}
      </form> : <p className={coachNote ? undefined : "muted"}>{coachNote || "Характеристику ще не додано."}</p>}
      {coachNoteUpdatedAt && <small className="muted">Останнє оновлення: {formatDate(coachNoteUpdatedAt)}{coachNoteAuthor ? ` · ${coachNoteAuthor}` : ""}</small>}
    </section>
    <PlayerMemberships client={client} player={player} profile={profile} groups={transferGroups} onSaved={onProfileSaved} />
    <PlayerAchievementBehavior client={client} profile={profile} player={player} contextGroupId={contextGroupId} />
    {editing && player.group_id && <PlayerProfileEditor client={client} groupId={player.group_id} player={player} onClose={() => setEditing(false)} onSaved={() => onProfileSaved?.()} />}
    {editingGuardian && <GuardianEditor client={client} playerId={player.id} guardian={editingGuardian === "new" ? undefined : editingGuardian} onClose={() => setEditingGuardian(null)} onSaved={() => { setContactVersion((value) => value + 1); }} />}
    {transferOpen && <Modal title="Перевести гравця в іншу групу" onClose={() => !transferBusy && setTransferOpen(false)} footer={<><button type="button" className="secondary-action" disabled={transferBusy} onClick={() => setTransferOpen(false)}>Скасувати</button><button type="button" className="primary-action" disabled={transferBusy || !targetGroupId} onClick={() => void transfer()}>{transferBusy ? "Збереження…" : "Підтвердити переведення"}</button></>}><p>Профіль та історія гравця зберігаються. Попередні заняття залишаються у попередній групі.</p><label className="compact-field"><span>Нова група</span><select value={targetGroupId} onChange={event => setTargetGroupId(event.target.value)}><option value="">Оберіть групу</option>{destinations.map(group => <option key={group.id} value={group.id}>{groupCode(group)}</option>)}</select></label>{profileError && <StatusMessage kind="error">{profileError}</StatusMessage>}</Modal>}
    {archiveConfirm && <Modal title="Прибрати з основної групи?" onClose={() => !archiveBusy && setArchiveConfirm(false)} footer={<><button className="secondary-action" type="button" disabled={archiveBusy} onClick={() => setArchiveConfirm(false)}>Скасувати</button><button className="primary-action" type="button" disabled={archiveBusy} onClick={() => void archive()}>{archiveBusy ? "Збереження…" : "Вилучити зі складу"}</button></>}><p>Гравець перестане відображатися в основній групі. Якщо він займається у воротарській групі, то залишиться в ній. Профіль, результати тестів, присутність і нагороди збережуться. Якщо інших груп немає, профіль потрапить до архіву адміністратора.</p>{profileError && <StatusMessage kind="error">{profileError}</StatusMessage>}</Modal>}
    <section className="profile-section"><h3>Результати фізичної підготовленості</h3><p className="muted">Дата народження: {player.birth_date ? formatDate(player.birth_date) : player.birth_year ? `${player.birth_year} · повна дата невідома` : "не внесено"}</p>{tests.length ? <div className="responsive-table"><table><thead><tr><th>Дата</th><th>Тест</th><th>Поле результату</th><th>Результат</th></tr></thead><tbody>{tests.map((test) => <tr key={test.id}><td>{formatDate(test.measured_on)}</td><td>{test.metric_name}</td><td>{test.field_name}</td><td>{test.value} {test.unit}</td></tr>)}</tbody></table></div> : <p className="muted">Результатів ще немає.</p>}</section>
    <section className="profile-section"><h3>Оцінювання ігрової діяльності</h3>{activity.length ? <div className="responsive-table"><table><thead><tr><th>Дата / історичний період</th><th>Показник</th><th>Результат</th></tr></thead><tbody>{activity.map((item) => <tr key={item.id}><td>{assessmentLabel(item.period)}</td><td>{item.metric_name}</td><td>{item.value}</td></tr>)}</tbody></table></div> : <p className="muted">Результатів ще немає.</p>}</section>
  </Modal>;
}

function PaymentsPanel({ client, profile, players }: { client: SupabaseClient; profile: Profile; players: Player[] }) {
  const paymentRequest = useRef(0);
  const [month, setMonth] = useState(toMonthInput());
  const [payments, setPayments] = useState<Record<string, { status: "paid" | "unpaid"; changed_at?: string; profiles?: { full_name: string } | null }>>({});
  const [loading, setLoading] = useState(true);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async (silent = false) => { const ticket = ++paymentRequest.current; if (!players.length) { setPayments({}); setLoading(false); return; } if (!silent) setLoading(true); const result = await client.from("monthly_payments").select("player_id, status, changed_at, profiles!monthly_payments_changed_by_fkey(full_name)").in("player_id", players.map((player) => player.id)).eq("month", `${month}-01`); if (ticket !== paymentRequest.current || (silent && workspaceRefreshBlocked(document))) return; setLoading(false); if (result.error) { setError("Не вдалося завантажити оплати."); return; } setError(null); const map: typeof payments = {}; for (const item of result.data ?? []) map[item.player_id as string] = item as unknown as typeof payments[string]; setPayments(map); }, [client, month, players]);
  useEffect(() => { const requests = paymentRequest; void load(); return () => { requests.current++; }; }, [load]);
  const refresh = useCallback(() => load(true), [load]);
  useWorkspaceRefresh(refresh, !loading && !savingId);
  async function setStatus(playerId: string, status: "paid" | "unpaid") { paymentRequest.current++; setSavingId(playerId); setError(null); const now = new Date().toISOString(); const result = await client.from("monthly_payments").upsert({ player_id: playerId, month: `${month}-01`, status, changed_by: profile.id, changed_at: now }, { onConflict: "player_id,month" }); setSavingId(null); if (result.error) { setError("Статус не збережено."); return; } setPayments((value) => ({ ...value, [playerId]: { status, changed_at: now, profiles: { full_name: profile.full_name } } })); }
  return <section className="panel-section"><div className="section-title-row"><div><p className="eyebrow">Щомісячний контроль</p><h2>{formatMonth(month)}</h2></div><label className="compact-field"><span>Місяць</span><input type="month" value={month} onChange={(e) => setMonth(e.target.value)} /></label></div>{error && <StatusMessage kind="error">{error}</StatusMessage>}{loading ? <LoadingState /> : players.length ? <div className="payment-list">{players.map((player) => { const row = payments[player.id]; const status = row?.status ?? "unpaid"; return <div className="payment-row" key={player.id}><div><b>{player.full_name}</b>{row?.changed_at && <small>Змінено {formatDate(row.changed_at)} · {row.profiles?.full_name ?? "користувач"}</small>}</div><div className="binary-choice" aria-label={`Оплата ${player.full_name}`}><button className={status === "paid" ? "selected paid" : ""} disabled={savingId === player.id} onClick={() => void setStatus(player.id, "paid")}><Check size={16} />Оплачено</button><button className={status === "unpaid" ? "selected unpaid" : ""} disabled={savingId === player.id} onClick={() => void setStatus(player.id, "unpaid")}>Не оплачено</button></div></div>; })}</div> : <EmptyState title="Гравців у команді немає" />}</section>;
}
