import test from 'node:test';
import assert from 'node:assert/strict';
import { monthlyDebtReport } from '../lib/domain/monthly-debts.ts';
import { loadMonthlyPayments } from '../lib/supabase/monthly-debts.ts';

const a={id:'a',group_id:'school2',full_name:'Ярема Данило'};
const b={id:'b',group_id:'school15',full_name:'Андрух Марко'};
const c={id:'c',group_id:'school2',full_name:'Коваль Артем'};
const groups=[{id:'school2',label:'Лок. №2 A',players:[a,c]},{id:'school15',label:'Лок. №15 B',players:[b]},{id:'gk',label:'Воротарі A',players:[a]}];

test('monthly debt export stays grouped even when the next group has an earlier surname',()=>{
  const report=monthlyDebtReport(groups,[{player_id:'c',status:'paid'}]);
  assert.equal(report.totalPlayers,2);
  assert.deepEqual(report.groups.map(group=>[group.label,group.players.map(player=>player.full_name)]),[['Лок. №2 A',['Ярема Данило']],['Лок. №15 B',['Андрух Марко']]]);
});
test('unpaid marks and missing marks count once; paid players do not count',()=>{
  assert.equal(monthlyDebtReport(groups,[{player_id:'a',status:'unpaid'}]).totalPlayers,3);
  assert.equal(monthlyDebtReport(groups,[a,b,c].map(p=>({player_id:p.id,status:'paid'}))).totalPlayers,0);
  assert.deepEqual(monthlyDebtReport(groups,[]).groups[0].players.map(p=>p.id),['c','a']);
});
test('a goalkeeper-only selection still shows its players without charging twice in a club report',()=>{
  assert.equal(monthlyDebtReport([groups[2]],[]).totalPlayers,1);
  assert.deepEqual(monthlyDebtReport(groups,[]).groups.map(g=>g.id),['school2','school15']);
});
test('monthly payment reads handle large rosters and query exactly the selected month',async()=>{
  const calls=[];
  const client={from(table){
    let ids,month;
    return {
      select(){return this;},
      in(key,values){ids=values;return this;},
      eq(key,value){month=value;calls.push({table,ids,month});return Promise.resolve({data:ids.filter((_,i)=>i%2===0).map(id=>({player_id:id,status:'paid'})),error:null});},
    };
  }};
  const ids=Array.from({length:1201},(_,i)=>`player-${i}`);
  const rows=await loadMonthlyPayments(client,[...ids,ids[0]],'2026-10');
  assert.equal(calls.length,7);
  assert.ok(calls.every(call=>call.ids.length<=200&&call.month==='2026-10-01'&&call.table==='monthly_payments'));
  assert.equal(new Set(calls.flatMap(call=>call.ids)).size,1201);
  assert.equal(rows.length,601);
});
test('a payment read failure is an error rather than a false list of debtors',async()=>{
  const client={from(){return{select(){return this},in(){return this},eq(){return Promise.resolve({data:null,error:{message:'denied'}})}}}};
  await assert.rejects(loadMonthlyPayments(client,['a'],'2026-10'),/Не вдалося/);
  await assert.rejects(loadMonthlyPayments(client,['a'],'2026-13'),/місяць/);
  assert.deepEqual(await loadMonthlyPayments(client,[],'2026-10'),[]);
});
