const {test}=require('node:test'),assert=require('node:assert/strict');
const {page,create}=require('./continuation-history.js');
const {verifyPath,extendPath,MAX_SOURCES}=require('./continuation-history.js');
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
const edge=(source,target,provider='api')=>({source_id:source,source_version_id:source+'-original',target_id:target,provider,created_at:'2026-10-30T00:00:00Z'});
function lineage(provider='api'){
  const first=edge('a','b',provider),older=edge('root','a',provider),calls=[],reports={b:[first],a:[older,first],root:[older]};
  const options={targetId:'b',provider,isCurrent:()=>true,versionVisible:()=>true,readRelations:async id=>{calls.push(id);return {ok:true,contract_version:1,api_session:id,supported:true,partial:false,relations:reports[id]||[]};}};
  return {first,older,calls,reports,options};
}
test('API and Codex paths follow confirmed parents and retain each original version without sharing mutable edges',async()=>{
  for(const mode of ['api','codex']){const f=lineage(mode),value=await extendPath([f.first],f.options);assert.equal(value.status,'added');assert.deepEqual(value.path.map(e=>e.source_version_id),['a-original','root-original']);assert.ok(f.calls.includes('b')&&f.calls.includes('a'));value.path[0].source_id='changed';assert.equal(f.first.source_id,'a');}
});
test('cycles, duplicate parents, cross-mode and malformed intermediate relations cannot be traversed',async()=>{
  for(const relations of [[edge('b','a')],[edge('root','a','codex')],[edge('root','a'),edge('other','a')],[{...edge('root','a'),created_at:'bad'}]]){const f=lineage();f.reports.a=relations;await assert.rejects(extendPath([f.first],f.options));}
});
test('every intermediate edge and version is rechecked, including revocation during a later request',async()=>{
  const f=lineage(),path=[f.first,f.older];let visible=true;f.options.versionVisible=()=>visible;const read=f.options.readRelations;f.options.readRelations=async id=>{const v=await read(id);if(id==='a')visible=false;return v;};await assert.rejects(verifyPath(path,f.options),/lineage_changed/);
  visible=true;f.options.readRelations=read;f.reports.b=[{...f.first,created_at:'2026-10-31T00:00:00Z'}];await assert.rejects(verifyPath(path,f.options),/lineage_changed/);
});
test('no verified parent, bounded uncertainty, unsupported service and missing original version remain distinct',async()=>{
  const f=lineage();assert.equal((await extendPath([f.first,f.older],f.options)).status,'end');
  f.reports.a=[{...f.older,source_version_id:null}];assert.equal((await extendPath([f.first],f.options)).status,'missing_version');
  const read=f.options.readRelations;f.options.readRelations=async id=>id==='a'?{ok:true,contract_version:1,api_session:id,supported:true,partial:true,relations:[]}:read(id);await assert.rejects(extendPath([f.first],f.options),/lineage_scope_unavailable/);
  f.options.readRelations=async id=>id==='a'?{ok:true,contract_version:1,api_session:id,supported:false,partial:false,relations:[]}:read(id);await assert.rejects(extendPath([f.first],f.options),/lineage_unavailable/);
});
test('the source depth bound does not guess an origin or read beyond its declared range',async()=>{
  const path=Array.from({length:MAX_SOURCES},(_,i)=>edge('s'+(i+1),'s'+i)),calls=[];
  const result=await extendPath(path,{targetId:'s0',provider:'api',isCurrent:()=>true,versionVisible:()=>true,readRelations:async id=>{calls.push(id);return {ok:true,contract_version:1,api_session:id,supported:true,partial:false,relations:path.filter(e=>e.target_id===id)};}});
  assert.equal(result.status,'limit');assert.equal(calls.length,MAX_SOURCES);assert.equal(calls.includes('s'+MAX_SOURCES),false);
});
test('closing an ancestry request prevents subsequent parent reads or late publication',async()=>{
  const f=lineage();let current=true;f.options.isCurrent=()=>current;const read=f.options.readRelations;f.options.readRelations=async id=>{const value=await read(id);current=false;return value;};await assert.rejects(extendPath([f.first],f.options),/lineage_changed/);assert.deepEqual(f.calls,['b']);
});
test('a page cannot retain private body text after the nearest edge of a longer path changes',async()=>{
  const f=lineage(),path=[f.first,f.older],reader=create({sourceId:'original',isCurrent:()=>true,verify:()=>verifyPath(path,f.options),read:async()=>({messages:[message(1)]})});
  await reader.load();assert.equal(reader.state.rows.length,1);f.reports.b=[];await reader.load();assert.equal(reader.state.error,true);assert.deepEqual(reader.state.rows,[]);reader.close();
});

test('continuous source reading appends verified pages with a bounded 500-record window',async()=>{
  const all=Array.from({length:703},(_,i)=>message(i+1)),r=create({continuous:true,sourceId:'original',isCurrent:()=>true,verify:async()=>{},read:async(sid,since,limit)=>({messages:all.filter(m=>m.id>since).slice(0,limit)})});await r.load();await r.load(1);assert.equal(r.state.rows.length,200);for(let i=2;i<=5;i++)await r.load(i);assert.equal(r.state.rows.length,500);assert.equal(r.state.firstIndex,1);assert.equal(r.state.rows[0].id,101);assert.equal(r.state.rows.at(-1).id,600);await r.load(0);assert.equal(r.state.firstIndex,0);assert.equal(r.state.rows.length,100);await r.load(1);assert.equal(r.state.rows.at(-1).id,200);r.close();
});
test('continuous reading clears all accumulated pages when the next page or relation is invalid',async()=>{
  let fail=false;const r=create({continuous:true,sourceId:'original',isCurrent:()=>true,verify:async()=>{if(fail)throw Error('changed');},read:async(sid,since)=>({messages:Array.from({length:101},(_,i)=>message(since+i+1))})});await r.load();await r.load(1);assert.equal(r.state.rows.length,200);fail=true;await r.load(2);assert.equal(r.state.error,true);assert.deepEqual(r.state.rows,[]);r.close();
});
test('late continuous-page responses cannot append after closing',async()=>{
  let release;const r=create({continuous:true,sourceId:'original',isCurrent:()=>true,verify:async()=>{},read:()=>new Promise(resolve=>release=resolve)}),pending=r.load();await new Promise(resolve=>setImmediate(resolve));r.close();release({messages:[message(1)]});await pending;assert.deepEqual(r.state.rows,[]);
});
