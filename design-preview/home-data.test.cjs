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
test('image bookmarks pin the ordered uploads without saving file names, URLs or image bytes',async()=>{
  const attachments=[1,2,3,4].map(n=>({kind:'image',name:'private.png',size:50,mime:'image/png',url:'/relay/uploads/att-'+n+'.png'}));
  const prompt={...message,from:'human',kind:'user',text:'',meta:{attachments}};
  const create=images=>data.favorite({...params,message:{...prompt,meta:{attachments:images}}});
  const entry=await create(attachments);
  assert.ok(data.isFavorite(entry));assert.equal(entry.source.imageCount,4);
  assert.equal(entry.id,(await create(attachments)).id);
  assert.doesNotMatch(JSON.stringify(entry),/private|uploads|\.png/);
  const swapped=attachments.slice().reverse();
  assert.notEqual(entry.id,(await create(swapped)).id);
  assert.equal(await data.matchesFavorite(entry.source,prompt),true);
  assert.equal(await data.matchesFavorite(entry.source,{...prompt,meta:{attachments:swapped}}),false);
  assert.equal(await data.matchesFavorite(entry.source,{...prompt,text:'新说明'}),false);
  assert.equal(data.isFavorite({...entry,source:{...entry.source,imageCount:0}}),false);
  assert.equal(data.isFavorite({...entry,version:1}),false);
  await assert.rejects(data.favorite({...params,message:prompt,range:{start:0,end:1}}));
  for(const invalid of [[],[...attachments,attachments[0]],[null],[{...attachments[0],kind:'audio'}],
    [{...attachments[0],mime:'image/svg+xml'}],...[ 'https://example.org/a.png','/app/sessions','/uploads/../x.png','/uploads/x.png?token=secret'].map(url=>[{...attachments[0],url}])]){
    await assert.rejects(create(invalid));
  }
  const caption=await data.favorite({...params,message:{...prompt,text:'一段说明'}});
  assert.equal(caption.version,1);assert.equal(caption.text,'一段说明');assert.equal(caption.hasAttachments,true);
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

test('AU bookmarks pin the book and exact edition, keeping story text and settings off device',async()=>{
  const v1={id:'a'.repeat(32),n:1,versions:[{n:1,title:'初稿'},{n:2,title:'另一页'}],
    title:'灯塔',text:'正文只在回看时读取',fields:{setting:'不保存设定'}};
  const first=await data.bookmark(v1),second=await data.bookmark({...v1,n:2});
  assert.equal(first.source.sessionId,undefined);
  assert.equal(data.isFavorite({...first,source:{...first.source,sessionId:'au-unpaired'}}),false);
  assert.equal(data.isFavorite(first),true);
  assert.notEqual(first.id,second.id);
  assert.doesNotMatch(JSON.stringify(first),/正文只在|不保存设定/);
  assert.ok(await data.sameEdition(first,{...v1,title:'改名'}));
  assert.equal(await data.sameEdition(first,{...v1,text:'错误正文'}),false);
  assert.equal(await data.sameEdition(first,{...v1,n:2}),false);
  assert.equal(await data.sameEdition(first,{...v1,id:'b'.repeat(32)}),false);
  for(const source of [{bookId:'../invalid'},{n:0},{n:1.5},{n:501},{textHash:'bad'}]){
    assert.equal(data.isFavorite({...first,source:{...first.source,...source}}),false);
  }
  await assert.rejects(data.bookmark({...v1,n:3}));
});
test('saved filters retain the existing message, excerpt, long reply and image formats',async()=>{
  const reply=await data.favorite(params);
  const excerpt=await data.favorite({...params,range:{start:0,end:2}});
  const long=await data.favorite({...params,message:{...message,text:'雪'.repeat(321)}});
  assert.deepEqual([reply,excerpt,long,{version:2},{version:3}].map(data.category),['message','snippet','long','images','long']);
});
