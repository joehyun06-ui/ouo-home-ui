const {test}=require('node:test'),assert=require('node:assert/strict');
const copy=require('./context-copy.js'),{create}=require('./chat-client.js');
const defaults=()=>({...Object.fromEntries(['user_name','assistant_name','relationship','tone','avoid','mode','recent','project','agreements','timezone'].map(k=>[k,''])),state_enabled:true,relationship_enabled:true,time_enabled:true});
const report=(id,config,revision=1)=>({ok:true,contract_version:1,root_id:id,revision,updated_at:'2026-10-31T00:00:00Z',config});
test('reviewed settings retain switches and omit disabled content before persistence',()=>{
  const raw=report('a',{...defaults(),user_name:'原窗称呼',tone:'简洁',state_enabled:false,project:'关闭状态的私密原值',time_enabled:false,timezone:'Asia/Singapore'},4),value=copy.capture(raw,'a');
  assert.equal(value.config.user_name,'原窗称呼');assert.equal(value.config.project,'');assert.equal(value.config.timezone,'');assert.equal(value.config.state_enabled,false);assert.doesNotMatch(JSON.stringify(value),/私密原值/);assert.equal(raw.config.project,'关闭状态的私密原值');assert.match(copy.describe(value),/来源设置修订 4/);assert.doesNotMatch(copy.describe(value),/私密原值|state_enabled/);
});
test('mixed roots, unsupported schemas, unknown fields and malformed settings are unavailable',()=>{
  for(const value of [report('foreign',defaults()),{...report('a',defaults()),contract_version:2},report('a',{...defaults(),extra:'secret'}),report('a',{...defaults(),state_enabled:1}),report('a',{...defaults(),tone:'\u0000'}),report('a',{...defaults(),tone:'\ud800'}),report('a',{...defaults(),tone:'different'},0)])assert.throws(()=>copy.capture(value,'a'));
  assert.equal(copy.validSnapshot({...copy.capture(report('a',defaults()),'a'),extra:true}),false);
});
test('provider-valid Unicode settings are bounded by code points and remain unmodified',()=>{
  const value=copy.capture(report('a',{...defaults(),tone:'🌿'.repeat(500)}),'a');assert.equal([...value.config.tone].length,500);assert.throws(()=>copy.capture(report('a',{...defaults(),tone:'🌿'.repeat(501)}),'a'));
});
function fixture(mode='api'){
  const sessions=[{id:'a',provider:mode,title:'原窗'}],contexts=new Map([['a',report('a',{...defaults(),tone:'原窗语气',user_name:'原窗称呼',state_enabled:false,project:'关闭状态的私密原值'},4)]]),history=new Map(),calls=[],links=[];
  const faults={lostCreation:false,lostPatch:false,noWrite:false,targetEdited:false,saveFailure:false,lateDraft:false},storage={value:null,journalValue:null,async load(){return this.value?structuredClone(this.value):null;},async save(v){if(faults.saveFailure&&v.rooms.some(([,r])=>r.continuation?.context_copy_started))throw Error('disk');this.value=structuredClone(v);},journal(v){this.journalValue=structuredClone(v);},readJournal(){return this.journalValue?structuredClone(this.journalValue):null;}};
  const prep={budget:{ok:true,contract_version:1,api_session:'a',provider:mode,model:'synthetic',observed_at:new Date().toISOString(),usage:{},context_tokens:500000,context_window:1000000,stale:false,compaction:null},claims:new Map(),budgetReads:0,fail:false,foreign:false,hold:null};
  Object.assign(storage,{
    async claimPreparation(id,key){if(prep.claims.has(key))return {claimed:false,status:prep.claims.get(key)};prep.claims.set(key,'reading');return {claimed:true};},
    async finishPreparation(id,key,status){prep.claims.set(key,status);},
    async savePreparedDraft(id,key,record){if(prep.foreign){for(const snapshot of [this.value,this.journalValue])snapshot.rooms.find(([sid])=>sid===id)[1].continuationDraft={...record,text:'另一写入者的核对草稿',edited:true};return false;}for(const snapshot of [this.value,this.journalValue]){const room=snapshot.rooms.find(([sid])=>sid===id)[1];if(room.continuationDraft||room.continuation||!room.autoPrepare)return false;room.continuationDraft=structuredClone(record);room.prepAttempt={key,status:'ready'};}prep.claims.set(key,'ready');return true;}
  });
  let factory=0,patches=0,target='',client;
  const response=(data,status=200)=>({ok:status<400,status,json:async()=>structuredClone(data)});
  const api={openStream(){return {close(){},addEventListener(){}};},async request(path,o={}){
    const method=o.method||'GET';calls.push({path,method,body:o.body?JSON.parse(o.body):null});
    if(path==='/app/provider/capabilities')return response({contract_version:1,web_sessions:{provider_immutable:true,providers:{[mode]:{create:true}}}});
    if(path==='/app/sessions')return response({sessions,active_session:'a',legacy_available:false});
    if(path.startsWith('/app/history?')){const q=new URLSearchParams(path.split('?')[1]),sid=q.get('session_id');return response({messages:(history.get(sid)||[]).filter(m=>m.id>Number(q.get('since')))});}
    if(path.endsWith('/continuation/links')){if(prep.holdLinks){prep.linksWaiting=true;await prep.holdLinks;}if(prep.linksUnavailable)return response({error:'synthetic links unavailable'},503);const sid=decodeURIComponent(path.split('/')[3]);return response({ok:true,contract_version:1,api_session:sid,supported:true,partial:false,relations:links.filter(e=>e.source_id===sid||e.target_id===sid)});}
    if(path.endsWith('/context-budget')){prep.onBudget?.(++prep.budgetReads);return response(prep.budget);}
    if(path.endsWith('/continuation')&&method==='GET'){if(prep.hold)await prep.hold;if(prep.fail)throw Error('synthetic lost read');return response({ok:true,contract_version:1,api_session:'a',text:'合成原文接续材料',kind:'editable_extract',created_at:prep.budget.observed_at,partial:false,sources:[],registration:{supported:true,source_version_id:prep.version||'a'},...prep.rawPatch});}
    if(path.endsWith('/continuation')&&method==='POST'){const sid=decodeURIComponent(path.split('/')[3]),body=JSON.parse(o.body);factory++;target=mode+'-continuation-'+body.request_id.replaceAll('-','');sessions.push({id:target,provider:mode,title:'续窗'});links.push({source_id:sid,source_version_id:body.source_version_id,target_id:target,provider:mode,created_at:'2026-11-03T00:00:00Z'});contexts.set(target,report(target,faults.targetEdited?{...defaults(),tone:'新窗已修改'}:defaults(),faults.targetEdited?2:0));if(faults.lostCreation){faults.lostCreation=false;return response({error:'lost_creation'},504);}return response({ok:true,contract_version:1,api_session:sid,registered:true,created:sessions.at(-1)});}
    if(path.endsWith('/continuation/reconcile'))return response({ok:true,contract_version:1,api_session:decodeURIComponent(path.split('/')[3]),registered:true,created:sessions.find(s=>s.id===target)});
    if(path.endsWith('/context')){
      const id=decodeURIComponent(path.split('/')[3]);if(method==='GET'){if(faults.lateDraft&&id===target)client.draft('新窗后来写的草稿',null,target);return response(contexts.get(id));}
      if(method==='PATCH'){patches++;const pending=storage.value.rooms.find(([id])=>id==='a')[1].continuation;assert.equal(pending.context_copy_started,true,'copy intent must be durable before PATCH');const body=JSON.parse(o.body);if(body.revision!==contexts.get(id).revision)return response({error:'context_revision_conflict'},409);if(!faults.noWrite)contexts.set(id,report(id,structuredClone(body.config),1));if(faults.lostPatch){faults.lostPatch=false;return response({error:'lost_copy_ack'},504);}return response(contexts.get(id));}
    }
    return response({messages:[]});
  }};
  return {sessions,links,prep,contexts,history,calls,faults,storage,get client(){return client;},get target(){return target;},get factory(){return factory;},get patches(){return patches;},async start(){client=create({api,storage});await client.start();client.state.status='online';return client;}};
}
const rid='8b57be8c-569d-42a3-b88a-bd38cf6e558d';
async function begin(f){const c=await f.start();c.draft('保留原窗草稿');const snapshot=await c.captureContinuationContext('a');return {c,snapshot};}
test('API and Codex copy only the reviewed snapshot, leaving two independent contexts and drafts',async()=>{
  for(const mode of ['api','codex']){const f=fixture(mode),{c,snapshot}=await begin(f);try{f.contexts.set('a',report('a',{...defaults(),tone:'原窗后来改的语气'},5));await c.createContinuation('a','续窗包草稿','a',rid,{contextSnapshot:snapshot});assert.equal(f.contexts.get(f.target).config.tone,'原窗语气');assert.equal(f.contexts.get(f.target).config.project,'');assert.equal(f.contexts.get('a').config.tone,'原窗后来改的语气');assert.equal(c.view().draft,'续窗包草稿');assert.equal(c.view('a').draft,'保留原窗草稿');assert.equal(f.patches,1);assert.equal(f.factory,1);assert.equal(c.pendingContinuation('a'),null);assert.equal(f.calls.some(r=>r.path==='/app/send'),false);}finally{await c.close();}}
});
test('lost settings ACK survives reload and is confirmed by reading without another PATCH or factory',async()=>{
  const f=fixture(),{c,snapshot}=await begin(f);f.faults.lostPatch=true;await assert.rejects(c.createContinuation('a','待恢复续窗包','a',rid,{contextSnapshot:snapshot}),/continuation_context_unconfirmed/);assert.equal(c.pendingContinuation('a').context_copy_started,true);await c.close();const restored=await f.start();try{await restored.reconcileContinuation('a');assert.equal(f.patches,1);assert.equal(f.factory,1);assert.equal(restored.view().draft,'待恢复续窗包');assert.equal(restored.view('a').draft,'保留原窗草稿');}finally{await restored.close();}
});
test('a submitted but unconfirmed settings write is not replayed when the target still reports defaults',async()=>{
  const f=fixture(),{c,snapshot}=await begin(f);try{f.faults.noWrite=true;f.faults.lostPatch=true;await assert.rejects(c.createContinuation('a','待核对','a',rid,{contextSnapshot:snapshot}),/continuation_context_unconfirmed/);await assert.rejects(c.reconcileContinuation('a'),/continuation_context_unconfirmed/);assert.equal(f.patches,1);assert.equal(f.factory,1);assert.equal(c.state.active,'a');assert.ok(c.pendingContinuation('a'));await c.reconcileContinuation('a',{skipContext:true});assert.equal(c.view().draft,'待核对');assert.equal(f.patches,1);assert.equal(f.contexts.get(f.target).revision,0);}finally{await c.close();}
});
test('new-window edits are never overwritten, and an explicit stop can still finish creation recovery',async()=>{
  const f=fixture(),{c,snapshot}=await begin(f);try{f.faults.targetEdited=true;await assert.rejects(c.createContinuation('a','保留的续窗包','a',rid,{contextSnapshot:snapshot}),/continuation_context_target_changed/);await assert.rejects(c.reconcileContinuation('a'),/continuation_context_target_changed/);assert.equal(f.patches,0);assert.equal(f.contexts.get(f.target).config.tone,'新窗已修改');await c.reconcileContinuation('a',{skipContext:true});assert.equal(f.contexts.get(f.target).config.tone,'新窗已修改');assert.equal(c.view().draft,'保留的续窗包');assert.equal(f.factory,1);}finally{await c.close();}
});
test('a lost creation ACK copies settings only after explicit recovery of the original request',async()=>{
  const f=fixture(),{c,snapshot}=await begin(f);try{f.faults.lostCreation=true;await assert.rejects(c.createContinuation('a','创建未知','a',rid,{contextSnapshot:snapshot}));assert.equal(f.patches,0);await c.reconcileContinuation('a');assert.equal(f.factory,1);assert.equal(f.patches,1);assert.equal(c.view().draft,'创建未知');}finally{await c.close();}
});
test('source mismatches and unavailable settings fail before creation',async()=>{
  const f=fixture(),{c,snapshot}=await begin(f);try{await assert.rejects(c.createContinuation('a','不提交','a',rid,{contextSnapshot:{...snapshot,source_root_id:'foreign'}}));f.contexts.set('a',report('foreign',defaults()));await assert.rejects(c.captureContinuationContext('a'),/continuation_context_source_unavailable/);assert.equal(f.factory,0);assert.equal(f.patches,0);}finally{await c.close();}
});
test('a later target draft blocks copying and keeps the original creation request',async()=>{
  const f=fixture(),{c,snapshot}=await begin(f);try{f.faults.lateDraft=true;await assert.rejects(c.createContinuation('a','原续窗包','a',rid,{contextSnapshot:snapshot}),/continuation_target_used/);assert.equal(c.view(f.target).draft,'新窗后来写的草稿');assert.equal(f.patches,0);assert.ok(c.pendingContinuation('a'));}finally{await c.close();}
});
test('failure to durably mark a settings submission prevents PATCH and preserves the request',async()=>{
  const f=fixture(),{c,snapshot}=await begin(f);try{f.faults.saveFailure=true;await assert.rejects(c.createContinuation('a','保存未确认','a',rid,{contextSnapshot:snapshot}),/continuation_storage/);assert.equal(f.patches,0);assert.ok(c.pendingContinuation('a'));assert.equal(f.factory,1);}finally{f.faults.saveFailure=false;await c.close();}
});
test('foreign or malformed restored copy intentions stay unavailable instead of silently omitting copying',async()=>{
  const f=fixture(),{c,snapshot}=await begin(f);f.faults.lostCreation=true;await assert.rejects(c.createContinuation('a','原请求','a',rid,{contextSnapshot:snapshot}));await c.close();
  for(const state of [f.storage.value,f.storage.journalValue])state.rooms.find(([id])=>id==='a')[1].continuation.context_snapshot.source_root_id='foreign';
  const restored=await f.start();try{assert.equal(restored.pendingContinuation('a').unavailable,true);await assert.rejects(restored.reconcileContinuation('a'),/continuation_missing/);assert.equal(f.factory,1);assert.equal(f.patches,0);}finally{await restored.close();}
});
test('an unavailable or missing reviewed copy keeps its persisted intent and blocks creation until explicitly cancelled',async()=>{
  const f=fixture(),{c}=await begin(f),draft={contract_version:1,text:'本机续窗包',source_version_id:'a',sources:[],partial:false,created_at:'2026-10-31T00:00:00Z',edited:false,context_copy_requested:true,context_copy_unavailable:true};
  await c.saveContinuationDraft('a',draft);await assert.rejects(c.createContinuation('a','本机续窗包','a',rid),/continuation_context_source_unavailable/);await c.close();const restored=await f.start();try{assert.equal(restored.continuationDraft('a').context_copy_requested,true);await assert.rejects(restored.createContinuation('a','本机续窗包','a',rid),/continuation_context_source_unavailable/);assert.equal(f.factory,0);await restored.saveContinuationDraft('a',{...draft,context_copy_requested:false,context_copy_unavailable:false});await restored.createContinuation('a','本机续窗包','a',rid);assert.equal(f.factory,1);assert.equal(f.patches,0);}finally{await restored.close();}
});

test('API and Codex inherit the saved reading choice while ordinary drafts remain independent',async()=>{
  for(const mode of ['api','codex']){const f=fixture(mode),c=await f.start();try{assert.equal(c.readingMode('a'),false);await c.setReadingMode('a',true);c.draft('原窗普通草稿');await c.createContinuation('a','续窗包','a',rid);assert.equal(c.readingMode(f.target),true);assert.equal(c.view().draft,'续窗包');assert.equal(c.view('a').draft,'原窗普通草稿');assert.equal(f.factory,1);assert.equal(f.calls.some(r=>r.path==='/app/send'),false);}finally{await c.close();}}
});
test('reading choices survive snapshot/journal reload including an explicit disabled choice',async()=>{
  const f=fixture(),c=await f.start();await c.setReadingMode('a',true);await c.close();const restored=await f.start();assert.equal(restored.readingMode('a'),true);await restored.setReadingMode('a',false);await restored.close();const again=await f.start();try{assert.equal(again.readingMode('a'),false);}finally{await again.close();}
});
test('lost creation recovery inherits the original reading intent instead of a later preference',async()=>{
  const f=fixture(),c=await f.start();await c.setReadingMode('a',true);f.faults.lostCreation=true;await assert.rejects(c.createContinuation('a','原续窗包','a',rid));assert.equal(c.pendingContinuation('a').reading_mode,true);await c.setReadingMode('a',false);await c.close();const restored=await f.start();try{await restored.reconcileContinuation('a');assert.equal(restored.readingMode(f.target),true);assert.equal(restored.readingMode('a'),false);assert.equal(f.factory,1);}finally{await restored.close();}
});
test('reading mode waits for a pending human reply before submitting any creation',async()=>{
  const f=fixture(),c=await f.start();try{await c.setReadingMode('a',true);f.history.set('a',[{id:1,from:'human',kind:'user',text:'仍待回复',meta:{api_session:'a'}}]);await assert.rejects(c.createContinuation('a','保留续窗包','a',rid),/continuation_source_busy/);assert.equal(f.factory,0);assert.equal(c.pendingContinuation('a'),null);f.history.get('a').push({id:2,from:'ai',kind:'reply',text:'已完成',meta:{api_session:'a'}});await c.createContinuation('a','保留续窗包','a',rid);assert.equal(f.factory,1);assert.equal(c.readingMode(f.target),true);}finally{await c.close();}
});
test('a reading preference requires durable storage and a valid root before changing mode',async()=>{
  const f=fixture(),c=await f.start(),save=f.storage.save;try{f.storage.save=async()=>{throw Error('disk');};await assert.rejects(c.setReadingMode('a',true),/continuation_storage/);assert.equal(c.readingMode('a'),false);await assert.rejects(c.setReadingMode('foreign',true),/reading_unavailable/);assert.equal(f.factory,0);}finally{f.storage.save=save;await c.close();}
});
test('invalid restored reading intent cannot silently continue an unknown creation',async()=>{
  const f=fixture(),c=await f.start();f.faults.lostCreation=true;await assert.rejects(c.createContinuation('a','未知原请求','a',rid));await c.close();for(const saved of [f.storage.value,f.storage.journalValue])saved.rooms.find(([id])=>id==='a')[1].continuation.reading_mode='yes';const restored=await f.start();try{assert.equal(restored.pendingContinuation('a').unavailable,true);await assert.rejects(restored.reconcileContinuation('a'));assert.equal(f.factory,1);}finally{await restored.close();}
});
test('a later explicit target reading choice is preserved when recovering the original creation',async()=>{
  const f=fixture(),c=await f.start();try{await c.setReadingMode('a',true);f.faults.lostCreation=true;await assert.rejects(c.createContinuation('a','待核对续窗包','a',rid));await c.refreshSessions();await c.setReadingMode(f.target,false);await c.reconcileContinuation('a');assert.equal(c.readingMode(f.target),false);assert.equal(c.view().draft,'待核对续窗包');assert.equal(f.factory,1);}finally{await c.close();}
});
test('a failed source preflight has no creation receipt and can retry without an unknown creation state',async()=>{
  const f=fixture(),c=await f.start();try{await c.setReadingMode('a',true);f.history.set('a',[{id:1,from:'ai',kind:'reply',text:'混杂记录',meta:{api_session:'foreign'}}]);await assert.rejects(c.createContinuation('a','保留原稿','a',rid),/continuation_source_unavailable/);assert.equal(f.factory,0);assert.equal(c.pendingContinuation('a'),null);f.history.set('a',[]);await c.createContinuation('a','保留原稿','a',rid);assert.equal(f.factory,1);}finally{await c.close();}
});

const extracts=f=>f.calls.filter(r=>r.method==='GET'&&r.path==='/app/sessions/a/continuation').length;
test('automatic preparation defaults off and rejects API billing mode',async()=>{
  for(const mode of ['api','codex']){const f=fixture(mode),c=await f.start();try{await c.prepareContinuationDraft('a');assert.equal(extracts(f),0);assert.equal(c.preparationStatus('a').enabled,false);if(mode==='api')await assert.rejects(c.setAutoPrepare('a',true));}finally{await c.close();}}
});
test('only confirmed eligible occupancy prepares raw material and preserves the ordinary draft',async()=>{
  const f=fixture('codex'),c=await f.start();try{c.draft('保留普通输入');await c.setAutoPrepare('a',true);for(const patch of [{context_tokens:499999},{context_window:200000},{stale:true},{observed_at:'2020-01-01T00:00:00Z'},{compaction:{status:'compacting'}}]){const original=structuredClone(f.prep.budget);Object.assign(f.prep.budget,patch);await c.prepareContinuationDraft('a');assert.equal(extracts(f),0);f.prep.budget=original;}await c.prepareContinuationDraft('a');assert.equal(c.continuationDraft('a').auto_prepared,true);assert.equal(c.view().draft,'保留普通输入');assert.equal(extracts(f),1);await c.prepareContinuationDraft('a');assert.equal(extracts(f),1);assert.equal(f.factory,0);assert.equal(f.calls.some(r=>r.path==='/app/send'),false);}finally{await c.close();}
});
test('a lost raw read is claimed durably and never automatically repeated after reload',async()=>{
  const f=fixture('codex'),c=await f.start();await c.setAutoPrepare('a',true);f.prep.fail=true;await c.prepareContinuationDraft('a');assert.equal(c.preparationStatus('a').status,'unconfirmed');await c.close();const restored=await f.start();try{f.prep.fail=false;await restored.prepareContinuationDraft('a');assert.equal(extracts(f),1);assert.equal(restored.continuationDraft('a'),null);f.prep.budget.observed_at=new Date(Date.now()+1000).toISOString();await restored.prepareContinuationDraft('a');assert.equal(extracts(f),2);assert.equal(restored.continuationDraft('a').auto_prepared,true);}finally{await restored.close();}
});
test('pending human replies defer automatic preparation before claiming or extracting',async()=>{
  const f=fixture('codex');f.history.set('a',[{id:1,from:'human',kind:'user',text:'等待回复',meta:{api_session:'a'}}]);const c=await f.start();try{await c.setAutoPrepare('a',true);await c.prepareContinuationDraft('a');assert.equal(extracts(f),0);assert.equal(f.prep.claims.size,0);}finally{await c.close();}
});
test('source version mismatches and later user edits cannot become an automatic packet',async()=>{
  for(const fault of ['version','foreign']){const f=fixture('codex'),c=await f.start();try{await c.setAutoPrepare('a',true);f.prep[fault]=fault==='version'?'foreign':true;await c.prepareContinuationDraft('a');assert.equal(c.preparationStatus('a').status,'unconfirmed');assert.equal(c.continuationDraft('a')?.text,fault==='foreign'?'另一写入者的核对草稿':undefined);assert.equal(f.factory,0);}finally{await c.close();}}
});
test('navigation or disabling during a raw read prevents late publication and retry',async()=>{
  for(const action of ['navigate','disable']){const f=fixture('codex'),c=await f.start();try{await c.setAutoPrepare('a',true);let release,active=true;f.prep.hold=new Promise(r=>release=r);const task=c.prepareContinuationDraft('a',{isCurrent:()=>active});while(!extracts(f))await new Promise(r=>setImmediate(r));if(action==='disable')await c.setAutoPrepare('a',false);else active=false;release();await task;assert.equal(c.continuationDraft('a'),null);assert.equal(c.preparationStatus('a').status,'unconfirmed');active=true;await c.setAutoPrepare('a',true);await c.prepareContinuationDraft('a');assert.equal(extracts(f),1);}finally{await c.close();}}
});

test('an edited packet prevents all automatic reads even on a newer eligible observation',async()=>{
  const f=fixture('codex'),c=await f.start();try{await c.setAutoPrepare('a',true);await c.prepareContinuationDraft('a');const packet=c.continuationDraft('a');await c.saveContinuationDraft('a',{...packet,text:'本人核对后的原稿',edited:true});const reads=f.prep.budgetReads;f.prep.budget.observed_at=new Date(Date.now()+1000).toISOString();await c.prepareContinuationDraft('a');assert.equal(f.prep.budgetReads,reads);assert.equal(c.continuationDraft('a').text,'本人核对后的原稿');assert.equal(extracts(f),1);}finally{await c.close();}
});
test('a changed post-read observation preserves an unconfirmed claim rather than stale material',async()=>{
  const f=fixture('codex'),c=await f.start();try{await c.setAutoPrepare('a',true);f.prep.onBudget=n=>{if(n===2)f.prep.budget.context_tokens=510000;};await c.prepareContinuationDraft('a');assert.equal(c.continuationDraft('a'),null);assert.equal(c.preparationStatus('a').status,'unconfirmed');assert.equal(extracts(f),1);assert.equal(f.factory,0);}finally{await c.close();}
});
test('foreign source IDs, unknown extract kinds and malformed raw text never publish',async()=>{
  for(const rawPatch of [{sources:[{message_id:999,truncated:false}]},{kind:'model_summary'},{text:' '},{partial:0},{api_session:'foreign'}]){const f=fixture('codex'),c=await f.start();try{await c.setAutoPrepare('a',true);f.prep.rawPatch=rawPatch;await c.prepareContinuationDraft('a');assert.equal(c.continuationDraft('a'),null);assert.equal(c.preparationStatus('a').status,'unconfirmed');await c.prepareContinuationDraft('a');assert.equal(extracts(f),1);}finally{await c.close();}}
});
test('unreadable restored claim history blocks automation while leaving manual review available',async()=>{
  const f=fixture('codex'),c=await f.start();await c.setAutoPrepare('a',true);await c.close();for(const saved of [f.storage.value,f.storage.journalValue])saved.rooms.find(([sid])=>sid==='a')[1].prepAttempt={status:'ready'};const restored=await f.start();try{await restored.prepareContinuationDraft('a');assert.equal(extracts(f),0);assert.match(restored.preparationStatus('a').note,/记录不可用/);assert.equal(restored.continuationDraft('a'),null);}finally{await restored.close();}
});

test('opt-in continuous entry retains the original title and independent real windows in API and Codex',async()=>{
  for(const mode of ['api','codex']){const f=fixture(mode),c=await f.start();try{assert.equal(c.keepChat('a'),false);c.draft('原窗普通草稿');await c.setKeepChat('a',true);await c.createContinuation('a','第一接续包','a',rid);const second=f.target;assert.equal(c.displayTitle(), '原窗');assert.equal(c.continuityInfo().anchor_id,'a');assert.equal(c.continuityInfo().target_id,second);assert.equal(c.readingMode(second),true);assert.equal(c.keepChat(second),true);assert.equal(c.displaySessions().length,1);assert.equal(c.visibleSessions().length,2);assert.equal(c.view('a').draft,'原窗普通草稿');assert.equal(c.view().draft,'第一接续包');assert.equal(f.calls.some(r=>r.path==='/app/send'),false);c.draft('第二窗编辑草稿');await c.createContinuation(second,'第二接续包',second,'3b57be8c-569d-42a3-b88a-bd38cf6e558d');assert.equal(c.continuityInfo().windows,3);assert.equal(c.displaySessions().length,1);assert.equal(c.view(second).draft,'第二窗编辑草稿');assert.equal(c.view().draft,'第二接续包');assert.equal(f.factory,2);}finally{await c.close();}}
});
test('unknown creation restores the original continuous identity intent without a second factory',async()=>{
  const f=fixture('codex'),c=await f.start();await c.setKeepChat('a',true);f.faults.lostCreation=true;await assert.rejects(c.createContinuation('a','待核对接续包','a',rid));assert.equal(c.pendingContinuation('a').keep_chat,true);await c.setKeepChat('a',false);await c.close();const restored=await f.start();try{await restored.reconcileContinuation('a');assert.equal(restored.continuityInfo().anchor_id,'a');assert.equal(restored.displaySessions().length,1);assert.equal(f.factory,1);}finally{await restored.close();}
});
test('saved identities are rechecked after reload, and changed relations refuse late routing',async()=>{
  const f=fixture(),c=await f.start();await c.setKeepChat('a',true);await c.createContinuation('a','接续草稿','a',rid);await c.close();const restored=await f.start();try{assert.equal(restored.displayTitle(),'原窗');const active=restored.state.active;f.links[0].created_at='2026-11-03T00:00:01Z';await assert.rejects(restored.selectDisplay('a'),/continuity_unavailable/);assert.equal(restored.state.active,active);assert.equal(restored.displaySessions().length,2);assert.equal(restored.continuityInfo(),null);assert.equal(restored.view().draft,'接续草稿');assert.equal(f.factory,1);}finally{await restored.close();}
});
test('a missing relation after creation preserves the UUID for read-only explicit recovery',async()=>{
  const f=fixture(),c=await f.start();try{await c.setKeepChat('a',true);f.prep.linksUnavailable=true;await assert.rejects(c.createContinuation('a','创建后待核对','a',rid));assert.ok(c.pendingContinuation('a'));assert.equal(c.continuityInfo(),null);assert.equal(f.factory,1);f.prep.linksUnavailable=false;await c.reconcileContinuation('a');assert.equal(c.displayTitle(),'原窗');assert.equal(c.view().draft,'创建后待核对');assert.equal(f.factory,1);}finally{await c.close();}
});
test('continuous entry waits for the original reply, and cannot append from an old grouped window',async()=>{
  const f=fixture(),c=await f.start();try{await c.setKeepChat('a',true);f.history.set('a',[{id:1,from:'human',kind:'user',text:'待回复',meta:{api_session:'a'}}]);await assert.rejects(c.createContinuation('a','等待的材料','a',rid),/continuation_source_busy/);assert.equal(f.factory,0);f.history.get('a').push({id:2,from:'ai',kind:'reply',text:'完成',meta:{api_session:'a'}});await c.createContinuation('a','已核对材料','a',rid);await c.select('a');await assert.rejects(c.createContinuation('a','旧窗不能追加','a','3b57be8c-569d-42a3-b88a-bd38cf6e558d'),/continuation_source_unavailable/);assert.equal(f.factory,1);assert.equal(c.view(f.target).draft,'已核对材料');}finally{await c.close();}
});
test('detaching a local group keeps every source, target, packet, draft and factory count',async()=>{
  const f=fixture(),c=await f.start();try{c.draft('原草稿');await c.setKeepChat('a',true);await c.createContinuation('a','目标材料','a',rid);await c.detachContinuity(f.target);assert.equal(c.continuityInfo(),null);assert.equal(c.displaySessions().length,2);assert.equal(c.state.sessions.length,2);assert.equal(c.view('a').draft,'原草稿');assert.equal(c.view(f.target).draft,'目标材料');assert.equal(f.factory,1);}finally{await c.close();}
});
test('missing source versions and invalid restored identity records never merge unrelated windows',async()=>{
  const f=fixture(),c=await f.start();await c.setKeepChat('a',true);await c.createContinuation('a','原包','a',rid);await c.close();for(const saved of [f.storage.value,f.storage.journalValue])saved.chatContinuities[0].path[0].provider='codex';const restored=await f.start();try{assert.equal(restored.continuityInfo(),null);assert.equal(restored.displaySessions().length,2);assert.equal(restored.view().draft,'原包');assert.equal(f.factory,1);}finally{await restored.close();}
});

test('failed local identity persistence preserves the original pending receipt for safe recovery',async()=>{
 const f=fixture(),c=await f.start(),save=f.storage.save;try{await c.setKeepChat('a',true);f.storage.save=async function(v){if(v.chatContinuities?.length)throw Error('synthetic disk');return save.call(this,v);};await assert.rejects(c.createContinuation('a','身份待保存','a',rid),/continuation_storage/);assert.ok(c.pendingContinuation('a'));assert.equal(c.continuityInfo(),null);assert.equal(f.factory,1);f.storage.save=save;await c.reconcileContinuation('a');assert.equal(c.displayTitle(),'原窗');assert.equal(f.factory,1);}finally{f.storage.save=save;await c.close();}
});
test('a failed preference save rolls back opt-in before any creation or model request',async()=>{
 const f=fixture(),c=await f.start(),save=f.storage.save;try{f.storage.save=async()=>{throw Error('synthetic disk');};await assert.rejects(c.setKeepChat('a',true),/continuation_storage/);assert.equal(c.keepChat('a'),false);assert.equal(f.factory,0);}finally{f.storage.save=save;await c.close();}
});
test('a group with an unknown subsequent creation cannot be detached while its original intent is pending',async()=>{
 const f=fixture(),c=await f.start();try{await c.setKeepChat('a',true);await c.createContinuation('a','第一包','a',rid);const parent=f.target;f.faults.lostCreation=true;await assert.rejects(c.createContinuation(parent,'第二包',parent,'3b57be8c-569d-42a3-b88a-bd38cf6e558d'));await assert.rejects(c.detachContinuity(parent),/session_busy/);assert.equal(c.continuityInfo(parent).anchor_id,'a');assert.equal(f.factory,2);await c.reconcileContinuation(parent);assert.equal(c.continuityInfo().windows,3);assert.equal(f.factory,2);}finally{await c.close();}
});

test('offline display uses independent cached windows without treating a saved identity as fresh proof',async()=>{const f=fixture(),c=await f.start();try{await c.setKeepChat('a',true);await c.createContinuation('a','独立保留的草稿','a',rid);c.pause();assert.equal(c.continuityInfo(),null);assert.equal(c.displaySessions().length,2);assert.equal(c.view(f.target).draft,'独立保留的草稿');assert.equal(f.factory,1);}finally{await c.close();}});

test('identity refresh keeps the last confirmed display until validation finishes, then withdraws failed proof',async()=>{const f=fixture(),c=await f.start();try{await c.setKeepChat('a',true);await c.createContinuation('a','持续保留的材料','a',rid);let release;f.prep.holdLinks=new Promise(r=>release=r);const refresh=c.refreshSessions();while(!f.prep.linksWaiting)await new Promise(r=>setImmediate(r));assert.equal(c.displayTitle(),'原窗');assert.equal(c.displaySessions().length,1);f.prep.linksUnavailable=true;release();await refresh;assert.equal(c.continuityInfo(),null);assert.equal(c.displaySessions().length,2);assert.equal(c.view().draft,'持续保留的材料');assert.equal(f.factory,1);}finally{await c.close();}});
