// Isolated browser data. No request reaches the real application or Supabase.
import {createRoot} from 'react-dom/client';
import {AdminLocationSchedule} from '../../components/admin/admin-location-schedule';
const qa=window.locationScheduleQa;
qa.entries=JSON.parse(localStorage.getItem('location-schedule-qa')??'null')??qa.entries;
qa.calls=[];qa.sequence=Date.now();qa.mode=null;qa.optionsFail=false;
const persist=()=>localStorage.setItem('location-schedule-qa',JSON.stringify(qa.entries));
const stamp=()=>new Date(++qa.sequence).toISOString();
const numbers=[2,5,15,16,21,29];
const schools=numbers.map(school_number=>({id:`school-${school_number}`,school_number,is_active:true}));
const groups=[...new Map(qa.entries.map(row=>[`${row.school_number}-${row.group_name}`,row])).values()].map(row=>({location_id:`school-${row.school_number}`,code:`Локація №${row.school_number} ${row.group_name}`,display_code:`Лок. №${row.school_number} ${row.group_name}`,group_kind:'location',team_suffix:row.group_name?.startsWith('Kids')?'Junior':row.group_name,team_number:row.group_name?.endsWith(' 2')?2:1,is_active:!(row.school_number===21&&row.group_name==='B')}));
groups.push({location_id:'school-2',code:'Локація №2 A',display_code:'Лок. №2 A',group_kind:'location',team_suffix:'A',team_number:1,is_active:true});
const coaches=[...new Set([...qa.entries.flatMap(row=>row.coach_names),'Гевчук Богдан','Другий Тренер'])].map(full_name=>({full_name,last_name:full_name.split(' ')[0],first_name:full_name.split(' ')[1],role:'coach',status:'active'}));
for(const coach of coaches){const middle={Кондзьолка:'Васильович',Сапрун:'Теодозійович',Тригуба:'Вікторович'}[coach.last_name];if(middle)coach.full_name=`${coach.last_name} ${coach.first_name} ${middle}`;}
class Query{
 constructor(table){this.table=table;this.filters=[];}
 select(){return this;}order(){return this;}eq(key,value){this.filters.push(row=>row[key]===value);return this;}abortSignal(){return this;}
 maybeSingle(){this.single=true;return this;}
 update(payload){this.operation='update';this.payload=payload;return this;}insert(payload){this.operation='insert';this.payload=payload;return this;}
 then(resolve,reject){return Promise.resolve().then(()=>{
  qa.requests++;
  if(qa.fail||(qa.optionsFail&&this.table!=='location_schedule_entries'))return{data:null,error:{message:'Isolated read failure'}};
  let rows=({location_schedule_entries:qa.entries,club_locations:schools,groups,profiles:coaches}[this.table]??[]).filter(row=>this.filters.every(filter=>filter(row)));
  if(this.operation){
   qa.calls.push({operation:this.operation,payload:this.payload});
   if(qa.mode==='error')return{data:null,error:{message:'Isolated network failure'}};
   if(qa.mode==='null')return{data:null,error:null};
   if(qa.mode==='wrong')return{data:{id:'wrong'},error:null};
   if(this.operation==='insert'){
    if(qa.entries.some(row=>row.id===this.payload.id))return{data:null,error:{code:'23505'}};
    const row={sort_order:0,...structuredClone(this.payload),updated_at:stamp()};qa.entries.push(row);rows=[row];
   }else for(const row of rows)Object.assign(row,structuredClone(this.payload),{updated_at:stamp()});
   persist();
   if(qa.mode==='lost-response')return{data:null,error:{message:'Response lost after commit'}};
  }
  return{data:structuredClone(this.single?rows[0]??null:rows),error:null};
 }).then(resolve,reject);}
}
const client={from:table=>new Query(table),rpc(name,args){return{abortSignal(){return this;},then(resolve,reject){return Promise.resolve().then(()=>{
 if(name!=='remove_location_schedule_entry')throw Error('Unexpected RPC');
 qa.calls.push({operation:'remove',args});
 if(qa.mode==='null')return{data:null,error:null};
 if(qa.mode==='wrong')return{data:{id:'wrong',removed:true},error:null};
 if(qa.mode==='mfa')return{data:null,error:{message:'MFA_REQUIRED'}};
 if(qa.mode==='error')return{data:null,error:{message:'Isolated network failure'}};
 const row=qa.entries.find(row=>row.id===args.p_id);
 if(row&&row.updated_at!==args.p_expected_updated_at)return{data:null,error:{message:'LOCATION_SCHEDULE_CHANGED'}};
 qa.entries=qa.entries.filter(row=>row.id!==args.p_id);persist();return{data:{id:args.p_id,removed:true},error:null};
 }).then(resolve,reject);}};}};
createRoot(document.getElementById('root')).render(<AdminLocationSchedule client={client}/>);
