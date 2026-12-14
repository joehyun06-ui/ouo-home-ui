const {test}=require('node:test'),assert=require('node:assert/strict');
const {create}=require('./chat-client.js');
const rid='11111111-aaaa-4aaa-8aaa-111111111111';
const packet={text:'synthetic original',phase:'unknown',request_id:rid,since:0,attachments:[],file:null};
const row=(id=1,meta={},text=packet.text)=>({id,from:'human',kind:'user',text,ts:'2026-10-29T12:00:00Z',meta:{api_session:'a',channel:'web',source:'relay',client_request_id:rid,attachments:[],...meta}});
function fixture(handler=()=>({messages:[]}),item=packet){
  let checking=false;
  const calls=[],storage={value:{version:1,active:'a',sessions:[{id:'a',provider:'api'},{id:'b',provider:'codex'}],rooms:[['a',{loaded:true,messages:[],draft:packet.text,outbox:structuredClone(item)}]]},async load(){return structuredClone(this.value);},async save(v){this.value=structuredClone(v);},journal(v){this.journalValue=structuredClone(v);}};
  const api={openStream(){return {close(){},addEventListener(){}};},async request(path,options={}){calls.push({path,options});const data=path.startsWith('/app/history')&&!checking?{messages:[]}:await handler(path,options);return {ok:true,json:async()=>data};}};
  const client=create({api,storage});return {client,storage,calls,setChecking:()=>checking=true};
}
async function ready(f){await f.client.start({offline:true});await f.client.resume();f.setChecking();}
const reads=path=>path==='/app/provider/capabilities'?{contract_version:1,web_sessions:{provider_immutable:true,providers:{api:{},codex:{}}}}:path==='/app/sessions'?{sessions:[{id:'a',provider:'api'},{id:'b',provider:'codex'}],active_session:'a'}:null;
test('a lost response confirms only an exact authoritative receipt and persists the cleared outbox',async()=>{
  const f=fixture(path=>reads(path)||{messages:[row()]});
  try{await ready(f);f.client.draft('new ordinary draft');assert.equal(f.client.view().outbox.phase,'unknown');
    assert.deepEqual(await f.client.reconcileSend(),{id:1});assert.equal(f.client.view().outbox,null);assert.equal(f.client.view().draft,'new ordinary draft');
    assert.equal(f.storage.journalValue.rooms[0][1].outbox,null);await f.client.flush();assert.equal(f.storage.value.rooms[0][1].outbox,null);
    assert.equal(f.calls.some(c=>c.options.method),false);
  }finally{await f.client.close();}
});
test('legacy, missing, mismatched, copied and duplicate receipts never clear the original',async()=>{
  const cases=[[],[row(1,{client_request_id:'22222222-2222-4222-8222-222222222222'})],[row(1,{},'different')],[{...row(),from:'ai'}],
    [row(1,{channel:'telegram'})],[row(1,{branch_origin:{message_id:1}})],[row(1,{version_copy:true})],[row(1,{attachments:[{url:'/wrong'}]})],
    [row(1,{api_session:'b'})],[row(),row(2)]];
  for(const messages of cases){const f=fixture(path=>reads(path)||{messages});try{await ready(f);await assert.rejects(f.client.reconcileSend());assert.equal(f.client.view().outbox.text,packet.text);assert.equal(f.calls.some(c=>c.options.method),false);}finally{await f.client.close();}}
  const f=fixture(path=>reads(path)||{messages:[row()]},{...packet,request_id:undefined});try{await ready(f);await assert.rejects(f.client.reconcileSend(),/send_receipt_unavailable/);assert.ok(f.client.view().outbox);}finally{await f.client.close();}
});
test('all history pages must validate before a receipt is accepted',async()=>{
  let corrupt=false;
  const f=fixture(path=>reads(path)||{messages:!path.includes('since=500')?Array.from({length:500},(_,i)=>row(i+1,i?{client_request_id:'other'}:{})):[row(501,corrupt?{api_session:'b'}:{})]});
  try{await ready(f);await assert.rejects(f.client.reconcileSend(),/send_receipt_conflict/);assert.ok(f.client.view().outbox);
    corrupt=true;await assert.rejects(f.client.reconcileSend(),/invalid_history/);assert.ok(f.client.view().outbox);
  }finally{await f.client.close();}
});
test('an in-flight receipt stays with its exact session and cannot discard another draft',async()=>{
  let resolve,block=false;const f=fixture(path=>reads(path)||(block&&path.includes('session_id=a')?new Promise(r=>resolve=r):{messages:[]}));
  try{await ready(f);block=true;const action=f.client.reconcileSend();await new Promise(r=>setImmediate(r));assert.equal(f.client.view().reconciling,true);f.client.dismissUncertain();assert.ok(f.client.view().outbox);
    await f.client.select('b');f.client.draft('B draft');resolve({messages:[row()]});await action;assert.equal(f.client.state.active,'b');assert.equal(f.client.view().draft,'B draft');assert.equal(f.client.view('a').outbox,null);
  }finally{await f.client.close();}
});
test('failed receipt persistence restores the pending record and the draft',async()=>{
  const f=fixture(path=>reads(path)||{messages:[row()]});try{await ready(f);f.storage.save=async()=>{throw Error('disk');};f.storage.journal=()=>{throw Error('journal');};
    await assert.rejects(f.client.reconcileSend(),/send_storage/);assert.equal(f.client.view().outbox.text,packet.text);assert.equal(f.client.view().draft,packet.text);assert.equal(f.client.view().canSend,false);
  }finally{await f.client.close();}
});
test('uploaded attachment identity survives the synchronous journal and must match the receipt',async()=>{
  const attachments=[{url:'/uploads/synthetic.png',kind:'image',mime:'image/png',name:'synthetic.png'}];
  const f=fixture(path=>reads(path)||{messages:[row(1,{attachments:attachments.map(a=>({...a,name:'wrong.png'}))})]},{...packet,attachments});
  try{await ready(f);f.client.draft(packet.text);await f.client.flush();assert.deepEqual(f.storage.journalValue.rooms[0][1].outbox.attachments,attachments);await assert.rejects(f.client.reconcileSend(),/send_receipt_conflict/);assert.ok(f.client.view().outbox);}finally{await f.client.close();}
});
test('a send cannot reach the network before its request identity is durably saved',async()=>{
  const f=fixture(path=>reads(path)||{messages:[]},null);try{await ready(f);f.client.receive(row(1,{client_request_id:'other'}));f.client.state.status='online';f.client.draft('save first');f.storage.save=async()=>{throw Error('disk');};f.storage.journal=()=>{throw Error('journal');};
    await assert.rejects(f.client.send(),/send_storage/);assert.equal(f.calls.some(c=>c.options.method),false);assert.equal(f.client.view().outbox.phase,'failed');assert.equal(f.client.view().draft,'save first');
  }finally{await f.client.close();}
});
test('a complete synchronous send journal survives a failed binary cache without a resend',async()=>{
  const attachment={url:'/uploads/fixture.png',name:'fixture.png',kind:'image',mime:'image/png'};
  let first;
  const f=fixture((path,options)=>{
    if(reads(path))return reads(path);
    if(path==='/app/send'){const pending=f.storage.journalValue.rooms.find(([id])=>id==='a')[1].outbox;first=JSON.parse(options.body);assert.equal(pending.request_id,first.client_request_id);assert.deepEqual(pending.attachments,[attachment]);throw Error('lost');}
    if(path.startsWith('/app/upload'))return attachment;
    return {messages:[]};
  },null);let restored;
  try{await ready(f);f.client.state.status='online';f.client.state.capabilities.web_sessions.providers.api.image_input=true;
    f.client.draft('image draft',new File(['synthetic'],'fixture.png',{type:'image/png'}));f.storage.save=async()=>{throw Error('binary cache');};
    await assert.rejects(f.client.send(),/lost/);assert.equal(f.calls.filter(c=>c.path==='/app/send').length,1);assert.equal(f.client.state.storageError,true);
    const journal=structuredClone(f.storage.journalValue);await f.client.close();restored=fixture();restored.storage.value=structuredClone(f.storage.value);restored.storage.readJournal=()=>journal;await restored.client.start({offline:true});
    assert.equal(restored.client.view().outbox.request_id,first.client_request_id);assert.deepEqual(restored.client.view().outbox.attachments,[attachment]);assert.equal(restored.client.view().outbox.fileMissing,true);assert.equal(restored.calls.length,0);
  }finally{await f.client.close();await restored?.client.close();}
});
test('a canonical receipt does not pretend the generation has completed or allow a second turn',async()=>{
  const f=fixture(path=>reads(path)||{messages:[row()]});try{await ready(f);f.client.state.capabilities.web_sessions.providers.api.generation_controls=true;
    await f.client.reconcileSend();assert.equal(f.client.view().generation.status,'starting');assert.equal(f.client.view().generation.terminal,false);assert.equal(f.client.view().canStop,false);assert.equal(f.client.view().canSend,false);
  }finally{await f.client.close();}
});
test('a pending binary cache cannot hold up an already journaled send identity',async()=>{
  let release;const pending=new Promise(r=>release=r);const f=fixture((path,options)=>{
    if(reads(path))return reads(path);if(path==='/app/send'){assert.equal(f.storage.journalValue.rooms[0][1].outbox.request_id,JSON.parse(options.body).client_request_id);throw Error('lost');}return {messages:[]};
  },null);
  try{await ready(f);f.client.state.status='online';f.client.draft('journaled text');f.storage.save=()=>pending;
    await assert.rejects(f.client.send(),/lost/);assert.equal(f.calls.filter(c=>c.path==='/app/send').length,1);assert.equal(f.client.view().outbox.phase,'unknown');
  }finally{release();await f.client.close();}
});

function pendingFixture(handler,entries=new Map()){
  const f=fixture((path,options)=>reads(path)||handler(path,options),null);
  f.storage.loadPending=async()=>structuredClone([...entries.values()]);
  f.storage.changePending=async(item,expected,action)=>{
    if((entries.get(item.request_id)?.phase??null)!==expected)return false;
    if(action==='remove')entries.delete(item.request_id);
    else entries.set(item.request_id,structuredClone(item));
    return true;
  };
  f.online=async()=>{await f.client.resume();f.client.state.status='online';f.setChecking();};
  f.posts=()=>f.calls.filter(c=>c.path==='/app/send');
  return f;
}
test('a failed local queue write keeps the original input, without any requests',async()=>{
  const f=pendingFixture();
  try{
    await f.client.start({offline:true});
    f.storage.changePending=async()=>{throw Error('quota');};
    await assert.rejects(f.client.enqueue(),/quota/);
    assert.equal(f.client.view().draft,packet.text);
    assert.equal(f.client.view().pending.length,0);
    assert.equal(f.client.view().canQueue,true);
    assert.equal(f.calls.length,0);
  }finally{await f.client.close();}
});
test('two clients compete for one queued intent, leaving a later identical draft intact',async()=>{
  const entries=new Map(),relay=path=>path==='/app/send'?{id:1,api_session:'a'}:{messages:[]};
  const a=pendingFixture(relay,entries),b=pendingFixture(relay,entries);
  try{
    await a.client.start({offline:true});await a.client.enqueue();
    a.client.draft(packet.text);
    await b.client.start({offline:true});
    const key=a.client.view().pending[0].request_id;
    assert.equal(b.client.view().pending[0].request_id,key);
    await Promise.all([a.online(),b.online()]);
    assert.equal(a.posts().length+b.posts().length,0);
    await assert.rejects(b.client.pendingAction('b',key,'send'),/queue_changed/);
    const results=await Promise.allSettled([a,b].map(f=>f.client.pendingAction('a',key,'send')));
    assert.equal(results.filter(x=>x.status==='fulfilled').length,1);
    assert.equal(a.posts().length+b.posts().length,1);
    assert.equal(entries.size,0);
    for(const f of [a,b]){await f.client.reloadPending();assert.equal(f.client.view().pending.length,0);assert.equal(f.client.view().draft,packet.text);}
  }finally{await a.client.close();await b.client.close();}
});
test('a lost queued receipt survives restart and requires an exact history match, with zero retries',async()=>{
  const entries=new Map();let history=[],restored;
  const handler=(path,options)=>{
    if(path==='/app/send'){
      assert.equal(entries.get(JSON.parse(options.body).client_request_id).phase,'unknown');
      throw Error('lost');
    }
    return {messages:history};
  };
  const f=pendingFixture(handler,entries);
  try{
    await f.client.start({offline:true});await f.client.enqueue();
    const key=f.client.view().pending[0].request_id;
    await f.online();
    await assert.rejects(f.client.pendingAction('a',key,'send'),/lost/);
    assert.equal(f.posts().length,1);
    await f.client.close();restored=pendingFixture(handler,entries);
    await restored.client.start({offline:true});await restored.online();
    assert.equal(restored.client.view().pending[0].phase,'unknown');
    await assert.rejects(restored.client.pendingAction('a',key,'send'),/queue_unavailable/);
    await assert.rejects(restored.client.pendingAction('a',key,'check'),/send_receipt_unavailable/);
    history=[row(1,{client_request_id:key},'mismatch')];
    await assert.rejects(restored.client.pendingAction('a',key,'check'),/send_receipt_conflict/);
    assert.equal(entries.size,1);
    history=[row(1,{client_request_id:key})];
    restored.client.state.capabilities.web_sessions.providers.api.generation_controls=true;
    await restored.client.pendingAction('a',key,'check');
    assert.equal(restored.client.view().generation.status,'starting');
    assert.equal(entries.size,0);assert.equal(restored.posts().length,0);
  }finally{await f.client.close();await restored?.client.close();}
});
test('an image remains local until explicitly selected and a failed upload can return to an empty draft',async()=>{
  const f=pendingFixture(path=>{if(path.startsWith('/app/upload'))throw Error('upload_failed');return {messages:[]};});
  try{
    await f.client.start({offline:true});
    f.client.draft('image',new File(['sample'],'test.png',{type:'image/png'}));
    await f.client.enqueue();const key=f.client.view().pending[0].request_id;
    assert.equal(f.calls.length,0);await f.online();
    assert.equal(f.calls.some(c=>c.options.method),false);
    f.client.state.capabilities.web_sessions.providers.api.image_input=true;
    await assert.rejects(f.client.pendingAction('a',key,'send'),/upload_failed/);
    assert.equal(f.client.view().pending[0].phase,'queued');
    f.client.draft('other');await assert.rejects(f.client.pendingAction('a',key,'restore'),/queue_draft/);
    f.client.draft('');await f.client.pendingAction('a',key,'restore');
    assert.equal(f.client.view().draft,'image');assert.equal(await f.client.view().file.text(),'sample');
    assert.equal(f.client.view().pending.length,0);assert.equal(f.posts().length,0);
  }finally{await f.client.close();}
});
test('the unresolved online original cannot also become a fresh offline message',async()=>{
  const f=pendingFixture();
  try{
    f.storage.value.rooms[0][1].outbox=packet;
    await f.client.start({offline:true});
    await assert.rejects(f.client.enqueue(),/queue_unavailable/);
    f.client.draft('a separate question');await f.client.enqueue();
    assert.equal(f.client.view().pending.length,1);
    assert.equal(f.client.view().outbox.request_id,rid);assert.equal(f.calls.length,0);
  }finally{await f.client.close();}
});
test('a stale session index recovers independently stored messages on refresh without sending',async()=>{
  const f=pendingFixture(path=>({messages:[]}),new Map([[rid,{...packet,phase:'queued',sid:'b',provider:'codex',ts:new Date().toISOString()}]]));
  try{
    f.storage.value.sessions.pop();
    await f.client.start({offline:true});assert.equal(f.client.view('b').pending.length,0);
    await f.online();assert.equal(f.client.view('b').pending[0].request_id,rid);
    assert.equal(f.client.view('a').pending.length,0);assert.equal(f.posts().length,0);
  }finally{await f.client.close();}
});
test('a stale tab cannot put a claimed intent back into its editable input',async()=>{
  const entries=new Map(),f=pendingFixture(undefined,entries);
  try{
    await f.client.start({offline:true});await f.client.enqueue();
    const item=f.client.view().pending[0];
    entries.set(item.request_id,{...item,phase:'unknown'});
    await assert.rejects(f.client.pendingAction('a',item.request_id,'restore'),/queue_changed/);
    assert.equal(f.client.view().draft,'');
    assert.equal(f.storage.journalValue.rooms[0][1].draft,'');
    assert.equal(f.client.view().pending[0].phase,'unknown');
    assert.equal(f.calls.length,0);
  }finally{await f.client.close();}
});
