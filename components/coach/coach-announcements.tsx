"use client";

import type { SupabaseClient } from '@supabase/supabase-js';
import { Check } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { LoadingState, StatusMessage } from '@/components/common/workspace-ui';
import { useAutomaticRefresh } from '@/lib/browser/use-automatic-refresh';
import { announcementError, announcementText } from '@/lib/domain/announcements';
import { formatDate } from '@/lib/domain/format';

interface CoachAnnouncement {
  id: string; title: string; body: string; updated_at: string; ends_at: string | null;
  require_acknowledgement: boolean; announcement_reads: Array<{ read_at: string }>;
}

export function CoachAnnouncements({ client }: { client: SupabaseClient }) {
  const [rows, setRows] = useState<CoachAnnouncement[] | null>(null);
  const [error, setError] = useState('');
  const [ackError, setAckError] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const request = useRef(0);
  const ackInFlight = useRef(false);
  const load = useCallback(async () => {
    const sequence = ++request.current;
    try {
      const now = new Date().toISOString();
      const result = await client.from('announcements')
        .select('id, title, body, updated_at, ends_at, require_acknowledgement, announcement_reads(read_at)')
        .eq('is_active', true).lte('starts_at', now).or(`ends_at.is.null,ends_at.gte.${now}`)
        .order('starts_at', { ascending: false });
      if (result.error || !Array.isArray(result.data)) throw result.error ?? Error('INVALID_RESPONSE');
      if (sequence === request.current) { setRows(result.data as CoachAnnouncement[]); setError(''); }
    } catch { if (sequence === request.current) setError('Не вдалося завантажити оголошення адміністратора.'); }
  }, [client]);
  const online = useAutomaticRefresh(load);
  useEffect(() => { const requests = request; void load(); return () => { requests.current++; }; }, [load]);

  async function acknowledge(row: CoachAnnouncement) {
    if (ackInFlight.current) return;
    ackInFlight.current = true; setBusy(row.id); setAckError('');
    try {
      const result = await client.rpc('acknowledge_announcement', {
        p_announcement_id: row.id, p_expected_updated_at: row.updated_at,
      }).abortSignal(AbortSignal.timeout(20000)).single();
      const saved = result.data as { announcement_id?: string; read_at?: string } | null;
      if (result.error || saved?.announcement_id !== row.id || !saved.read_at) throw result.error ?? Error('INVALID_RESPONSE');
      request.current++;
      setRows(current => current?.map(item => item.id === row.id && item.updated_at === row.updated_at
        ? { ...item, announcement_reads: [{ read_at: saved.read_at! }] } : item) ?? null);
    } catch (caught) { setAckError(announcementError(caught)); await load(); }
    finally { ackInFlight.current = false; setBusy(null); }
  }

  if (rows === null && !error) return <LoadingState label="Завантажуємо оголошення…" />;
  if (!rows?.length && !error && !ackError) return null;
  return <section className="announcement-list" aria-label="Оголошення адміністратора">
    {error && <><StatusMessage kind="error">{error}</StatusMessage><button type="button" className="secondary-action" onClick={() => void load()}>Оновити оголошення</button></>}
    {ackError && <StatusMessage kind="error">{ackError}</StatusMessage>}
    {[...(rows ?? [])].sort((a, b) => Number(Boolean(a.announcement_reads?.length)) - Number(Boolean(b.announcement_reads?.length))).map(row => <article key={row.id} className="announcement-card">
      <div><span className="announcement-badge">Оголошення адміністратора</span><p className="announcement-text">{announcementText(row)}</p>{row.ends_at && <small>До {formatDate(row.ends_at)}</small>}</div>
      {row.require_acknowledgement && (row.announcement_reads?.length
        ? <span className="announcement-confirmed"><Check size={17} aria-hidden="true" />Ознайомлений</span>
        : <button type="button" className="secondary-action" disabled={!online || busy !== null} onClick={() => void acknowledge(row)}><Check size={17} aria-hidden="true" />{busy === row.id ? 'Збереження…' : 'Ознайомлений'}</button>)}
    </article>)}
  </section>;
}
