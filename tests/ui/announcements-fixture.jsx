// Isolated adapter: no real accounts, events, or external requests.
import {createRoot} from 'react-dom/client';
import {useState} from 'react';
import {AnnouncementManagement} from '../../components/admin/announcement-management';
import {CoachPlan} from '../../components/coach/coach-plan';
const admin={id:'admin',role:'admin',status:'active',full_name:'Адміністратор'};
const coaches=[{id:'coach-a',full_name:'Андрій Тестовий',role:'coach',status:'active'},{id:'coach-b',full_name:'Богдан Тестовий',role:'coach',status:'active'}];
const group={id:'group',code:'U8A',group_kind:'age',age:8};
const qa={rows:[],reads:[],mode:null,view:'admin',calls:[],sequence:Date.now()};window.announcementQa=qa;
const stamp=()=>new Date(++qa.sequence).toISOString();
const targeted=(row,id)=>row.announcement_targets.some(t=>t.target_type==='all'||t.coach_id===id||((t.group_id==='group'||t.age===8)&&id==='coach-a'));
class Query{
 constructor(table){this.table=table;this.filters=[];}
 select(){return this;}eq(key,value){this.filters.push(r=>r[key]===value);return this;}lte(){return this;}or(){return this;}order(){return this;}limit(){return this;}
 delete(){this.removing=true;return this;}maybeSingle(){this.one=true;return this;}
 then(resolve,reject){return Promise.resolve().then(()=>{
  let rows=this.table==='profiles'?coaches:qa.rows.filter(row=>qa.view==='admin'||targeted(row,'coach-a')).map(row=>({...row,announcement_reads:qa.reads.filter(r=>r.announcement_id===row.id&&r.profile_id==='coach-a')}));
  rows=rows.filter(row=>this.filters.every(f=>f(row)));
  if(this.removing)qa.rows=qa.rows.filter(row=>!rows.some(r=>r.id===row.id));
  return{data:structuredClone(this.one?rows[0]??null:rows),error:null};
 }).then(resolve,reject);}
}
const client={from:table=>new Query(table),rpc(name,args){return{abortSignal(){return this;},single(){return this;},then(resolve,reject){return Promise.resolve().then(()=>{
 qa.calls.push({name,args});
 if(qa.mode==='null'&&name!=='announcement_recipient_status')return{data:null,error:null};
 if(qa.mode==='recipient-error'&&name==='announcement_recipient_status')return{data:null,error:{message:'Isolated failure'}};
 if(name==='save_announcement'){
  let row=qa.rows.find(r=>r.id===args.p_id);
  if(row&&row.body!==args.p_text)qa.reads=qa.reads.filter(r=>r.announcement_id!==row.id);
  const values={id:args.p_id,title:args.p_text.split('\n')[0].slice(0,120),body:args.p_text,ends_at:args.p_ends_at,require_acknowledgement:args.p_ack,announcement_targets:args.p_targets,is_active:true,updated_at:stamp(),starts_at:stamp()};
  if(row)Object.assign(row,values);else{row=values;qa.rows.unshift(row);}return{data:structuredClone(row),error:null};
 }
 if(name==='announcement_recipient_status'){
  const row=qa.rows.find(r=>r.id===args.p_announcement_id);
  return{data:coaches.filter(c=>row&&targeted(row,c.id)).map(c=>({profile_id:c.id,full_name:c.full_name,read_at:qa.reads.find(r=>r.announcement_id===row.id&&r.profile_id===c.id)?.read_at??null})),error:null};
 }
 if(name==='acknowledge_announcement'){
  const row=qa.rows.find(r=>r.id===args.p_announcement_id);
  if(row.updated_at!==args.p_expected_updated_at)return{data:null,error:{message:'ANNOUNCEMENT_CHANGED'}};
  const read={announcement_id:row.id,profile_id:'coach-a',read_at:stamp()};qa.reads.push(read);return{data:read,error:null};
 }
 throw Error('Unexpected RPC '+name);
 }).then(resolve,reject);}};}};
function App(){const[view,setView]=useState('admin');return <main style={{maxWidth:1150,margin:'auto',padding:16}}><nav><button onClick={()=>{qa.view='admin';setView('admin');}}>Тест: адміністратор</button><button onClick={()=>{qa.view='coach';setView('coach');}}>Тест: тренер</button></nav>{view==='admin'?<AnnouncementManagement client={client} profile={admin} groups={[group]}/>:<CoachPlan client={client} profile={coaches[0]} groups={[]}/>}</main>;}
createRoot(document.getElementById('root')).render(<App/>);
