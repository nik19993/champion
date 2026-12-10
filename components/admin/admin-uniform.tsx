"use client";

import { useWorkspaceRefresh, workspaceRefreshBlocked } from "@/lib/browser/use-automatic-refresh";

import type { SupabaseClient } from "@supabase/supabase-js";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Plus, Shirt, Trash2 } from "lucide-react";
import { EmptyState, LoadingState, Modal, Pill, SearchField, StatusMessage, Tabs, WorkspaceHeader } from "@/components/common/workspace-ui";
import { SaveStateLabel, UndoLastChange, type SaveState } from "@/components/common/save-feedback";
import { UniformItemDetails, UniformProductImage } from "@/components/common/uniform-product";
import { groupCode } from "@/lib/domain/seasons";
import { formatDate, UNIFORM_STATUS_LABELS } from "@/lib/domain/format";
import { money, procurementSummary, uniformCategory, uniformError, uniformItemName, UNIFORM_CATEGORIES, UNIFORM_IMAGE_KEYS, UNIFORM_SIZES, type UniformCategory } from "@/lib/domain/uniform";
import { clearDraft, draftKey, readDraft, writeDraft } from "@/lib/offline/drafts";
import { deleteUniformCatalogItem, uniformCatalogRemovalError, loadUniformOrders, reloadUniformOrder, UNIFORM_CATALOG_SELECT, type UniformOrder } from "@/lib/supabase/uniform";
import type { GroupSummary, Profile, UniformCatalogItem, UniformStatus } from "@/lib/domain/types";

type View = "requested" | "preparing" | "not_ordered" | "issued";
interface AdminValues { status: UniformStatus; note: string; prices: Record<string, string>; itemPrices?: Record<string, string>; }
function valuesFor(order: UniformOrder): AdminValues {
  return { status: order.status, note: order.admin_note ?? "", prices: Object.fromEntries((order.uniform_request_items ?? []).filter(item => item.id && item.print_number != null).map(item => [item.id!, item.number_print_price == null ? "" : String(item.number_print_price)])), itemPrices: Object.fromEntries((order.uniform_request_items ?? []).filter(item => item.id && item.unit_price == null).map(item => [item.id!, ""])) };
}

export function AdminUniform({ client, profile, groups }: { client: SupabaseClient; profile: Profile; groups: GroupSummary[] }) {
  const [category, setCategory] = useState<UniformCategory>("general");
  const loadRequest = useRef(0);
  const [orders, setOrders] = useState<UniformOrder[]>([]);
  const [catalog, setCatalog] = useState<UniformCatalogItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [view, setView] = useState<View>("requested");
  const [groupId, setGroupId] = useState("all");
  const [catalogItemId, setCatalogItemId] = useState("all");
  const [search, setSearch] = useState("");
  const load = useCallback(async (silent = false) => {
    const ticket = ++loadRequest.current;
    setError(null);
    try {
      const [rows, result] = await Promise.all([loadUniformOrders(client), client.from("uniform_catalog_items").select(UNIFORM_CATALOG_SELECT).is("deleted_at", null).order("sort_order").order("name")]);
      if (ticket !== loadRequest.current || (silent && workspaceRefreshBlocked(document))) return;
      if (result.error) throw result.error;
      const nextCatalog = (result.data ?? []) as UniformCatalogItem[];
      setOrders(rows); setCatalog(nextCatalog);
      setCatalogItemId(current => current === "all" || nextCatalog.some(item => item.id === current) ? current : "all");
    } catch { if (ticket === loadRequest.current && (!silent || !workspaceRefreshBlocked(document))) setError("Не вдалося завантажити замовлення та каталог. Оновіть дані."); }
    finally { if (ticket === loadRequest.current) setLoading(false); }
  }, [client]);
  useEffect(() => { const requests = loadRequest; void load(); return () => { requests.current++; }; }, [load]);
  const refresh = useCallback(() => load(true), [load]);
  useWorkspaceRefresh(refresh, !loading);
  const inCategory = useCallback((item: NonNullable<UniformOrder["uniform_request_items"]>[number]) => uniformCategory(item.uniform_catalog_items ?? catalog.find(entry => entry.id === item.catalog_item_id) ?? { category: "general" }) === category, [catalog, category]);
  const scoped = useMemo(() => orders.filter(order => {
    if (!(order.uniform_request_items ?? []).some(inCategory) && !((order.uniform_request_items ?? []).length === 0 && category === "general")) return false;
    if (groupId !== "all" && order.players?.groups?.id !== groupId) return false;
    if (catalogItemId !== "all" && !(order.uniform_request_items ?? []).some(item => item.catalog_item_id === catalogItemId)) return false;
    const text = `${order.players?.full_name ?? ""} ${order.requester?.full_name ?? ""}`.toLocaleLowerCase("uk-UA");
    return !search.trim() || text.includes(search.trim().toLocaleLowerCase("uk-UA"));
  }), [orders, groupId, catalogItemId, search, category, inCategory]);
  const filtered = scoped.filter(order => order.status === view);
  const summary = procurementSummary(scoped.map(order => ({ ...order, uniform_request_items: (order.uniform_request_items ?? []).filter(inCategory) })), catalogItemId);
  async function changed(saved: UniformOrder) {
    setOrders(previous => previous.map(order => order.id === saved.id ? saved : order));
    setNotice(saved.status === "issued" ? "Видачу збережено в архіві." : "Зміни замовлення збережено.");
  }
  return <div className="workspace-stack uniform-admin-page">
    <WorkspaceHeader title="Форма" description="Закупівля, нанесення номерів і прізвищ та видача гравцям" actions={<button className="secondary-action" onClick={() => void load()}>Оновити дані</button>} />
    <Tabs label="Каталоги адміністратора" value={category} onChange={next => { setCategory(next); setCatalogItemId("all"); }} items={UNIFORM_CATEGORIES} />

    <Tabs<View> label="Замовлення форми" value={view} onChange={next => { setView(next); setNotice(null); }} items={[
      { value: "requested", label: "До замовлення" }, { value: "preparing", label: "Підготовка й видача" }, { value: "not_ordered", label: "Чернетки" }, { value: "issued", label: "Архів видач" },
    ].map(item => ({ ...item, value: item.value as View, badge: loading ? undefined : scoped.filter(order => order.status === item.value).length }))} />
    <section className="filter-bar uniform-filters">
      <SearchField value={search} onChange={setSearch} placeholder="Гравець або тренер" />
      <label><span>Команда</span><select value={groupId} onChange={event => setGroupId(event.target.value)}><option value="all">Усі команди</option>{groups.map(group => <option key={group.id} value={group.id}>{groupCode(group)}</option>)}</select></label>
      <label><span>Позиція форми</span><select aria-label="Позиція форми" value={catalogItemId} onChange={event => setCatalogItemId(event.target.value)}><option value="all">Усі позиції</option>{catalog.filter(item => uniformCategory(item) === category).map(item => <option key={item.id} value={item.id}>{item.name}{item.is_active ? "" : " · приховано"}</option>)}</select></label>
    </section>
    {error && <StatusMessage kind="error">{error}</StatusMessage>}{notice && <StatusMessage kind="success">{notice}</StatusMessage>}
    {loading ? <LoadingState /> : <>
      {view === "requested" && summary.length > 0 && <section className="panel-section uniform-procurement"><h2>Що потрібно замовити</h2><p className="field-help">Нові надіслані заявки з урахуванням фільтрів. Речі, які вже готуються або видані, сюди не входять.</p><div className="uniform-summary-table"><table><thead><tr><th>Позиція</th><th>Колір</th><th>Розмір</th><th>Кількість</th><th>Вартість речей</th></tr></thead><tbody>{summary.map(row => <tr key={row.key}><td>{row.name}</td><td>{row.color}</td><td>{row.size}</td><td><b>{row.quantity} шт.</b></td><td>{row.unknown ? (row.equipment > 0 ? `Від ${money(row.equipment)} · ціна уточнюється` : money(null)) : money(row.equipment)}</td></tr>)}</tbody></table></div><p className="field-help">Номери й прізвища для нанесення наведено нижче в заявках кожного гравця. Нанесення оплачується окремо, якщо його не включено у вартість.</p></section>}
      {view === "not_ordered" && <StatusMessage kind="warning">Це незавершені чернетки тренерів. Вони не входять до закупівлі.</StatusMessage>}
      {filtered.length ? <div className="uniform-fulfillment-list">{filtered.map(order => <AdminOrderCard key={order.id} client={client} profile={profile} order={order} onSaved={changed} />)}</div> : <EmptyState title={view === "requested" ? "Нових заявок на форму немає" : "У цьому списку замовлень немає"} />}
    </>}
    <section className="panel-section uniform-catalog-settings" aria-label="Каталог і ціни екіпірування"><h2>Каталог і ціни екіпірування</h2><p className="field-help">Ціни зберігаються в заявці під час її надсилання. Зміна каталогу застосовується до нових або повторно надісланих заявок.</p><UniformCatalogManager client={client} catalog={catalog} category={category} onChanged={load} onRemoved={item => {
      setCatalog(previous => previous.filter(row => row.id !== item.id));
      setCatalogItemId(current => current === item.id ? "all" : current);
      setNotice(`Позицію «${item.name}» видалено з каталогу.`);
    }} /></section>
  </div>;
}

function AdminOrderCard({ client, profile, order, onSaved }: { client: SupabaseClient; profile: Profile; order: UniformOrder; onSaved: (saved: UniformOrder) => Promise<void> }) {
  const original = useMemo(() => valuesFor(order), [order]);
  const [value, setValue] = useState<AdminValues>(original);
  const [savedValue, setSavedValue] = useState<AdminValues>(original);
  const [undoValue, setUndoValue] = useState<AdminValues | null>(null);
  const [saveState, setSaveState] = useState<SaveState>("idle");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState(false);
  const [staleDraft, setStaleDraft] = useState(false);
  const version = useRef(order.updated_at ?? null);
  const inFlight = useRef(false);
  const operation = useRef<{ signature: string; id: string } | null>(null);
  const storageKey = draftKey(profile.id, `admin-uniform-v2:${order.id}`);
  const currentSerialized = JSON.stringify(value), savedSerialized = JSON.stringify(savedValue);
  useEffect(() => {
    const local = readDraft<{ value: AdminValues; baseVersion: string | null }>(storageKey);
    if (local?.value.value) {
      if (local.value.baseVersion === (order.updated_at ?? null)) { setValue(local.value.value); setSaveState("dirty"); }
      else setStaleDraft(true);
    }
    setReady(true);
    // Re-read only when switching orders; later server changes have their own version check.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storageKey]);
  useEffect(() => {
    if (version.current !== (order.updated_at ?? null) && currentSerialized === savedSerialized) {
      version.current = order.updated_at ?? null; setValue(original); setSavedValue(original); setSaveState("idle");
    }
  }, [currentSerialized, savedSerialized, order.updated_at, original]);
  useEffect(() => {
    if (!ready || currentSerialized === savedSerialized) return;
    const timer = window.setTimeout(() => writeDraft(storageKey, profile.id, { value, baseVersion: version.current }), 350);
    return () => window.clearTimeout(timer);
  }, [currentSerialized, savedSerialized, profile.id, ready, storageKey, value]);
  function edit(patch: Partial<AdminValues>) { setValue(previous => ({ ...previous, ...patch })); setSaveState("dirty"); setError(null); }
  async function save(next = value, undo = false) {
    if (inFlight.current || !ready) return;
    setError(null);
    const prices = Object.entries(next.prices);
    const itemPrices = Object.entries(next.itemPrices ?? {});
    if (itemPrices.some(([, price]) => price !== "" && (!/^\d+(?:[.,]\d{1,2})?$/.test(price) || Number(price.replace(",", ".")) > 999999.99))) { setError("Вкажіть коректну ціну екіпірування в гривнях."); setSaveState("error"); return; }
    if (["preparing", "issued"].includes(next.status) && (order.uniform_request_items ?? []).some(item => item.unit_price == null && !next.itemPrices?.[item.id ?? ""])) { setError("Уточніть ціну кожної позиції перед підготовкою або видачею."); setSaveState("error"); return; }
    if (prices.some(([, price]) => price !== "" && (!/^\d+(?:[.,]\d{1,2})?$/.test(price) || Number(price.replace(",", ".")) > 999999.99))) { setError("Вкажіть коректну ціну нанесення номера в гривнях."); setSaveState("error"); return; }
    if (["preparing", "issued"].includes(next.status) && prices.some(([, price]) => price === "")) { setError(uniformError(new Error("UNIFORM_PRINT_PRICE_REQUIRED"))); setSaveState("error"); return; }
    inFlight.current = true; setBusy(true); setSaveState("saving");
    try {
      const payload = { p_order_id: order.id, p_status: next.status, p_note: next.note, p_number_prices: prices.map(([id, price]) => ({ item_id: id, price: price === "" ? null : Number(price.replace(",", ".")) })), p_expected_updated_at: version.current };
      const signature = JSON.stringify([payload, next.itemPrices ?? {}]);
      if (operation.current?.signature !== signature) operation.current = { signature, id: crypto.randomUUID() };
      const equipmentQuotes = itemPrices.filter(([, price]) => price !== "").map(([id, price]) => ({ item_id: id, price: Number(price.replace(",", ".")) }));
      const result = await client.rpc("manage_uniform_order_v2", { ...payload, p_item_prices: equipmentQuotes, p_operation_id: operation.current.id }).abortSignal(AbortSignal.timeout(20000)).single();
      const returned = result.data as { id?: string } | null;
      if (result.error || returned?.id !== order.id) throw result.error ?? new Error("INVALID_RESPONSE");
      const saved = await reloadUniformOrder(client, order.id);
      const confirmed = valuesFor(saved);
      setUndoValue(undo || equipmentQuotes.length > 0 ? null : savedValue); setValue(confirmed); setSavedValue(confirmed); version.current = saved.updated_at ?? null;
      clearDraft(storageKey); operation.current = null; setSaveState("saved"); await onSaved(saved);
    } catch (caught) { setError(uniformError(caught)); setSaveState("error"); }
    finally { inFlight.current = false; setBusy(false); }
  }
  return <article className="uniform-fulfillment-card">
    <div className="section-title-row"><div className="uniform-admin-player"><Shirt size={22} /><div><h2>{order.players?.full_name ?? "Гравець"}</h2><p>{order.players?.groups ? groupCode(order.players.groups) : "Групу не вказано"} · Тренер: {order.requester?.full_name ?? "Не вказано"}</p>{order.issued_at && <p>Видано {formatDate(order.issued_at)}</p>}</div></div><Pill tone={order.status === "issued" ? "success" : "warning"}>{UNIFORM_STATUS_LABELS[order.status]}</Pill></div>
    {staleDraft && <StatusMessage kind="warning">Локальна чернетка застаріла. Показано поточні дані сервера.</StatusMessage>}
    <UniformItemDetails items={order.uniform_request_items ?? []} />
    <div className="uniform-admin-edit" data-refresh-paused={busy || currentSerialized !== savedSerialized}>
      {(order.uniform_request_items ?? []).filter(item => item.id && item.unit_price == null).map(item => <label key={`price-${item.id}`}><span>{uniformItemName(item)} · {item.color} · {item.size}: ціна за одиницю, грн</span><input aria-label={`Ціна екіпірування: ${uniformItemName(item)} ${item.size}`} inputMode="decimal" placeholder="Ціна уточнюється" value={value.itemPrices?.[item.id!] ?? ""} disabled={busy} onChange={event => edit({ itemPrices: { ...value.itemPrices, [item.id!]: event.target.value } })} /></label>)}
      {(order.uniform_request_items ?? []).filter(item => item.id && item.print_number != null).map(item => <label key={item.id}><span>{uniformItemName(item)} · №{item.print_number} · {item.color} · {item.size}: нанесення за 1 шт., грн</span><input aria-label={`Ціна номера ${item.print_number}: ${item.color} ${item.size}`} inputMode="decimal" placeholder="Уточнити; 0 — включено" value={value.prices[item.id!] ?? ""} disabled={busy} onChange={event => edit({ prices: { ...value.prices, [item.id!]: event.target.value } })} /></label>)}
      <div className="uniform-admin-controls"><label><span>Стан замовлення</span><select aria-label="Стан замовлення" value={value.status} disabled={busy || order.status === "not_ordered"} onChange={event => edit({ status: event.target.value as UniformStatus })}>{(order.status === "not_ordered" ? ["not_ordered"] : ["requested", "preparing", "issued"]).map(status => <option key={status} value={status}>{UNIFORM_STATUS_LABELS[status as UniformStatus]}</option>)}</select></label><label className="uniform-note"><span>Коментар</span><input maxLength={2000} value={value.note} disabled={busy} onChange={event => edit({ note: event.target.value })} /></label></div>
      {error && <StatusMessage kind="error">{error}</StatusMessage>}
      <div className="save-control"><button className={`secondary-action save-action ${saveState}`} type="button" disabled={busy || !ready || currentSerialized === savedSerialized} onClick={() => void save()}>{busy ? "Збереження…" : saveState === "saved" ? "Збережено" : saveState === "error" ? "Повторити" : "Зберегти"}</button><SaveStateLabel state={saveState} />{undoValue && saveState === "saved" && <UndoLastChange busy={busy} onUndo={() => save(undoValue, true)} />}</div>
    </div>
  </article>;
}

const imageNames: Record<string, string> = { "match-shirt": "Ігрова футболка", shorts: "Шорти", socks: "Гетри", "cotton-shirt": "Футболка ХБ", windbreaker: "Вітрівка", "training-suit": "Тренувальний костюм", "travel-suit": "Вихідний костюм", backpack: "Рюкзак", 'gloves-cyclone': 'GK SAVE Cyclone grip', 'gloves-first': 'GK SAVE First grip', 'gloves-prime': 'GK SAVE Prime grip', 'gloves-wildsave': 'GK SAVE WILDSAVE' };

function UniformCatalogManager({ client, catalog, category, onChanged, onRemoved }: { client: SupabaseClient; catalog: UniformCatalogItem[]; category: UniformCategory; onChanged: () => Promise<void>; onRemoved: (item: UniformCatalogItem) => void }) {
  const [editing, setEditing] = useState<UniformCatalogItem | "new" | null>(null);
  const [removing, setRemoving] = useState<UniformCatalogItem | null>(null);
  const [removeError, setRemoveError] = useState<string | null>(null);
  const removeInFlight = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function toggle(item: UniformCatalogItem) {
    if (busy) return; setBusy(true); setError(null);
    try {
      const result = await client.from("uniform_catalog_items").update({ is_active: !item.is_active }).eq("id", item.id).select("id").single();
      if (result.error || result.data?.id !== item.id) throw result.error ?? new Error("INVALID_RESPONSE");
      await onChanged();
    } catch { setError("Не вдалося змінити видимість позиції. Для повернення в каталог перевірте її ціну, кольори та розміри."); }
    finally { setBusy(false); }
  }
  async function remove() {
    if (!removing || removeInFlight.current || busy) return;
    removeInFlight.current = true; setBusy(true); setRemoveError(null);
    try {
      await deleteUniformCatalogItem(client, removing);
      onRemoved(removing); setRemoving(null);
    } catch (caught) { setRemoveError(uniformCatalogRemovalError(caught)); }
    finally { removeInFlight.current = false; setBusy(false); }
  }
  return <div className="workspace-stack uniform-catalog-admin">
    <button className="secondary-action" disabled={busy} onClick={() => setEditing("new")}><Plus size={16} />Нова позиція</button>
    {error && <StatusMessage kind="error">{error}</StatusMessage>}
    {catalog.some(item => uniformCategory(item) === category) ? <div className="uniform-catalog-grid">{catalog.filter(item => uniformCategory(item) === category).map(item => <article key={item.id} className={`uniform-catalog-entry${item.is_active ? "" : " inactive"}`}>
      <UniformProductImage imageKey={item.image_key} name={item.name} />
      <div><h3>{item.name}</h3><b>{money(item.unit_price)}</b><p>{item.colors?.join(" / ")} · {item.sizes.join(", ")}</p>
        <div className="uniform-submit-actions">
          <button className="text-action" disabled={busy} onClick={() => setEditing(item)}>Редагувати</button>
          <button className="text-action" disabled={busy} onClick={() => void toggle(item)}>{item.is_active ? "Приховати" : "Повернути"}</button>
          <button className="text-action uniform-remove-action" disabled={busy} onClick={() => { setRemoveError(null); setError(null); setRemoving(item); }}><Trash2 size={14} />Видалити</button>
        </div>
      </div>
    </article>)}</div> : <EmptyState title="У каталозі немає позицій" />}
    {editing && <Modal title={editing === "new" ? "Нова позиція форми" : "Редагувати позицію форми"} onClose={() => setEditing(null)}><CatalogEditor client={client} item={editing === "new" ? undefined : editing} initialCategory={category} onSaved={async () => { setEditing(null); await onChanged(); }} /></Modal>}
    {removing && <Modal title="Видалити позицію форми?" onClose={() => !busy && setRemoving(null)} footer={<>
      <button className="secondary-action" disabled={busy} onClick={() => setRemoving(null)}>Скасувати</button>
      <button className="danger-action" disabled={busy} onClick={() => void remove()}>{busy ? "Видалення…" : "Видалити позицію"}</button>
    </>}><p>Позицію «{removing.name}» буде прибрано з каталогу. Збережені заявки та записи видачі залишаться.</p>{removeError && <><StatusMessage kind="error">{removeError}</StatusMessage><button className="text-action" disabled={busy} onClick={() => { setRemoving(null); void onChanged(); }}>Оновити каталог</button></>}</Modal>}
  </div>;
}

function CatalogEditor({ client, item, initialCategory, onSaved }: { client: SupabaseClient; item?: UniformCatalogItem; initialCategory: UniformCategory; onSaved: () => Promise<void> }) {
  const [category, setCategory] = useState<UniformCategory>(item ? uniformCategory(item) : initialCategory);
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null);
  const [numbered, setNumbered] = useState(item?.supports_number ?? false), [surnamed, setSurnamed] = useState(item?.supports_surname ?? false);
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (busy) return;
    const data = new FormData(event.currentTarget);
    const value = { name: String(data.get("name") ?? "").trim(), category, unit_price: String(data.get("price") ?? "").trim() === "" ? null : Number(data.get("price")), colors: String(data.get("colors") ?? "").split(",").map(s => s.trim()).filter(Boolean), sizes: String(data.get("sizes") ?? "").split(",").map(s => s.trim()).filter(Boolean), image_key: String(data.get("image") ?? "") || null, supports_number: numbered, supports_surname: surnamed, number_print_price: data.get("numberPrice") === "" || !numbered ? null : Number(data.get("numberPrice")), surname_print_price: surnamed ? Number(data.get("surnamePrice")) : 0, sort_order: item?.sort_order ?? 100, is_active: item?.is_active ?? true };
    if (!value.name || !value.colors.length || !value.sizes.length) { setError("Вкажіть назву, кольори та розміри."); return; }
    setBusy(true); setError(null);
    try {
      const query = item ? client.from("uniform_catalog_items").update(value).eq("id", item.id) : client.from("uniform_catalog_items").insert(value);
      const result = await query.select("id").single();
      if (result.error || !result.data?.id || (item && result.data.id !== item.id)) throw result.error ?? new Error("INVALID_RESPONSE");
      await onSaved();
    } catch { setError("Позицію не збережено. Перевірте значення та доступ адміністратора."); }
    finally { setBusy(false); }
  }
  return <form className="form-stack" onSubmit={event => void save(event)}><fieldset disabled={busy} className="uniform-catalog-fields"><label><span>Каталог</span><select value={category} onChange={event => setCategory(event.target.value as UniformCategory)}>{UNIFORM_CATEGORIES.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label><label><span>Назва позиції</span><input name="name" required maxLength={120} defaultValue={item?.name ?? ""} /></label><label><span>Ціна за 1 шт., грн</span><input type="number" name="price" min={0} max={999999.99} step="0.01" required={category !== "goalkeeper"} placeholder={category === "goalkeeper" ? "Ціна уточнюється" : undefined} defaultValue={item?.unit_price ?? ""} /></label><label><span>Кольори через кому</span><input name="colors" required defaultValue={item?.colors?.join(", ") ?? ""} /></label><label><span>Розміри через кому</span><input name="sizes" required defaultValue={item?.sizes.join(", ") ?? UNIFORM_SIZES.join(", ")} /></label><label><span>Фото з клубного каталогу</span><select name="image" defaultValue={item?.image_key ?? ""}><option value="">Без фото</option>{UNIFORM_IMAGE_KEYS.map(key => <option key={key} value={key}>{imageNames[key]}</option>)}</select></label><label className="check-field"><input type="checkbox" checked={numbered} onChange={event => setNumbered(event.target.checked)} /><span>Можна нанести номер</span></label>{numbered && <label><span>Нанесення номера за 1 шт., грн · порожньо — уточнюється</span><input name="numberPrice" type="number" min={0} max={999999.99} step="0.01" defaultValue={item?.number_print_price ?? ""} /></label>}<label className="check-field"><input type="checkbox" checked={surnamed} onChange={event => setSurnamed(event.target.checked)} /><span>Можна нанести прізвище</span></label>{surnamed && <label><span>Нанесення прізвища за 1 шт., грн</span><input name="surnamePrice" type="number" required min={0} max={999999.99} step="0.01" defaultValue={item?.surname_print_price ?? 100} /></label>}</fieldset>{error && <StatusMessage kind="error">{error}</StatusMessage>}<button className="primary-action" disabled={busy}>{busy ? "Збереження…" : "Зберегти позицію"}</button></form>;
}
