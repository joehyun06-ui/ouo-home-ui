const {test}=require('node:test'),assert=require('node:assert/strict'),{analyze,MAX_AGE_MS}=require('./context-stages.js');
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
