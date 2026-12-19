const {test} = require('node:test');
const assert = require('node:assert/strict');
const data = require('./keepsake-data.js'), home = require('./home-data.js');
const message = {id:22,text:'下雪了。可以回家了。',from:'ai',
  meta:{api_session:'s1',source_id:'upstream-22',source_ids:['upstream-22','another'],secret:'discard'}};
const base = {sessionId:'s1',conversationId:'root',message,title:'初雪'};

test('keeps the original IDs and exact version / excerpt, independent of placement and annotation',async () => {
  const whole = await home.favorite(base);
  const piece = await home.favorite({...base,range:{start:4,end:10}});
  const candidate = data.fromFavorite(piece);
  const first = data.create('deep',candidate,{title:'回去的路'});
  assert.equal(first.source_id,'upstream-22');
  assert.deepEqual(first.source_ids,message.meta.source_ids);
  assert.deepEqual(data.origin(first),piece.source);
  assert.equal(data.content(first),piece.text);
  assert.notEqual(data.address('deep',first),data.address('deep',data.fromFavorite(whole)));
  assert.throws(() => data.change(first,'edit',{text:'伪造原文'}),/restricted/);
  const chapel = data.create('chapel',first,{note:'记得这一天。'});
  assert.notEqual(chapel.id,first.id);
  assert.equal(chapel.source_id,first.source_id);
  assert.deepEqual(chapel.source,first.source);
  assert.equal(data.address('chapel',first),data.address('chapel',candidate));
  assert.equal(data.change(first,'remove'),null);
  assert.equal(data.content(chapel),'可以回家了。');
  assert.doesNotMatch(JSON.stringify(chapel),/discard|secret/);
});

test('older favorites fall back to a revision-pinned reference and retain attachment boundaries',async () => {
  const image = await home.favorite({...base,message:{id:23,text:'',from:'human',kind:'user',
    meta:{attachments:[{kind:'image',url:'/relay/uploads/sample.png',mime:'image/png',size:8}]}}});
  const book = {id:'1'.repeat(32),title:'夜航',n:1,versions:[{n:1,title:'月亮'}],text:'不下载的内容'};
  const edition = await home.bookmark(book,{sessionId:'s1',conversationId:'root'});
  for (const f of [image,edition]) {
    const entry = data.create('deep',data.fromFavorite(f),{});
    assert.equal(f.id,entry.source_id);
    assert.ok(home.isFavorite(entry.source.reference));
    assert.deepEqual(data.origin(entry),f.source);
    assert.doesNotMatch(JSON.stringify(entry),/sample\.png|uploads|不下载/);
  }
  assert.equal(await home.sameEdition(data.fromFavorite(edition).source.reference,book),true);
});

test('manual notes have stable identity across edits, independently enforced levels and a two-step release',() => {
  const draft = data.written(), core = data.create('chapel',draft,{text:'第一场雪\n河岸'});
  assert.equal(core.title,'第一场雪');
  const edit = data.change(core,'edit',{title:'初雪',text:'河岸的灯'});
  assert.equal(edit.id,core.id);
  assert.equal(edit.source_id,core.source_id);
  assert.notEqual(edit.revision,core.revision);
  for (const key of ['id','level','source','source_id','source_ids','space','createdAt','revision'])
    assert.throws(() => data.change(edit,'edit',{[key]:'replacement'}),/restricted/);
  const fixed = data.change(edit,'level','protected');
  assert.equal(data.change(fixed,'edit',{note:'附记'}).note,'附记');
  assert.throws(() => data.change(fixed,'edit',{title:'改名'}),/restricted/);
  assert.throws(() => data.change(fixed,'edit',{text:'改写'}),/restricted/);
  assert.throws(() => data.change(fixed,'remove'),/restricted/);
  const sealed = data.change(fixed,'level','sealed');
  assert.throws(() => data.change(sealed,'edit',{note:'改写'}),/restricted/);
  assert.throws(() => data.change(sealed,'level','core'),/restricted/);
  assert.throws(() => data.change(sealed,'remove'),/restricted/);
  const open = data.change(data.change(sealed,'level','protected'),'level','core');
  assert.equal(data.change(open,'remove'),null);
  assert.throws(() => data.create('chapel',draft,{text:'  '}),/invalid/);
  assert.throws(() => data.create('chapel',draft,{text:'x'},'unknown'),/invalid/);
  assert.throws(() => data.change(data.create('deep',draft,{text:'x'}),'level','sealed'),/restricted/);
});

test('confirmed evidence can only be annotated, and unreadable and sensitive entries never enter the list',async () => {
  const row = {case:'first',asOf:'2026-12-19',sources:['a','b'],answer:'回答',status:'found'};
  const from = data.fromEvidence(row,'s1','root','第一次');
  const item = data.create('deep',from,{note:'附注'});
  assert.deepEqual(item.source_ids,['a','b']);
  assert.throws(() => data.change(item,'edit',{text:'改写'}),/restricted/);
  assert.throws(() => data.fromEvidence({...row,status:'conflict_abstain'},'s1','root',''),/invalid/);
  const valid = data.create('deep',data.written(),{text:'公开'});
  const repository = data.localRepository({loadKeepsakes:async () =>
    [item,valid,null,{...item,schema:2},{...item,level:'unknown'}]},i => data.origin(i).conversationId !== 'root');
  const result = await repository.list();
  assert.deepEqual(result.items,[valid]);
  assert.equal(result.partial,true);
  await assert.rejects(repository.update(item,'remove'),/unavailable/);
});
