const {test}=require('node:test');
const assert=require('node:assert/strict');
const {create}=require('./chat-client.js');
const caps={contract_version:1,web_sessions:{provider_immutable:true,providers:{api:{create:true},codex:{create:true,generation_controls:true}}}};
const generation=(status='running',id=1)=>({id:`codex-gen-${id}`,canonical_message_id:id,status,terminal:['completed','interrupted','failed'].includes(status),can_stop:['queued','running'].includes(status),assistant_message_id:null});
const snapshot=(text,revision=1,id=1)=>({type:'reply_snapshot',provider:'codex',api_session:'b',generation_id:`codex-gen-${id}`,canonical_message_id:id,stream_id:`codex-gen-${id}`,epoch:'epoch-1',revision,text,ts:'2026-10-07T00:00:00Z'});
const envelope=g=>({ok:true,contract_version:1,api_session:'b',generation:g});
function fixture(handler=()=>{},cached){
  const calls=[],streams=[],storage={value:cached,async load(){return structuredClone(this.value);},async save(v){this.value=structuredClone(v);}};
  const api={openStream(){const stream={close(){},addEventListener(){}};streams.push(stream);return stream;},async request(path,options={}){
    calls.push({path,options});const value=await handler(path,options);
    const data=value??(path==='/app/provider/capabilities'?caps:path==='/app/sessions'?{sessions:[{id:'b',provider:'codex'},{id:'a',provider:'api'}],active_session:'b',legacy_available:false}:path.endsWith('/generation')?envelope(null):{messages:[]});
    return {ok:true,status:200,json:async()=>data};
  }};
  const client=create({api,storage});return {client,calls,storage,streams,async start(){await client.start();streams.at(-1).onopen();await client.refreshGeneration();}};
}
test('Codex snapshots replace gaps and repeated text without ever advancing the history cursor',async()=>{
  const f=fixture(path=>path.endsWith('/generation')?envelope(generation()):undefined);
  try{await f.start();f.client.receive(snapshot('哈哈',2));f.client.receive(snapshot('哈哈哈，继续',8));f.client.receive(snapshot('old',3));
    assert.equal(f.client.view().messages.at(-1).text,'哈哈哈，继续');assert.equal(f.client.view().cursor,0);assert.equal(f.client.view().canSend,false);
    f.client.receive({...snapshot('wrong'),api_session:'a'});assert.equal(f.client.view('a').messages.length,0);
    f.client.receive({id:2,from:'ai',kind:'reply',text:'完整回复',meta:{api_session:'b',generation_id:'codex-gen-1',stream_id:'codex-gen-1'}});
    f.client.receive(snapshot('late',9));await f.client.refreshGeneration();
    assert.equal(f.client.view().messages.length,1);assert.equal(f.client.view().generation.status,'completed');assert.equal(f.client.view().canSend,true);
  }finally{await f.client.close();}
});
test('stop binds exact generation, preserves draft, waits for confirmation and blocks a second send',async()=>{
  let current=generation();const f=fixture((path,options)=>{
    if(path.endsWith('/generation/stop')){assert.deepEqual(JSON.parse(options.body),{generation_id:'codex-gen-1'});current=generation('stopping');return envelope(current);}
    if(path.endsWith('/generation'))return envelope(current);
  });
  try{await f.start();f.client.draft('接下来还想问的话');assert.equal(f.client.view().canStop,true);await f.client.stopGeneration();
    assert.equal(f.client.view().generation.status,'stopping');assert.equal(f.client.view().canStop,false);assert.equal(f.client.view().draft,'接下来还想问的话');
    await assert.rejects(f.client.send(),/send_unavailable/);await assert.rejects(f.client.prepareUpdate(),/update_busy/);
    current=generation('interrupted');await f.client.refreshGeneration();assert.equal(f.client.view().canSend,true);await f.client.prepareUpdate();
    assert.equal(f.calls.filter(c=>c.path.endsWith('/stop')).length,1);assert.equal(f.calls.filter(c=>c.path==='/app/send').length,0);
  }finally{await f.client.close();}
});
test('human-only relay ACK blocks duplicate submission until the loop reports its job',async()=>{
  let current=null;const f=fixture(path=>path==='/app/send'?{id:11}:path.endsWith('/generation')?envelope(current):undefined);
  try{await f.start();f.client.draft('一个问题');await f.client.send();
    assert.equal(f.client.view().generation.status,'starting');assert.equal(f.client.view().canStop,false);assert.equal(f.client.view().canSend,false);
    await f.client.refreshGeneration();assert.equal(f.client.view().canSend,false);
    current=generation('running',11);await f.client.refreshGeneration();assert.equal(f.client.view().canStop,true);
  }finally{await f.client.close();}
});
test('refresh repairs missed stream text and reload keeps pending generation and draft',async()=>{
  const f=fixture(path=>path.endsWith('/generation')?{...envelope(generation()),snapshot:snapshot('断线期间的完整增量',6)}:undefined);
  try{await f.start();f.client.draft('草稿还在');await f.client.flush();f.client.pause();
    const second=fixture(()=>{},f.storage.value);try{await second.client.start({offline:true});assert.equal(second.client.view().draft,'草稿还在');assert.equal(second.client.view().generation.id,'codex-gen-1');await assert.rejects(second.client.prepareUpdate(),/update_busy/);}finally{await second.client.close();}
    await f.client.resume();await f.client.refreshGeneration();assert.equal(f.client.view().messages.at(-1).text,'断线期间的完整增量');assert.equal(f.client.view().draft,'草稿还在');
  }finally{await f.client.close();}
});
test('lost stop response does not retry and late stop cannot replace a newer generation or room',async()=>{
  let rejectStop;const hold=new Promise((_,reject)=>{rejectStop=reject;});const f=fixture(path=>path.endsWith('/generation/stop')?hold:path.endsWith('/generation')?envelope(generation()):undefined);
  try{await f.start();const stopping=assert.rejects(f.client.stopGeneration(),/lost/);await f.client.select('a');f.client.draft('另一会话草稿');rejectStop(Error('lost'));await stopping;
    assert.equal(f.client.state.active,'a');assert.equal(f.client.view().draft,'另一会话草稿');assert.equal(f.calls.filter(c=>c.path.endsWith('/stop')).length,1);
    f.client.receive(snapshot('new turn',1,3));await f.client.refreshGeneration('b');assert.equal(f.client.view('b').generation.id,'codex-gen-3');
  }finally{await f.client.close();}
});
test('old backend capabilities need no generation calls and continue normal API/Codex behavior',async()=>{
  const f=fixture(path=>path==='/app/provider/capabilities'?{...caps,web_sessions:{...caps.web_sessions,providers:{api:{create:true},codex:{create:true}}}}:undefined);
  try{await f.start();f.client.draft('旧后端仍可用');assert.equal(f.client.view().canSend,true);assert.equal(f.calls.filter(c=>c.path.endsWith('/generation')).length,0);}
  finally{await f.client.close();}
});
test('ordinary API replies never manufacture a Codex generation receipt',async()=>{
  const f=fixture();try{await f.start();await f.client.select('a');
    f.client.receive({id:2,from:'ai',kind:'reply',text:'API reply',meta:{api_session:'a'}});
    f.client.receive({id:3,from:'human',kind:'user',text:'next question',meta:{api_session:'a'}});
    assert.equal(f.client.view().generation,null);await assert.rejects(f.client.prepareUpdate(),/update_busy/);
  }finally{await f.client.close();}
});
test('API capabilities use API snapshots, recover after reload and keep failure terminal',async()=>{
  let current={...generation(),id:'api-gen-1',provider:'api'};
  const payload=()=>({ok:true,contract_version:1,api_session:'a',generation:current,snapshot:{...snapshot('API 补回的内容',7),api_session:'a',provider:'api',generation_id:'api-gen-1',stream_id:'api-gen-1'}});
  const f=fixture((path,options)=>{
    if(path==='/app/provider/capabilities')return {...caps,web_sessions:{...caps.web_sessions,providers:{...caps.web_sessions.providers,api:{create:true,generation_controls:true}}}};
    if(path==='/app/sessions')return {sessions:[{id:'a',provider:'api'},{id:'b',provider:'codex'}],active_session:'a'};
    if(path==='/app/sessions/a/generation/stop'){assert.deepEqual(JSON.parse(options.body),{generation_id:'api-gen-1'});current={...current,status:'stopping',can_stop:false};return payload();}
    if(path==='/app/sessions/a/generation')return payload();
  });
  try{await f.start();assert.equal(f.client.view().canStop,true);
    f.client.receive({type:'reply_delta',api_session:'a',stream_id:'api-gen-1',text:'重复旧协议帧'});
    assert.equal(f.client.view().messages.at(-1).text,'API 补回的内容');
    f.client.draft('下一条');await f.client.stopGeneration();assert.equal(f.client.view().draft,'下一条');
    current={...current,status:'failed',terminal:true,can_stop:false,upstream_result_unknown:true};
    f.client.receive({id:2,from:'ai',kind:'reply',text:'API 补回的内容',meta:{api_session:'a',generation_id:'api-gen-1',stream_id:'api-gen-1',finish_reason:'failed'}});
    await f.client.refreshGeneration();assert.equal(f.client.view().generation.status,'failed');assert.equal(f.client.view().canSend,true);
    await f.client.flush();assert.equal(f.storage.value.rooms.find(([id])=>id==='a')[1].generation.id,'api-gen-1');
    assert.equal(f.calls.filter(c=>c.path==='/app/send').length,0);assert.equal(f.client.view().messages.length,1);
  }finally{await f.client.close();}
});
test('edit and regeneration wait for the new API context status before sending',async()=>{
  let created=false,resolveStatus,entered;const waiting=new Promise(r=>{resolveStatus=r;}),observed=new Promise(r=>{entered=r;});
  const f=fixture(path=>{
    if(path==='/app/provider/capabilities')return {...caps,web_sessions:{...caps.web_sessions,providers:{api:{create:true,generation_controls:true,message_versions:true}}}};
    if(path==='/app/sessions')return {sessions:[{id:'a',provider:'api'},...(created?[{id:'v',provider:'api'}]:[])],active_session:'a',legacy_available:false};
    if(path==='/app/conversation-versions')return {ok:true,versions:created?[{root_id:'a',version_id:'v',parent_id:'a',mode:'edit',point_key:1,prompt_key:1,message_id:1}]:[],selections:[]};
    if(path==='/app/sessions/a/versions'){created=true;return {ok:true,created:{id:'v',provider:'api'}};}
    if(path==='/app/sessions/a/generation')return {...envelope(null),api_session:'a'};
    if(path==='/app/sessions/v/generation'){entered();return waiting;}
    if(path==='/app/send')return {id:7};
  });
  try{await f.start();f.client.draft('旧版本草稿');
    const operation=f.client.forkSession(1,'edit','fixture',{version:true});await observed;
    assert.equal(f.client.view().canSend,false);assert.equal(f.calls.filter(c=>c.path==='/app/send').length,0);
    resolveStatus({...envelope(null),api_session:'v'});await operation;
    f.client.draft('更正后的文字');await f.client.send();assert.equal(f.client.view('a').draft,'旧版本草稿');
    assert.equal(f.calls.filter(c=>c.path==='/app/send').length,1);assert.equal(f.client.view().generation.id,'api-gen-7');
  }finally{resolveStatus({...envelope(null),api_session:'v'});await f.client.close();}
});
test('a slow status read started before stop cannot make the stop button active again',async()=>{
  let hold=false,resolveRead,current=generation();const delayed=new Promise(resolve=>{resolveRead=resolve;});
  const f=fixture(path=>{
    if(path.endsWith('/generation/stop')){current=generation('stopping');return envelope(current);}
    if(path.endsWith('/generation'))return hold?delayed:envelope(current);
  });
  try{await f.start();hold=true;const read=f.client.refreshGeneration();await f.client.stopGeneration();resolveRead(envelope(generation()));await read;
    assert.equal(f.client.view().generation.status,'stopping');assert.equal(f.client.view().canStop,false);
    hold=false;current=generation('interrupted');await f.client.refreshGeneration();
    current=generation();await f.client.refreshGeneration();assert.equal(f.client.view().generation.status,'interrupted');
  }finally{resolveRead(envelope(current));await f.client.close();}
});

test('private thinking is skipped on replay and a public summary never completes or blocks the reply',async()=>{
  const base={from:'ai',kind:'thinking',meta:{api_session:'b',stream_id:'codex-gen-1',generation_id:'codex-gen-1'}};
  const secret={...base,id:2,text:'PRIVATE'},summary={...base,id:3,text:'摘要',meta:{...base.meta,public_summary:true}};
  const f=fixture(path=>path.endsWith('/generation')?envelope(generation()):
    path.startsWith('/app/history?')&&path.includes('session_id=b')&&path.includes('since=0')?{messages:[secret,summary]}:undefined);
  try{
    await f.start();await f.client.refreshGeneration();
    assert.equal(f.client.view().generationActive,true);
    assert.deepEqual(f.client.view().messages.map(m=>m.text),['摘要']);
    f.client.receive(snapshot('partial'));
    assert.equal(f.client.view().messages.at(-1).text,'partial');
    f.client.receive({type:'thinking_delta',text:'PRIVATE',api_session:'b',stream_id:'other'});
    f.client.receive({id:4,from:'ai',kind:'reply',text:'answer',meta:base.meta});
    assert.equal(f.client.view().generationActive,false);
    assert.deepEqual(f.client.view().messages.map(m=>m.text),['摘要','answer']);
    await f.client.flush();assert.doesNotMatch(JSON.stringify(f.storage.value),/PRIVATE/);
    const copy=structuredClone(f.storage.value);
    copy.rooms.find(([id])=>id==='b')[1].messages.push(secret);
    const restored=fixture(()=>{},copy);
    try{await restored.client.start({offline:true});assert.deepEqual(restored.client.view().messages.map(m=>m.text),['摘要','answer']);}
    finally{await restored.client.close();}
  }finally{await f.client.close();}
});
test('late and wrong-provider summary frames cannot block a new turn, stop, or update',async()=>{
  let current=generation();
  const f=fixture(path=>path.endsWith('/generation')?envelope(current):undefined);
  const delta=stream_id=>f.client.receive({type:'thinking_delta',api_session:'b',stream_id,public_summary:true,text:'summary'});
  try{
    await f.start();
    delta('api-gen-1');delta('other');delta('codex-gen-3');
    assert.equal(f.client.view().streams.size,0);
    delta('codex-gen-1');assert.equal(f.client.view().streams.size,1);
    current=generation('running',3);await f.client.refreshGeneration();delta('codex-gen-1');
    assert.equal(f.client.view().streams.size,0);
    delta('codex-gen-3');f.client.receive(snapshot('partial',1,3));
    f.client.receive({id:4,from:'ai',kind:'reply',text:'done',meta:{api_session:'b',generation_id:'codex-gen-3'}});
    delta('codex-gen-3');
    assert.equal(f.client.view().streams.size,0);
    assert.equal(f.client.view().generationActive,false);await f.client.prepareUpdate();
  }finally{await f.client.close();}
});
test('replaying a public summary discards private payloads even from an older device cache',async()=>{
  const summary={from:'ai',kind:'thinking',text:'visible',id:2,raw:'PRIVATE',meta:{api_session:'b',
    public_summary:true,stream_id:'codex-gen-1',arguments:'PRIVATE',attachments:[{url:'PRIVATE'}]}};
  const hidden={...summary,id:3,text:'PRIVATE',meta:{api_session:'b'}};
  const attachments=[{kind:'image',url:'/uploads/fixture.png'}];
  const f=fixture(()=>{},{version:1,active:'b',sessions:[{id:'b',provider:'codex'}],
    rooms:[['b',{messages:[summary,hidden],cursor:3,draft:'old',loaded:true}]]});
  f.storage.readJournal=()=>({version:1,active:'b',rooms:[['b',{draft:'newer',retainedAttachments:attachments}]]});
  try{
    await f.client.start({offline:true});await f.client.flush();
    assert.equal(f.client.view().messages[0].text,'visible');
    assert.doesNotMatch(JSON.stringify(f.client.view().messages),/PRIVATE/);
    assert.doesNotMatch(JSON.stringify(f.storage.value),/PRIVATE/);
    const [,saved]=f.storage.value.rooms.find(([sid])=>sid==='b');
    assert.equal(saved.cursor,3);assert.equal(saved.draft,'newer');
    assert.deepEqual(saved.retainedAttachments,attachments);assert.equal(f.calls.length,0);
  }finally{await f.client.close();}
});

function imageFixture(handler,cached){
  const attachment={url:'/uploads/att-abcdefghijklmn.png',kind:'image',mime:'image/png',name:'test.png',size:8};
  return fixture((path,options)=>{
    if(path==='/app/provider/capabilities')return {...caps,web_sessions:{...caps.web_sessions,
      providers:{...caps.web_sessions.providers,codex:{...caps.web_sessions.providers.codex,image_input:true}}}};
    if(path.startsWith('/app/upload'))return attachment;
    if(path==='/app/send')return {id:11};
    return handler(path,options);
  },cached);
}
async function sendImage(f){
  await f.start();
  f.client.draft('',new File(['test-png'],'test.png',{type:'image/png'}));
  await f.client.send();
  f.client.draft('下一条草稿');
}
test('a rejected image closes the cached starting state on reconnect without reposting',async()=>{
  const previous=generation('completed',9);
  const f=imageFixture(p=>p.endsWith('/generation')?envelope(previous):undefined);
  let restored;
  try{
    await sendImage(f);
    await f.client.refreshGeneration();
    assert.equal(f.client.view().generation.status,'starting');
    assert.equal(f.client.view().canSend,false);
    await f.client.flush();
    const failed={...generation('failed',11),error:'codex_image_not_queued'};
    restored=imageFixture(p=>p.endsWith('/generation')?envelope(failed):undefined,f.storage.value);
    await restored.start();
    const v=restored.client.view();
    assert.equal(v.generation.error,failed.error);
    assert.equal(v.messages.at(-1).meta.attachments[0].kind,'image');
    assert.equal(v.canSend,true);assert.equal(v.generationActive,false);
    assert.equal(v.draft,'下一条草稿');
    await restored.client.prepareUpdate();
    assert.equal(restored.calls.filter(c=>c.options.method==='POST').length,0);
  }finally{await f.client.close();await restored?.client.close();}
});
test('early stop on a saved image waits for that exact job, once, across stale reads',async()=>{
  let current=null,release;
  const response=new Promise(r=>{release=r;});
  const f=imageFixture((p,o)=>{
    if(p.endsWith('/generation/stop')){
      assert.equal(p,'/app/sessions/b/generation/stop');
      assert.deepEqual(JSON.parse(o.body),{generation_id:'codex-gen-11'});
      return response;
    }
    if(p.endsWith('/generation'))return envelope(current);
  });
  const countStops=()=>f.calls.filter(c=>c.path.endsWith('/stop')).length;
  try{
    await sendImage(f);
    assert.equal(f.client.view().canWaitToStop,true);
    await f.client.stopGeneration();
    assert.equal(f.client.view().generation.status,'stopping');
    await assert.rejects(f.client.stopGeneration(),/not_interruptible/);
    current=generation('completed',9);await f.client.refreshGeneration();
    current=generation('starting',11);await f.client.refreshGeneration();
    assert.equal(countStops(),0);
    current=generation('running',11);await f.client.refreshGeneration();
    assert.equal(countStops(),1);
    await f.client.refreshGeneration();
    assert.equal(f.client.view().generation.status,'stopping');
    assert.equal(f.client.view().canStop,false);
    current=generation('stopping',11);release(envelope(current));await new Promise(setImmediate);
    await f.client.refreshGeneration();
    assert.equal(countStops(),1);
    current=generation('interrupted',11);await f.client.refreshGeneration();
    assert.equal(f.client.view().canSend,true);
    assert.equal(f.client.view().draft,'下一条草稿');
    assert.equal(f.calls.filter(c=>c.path==='/app/send').length,1);
  }finally{release(envelope(current));await f.client.close();}
});
test('a missing or superseded image job never stops a different reply',async()=>{
  for(const superseded of [false,true]){
    let current=null;
    const f=imageFixture(p=>p.endsWith('/generation')?envelope(current):undefined);
    try{
      await sendImage(f);await f.client.stopGeneration();
      await f.client.refreshGeneration(); // Finish the immediate read that saw no job.
      if(!superseded){
        current={...generation('failed',11),error:'codex_image_not_queued'};
        await f.client.refreshGeneration();
        assert.equal(f.client.view().canSend,true);
      }
      current=generation('running',12);await f.client.refreshGeneration();
      assert.equal(f.client.view().generation.status,'running');
      assert.equal(f.client.view().canStop,true);
      assert.equal(f.calls.filter(c=>c.path.endsWith('/stop')).length,0);
    }finally{await f.client.close();}
  }
});
test('stop freezes the live bubble immediately, late snapshots and deltas cannot revive it',async()=>{
  let release,current=generation();
  const hold=new Promise(r=>{release=r;});
  const f=fixture(p=>p.endsWith('/stop')?hold:p.endsWith('/generation')?envelope(current):undefined);
  try{
    await f.start();f.client.receive(snapshot('partial'));
    const stop=f.client.stopGeneration();
    assert.equal(f.client.view().generation.status,'stopping');
    f.client.receive(snapshot('late',2));await f.client.refreshGeneration();
    assert.equal(f.client.view().messages.at(-1).text,'partial');
    assert.equal(f.client.view().generation.status,'stopping');
    current=generation('interrupted');await f.client.refreshGeneration();
    release(envelope(generation('stopping')));await stop;
    f.client.receive(snapshot('late',3));
    f.client.receive({type:'reply_delta',api_session:'b',stream_id:'codex-gen-1',text:'late'});
    assert.equal(f.client.view().generation.status,'interrupted');
    assert.equal(f.client.view().streams.size,0);
    await f.client.prepareUpdate();
  }finally{release(envelope(current));await f.client.close();}
});
test('reopening during stop requires a fresh server check and never repeats a POST',async()=>{
  const f=fixture(p=>p.endsWith('/generation')?envelope(generation('stopping')):undefined);
  let reopened;
  try{
    await f.start();await f.client.flush();
    reopened=fixture(p=>p.endsWith('/generation')?envelope(generation()):undefined,f.storage.value);
    await reopened.start();
    assert.equal(reopened.client.view().generation.status,'stop_uncertain');
    assert.equal(reopened.client.view().canSend,false);
    assert.equal(reopened.client.view().canStop,true);
    assert.equal(reopened.calls.some(c=>c.options.method==='POST'),false);
  }finally{await f.client.close();await reopened?.client.close();}
});
test('a delayed check can clear an older bubble but never a newer reply',async()=>{
  let current=generation();
  const f=fixture(p=>p.endsWith('/generation')?envelope(current):undefined);
  try{
    await f.start();f.client.receive(snapshot('old'));
    f.client.receive({type:'reply_delta',api_session:'b',stream_id:'codex-gen-3',text:'new'});
    await f.client.refreshGeneration();
    assert.equal(f.client.view().streams.size,2);
    current=generation('running',3);await f.client.refreshGeneration();
    assert.deepEqual([...f.client.view().streams.values()].map(m=>m.text),['new']);
  }finally{await f.client.close();}
});

function imageTab(handler,tab,cached){
  const f=imageFixture(handler,cached);
  f.storage.readImageStops=()=>structuredClone(tab.stops);
  f.storage.saveImageStops=rows=>{tab.stops=structuredClone(rows);};
  return f;
}
test('only the tab with an unsent tap consumes it, before a single exact POST',async()=>{
  const tab={};let server=null,requests=0;
  const handler=(path,opts)=>{
    if(path.endsWith('/generation'))return envelope(server);
    if(path.endsWith('/stop')){
      requests++;
      assert.deepEqual(tab.stops,[]);
      assert.deepEqual(JSON.parse(opts.body),{generation_id:'codex-gen-11'});
      server=generation('stopping',11);return envelope(server);
    }
  };
  const first=imageTab(handler,tab);let restored,sibling,again;
  try{
    await sendImage(first);await first.client.stopGeneration();
    assert.deepEqual(tab.stops,[['b','codex-gen-11']]);
    await first.client.close();
    sibling=imageTab(handler,{},first.storage.value);
    await sibling.start();assert.equal(sibling.client.view().waitingToStop,false);
    restored=imageTab(handler,tab,first.storage.value);
    await restored.start();await new Promise(setImmediate);
    assert.equal(restored.client.view().waitingToStop,true);
    server=generation('running',11);
    await sibling.client.refreshGeneration();assert.equal(requests,0);
    assert.equal(sibling.calls.some(c=>c.path.endsWith('/stop')),false);
    await restored.client.refreshGeneration();await new Promise(setImmediate);
    assert.equal(requests,1);
    assert.equal(restored.client.view().draft,'下一条草稿');
    await restored.client.close();
    again=imageTab(handler,tab,first.storage.value);
    await again.start();assert.equal(requests,1);
    assert.equal(again.calls.filter(c=>c.options.method==='POST').length,0);
  }finally{await Promise.all([first,sibling,restored,again].map(f=>f?.client.close()));}
});
test('an unsent tap survives a lost cache only when fresh history confirms the same image',async()=>{
  for(const kind of ['image','missing','text','complete','newer','failed']){
    const tab={stops:[['b','codex-gen-11']]};
    const prompt={id:11,from:'human',kind:'user',text:'',meta:{api_session:'b',
      attachments:kind==='text'?[]:[{kind:'image',url:'/uploads/att-abcdefghijklmn.png'}]}};
    const active=kind==='missing'?null:kind==='newer'?generation('running',12):
      generation(kind==='complete'?'completed':kind==='failed'?'failed':'running',11);
    const f=imageTab(p=>{
      if(p.endsWith('/stop'))return envelope(generation('stopping',11));
      if(p.startsWith('/app/history'))return {messages:kind==='missing'||new URL(p,'http://fixture').searchParams.get('since')!=='0'?[]:[prompt]};
      if(p.endsWith('/generation'))return envelope(active);
    },tab);
    try{
      await f.start();await f.client.refreshGeneration();await new Promise(setImmediate);
      assert.equal(f.calls.filter(c=>c.path.endsWith('/stop')).length,kind==='image'?1:0,kind);
      assert.equal(f.calls.filter(c=>c.path==='/app/send').length,0);
      assert.deepEqual(tab.stops,[],kind);
      if(['missing','failed','complete'].includes(kind))assert.equal(f.client.view().canSend,true,kind);
    }finally{await f.client.close();}
  }
});
