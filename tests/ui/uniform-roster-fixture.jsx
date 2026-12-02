// Real CoachPlayers and Supabase query builders; all server responses are synthetic and local.
import {createRoot} from 'react-dom/client';
import {createClient} from '@supabase/supabase-js';
import {CoachPlayers} from '../../components/coach/coach-players';
import {UniformProductImage} from '../../components/common/uniform-product';
const group={id:'group',code:'U8A',group_kind:'age',age:8};
const names=['Ігрова футболка','Шорти','Гетри','Футболка ХБ','Вітрівка','Тренувальний костюм','Вихідний костюм','Рюкзак'];
const keys=['match-shirt','shorts','socks','cotton-shirt','windbreaker','training-suit','travel-suit','backpack'];
const catalog=names.map((name,i)=>({id:`catalog-${i}`,name,image_key:keys[i],unit_price:[740,450,260,300,750,1450,1800,1000][i],colors:i===0||i===2?['Жовтий','Чорний']:i===1?['Чорний','Жовтий']:i===3?['Жовтий']:i===6?['Жовто-чорний']:['Чорний'],sizes:i===7?['Єдиний розмір']:['3XS','XXS','XS','S','M','L'],supports_number:i===0||i===3,supports_surname:i===0,surname_print_price:100,number_print_price:null,is_active:true,sort_order:i,updated_at:'2026-12-01T10:00:00Z'}));
const item=(id,qty=1)=>({id:crypto.randomUUID(),catalog_item_id:catalog[id].id,item_name:names[id],quantity:qty,color:catalog[id].colors[0],size:catalog[id].sizes[0],unit_price:catalog[id].unit_price,uniform_catalog_items:catalog[id]});
const order=(id,player_id,status,items)=>({id,player_id,status,created_at:'2026-12-01T10:00:00Z',updated_at:'2026-12-01T10:00:00Z',uniform_request_items:items});
const initial={players:['Не замовляв','Чернетка','Замовлено','Готується','Видано три','Видано і нова заявка','Видано вісім'].map((name,i)=>({id:`p${i}`,group_id:group.id,full_name:`Тестовий ${name}`,is_active:true,birth_year:2018,groups:group})),orders:[order('draft','p1','not_ordered',[item(0)]),order('requested','p2','requested',[item(1)]),order('preparing','p3','preparing',[item(1)]),order('issued','p4','issued',[item(0,2),item(1),item(2)]),order('repeat','p4','issued',[item(0)]),order('issued-mixed','p5','issued',[item(0)]),order('new-mixed','p5','requested',[item(7)]),order('full','p6','issued',catalog.map((_,i)=>item(i)))]};
const qa={state:JSON.parse(localStorage.getItem('uniform-roster-state')??'null')??initial,requests:[]};window.uniformRosterQa=qa;qa.persist=()=>localStorage.setItem('uniform-roster-state',JSON.stringify(qa.state));
qa.issue=id=>{for(const order of qa.state.orders)if(order.player_id===id&&order.status==='requested')order.status='issued';qa.persist();};
const full=order=>({...order,players:{...qa.state.players.find(p=>p.id===order.player_id),groups:group},requester:{full_name:'Тестовий Тренер'}});
const client=createClient('https://synthetic-api.invalid','synthetic-key',{auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false},global:{fetch:async(input,options)=>{
 const url=new URL(input),path=url.pathname,q=url.searchParams;qa.requests.push({path,select:q.get('select')});
 const body=options?.body?JSON.parse(options.body):null;let data=[];
 if(path.endsWith('/rpc/group_player_ids'))data=qa.state.players.map(p=>({player_id:p.id,primary_group_code:group.code}));
 else if(path.endsWith('/players')){if(!q.get('select')?.includes('uniform_request_items(catalog_item_id,item_name,quantity'))throw new Error('Roster query must include issued item details');data=qa.state.players.map(p=>({...p,uniform_requests:qa.state.orders.filter(o=>o.player_id===p.id)}));}
 else if(path.endsWith('/uniform_catalog_items'))data=catalog;
 else if(path.endsWith('/uniform_requests')){data=qa.state.orders.map(full);if(q.has('id'))data=data.find(o=>`eq.${o.id}`===q.get('id'));}
 else if(path.endsWith('/rpc/save_uniform_order')){let row=qa.state.orders.find(o=>o.player_id===body.p_player_id&&o.status!=='issued');if(!row){row={id:crypto.randomUUID(),player_id:body.p_player_id,created_at:new Date().toISOString()};qa.state.orders.push(row);}Object.assign(row,{status:body.p_submit?'requested':'not_ordered',updated_at:new Date().toISOString(),uniform_request_items:body.p_items.map(line=>({...line,id:crypto.randomUUID(),item_name:catalog.find(c=>c.id===line.catalog_item_id).name,unit_price:catalog.find(c=>c.id===line.catalog_item_id).unit_price}))});qa.persist();data=full(row);}
 else throw new Error(`Unexpected synthetic endpoint ${path}`);
 return new Response(JSON.stringify(data),{status:200,headers:{'Content-Type':'application/json'}});
}}});
function App(){return <main className="roster-qa"><CoachPlayers client={client} profile={{id:'coach',role:'coach',status:'active',full_name:'Тестовий Тренер'}} groups={[group]}/><section className="qa-product-gallery"><h2>Перевірка фото</h2>{catalog.map(c=><article key={c.id}><h3>{c.name}</h3><UniformProductImage imageKey={c.image_key} color={c.colors[0]} name={c.name}/></article>)}{[catalog[0],catalog[1],catalog[2]].map(c=><article key={`${c.id}-variant`}><h3>{c.name} · {c.colors[1]}</h3><UniformProductImage imageKey={c.image_key} color={c.colors[1]} name={c.name}/></article>)}</section></main>;}
createRoot(document.getElementById('root')).render(<App/>);
