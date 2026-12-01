// Real profile/membership components, synthetic browser adapter, no real users or network.
import {createRoot} from 'react-dom/client';import {useState} from 'react';
import {PlayerDetails} from '../../components/coach/coach-players';
const main={id:'main',code:'U10A',group_kind:'age'},a={id:'A',code:'Воротарі A',group_kind:'goalkeeper'},b={id:'B',code:'Воротарі B',group_kind:'goalkeeper'},c={id:'C',code:'Воротарі C',group_kind:'goalkeeper'};
const reset=()=>({player:{id:'player',full_name:'Тестовий Гравець',group_id:'main',groups:main,is_active:true,birth_year:2016,updated_at:'2026-12-01T10:00:00.000Z'},keeper:'A'});
const qa={state:JSON.parse(localStorage.getItem('keeper-fixture')??'null')??reset(),mode:null,calls:[],role:'keeper'};window.keeperQa=qa;
function persist(){localStorage.setItem('keeper-fixture',JSON.stringify(qa.state));}
class Query{select(){return this;}eq(){return this;}order(){return this;}then(resolve){return Promise.resolve({data:[],count:0,error:null}).then(resolve);}}
const client={from(){return new Query();},rpc(name,args){return {abortSignal(){return this;},then(resolve,reject){return Promise.resolve().then(()=>{
 const state=qa.state;
 if(name==='player_group_labels')return {data:[...(state.player.group_id?[{group_id:'main',code:'U10A',is_primary:true}]:[]),...(state.keeper?[{group_id:state.keeper,code:`Воротарі ${state.keeper}`,is_primary:false}]:[])],error:null};
 if(name==='goalkeeper_group_options')return {data:[a,b,c].map(g=>({group_id:g.id,code:g.code})),error:null};
 qa.calls.push({name,args});
 if(qa.mode==='error')return {data:null,error:{code:'42501',message:'SYNTHETIC_ERROR'}};
 if(qa.mode==='null')return {data:null,error:null};
 if(qa.mode==='wrong')return {data:{player_id:'other',group_id:args.p_group_id,membership_id:'membership'},error:null};
 if(name==='save_goalkeeper_membership'){state.keeper=args.p_group_id;if(!state.keeper&&!state.player.group_id)state.player.is_active=false;persist();return {data:{player_id:args.p_player_id,group_id:state.keeper,membership_id:state.keeper?'membership':null},error:null};}
 if(name==='archive_player'){if(state.keeper){state.player.group_id=null;state.player.groups=null;}else state.player.is_active=false;persist();return {data:null,error:null};}
 throw new Error(`Unexpected RPC ${name}`);
 }).then(resolve,reject);}};}};
function App(){const [role,setRole]=useState('keeper'),[open,setOpen]=useState(true),[version,setVersion]=useState(0);const refresh=()=>setVersion(v=>v+1);
 const isAdmin=role==='admin';const groups=role==='keeper'?[a]:role==='other'?[b]:role==='main'?[main]:[main,a,b,c];const profile={id:role,role:isAdmin?'admin':'coach',status:'active',full_name:'Тестовий Тренер'};
 return <main className="keeper-qa"><nav>{[['keeper','Тест: тренер A'],['other','Тест: тренер B'],['main','Тест: основний тренер'],['admin','Тест: адміністратор']].map(([id,label])=><button key={id} onClick={()=>{qa.role=id;setRole(id);setOpen(false);}}>{label}</button>)}<button onClick={()=>{qa.state=reset();persist();refresh();}}>Тест: відновити склади</button></nav><p>Тестовий стан: основна {qa.state.player.group_id??'немає'}; воротарська {qa.state.keeper??'немає'}; активний {String(qa.state.player.is_active)}</p><button onClick={()=>{refresh();setOpen(true);}}>Відкрити тестовий профіль</button>{open&&<PlayerDetails key={`${role}:${version}`} client={client} profile={profile} player={qa.state.player} transferGroups={groups} contextGroupId={role==='main'?'main':role==='other'?'B':'A'} onClose={()=>setOpen(false)} onProfileSaved={()=>{setOpen(false);refresh();}}/>}</main>;
}
createRoot(document.getElementById('root')).render(<App/>);
