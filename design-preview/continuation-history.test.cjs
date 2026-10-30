const {test}=require('node:test'),assert=require('node:assert/strict');
const {page,create}=require('./continuation-history.js');
const message=(id,more={})=>({id,from:'human',text:'source '+id,meta:{api_session:'original'},...more});
test('source pages reject mixed sessions, invalid roles, duplicate IDs and non-progress before publishing',()=>{
  for(const messages of [[message(1),message(2,{meta:{api_session:'other'}})],[message(1),message(1)],[message(2),message(1)],[message(true)],[message(1,{from:'system'})],[message(1,{text:null})]])assert.throws(()=>page({messages},'original',0));
  assert.throws(()=>page({messages:[message(1)]},'original',1));assert.throws(()=>page({messages:null},'original',0));assert.throws(()=>page({messages:Array.from({length:102},(_,i)=>message(i+1))},'original',0));
});
test('lookahead is not skipped and displayed records retain only text provenance and attachment counts',()=>{
  const raw=Array.from({length:101},(_,i)=>message(i+1));raw[0].meta.attachments=[{url:'private-url'}];raw[0].meta.secret='hidden';
  const value=page({messages:raw},'original',0);assert.equal(value.more,true);assert.equal(value.rows.length,100);assert.equal(value.rows.at(-1).id,100);assert.equal(value.rows[0].attachments,1);assert.doesNotMatch(JSON.stringify(value),/private-url|hidden/);
  value.rows[0].text='changed';assert.equal(raw[0].text,'source 1');assert.equal(page({messages:[]},'original',0).more,false);
});
test('forward and backward reads retain exact cursor boundaries without changing any chat session',async()=>{
  const calls=[],all=Array.from({length:203},(_,i)=>message(i+1));let checks=0;
  const reader=create({sourceId:'original',isCurrent:()=>true,verify:async()=>checks++,read:async(sid,since,limit)=>{calls.push([sid,since,limit]);return {messages:all.filter(m=>m.id>since).slice(0,limit)};}});
  await reader.load();assert.equal(reader.state.rows.length,100);await reader.load(1);assert.equal(reader.state.rows[0].id,101);await reader.load(2);assert.equal(reader.state.rows[0].id,201);assert.equal(reader.state.more,false);await reader.load(1);assert.equal(reader.state.rows[0].id,101);
  assert.deepEqual(calls.map(c=>c[1]),[0,100,200,100]);assert.ok(calls.every(c=>c[0]==='original'&&c[2]===101));assert.equal(checks,8);reader.close();
});
test('a relationship invalidated after a page read clears all source content and restarts from zero',async()=>{
  let count=0,fail=false;const starts=[];const reader=create({sourceId:'original',isCurrent:()=>true,verify:async()=>{if(fail&&++count===2)throw Error('relation changed');},read:async(sid,since)=>{starts.push(since);return {messages:Array.from({length:101},(_,i)=>message(since+i+1))};}});
  await reader.load();fail=true;await reader.load(1);assert.equal(reader.state.error,true);assert.deepEqual(reader.state.rows,[]);assert.equal(reader.state.loaded,false);
  fail=false;await reader.load();assert.equal(reader.state.rows[0].id,1);assert.deepEqual(starts,[0,100,0]);reader.close();
});
test('failed and malformed pages never retain a partial result or advance the cursor',async()=>{
  let broken=true;const reader=create({sourceId:'original',isCurrent:()=>true,verify:async()=>{},read:async()=>({messages:broken?[message(1),message(2,{meta:{api_session:'wrong'}})]:[message(1)]})});
  await reader.load();assert.equal(reader.state.error,true);assert.deepEqual(reader.state.rows,[]);broken=false;await reader.load();assert.equal(reader.state.error,false);assert.equal(reader.state.rows.length,1);reader.close();
});
test('closed or stale requests cannot publish a late private page',async()=>{
  for(const mode of ['close','identity']){let release,current=true;const updates=[];const reader=create({sourceId:'original',isCurrent:()=>current,verify:async()=>{},read:()=>new Promise(r=>release=r),onChange:s=>updates.push(s.rows.length)});
    const pending=reader.load();await new Promise(r=>setImmediate(r));if(mode==='close')reader.close();else current=false;release({messages:[message(1)]});await pending;assert.deepEqual(reader.state.rows,[]);assert.deepEqual(updates,[0]);reader.close();}
});
test('one in-flight source read cannot be duplicated by repeated pagination clicks',async()=>{
  let release,reads=0;const reader=create({sourceId:'original',isCurrent:()=>true,verify:async()=>{},read:()=>{reads++;return new Promise(r=>release=r);}});
  const pending=reader.load();await new Promise(r=>setImmediate(r));await reader.load();await reader.load(1);assert.equal(reads,1);release({messages:[message(1)]});await pending;assert.equal(reader.state.busy,false);reader.close();
});
