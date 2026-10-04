const {test}=require('node:test');
const assert=require('node:assert/strict');
const create=require('./login-store.js');
const base='https://app.example/design-preview/relay';
const storage=()=>{const data=new Map();return {getItem:key=>data.get(key)??null,setItem:(key,value)=>data.set(key,value),removeItem:key=>data.delete(key)};};

test('verified device login survives a closed window but never crosses an API origin or prefix',()=>{
  const local=storage(),session=storage(),login=create(()=>local,()=>session);
  assert.deepEqual(login.remember(base,'verified-device-token'),{device:true,window:true});
  const next=create(()=>local,()=>storage());assert.equal(next.saved(base).token,'verified-device-token');
  assert.equal(next.saved('https://other.example/design-preview/relay'),null);
  assert.equal(next.saved('https://app.example/another-relay'),null);
});
test('legacy window login remains usable until authenticated migration and logout prevents resurrection',()=>{
  const local=storage(),session=storage(),login=create(()=>local,()=>session);
  session.setItem(login.keys.window,JSON.stringify({base,token:'legacy-token'}));
  assert.equal(login.saved(base).source,'window');assert.equal(local.getItem(login.keys.device),null);
  login.remember(base,'legacy-token');
  const other=storage();other.setItem(login.keys.window,session.getItem(login.keys.window));
  assert.deepEqual(login.forget(base,'legacy-token'),{device:true,window:true});
  assert.equal(create(()=>local,()=>other).saved(base),null);
  assert.equal(local.getItem(login.keys.device),null);assert.equal(session.getItem(login.keys.window),null);
});
test('a stale unauthorized response cannot delete a newly verified login',()=>{
  const local=storage(),session=storage(),login=create(()=>local,()=>session);
  login.remember(base,'new-token');login.forget(base,'old-token');
  assert.equal(login.saved(base).token,'new-token');assert.equal(login.changed(base,'old-token'),true);
  assert.equal(login.changed(base,'new-token'),false);
});
test('malformed, missing and unsupported device records cannot invent a login',()=>{
  const local=storage(),login=create(()=>local,()=>storage());
  for(const value of ['{',JSON.stringify({version:99,base,token:'x'}),JSON.stringify({version:1,base,token:''}),JSON.stringify({version:1,base,token:'x\r\ny'}),JSON.stringify({version:1,base,token:123})]){
    local.setItem(login.keys.device,value);assert.equal(login.saved(base),null);
  }
});
test('blocked device persistence is reported while the authenticated window stays usable',()=>{
  const local=storage(),session=storage();local.setItem=()=>{throw new Error('quota');};
  const login=create(()=>local,()=>session);assert.deepEqual(login.remember(base,'valid-token'),{device:false,window:true});
  assert.equal(login.saved(base).source,'window');
  const denied=create(()=>{throw new Error('denied');},()=>{throw new Error('denied');});
  assert.equal(denied.saved(base),null);assert.deepEqual(denied.remember(base,'valid-token'),{device:false,window:false});
});
test('storage access denial cannot report that a persistent login was removed',()=>{
  const local=storage(),session=storage(),login=create(()=>local,()=>session);
  login.remember(base,'valid-token');const read=local.getItem;local.getItem=()=>{throw new Error('locked');};
  assert.equal(login.forget(base,'valid-token').device,false);
  local.getItem=read;assert.equal(login.saved(base).token,'valid-token');
});
