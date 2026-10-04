/* Device-owned login, never a bundled key or an authentication bypass.
   Call remember only after server authentication or recovery of that account's
   previously authenticated offline cache. API origin/prefix must match exactly. */
((root,factory)=>{
  if(typeof module==='object'&&module.exports)module.exports=factory;
  else root.GuitingLogin=factory(()=>root.localStorage,()=>root.sessionStorage);
})(globalThis,(getLocal,getSession)=>{
  'use strict';
  const DEVICE='guiting_preview_device_login_v1',WINDOW='guiting_preview_login_v1',BLOCKED='guiting_preview_login_forgotten_v1';
  function read(get,key){try{return JSON.parse(get().getItem(key)||'null');}catch{return null;}}
  function valid(value,base,legacy=false){return !!value&&value.base===base&&(legacy||value.version===1)&&typeof value.token==='string'&&value.token.length>0&&value.token.length<=8192&&!/[\r\n\0]/.test(value.token);}
  function write(get,key,value){try{const json=JSON.stringify(value);get().setItem(key,json);return get().getItem(key)===json;}catch{return false;}}
  function remove(get,key){try{get().removeItem(key);return get().getItem(key)===null;}catch{return false;}}
  function saved(base){
    const device=read(getLocal,DEVICE);
    if(valid(device,base))return {base,token:device.token,source:'device'};
    // Logout in another window must also invalidate pre-upgrade window records.
    if(read(getLocal,BLOCKED)?.base===base)return null;
    const previous=read(getSession,WINDOW);
    return valid(previous,base,true)?{base,token:previous.token,source:'window'}:null;
  }
  function remember(base,token){
    const value={version:1,base,token};if(!valid(value,base))return {device:false,window:false};
    const window=write(getSession,WINDOW,{base,token}),device=write(getLocal,DEVICE,value);
    if(device)remove(getLocal,BLOCKED);
    return {device,window};
  }
  function forget(base,token){
    // A late 401 from an old connection may not erase a newer login.
    const device=read(getLocal,DEVICE),previous=read(getSession,WINDOW);
    let readable=true;try{getLocal().getItem(DEVICE);}catch{readable=false;}
    const match=value=>value?.base===base&&value.token===token;
    const ownsDevice=match(device),ownsWindow=match(previous);
    const window=!ownsWindow||remove(getSession,WINDOW);
    const removed=readable&&(!ownsDevice||remove(getLocal,DEVICE));
    if(ownsDevice||(!valid(device,base)&&ownsWindow))write(getLocal,BLOCKED,{base});
    return {device:removed,window};
  }
  function changed(base,token){const current=saved(base);return !current||current.token!==token;}
  return Object.freeze({saved,remember,forget,changed,keys:Object.freeze({device:DEVICE,window:WINDOW,blocked:BLOCKED})});
});
