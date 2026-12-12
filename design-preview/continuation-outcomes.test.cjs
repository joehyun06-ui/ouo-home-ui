const {test}=require('node:test'),assert=require('node:assert/strict'),{normalize}=require('./continuation-outcomes.js');
const request='11111111111141118111111111111111',now=Date.parse('2026-11-03T00:01:00Z');
const link=mode=>({source_id:'source',source_version_id:'version',target_id:mode+'-continuation-'+request,provider:mode,created_at:'2026-11-03T00:00:00Z'});
function event(stage,mode='api'){
 const terminal=['reply_completed','reply_failed','content_unverified'].includes(stage);
 return {event_id:'continuation-'+request+'-'+stage,session_id:'source',target_session_id:link(mode).target_id,mode,kind:'continuation',source:'canonical_continuation_receipt',at:`2026-11-03T00:00:0${stage==='target_created'?1:terminal?3:2}Z`,status:stage==='reply_completed'?'completed':stage==='reply_failed'?'failed':stage==='content_unverified'?'unknown':'observed',snapshot:{stage,success:stage==='reply_completed'?true:stage==='reply_failed'?false:null,input_message_id:stage==='target_created'?null:11,reply_message_id:stage==='reply_completed'?12:null}};
}
function report(events=[],mode='api'){
 const metrics=Object.fromEntries(['input','output','reasoning','total','cache_read','cache_write','cache_miss'].map(k=>[k,{value:null,reported_requests:0,requests:0,complete:false}]));const summary={requests:0,observed_turns:0,metrics,costs:[],cache_rate_complete:false,latency_requests:0,status_requests:0};
 return structuredClone({ok:true,contract_version:1,session_id:'source',mode,scope:'session',timezone:'UTC',summary,last_round:summary,daily:summary,monthly:summary,context:{tokens:null,limit:null,used_percent:null,remaining:null,distance_to_threshold:null,warning:false},settings:{revision:0,policy:{}},message_counts:{},models:[],events,configuration_changes:[],cache_diagnostics:[],trends:[],budgets:[]});
}
const read=(r,l=link('api'))=>normalize(r,l,{now});
test('a confirmed relation proves creation, while absent receipts never prove no send',()=>{const v=read(report());assert.match(v.creation,/已确认/);assert.match(v.delivery,/不表示未发送/);assert.equal(v.inputId,null);assert.match(v.reply,/尚未确认/);assert.match(v.memory,/不可用/);});
test('API and Codex require canonical material receipt and matched first reply, with memory separate',()=>{for(const mode of ['api','codex']){const r=report(['target_created','message_received','reply_completed'].map(s=>event(s,mode)),mode),copy=structuredClone(r),v=read(r,link(mode));assert.equal(v.stage,'reply_completed');assert.equal(v.inputId,11);assert.equal(v.replyId,12);assert.match(v.memory,/尚无.*独立/);assert.deepEqual(r,copy);}});
test('a first message different from registered material cannot establish delivery or success',()=>{const v=read(report([event('target_created'),event('content_unverified')]));assert.equal(v.stage,'content_unverified');assert.match(v.delivery,/不一致/);assert.equal(v.inputId,null);assert.equal(v.replyId,null);});
test('a matched failed first reply stays failed without asserting memory loss',()=>{const v=read(report(['target_created','message_received','reply_failed'].map(s=>event(s))));assert.equal(v.stage,'reply_failed');assert.match(v.reply,/失败/);assert.match(v.memory,/不可用/);assert.equal(v.replyId,null);});
test('bounded history missing the associated receive receipt cannot prove the reply chain',()=>{const v=read(report([event('reply_completed')]));assert.equal(v.stage,'incomplete');assert.match(v.reply,/关联收件回执缺失/);assert.equal(v.inputId,null);assert.equal(v.replyId,null);});
test('foreign account modes, source scopes and malformed full reports reject before rendering',()=>{for(const patch of [{session_id:'foreign'},{mode:'codex'},{scope:'all'},{monthly:{}},{budgets:null}])assert.throws(()=>read({...report([event('target_created')]),...patch}));});
test('event provenance, identity, IDs, semantic flags and timeline must agree',()=>{
 for(const mutate of [e=>e.session_id='foreign',e=>e.mode='codex',e=>e.status='completed',e=>e.snapshot.success=true,e=>e.snapshot.input_message_id=0,e=>e.snapshot.reply_message_id=3,e=>e.at='2026-11-03T00:02:00Z',e=>e.at='2026-11-02T00:00:00Z',e=>e.event_id='unbound-receipt',e=>e.memory_preserved=true]){const e=event('message_received');mutate(e);assert.throws(()=>read(report([e])));}
});
test('duplicate, contradictory terminal and cross-request chains cannot be mixed',()=>{
 const ok=['target_created','message_received','reply_completed'].map(s=>event(s));for(const events of [[...ok,event('reply_completed')],[...ok,event('reply_failed')],[event('message_received'),event('content_unverified')],[...ok.slice(0,2),{...ok[2],snapshot:{...ok[2].snapshot,input_message_id:10}}],[{...ok[0],event_id:ok[0].event_id.replace(request,'22222222222242228222222222222222')},...ok.slice(1)]])assert.throws(()=>read(report(events)));
});
test('another target receipt does not become this relation delivery',()=>{const e=event('reply_completed');e.target_session_id='another-target';const v=read(report([e]));assert.equal(v.replyId,null);assert.match(v.delivery,/尚未确认/);});
test('only scoped independent verification may report memory; conflicts remain unavailable',()=>{
 const memory={event_id:'independent-1',session_id:'source',target_session_id:link('api').target_id,mode:'api',kind:'continuation',source:'independent_memory_verification',at:'2026-11-03T00:00:05Z',status:'observed',snapshot:null,memory_preserved:true};
 assert.match(read(report([memory])).memory,/回执显示保留/);assert.match(read(report([{...memory,memory_preserved:false}])).memory,/未通过/);
 assert.match(read(report([memory,{...memory,event_id:'independent-2',memory_preserved:false}])).memory,/矛盾/);
 assert.match(read(report([{...memory,source:'manual_guess'}])).memory,/不可用/);
 assert.throws(()=>read(report([{...memory,mode:'codex'}])));
});

test('receipt timestamps remain exact and are separate from the time of this inspection',()=>{
 const r=report(['target_created','message_received','reply_completed'].map(s=>event(s))),v=read(r);
 assert.equal(v.checkedAt,new Date(now).toISOString());assert.equal(v.times.creation,r.events[0].at);assert.equal(v.times.delivery,r.events[1].at);assert.equal(v.times.reply,r.events[2].at);assert.equal(v.times.memory,null);assert.equal(v.creationTimeSource,'receipt');
});
test('missing or inconsistent evidence cannot acquire a timestamp from a different stage',()=>{
 const empty=read(report());assert.equal(empty.times.creation,link('api').created_at);assert.equal(empty.creationTimeSource,'relation');assert.equal(empty.times.delivery,null);assert.equal(empty.times.reply,null);
 const gap=read(report([event('reply_completed')]));assert.equal(gap.times.reply,null);assert.equal(gap.times.delivery,null);
 const mismatch=read(report([event('content_unverified')]));assert.equal(mismatch.times.delivery,null);assert.equal(mismatch.times.reply,null);
});
test('memory verification times belong only to consistent independently scoped verdicts',()=>{
 const m={event_id:'memory-time-1',session_id:'source',target_session_id:link('api').target_id,mode:'api',kind:'continuation',source:'independent_memory_verification',at:'2026-11-03T00:00:05Z',status:'observed',snapshot:null,memory_preserved:true};
 const later={...m,event_id:'memory-time-2',at:'2026-11-03T00:00:06Z'};
 assert.equal(read(report([m,later])).times.memory,later.at);assert.equal(read(report([m,{...later,memory_preserved:false}])).times.memory,null);
 assert.equal(read(report([{...m,target_session_id:'foreign'}])).times.memory,null);
});
