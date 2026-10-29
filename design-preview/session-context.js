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
  let budgetTarget=null,budgetSerial=0,budgetBusy=false,budgetTimer=null,budgetFocus=null;
  let compactState=null,compactBusy=false,compactRequest=null;
  const numeric=value=>Number.isSafeInteger(value)&&value>=0;
  const format=value=>numeric(value)?value.toLocaleString('zh-CN'):'尚未提供';
  function clearBudget(){
    compactState=null;$('#compact-controls').hidden=true;$('#compact-confirm').hidden=true;
    $('#budget-details').hidden=true;$('#budget-meter').hidden=true;$('#budget-model').textContent='';
    for(const el of budgetDialog.querySelectorAll('[data-budget-value]'))el.textContent='';
  }
  function showBudget(value){
    if(value?.ok!==true||value.contract_version!==1||value.api_session!==budgetTarget.id||!['api','codex'].includes(value.provider)||!value.usage||typeof value.usage!=='object')throw Error('invalid');
    const codex=value.provider==='codex',usage=value.usage;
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
    $('#budget-explanation').textContent=codex?'按最近一次上报估算，包含模型上下文开销；与官端显示口径可能不同。这不是订阅额度，也不保证下一轮一定容纳得下。':'输入、输出是最近一条实际回复的用量。API 未提供上下文窗口上限，因此不推算占用百分比或剩余 token。';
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
    budgetTarget=next;budgetFocus=document.activeElement;clearBudget();$('#budget-session-name').textContent=next.title||'当前会话';budgetDialog.showModal();refreshBudget();
  }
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

  const continuationDialog=$('#continuation-dialog');
  let continuationTarget=null,continuationSerial=0,continuationBusy=false,continuationFocus=null,transferUncertain=false,continuationRegistration=null;
  function continuationPending(value){continuationBusy=value;for(const el of continuationDialog.querySelectorAll('button,textarea'))el.disabled=value;$('#continuation-text').disabled=value;$('#continuation-text').readOnly=transferUncertain;$('#continuation-create').disabled=value||transferUncertain||!$('#continuation-text').value.trim();$('#continuation-copy').disabled=value||!$('#continuation-text').value.trim();$('#continuation-reconcile').hidden=!transferUncertain||!continuationRegistration?.supported||!continuationTarget?.reconcileDraft;}
  const uncertainText='新窗创建结果尚未确认，续窗包已保留在当前设备。可核对原创建请求，不会再次建窗或发送消息。';
  async function openContinuation(next){
    if(continuationDialog.open||!next?.isCurrent())return;
    const attempt=++continuationSerial;continuationTarget=next;continuationFocus=document.activeElement;transferUncertain=false;continuationRegistration=null;
    $('#continuation-text').value='';$('#continuation-recovery-note').hidden=true;$('#continuation-source').textContent=next.title||'当前会话';$('#continuation-feedback').textContent='正在整理最近的记录…';continuationDialog.showModal();continuationPending(true);
    const saved=next.pendingContinuation?.();
    if(saved){transferUncertain=true;if(saved.unavailable){$('#continuation-feedback').textContent='本机待确认记录不可用，请查看会话列表核对；不会重新建窗。';}else{continuationRegistration={supported:true,request_id:saved.request_id,source_version_id:saved.source_version_id};$('#continuation-text').value=saved.text;$('#continuation-feedback').textContent=uncertainText;$('#continuation-recovery-note').hidden=false;}continuationPending(false);return;}
    try{const value=await next.request(`/app/sessions/${encodeURIComponent(next.id)}/continuation`);
      if(attempt!==continuationSerial||next!==continuationTarget||!next.isCurrent())return;
      if(value?.ok!==true||value.contract_version!==1||value.api_session!==next.id||typeof value.text!=='string'||value.text.length>12000||!Array.isArray(value.sources))throw Error('invalid');
      if(value.registration?.supported===true){
        if(typeof value.registration.source_version_id!=='string'||!value.registration.source_version_id)throw Error('invalid');
        continuationRegistration={supported:true,source_version_id:value.registration.source_version_id,request_id:crypto.randomUUID()};
        $('#continuation-recovery-note').hidden=false;
      }
      $('#continuation-text').value=value.text;$('#continuation-feedback').textContent=`已整理 ${value.sources.length} 条聊天摘录${value.partial?'，部分历史或长消息未带入':''}。请检查并补充关键决定、未解决的问题和下一步。`;
    }catch{if(attempt===continuationSerial)$('#continuation-feedback').textContent='暂时无法读取，请关闭后联网再试。';}
    finally{if(attempt===continuationSerial)continuationPending(false);}
  }
  $('#continuation-text').oninput=()=>continuationPending(false);
  $('#continuation-close').onclick=()=>{if(!continuationBusy)continuationDialog.close();};
  continuationDialog.addEventListener('cancel',event=>{if(continuationBusy)event.preventDefault();});
  continuationDialog.addEventListener('close',()=>{if(continuationDialog.open)return;++continuationSerial;continuationTarget=null;continuationRegistration=null;$('#continuation-text').value='';if(continuationFocus?.isConnected)continuationFocus.focus({preventScroll:true});});
  $('#continuation-copy').onclick=()=>window.GuitingDialogs.copy($('#continuation-text').value);
  $('#continuation-create').onclick=async()=>{
    if(continuationBusy||transferUncertain||!continuationTarget?.isCurrent())return;
    const text=$('#continuation-text').value.trim();if(!text||text.length>12000)return;
    const owner=continuationTarget,attempt=continuationSerial;continuationPending(true);
    try{await owner.continueDraft(text,continuationRegistration);if(attempt===continuationSerial)continuationDialog.close();}
    catch(error){if(attempt===continuationSerial){transferUncertain=true;$('#continuation-feedback').textContent=error.message==='continuation_storage'?'本机保存尚未确认，请先复制续窗包；不会自动重新建窗。':continuationRegistration?.supported?uncertainText:'新窗创建结果尚未确认，请先查看会话列表。续窗包仍在这里，可以复制保存。';}}
    finally{if(attempt===continuationSerial)continuationPending(false);}
  };
  $('#continuation-reconcile').onclick=async()=>{
    if(continuationBusy||!transferUncertain||!continuationTarget?.isCurrent()||!continuationTarget.reconcileDraft)return;
    const owner=continuationTarget,attempt=continuationSerial;continuationPending(true);$('#continuation-feedback').textContent='正在核对原创建请求…';
    try{await owner.reconcileDraft();if(attempt===continuationSerial&&owner.isCurrent())continuationDialog.close();}
    catch(error){if(attempt===continuationSerial)$('#continuation-feedback').textContent=error.message==='continuation_target_used'?'新窗已有消息、附件或其他草稿；为避免覆盖，续窗包仍保留在这里，可复制后手动核对。':'仍未确认创建结果，续窗包继续保留。请稍后核对，或复制后查看会话列表；不会重复建窗。';}
    finally{if(attempt===continuationSerial)continuationPending(false);}
  };
  window.addEventListener('guiting:auth-change',event=>{if(event.detail?.connected)return;++continuationSerial;if(continuationDialog.open)continuationDialog.close();continuationTarget=null;continuationRegistration=null;$('#continuation-text').value='';$('#continuation-feedback').textContent='';});
  window.GuitingContext=Object.freeze({open,openBudget,openContinuation});
})();
