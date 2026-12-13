const {test}=require('node:test');
const assert=require('node:assert/strict');
const {normalize,review,preview,receipt}=require('./branch-map.js');
const owner={provider:'api',id:'v',root:'b'};
const a={id:'a',root_id:'a',parent_id:null,title:'书店',kind:'main',point:null};
const b={id:'b',root_id:'b',parent_id:'a',title:'新分支',kind:'branch',point:{role:'assistant',message_id:4}};
const v={id:'v',root_id:'b',parent_id:'b',title:'另一个回答',kind:'regenerate',point:null};
const map={ok:true,contract_version:1,provider:'api',api_session:'v',partial:false,nodes:[a,b,v]};
const current={recent:'已有',agreements:'',project:'甲\n乙\n丙'};
const result={ok:true,contract_version:1,provider:'api',target:v,source:a,source_revision:0,target_revision:1,
  current,suggestions:null,excerpts:[{text:'摘录',truncated:false,message_id:2,role:'user'}],proof:'3'.repeat(64)};

test('scope main, fork, message alternative and an unconfirmed first node',()=>{
  assert.equal(normalize(map,owner).nodes.get('v').depth,2);
  const tree=normalize({...map,partial:true,nodes:[{...a,kind:'unknown'},b,v]},owner);
  assert.equal(tree.nodes.get('a').kind,'unknown');
  assert.equal(tree.partial,true);
});
test('refuse broken ancestry, mismatched session, root, provider and invalid message IDs',()=>{
  for(const nodes of [[],[a,b],[b,v],[a,v,b],[a,b,b,v],[a,b,{...v,root_id:'a'}],[a,{...b,root_id:'a'},v],
    [a,{...b,point:{role:'user',message_id:0}},v],[a,{...b,kind:'toString'},v],[{...a,id:'../a'},b,v]])
    assert.throws(()=>normalize({...map,nodes},owner));
  for(const changes of [{id:'a'},{root:'a'},{provider:'codex'}])assert.throws(()=>normalize(map,{...owner,...changes}));
});
test('reject mixed-up preview, hidden field or duplicate excerpt',()=>{
  assert.equal(review(result,'api',a,v),result);
  for(const changes of [{target:b},{source:v},{source:{...a,title:'改名'}},{proof:''},{source_revision:-1},
    {current:{...current,identity:'不应返回'}},{excerpts:[...result.excerpts,...result.excerpts]},
    {excerpts:[{...result.excerpts[0],text:'文'.repeat(601)}]}])
    assert.throws(()=>review({...result,...changes},'api',a,v));
  assert.throws(()=>review({...result,source:b,source_revision:1,suggestions:current},'api',b,v));
});
test('preview keeps existing notes and counts Unicode code points',()=>{
  assert.equal(preview(current,{}).ready,false);
  assert.equal(preview(current,{project:'乙\n丙'}).ready,false);
  assert.equal(preview(current,{project:'新增',agreements:' '}).ready,false);
  assert.equal(preview(current,{recent:'🪶'.repeat(997)}).ready,true);
  assert.equal(preview(current,{recent:'🪶'.repeat(998)}).ready,false);
  assert.throws(()=>preview(current,{tone:'不允许'}));
  const plan=preview(current,{recent:' 摘录 ',agreements:'仅此窗'});
  assert.equal(plan.ready,true);
  assert.deepEqual(plan.entries,{recent:'摘录',agreements:'仅此窗'});
  assert.deepEqual(plan.after,{recent:'已有\n摘录',agreements:'仅此窗'});
});
test('success is scoped to this proof, root, revision and exact selected fields',()=>{
  const ok={ok:true,contract_version:1,proof:result.proof,target_id:'v',root_id:'b',source_id:'a',revision:2,applied:['recent']};
  receipt(ok,result,{recent:'文本'});
  for(const changes of [{revision:1},{proof:'different'},{root_id:'v'},{source_id:'v'},{applied:[]},{applied:['recent','tone']}])
    assert.throws(()=>receipt({...ok,...changes},result,{recent:'文本'}));
});
