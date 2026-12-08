// Synthetic catalogue/users only. No real Supabase client, Auth or external network.
import { createRoot } from 'react-dom/client';
import { useState } from 'react';
import { CoachUniform } from '../../components/coach/coach-uniform';
import { AdminUniform } from '../../components/admin/admin-uniform';
const coach={id:'coach-a',role:'coach',full_name:'Тестовий Тренер',status:'active'};
const admin={id:'admin-a',role:'admin',full_name:'Тестовий Адміністратор',status:'active'};
const group={id:'group-a',code:'U8A',group_kind:'age'};
const players=[{id:'player-a',full_name:'Тестовий Гравець',last_name:'Тестовий',group_id:'group-a',is_active:true},{id:'player-b',full_name:'Інший Гравець',group_id:'group-a',is_active:true}];
const sizes=['3XS','XXS','XS','S','M','L'];
const data=[['Ігрова футболка',740,['Жовтий','Чорний'],'match-shirt'],['Шорти',450,['Чорний','Жовтий'],'shorts'],['Гетри',260,['Жовтий','Чорний'],'socks'],['Футболка ХБ',300,['Жовтий'],'cotton-shirt'],['Вітрівка',750,['Чорний'],'windbreaker'],['Тренувальний костюм',1450,['Чорний'],'training-suit'],['Вихідний костюм',1800,['Жовто-чорний'],'travel-suit'],['Рюкзак',1000,['Чорний'],'backpack']];
const catalog=data.map(([name,unit_price,colors,image_key],i)=>({id:`catalog-${i}`,name,unit_price,colors,image_key,sizes:i===7?['Єдиний розмір']:sizes,is_active:true,supports_number:i===0||i===3,supports_surname:i===0,number_print_price:null,surname_print_price:100,sort_order:i,updated_at:'2026-12-01T10:00:00.000Z'}));
for(const [key,name,sizes] of [['cyclone','Cyclone grip',['7','8','9','10']],['first','First grip',['7','8','9','10']],['prime','Prime grip',['8','9','10']],['wildsave','WILDSAVE',['5','6']]])catalog.push({id:'gloves-'+key,name:'GK SAVE '+name,category:'goalkeeper',image_key:'gloves-'+key,sizes,colors:['Білий / жовтий / чорний'],unit_price:null,is_active:true,supports_number:false,supports_surname:false,surname_print_price:0,number_print_price:null,sort_order:210,updated_at:'2026-12-01T10:00:00.000Z'});
const qa={db:JSON.parse(localStorage.getItem('uniform-qa-db')??'null')??{uniform_requests:[],uniform_catalog_items:catalog},calls:[],mode:null,sequence:Date.now()};
window.uniformQa=qa;
const persist=()=>localStorage.setItem('uniform-qa-db',JSON.stringify(qa.db));
function full(order){return {...structuredClone(order),players:{...players.find(p=>p.id===order.player_id),groups:group},requester:{full_name:coach.full_name}};}
class Query {
 constructor(table){this.table=table;this.filters=[];}
 select(){return this;} order(){return this;} is(k,v){this.filters.push(r=>v===null?r[k]==null:r[k]===v);return this;} eq(k,v){this.filters.push(r=>r[k]===v);return this;} in(k,v){this.filters.push(r=>v.includes(r[k]));return this;}
 range(start,end){this.start=start;this.end=end;return this;} single(){this.one=true;return this;} abortSignal(){return this;}
 update(payload){this.payload=payload;return this;} insert(payload){this.payload=payload;this.inserted=true;return this;}
 then(resolve,reject){return Promise.resolve().then(()=>{
  let rows=qa.db[this.table].filter(r=>this.filters.every(f=>f(r)));
  if(this.payload){if(this.inserted){const row={id:crypto.randomUUID(),...this.payload};qa.db[this.table].push(row);rows=[row];}else rows.forEach(row=>Object.assign(row,this.payload));persist();}
  if(this.table==='uniform_requests')rows=rows.map(full);
  if(this.start!=null)rows=rows.slice(this.start,this.end+1);
  return {data:structuredClone(this.one?rows[0]??null:rows),error:null};
 }).then(resolve,reject);}
}
const client={from:table=>new Query(table),rpc(name,args){return {abortSignal(){return this;},single(){return this;},then(resolve,reject){return Promise.resolve().then(()=>{
 qa.calls.push({name,args});
 if(qa.mode==='error')return {data:null,error:{message:'SYNTHETIC_NETWORK_FAILURE'}};
 if(qa.mode==='null')return {data:null,error:null};
 if(qa.mode==='wrong')return {data:{id:'wrong'},error:null};
 const orders=qa.db.uniform_requests;
 const now=()=>new Date(++qa.sequence).toISOString();
 if(name==='delete_uniform_catalog_item'){
  const entry=qa.db.uniform_catalog_items.find(c=>c.id===args.p_item_id);
  if(!entry||entry.deleted_at)return {data:{id:args.p_item_id,removed:true,history_preserved:Boolean(entry)},error:null};
  if(entry.updated_at!==args.p_expected_updated_at)return {data:null,error:{code:'40001',message:'UNIFORM_CATALOG_ITEM_CHANGED'}};
  const used=orders.some(order=>(order.uniform_request_items??[]).some(item=>item.catalog_item_id===entry.id));
  if(used){entry.deleted_at=now();entry.updated_at=now();entry.is_active=false;}else qa.db.uniform_catalog_items=qa.db.uniform_catalog_items.filter(c=>c.id!==entry.id);
  persist();return {data:{id:args.p_item_id,removed:true,history_preserved:used},error:null};
 }

 let order;
 if(name==='save_uniform_order'){
  order=orders.find(r=>r.last_operation_id===args.p_operation_id||r.creation_operation_id===args.p_operation_id);
  if(order)return {data:full(order),error:null};
  order=orders.find(r=>r.player_id===args.p_player_id&&r.status!=='issued');
  if(order&&order.updated_at!==args.p_expected_updated_at)return {data:null,error:{message:'UNIFORM_ORDER_CHANGED'}};
  if(!order){order={id:crypto.randomUUID(),player_id:args.p_player_id,created_at:now(),creation_operation_id:args.p_operation_id};orders.push(order);}
  order.uniform_request_items=args.p_items.map(item=>{const c=catalog.find(c=>c.id===item.catalog_item_id);return {id:item.item_id??crypto.randomUUID(),...item,item_name:c.name,unit_price:c.unit_price,number_print_price:item.print_number==null?0:c.number_print_price,surname_print_price:item.surname_print?c.surname_print_price:0,uniform_catalog_items:c};});
  Object.assign(order,{status:args.p_submit?'requested':'not_ordered',updated_at:now(),last_operation_id:args.p_operation_id});
 }else if(name==='manage_uniform_order'||name==='manage_uniform_order_v2'){
  order=orders.find(r=>r.id===args.p_order_id);
  if(order.updated_at!==args.p_expected_updated_at)return {data:null,error:{message:'UNIFORM_ORDER_CHANGED'}};
  for(const quote of args.p_item_prices??[]){order.uniform_request_items.find(i=>i.id===quote.item_id).unit_price=quote.price;}
  for(const quote of args.p_number_prices){const line=order.uniform_request_items.find(i=>i.id===quote.item_id);line.number_print_price=quote.price;}
  Object.assign(order,{status:args.p_status,admin_note:args.p_note,updated_at:now(),last_operation_id:args.p_operation_id,issued_at:args.p_status==='issued'?now():null});
 }else throw new Error('Unexpected RPC');
 persist();return {data:full(order),error:null};
 }).then(resolve,reject);}};}};
function App(){const [view,setView]=useState('coach'),[version,setVersion]=useState(0);return <main className="uniform-qa"><nav><button onClick={()=>{setView('coach');setVersion(v=>v+1);}}>Тест: тренер</button><button onClick={()=>{setView('admin');setVersion(v=>v+1);}}>Тест: адміністратор</button><button onClick={()=>{setView('empty');setVersion(v=>v+1);}}>Тест: без гравців</button></nav>{view!=='admin'?<CoachUniform key={`coach${version}`} client={client} profile={coach} players={view==='empty'?[]:players}/>:<AdminUniform key={`admin${version}`} client={client} profile={admin} groups={[group]}/>}</main>;}
createRoot(document.getElementById('root')).render(<App/>);
