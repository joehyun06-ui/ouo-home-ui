const {test}=require('node:test'),assert=require('node:assert/strict');
const {normalize}=require('./continuation-links.js'),{create}=require('./chat-client.js');
const link={source_id:'a',source_version_id:'alt',target_id:'b',provider:'api',created_at:'2026-10-30T00:00:00Z'};
const report=(relations=[link])=>({ok:true,contract_version:1,api_session:'a',supported:true,partial:false,relations});
test('confirmed links normalize in either direction without guessing titles or sharing mutable values',()=>{
  const raw=report();const value=normalize(raw,'a','api');value.relations[0].source_id='changed';assert.equal(raw.relations[0].source_id,'a');
  assert.equal(normalize({...raw,api_session:'b'},'b','api').relations[0].source_id,'a');
  assert.equal(normalize(report([{...link,provider:'codex'}]),'a','codex').relations[0].provider,'codex');
  assert.equal(normalize(report([{...link,source_version_id:null}]),'a','api').relations[0].source_version_id,null);
});
test('mixed scope, modes, invalid provenance and duplicate targets reject the entire snapshot',()=>{
  for(const change of [{source_id:'foreign'},{provider:'codex'},{target_id:'a'},{source_version_id:'b'},{created_at:'invalid'},{source_id:'a\n'}])assert.throws(()=>normalize(report([{...link,...change}]),'a','api'));
  assert.throws(()=>normalize(report([link,link]),'a','api'));assert.throws(()=>normalize({...report(),api_session:'other'},'a','api'));assert.throws(()=>normalize({...report(),partial:null},'a','api'));
});
test('unsupported and bounded snapshots stay distinct from no confirmed relations',()=>{
  assert.equal(normalize({...report([]),supported:false},'a','api').supported,false);
  assert.throws(()=>normalize({...report(),supported:false},'a','api'));
  assert.equal(normalize({...report([]),partial:true},'a','api').partial,true);
});
function fixture({handler=()=>{},save}={}){
  const calls=[],sessions=[{id:'a',provider:'api'},{id:'alt',provider:'api'},{id:'b',provider:'api'},{id:'c',provider:'codex'}],versions=[{root_id:'a',version_id:'alt',parent_id:'a',mode:'regenerate',point_key:1,prompt_key:1,message_id:1}];
  const storage={async load(){return null;},async save(v){if(save)return save(v);this.value=structuredClone(v);}};
  const api={openStream(){return {close(){},addEventListener(){}};},async request(path,options={}){calls.push({path,options});const data=await handler(path,options)??(path==='/app/provider/capabilities'?{contract_version:1,web_sessions:{provider_immutable:true,providers:{api:{message_versions:true},codex:{}}}}:path==='/app/sessions'?{sessions,active_session:'b'}:path==='/app/conversation-versions'?{ok:true,versions,selections:[]}:path.endsWith('/version-selection')?{ok:true,root_id:'a',version_id:JSON.parse(options.body).version_id}:{messages:[]});return {ok:true,json:async()=>data};}};
  const client=create({api,storage});return {client,calls,storage};
}
test('related navigation restores the exact original version and preserves independent source and target drafts',async()=>{
  const f=fixture();try{await f.client.start();f.client.state.status='online';f.client.draft('target draft');await f.client.select('alt',{exact:true});f.client.draft('original version draft');await f.client.select('b');
    await f.client.selectRelated('a','alt','api');assert.equal(f.client.state.active,'alt');assert.equal(f.client.view().draft,'original version draft');assert.equal(f.client.selectedVersion('a'),'alt');assert.equal(f.client.view('b').draft,'target draft');
    await f.client.selectRelated('b',null,'api');assert.equal(f.client.view().draft,'target draft');assert.equal(f.calls.some(c=>c.path==='/app/send'||c.path.endsWith('/continuation')),false);
  }finally{await f.client.close();}
});
test('stale navigation cannot move a newly selected conversation or overwrite its draft',async()=>{
  let release,block=false;const f=fixture({handler:path=>path==='/app/sessions'&&block?new Promise(r=>release=r):undefined});
  try{await f.client.start();f.client.state.status='online';f.client.draft('B draft');block=true;const action=f.client.selectRelated('a','alt','api');const rejection=assert.rejects(action,/related_changed/);await new Promise(r=>setImmediate(r));await f.client.select('c');f.client.draft('C draft');
    release({sessions:[{id:'a',provider:'api'},{id:'alt',provider:'api'},{id:'b',provider:'api'},{id:'c',provider:'codex'}],active_session:'b'});await rejection;assert.equal(f.client.state.active,'c');assert.equal(f.client.view().draft,'C draft');
  }finally{await f.client.close();}
});
test('missing, foreign and cross-provider versions cannot be used as related navigation',async()=>{
  const f=fixture();try{await f.client.start();f.client.state.status='online';for(const [root,version,mode]of [['a','b','api'],['a','alt','codex'],['missing',null,'api'],['alt','alt','api']]){await assert.rejects(f.client.selectRelated(root,version,mode),/related_missing/);assert.equal(f.client.state.active,'b');}}
  finally{await f.client.close();}
});
test('a draft save failure blocks a related jump',async()=>{
  let fail=false;const f=fixture({save:async()=>{if(fail)throw Error('disk');}});try{await f.client.start();f.client.state.status='online';f.client.draft('keep this');fail=true;
    await assert.rejects(f.client.selectRelated('a','alt','api'),/related_storage/);assert.equal(f.client.state.active,'b');assert.equal(f.client.view().draft,'keep this');
  }finally{await f.client.close();}
});
