"use client";

import type { SupabaseClient } from '@supabase/supabase-js';
import { BellRing, Pencil, RefreshCw, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { EmptyState, LoadingState, Modal, Pill, StatusMessage } from '@/components/common/workspace-ui';
import { GroupAssignmentPicker } from '@/components/common/group-assignment-picker';
import { useAutomaticRefresh } from '@/lib/browser/use-automatic-refresh';
import { AGE_GROUP_VALUES } from '@/lib/domain/age-groups';
import { announcementError, announcementText } from '@/lib/domain/announcements';
import { combineKyivDateTime, formatDateTime, kyivDateKey } from '@/lib/domain/format';
import type { GroupSummary, Profile } from '@/lib/domain/types';

interface Target { target_type: 'all' | 'coach' | 'age' | 'group'; coach_id: string | null; age: number | null; group_id: string | null; }
interface AnnouncementRow { id: string; title: string; body: string; updated_at: string; ends_at: string | null; require_acknowledgement: boolean; is_active: boolean; announcement_targets: Target[]; }
interface Recipient { profile_id: string; full_name: string; read_at: string | null; }

export function AnnouncementManagement({ client, groups }: { client: SupabaseClient; profile: Profile; groups: GroupSummary[] }) {
  const [coaches, setCoaches] = useState<Array<Pick<Profile, 'id' | 'full_name'>>>([]);
  const [history, setHistory] = useState<AnnouncementRow[]>([]);
  const [text, setText] = useState(''), [endsAt, setEndsAt] = useState('');
  const [all, setAll] = useState(true), [ack, setAck] = useState(false);
  const [coachIds, setCoachIds] = useState<string[]>([]), [ages, setAges] = useState<number[]>([]), [groupIds, setGroupIds] = useState<string[]>([]);
  const [editing, setEditing] = useState<AnnouncementRow | null>(null), [removing, setRemoving] = useState<AnnouncementRow | null>(null);
  const [busy, setBusy] = useState(false), [loading, setLoading] = useState(true);
  const [error, setError] = useState(''), [notice, setNotice] = useState('');
  const requestId = useRef<string | null>(null), inFlight = useRef(false), loadSequence = useRef(0);

  const load = useCallback(async () => {
    const sequence = ++loadSequence.current;
    try {
      const [staff, announcements] = await Promise.all([
        client.from('profiles').select('id, full_name').eq('role', 'coach').eq('status', 'active').order('full_name'),
        client.from('announcements').select('id, title, body, updated_at, ends_at, require_acknowledgement, is_active, announcement_targets(target_type, coach_id, age, group_id)').order('created_at', { ascending: false }).limit(20),
      ]);
      if (staff.error || announcements.error || !Array.isArray(staff.data) || !Array.isArray(announcements.data)) throw Error('READ_FAILED');
      if (sequence === loadSequence.current) { setCoaches(staff.data); setHistory(announcements.data as unknown as AnnouncementRow[]); }
    } catch { if (sequence === loadSequence.current) setError('Не вдалося завантажити оголошення та адресатів.'); }
    finally { if (sequence === loadSequence.current) setLoading(false); }
  }, [client]);
  useEffect(() => { const requests = loadSequence; void load(); return () => { requests.current++; }; }, [load]);

  function reset() { setEditing(null); setText(''); setEndsAt(''); setAll(true); setAck(false); setCoachIds([]); setAges([]); setGroupIds([]); requestId.current = null; }
  function edit(row: AnnouncementRow) {
    reset(); setEditing(row); setText(announcementText(row)); setEndsAt(row.ends_at ? kyivDateKey(row.ends_at) : ''); setAck(row.require_acknowledgement);
    setAll(row.announcement_targets.some(t => t.target_type === 'all'));
    setCoachIds(row.announcement_targets.flatMap(t => t.coach_id ? [t.coach_id] : []));
    setAges(row.announcement_targets.flatMap(t => t.age != null ? [t.age] : []));
    setGroupIds(row.announcement_targets.flatMap(t => t.group_id ? [t.group_id] : []));
    setError(''); setNotice('');
    window.requestAnimationFrame(() => document.getElementById('announcement-editor')?.scrollIntoView({ behavior:'smooth', block:'start' }));
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (inFlight.current || !text.trim()) return;
    const targets: Target[] = all ? [{ target_type:'all',coach_id:null,age:null,group_id:null }] : [
      ...coachIds.map(coach_id => ({ target_type:'coach' as const,coach_id,age:null,group_id:null })),
      ...ages.map(age => ({ target_type:'age' as const,coach_id:null,age,group_id:null })),
      ...groupIds.map(group_id => ({ target_type:'group' as const,coach_id:null,age:null,group_id })),
    ];
    if (!targets.length) { setError('Оберіть хоча б одного адресата.'); return; }
    inFlight.current = true; setBusy(true); setError(''); setNotice('');
    requestId.current ??= editing?.id ?? crypto.randomUUID();
    try {
      const result = await client.rpc('save_announcement', { p_id:requestId.current,p_text:text.trim(),p_ends_at:endsAt ? combineKyivDateTime(endsAt,'23:59') : null,p_ack:ack,p_targets:targets,p_expected_updated_at:editing?.updated_at ?? null }).abortSignal(AbortSignal.timeout(20000)).single();
      const row = result.data as { id?:string; body?:string } | null;
      if (result.error || row?.id !== requestId.current || row.body !== text.trim()) throw result.error ?? Error('INVALID_RESPONSE');
      reset(); setNotice('Оголошення збережено. Воно відображатиметься першим у плані відповідних тренерів.'); await load();
    } catch (caught) { setError(announcementError(caught)); }
    finally { inFlight.current = false; setBusy(false); }
  }
  async function remove() {
    if (!removing || inFlight.current) return;
    inFlight.current = true; setBusy(true); setError('');
    try {
      const result = await client.from('announcements').delete().eq('id',removing.id).eq('updated_at',removing.updated_at).select('id').maybeSingle();
      if (result.error || result.data?.id !== removing.id) throw result.error ?? Error('ANNOUNCEMENT_CHANGED');
      if (editing?.id === removing.id) reset(); setRemoving(null); setNotice('Оголошення видалено.'); await load();
    } catch (caught) { setError(announcementError(caught)); }
    finally { inFlight.current = false; setBusy(false); }
  }
  return <div className="management-grid">
    <form id="announcement-editor" className="form-stack management-form announcement-editor" onSubmit={event => void submit(event)}>
      <div className="form-title-row"><h3>{editing ? 'Редагування оголошення' : 'Нове оголошення'}</h3>{editing && <button type="button" className="secondary-action small" disabled={busy} onClick={reset}>Скасувати</button>}</div>
      <fieldset disabled={busy} className="announcement-fields">
        <label><span>Текст оголошення</span><textarea aria-label="Текст оголошення" rows={6} maxLength={10000} required value={text} onChange={event => setText(event.target.value)} /></label>
        <label><span>Показувати до</span><input type="date" value={endsAt} onChange={event => setEndsAt(event.target.value)} /></label>
        <label className="check-field"><input type="checkbox" checked={ack} onChange={event => setAck(event.target.checked)} /><span>Попросити позначити ознайомлення</span></label>
        {editing && ack && <p className="field-help">Після зміни тексту адресати мають підтвердити ознайомлення повторно.</p>}
        <fieldset><legend>Одержувачі</legend><label className="check-field"><input type="checkbox" checked={all} onChange={event => setAll(event.target.checked)} /><span>Усі тренери</span></label>
          {!all && <><p className="field-caption">Конкретні тренери</p><div className="checkbox-grid">{coaches.map(coach => <label key={coach.id} className="check-field"><input type="checkbox" checked={coachIds.includes(coach.id)} onChange={event => setCoachIds(ids => event.target.checked ? [...ids,coach.id] : ids.filter(id => id !== coach.id))} /><span>{coach.full_name}</span></label>)}</div>
            <p className="field-caption">Вікові категорії</p><div className="age-picker">{AGE_GROUP_VALUES.map(age => <button type="button" key={age} className={ages.includes(age) ? 'active' : ''} onClick={() => setAges(values => values.includes(age) ? values.filter(v => v !== age) : [...values,age])}>U{age}</button>)}</div>
            <p className="field-caption">Конкретні групи</p><GroupAssignmentPicker groups={groups} selected={groupIds} onToggle={(id,selected) => setGroupIds(ids => selected ? [...ids,id] : ids.filter(value => value !== id))} /></>}
        </fieldset>
      </fieldset>
      {error && <StatusMessage kind="error">{error}</StatusMessage>}{notice && <StatusMessage kind="success">{notice}</StatusMessage>}
      <button className="primary-action" disabled={busy || loading}><BellRing size={18} aria-hidden="true" />{busy ? 'Збереження…' : editing ? 'Зберегти зміни' : 'Створити оголошення'}</button>
    </form>
    <div><h3 className="management-title">Останні оголошення</h3>{loading ? <LoadingState /> : history.length ? <div className="announcement-history-list">{history.map(row => <article key={row.id} className="panel-section announcement-admin-card">
      <div className="section-title-row"><b>Оголошення</b><Pill tone={row.is_active ? 'success' : 'neutral'}>{row.is_active ? 'Активне' : 'Вимкнене'}</Pill></div>
      <p className="announcement-text">{announcementText(row)}</p><small>{row.ends_at ? `До ${kyivDateKey(row.ends_at).split('-').reverse().join('.')}` : 'Без кінцевої дати'}</small>
      <div className="row-actions"><button type="button" className="secondary-action small" disabled={busy} onClick={() => edit(row)}><Pencil size={15} aria-hidden="true" />Редагувати</button><button type="button" className="danger-action small" disabled={busy} onClick={() => { setError(''); setRemoving(row); }}><Trash2 size={15} aria-hidden="true" />Видалити</button></div>
      {row.require_acknowledgement && <AnnouncementRecipients client={client} announcement={row} />}
    </article>)}</div> : <EmptyState title="Оголошень ще немає" />}</div>
    {removing && <Modal title="Видалити оголошення?" onClose={() => !busy && setRemoving(null)} footer={<><button type="button" className="secondary-action" disabled={busy} onClick={() => setRemoving(null)}>Скасувати</button><button type="button" className="danger-action" disabled={busy} onClick={() => void remove()}>Видалити</button></>}><p>Оголошення зникне у всіх його адресатів.</p>{error && <StatusMessage kind="error">{error}</StatusMessage>}</Modal>}
  </div>;
}

function AnnouncementRecipients({ client, announcement }: { client: SupabaseClient; announcement: AnnouncementRow }) {
  const [open, setOpen] = useState(false), [rows, setRows] = useState<Recipient[] | null>(null), [error, setError] = useState('');
  const sequence = useRef(0);
  const load = useCallback(async () => {
    const current = ++sequence.current;
    try {
      const result = await client.rpc('announcement_recipient_status',{ p_announcement_id:announcement.id }).abortSignal(AbortSignal.timeout(20000));
      if (result.error || !Array.isArray(result.data)) throw result.error ?? Error('INVALID_RESPONSE');
      if (current === sequence.current) { setRows(result.data as Recipient[]); setError(''); }
    } catch { if (current === sequence.current) setError('Не вдалося перевірити ознайомлення.'); }
  }, [client,announcement.id]);
  useAutomaticRefresh(load,open);
  useEffect(() => { if (open) { setRows(null); void load(); } }, [open,load,announcement.updated_at]);
  const read = rows?.filter(row => row.read_at), pending = rows?.filter(row => !row.read_at);
  return <details className="announcement-recipients" open={open} onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>Ознайомлення тренерів{rows && !error ? ` · підтвердили ${read!.length} · не підтвердили ${pending!.length}` : ''}</summary>
    {open && <div>{error ? <StatusMessage kind="error">{error}</StatusMessage> : rows === null ? <LoadingState label="Перевіряємо ознайомлення…" /> : <div className="announcement-recipient-columns">
      <div><h4>Не підтвердили ознайомлення — {pending!.length}</h4>{pending!.length ? <ul>{pending!.map(row => <li key={row.profile_id}>{row.full_name}</li>)}</ul> : <p>Усі адресати підтвердили ознайомлення.</p>}</div>
      <div><h4>Ознайомилися — {read!.length}</h4>{read!.length ? <ul>{read!.map(row => <li key={row.profile_id}>{row.full_name}<small>{formatDateTime(row.read_at!)}</small></li>)}</ul> : <p>Підтверджень ще немає.</p>}</div>
    </div>}<button type="button" className="text-action" onClick={() => void load()}><RefreshCw size={15} aria-hidden="true" />Оновити ознайомлення</button></div>}
  </details>;
}
