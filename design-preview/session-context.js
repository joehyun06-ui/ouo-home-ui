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
  const budgetDialog=$('#budget-dialog');
  let budgetTarget=null,budgetSerial=0,budgetBusy=false,budgetTimer=null,budgetFocus=null,budgetReport=null;
  let compactState=null,compactBusy=false,compactRequest=null;
  const numeric=value=>Number.isSafeInteger(value)&&value>=0;
  const format=value=>numeric(value)?value.toLocaleString('zh-CN'):'尚未提供';
  function clearBudget(){
    $('#budget-auto-preparation-status').textContent='';
    budgetReport=null;compactState=null;$('#compact-controls').hidden=true;$('#compact-confirm').hidden=true;
    $('#budget-stage').hidden=true;delete $('#budget-stage').dataset.stage;$('#budget-stage-status').textContent='';$('#budget-stage-distance').textContent='';
    $('#budget-details').hidden=true;$('#budget-meter').hidden=true;$('#budget-model').textContent='';
    for(const el of budgetDialog.querySelectorAll('[data-budget-value]'))el.textContent='';
  }
  function showBudget(value){
    const stage=window.GuitingContextStages.analyze(value,{id:budgetTarget.id,provider:budgetTarget.provider});
    if(value?.ok!==true||value.contract_version!==1||value.api_session!==budgetTarget.id||!['api','codex'].includes(value.provider)||!value.usage||typeof value.usage!=='object')throw Error('invalid');
    budgetReport=structuredClone(value);const codex=value.provider==='codex',usage=value.usage;
    $('#budget-stage').hidden=false;$('#budget-stage-status').textContent=stage.reason;$('#budget-stage').dataset.stage=stage.stage||'unavailable';$('#budget-stage-distance').textContent=stage.available?'距离 600K 建议换窗线还剩 '+format(stage.remaining)+' Token'+(stage.next===null?'':'；下一阶段阈值 '+format(stage.next)+' Token'):'距离换窗线：不可用';$('#budget-stage-prepare').disabled=!budgetTarget.continueDraft||!stage.available;
    $('#budget-details').hidden=false;
    $('#budget-source').textContent=codex?'Codex 实际上报':'API 回复用量';
    $('#budget-model').textContent=typeof value.model==='string'?value.model:'尚未收到模型数据';
    $('#budget-input').textContent=format(usage.input_tokens);$('#budget-output').textContent=format(usage.output_tokens);
    $('#budget-total').textContent=format(usage.total_tokens);$('#budget-window').textContent=format(value.context_window);
    const measured=codex&&numeric(value.context_tokens)&&numeric(value.context_window)&&value.context_window>0;
    $('#budget-used').textContent=measured?format(value.context_tokens):'尚未提供';
    $('#budget-remaining').textContent=measured?format(Math.max(0,value.context_window-value.context_tokens)):'无法计算';
    $('#budget-meter').hidden=!measured;
    if(measured){const percentage=Math.min(100,value.context_tokens/value.context_window*100);$('#budget-progress').value=percentage;$('#budget-percentage').textContent=`约 ${percentage.toFixed(1)}% 已用`;}
    const date=value.observed_at?new Date(value.observed_at):null;
    $('#budget-updated').textContent=date&&!Number.isNaN(date.getTime())?date.toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',second:'2-digit'}):'还没有上报';
    $('#budget-freshness').textContent=value.stale?'历史观测，尚未覆盖最新消息':'最近一次观测；下一次请求可能变化';
    const status=value.compaction?.status;
    $('#budget-compaction').textContent=!codex?'当前 API 未提供压缩状态':status==='compacting'?'Codex 正在压缩上下文':status==='completed'?'已观察到压缩完成':status==='unknown'?'上次压缩结果待确认':'尚未观察到压缩事件';
    const note=window.GuitingContextStages.cacheNote?.(usage)||'';
    $('#budget-explanation').textContent=note+(codex
      ?'上下文占用包含模型开销，和订阅额度分开计算。下轮可用空间可能变化。'
      :'输入和输出取自最近一次实际回复。API 未提供窗口上限，无法估算占用比例和剩余空间。');
  }
  async function refreshBudget(){
    if(!budgetDialog.open||budgetBusy||compactBusy||!budgetTarget)return;
    clearTimeout(budgetTimer);const owner=budgetTarget,attempt=++budgetSerial;
    if(!owner.isCurrent()){clearBudget();$('#budget-feedback').textContent='会话或登录状态已变化，请重新打开。';return;}
    budgetBusy=true;$('#budget-refresh').disabled=true;$('#budget-feedback').textContent='正在读取…';
    try{const result=await owner.request(`/app/sessions/${encodeURIComponent(owner.id)}/context-budget`);
      if(attempt!==budgetSerial||!budgetDialog.open||owner!==budgetTarget)return;
      if(!owner.isCurrent())throw Error('changed');showBudget(result);$('#budget-feedback').textContent='';
      try{const compact=await owner.request(`/app/sessions/${encodeURIComponent(owner.id)}/compact`);
        if(attempt===budgetSerial&&owner===budgetTarget&&owner.isCurrent())showCompact(compact);
      }catch{if(attempt===budgetSerial){compactState=null;$('#compact-controls').hidden=true;}}
    }catch{if(attempt===budgetSerial){clearBudget();$('#budget-feedback').textContent='暂时无法读取上下文用量，请联网后刷新。';}}
    finally{if(attempt===budgetSerial){budgetBusy=false;$('#budget-refresh').disabled=false;if(budgetDialog.open)budgetTimer=setTimeout(refreshBudget,5000);}}
  }
  function openBudget(next){
    if(budgetDialog.open||!next?.isCurrent())return;
    ++budgetSerial;budgetBusy=false;compactBusy=false;compactRequest=null;clearTimeout(budgetTimer);
    budgetTarget=next;budgetFocus=document.activeElement;clearBudget();$('#budget-auto-preparation').hidden=!next.setAutoPrepare;$('#budget-auto-preparation-toggle').checked=!!next.autoPrepareEnabled?.();$('#budget-auto-preparation-toggle').disabled=next.provider!=='codex';$('#budget-auto-preparation-status').textContent=next.provider==='codex'?'阅读条件须满足实际 1,000K 容量及有效观测。':'当前 API 缺少可确认的上下文观测，未提供自动准备。';$('#budget-session-name').textContent=next.title||'当前会话';budgetDialog.showModal();refreshBudget();
  }
  $('#budget-stage-prepare').onclick=()=>{const owner=budgetTarget;if(!owner?.isCurrent()||budgetBusy||compactBusy||!budgetReport)return;const stage=window.GuitingContextStages.analyze(budgetReport,{id:owner.id,provider:owner.provider});if(!stage.available){$('#budget-stage').dataset.stage='unavailable';$('#budget-stage-status').textContent=stage.reason;$('#budget-stage-distance').textContent='距离换窗线：不可用';$('#budget-stage-prepare').disabled=true;return;}budgetDialog.close();window.GuitingContinuation.open(owner);};
  $('#budget-auto-preparation-toggle').onchange=async()=>{const owner=budgetTarget;if(!owner?.isCurrent()||!owner.setAutoPrepare)return;const checkbox=$('#budget-auto-preparation-toggle'),current=()=>budgetDialog.open&&budgetTarget===owner&&owner.isCurrent();checkbox.disabled=true;try{await owner.setAutoPrepare(checkbox.checked);if(current())$('#budget-auto-preparation-status').textContent='选择已保存到当前设备；材料准备后仍需本人核对。';}catch{if(current()){checkbox.checked=!!owner.autoPrepareEnabled?.();$('#budget-auto-preparation-status').textContent='选择尚未保存，请稍后重试。';}}finally{if(current())checkbox.disabled=owner.provider!=='codex';}};
  $('#budget-refresh').onclick=refreshBudget;
  $('#budget-close').onclick=()=>budgetDialog.close();
  budgetDialog.addEventListener('close',()=>{if(budgetDialog.open)return;++budgetSerial;clearTimeout(budgetTimer);budgetTarget=null;budgetBusy=false;clearBudget();$('#budget-feedback').textContent='';if(budgetFocus?.isConnected)budgetFocus.focus({preventScroll:true});});
  function showCompact(value){
    if(value?.ok!==true||value.contract_version!==1||value.api_session!==budgetTarget.id||typeof value.supported!=='boolean'){compactState=null;$('#compact-controls').hidden=true;return;}
    compactState=value;$('#compact-controls').hidden=!value.supported;
    const status=value.operation?.status;
    const labels={queued:'压缩已排队',preparing:'正在准备压缩',dispatching:'已请求压缩，等待进度',running:'正在压缩上下文',unknown:'压缩结果待确认。请核对结果；当前会话暂不能发送，可使用续窗包。',reconcile_queued:'已排队核对结果',reconciling:'正在核对压缩结果',completed:'压缩已完成，原聊天记录仍保留。',failed:'压缩未完成，可以再次尝试。'};
    $('#compact-status').textContent=status?(labels[status]||'状态待确认'):'压缩会整理模型使用的上下文，原聊天记录保留。';
    $('#compact-start').disabled=compactBusy||!value.can_start;$('#compact-reconcile').hidden=status!=='unknown';$('#compact-reconcile').disabled=compactBusy;
    if(value.operation?.request_id===compactRequest&&['completed','failed'].includes(status))compactRequest=null;
  }
  $('#compact-start').onclick=()=>{if(compactState?.can_start&&!compactBusy)$('#compact-confirm').hidden=false;};
  $('#compact-cancel').onclick=()=>$('#compact-confirm').hidden=true;
  async function compact(reconcile=false){
    if(compactBusy||!budgetTarget?.isCurrent()||!compactState)return;
    if(reconcile?compactState.operation?.status!=='unknown':!compactState.can_start)return;
    const owner=budgetTarget,attempt=budgetSerial;
    const rid=reconcile?compactState.operation.request_id:(compactRequest||crypto.randomUUID());compactRequest=rid;
    compactBusy=true;clearTimeout(budgetTimer);$('#compact-confirm').hidden=true;showCompact(compactState);$('#compact-status').textContent=reconcile?'正在请求核对…':'正在提交压缩…';
    try{const result=await owner.request(`/app/sessions/${encodeURIComponent(owner.id)}/compact${reconcile?'/reconcile':''}`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({request_id:rid})});
      if(attempt===budgetSerial&&owner===budgetTarget&&owner.isCurrent())showCompact(result);
    }catch{if(attempt===budgetSerial)$('#compact-status').textContent='提交结果尚未确认，请刷新核对。不会自动重试压缩。';}
    finally{if(attempt===budgetSerial){compactBusy=false;$('#compact-start').disabled=true;$('#compact-reconcile').disabled=false;if(budgetDialog.open)budgetTimer=setTimeout(refreshBudget,1000);}}
  }
  $('#compact-submit').onclick=()=>compact();$('#compact-reconcile').onclick=()=>compact(true);

  window.addEventListener('guiting:auth-change',e=>{if(!e.detail?.connected){++budgetSerial;clearTimeout(budgetTimer);budgetTarget=null;budgetBusy=false;clearBudget();if(budgetDialog.open)budgetDialog.close();}});
  const openContinuation=next=>window.GuitingContinuation.open(next);
  window.GuitingContext=Object.freeze({open,openBudget,openContinuation});
})();
