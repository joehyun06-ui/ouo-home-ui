const {test}=require('node:test');
const assert=require('node:assert/strict');
const data=require('./home-data.js');
process.env.TZ='America/Los_Angeles';
const message={id:12,from:'ai',text:'保留 **这个版本**。\n第二段文字。',ts:'2026-10-05T18:00:00Z',meta:{api_session:'version-a'}};
const params={conversationId:'root',sessionId:'version-a',message,title:'日常',now:Date.parse('2026-10-06T18:00:00Z')};
test('favorites pin full text and exact revision while duplicate saves keep the same identity',async()=>{
  const first=await data.favorite(params),again=await data.favorite({...params,now:params.now+1000});
  assert.equal(first.id,again.id);assert.equal(first.text,message.text);assert.equal(data.isFavorite(first),true);
  assert.notEqual(first.id,(await data.favorite({...params,sessionId:'version-b'})).id);
  assert.notEqual(first.id,(await data.favorite({...params,message:{...message,text:'修改后'}})).id);
  assert.equal(first.source.textHash,await data.hashText(message.text));assert.equal(first.source.range,null);
});
test('fragment references preserve source offsets and never silently change the source text',async()=>{
  const start=message.text.indexOf('第二段'),entry=await data.favorite({...params,range:{start,end:message.text.length}});
  assert.equal(entry.text,'第二段文字。');assert.equal(entry.source.textHash,await data.hashText(message.text));assert.equal(data.isFavorite(entry),true);
  assert.equal(data.isFavorite({...entry,text:'changed'}),false);
  await assert.rejects(data.favorite({...params,range:{start:-1,end:4}}));
  await assert.rejects(data.favorite({...params,range:{start:3,end:2}}));
});
test('stream placeholders and empty content cannot become persistent favorites',async()=>{
  for(const value of [{...message,streaming:true},{...message,id:'stream:1'},{...message,text:''}])await assert.rejects(data.favorite({...params,message:value}));
  const entry=await data.favorite(params);assert.equal(data.isFavorite({...entry,source:{...entry.source,sessionId:''}}),false);
});
test('relative dates use local calendar boundaries, including DST and year changes',()=>{
  assert.equal(data.dateLabel('2026-10-06T06:59:00Z',Date.parse('2026-10-06T07:01:00Z')),'昨天 · 10月5日');
  assert.equal(data.dateLabel('2026-11-01T07:30:00Z',Date.parse('2026-11-02T08:30:00Z')),'昨天 · 11月1日');
  assert.ok(data.dateLabel('2025-12-31T20:00:00Z',Date.parse('2026-01-01T20:00:00Z')).includes('2025'));
  assert.equal(data.dateLabel(null),'');assert.equal(data.messageTime(undefined),'');
});
test('message timestamps show local month, day and minute, including DST and prior years',()=>{
  const now=Date.parse('2026-10-06T20:00:00Z');
  assert.equal(data.messageTime('2026-10-06T18:05:00Z',now),'10月6日 11:05');
  assert.equal(data.messageTime('2026-10-06T06:59:00Z',now),'10月5日 23:59');
  assert.equal(data.messageTime('2025-12-31T20:00:00Z',now),'2025年12月31日 12:00');
  assert.equal(data.messageTime('2026-11-01T08:30:00Z',now),'11月1日 01:30');
  assert.equal(data.messageTime('2026-11-01T09:30:00Z',now),'11月1日 01:30');
  assert.equal(data.messageTime('invalid',now),'');
});
