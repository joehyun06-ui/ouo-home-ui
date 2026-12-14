/* Local screen access only. Relay authentication is still required. */
((root,factory)=>{
  const value=factory();
  if(typeof module==='object'&&module.exports)module.exports=value;
  else {
    root.GuitingPrivacyCore=value;
    // Block first paint before any script can restore a remembered account.
    try{if(localStorage.getItem('guiting_device_privacy_v1'))document.documentElement.setAttribute('data-privacy-block','');}
    catch{document.documentElement.setAttribute('data-privacy-block','');}
  }
})(globalThis,()=>{
  'use strict';
  const utf8=new TextEncoder(),random=n=>crypto.getRandomValues(new Uint8Array(n));
  const encode=bytes=>btoa(String.fromCharCode(...new Uint8Array(bytes))).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');
  const decode=value=>Uint8Array.from(atob(value.replaceAll('-','+').replaceAll('_','/')),c=>c.charCodeAt(0));
  const ensure=value=>{if(!value)throw Error('verification_failed');};
  async function digest(pin,salt){
    ensure(/^[0-9]{6}$/.test(pin)&&salt.length===16);
    const key=await crypto.subtle.importKey('raw',utf8.encode(pin),'PBKDF2',false,['deriveBits']);
    return new Uint8Array(await crypto.subtle.deriveBits({name:'PBKDF2',salt,iterations:600000,hash:'SHA-256'},key,256));
  }
  async function enroll(pin){
    const salt=random(16);
    return {salt:encode(salt),hash:encode(await digest(pin,salt))};
  }
  async function match(pin,record){
    const expected=decode(record.hash),got=await digest(pin,decode(record.salt));
    let difference=expected.length^got.length;
    for(let i=0;i<got.length;i++)difference|=got[i]^expected[i];
    return difference===0;
  }
  function failed(count,now){
    const attempts=Math.min((count||0)+1,20);
    return {attempts,until:attempts<5?0:now+Math.min(300000,30000*2**(attempts-5))};
  }
  async function supported(){
    try{return !!(isSecureContext&&navigator.credentials&&window.AuthenticatorAttestationResponse?.prototype.getPublicKey&&
      window.AuthenticatorAttestationResponse.prototype.getAuthenticatorData&&await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable());}
    catch{return false;}
  }
  // WebAuthn ES256 returns a DER sequence. Web Crypto expects two fixed-width scalars.
  function rawSignature(buffer){
    const bytes=new Uint8Array(buffer),result=new Uint8Array(64);
    ensure(bytes[0]===48&&bytes[1]===bytes.length-2&&bytes.length<=72);
    let offset=2;
    for(const end of [32,64]){
      ensure(bytes[offset++]===2);
      const length=bytes[offset++];let scalar=bytes.slice(offset,offset+length);offset+=length;
      ensure(length>=1&&length<=33&&scalar.length===length&&scalar[0]<128);
      if(scalar[0]===0){ensure(scalar.length>1&&scalar[1]>=128);scalar=scalar.slice(1);}
      ensure(scalar.length<=32);result.set(scalar,end-scalar.length);
    }
    ensure(offset===bytes.length);return result;
  }
  async function checkContext(cred,type,challenge,rpId,origin,auth){
    ensure(cred?.type==='public-key'&&cred.rawId?.byteLength>0);
    const client=JSON.parse(new TextDecoder().decode(cred.response.clientDataJSON));
    ensure(client.type===type&&client.challenge===encode(challenge)&&client.origin===origin&&!client.crossOrigin);
    const data=new Uint8Array(auth),hash=await crypto.subtle.digest('SHA-256',utf8.encode(rpId));
    ensure(data.length>=37&&(data[32]&5)===5&&encode(data.slice(0,32))===encode(hash));
    return data;
  }
  async function register(){
    const challenge=random(32),id=location.hostname;
    const cred=await navigator.credentials.create({publicKey:{challenge,rp:{name:'归汀',id},
      user:{id:random(32),name:'归汀 · 本机解锁',displayName:'归汀 · 本机解锁'},
      pubKeyCredParams:[{type:'public-key',alg:-7}],timeout:60000,attestation:'none',
      authenticatorSelection:{authenticatorAttachment:'platform',residentKey:'discouraged',userVerification:'required'}}});
    ensure(cred?.response?.getPublicKeyAlgorithm()===-7);
    const data=await checkContext(cred,'webauthn.create',challenge,id,location.origin,cred.response.getAuthenticatorData());
    ensure((data[32]&64)===64&&data.length>55);
    const length=data[53]*256+data[54];
    ensure(length===cred.rawId.byteLength&&encode(data.slice(55,55+length))===encode(cred.rawId));
    const spki=cred.response.getPublicKey();
    await crypto.subtle.importKey('spki',spki,{name:'ECDSA',namedCurve:'P-256'},false,['verify']);
    return {id:encode(cred.rawId),key:encode(spki)};
  }
  async function verifyProof(cred,record,challenge,rpId,origin){
    ensure(encode(cred.rawId)===record.id);
    const data=await checkContext(cred,'webauthn.get',challenge,rpId,origin,cred.response.authenticatorData);
    const input=new Uint8Array(data.length+32);input.set(data);
    input.set(new Uint8Array(await crypto.subtle.digest('SHA-256',cred.response.clientDataJSON)),data.length);
    const key=await crypto.subtle.importKey('spki',decode(record.key),{name:'ECDSA',namedCurve:'P-256'},false,['verify']);
    ensure(await crypto.subtle.verify({name:'ECDSA',hash:'SHA-256'},key,rawSignature(cred.response.signature),input));
    return true;
  }
  async function verifyDevice(record){
    const challenge=random(32),rpId=location.hostname;
    const cred=await navigator.credentials.get({publicKey:{challenge,rpId,timeout:60000,userVerification:'required',
      allowCredentials:[{type:'public-key',id:decode(record.id),transports:['internal']}]}});
    return verifyProof(cred,record,challenge,rpId,location.origin);
  }
  function notification(mode,sensitive,text){
    const show=mode==='full'||(mode==='hide'&&!sensitive);
    return {title:'归汀',body:show&&typeof text==='string'&&text.trim()?text.trim():'你有一条新消息'};
  }
  return Object.freeze({enroll,match,failed,supported,register,verifyDevice,verifyProof,notification});
});
