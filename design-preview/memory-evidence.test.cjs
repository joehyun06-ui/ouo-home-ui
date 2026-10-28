const test=require('node:test'),assert=require('node:assert/strict');
const {normalize}=require('./memory-evidence.js');
const baseline={schema:'guitting-memory-retrieval-ui-v1',mode:'server_readonly',ready_for_live_frontend:true,api_session:'s1',views:[{case:'latest',retrieval_status:'found',answer:'Friday at 16:30',as_of:'2026-10-24',source_ids:['synthetic-source']}]};
test('accept bound read-only source evidence',()=>assert.equal(normalize(baseline,'s1')[0].sources[0],'synthetic-source'));
test('reject different conversation',()=>assert.throws(()=>normalize(baseline,'s2')));
test('reject local fixture disguised as server',()=>assert.throws(()=>normalize({...baseline,mode:'offline_mock'},'s1')));
test('reject missing server verification',()=>assert.throws(()=>normalize({...baseline,ready_for_live_frontend:false},'s1')));
test('reject unsupported status',()=>assert.throws(()=>normalize({...baseline,views:[{...baseline.views[0],retrieval_status:'invented'}]},'s1')));
test('reject ungrounded found answer',()=>assert.throws(()=>normalize({...baseline,views:[{...baseline.views[0],source_ids:[]}]},'s1')));
test('reject evidence inserted into not-found record',()=>assert.throws(()=>normalize({...baseline,views:[{...baseline.views[0],retrieval_status:'not_found'}]},'s1')));
test('reject oversized answer',()=>assert.throws(()=>normalize({...baseline,views:[{...baseline.views[0],answer:'x'.repeat(4001)}]},'s1')));
test('reject absent session',()=>assert.throws(()=>normalize({...baseline,api_session:undefined},'s1')));
test('ignore untrusted markup by retaining literal text',()=>assert.equal(normalize({...baseline,views:[{...baseline.views[0],answer:'<img src=x onerror=alert(1)>'}]},'s1')[0].answer,'<img src=x onerror=alert(1)>'));
test('conflict always abstains even when malicious answer present',()=>assert.equal(normalize({...baseline,views:[{...baseline.views[0],retrieval_status:'conflict_abstain',answer:'Pick source A'}]},'s1')[0].answer,'证据不足，暂不作答'));
test('reject more than 50 items',()=>assert.throws(()=>normalize({...baseline,views:Array(51).fill(baseline.views[0])},'s1')));

test('reject impossible date',()=>assert.throws(()=>normalize({...baseline,views:[{...baseline.views[0],as_of:'2026-02-31'}]},'s1')));
