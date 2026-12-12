const {test}=require('node:test');
const assert=require('node:assert/strict');
const {project}=require('./public-process.js');
function sample(provider, patch={}, extra={}){
  const public_process={version:1,provider,question_id:4,images:1,tools:[],...patch};
  const meta={api_session:'a',provider,source:provider+'_generation',reply_to:'4',
    generation_id:provider+'-gen-4',finish_reason:'completed',public_process,...extra};
  return project({message:{from:'ai',kind:'reply',text:'PRIVATE',meta},provider,sid:'a'});
}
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
