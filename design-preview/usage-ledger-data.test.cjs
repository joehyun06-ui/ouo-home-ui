const {test}=require('node:test');
const assert=require('node:assert/strict');
const {validReport}=require('./usage-ledger-data.js');
const owner={id:'synthetic-session',mode:'api',scope:'session'};
function report(){
  const metrics=Object.fromEntries(['input','output','reasoning','total','cache_read','cache_write','cache_miss'].map(k=>[k,{value:null,reported_requests:0,requests:1,complete:false}]));
  const summary={requests:1,observed_turns:1,metrics,costs:[],cache_rate_complete:false,latency_requests:0,status_requests:1};
  return structuredClone({ok:true,contract_version:1,session_id:owner.id,mode:'api',scope:'session',timezone:'Asia/Shanghai',
    summary,last_round:summary,daily:summary,monthly:summary,context:{tokens:null,limit:null,used_percent:null,remaining:null,distance_to_threshold:null,warning:false},
    settings:{revision:0,policy:{}},message_counts:{},models:[],events:[],configuration_changes:[],cache_diagnostics:[],trends:[],budgets:[]});
}
test('ledger accepts unavailable observations without mutation or fabricated zeros',()=>{
  const value=report(),before=structuredClone(value);assert.equal(validReport(value,owner),true);assert.deepEqual(value,before);
  value.context={tokens:0,limit:100,remaining:100,used_percent:0,distance_to_threshold:1,warning:true,stale:false};
  value.summary.metrics.input={value:0,reported_requests:1,requests:1,complete:true};assert.equal(validReport(value,owner),true);
});
test('ledger rejects a response whose later collection is absent or malformed',()=>{
  for(const mutate of [v=>delete v.budgets,v=>v.budgets=[null],v=>v.settings.policy.budgets=null,v=>v.monthly.costs=null,v=>v.events=[null],v=>v.models=[{}],v=>v.message_counts=null]){
    const v=report();mutate(v);assert.equal(validReport(v,owner),false);
  }
});
test('ledger rejects malformed nested trend, change and cache diagnostic data',()=>{
  for(const patch of [{trends:[{period:'day',at:'synthetic',provider_id:'p',model:'m',summary:{}}]},
    {configuration_changes:[{at:'synthetic',changed:{}}]},{cache_diagnostics:[{at:'synthetic',possible_causes:'not-an-array'}]}]){
    assert.equal(validReport({...report(),...patch},owner),false);
  }
});
test('ledger cannot paint a response belonging to another session, mode or scope',()=>{
  const v=report();for(const patch of [{session_id:'other'},{mode:'codex'},{scope:'all'}])assert.equal(validReport({...v,...patch},owner),false);
  assert.equal(validReport({...v,mode:'codex'},{...owner,mode:'codex'}),true);
});
test('incomplete budget costs cannot claim a calculated remaining balance',()=>{
  const v=report();v.budgets=[{period:'day',currency:'USD',limit:'5',known_spend:'6',remaining:null,complete:false,exceeded:true}];
  assert.equal(validReport(v,owner),true);v.budgets[0].remaining='0';assert.equal(validReport(v,owner),false);
  v.budgets[0].remaining=null;v.budgets[0].known_spend=null;assert.equal(validReport(v,owner),false);
});
test('ledger keeps exact decimal strings including exponents and negative cache savings',()=>{
  const v=report();v.summary.costs=[{currency:'USD',amount:'1E-12',savings:'-0.000000000001',complete:true}];
  assert.equal(validReport(v,owner),true);assert.equal(v.summary.costs[0].amount,'1E-12');
  v.summary.costs[0].amount=0;assert.equal(validReport(v,owner),false);
});
test('historical, missing and malformed context cannot raise a current warning',()=>{
  for(const context of [{tokens:1,limit:100,distance_to_threshold:1,warning:true,stale:true},
    {tokens:null,distance_to_threshold:1,warning:true,stale:false},{tokens:true,warning:false},{tokens:1,warning:true}]){
    assert.equal(validReport({...report(),context},owner),false);
  }
});
test('ledger accepts extensions while rejecting malformed collection health and metrics',()=>{
  const v=report();v.extension={synthetic:true};assert.equal(validReport(v,owner),true);
  for(const health of [[],{unconfirmed:0},{unconfirmed:0,issues:null},{unconfirmed:0,issues:{bad:'unknown'}},{unconfirmed:false}])assert.equal(validReport({...v,collection_health:health},owner),false);
  v.summary.metrics.input.value='0';assert.equal(validReport(v,owner),false);
});
