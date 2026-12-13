const {test}=require('node:test'),assert=require('node:assert/strict'),{analyze,MAX_AGE_MS}=require('./context-stages.js');
test('cache reads are a reported subset of input and never change rollover thresholds',()=>{
 const {cacheNote}=require('./context-stages.js');
 assert.match(cacheNote({input_tokens:10000,cached_input_tokens:8000}),/8,000 个 Token 来自缓存，已计入输入总数/);
 assert.match(cacheNote({input_tokens:12,cached_input_tokens:0}),/0 个 Token/);
 for(const count of [undefined,null,-1,'1',true,13,NaN,1.5])assert.equal(cacheNote({input_tokens:12,cached_input_tokens:count}),'');
 assert.equal(cacheNote({cached_input_tokens:10}),'');
 assert.deepEqual(read({...base(),usage:{input_tokens:12,cached_input_tokens:8}}),read(base()));
});
const now=Date.parse('2026-11-03T00:00:00Z'),base=()=>({ok:true,contract_version:1,api_session:'a',provider:'codex',usage:{},context_tokens:0,context_window:1000000,stale:false,observed_at:new Date(now).toISOString(),compaction:null}),read=v=>analyze(v,{id:'a',provider:v.provider,now});
test('exact 500K, 600K, 700K and 800K boundaries use current occupancy and confirmed capacity',()=>{
 for(const [used,stage]of [[0,'normal'],[499999,'normal'],[500000,'prepare'],[599999,'prepare'],[600000,'switch'],[700000,'fallback'],[800000,'emergency']]){const p=read({...base(),context_tokens:used,usage:{total_tokens:9999999}});assert.equal(p.stage,stage);assert.equal(p.remaining,Math.max(0,600000-used));}
});
test('missing, zero and small capacity never inherit a limit from a model name',()=>{
 for(const capacity of [null,0,200000,999999])assert.equal(read({...base(),context_window:capacity,model:'million-context-model'}).available,false);
 assert.equal(read({...base(),context_tokens:null}).available,false);
});
test('API usage and cumulative token totals never count as current context',()=>{const p=read({...base(),provider:'api',usage:{input_tokens:600000,total_tokens:9999999}});assert.equal(p.available,false);assert.equal(p.stage,null);});
test('stale, missing, future and old observations remove all actionable stages',()=>{
 for(const patch of [{stale:true},{stale:undefined},{observed_at:null},{observed_at:new Date(now-MAX_AGE_MS-1).toISOString()},{observed_at:new Date(now+30001).toISOString()}])assert.equal(read({...base(),context_tokens:700000,...patch}).available,false);
});
test('compacting, uncertain and over-capacity observations do not produce a current warning',()=>{for(const patch of [{compaction:{status:'compacting'}},{compaction:{status:'unknown'}},{context_tokens:1000001}])assert.equal(read({...base(),context_tokens:600000,...patch}).available,false);});
test('wrong roots, provider swaps, malformed counts and invalid timestamps reject before rendering',()=>{
 for(const patch of [{api_session:'other'},{contract_version:2},{usage:{input_tokens:-1}},{context_tokens:'600000'},{context_window:NaN},{stale:'false'},{observed_at:'bad'},{usage:[]}])assert.throws(()=>read({...base(),...patch}));
 assert.throws(()=>analyze(base(),{id:'a',provider:'api',now}));
});

test('priority advice is limited to confirmed 700K and 800K observations',()=>{
 const {priority}=require('./context-stages.js');
 for(const used of [0,500000,600000,699999])assert.equal(priority(read({...base(),context_tokens:used})),null);
 for(const [used,stage]of [[700000,'fallback'],[799999,'fallback'],[800000,'emergency'],[1000000,'emergency']])assert.equal(priority(read({...base(),context_tokens:used})).stage,stage);
 for(const patch of [{stale:true},{context_window:200000},{context_tokens:null},{compaction:{status:'unknown'}}])assert.equal(priority(read({...base(),context_tokens:800000,...patch})),null);
});
test('unconfirmed original creation takes priority over busy and draft advice',()=>{
 const {priority}=require('./context-stages.js'),p=priority(read({...base(),context_tokens:700000}),{pending:true,busy:true,hasDraft:true,armed:true});
 assert.equal(p.action,'continuation');assert.equal(p.label,'核对原建窗请求');assert.match(p.detail,/原请求/);
});
test('active or unconfirmed reply advice directs to read-only context without discarding work',()=>{
 const {priority}=require('./context-stages.js'),p=priority(read({...base(),context_tokens:800000}),{busy:true,hasDraft:true});
 assert.equal(p.action,'budget');assert.match(p.detail,/保留当前内容/);assert.match(p.headline,/不作为日常目标/);
});
test('saved input and approval advice never claim creation, delivery or inherited memory',()=>{
 const {priority}=require('./context-stages.js'),plan=read({...base(),context_tokens:700000});
 assert.match(priority(plan,{hasDraft:true,armed:true}).detail,/草稿已保留/);
 assert.match(priority(plan,{armed:true}).detail,/须重新核对/);
 assert.match(priority(plan).detail,/不会创建新窗或发送/);
});

test('a selected message version offers only its own context, not a different source packet',()=>{const {priority}=require('./context-stages.js'),p=priority(read({...base(),context_tokens:700000}),{viewingVersion:true,pending:true});assert.equal(p.action,'budget');assert.equal(p.label,'查看当前版本');assert.match(p.detail,/这个版本/);});
