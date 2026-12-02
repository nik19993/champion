import test from 'node:test';
import assert from 'node:assert/strict';
import { draftUniformItems, hasIssuedUniform, orderDraftLines, procurementSummary, uniformTotals, validateUniformDraft, uniformRosterSummary } from '../lib/domain/uniform.ts';
import { loadUniformOrders, deleteUniformCatalogItem, uniformCatalogRemovalError } from '../lib/supabase/uniform.ts';

const catalog = [{ id:'shirt', name:'Ігрова футболка', is_active:true, sizes:['S','M'], colors:['Жовтий','Чорний'], unit_price:740, supports_number:true, supports_surname:true, surname_print_price:100, number_print_price:null }];
const line = { catalog_item_id:'shirt', item_name:'Ігрова футболка', color:'Жовтий', size:'S', quantity:2, unit_price:740, print_number:1, number_print_price:null, surname_print:'Тестовий', surname_print_price:100 };
test('uniform totals distinguish unknown printing from an explicitly included number', () => {
  assert.deepEqual(uniformTotals([line]), { equipment:1480, printing:200, total:1680, unknown:true });
  assert.deepEqual(uniformTotals([{...line,number_print_price:0}]), { equipment:1480, printing:200, total:1680, unknown:false });
  assert.deepEqual(uniformTotals([{...line,unit_price:0.29,number_print_price:0.1,surname_print:null,quantity:3}]), {equipment:0.87,printing:0.3,total:1.17,unknown:false});
});
test('procurement includes only submitted orders and groups by colour and size', () => {
  const orders=['requested','not_ordered','preparing','issued'].map(status=>({status,uniform_request_items:[line]}));
  orders.push({status:'requested',uniform_request_items:[{...line,quantity:1},{...line,color:'Чорний',size:'M',quantity:3}]});
  assert.deepEqual(procurementSummary(orders).map(row=>[row.color,row.size,row.quantity,row.equipment]),[['Жовтий','S',3,2220],['Чорний','M',3,2220]]);
  assert.deepEqual(procurementSummary(orders,'other'),[]);
  orders[0].uniform_request_items.push({...line,catalog_item_id:'bag',item_name:'Рюкзак',unit_price:1000});
  assert.equal(procurementSummary(orders,'shirt').reduce((sum,row)=>sum+row.quantity,0),6);
});
test('submitted orders require size and colour, while incomplete drafts can be preserved', () => {
  const draft = {key:'one',catalogId:'shirt',quantity:'1',color:'',size:'',number:'',surname:'',addSurname:false};
  assert.ok(validateUniformDraft([],catalog,true));
  assert.equal(validateUniformDraft([draft],catalog,false),null);
  assert.ok(validateUniformDraft([draft],catalog,true));
  for (const quantity of ['0','100','1.5','-1','abc']) assert.ok(validateUniformDraft([{...draft,quantity}],catalog,false));
  for (const number of ['100','-1','1.5']) assert.ok(validateUniformDraft([{...draft,number}],catalog,false));
  assert.equal(validateUniformDraft([{...draft,color:'Жовтий',size:'S',number:'0'}],catalog,true),null);
});
test('line round trip retains multiple variants and a retired snapshot', () => {
  const saved=[{...line,id:'one'},{...line,id:'two',color:'Чорний',size:'M'}];
  const drafts=orderDraftLines(saved);
  assert.equal(drafts.length,2);assert.equal(drafts[0].number,'1');assert.equal(drafts[1].itemId,'two');
  assert.deepEqual(draftUniformItems(drafts,[{...catalog[0],is_active:false,unit_price:999}],saved),saved);
  assert.equal(draftUniformItems(drafts,catalog)[1].color,'Чорний');
});
test('issued status supports both old object and new history arrays', () => {
  assert.equal(hasIssuedUniform({status:'issued'}),true);
  assert.equal(hasIssuedUniform([{status:'requested'},{status:'issued'}]),true);
  for (const value of [null,undefined,[],{status:'requested'}]) assert.equal(hasIssuedUniform(value),false);
});
test('order loader paginates without quietly truncating or returning partial data', async () => {
  let calls=0;
  const client={from(){return {select(){return this;},order(){return this;},in(){return this;},async range(start){calls++;return start===0?{data:Array.from({length:200},(_,id)=>({id})),error:null}:{data:[{id:200}],error:null};}};}};
  assert.equal((await loadUniformOrders(client)).length,201);assert.equal(calls,2);
  assert.deepEqual(await loadUniformOrders(client,[]),[]);assert.equal(calls,2);
  client.from=()=>({select(){return this;},order(){return this;},range(start){return Promise.resolve(start===0?{data:Array(200).fill({id:1})}:{data:null,error:new Error('denied')});}});
  await assert.rejects(loadUniformOrders(client),/denied/);
});


test('roster status excludes drafts and counts distinct issued product types', () => {
  const item=(id,name,quantity=1)=>({catalog_item_id:id,item_name:name,quantity});
  const order=(id,status,items=[])=>({id,status,uniform_request_items:items});
  assert.deepEqual(uniformRosterSummary(null),{hasIssued:false,hasPending:false,issuedPositions:[]});
  assert.deepEqual(uniformRosterSummary(order('draft','not_ordered',[item('shirt','Футболка')])),{hasIssued:false,hasPending:false,issuedPositions:[]});
  for(const status of ['requested','preparing']) assert.deepEqual(uniformRosterSummary(order(status,status,[item('shirt','Футболка')])),{hasIssued:false,hasPending:true,issuedPositions:[]});
  const result=uniformRosterSummary([
    order('issued-one','issued',[item('shirt','Ігрова футболка',2),item('shorts','Шорти')]),
    order('issued-two','issued',[item('shirt','Ігрова футболка'),item('socks','Гетри')]),
    order('pending','requested',[item('bag','Рюкзак')]),
  ]);
  assert.equal(result.hasIssued,true);assert.equal(result.hasPending,true);assert.equal(result.issuedPositions.length,3);
  assert.deepEqual(new Set(result.issuedPositions.map(p=>p.id)),new Set(['shirt','shorts','socks']));
});
test('incomplete legacy issuance is never described as never ordered and does not invent dots', () => {
  assert.deepEqual(uniformRosterSummary({id:'legacy',status:'issued'}),{hasIssued:true,hasPending:false,issuedPositions:[]});
  const result=uniformRosterSummary({id:'invalid',status:'issued',uniform_request_items:[{catalog_item_id:'one',quantity:0},{catalog_item_id:'two',quantity:-1},{catalog_item_id:'three',quantity:1.5}]});
  assert.equal(result.issuedPositions.length,0);
});


test('catalogue removal requires an acknowledgement for the exact item',async()=>{
  const item={id:'item',updated_at:'2026-12-01T10:00:00Z'};
  function client(result){return {rpc(name,args){assert.equal(name,'delete_uniform_catalog_item');assert.deepEqual(args,{p_item_id:item.id,p_expected_updated_at:item.updated_at});return {abortSignal(){return Promise.resolve(result);}};}};}
  for(const history of [true,false])assert.equal((await deleteUniformCatalogItem(client({data:{id:'item',removed:true,history_preserved:history},error:null}),item)).history_preserved,history);
  for(const data of [null,{}, {id:'wrong',removed:true,history_preserved:false},{id:'item',removed:false,history_preserved:true},{id:'item',removed:true}])await assert.rejects(deleteUniformCatalogItem(client({data,error:null}),item),/NOT_CONFIRMED/);
  const error={code:'42501'};await assert.rejects(deleteUniformCatalogItem(client({data:null,error}),item),e=>e===error);
  assert.match(uniformCatalogRemovalError({code:'40001'}),/Оновіть каталог/);
});
