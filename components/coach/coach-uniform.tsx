"use client";

import { useWorkspaceRefresh, workspaceRefreshBlocked } from "@/lib/browser/use-automatic-refresh";

import type { SupabaseClient } from '@supabase/supabase-js';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { EmptyState, LoadingState, Pill, StatusMessage, Tabs } from '@/components/common/workspace-ui';
import { UniformItemDetails, UniformProductImage } from '@/components/common/uniform-product';
import { clearDraft, draftKey, readDraft, writeDraft } from '@/lib/offline/drafts';
import { draftUniformItems, money, orderDraftLines, uniformCategory, uniformError, validateUniformDraft, UNIFORM_CATEGORIES, type UniformCategory, type UniformLineDraft } from '@/lib/domain/uniform';
import type { Player, Profile, UniformCatalogItem } from '@/lib/domain/types';
import { UNIFORM_STATUS_LABELS } from '@/lib/domain/format';
import { loadUniformOrders, reloadUniformOrder, UNIFORM_CATALOG_SELECT, type UniformOrder } from '@/lib/supabase/uniform';

export function CoachUniform({ client, profile, players }: { client: SupabaseClient; profile: Profile; players: Player[] }) {
  const [category, setCategory] = useState<UniformCategory>('general');
  const [catalog, setCatalog] = useState<UniformCatalogItem[]>([]);
  const loadRequest = useRef(0);
  const [orders, setOrders] = useState<UniformOrder[]>([]);
  const [playerId, setPlayerId] = useState(players[0]?.id ?? '');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const ids = players.map(player => player.id).sort().join(',');
  const load = useCallback(async (silent = false) => {
    const ticket = ++loadRequest.current;
    if (!silent) setLoading(true); setError(null);
    try {
      const [result, rows] = await Promise.all([client.from('uniform_catalog_items').select(UNIFORM_CATALOG_SELECT).order('sort_order').order('name'), loadUniformOrders(client, ids ? ids.split(',') : [])]);
      if (ticket !== loadRequest.current || (silent && workspaceRefreshBlocked(document))) return;
      if (result.error) throw result.error;
      setCatalog((result.data ?? []) as UniformCatalogItem[]); setOrders(rows);
    } catch { if (ticket === loadRequest.current && (!silent || !workspaceRefreshBlocked(document))) setError('Не вдалося завантажити каталог і заявки. Ваші чернетки залишилися на пристрої.'); }
    finally { if (ticket === loadRequest.current) setLoading(false); }
  }, [client, ids]);
  useEffect(() => { const requests = loadRequest; void load(); return () => { requests.current++; }; }, [load]);
  const refresh = useCallback(() => load(true), [load]);
  useWorkspaceRefresh(refresh, !loading);
  useEffect(() => { if (!players.some(player => player.id === playerId)) setPlayerId(players[0]?.id ?? ''); }, [playerId, players]);
  const player = players.find(row => row.id === playerId);
  const activeOrder = orders.find(row => row.player_id === playerId && row.status !== 'issued');
  const history = orders.filter(row => row.player_id === playerId && row.status === 'issued');
  return <section className="uniform-coach-page">
    <div className="section-title-row"><div><p className="eyebrow">Екіпірування клубу</p><h2>Замовлення форми</h2></div><Pill tone="plum">{orders.filter(order => order.status === 'requested').length} до замовлення</Pill></div>
    <Tabs label="Каталоги екіпірування" value={category} onChange={setCategory} items={UNIFORM_CATEGORIES} />
    {notice && <StatusMessage kind="success">{notice}</StatusMessage>}
    <label className="uniform-player-picker"><span>Гравець для замовлення</span><select value={playerId} onChange={event => { setPlayerId(event.target.value); setNotice(null); }}>{players.map(row => <option key={row.id} value={row.id}>{row.full_name}</option>)}</select></label>
    {loading ? <LoadingState /> : error ? <><StatusMessage kind="error">{error}</StatusMessage><button className="secondary-action" onClick={() => void load()}>Повторити завантаження</button></> : player ? <UniformOrderForm key={`${player.id}:${activeOrder?.id ?? 'new'}:${activeOrder?.updated_at ?? ''}`} client={client} profile={profile} player={player} catalog={catalog} category={category} order={activeOrder} onReload={load} onSaved={(saved, submitted) => {
      setOrders(previous => [saved, ...previous.filter(row => row.id !== saved.id)]);
      setNotice(submitted ? 'Заявку надіслано адміністратору. Її можна редагувати, доки не почалася підготовка.' : 'Чернетку збережено. Вона не потрапляє до закупівлі.');
    }} /> : <><EmptyState title="Гравців у групі немає" /><UniformCatalogPreview catalog={catalog} category={category} /></>}
    {history.length > 0 && <details className="uniform-history"><summary>Раніше видане екіпірування ({history.length})</summary>{history.map(order => <article className="panel-section" key={order.id}><b>{order.issued_at ? new Date(order.issued_at).toLocaleDateString('uk-UA', { timeZone: 'Europe/Kyiv' }) : 'Видано'}</b><UniformItemDetails items={order.uniform_request_items ?? []} /></article>)}</details>}
  </section>;
}

interface LocalOrderDraft { lines: UniformLineDraft[]; baseVersion: string | null; }

function UniformOrderForm({ client, profile, player, catalog, category, order, onSaved, onReload }: {
  client: SupabaseClient; profile: Profile; player: Player; catalog: UniformCatalogItem[]; category: UniformCategory; order?: UniformOrder;
  onSaved: (order: UniformOrder, submitted: boolean) => void; onReload: () => Promise<void>;
}) {
  const initial = useMemo(() => orderDraftLines(order?.uniform_request_items ?? []), [order?.uniform_request_items]);
  const [lines, setLines] = useState<UniformLineDraft[]>(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [restored, setRestored] = useState(false);
  const [oldDraft, setOldDraft] = useState<LocalOrderDraft | null>(null);
  const inFlight = useRef(false);
  const operation = useRef<{ signature: string; id: string } | null>(null);
  const storageKey = draftKey(profile.id, `uniform-order-v2:${player.id}:${order?.id ?? 'new'}`);
  const locked = order?.status === 'preparing';
  const signature = JSON.stringify(lines);
  useEffect(() => {
    if (!locked) {
      const local = readDraft<LocalOrderDraft>(storageKey);
      if (local && Array.isArray(local.value.lines)) {
        if (local.value.baseVersion === (order?.updated_at ?? null)) { setLines(local.value.lines); setRestored(true); }
        else setOldDraft(local.value);
      }
    }
    setReady(true);
  }, [locked, order?.updated_at, storageKey]);
  useEffect(() => {
    if (!ready || locked || oldDraft || signature === JSON.stringify(initial)) return;
    const timer = window.setTimeout(() => writeDraft(storageKey, profile.id, { lines, baseVersion: order?.updated_at ?? null }), 400);
    return () => window.clearTimeout(timer);
  }, [initial, lines, locked, oldDraft, order?.updated_at, profile.id, ready, signature, storageKey]);

  function update(key: string, patch: Partial<UniformLineDraft>) { setLines(current => current.map(line => line.key === key ? { ...line, ...patch } : line)); }
  function add(entry: UniformCatalogItem) { setLines(current => [...current, { key: crypto.randomUUID(), catalogId: entry.id, size: entry.sizes.length === 1 ? entry.sizes[0] : '', color: entry.colors?.length === 1 ? entry.colors[0] : '', quantity: '1', number: '', surname: '', addSurname: false }]); }
  async function save(submit: boolean) {
    if (inFlight.current || locked || !ready) return;
    setError(null);
    const problem = validateUniformDraft(lines, catalog, submit);
    if (problem) { setError(problem); return; }
    inFlight.current = true; setBusy(true);
    try {
      const payload = lines.map(line => ({ item_id: line.itemId ?? null, catalog_item_id: line.catalogId, size: line.size, color: line.color, quantity: Number(line.quantity),
        print_number: line.number === '' ? null : Number(line.number), surname_print: line.addSurname ? line.surname.trim() : null,
        expected_catalog_updated_at: catalog.find(entry => entry.id === line.catalogId)?.updated_at ?? null }));
      const requestSignature = JSON.stringify([payload, submit, order?.updated_at]);
      if (operation.current?.signature !== requestSignature) operation.current = { signature: requestSignature, id: crypto.randomUUID() };
      const result = await client.rpc('save_uniform_order', { p_player_id: player.id, p_items: payload, p_submit: submit, p_operation_id: operation.current.id, p_expected_updated_at: order?.updated_at ?? null }).abortSignal(AbortSignal.timeout(20000)).single();
      const returned = result.data as { id?: string } | null;
      if (result.error || !returned?.id || (order && returned.id !== order.id)) throw result.error ?? new Error('INVALID_RESPONSE');
      const saved = await reloadUniformOrder(client, returned.id);
      if (saved.player_id !== player.id) throw new Error('INVALID_RESPONSE');
      clearDraft(storageKey); operation.current = null; onSaved(saved, submit);
    } catch (caught) { setError(uniformError(caught)); writeDraft(storageKey, profile.id, { lines, baseVersion: order?.updated_at ?? null }); }
    finally { inFlight.current = false; setBusy(false); }
  }

  if (locked) return <><UniformCatalogPreview catalog={catalog} category={category} /><div className="panel-section"><Pill tone="warning">{UNIFORM_STATUS_LABELS.preparing}</Pill><p>Адміністратор уже опрацьовує це замовлення. Зміни узгодьте з ним.</p><UniformItemDetails items={order?.uniform_request_items ?? []} />{order?.admin_note && <p><b>Коментар адміністратора:</b> {order.admin_note}</p>}</div></>;
  const selectedItems = draftUniformItems(lines, catalog, order?.uniform_request_items ?? []);
  const visible = catalog.filter(entry => uniformCategory(entry) === category && (entry.is_active || lines.some(line => line.catalogId === entry.id)));
  return <form data-refresh-paused={busy || Boolean(oldDraft) || signature !== JSON.stringify(initial)} className="uniform-order-form" onSubmit={event => { event.preventDefault(); void save(true); }}>
    {order && <Pill tone={order.status === 'requested' ? 'warning' : 'neutral'}>{UNIFORM_STATUS_LABELS[order.status]}</Pill>}
    {restored && <StatusMessage kind="warning">Відновлено незбережену чернетку цього замовлення.</StatusMessage>}
    {oldDraft && <StatusMessage kind="warning">На сервері вже є новіші дані. Перегляньте їх перед відновленням своєї чернетки. <button type="button" className="text-action" onClick={() => { setLines(oldDraft.lines); setOldDraft(null); setRestored(true); }}>Відновити мою чернетку</button> <button type="button" className="text-action" onClick={() => { clearDraft(storageKey); setOldDraft(null); }}>Прибрати чернетку</button></StatusMessage>}
    <div className="uniform-shop-grid">{visible.map(entry => {
      const chosen = lines.filter(line => line.catalogId === entry.id);
      return <article className={`uniform-product-card${chosen.length ? ' selected' : ''}${!entry.is_active ? ' retired' : ''}`} key={entry.id}>
        <div className="uniform-card-heading"><UniformProductImage imageKey={entry.image_key} color={chosen[0]?.color || entry.colors?.[0]} name={entry.name} /><div><h3>{entry.name}</h3><strong className="uniform-unit-price">{money(entry.unit_price)}</strong><small>{entry.colors?.join(' / ')}</small><label className="uniform-choose"><input type="checkbox" checked={chosen.length > 0} disabled={busy || !ready} onChange={event => event.target.checked ? add(entry) : setLines(current => current.filter(line => line.catalogId !== entry.id))} /><span>{chosen.length ? 'Обрано' : 'Обрати'}</span></label></div></div>
        {!entry.is_active && <p className="field-help">Позиція більше не пропонується. Її можна залишити без змін або прибрати.</p>}
        {chosen.map((line, index) => <div className="uniform-variant" key={line.key}>
          {chosen.length > 1 && <div className="section-title-row"><b>Варіант {index + 1}</b><button type="button" className="icon-action" aria-label={`Прибрати ${entry.name} варіант ${index + 1}`} disabled={busy} onClick={() => setLines(current => current.filter(row => row.key !== line.key))}><Trash2 size={15} /></button></div>}
          {(entry.colors?.length ?? 0) > 1 ? <div className="uniform-color-options" role="radiogroup" aria-label={`${entry.name}: колір ${index + 1}`}>{entry.colors?.map(color => <button type="button" role="radio" aria-checked={line.color === color} key={color} disabled={busy || !entry.is_active} onClick={() => update(line.key, { color })}><span className={`uniform-color-dot ${color === 'Жовтий' ? 'yellow' : color === 'Чорний' ? 'black' : 'other'}`} />{color}</button>)}</div> : <p className="uniform-fixed-option">Колір: <b>{line.color}</b></p>}
          <div className="uniform-size-quantity">{entry.sizes.length === 1 ? <div className="uniform-fixed-size">{entry.sizes[0]}</div> : <label><span>Розмір</span><select aria-label={`${entry.name}: розмір ${index + 1}`} value={line.size} disabled={busy || !entry.is_active} onChange={event => update(line.key, { size: event.target.value })}><option value="">Оберіть розмір</option>{entry.sizes.map(size => <option key={size}>{size}</option>)}</select></label>}<label><span>Кількість</span><input aria-label={`${entry.name}: кількість ${index + 1}`} type="number" min={1} max={99} value={line.quantity} disabled={busy || !entry.is_active} onChange={event => update(line.key, { quantity: event.target.value })} /></label></div>
          {entry.supports_number && <label><span>Ігровий номер · {money(entry.number_print_price)}</span><input aria-label={`${entry.name}: номер ${index + 1}`} type="text" inputMode="numeric" maxLength={2} value={line.number} placeholder="Не наносити" disabled={busy || !entry.is_active} onChange={event => update(line.key, { number: event.target.value })} /></label>}
          {entry.supports_surname && <div><label className="check-field"><input type="checkbox" checked={line.addSurname} disabled={busy || !entry.is_active} onChange={event => update(line.key, { addSurname: event.target.checked, surname: line.surname || player.last_name || player.full_name.split(' ')[0] })} /><span>Прізвище · +{money(entry.surname_print_price)}</span></label>{line.addSurname && <label><span>Прізвище для нанесення</span><input aria-label={`${entry.name}: прізвище ${index + 1}`} maxLength={80} value={line.surname} disabled={busy || !entry.is_active} onChange={event => update(line.key, { surname: event.target.value })} /></label>}</div>}
        </div>)}
        {chosen.length > 0 && entry.is_active && <button className="text-action uniform-add-variant" type="button" disabled={busy} onClick={() => add(entry)}><Plus size={14} />Ще колір або розмір</button>}
      </article>;
    })}</div>
    <section className="panel-section uniform-basket"><h3>Ваше замовлення · {player.full_name}</h3>{lines.length ? <UniformItemDetails items={selectedItems} /> : <p className="muted">Оберіть речі, їхні кольори та розміри.</p>}
      {error && <StatusMessage kind="error">{error}</StatusMessage>}
      <div className="uniform-submit-actions"><button className="primary-action" type="submit" disabled={busy || !ready}>{busy ? 'Збереження…' : 'Надіслати заявку'}</button><button className="secondary-action" type="button" disabled={busy || !ready || (!lines.length && !order)} onClick={() => void save(false)}>Зберегти чернетку</button>{error && <button className="text-action" type="button" disabled={busy} onClick={() => void onReload()}>Оновити каталог і дані</button>}</div>
      <p className="field-help">Чернетка не є замовленням. Заявка потрапляє адміністратору лише після вибору речей, кольорів і розмірів.</p>
      {order?.admin_note && <p><b>Коментар адміністратора:</b> {order.admin_note}</p>}
    </section>
  </form>;
}

// Keep catalogue photos visible even when there is no eligible player or an order is locked.
function UniformCatalogPreview({ catalog, category }: { catalog: UniformCatalogItem[]; category: UniformCategory }) {
  const items = catalog.filter(entry => entry.is_active && uniformCategory(entry) === category);
  return <div className="uniform-shop-grid">{items.map(entry => <article className="uniform-product-card" key={entry.id}>
    <div className="uniform-card-heading"><UniformProductImage imageKey={entry.image_key} color={entry.colors?.[0]} name={entry.name} /><div><h3>{entry.name}</h3><strong className="uniform-unit-price">{money(entry.unit_price)}</strong><small>{entry.colors?.join(' / ')}</small><p>Розміри: {entry.sizes.join(', ')}</p></div></div>
  </article>)}</div>;
}
