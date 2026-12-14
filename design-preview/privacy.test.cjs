const {test}=require('node:test'),assert=require('node:assert/strict');
const core=require('./privacy-core'),policy=require('./notification-policy');
const {create}=require('./chat-client');
test('PIN verifier uses random salts and rejects a different PIN',async()=>{
  const a=await core.enroll('087654'),b=await core.enroll('087654');
  assert.notEqual(a.hash,b.hash);assert.notEqual(a.salt,b.salt);
  assert.ok(await core.match('087654',a));assert.equal(await core.match('087653',a),false);
  await assert.rejects(core.enroll('01234'));
});
test('failed PIN attempts enforce increasing lockout intervals',()=>{
  assert.equal(core.failed(3,1).until,0);assert.equal(core.failed(4,1).until,30001);
  assert.equal(core.failed(5,1).until,60001);assert.equal(core.failed(15,1).until,300001);
});
test('WebAuthn assertion requires the right origin, RP, UV and signature',async()=>{
  const bytes=n=>crypto.getRandomValues(new Uint8Array(n)),challenge=bytes(32),id=bytes(16),rp='localhost';
  const b64=x=>Buffer.from(x).toString('base64url');
  const key=await crypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},true,['sign','verify']);
  const record={key:b64(await crypto.subtle.exportKey('spki',key.publicKey)),id:b64(id)};
  const data=Buffer.alloc(37);data.set(new Uint8Array(await crypto.subtle.digest('SHA-256',Buffer.from(rp))));data[32]=5;
  const origin='http://localhost:4100';
  const client=Buffer.from(JSON.stringify({type:'webauthn.get',origin,challenge:b64(challenge)}));
  const response={authenticatorData:data,clientDataJSON:client};
  const cred={rawId:id,type:'public-key',response};
  const sign=async()=>{
    const input=Buffer.concat([data,Buffer.from(await crypto.subtle.digest('SHA-256',client))]);
    const raw=Buffer.from(await crypto.subtle.sign({name:'ECDSA',hash:'SHA-256'},key.privateKey,input));
    const scalar=s=>{while(s[0]===0)s=s.slice(1);const v=s[0]>=128?[0,...s]:[...s];return [2,v.length,...v];};
    const values=[...scalar(raw.slice(0,32)),...scalar(raw.slice(32))];
    response.signature=Buffer.from([48,values.length,...values]);
  };
  await sign();
  const verify=(nonce=challenge,domain=rp,base=origin)=>core.verifyProof(cred,record,nonce,domain,base);
  assert.ok(await verify());await assert.rejects(verify(bytes(32)));
  await assert.rejects(verify(challenge,'other.invalid'));
  await assert.rejects(verify(challenge,rp,'http://localhost:4200'));
  response.signature[10]^=1;await assert.rejects(verify());
  data[32]=1;await sign();await assert.rejects(verify());
});
test('lock-screen preview fails closed for stale, unbound or unknown sessions',()=>{
  const message={version:1,session:'ordinary',body:'今天一起看海吗？'},generic='你有一条新消息';
  const cfg={enabled:true,mode:'hide',ordinary:['ordinary']};
  assert.equal(policy.preview(cfg,message),message.body);
  assert.equal(policy.preview(cfg,{...message,session:'private'}),generic);
  assert.equal(policy.preview(cfg,{...message,session:'unknown'}),generic);
  for(const state of [undefined,{...cfg,enabled:false},{...cfg,mode:'minimal'},{...cfg,mode:'oops'}])
    assert.equal(policy.preview(state,message),generic);
  assert.equal(policy.preview({...cfg,mode:'full'},{...message,session:'private'}),message.body);
  assert.equal(policy.preview({...cfg,mode:'full'},{body:'legacy text'}),generic);
});
test('a private version family is excluded from title and content search, including offline',async()=>{
  const entries=[['a','藏书阁'],['v','副本'],['b','晚风']];
  const state={version:1,active:'a',sessions:entries.map(([id,title])=>({id,title,provider:'api'})),
    rooms:entries.map(([sid],i)=>[sid,{loaded:true,messages:[{id:i+1,from:'ai',kind:'reply',text:'风来过',meta:{api_session:sid}}]}])};
  const client=create({api:{},storage:{load:async()=>state},isSensitive:id=>client.privacyFamily(id).includes('a')});
  try{
    await client.start({offline:true});client.state.versions=[{root_id:'a',version_id:'v'}];
    assert.equal(client.searchMessages('藏书阁').length,0);assert.equal(client.searchMessages('副本').length,0);
    assert.deepEqual(client.searchMessages('风来过').map(x=>x.sessionId),['b']);
  }finally{await client.close();}
});
