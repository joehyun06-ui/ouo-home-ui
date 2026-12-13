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

const {samples}=require('../tests/rollover-preview-fixtures.json');
const withPreview=(key='switch')=>({...report(),...structuredClone(samples[key])});
test('ledger accepts pinned backend rollover stages, genuine zero and unavailable observations unchanged',()=>{
  for(const mode of ['api','codex'])for(const key of Object.keys(samples)){
    const value={...withPreview(key),mode},before=structuredClone(value);
    assert.equal(validReport(value,{...owner,mode,scope:value.scope}),true,mode+':'+key);
    assert.deepEqual(value,before);
  }
});
test('rollover preview cannot contradict the context, phase, threshold or reported distances',()=>{
  for(const mutate of [v=>v.rollover_preview.observation.tokens++,v=>v.rollover_preview.observation.limit++,
    v=>v.rollover_preview.stage='normal',v=>v.rollover_preview.thresholds.switch=500000,
    v=>v.rollover_preview.distance_to_next_tokens=0,v=>v.rollover_preview.next_threshold_tokens=800000,
    v=>v.rollover_preview.distance_to_switch_tokens=1,v=>v.rollover_preview.observation.tokens='600000']){
    const value=withPreview();mutate(value);assert.equal(validReport(value,owner),false);
  }
});
test('an observed rollover phase needs a current attributed single-session observation without pending work',()=>{
  for(const mutate of [v=>v.context.stale=true,v=>delete v.context.stale,v=>v.collection_health.unconfirmed=1,
    v=>delete v.collection_health,v=>v.rollover_preview.observation.source='other-source',
    v=>v.rollover_preview.observation.observed_at='2026-10-26T10:00:00',
    v=>v.rollover_preview.observation.observed_at='2026-10-26T11:00:00Z']){
    const value=withPreview();mutate(value);assert.equal(validReport(value,owner),false);
  }
  const value=withPreview();value.scope='all';assert.equal(validReport(value,{...owner,scope:'all'}),false);
});
test('rollover profile never enables preparation or switching and cannot scale to small capacities',()=>{
  for(const key of ['automatic_prepare_enabled','automatic_switch_enabled'])for(const bad of [true,0,null]){
    const value=withPreview();value.rollover_preview[key]=bad;assert.equal(validReport(value,owner),false);
  }
  const value=withPreview();value.context.limit=200000;value.rollover_preview.observation.limit=200000;
  assert.equal(validReport(value,owner),false);
});
test('missing rollover extensions remain compatible while malformed present extensions reject the entire report',()=>{
  assert.equal(validReport(report(),owner),true);
  for(const p of [null,[],{},'unavailable',{...samples.switch.rollover_preview,observation:null},
    {...samples.switch.rollover_preview,profile:'unknown-profile'}]){
    assert.equal(validReport({...report(),rollover_preview:p},owner),false);
  }
});
test('unavailable rollover data cannot carry an actionable phase or a fabricated zero distance',()=>{
  for(const mutate of [v=>v.rollover_preview.stage='switch',v=>v.rollover_preview.distance_to_switch_tokens=0,
    v=>v.rollover_preview.next_threshold_tokens=600000,v=>v.rollover_preview.reason=null]){
    const value=withPreview('missing');mutate(value);assert.equal(validReport(value,owner),false);
  }
  for(const reason of ['future_unavailable_reason','toString','constructor']){const value=withPreview('missing');value.rollover_preview.reason=reason;assert.equal(validReport(value,owner),true);}
});

const {routePreview,messageDetails,modelName}=require('./usage-data.js');
test('draft preview respects one-turn, lock, ordered tasks, Unicode length and unconfigured tasks',()=>{
  const policy={mode:'auto',locked:'',once:'',rules:{image:'img',code:'dev',translate:'lang',write:'story',long:'reader'}};
  const choose=(text,image=false,extra={})=>routePreview({default_model:'base',policy:{...policy,...extra}},text,image).model;
  assert.equal(choose('翻译代码',true,{once:'manual'}),'manual');
  assert.equal(choose('翻译代码',true,{mode:'locked',locked:'sticky'}),'sticky');
  assert.equal(choose('翻译代码',true),'img');
  assert.equal(choose('翻译代码'),'lang');
  assert.equal(choose('写一段 Python 代码'),'dev');
  assert.equal(choose('写一首诗'),'story');
  assert.equal(choose('晚安'),'base');
  assert.equal(choose('月'.repeat(512)+'翻译'),'base');
  assert.equal(choose('🌒'.repeat(1999)),'base');
  assert.equal(choose('🌒'.repeat(2000)),'reader');
  assert.equal(choose('翻译代码',false,{rules:{code:'dev'}}),'base');
  for(const bad of ['sk-example','https://secret.invalid','unsafe\n','token?key=1',{},null])assert.equal(modelName(bad),'');
});
test('reply price is scoped, exact, separated by currency and never recycled from a copy',()=>{
  const reply_cost={basis:'estimated_price_snapshot',scope:'reply_tokens',requests:3,priced:2,
    amounts:[{currency:'USD',amount:'0.000000000000100'},{currency:'CNY',amount:'0.00'}]};
  const meta={provider:'api',model_route:{reason:'translate',model:'asked'},api:{reported_model:'returned',model:'asked',reply_cost}};
  const details=(extra={},props={})=>messageDetails({kind:'reply',from:'ai',meta:{...meta,...extra},...props},'api');
  assert.equal(details(),'翻译 · returned · 预估 USD 0.0000000000001 / CNY 0（仅 2/3 次请求）');
  for(const extra of [{branch_origin:'copy'},{version_copy:true},{version_usage:null},{source:'web_rewrite'},{provider:'codex'}])assert.equal(details(extra),'');
  for(const props of [{from:'human'},{streaming:true},{kind:'thinking'}])assert.equal(details({},props),'');
  for(const bad of [null,{priced:0},{basis:'new'},{scope:'all'},{amounts:[{amount:'-1',currency:'USD'}]},
    {amounts:[{currency:'USD',amount:'0'},{currency:'USD',amount:'2'}]}])
    assert.equal(details({api:{reply_cost:bad&&{...reply_cost,...bad}}}),'翻译 · asked · 费用不可用');
  assert.equal(messageDetails({kind:'reply',from:'ai',meta:{model_route:{reason:'once',model:'alternate'},api:meta.api}},'codex'),'单次 · alternate');
});
