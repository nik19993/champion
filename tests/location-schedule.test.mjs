import test from 'node:test';
import assert from 'node:assert/strict';
import {locationConflicts,locationDays,locationPayload,locationRows,sameLocationValues,validateLocationValues} from '../lib/domain/location-schedule.ts';
import {saveLocationSlot,removeLocationSlot} from '../lib/supabase/location-schedule.ts';
const values={school_number:15,group_name:'A',coach_names:['Тренер Один'],weekday:2,start_time:'16:00',end_time:'17:00'};
const entry={id:'slot',updated_at:'2026-12-08T10:00:00Z',...locationPayload(values)};
const row=locationRows([entry])[0];

test('location schedule groups weekdays and schools numerically without changing input rows',()=>{
 const rows=[{...row,id:'school-21',school_number:21},{...row,id:'monday',weekday:1,school_number:2},row];
 const days=locationDays(rows);
 assert.equal(days.length,7);
 assert.deepEqual(days[1].schools.map(([number])=>number),[15,21]);
 assert.deepEqual(locationDays(rows,2),[days[1]]);
 assert.deepEqual(rows.map(r=>r.id),['school-21','monday','slot']);
});
test('adjacent location sessions do not overlap; same coach and same location do',()=>{
 assert.deepEqual(locationConflicts({...values,start_time:'17:00',end_time:'18:00'},[row]),[]);
 assert.deepEqual(locationConflicts(values,[row],'slot'),[]);
 assert.deepEqual(locationConflicts({...values,weekday:4},[row]),[]);
 assert.deepEqual(locationConflicts({...values,start_time:'16:30',school_number:21},[row])[0].reasons,['тренер']);
 assert.deepEqual(locationConflicts(values,[row])[0].reasons,['локація','група','тренер']);
});
test('location values require a group, trainer and a valid time interval',()=>{
 assert.equal(validateLocationValues(values),null);
 for(const patch of [{school_number:0},{group_name:''},{coach_names:[]},{coach_names:['Один','Один']},{weekday:8},{start_time:'25:00'},{end_time:'16:00'},{end_time:null}])assert.ok(validateLocationValues({...values,...patch}));
 assert.equal(sameLocationValues({...entry,weekly_slots:[{weekday:2,start_time:'16:00:00',end_time:'17:00:00'}]},locationPayload(values)),true);
});

function clientFor(results){let call=0;const calls=[];return{calls,from(){const query={select(){return this;},eq(){return this;},abortSignal(){return this;},insert(payload){calls.push(['insert',payload]);return this;},update(payload){calls.push(['update',payload]);return this;},async maybeSingle(){calls.push(['read-or-write']);return results[call++];}};return query;}};}
test('save requires the matching server response and rejects a concurrent edit',async()=>{
 const ok={data:entry,error:null};
 assert.equal((await saveLocationSlot(clientFor([ok]),entry.id,values)).id,entry.id);
 for(const result of [{data:null,error:null},{data:{...entry,id:'other'},error:null},{data:null,error:Error('offline')}])await assert.rejects(saveLocationSlot(clientFor([result]),entry.id,values));
 const changedValues={...values,end_time:'17:15'};
 await assert.rejects(saveLocationSlot(clientFor([{data:{...entry,updated_at:'newer'},error:null}]),entry.id,changedValues,row),/CHANGED/);
 const latest={...entry,...locationPayload(changedValues),updated_at:'newer'};
 assert.equal((await saveLocationSlot(clientFor([{data:entry,error:null},{data:latest,error:null}]),entry.id,changedValues,row)).updated_at,'newer');
});
test('creation retry and an already-saved edit preserve one row',async()=>{
 const retry=clientFor([{data:null,error:{code:'23505'}},{data:entry,error:null}]);
 assert.equal((await saveLocationSlot(retry,entry.id,values)).id,entry.id);
 const saved=clientFor([{data:{...entry,updated_at:'newer'},error:null}]);
 assert.equal((await saveLocationSlot(saved,entry.id,values,row)).updated_at,'newer');
 assert.equal(saved.calls.some(c=>c[0]==='update'),false);
});
test('removal needs an explicit, matching acknowledgement from the protected operation',async()=>{
 for(const data of [null,{}, {id:'other',removed:true},{id:row.id,removed:false}])await assert.rejects(removeLocationSlot({rpc(){return{abortSignal(){return Promise.resolve({data,error:null});}};}},row));
 await removeLocationSlot({rpc(){return{abortSignal(){return Promise.resolve({data:{id:row.id,removed:true},error:null});}};}},row);
 await assert.rejects(removeLocationSlot({rpc(){return{abortSignal(){return Promise.resolve({data:null,error:Error('MFA_REQUIRED')});}};}},row),/MFA_REQUIRED/);
});
