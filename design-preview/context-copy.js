/* User-reviewed settings copy, separate from creation and message delivery. */
((root,factory)=>{const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.GuitingContextCopy=api;})(globalThis,()=>{
  'use strict';
  const original={user_name:80,assistant_name:80,relationship:500,tone:500,avoid:500,mode:80,recent:1000,project:1000,agreements:1000,timezone:80};
  const limits={...original,identity:400,unresolved:600,short_term:300};
  const extension={identity:'',unresolved:'',short_term:'',short_term_until:'',capsule_enabled:true};
  const switches=['state_enabled','relationship_enabled','time_enabled'];
  const legacy=[...Object.keys(original),...switches],keys=[...legacy,...Object.keys(extension)];
  const persona={identity:'核心身份',user_name:'我的称呼',assistant_name:'晏川的称呼',relationship:'关系设定',tone:'语气偏好',avoid:'避免的表达'};
  const state={mode:'聊天模式',recent:'最近的事',project:'项目进度',unresolved:'未解决问题',short_term:'短期状态',agreements:'本窗约定'};
  const id=v=>typeof v==='string'&&v.length>0&&v.length<=160&&!/[\r\n\0]/.test(v);
  const revision=v=>Number.isSafeInteger(v)&&v>=0;
  const textOK=(v,limit)=>typeof v==='string'&&[...v].length<=limit&&
    ![...v].some(c=>c.codePointAt(0)<32&&!['\n','\t'].includes(c)||c.codePointAt(0)>=0xd800&&c.codePointAt(0)<=0xdfff);
  function config(value){
    if(!value||typeof value!=='object'||Array.isArray(value))throw Error('context_invalid');
    const shape=Object.hasOwn(value,'capsule_enabled')?keys:legacy;
    if(Object.keys(value).length!==shape.length||shape.some(k=>!Object.hasOwn(value,k)))throw Error('context_invalid');
    const c={...extension,...value};
    for(const [key,limit]of Object.entries(limits))if(!textOK(c[key],limit))throw Error('context_invalid');
    if([...switches,'capsule_enabled'].some(k=>typeof c[k]!=='boolean'))throw Error('context_invalid');
    const end=c.short_term_until;
    if(end!==''&&(!c.short_term.trim()||typeof end!=='string'||end.length!==24||end.startsWith('0000')||
       !Number.isFinite(Date.parse(end))||new Date(end).toISOString()!==end))throw Error('context_invalid');
    return Object.fromEntries(shape.map(k=>[k,value[k]]));
  }
  const expand=value=>({...extension,...config(value)});
  const equal=(a,b)=>keys.every(k=>(a[k]??extension[k])===(b[k]??extension[k]));
  function isDefault(value){
    const c=expand(value);
    return Object.keys(limits).every(k=>c[k]==='')&&switches.every(k=>c[k])&&c.capsule_enabled;
  }
  function payload(value,root){
    if(!id(root)||value?.ok!==true||value.contract_version!==1||value.root_id!==root||!revision(value.revision)||
       value.capsule_version!==undefined&&value.capsule_version!==1)throw Error('context_invalid');
    const clean=config(value.config);
    if(value.sleep_enabled!==undefined&&typeof value.sleep_enabled!=='boolean')throw Error('context_invalid');
    if(value.revision===0&&(!isDefault(clean)||value.sleep_enabled===false))throw Error('context_invalid');
    return {revision:value.revision,config:clean,...(value.sleep_enabled===undefined?{}:{sleep_enabled:value.sleep_enabled})};
  }
  function projected(value,now){
    const clean=config(value),on=clean.capsule_enabled!==false;
    function omit(fields){for(const k of fields)if(Object.hasOwn(clean,k))clean[k]='';}
    if(!on||!clean.relationship_enabled)omit(Object.keys(persona));
    if(!on||!clean.state_enabled)omit([...Object.keys(state),'short_term_until']);
    if(!on||!clean.time_enabled)clean.timezone='';
    if(clean.short_term_until&&Date.parse(clean.short_term_until)<=now)omit(['short_term','short_term_until']);
    return clean;
  }
  function capture(value,root){
    const v=payload(value,root);
    return {contract_version:1,source_root_id:root,source_revision:v.revision,config:projected(v.config,Date.now()),
      ...(v.sleep_enabled===false?{sleep_enabled:false}:{})};
  }
  function validSnapshot(value){
    // Expiry after review does not change a previously confirmed copy's identity.
    try{return value?.contract_version===1&&Object.keys(value).length===(value.sleep_enabled===false?5:4)&&
      (!Object.hasOwn(value,'sleep_enabled')||value.sleep_enabled===false&&value.source_revision>0)&&
      id(value.source_root_id)&&revision(value.source_revision)
      &&equal(projected(value.config,-Infinity),value.config)&&(value.source_revision!==0||isDefault(value.config));}
    catch{return false;}
  }
  async function ensure(snapshot,root,{read,patch,started,beforeWrite,check}){
    if(!validSnapshot(snapshot)||root===snapshot.source_root_id)throw Error('continuation_context_unconfirmed');
    let target;try{target=payload(await read(root),root);}catch{throw Error('continuation_context_unconfirmed');}check();
    const matches=v=>equal(v.config,snapshot.config)&&(v.sleep_enabled!==false)===(snapshot.sleep_enabled!==false);
    if(matches(target))return;
    if(snapshot.sleep_enabled===false&&target.sleep_enabled===undefined)throw Error('continuation_context_unconfirmed');
    if(target.revision!==0||!isDefault(target.config))throw Error('continuation_context_target_changed');
    if(started)throw Error('continuation_context_unconfirmed');
    await beforeWrite();check();
    try{
      const written=payload(await patch(root,{revision:0,config:structuredClone(snapshot.config),
        ...(snapshot.sleep_enabled===false?{sleep_enabled:false}:{})}),root);check();
      if(written.revision<1||!matches(written))throw Error('context_invalid');
      const confirmed=payload(await read(root),root);check();if(!matches(confirmed))throw Error('continuation_context_target_changed');
    }catch(error){if(error.message==='continuation_context_target_changed')throw error;throw Error('continuation_context_unconfirmed');}
  }
  function linesFor(c,labels){
    return Object.entries(labels).filter(([k])=>c[k]).map(([k,label])=>label+'：'+c[k]);
  }
  function reviewIdentity(value,root){
    if(!id(root)||value?.ok!==true||value.contract_version!==1||value.root_id!==root||!revision(value.revision))throw Error('identity_invalid');
    const fields=value.identity;
    if(fields===null)return null;
    if(typeof fields!=='object'||Array.isArray(fields)||Object.entries(fields).some(([k,v])=>
        !Object.hasOwn(persona,k)||!textOK(v,limits[k])||!v.trim()))throw Error('identity_invalid');
    if(!Object.keys(fields).length)return null;
    if(!value.revision)throw Error('identity_invalid');
    return {fields:{...fields},text:linesFor(fields,persona).join('\n'),revision:value.revision};
  }
  function preview(value,now=Date.now()){
    const c=projected(value,now);
    if(c.capsule_enabled===false)return [];
    const lines=[...linesFor(c,persona),...linesFor(c,state)];
    if(c.time_enabled)lines.push('时间与间隔 · '+(c.timezone||'跟随发送设备'));
    return lines;
  }
  function describe(s){
    if(!validSnapshot(s))return '设置副本不可用';
    const c=s.config,lines=['来源设置修订 '+s.source_revision];
    if(s.sleep_enabled===false)lines.push('睡眠模式已关闭');
    if(c.capsule_enabled===false)return [...lines,'状态胶囊已关闭，内容未带入'].join('\n');
    for(const [flag,title,fields]of [['relationship_enabled','称呼与关系',persona],['state_enabled','本窗状态',state]]){
      lines.push(title+'：'+(c[flag]?'启用':'关闭，内容未带入'));
      if(c[flag])for(const [key,label]of Object.entries(fields))if(Object.hasOwn(c,key))lines.push(label+'：'+(c[key]||'未填写'));
    }
    if(c.short_term_until)lines.push('短期状态有效至 '+new Date(c.short_term_until).toLocaleString('zh-CN'));
    lines.push('时间意识：'+(c.time_enabled?'启用':'关闭'));
    if(c.time_enabled)lines.push('时区：'+(c.timezone||'跟随发送设备'));
    return lines.join('\n');
  }
  return {capture,validSnapshot,ensure,describe,payload,expand,equal,preview,reviewIdentity};
});
