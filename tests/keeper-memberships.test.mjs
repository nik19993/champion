import test from 'node:test';import assert from 'node:assert/strict';
import { groupedRoster,rosterCounts,uniqueRosterCount } from '../lib/domain/group-memberships.ts';
import { adminGroupPlayerCounts } from '../lib/domain/admin-groups.ts';
import { monthlyDebtReport } from '../lib/domain/monthly-debts.ts';
import { saveGoalkeeperMembership } from '../lib/supabase/goalkeeper-membership.ts';
const groups=[{id:'main',label:'U10A',group_kind:'age'},{id:'keeper',label:'Воротарі A',group_kind:'goalkeeper'}];
const players=[{id:'one',group_id:null,full_name:'Тестовий Один',is_active:true},{id:'two',group_id:'main',full_name:'Тестовий Два',is_active:true}];
const memberships=[{player_id:'one',group_id:'keeper',active_from:'2020-01-01',active_to:null}];const day='2026-12-01';
test('keeper-only players count in goalkeeper and club totals, not in a former main group',()=>{
 assert.deepEqual(rosterCounts(players,memberships,day),{main:1,keeper:1});assert.equal(uniqueRosterCount(['main','keeper'],players,memberships,day),2);
 assert.deepEqual(groupedRoster(groups,players,memberships,day).groups.map(g=>[g.id,g.players.map(p=>p.id)]),[['main',['two']],['keeper',['one']]]);
 assert.deepEqual(adminGroupPlayerCounts(groups,players,memberships,day),{total:2,sections:{main:1,location:0,goalkeeper:1}});
});
test('keeper-only monthly debt remains in its actual group',()=>{
 const result=monthlyDebtReport([{...groups[1],players:[players[0]]}],[]);assert.equal(result.totalPlayers,1);assert.equal(result.groups[0].id,'keeper');
});
function client(result){return {rpc(name,args){assert.equal(name,'save_goalkeeper_membership');assert.equal(args.p_player_id,'player');return {abortSignal(){return Promise.resolve(result);}};}};}
test('confirmed membership changes and confirmed removal have structured acknowledgements',async()=>{
 for(const group of ['keeper',null]){
  const data={player_id:'player',group_id:group,membership_id:group?'membership':null};
  assert.deepEqual(await saveGoalkeeperMembership(client({data,error:null}),'player',group,'old'),data);
 }
});
test('empty, wrong-player and wrong-group replies never confirm a change',async()=>{
 for(const data of [null,{}, {player_id:'other',group_id:'keeper',membership_id:'member'},{player_id:'player',group_id:'other',membership_id:'member'},{player_id:'player',group_id:'keeper',membership_id:null}])await assert.rejects(saveGoalkeeperMembership(client({data,error:null}),'player','keeper','old'),/NOT_CONFIRMED/);
});
test('membership permission and stale-roster errors are preserved',async()=>{
 for(const error of [{code:'42501'},{code:'40001'}])await assert.rejects(saveGoalkeeperMembership(client({data:null,error}),'player','keeper','old'),e=>e===error);
});
