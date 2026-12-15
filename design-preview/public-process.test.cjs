const {test}=require('node:test');
const assert=require('node:assert/strict');
const {project}=require('./public-process.js');
test('old caption preferences are ignored and technical mode survives',()=>{
  const sandbox={GuitingUsage:require('./usage-data.js'),window:{addEventListener(){}}};
  require('node:vm').runInNewContext(require('node:fs').readFileSync(require.resolve('./public-process.js'),'utf8'),sandbox);
  for(const tone of ['calm','bold','soft','on','off',undefined]){
    const elements={'process-mode':{},'live-process':{}};
    sandbox.localStorage={getItem:()=>JSON.stringify({mode:'technical',tone})};
    sandbox.GuitingProcess.create({getElementById:id=>elements[id]},()=>{});
    assert.equal(elements['process-mode'].value,'technical');
  }
});
test('only active running turns show the single waiting title, including the first instant',()=>{
  for(const provider of ['codex','api']){
    const turn={id:provider+'-gen-7',canonical_message_id:7,api_session:'s',provider};
    const result=(status,elapsed_ms,stale=false)=>project({provider,sid:'s',generation:{...turn,status,elapsed_ms},stale});
    for(const ms of [0,250,6500,70000]){
      const report=result('running',ms);
      assert.equal(report.status,'i see you');
      assert.equal(JSON.stringify(report).match(/i see you/g).length,1);
    }
    assert.equal(result('running',6500).time,'6.5 秒');
    assert.equal(result('running',6500,true).status,'等待同步');
    for(const status of ['queued','starting','stopping','completed','failed','interrupted'])
      assert.notEqual(result(status,6500).status,'i see you');
  }
});
function sample(provider, patch={}, extra={}){
  const public_process={version:1,provider,question_id:4,images:1,tools:[],...patch};
  const meta={api_session:'a',provider,source:provider+'_generation',reply_to:'4',
    generation_id:provider+'-gen-4',finish_reason:'completed',public_process,...extra};
  return project({message:{from:'ai',kind:'reply',text:'PRIVATE',meta},provider,sid:'a'});
}
test('trace outcome is scoped to this completed reply and never substitutes for a card',()=>{
  for(const provider of ['api','codex']){
    const status=(writing,extra={})=>Object.fromEntries(sample(provider,{trace_writing:writing},extra).fields).心迹;
    for(const [writing, expected] of Object.entries({skip:/未触发/,empty:/没有可展示/,timeout:/超时/,
      invalid:/未通过校验/,valid:/未附到/})){
      assert.match(status(writing),expected);
    }
    assert.match(status('timeout',{thought_id:'a'.repeat(32)}),/已附在正文上方/);
    for(const unknown of ['PRIVATE','toString',undefined,[]])assert.match(status(unknown),/没有可核对/);
    for(const patch of [{version_copy:true},{branch_origin:{}},{web_deleted:true},{api_session:'b'},
      {generation_id:provider+'-gen-5'},{finish_reason:'interrupted'},{source:'web_rewrite'}]){
      assert.equal(status('timeout',patch),undefined);
    }
    const live=project({provider,sid:'a',generation:{id:provider+'-gen-4',canonical_message_id:4,
      elapsed_ms:8800,status:'running',public_process:{version:1,provider,question_id:4,trace_writing:'valid'}}});
    assert.equal(Object.fromEntries(live.fields).心迹,undefined);
  }
});
test('only bound API history can report excerpt counts',()=>{
  const info={history_messages:24,history_excerpted:10};
  assert.match(sample('api',info).evidence.join(''),/24 条历史消息，其中 10 条较早的长消息只带了摘录/);
  for(const n of [undefined,0,-1,25,'10',true])assert.doesNotMatch(sample('api',{...info,history_excerpted:n}).evidence.join(''),/摘录/);
  assert.doesNotMatch(sample('codex',info).evidence.join(''),/摘录/);
  assert.doesNotMatch(sample('api',info,{version_copy:true}).evidence.join(''),/摘录/);
});
test('API process shows only public counts, real gateway aliases, missing groups and scoped tool statuses',()=>{
  const r=sample('api',{images:4,history_messages:3,history_images:2,corrections:1,omitted_groups:2,
    tools:['denied','PRIVATE','completed'],context:['time','PRIVATE','relationship'],raw:'PRIVATE'},
    {generation:{elapsed_ms:0},api:{model:'[Pro按量]fixture-v1',usage:{total_tokens:0},usage_complete:false},reasoning:'PRIVATE'});
  const fields=Object.fromEntries(r.fields);
  assert.equal(r.evidence.length,5);assert.match(r.evidence[0],/4 张图片/);
  assert.equal(fields.模型,'[Pro按量]fixture-v1');assert.match(fields.用量,/0 Token/);assert.match(fields.耗时,/0 毫秒/);
  assert.match(fields.不确定性,/2 组历史图片未带入/);assert.match(fields.不确定性,/用量不完整/);
  assert.match(fields.来源,/关系设定 · 时间信息/);assert.equal(fields.工具轨迹,'1 · 已拒绝 → 2 · 结果未知 → 3 · 已完成');
  assert.doesNotMatch(JSON.stringify(r),/PRIVATE/);
});
test('Codex context belongs to the observed question only, without a session model fallback',()=>{
  const facts={model:'turn-only',transcript:true,images:0,elapsed_ms:2500,context_tokens:0,context_window:1000};
  const r=sample('codex',facts,{usage:{input_tokens:0,output_tokens:2}});
  const fields=Object.fromEntries(r.fields);
  assert.match(fields.当前任务,/录音提问/);assert.match(fields.耗时,/含排队/);
  assert.match(fields.上下文,/0 \/ 窗口 1,000/);assert.match(fields.工具轨迹,/没有 MCP 记录/);
  for(const [patch,extra] of [[{provider:'api'}],[{version:2}],[{question_id:3}],[{},{api_session:'b'}],
    [{},{generation_id:'codex-gen-5'}],[{},{source:'web_rewrite'}],[{},{branch_origin:{}}],[{},{version_copy:true}]]){
    const other=sample('codex',{...facts,...patch},extra);
    assert.doesNotMatch(JSON.stringify(other),/turn-only|录音提问|1,000|没有 MCP 记录/);
    assert.equal(Object.fromEntries(other.fields).工具轨迹,'未提供');
    assert.ok(other.evidence.length>=2&&other.evidence.length<=5);
  }
});
test('legacy and stale turns never claim a live outcome or unreported usage',()=>{
  const saved=sample('api',{},{source:'old',api:{model:'sk-PRIVATE'}});
  assert.equal(saved.model,'');assert.match(Object.fromEntries(saved.fields).用量,/服务未提供/);
  const stale=project({generation:{id:'codex-gen-5',canonical_message_id:5,model:'https://PRIVATE',status:'running'},
    provider:'codex',sid:'a',stale:true});
  assert.equal(stale.status,'等待同步');assert.doesNotMatch(JSON.stringify(stale),/PRIVATE|已完成/);
  assert.match(Object.fromEntries(stale.fields).不确定性,/待核实/);
});
test('technical view never assigns foreign usage, timing, or outcomes to another version',()=>{
  const old={api:{model:'old-model',usage:{total_tokens:999}},generation:{elapsed_ms:345},usage:{total_tokens:999}};
  for(const [raw,patch] of [[{question_id:5},{}],[{provider:'codex'},{}],[{},{api_session:'b'}],
    [{},{source:'web_rewrite',version_usage:null}],[{},{branch_origin:{}}],[{},{version_copy:true,version_usage:{total_tokens:999}}]]){
    const r=sample('api',raw,{...old,...patch});
    assert.doesNotMatch(JSON.stringify(r),/old-model|999|345|已完成/);
    assert.equal(r.evidence.length,2);
  }
  const empty=sample('api',{},{...old,version_usage:null});
  assert.match(Object.fromEntries(empty.fields).用量,/服务未提供/);
  const conflicting=sample('api',{},{api:{usage:{total_tokens:999,input_tokens:8,output_tokens:2}}});
  const fields=Object.fromEntries(conflicting.fields);
  assert.match(fields.用量,/输入 8 · 输出 2/);assert.doesNotMatch(fields.用量,/999/);
  assert.match(fields.不确定性,/待核对/);
});
test('empty terminal turns distinguish unknown dispatch from a confirmed stop in the queue',()=>{
  const turn={id:'api-gen-1',canonical_message_id:1,provider:'api',api_session:'a',terminal:true,
    assistant_message_id:null,public_process:{provider:'api',version:1,question_id:1,images:2,tools:[]}};
  const fields=patch=>Object.fromEntries(project({generation:{...turn,...patch},sid:'a',provider:'api'}).fields);
  const failed=fields({status:'failed',upstream_result_unknown:true});
  assert.match(failed.不确定性,/上游执行及计费待确认/);assert.match(failed.当前任务,/带图提问 · 未完成/);
  assert.equal(failed.用量,'未提供');
  assert.doesNotMatch(fields({status:'interrupted',upstream_result_unknown:false}).不确定性,/上游执行及计费/);
  const foreign=fields({status:'running',api_session:'b',model:'foreign'});
  assert.equal(foreign.模型,'未提供');assert.match(foreign.当前任务,/等待同步/);
});
test('cadence details are public categories scoped to the original, completed reply',()=>{
  for(const provider of ['api','codex']){
    const info={mode:'companion',prepared:true,sensing:'combined',scores:'private-raw-data'};
    const fields=(trace_info,patch={})=>Object.fromEntries(sample(provider,{trace_info},patch).fields);
    const full=fields(info,{thought_id:'a'.repeat(32)});
    assert.match(full.心迹,/已附/);
    assert.match(full.本轮心迹,/常伴.*随心声一起判断.*准备语气提示/);
    assert.equal(JSON.stringify(full).includes('private-raw-data'),false);
    const skip=sample(provider,{trace_writing:'skip',trace_info:{mode:'natural',prepared:false,sensing:'timeout',reason:'none'}});
    assert.match(Object.fromEntries(skip.fields).本轮心迹,/自然.*补判超时.*未添加/);
    assert.equal(fields(info,{version_copy:true}).本轮心迹,undefined);
    assert.equal(fields(info,{finish_reason:'failed'}).本轮心迹,undefined);
    assert.equal(fields({...info,mode:'not-a-setting'}).本轮心迹,undefined);
    assert.equal(fields({...info,prepared:1}).本轮心迹,undefined);
  }
});
