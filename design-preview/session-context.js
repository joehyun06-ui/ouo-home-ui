/* Server-backed conversation preferences. No memory or tool configuration. */
(() => {
  'use strict';
  const $=s=>document.querySelector(s), dialog=$('#context-dialog'), form=$('#context-form');
  const fields=['user_name','assistant_name','relationship','tone','avoid','mode','recent','project','agreements','timezone'];
  const toggles=['state_enabled','relationship_enabled','time_enabled'];
  let target=null, revision=null, serial=0, busy=false, returnFocus=null;
  const note=(text,error=false)=>{const el=$('#context-feedback');el.textContent=text;el.dataset.error=String(error);};
  const current=()=>target?.isCurrent();
  function pending(value){busy=value;dialog.dataset.busy=String(value);for(const el of dialog.querySelectorAll('input,textarea,select,button'))el.disabled=value;$('#context-save').disabled=value||revision===null;}
  function fill(config){for(const key of fields)form.elements.namedItem(key).value=config[key]||'';for(const key of toggles)form.elements.namedItem(key).checked=config[key]===true;}
  function values(){return Object.fromEntries([...fields.map(key=>[key,form.elements.namedItem(key).value.trim()]),...toggles.map(key=>[key,form.elements.namedItem(key).checked])]);}
  function valid(payload){return payload?.ok===true&&payload.contract_version===1&&Number.isInteger(payload.revision)&&payload.revision>=0&&payload.config&&fields.every(key=>typeof payload.config[key]==='string')&&toggles.every(key=>typeof payload.config[key]==='boolean');}
  async function refresh(){
    if(!current()||busy)return;const attempt=++serial, owner=target;revision=null;pending(true);note('正在读取本窗设置…');
    try{const result=await owner.request(`/app/sessions/${encodeURIComponent(owner.id)}/context`);if(attempt!==serial||owner!==target||!current())return;
      if(!valid(result))throw Error('invalid');revision=result.revision;fill(result.config);note(result.updated_at?'已与服务器同步，保存后从下一条消息生效。':'还没有自定义设置，填写后保存即可。');
    }catch{if(attempt===serial)note('暂时无法读取设置，请联网后刷新。',true);}
    finally{if(attempt===serial)pending(false);}
  }
  async function open(next){
    if(dialog.open)return;if(!next?.isCurrent()){window.GuitingPreview.toast('请先连接归汀并打开一个会话。');return;}
    target=next;revision=null;returnFocus=document.activeElement;$('#context-session-name').textContent=next.title||'当前会话';
    fill({...Object.fromEntries(fields.map(k=>[k,''])),...Object.fromEntries(toggles.map(k=>[k,true]))});
    dialog.showModal();await refresh();
  }
  $('#context-close').onclick=()=>{if(!busy)dialog.close();};
  dialog.addEventListener('cancel',event=>{if(busy)event.preventDefault();});
  dialog.addEventListener('close',()=>{if(dialog.open)return;++serial;target=null;revision=null;busy=false;form.reset();note('');if(returnFocus?.isConnected)returnFocus.focus({preventScroll:true});});
  $('#context-refresh').onclick=refresh;
  $('#context-reset').onclick=()=>{form.reset();note('表单已恢复默认；点击保存后才会生效。');};
  form.onsubmit=async event=>{
    event.preventDefault();if(busy||revision===null)return;
    if(!current()){note('会话或登录状态已变化，请重新打开本窗设置。',true);return;}
    const config=values();if(config.timezone){try{new Intl.DateTimeFormat('zh-CN',{timeZone:config.timezone}).format();}catch{note('请填写有效时区，例如 Asia/Shanghai，或留空跟随设备。',true);return;}}
    const attempt=serial, owner=target;pending(true);note('正在保存…');
    try{const result=await owner.request(`/app/sessions/${encodeURIComponent(owner.id)}/context`,{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({revision,config})});
      if(attempt!==serial||owner!==target||!current())return;if(!valid(result))throw Error('invalid');revision=result.revision;fill(result.config);note('已保存，从下一条消息生效。');
    }catch(error){if(attempt===serial){revision=null;note(String(error?.message).includes('409')?'设置已在其他页面修改；请刷新后再编辑，避免覆盖。':'保存结果尚未确认，请刷新核对。填写的内容仍在此处。',true);}}
    finally{if(attempt===serial)pending(false);}
  };
  window.GuitingContext=Object.freeze({open});
})();
