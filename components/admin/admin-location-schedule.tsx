"use client";

import type { SupabaseClient } from '@supabase/supabase-js';
import { Copy, Pencil, Plus, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { EmptyState, LoadingState, Modal, StatusMessage } from '@/components/common/workspace-ui';
import { OFFLINE_MESSAGE, useAutomaticRefresh } from '@/lib/browser/use-automatic-refresh';
import { WEEKDAYS, slotTime } from '@/lib/domain/club-weekly-schedule';
import { locationConflicts, locationDays, locationGroupKey, locationRows, locationTimeLabel, validateLocationValues,
  type LocationEntry, type LocationRow, type LocationValues } from '@/lib/domain/location-schedule';
import { LOCATION_SCHEDULE_FIELDS, locationScheduleError, removeLocationSlot, saveLocationSlot } from '@/lib/supabase/location-schedule';
import styles from '@/components/common/club-weekly-schedule.module.css';
import locationStyles from './admin-location-schedule.module.css';

type Editor = {kind:'new';id:string;weekday:number} | {kind:'edit'|'copy';id:string;source:LocationRow};
type Choice = {id:string;label:string};
const TITLES = {new:'Додати заняття',edit:'Редагувати заняття',copy:'Скопіювати заняття'};

function Filter({label,all,value,choices,onChange}:{label:string;all:string;value:string;choices:Choice[];onChange:(value:string)=>void}) {
  return <label><span>{label}</span><select aria-label={label} value={value} onChange={event=>onChange(event.target.value)}><option value="">{all}</option>{choices.map(choice=><option key={choice.id} value={choice.id}>{choice.label}</option>)}</select></label>;
}

export function AdminLocationSchedule({client}:{client:SupabaseClient}) {
  const [entries,setEntries]=useState<LocationEntry[]|null>(null);
  const [failed,setFailed]=useState(false),[notice,setNotice]=useState('');
  const [day,setDay]=useState(''),[group,setGroup]=useState(''),[coach,setCoach]=useState(''),[school,setSchool]=useState('');
  const [editor,setEditor]=useState<Editor|null>(null),[removing,setRemoving]=useState<LocationRow|null>(null);
  const request=useRef(0);
  const refresh=useCallback(async()=>{
    const sequence=++request.current;
    try {
      const result=await client.from('location_schedule_entries').select(LOCATION_SCHEDULE_FIELDS)
        .order('school_number').order('sort_order').order('id').abortSignal(AbortSignal.timeout(20000));
      if(result.error || !Array.isArray(result.data)) throw result.error ?? Error('INVALID_RESPONSE');
      const rows=result.data as LocationEntry[];
      if(sequence===request.current){setEntries(rows);setFailed(false);}
      return rows;
    } catch {if(sequence===request.current)setFailed(true);return null;}
  },[client]);
  const reload=useCallback(async()=>{await refresh();},[refresh]);
  const online=useAutomaticRefresh(reload);
  useEffect(()=>{const requests=request;void refresh();return()=>{requests.current++;};},[refresh]);
  const rows=locationRows(entries??[]);
  const groupOptions=[...new Map(rows.map(row=>[locationGroupKey(row),`Лок. №${row.school_number} ${row.group_name??'Групу не вказано'}`])).entries()]
    .map(([id,label])=>({id,label})).sort((a,b)=>a.label.localeCompare(b.label,'uk',{numeric:true}));
  const coachOptions=[...new Set(rows.flatMap(row=>row.coach_names))].sort((a,b)=>a.localeCompare(b,'uk')).map(name=>({id:name,label:name}));
  const schoolOptions=[...new Set(rows.map(row=>row.school_number))].sort((a,b)=>a-b).map(number=>({id:String(number),label:`Школа №${number}`}));
  const selectedGroup=groupOptions.some(option=>option.id===group)?group:'';
  const selectedCoach=coachOptions.some(option=>option.id===coach)?coach:'';
  const selectedSchool=schoolOptions.some(option=>option.id===school)?school:'';
  const visible=rows.filter(row=>(!selectedGroup||locationGroupKey(row)===selectedGroup)&&(!selectedCoach||row.coach_names.includes(selectedCoach))&&(!selectedSchool||row.school_number===Number(selectedSchool)));
  const days=locationDays(visible,day?Number(day):undefined);
  function saved(entry:LocationEntry){
    setEntries(current=>current?.some(row=>row.id===entry.id)?current.map(row=>row.id===entry.id?entry:row):[...(current??[]),entry]);
    setEditor(null);setNotice('Заняття збережено в розкладі.');void refresh();
  }
  function removed(id:string){setEntries(current=>current?.filter(row=>row.id!==id)??null);setRemoving(null);setNotice('Заняття прибрано з розкладу.');void refresh();}

  return <div className="workspace-stack" aria-label="Розклад локацій">
    <section className={`filter-bar ${styles.filters}`} aria-label="Фільтри розкладу локацій"><div className={styles.filterFields}>
      <Filter label="День" all="Увесь тиждень" value={day} choices={WEEKDAYS.map((label,index)=>({id:String(index+1),label}))} onChange={setDay}/>
      <Filter label="Група" all="Усі групи" value={selectedGroup} choices={groupOptions} onChange={setGroup}/>
      <Filter label="Тренер" all="Усі тренери" value={selectedCoach} choices={coachOptions} onChange={setCoach}/>
      <Filter label="Локація" all="Усі локації" value={selectedSchool} choices={schoolOptions} onChange={setSchool}/>
    </div><button className="primary-action" type="button" disabled={!online||entries===null} onClick={()=>setEditor({kind:'new',id:crypto.randomUUID(),weekday:Number(day)||1})}><Plus size={18} aria-hidden="true"/>Додати заняття</button></section>
    {!online&&<p className="muted" role="status">{OFFLINE_MESSAGE}</p>}
    {failed&&<div><StatusMessage kind="error">Не вдалося завантажити розклад локацій.</StatusMessage><button type="button" className="secondary-action" onClick={()=>void refresh()}>Повторити завантаження</button></div>}
    {notice&&<StatusMessage kind="success">{notice}</StatusMessage>}
    {entries===null&&!failed&&online&&<LoadingState label="Завантажуємо розклад локацій…"/>}
    {entries!==null&&(entries.length===0?<EmptyState title="Розклад локацій ще не заповнено"/>:<div className={styles.week}>
      {days.map(({weekday,label,schools})=><section className={styles.day} key={weekday} aria-label={label}>
        <h2 className={styles.dayTitle}>{label}</h2>
        {schools.length?<div className={`responsive-table ${styles.schedule} ${locationStyles.locations}`}><table className={`${styles.table} ${locationStyles.table}`} aria-label={`Розклад локацій · ${label}`} role="table">
          <thead role="rowgroup"><tr role="row"><th scope="col" role="columnheader">Локація</th><th scope="col" role="columnheader">Час</th><th scope="col" role="columnheader">Група</th><th scope="col" role="columnheader">Тренер</th><th scope="col" role="columnheader">Дії</th></tr></thead>
          {schools.map(([number,slots])=><tbody key={number} role="rowgroup">{slots.map((row,index)=><tr key={row.id} role="row">
            {index===0&&<th scope="rowgroup" role="rowheader" rowSpan={slots.length} className={styles.venue}>Школа №{number}</th>}
            <td role="cell" data-label="Час" className={styles.time}>{locationTimeLabel(row)}</td>
            <td role="cell" data-label="Група"><strong>{row.group_name??'—'}</strong></td>
            <td role="cell" data-label="Тренер">{row.coach_names.join(' та ')}</td>
            <td role="cell" className={styles.rowActions}><div className={styles.actions}>
              <button type="button" className="secondary-action small" disabled={!online} onClick={()=>setEditor({kind:'edit',id:row.id,source:row})}><Pencil size={15} aria-hidden="true"/>Редагувати</button>
              <button type="button" className="secondary-action small" disabled={!online} onClick={()=>setEditor({kind:'copy',id:crypto.randomUUID(),source:row})}><Copy size={15} aria-hidden="true"/>Скопіювати</button>
              <button type="button" className="danger-action small" disabled={!online} onClick={()=>setRemoving(row)}><Trash2 size={15} aria-hidden="true"/>Прибрати</button>
            </div></td>
          </tr>)}</tbody>)}
        </table></div>:<p className="muted">Занять немає.</p>}
      </section>)}
    </div>)}
    {editor&&<LocationEditor key={editor.id} client={client} editor={editor} rows={rows} refresh={refresh} onClose={()=>setEditor(null)} onSaved={saved}/>}
    {removing&&<RemoveLocation client={client} row={removing} onClose={()=>setRemoving(null)} onRemoved={()=>removed(removing.id)}/>}
  </div>;
}

interface SchoolOption {id:string;school_number:number;}
interface GroupOption {location_id:string|null;team_suffix:string|null;team_number:number|null;display_code:string|null;code:string;}
interface CoachOption {full_name:string;first_name:string|null;last_name:string|null;}
function groupLabel(group:GroupOption){return `${group.team_suffix==='Junior'?'Kids':group.team_suffix??group.display_code??group.code}${(group.team_number??1)>1?` ${group.team_number}`:''}`;}

function LocationEditor({client,editor,rows,refresh,onClose,onSaved}:{client:SupabaseClient;editor:Editor;rows:LocationRow[];refresh:()=>Promise<LocationEntry[]|null>;onClose:()=>void;onSaved:(entry:LocationEntry)=>void}){
  const source=editor.kind==='new'?null:editor.source;
  const formId=useId();
  const [values,setValues]=useState<LocationValues>(()=>({school_number:source?.school_number??0,group_name:source?.group_name??'',coach_names:source?[...source.coach_names]:[],weekday:editor.kind==='new'?editor.weekday:editor.source.weekday,start_time:source?slotTime(source.start_time):'17:00',end_time:source?.end_time?slotTime(source.end_time):'18:00'}));
  const [options,setOptions]=useState<{schools:SchoolOption[];groups:GroupOption[];coaches:CoachOption[]}|null>(null);
  const [optionsError,setOptionsError]=useState(false),[attempt,setAttempt]=useState(0);
  const [secondCoach,setSecondCoach]=useState((source?.coach_names.length??0)>1);
  const [busy,setBusy]=useState(false),[error,setError]=useState('');
  const inFlight=useRef(false);
  useEffect(()=>{
    let active=true;
    void Promise.all([
      client.from('club_locations').select('id, school_number').eq('is_active',true).order('school_number').abortSignal(AbortSignal.timeout(20000)),
      client.from('groups').select('location_id, team_suffix, team_number, display_code, code').eq('group_kind','location').eq('is_active',true).abortSignal(AbortSignal.timeout(20000)),
      client.from('profiles').select('full_name, first_name, last_name').eq('role','coach').eq('status','active').order('full_name').abortSignal(AbortSignal.timeout(20000)),
    ]).then(([schools,groups,coaches])=>{
      if(!active)return;
      if(schools.error||groups.error||coaches.error||!Array.isArray(schools.data)||!Array.isArray(groups.data)||!Array.isArray(coaches.data))setOptionsError(true);
      else setOptions({schools:schools.data as SchoolOption[],groups:groups.data as GroupOption[],coaches:coaches.data as CoachOption[]});
    }).catch(()=>{if(active)setOptionsError(true);});
    return()=>{active=false;};
  },[client,attempt]);
  const schoolOptions=[...new Set([...(options?.schools.map(s=>s.school_number)??[]),...(source?[source.school_number]:[])])].sort((a,b)=>a-b);
  const locationId=options?.schools.find(s=>s.school_number===values.school_number)?.id;
  const groupOptions=[...new Set([...(options?.groups.filter(g=>g.location_id===locationId).map(groupLabel)??[]),...(source&&source.school_number===values.school_number&&source.group_name?[source.group_name]:[])])].sort((a,b)=>a.localeCompare(b,'uk',{numeric:true}));
  const coachOptions=[...new Set([...(options?.coaches.map(coach=>coach.last_name&&coach.first_name?`${coach.last_name} ${coach.first_name}`:coach.full_name.trim())??[]),...(source?.coach_names??[])])].sort((a,b)=>a.localeCompare(b,'uk'));
  const conflicts=locationConflicts(values,rows,editor.id);
  function coachAt(index:number,name:string){setValues(current=>{const coaches=[...current.coach_names];coaches[index]=name;return{...current,coach_names:coaches};});}
  async function save(event:FormEvent<HTMLFormElement>){
    event.preventDefault();if(inFlight.current||!options)return;
    const problem=validateLocationValues(values);if(problem){setError(problem);return;}
    inFlight.current=true;setBusy(true);setError('');
    try{
      const latest=await refresh();if(!latest)throw Error('LOCATION_REFRESH_FAILED');
      const latestConflicts=locationConflicts(values,locationRows(latest),editor.id);
      const shown=new Map(conflicts.map(({row,reasons})=>[row.id,reasons.join(',')]));
      if(latestConflicts.some(({row,reasons})=>shown.get(row.id)!==reasons.join(','))){setError('Розклад оновився. Перегляньте накладки й натисніть «Зберегти» ще раз.');return;}
      const saved=await saveLocationSlot(client,editor.id,values,editor.kind==='edit'?editor.source:undefined);
      onSaved(saved);
    }catch(caught){setError(locationScheduleError(caught));}
    finally{inFlight.current=false;setBusy(false);}
  }
  const close=()=>{if(!inFlight.current)onClose();};
  return <Modal title={TITLES[editor.kind]} onClose={close} footer={<div className="workspace-stack">{error&&<StatusMessage kind="error">{error}</StatusMessage>}<div className={styles.actions}><button type="button" className="secondary-action" disabled={busy} onClick={close}>Скасувати</button><button type="submit" className="primary-action" form={formId} disabled={busy||!options}>{busy?'Зберігаємо…':'Зберегти'}</button></div></div>}>
    {optionsError&&<><StatusMessage kind="error">Не вдалося завантажити локації, групи й тренерів.</StatusMessage><button type="button" className="secondary-action" onClick={()=>{setOptionsError(false);setAttempt(value=>value+1);}}>Повторити</button></>}
    {!options&&!optionsError&&<LoadingState/>}
    {options&&<form id={formId} className="form-grid" onSubmit={event=>void save(event)}><fieldset disabled={busy} className={`span-2 ${locationStyles.editorFields}`}>
      <label><span>День тижня</span><select aria-label="День тижня" value={values.weekday} onChange={event=>setValues({...values,weekday:Number(event.target.value)})}>{WEEKDAYS.map((label,index)=><option key={label} value={index+1}>{label}</option>)}</select></label>
      <label><span>Локація</span><select aria-label="Локація" required value={values.school_number||''} onChange={event=>setValues({...values,school_number:Number(event.target.value),group_name:''})}><option value="">Оберіть локацію</option>{schoolOptions.map(number=><option key={number} value={number}>Школа №{number}</option>)}</select></label>
      <label><span>Група</span><select aria-label="Група" required value={values.group_name} onChange={event=>setValues({...values,group_name:event.target.value})}><option value="">Оберіть групу</option>{groupOptions.map(label=><option key={label}>{label}</option>)}</select></label>
      {values.school_number>0&&!groupOptions.length&&<p className="field-help span-2">Спочатку додайте групу цієї локації в розділі «Групи».</p>}
      <label><span>Початок</span><input aria-label="Початок" type="time" required value={values.start_time} onChange={event=>setValues({...values,start_time:event.target.value})}/></label>
      <label><span>Завершення</span><input aria-label="Завершення" type="time" required value={values.end_time??''} onChange={event=>setValues({...values,end_time:event.target.value})}/></label>
      <label className="span-2"><span>Тренер</span><select aria-label="Тренер" required value={values.coach_names[0]??''} onChange={event=>coachAt(0,event.target.value)}><option value="">Оберіть тренера</option>{coachOptions.map(name=><option key={name}>{name}</option>)}</select></label>
      {secondCoach?<label className="span-2"><span>Другий тренер (необов’язково)</span><select value={values.coach_names[1]??''} onChange={event=>coachAt(1,event.target.value)}><option value="">Не вказано</option>{coachOptions.map(name=><option key={name}>{name}</option>)}</select></label>:<button type="button" className="text-action span-2" onClick={()=>setSecondCoach(true)}>Додати другого тренера</button>}
      {conflicts.length>0&&<div className="span-2" role="status"><strong>Накладки в розкладі</strong><ul className={styles.warnings}>{conflicts.map(({row,reasons})=><li key={row.id}>{WEEKDAYS[row.weekday-1]}, {locationTimeLabel(row)} · Школа №{row.school_number} · {row.group_name} · {row.coach_names.join(' та ')}. Збіг — {reasons.join(', ')}.</li>)}</ul></div>}
    </fieldset></form>}
  </Modal>;
}

function RemoveLocation({client,row,onClose,onRemoved}:{client:SupabaseClient;row:LocationRow;onClose:()=>void;onRemoved:()=>void}){
  const [busy,setBusy]=useState(false),[error,setError]=useState('');const inFlight=useRef(false);
  async function remove(){if(inFlight.current)return;inFlight.current=true;setBusy(true);setError('');try{await removeLocationSlot(client,row);onRemoved();}catch(caught){setError(locationScheduleError(caught));}finally{inFlight.current=false;setBusy(false);}}
  const close=()=>{if(!inFlight.current)onClose();};
  return <Modal title="Прибрати заняття з розкладу?" onClose={close} footer={<div className="workspace-stack">{error&&<StatusMessage kind="error">{error}</StatusMessage>}<div className={styles.actions}><button type="button" className="secondary-action" disabled={busy} onClick={close}>Скасувати</button><button type="button" className="danger-action" disabled={busy} onClick={()=>void remove()}>{busy?'Прибираємо…':'Прибрати'}</button></div></div>}><p>{WEEKDAYS[row.weekday-1]}, {locationTimeLabel(row)} · Школа №{row.school_number} · {row.group_name} · {row.coach_names.join(' та ')}</p></Modal>;
}
