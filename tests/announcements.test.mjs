import test from 'node:test';
import assert from 'node:assert/strict';
import { announcementText, announcementTitle } from '../lib/domain/announcements.ts';
import { uniformCategory, uniformTotals, procurementSummary, validateUniformDraft } from '../lib/domain/uniform.ts';

test('one text field preserves old heading and body without duplicating new automatic headings', () => {
  assert.equal(announcementText({title:'Збори',body:'Збори\nПочаток о 18:00.'}), 'Збори\nПочаток о 18:00.');
  assert.equal(announcementText({title:'Збори',body:'Початок о 18:00.'}), 'Збори\nПочаток о 18:00.');
  const body='А'.repeat(200)+'\nДеталі';
  assert.equal(announcementTitle(body).length,120);
  assert.equal(announcementText({title:announcementTitle(body),body}),body);
  const emojiBody='🧤'.repeat(130)+'\nДеталі';
  assert.equal(Array.from(announcementTitle(emojiBody)).length,120);
  assert.equal(announcementText({title:announcementTitle(emojiBody),body:emojiBody}),emojiBody);
});
test('unpriced goalkeeper items retain an unknown total and can be requested with a valid variant', () => {
  const gloves={id:'gloves',name:'GK SAVE',is_active:true,category:'goalkeeper',sizes:['7','8'],colors:['Білий'],unit_price:null};
  assert.equal(uniformCategory(gloves),'goalkeeper');
  assert.equal(uniformCategory({}),'general');
  assert.equal(uniformTotals([{catalog_item_id:'gloves',quantity:1,unit_price:null,size:'7'}]).unknown,true);
  assert.equal(validateUniformDraft([{key:'line',catalogId:'gloves',quantity:'1',color:'Білий',size:'7',number:'',surname:'',addSurname:false}],[gloves],true),null);
  assert.equal(procurementSummary([{status:'requested',uniform_request_items:[{catalog_item_id:'gloves',quantity:2,unit_price:null,size:'7'}]}])[0].unknown,true);
});
