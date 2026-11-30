import test from 'node:test';
import assert from 'node:assert/strict';
import { fixedTrainingVenue, groupsInScope, groupScopeOptions, locationAgeRange, locationCategoryLabel, locationGroupCode } from '../lib/domain/location-groups.ts';
import { locationCurriculumRange, taskForGroup } from '../lib/domain/curriculum.ts';
import { previewSeason } from '../lib/domain/seasons.ts';

const main = { id:'main',code:'U9A',age:9,group_kind:'age',location_id:null,cohort_birth_year:2018 };
const keeper = { id:'keeper',code:'Воротарі A',age:null,group_kind:'goalkeeper' };
const one = { id:'one',code:'Локація № 2 A',group_kind:'location',age:null,team_suffix:'A',location_id:'school2',location:{id:'school2',school_number:2,name:'ЗОШ № 2',venue_id:'hall2'} };
const two = { ...one,id:'two',code:'Локація № 2 B',team_suffix:'B' };
const other = { ...one,id:'other',code:'Локація № 15 C',team_suffix:'C',location_id:'school15',location:{id:'school15',school_number:15,name:'ЗОШ № 15',venue_id:'hall15'} };
const groups=[main,keeper,one,two,other];

test('reports distinguish organization membership from the physical venue',()=>{
  assert.deepEqual(groupsInScope(groups,'main').map(g=>g.id),['main','keeper']);
  assert.deepEqual(groupsInScope(groups,'locations').map(g=>g.id),['one','two','other']);
  assert.deepEqual(groupsInScope(groups,'location:school2').map(g=>g.id),['one','two']);
  assert.deepEqual(groupsInScope(groups,'group:two'),[two]);
  assert.equal(groupsInScope(groups,'all').length,5);
  assert.deepEqual(groupsInScope(groups,'location:missing'),[]);
  assert.deepEqual(groupsInScope(groups,'unexpected'),[]);
  assert.equal(groupScopeOptions(groups).filter(o=>o.value==='location:school2').length,1);
});

test('location names preserve the agreed A/B/C age bands',()=>{
  assert.equal(locationGroupCode(2,'A'),'Локація № 2 A');
  for(const number of [0,-1,2.5,10000,NaN]) assert.equal(locationGroupCode(number,'A'),null);
  assert.equal(locationGroupCode(15,'preschool'),null);
  assert.equal(locationAgeRange(main),null);
  for(const [category,min,max] of [['A',6,8],['B',9,10],['C',11,13]]) {
    const group={...one,team_suffix:category};
    assert.deepEqual([locationAgeRange(group).min,locationAgeRange(group).max],[min,max]);
  }
});

test('Junior uses U7 curriculum without inventing a player age band',()=>{
  const junior={...other, id:'junior', team_suffix:'Junior', code:locationGroupCode(15,'Junior')};
  assert.equal(junior.code,'Локація № 15 Junior');
  assert.equal(locationAgeRange(junior),null);
  assert.equal(locationCategoryLabel(junior),'Junior');
  assert.equal(fixedTrainingVenue(junior,'training'),'hall15');
  assert.deepEqual(groupsInScope([...groups,junior],'location:school15').map(g=>g.id),['other','junior']);
  assert.deepEqual(locationCurriculumRange(junior),{min:7,max:7});
  for(let age=4;age<=18;age++) assert.equal(taskForGroup({is_active:true,audience:'field',age_from:age,age_to:age},junior),age===7);
});

test('location curricula include every task in the confirmed ranges in both program and planning',()=>{
  const catalog=[];
  for(let age=6;age<=18;age++) for(const phase of ['attack','defence']) for(const level of ['individual','group','team']) for(const context of ['play','standard']) {
    catalog.push({id:`${age}-${phase}-${level}-${context}`,is_active:true,audience:'field',age_from:age,age_to:age,phase,level,context});
  }
  for(const [category,min,max] of [['Junior',7,7],['A',6,8],['B',9,10],['C',11,13]]) {
    const group={...one,team_suffix:category};
    const expected=catalog.filter(task=>task.age_from>=min&&task.age_from<=max).map(task=>task.id);
    for(const use of ['program','planning']) {
      assert.deepEqual(catalog.filter(task=>taskForGroup(task,group,use)).map(task=>task.id),expected);
      for(const task of catalog) {
        assert.equal(taskForGroup({...task,is_active:false},group,use),false);
        assert.equal(taskForGroup({...task,audience:'goalkeeper'},group,use),false);
        assert.equal(taskForGroup({...task,age_to:task.age_from+1},group,use),false);
      }
    }
  }
  for(const suffix of [null,'D','toString']) {
    const unknown={...one,team_suffix:suffix,age:7,display_age:7};
    assert.equal(locationCurriculumRange(unknown),null);
    assert.equal(catalog.some(task=>taskForGroup(task,unknown,'planning')),false);
  }
});

test('location access does not merge the primary U16 and U17 catalogs',()=>{
  for(const age of [16,17]) for(const use of ['program','planning']) {
    const group={...main,code:`U${age}`,age,display_age:age};
    assert.equal(locationCurriculumRange(group),null);
    for(let taskAge=6;taskAge<=18;taskAge++) assert.equal(taskForGroup({is_active:true,audience:'field',age_from:taskAge,age_to:taskAge},group,use),taskAge===age);
  }
});

test('location training uses its assigned hall while games retain their venue choice',()=>{
  assert.equal(fixedTrainingVenue(one,'training'),'hall2');
  assert.equal(fixedTrainingVenue(other,'training'),'hall15');
  assert.equal(fixedTrainingVenue(one,'oblast'),null);
  assert.equal(fixedTrainingVenue(main,'training'),null);
  assert.equal(fixedTrainingVenue(undefined,'training'),null);
});

test('a season change leaves broad location categories outside cohort advancement',()=>{
  const rows=previewSeason(groups,2027);
  assert.equal(rows.length,1);
  assert.equal(rows[0].id,'main');
  assert.equal(rows[0].next,'U10');
});


test('numbered Junior teams keep the category and use compact display labels', async()=>{
  const {groupCode}=await import('../lib/domain/seasons.ts');
  assert.equal(locationGroupCode(5,'Junior',2),'Локація № 5 Junior 2');
  assert.equal(locationGroupCode(21,'Junior',2),'Локація № 21 Junior 2');
  for(const number of [0,100,2.5,NaN]) assert.equal(locationGroupCode(5,'Junior',number),null);
  assert.equal(locationGroupCode(5,'A',2),null);
  assert.equal(groupCode({code:locationGroupCode(5,'Junior',2)}),'Лок. №5 Junior 2');
  assert.equal(groupCode({code:'Локація № 15 A'}),'Лок. №15 A');
  assert.equal(groupCode({code:'U17A'}),'U17A');
  assert.equal(taskForGroup({is_active:true,audience:'field',age_from:7,age_to:7},{...one,team_suffix:'Junior',team_number:2}),true);
});
