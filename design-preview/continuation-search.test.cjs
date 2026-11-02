const {test}=require('node:test'),assert=require('node:assert/strict');
const {create,terms,BATCH_PAGES,MAX_RESULTS}=require('./continuation-search.js');
const m=(sid,id,text='needle '+id,more={})=>({id,from:'human',kind:'user',text,ts:'2026-11-02T00:00:00Z',meta:{api_session:sid},...more});
function fixture(mode='api',length=603){
  const reads=[],checks=[],data={a:Array.from({length},(_,i)=>m('a',i+1)),b:[m('b',1)]},f={current:true,fail:false,broken:false,scope:'end',reads,checks,data};
  function owner(sid,depth){return {sourceId:sid,depth,title:mode+' 原版本 '+sid,isCurrent:()=>f.current,verify:async guard=>{checks.push(sid);if(f.fail||!guard())throw Error('revoked');},read:async(id,since,limit)=>{reads.push({id,since,limit});if(f.broken)return {messages:[m('foreign',since+1)]};return {messages:data[id].filter(r=>r.id>since).slice(0,limit)};},earlier:async guard=>{if(!guard()||f.fail)throw Error('changed');return sid==='a'?{status:'added',owner:owner('b',depth+1)}:{status:f.scope};}};}
  f.owner=owner('a',1);return f;
}
test('literal normalized terms require all words and reject empty or oversized queries before reading',()=>{
  assert.deepEqual(terms(' ＡＢＣ  项目 '),['abc','项目']);for(const q of ['', '   ', 'x'.repeat(161),null])assert.throws(()=>terms(q));
});
test('API and Codex search original sources in explicit bounded batches without skipping lookahead',async()=>{
  for(const mode of ['api','codex']){const f=fixture(mode),r=create(f.owner,'needle 603');await r.next();assert.equal(f.reads.length,BATCH_PAGES);assert.deepEqual(f.reads.map(c=>c.since),[0,100,200,300,400]);assert.equal(r.state.scanned,500);assert.equal(r.state.more,true);assert.equal(r.state.results.length,0);
    await r.next();assert.equal(r.state.results.length,1);assert.equal(r.state.results[0].messageId,603);assert.equal(r.state.results[0].sourceId,'a');assert.equal(r.state.scanned,604);assert.equal(r.state.sources,2);assert.equal(r.state.boundary,'end');assert.ok(f.reads.every(c=>c.limit===101));assert.equal(f.checks.length,f.reads.length*2);r.close();}
});
test('results retain bounded snippets without attachments, metadata or public process records',async()=>{
  const f=fixture('api',0);f.data.a=[m('a',1,'needle '+'z'.repeat(900),{meta:{api_session:'a',attachments:[{url:'private.invalid'}],secret:'hidden'}}),m('a',2,'needle',{kind:'thinking'})];const r=create(f.owner,'needle');await r.next();assert.equal(r.state.results.length,2);assert.equal([...r.state.results[0].snippet].length,300);assert.equal(r.state.results[0].truncated,true);assert.equal(r.state.results[0].attachments,1);assert.doesNotMatch(JSON.stringify(r.state.results),/private.invalid|hidden/);r.close();
});
test('result cap reports an incomplete range and never grows beyond the declared limit',async()=>{
  const f=fixture(),r=create(f.owner,'needle');await r.next();assert.equal(r.state.results.length,MAX_RESULTS);assert.equal(r.state.boundary,'results');assert.equal(r.state.more,false);const n=f.reads.length;await r.next();assert.equal(f.reads.length,n);r.close();
});
test('missing originals and the source depth bound do not masquerade as complete history',async()=>{
  const f=fixture('api',0);f.scope='missing_version';const r=create(f.owner,'absent');await r.next();assert.equal(r.state.boundary,'missing_version');assert.equal(r.state.more,false);r.close();
  const deep={...f.owner,depth:16};const end=create(deep,'absent');await end.next();assert.equal(end.state.boundary,'limit');assert.equal(end.state.sources,1);end.close();
});
test('mixed pages, changed links and unknown boundary values clear every earlier result',async()=>{
  for(const kind of ['broken','fail','scope']){const f=fixture('api',603),r=create(f.owner,'needle 23');await r.next();assert.ok(r.state.results.length>0);if(kind==='scope')f.scope='partial';else f[kind]=true;await r.next();assert.equal(r.state.error,true);assert.deepEqual(r.state.results,[]);r.close();}
});
test('inspecting a hit rereads its exact original page and revalidates before exposing the full text',async()=>{
  const f=fixture('api',2),r=create(f.owner,'needle');await r.next();const before=f.reads.length,hit=await r.inspect(1);assert.equal(hit.row.id,2);assert.equal(hit.sourceId,'a');assert.equal(f.reads.length,before+1);assert.equal(f.reads.at(-1).since,0);
  f.data.a[1].text='edited unrelated';assert.equal(await r.inspect(1),null);assert.equal(r.state.error,true);assert.deepEqual(r.state.results,[]);r.close();
});
test('a revoked source after body read cannot expose or retain search hits',async()=>{
  const f=fixture('api',2),read=f.owner.read;f.owner.read=async(...args)=>{const v=await read(...args);f.fail=true;return v;};const r=create(f.owner,'needle');await r.next();assert.equal(r.state.error,true);assert.deepEqual(r.state.results,[]);r.close();
});
test('closing or changing identity cancels pending work without late publication or subsequent reads',async()=>{
  for(const kind of ['close','identity']){const f=fixture('api',2);let release;f.owner.read=()=>new Promise(resolve=>release=resolve);const changes=[],r=create(f.owner,'needle',{onChange:s=>changes.push(s.results.length)}),pending=r.next();await new Promise(resolve=>setImmediate(resolve));await r.next();if(kind==='close')r.close();else f.current=false;release({messages:[m('a',1)]});await pending;assert.deepEqual(r.state.results,[]);assert.deepEqual(changes,[0]);r.close();}
});
test('cycles and wrong source depth in adapter descriptors are unavailable',async()=>{
  for(const next of [f=>f.owner,f=>({...f.owner,sourceId:'b',depth:4})]){const f=fixture('api',0);f.owner.earlier=async()=>({status:'added',owner:next(f)});const r=create(f.owner,'needle');await r.next();assert.equal(r.state.error,true);assert.deepEqual(r.state.results,[]);r.close();}
});
