/* User-reviewed settings copy, separate from creation and message delivery. */
((root,factory)=>{const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.GuitingContextCopy=api;})(globalThis,()=>{
  'use strict';
  const limits={user_name:80,assistant_name:80,relationship:500,tone:500,avoid:500,mode:80,recent:1000,project:1000,agreements:1000,timezone:80};
  const switches=['state_enabled','relationship_enabled','time_enabled'],keys=[...Object.keys(limits),...switches];
  const id=v=>typeof v==='string'&&v.length>0&&v.length<=128&&!/[\r\n\0]/.test(v);
  const revision=v=>Number.isSafeInteger(v)&&v>=0;
  function config(value){
    if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).length!==keys.length||keys.some(k=>!Object.hasOwn(value,k)))throw Error('context_invalid');
    for(const [key,limit]of Object.entries(limits)){const v=value[key];if(typeof v!=='string'||[...v].length>limit||[...v].some(c=>c.codePointAt(0)<32&&!['\n','\t'].includes(c)||c.codePointAt(0)>=0xd800&&c.codePointAt(0)<=0xdfff))throw Error('context_invalid');}
    if(switches.some(k=>typeof value[k]!=='boolean'))throw Error('context_invalid');
    return Object.fromEntries(keys.map(k=>[k,value[k]]));
  }
  const isDefault=c=>Object.keys(limits).every(k=>c[k]==='')&&switches.every(k=>c[k]===true);
  function payload(value,root){
    if(!id(root)||value?.ok!==true||value.contract_version!==1||value.root_id!==root||!revision(value.revision))throw Error('context_invalid');
    const clean=config(value.config);if(value.revision===0&&!isDefault(clean))throw Error('context_invalid');return {revision:value.revision,config:clean};
  }
  function capture(value,root){
    const v=payload(value,root),clean=v.config;
    if(!clean.relationship_enabled)for(const k of ['user_name','assistant_name','relationship','tone','avoid'])clean[k]='';
    if(!clean.state_enabled)for(const k of ['mode','recent','project','agreements'])clean[k]='';
    if(!clean.time_enabled)clean.timezone='';
    return {contract_version:1,source_root_id:root,source_revision:v.revision,config:clean};
  }
  function validSnapshot(value){
    try{return value?.contract_version===1&&Object.keys(value).length===4&&id(value.source_root_id)&&revision(value.source_revision)&&!!config(value.config)&&(value.source_revision!==0||isDefault(value.config))
      &&(value.config.relationship_enabled||['user_name','assistant_name','relationship','tone','avoid'].every(k=>value.config[k]===''))
      &&(value.config.state_enabled||['mode','recent','project','agreements'].every(k=>value.config[k]===''))&&(value.config.time_enabled||value.config.timezone==='');}catch{return false;}
  }
  const equal=(a,b)=>keys.every(k=>a[k]===b[k]);
  async function ensure(snapshot,root,{read,patch,started,beforeWrite,check}){
    if(!validSnapshot(snapshot)||root===snapshot.source_root_id)throw Error('continuation_context_unconfirmed');
    let target;try{target=payload(await read(root),root);}catch{throw Error('continuation_context_unconfirmed');}check();
    if(equal(target.config,snapshot.config))return;
    if(target.revision!==0||!isDefault(target.config))throw Error('continuation_context_target_changed');
    if(started)throw Error('continuation_context_unconfirmed');
    await beforeWrite();check();
    try{
      const written=payload(await patch(root,{revision:0,config:structuredClone(snapshot.config)}),root);check();
      if(written.revision<1||!equal(written.config,snapshot.config))throw Error('context_invalid');
      const confirmed=payload(await read(root),root);check();if(!equal(confirmed.config,snapshot.config))throw Error('continuation_context_target_changed');
    }catch(error){if(error.message==='continuation_context_target_changed')throw error;throw Error('continuation_context_unconfirmed');}
  }
  function describe(s){
    if(!validSnapshot(s))return '设置副本不可用';const c=s.config,lines=[`来源设置修订 ${s.source_revision}`];
    for(const [flag,title,fields]of [['relationship_enabled','称呼与关系',{user_name:'我的称呼',assistant_name:'对方称呼',relationship:'关系设定',tone:'语气偏好',avoid:'避免的表达'}],['state_enabled','本窗状态',{mode:'聊天模式',recent:'最近的事',project:'项目进度',agreements:'本窗约定'}]]){
      lines.push(title+'：'+(c[flag]?'启用':'关闭，内容未带入'));if(c[flag])for(const [key,label]of Object.entries(fields))lines.push(label+'：'+(c[key]||'未填写'));
    }lines.push('时间意识：'+(c.time_enabled?'启用':'关闭'));if(c.time_enabled)lines.push('时区：'+(c.timezone||'跟随发送设备'));return lines.join('\n');
  }
  return {capture,validSnapshot,ensure,describe};
});
