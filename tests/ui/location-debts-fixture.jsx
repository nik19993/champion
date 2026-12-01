// Synthetic records only. No requests reach Supabase or real accounts.
import {useState} from "react";
import {createRoot} from "react-dom/client";
import {AdminExport} from "../../components/admin/admin-export";
import {GroupCreation} from "../../components/admin/group-creation";
import {kyivDateKey} from "../../lib/domain/format";
const month=kyivDateKey(new Date()).slice(0,7);
const group=(school,category,id)=>({id,code:`Локація № ${school} ${category}`,display_code:`Лок. №${school} ${category==='Junior'?'Kids':category}`,group_kind:'location',team_suffix:category,team_number:1,age:null,location_id:`school-${school}`,location:{id:`school-${school}`,school_number:school,name:`ЗОШ №${school}`,venue_id:`venue-${school}`}});
const groups=[group(2,'A','school2'),group(5,'Junior','junior5'),group(15,'B','school15'),group(21,'Junior','junior21'),{id:'keeper',code:'Воротарі A',group_kind:'goalkeeper',age:null}];
const player=(id,full_name,group)=>({id,full_name,group_id:group.id,groups:group,is_active:true,birth_year:2018});
const players=[player('a','Ярема Данило',groups[0]),player('b','Коваль Артем',groups[0]),player('c','Андрух Марко',groups[2])];
const db={groups:[...groups],players,player_group_memberships:[{id:'membership',player_id:'a',group_id:'keeper',active_from:'2020-01-01',active_to:null}],club_locations:groups.filter(g=>g.location).map(g=>({...g.location,is_active:true})),venues:[],monthly_payments:[{player_id:'b',month:`${month}-01`,status:'paid'},...players.map(p=>({player_id:p.id,month:'2026-01-01',status:'paid'}))],export_jobs:[]};
const qa={db,calls:[],text:[],mode:'normal',created:null};window.locationDebtsQa=qa;
const originalFill=CanvasRenderingContext2D.prototype.fillText;
CanvasRenderingContext2D.prototype.fillText=function(text,...rest){qa.text.push(String(text));return originalFill.call(this,text,...rest);};
class Query{
 constructor(table){this.table=table;this.filters=[];}
 select(_columns,options){this.options=options;return this;}
 eq(key,value){this.filters.push(row=>row[key]===value);return this;}
 in(key,values){this.filters.push(row=>values.includes(row[key]));return this;}
 lte(key,value){this.filters.push(row=>row[key]<=value);return this;}
 or(){return this;}
 order(){return this;}
 range(start,end){this.bounds=[start,end];return this;}
 single(){this.one=true;return this;}
 insert(payload){this.payload=payload;return this;}
 then(resolve,reject){return Promise.resolve().then(()=>{
  qa.calls.push({table:this.table});
  if(this.table==='monthly_payments'&&qa.mode==='payment-error')return{data:null,error:{message:'synthetic denied'}};
  let rows=(db[this.table]??[]).filter(row=>this.filters.every(filter=>filter(row)));const count=rows.length;
  if(this.bounds)rows=rows.slice(this.bounds[0],this.bounds[1]+1);
  if(this.payload)(db[this.table]??=[]).push(this.payload);
  return{data:this.one?structuredClone(rows[0]??null):structuredClone(rows),error:null,count};
 }).then(resolve,reject);}
}
const client={from:table=>new Query(table),auth:{refreshSession:async()=>({error:null}),mfa:{getAuthenticatorAssuranceLevel:async()=>({data:{currentLevel:'aal2'},error:null})}},rpc(name,args){
 if(name==='group_player_ids')return Promise.resolve({data:players.filter(p=>p.group_id===args.p_group_id||(args.p_group_id==='keeper'&&p.id==='a')).map(p=>({player_id:p.id,primary_group_code:p.groups.code})),error:null});
 if(name==='create_location_group')return{abortSignal(){return this;},async single(){qa.calls.push({rpc:name,args});const created={...group(args.p_school_number,args.p_category,args.p_request_id),team_number:args.p_team_number,code:`Локація № ${args.p_school_number} ${args.p_category} ${args.p_team_number}`,display_code:`Лок. №${args.p_school_number} ${args.p_category==='Junior'?'Kids':args.p_category} ${args.p_team_number}`};db.groups.push(created);return{data:created,error:null};}};
 throw Error('Unexpected synthetic RPC '+name);
}};
function App(){const[view,setView]=useState('export');return <><button type="button" onClick={()=>setView('groups')}>Тест: створення груп</button>{view==='export'?<AdminExport client={client} profile={{id:'admin',full_name:'Тестовий адміністратор',role:'admin'}} groups={groups}/>:<GroupCreation client={client} groups={groups} initialKind="location" onCreated={created=>{qa.created=created;}}/>}</>;}
createRoot(document.getElementById('root')).render(<App/>);
