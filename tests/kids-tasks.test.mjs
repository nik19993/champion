import test from 'node:test';
import assert from 'node:assert/strict';
import {taskForGroup} from '../lib/domain/curriculum.ts';
import {additionalEventTask,eventTaskIds,eventTaskLabel,eventTaskLabels} from '../lib/domain/event-tasks.ts';
import {saveKidsEvent,kidsEventSaveError} from '../lib/supabase/kids-events.ts';
import {loadEventMaterials} from '../lib/supabase/event-materials.ts';
const sourceTask={id:'source',title:'Перше',audience:'kids',age_from:5,age_to:7,is_active:true};
test('source tasks are available only to active Kids programs, including a second Kids team',()=>{
  for(const team_number of [1,2]) assert.equal(taskForGroup(sourceTask,{group_kind:'location',team_suffix:'Junior',team_number}),true);
  for(const group of [{group_kind:'location',team_suffix:'A'},{group_kind:'location',team_suffix:'B'},{group_kind:'location',team_suffix:'C'},{group_kind:'age',age:7},{group_kind:'age',age:16},{group_kind:'age',age:17},{group_kind:'goalkeeper',team_suffix:'A'},undefined]) assert.equal(taskForGroup(sourceTask,group),false);
  assert.equal(taskForGroup({...sourceTask,is_active:false},{group_kind:'location',team_suffix:'Junior'}),false);
});
test('U7 stays available to main U7/U6 planning and location A, but never to Kids planning or programme',()=>{
  const u7={...sourceTask,audience:'field',age_from:7,age_to:7};
  for(const team_number of [1,2])for(const use of ['program','planning'])assert.equal(taskForGroup(u7,{group_kind:'location',team_suffix:'Junior',team_number},use),false);
  for(const group of [{group_kind:'age',age:7,code:'U7'},{group_kind:'age',age:6,code:'U6'},{group_kind:'location',team_suffix:'A'}])assert.equal(taskForGroup(u7,group,'planning'),true);
});
test('both task labels and IDs survive object and array relation shapes without duplication',()=>{
  const extra={task_id:'second',methodology_tasks:{title:'Друге',component:'Категорія'}};
  for(const event_additional_tasks of [extra,[{...extra,methodology_tasks:[extra.methodology_tasks]}]]){
    const event={task_id:'first',title:'Стара назва',methodology_tasks:{title:'Перше'},event_additional_tasks};
    assert.equal(additionalEventTask(event).task_id,'second');
    assert.deepEqual(eventTaskIds(event),['first','second']);
    assert.deepEqual(eventTaskLabels(event),['Перше','Категорія. Друге']);
    assert.equal(eventTaskLabel(event),'Перше; Категорія. Друге');
  }
  assert.deepEqual(eventTaskIds({task_id:'same',event_additional_tasks:{task_id:'same'}}),['same']);
  assert.equal(eventTaskLabel({title:'Збережене завдання',methodology_tasks:[],event_additional_tasks:[]}), 'Збережене завдання');
  assert.equal(eventTaskLabel({}),'Без навчального завдання');
});
const id='11111111-1111-4111-8111-111111111111';
const values={group_id:'kids',task_id:'first'};
const ack={id,group_id:'kids',task_id:'first',secondary_task_id:'second',updated_at:'2026-12-15T19:00:00Z'};
test('save acknowledges only the exact event/group/pair with a server revision',async()=>{
  const calls=[];
  const client={rpc:async(name,args)=>{calls.push({name,args});return {data:ack,error:null};}};
  assert.deepEqual(await saveKidsEvent(client,id,values,'second','2026-12-15T18:00:00Z'),{data:{id,updated_at:ack.updated_at},error:null});
  assert.equal(calls[0].name,'save_kids_event');assert.equal(calls[0].args.p_expected_updated_at,'2026-12-15T18:00:00Z');
  for(const data of [null,[],{}, {...ack,id:'invalid'},{...ack,id:'22222222-2222-4222-8222-222222222222'},{...ack,group_id:'foreign'},{...ack,task_id:'other'},{...ack,secondary_task_id:null},{...ack,updated_at:'invalid'}]){
    const result=await saveKidsEvent({rpc:async()=>({data,error:null})},id,values,'second');
    assert.equal(result.data,null);assert.equal(result.error.code,'KIDS_SAVE_NOT_CONFIRMED');
  }
  const failure={message:'TASKS_MUST_DIFFER'};
  assert.equal((await saveKidsEvent({rpc:async()=>({error:failure})},null,values,'second')).error,failure);
});
test('error messages distinguish task selection, concurrent writes, access and uncertain network responses',()=>{
  const cases=[['TASKS_MUST_DIFFER','два різні'],['KIDS_TASK_REQUIRED','принаймні одне'],['TASK_NOT_AVAILABLE_FOR_KIDS','недоступне'],['EVENT_CHANGED_RELOAD','повторно'],['IDEMPOTENCY_CONFLICT_RELOAD','повторно'],['EVENT_ACCESS_REQUIRED','Немає доступу'],['NetworkError','не отримана'],['KIDS_SAVE_NOT_CONFIRMED','не підтверджено']];
  for(const [message,text] of cases)assert.ok(kidsEventSaveError({message}).includes(text));
  assert.equal(kidsEventSaveError({message:'unrelated'}),null);
});
test('documents load from both selected tasks and the event, excluding pending and duplicate files',async()=>{
  const calls=[];
  const client={from(table){const filters={};calls.push({table,filters});return {select(){return this;},eq(k,v){filters[k]=v;return this;},then(resolve){return Promise.resolve({data:[{file_assets:[{id:filters.task_id??'event',scan_status:'clean'},{id:'shared',scan_status:'clean'},{id:'pending',scan_status:'pending'}]}]}).then(resolve);}};}};
  const result=await loadEventMaterials(client,'event','first','second');
  assert.deepEqual(result.map(a=>a.id),['event','shared','first','second']);
  assert.deepEqual(calls.map(c=>c.filters),[{event_id:'event'},{task_id:'first'},{task_id:'second'}]);
});
