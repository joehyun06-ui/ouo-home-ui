const {test}=require('node:test');const assert=require('node:assert/strict');
const settings=require('./settings-data.js'),usage=require('./usage-data.js');
test('actual request counts support Chat/Responses/Codex, zero, absent fields and no double counting',()=>{
 const m={from:'ai',kind:'reply',meta:{api:{usage:{prompt_tokens:100,completion_tokens:40,total_tokens:140,prompt_tokens_details:{cached_tokens:60},completion_tokens_details:{reasoning_tokens:20}}}}};
 assert.equal(usage.messageUsage(m),'140 Token · 输入 100 · 输出 40 · 含缓存 60 · 含推理 20');
 assert.equal(usage.messageUsage({...m,meta:{usage:{input_tokens:0,output_tokens:0,total_tokens:0}}}),'0 Token · 输入 0 · 输出 0');
 assert.equal(usage.messageUsage({...m,meta:{usage:{inputTokens:9,outputTokens:3,totalTokens:12}}}),'12 Token · 输入 9 · 输出 3');
 assert.equal(usage.messageUsage({...m,meta:{usage:{total_tokens:'42',input_tokens:-1}}}),'Token · 服务未提供');
 assert.equal(usage.messageUsage({...m,meta:{branch_origin:{},usage:{total_tokens:42}}}),'历史副本 · 未产生新用量');
});
test('weekly label follows server duration, not primary/secondary ordering or inferred tokens',()=>{
 assert.deepEqual(usage.windows({rate_limits:[{limit_id:'codex',windows:[{window:'primary',window_duration_mins:10080,used_percent:20,resets_at:1900000000},{window:'secondary',window_duration_mins:300,used_percent:0}]}]}).map(r=>[r.label,r.used]),[['每周额度',20],['5 小时额度',0]]);
 assert.equal(usage.windows({rate_limits:[{used_percent:12,window_duration_mins:60}]})[0].label,'1 小时额度');assert.deepEqual(usage.windows({rate_limits:[{used_percent:NaN},{used_percent:101},{used_percent:'12'}]}),[]);
});
test('an explicitly unavailable selected version or API source never borrows another record',()=>{
 const old={total_tokens:999};
 for(const version_usage of [null,0,[],{}]){
  const m={from:'ai',meta:{version_usage,api:{usage:old},usage:old}};
  assert.equal(usage.messageUsage(m),'Token · 服务未提供');
  assert.equal(usage.messageUsageInfo(m).source,'version');
 }
 assert.equal(usage.messageUsage({from:'ai',meta:{api:{usage:null},usage:old}}),'Token · 服务未提供');
});
test('conflicting aliases are unavailable while equal aliases preserve real zero',()=>{
 const m={from:'ai',meta:{usage:{prompt_tokens:100,input_tokens:200,completion_tokens:40}}};
 const info=usage.messageUsageInfo(m);
 assert.equal(info.metrics.input,null);assert.equal(info.metrics.output,40);
 assert.match(info.text,/待核对/);assert.doesNotMatch(info.text,/输入 100|输入 200/);
 assert.equal(usage.messageUsage({from:'ai',meta:{usage:{prompt_tokens:0,input_tokens:0,completion_tokens:0,total_tokens:0}}}),'0 Token · 输入 0 · 输出 0');
});
test('inconsistent total, cache and reasoning counts cannot appear as normal statistics',()=>{
 const info=usage.messageUsageInfo({from:'ai',meta:{api:{usage:{prompt_tokens:100,completion_tokens:40,total_tokens:999,prompt_tokens_details:{cached_tokens:101},completion_tokens_details:{reasoning_tokens:41}}}}});
 assert.equal(info.metrics.total,null);assert.equal(info.metrics.cached,null);assert.equal(info.metrics.reasoning,null);
 assert.match(info.text,/输入 100 · 输出 40/);assert.match(info.text,/待核对/);
 assert.doesNotMatch(info.text,/999|101|41/);
});
test('valid partial counts remain exact, do not fabricate totals, and leave raw metadata untouched',()=>{
 const m={from:'ai',meta:{api:{usage:{prompt_tokens:7,completion_tokens:3,prompt_tokens_details:{cached_tokens:0}}}}};
 const before=JSON.stringify(m);const info=usage.messageUsageInfo(m);
 assert.equal(info.text,'输入 7 · 输出 3 · 含缓存 0');assert.equal(info.metrics.total,null);
 assert.match(info.title,/来源：此消息保存的 API 用量，可包含多次上游请求/);assert.equal(JSON.stringify(m),before);
});
test('incomplete flags and source labels belong to the selected usage record',()=>{
 const api={usage:{total_tokens:999},usage_complete:false};
 const m={from:'ai',meta:{version_copy:true,version_usage:{inputTokens:9,outputTokens:3,totalTokens:12},api}};
 const info=usage.messageUsageInfo(m);assert.equal(info.source,'version');assert.match(info.title,/消息版本/);
 assert.equal(info.text,'12 Token · 输入 9 · 输出 3');
 assert.match(usage.messageUsage({from:'ai',meta:{api}}),/用量未完整返回/);
});
test('unsafe counts and invalid aliases cannot fall back to a plausible contradictory value',()=>{
 const info=usage.messageUsageInfo({from:'ai',meta:{usage:{prompt_tokens:'100',input_tokens:100,completion_tokens:2,total_tokens:Number.MAX_SAFE_INTEGER+1}}});
 assert.equal(info.metrics.input,null);assert.equal(info.metrics.total,null);assert.equal(info.metrics.output,2);
 assert.match(info.text,/待核对/);assert.doesNotMatch(info.text,/输入 100/);
});
test('official MCP drafts export env references and reject credentials, incompatible fields and legacy SSE',()=>{
 const p=settings.plugin({name:'阅读',id:'test',transport:'streamable-http',url:'https://example.com/mcp',options:{bearer_token_env_var:'READ_KEY',env_http_headers:{'X-Account':'READ_ACCOUNT'},tool_timeout_sec:60,disabled_tools:['delete']}});
 assert.match(settings.toml([p]),/bearer_token_env_var = "READ_KEY"/);assert.match(settings.toml([p]),/\[mcp_servers.plugin_test.env_http_headers\]/);
 assert.throws(()=>settings.plugin({...p,options:{http_headers:{Authorization:'private'}}}),/暂不支持字段/);
 assert.throws(()=>settings.plugin({...p,url:'https://example.com/mcp?token=private'}),/不能包含/);
 assert.throws(()=>settings.toml([{...p,transport:'sse'}]),/SSE/);
 const local=settings.plugin({name:'本机',id:'stdio',transport:'stdio',command:'npx',args:['-y','some-package'],options:{env_vars:['APP_KEY'],cwd:'/srv/mcp'}});assert.match(settings.toml([local]),/command = "npx"/);assert.throws(()=>settings.plugin({...local,options:{bearer_token_env_var:'A'}}),/暂不支持/);
});
test('memory drafts validate independently and carry no secret values',()=>{
 assert.equal(settings.memory({name:'记忆',url:'https://example.com/memory',kind:'mcp',authEnv:'MEMORY_KEY',enabled:false}).enabled,false);
 assert.throws(()=>settings.memory({name:'记忆',url:'https://user:pass@example.com',kind:'http'}),/不能包含/);
 assert.throws(()=>settings.memory({name:'记忆',url:'https://example.com',kind:'http',authEnv:'secret-key-value'}),/环境变量/);
});
test('reviewed MCP policies round trip and cannot silently lose limits on export',()=>{
 const rule={name:'lookup',action:'read',digest:'a'.repeat(64),enabled:true};
 const p={name:'阅读',id:'reviewed',transport:'streamable-http',url:'https://example.com/mcp',permissions:{blocked:['write','delete','other'],tools:[rule]}};
 const checked=settings.plugin(p);
 assert.deepEqual(checked.permissions,p.permissions);assert.notEqual(checked.permissions.tools[0],rule);
 assert.throws(()=>settings.toml([p]),/权限/);
 for(const change of [{digest:'short'},{name:'\ntest'},{enabled:1},{action:'admin'},{auth:'secret'}]){
   assert.throws(()=>settings.plugin({...p,permissions:{blocked:[],tools:[{...rule,...change}]}}),/权限/);
 }
 for(const permissions of [null,{blocked:['read','read'],tools:[]},{blocked:[],tools:[rule,rule]}]){
   assert.throws(()=>settings.plugin({...p,permissions}),/权限/);
 }
});
test('MCP drafts reject literal credentials in names, commands and arguments',()=>{
 const p={name:'文字统计',id:'local',transport:'stdio',command:'guiting-text',args:[]};
 for(const change of [{args:['--token','synthetic']},{command:'service --password=fixture'},{args:['Bearer synthetic']},{name:'api_key=synthetic'}]){
   assert.throws(()=>settings.plugin({...p,...change}),/密钥/);
 }
});
