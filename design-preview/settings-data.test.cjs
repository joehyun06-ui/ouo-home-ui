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
