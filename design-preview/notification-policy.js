/* Shared by the page and the service worker. No login secrets, PIN material,
   conversation titles or message contents are persisted in this store. */
((root,factory)=>{
  const policy=factory();
  if(typeof module==='object'&&module.exports)module.exports=policy;
  else root.GuitingNoticePolicy=policy;
})(globalThis,()=>{
  'use strict';
  const generic='你有一条新消息';
  function transfer(write,value){
    return new Promise((resolve,reject)=>{
      const open=indexedDB.open('guiting_notification_policy_v1',1);
      open.onupgradeneeded=()=>open.result.createObjectStore('device');
      open.onerror=open.onblocked=()=>reject(Error('unavailable'));
      open.onsuccess=()=>{
        const db=open.result;
        try{
          const tx=db.transaction('device',write?'readwrite':'readonly'),store=tx.objectStore('device');
          const req=write?store.put(value,'preview'):store.get('preview');
          tx.oncomplete=()=>resolve(req.result);tx.onabort=tx.onerror=()=>reject(Error('storage'));
        }catch(error){reject(error);}finally{db.close();}
      };
    });
  }
  function preview(policy,payload){
    if(!policy?.enabled||payload?.version!==1||typeof payload.session!=='string'||!payload.session||
       typeof payload.body!=='string'||!payload.body.trim())return generic;
    if(policy.mode==='full'||policy.mode==='hide'&&Array.isArray(policy.ordinary)&&policy.ordinary.includes(payload.session))return payload.body;
    return generic;
  }
  return Object.freeze({preview,read:()=>transfer(false),write:value=>transfer(true,value)});
});
