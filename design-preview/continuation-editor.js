/* Explicit, local continuation drafts and links to their original excerpts. */
(() => {
  'use strict';
  const $=id=>document.getElementById(id),dialog=$('continuation-dialog');
  let target=null,serial=0,saveSerial=0,saveTimer=null,busy=false,focus=null,uncertain=false,registration=null,record=null,unavailable=false;
  const unknown='新窗创建结果尚未确认，续窗包已保留在当前设备。可核对原创建请求，不会再次建窗或发送消息。';
  const current=(owner,attempt)=>owner===target&&attempt===serial&&owner?.isCurrent();
  function controls(value){
    busy=value;
    for(const el of dialog.querySelectorAll('button,textarea,input'))el.disabled=value;
    $('continuation-text').readOnly=uncertain;
    $('continuation-create').disabled=value||uncertain||unavailable||$('continuation-keep-chat').checked&&!registration?.supported||!record||!$('continuation-text').value.trim()||!!record?.context_copy_unavailable||!!record?.context_copy_requested&&!record?.context_snapshot||!!record?.context_snapshot&&(!registration?.supported||!target?.captureContext);
    $('continuation-copy').disabled=value||!$('continuation-text').value.trim();
    $('continuation-refresh').disabled=value||uncertain;
    $('continuation-reconcile').hidden=!uncertain||!registration?.supported||!target?.reconcileDraft;
    $('continuation-inherit-context').disabled=value||uncertain||unavailable||!record||!record.context_snapshot&&!record.context_copy_requested&&(!registration?.supported||!target?.captureContext);
    $('continuation-context-refresh').hidden=!record?.context_copy_requested&&!record?.context_snapshot;$('continuation-context-refresh').disabled=value||uncertain||!registration?.supported||!target?.captureContext;
    $('continuation-keep-reading').disabled=value||uncertain||!target?.setReadingMode||$('continuation-keep-chat').checked;
    $('continuation-keep-chat').disabled=value||uncertain||!target?.setKeepChat||!registration?.supported&&!$('continuation-keep-chat').checked;
    const approval=target?.rolloverStatus?.();if(!value)$('continuation-auto-rollover').checked=approval?.armed===true;$('continuation-auto-rollover').disabled=value||uncertain||unavailable||!record||!registration?.supported||!target?.approveAutoRollover||target?.provider!=='codex';
    const pending=target?.pendingContinuation?.();$('continuation-context-skip').hidden=!uncertain||!pending?.context_snapshot||pending.context_copy_skipped===true||!target?.reconcileDraft;
  }
  function contextPreview(snapshot){$('continuation-inherit-context').checked=!!snapshot;$('continuation-context-preview').hidden=!snapshot;$('continuation-context-preview').open=!!snapshot;$('continuation-context-value').textContent=snapshot?window.GuitingContextCopy.describe(snapshot):'';}
  function register(version){registration=version?{supported:true,source_version_id:version,request_id:crypto.randomUUID()}:null;$('continuation-recovery-note').hidden=!registration;}
  function sourceLinks(){
    const list=$('continuation-source-list');list.replaceChildren();
    const enabled=!!record&&!!target?.openSource&&!!target?.saveContinuationDraft&&record.sources.length>0&&!uncertain;
    $('continuation-sources').hidden=!enabled;
    if(!enabled)return;
    for(const row of record.sources){
      const button=document.createElement('button');button.type='button';button.textContent=`消息 #${row.message_id}${row.truncated===true?' · 节选':row.truncated===null?' · 摘录范围未提供':''}`;
      button.onclick=()=>void openSource(row.message_id);list.append(button);
    }
    $('continuation-source-note').textContent=record.edited?'以下入口对应最初摘录；编辑后新增或改写的内容请另行核对。':'原文入口对应整理时选中的消息版本。';
  }
  function showRecord(value,restored=false){
    record=structuredClone(value);unavailable=false;$('continuation-text').value=record.text;register(record.source_version_id);sourceLinks();contextPreview(record.context_snapshot);if(record.context_copy_requested)$('continuation-inherit-context').checked=true;
    const stamp=record.created_at?new Date(record.created_at).toLocaleString('zh-CN'):'整理时间不可用';
    $('continuation-feedback').textContent=`${restored?'已恢复本机续窗包草稿':'已整理'} · ${record.sources.length} 条摘录${record.partial?'，部分历史或长消息未带入':''} · ${stamp}。${restored?'摘录未自动更新，可重新整理。':'请检查关键决定、未解决的问题和下一步。'}`;
    $('continuation-draft-status').textContent=record.context_copy_unavailable||record.context_copy_requested&&!record.context_snapshot?'设置副本尚未确认，上次副本如有则继续保留；请重新核对或明确取消复制。':record.auto_prepared?'自动准备的原文材料尚待本人核对；未创建新窗或发送。':restored?'已恢复本机草稿；尚未创建新窗或发送。':'';
  }
  async function save(announce=true){
    clearTimeout(saveTimer);saveTimer=null;
    if(!record||uncertain||!target?.saveContinuationDraft)return;
    const owner=target,attempt=serial,job=++saveSerial;
    record={...record,text:$('continuation-text').value};const value=structuredClone(record);
    if(announce)$('continuation-draft-status').textContent='正在保存本机续窗包草稿…';
    try{
      await owner.saveContinuationDraft(value);
      if(current(owner,attempt)&&job===saveSerial)$('continuation-draft-status').textContent=record.context_copy_unavailable||record.context_copy_requested&&!record.context_snapshot?'本机草稿已保存；设置副本尚未确认，上次副本继续保留。请重新核对或取消复制。':'本机草稿已保存；尚未创建新窗或发送。';
    }catch(error){
      if(current(owner,attempt)&&job===saveSerial)$('continuation-draft-status').textContent='本机保存尚未确认，请先复制续窗包。';
      throw error;
    }
  }
  function parse(value,owner){
    if(value?.ok!==true||value.contract_version!==1||value.api_session!==owner.id||typeof value.text!=='string'||value.text.length>12000||typeof value.partial!=='boolean'||!Array.isArray(value.sources)||value.sources.length>24)throw Error('invalid');
    if(value.sources.some(r=>!r||!Number.isSafeInteger(r.message_id)||r.message_id<=0||r.truncated!=null&&typeof r.truncated!=='boolean')||new Set(value.sources.map(r=>r.message_id)).size!==value.sources.length)throw Error('invalid');
    let version=null;
    if(value.registration?.supported===true){version=value.registration.source_version_id;if(typeof version!=='string'||!version||version.length>128||/[\r\n\0]/.test(version))throw Error('invalid');}
    return {contract_version:1,text:value.text,source_version_id:version,sources:value.sources.map(r=>({message_id:r.message_id,truncated:r.truncated??null})),partial:value.partial,created_at:typeof value.created_at==='string'&&value.created_at.length<=64&&Number.isFinite(Date.parse(value.created_at))?value.created_at:null,edited:false};
  }
  async function read(){
    const owner=target,attempt=serial;if(!owner?.isCurrent())return;
    controls(true);$('continuation-feedback').textContent='正在整理最近的记录…';
    try{
      const value=await owner.request(`/app/sessions/${encodeURIComponent(owner.id)}/continuation`);
      if(!current(owner,attempt))return;
      const next=parse(value,owner);showRecord(next);await save();
    }catch{
      if(current(owner,attempt))$('continuation-feedback').textContent=record?'重新整理未确认，保留原续窗包；请先复制或稍后重试。':'暂时无法读取，请关闭后联网再试。';
    }finally{if(current(owner,attempt))controls(false);}
  }
  async function open(next){
    if(dialog.open||!next?.isCurrent())return;
    ++serial;++saveSerial;target=next;focus=document.activeElement;uncertain=false;registration=null;record=null;unavailable=false;
    $('continuation-text').value='';$('continuation-source').textContent=next.title||'当前会话';$('continuation-feedback').textContent='';$('continuation-draft-status').textContent='';$('continuation-auto-rollover-status').textContent='';$('continuation-recovery-note').hidden=true;$('continuation-sources').hidden=true;$('continuation-source-list').replaceChildren();$('continuation-sources').open=false;
    $('continuation-auto-rollover').checked=next.rolloverStatus?.().armed===true;dialog.showModal();controls(true);$('continuation-keep-chat').checked=!!next.keepChat?.();$('continuation-keep-reading').checked=!!next.readingMode?.()||!!next.keepChat?.();$('continuation-keep-reading').disabled=!next.setReadingMode;
    contextPreview(null);
    const pending=next.pendingContinuation?.();if(pending){$('continuation-keep-reading').checked=pending.reading_mode===true;$('continuation-keep-chat').checked=pending.keep_chat===true;}
    if(pending){
      uncertain=true;
      if(pending.unavailable)$('continuation-feedback').textContent='本机待确认记录不可用，请查看会话列表核对；不会重新建窗。';
      else{registration={supported:true,request_id:pending.request_id,source_version_id:pending.source_version_id};$('continuation-text').value=pending.text;contextPreview(pending.context_snapshot);if(pending.context_copy_skipped)$('continuation-inherit-context').checked=false;$('continuation-feedback').textContent=pending.context_snapshot?(pending.context_copy_skipped?'已停止后续设置复制；仍需核对原建窗请求，不会再次建窗或发送。':'建窗与设置复制仍需核对；原请求和设置副本已保留，不会再次建窗或重发设置。'):unknown;$('continuation-recovery-note').hidden=false;}
      controls(false);return;
    }
    const cached=next.continuationDraft?.();
    if(cached){
      if(cached.unavailable){unavailable=true;$('continuation-feedback').textContent='本机续窗包草稿不可用；可重新整理当前设置与最近原文。';}
      else if(cached.creation_unknown){uncertain=true;showRecord(cached,true);registration=null;$('continuation-recovery-note').hidden=true;$('continuation-draft-status').textContent='创建结果未确认，续窗包继续保留。';$('continuation-feedback').textContent='旧连接未提供创建回执，请先核对会话列表。续窗包可复制，不会再次建窗。';}
      else showRecord(cached,true);
      controls(false);return;
    }
    await read();
  }
  async function openSource(messageId){
    if(busy||uncertain||!record||!target?.openSource||!target?.saveContinuationDraft)return;
    const owner=target,attempt=serial,reference={conversationId:owner.id,sessionId:record.source_version_id||owner.id,messageId};controls(true);
    try{
      await save();if(!current(owner,attempt))return;
      dialog.close();await owner.openSource(reference);
    }catch{if(current(owner,attempt))$('continuation-feedback').textContent='本机保存尚未确认，请先复制续窗包，再查看原文。';else if(owner.isCurrent())window.GuitingPreview.toast('原文暂时无法打开，续窗包草稿已保留。');}
    finally{if(current(owner,attempt))controls(false);}
  }
  $('continuation-text').oninput=()=>{
    if(record)record={...record,text:$('continuation-text').value,edited:true};sourceLinks();controls(false);
    if(!record||!target?.saveContinuationDraft||uncertain)return;
    const owner=target,attempt=serial,job=++saveSerial;$('continuation-draft-status').textContent='正在保存本机续窗包草稿…';
    void owner.saveContinuationDraft(structuredClone(record),{defer:true}).catch(()=>{if(current(owner,attempt)&&job===saveSerial)$('continuation-draft-status').textContent='本机保存尚未确认，请先复制续窗包。';});
    $('continuation-auto-rollover').checked=false;$('continuation-auto-rollover-status').textContent='正文已编辑，600K 自动建窗须重新核对并勾选。';
    clearTimeout(saveTimer);saveTimer=setTimeout(()=>{if(current(owner,attempt))void save().catch(()=>{});},250);
  };
  $('continuation-inherit-context').onchange=async()=>{
    const checked=$('continuation-inherit-context').checked;if(busy||uncertain||!record||checked&&!target?.captureContext)return;const owner=target,attempt=serial;controls(true);
    try{record.context_copy_requested=checked;if(checked){const value=await owner.captureContext();if(!current(owner,attempt))return;if(!window.GuitingContextCopy.validSnapshot(value)||value.source_root_id!==owner.id)throw Error('context_invalid');record={...record,context_snapshot:value,context_copy_unavailable:false};}else{delete record.context_snapshot;record.context_copy_unavailable=false;}
      contextPreview(record.context_snapshot);await save();
    }catch{if(current(owner,attempt)){record.context_copy_requested=checked;record.context_copy_unavailable=checked;contextPreview(record.context_snapshot);$('continuation-inherit-context').checked=checked;$('continuation-draft-status').textContent='设置副本尚未确认，未开始创建；上次副本继续保留，可重新核对或取消复制。';void save(false).catch(()=>{});}}
    finally{if(current(owner,attempt))controls(false);}
  };
  $('continuation-context-refresh').onclick=()=>{$('continuation-inherit-context').checked=true;void $('continuation-inherit-context').onchange();};
  $('continuation-close').onclick=()=>{if(!busy)dialog.close();};
  dialog.addEventListener('cancel',event=>{if(busy)event.preventDefault();});
  dialog.addEventListener('close',()=>{if(dialog.open)return;++serial;++saveSerial;clearTimeout(saveTimer);saveTimer=null;target=null;registration=null;record=null;contextPreview(null);$('continuation-text').value='';$('continuation-source-list').replaceChildren();$('continuation-draft-status').textContent='';if(focus?.isConnected)focus.focus({preventScroll:true});});
  $('continuation-auto-rollover').onchange=async()=>{
    const owner=target,attempt=serial,enabled=$('continuation-auto-rollover').checked;if(!owner?.approveAutoRollover||busy||uncertain)return;controls(true);
    try{await save(false);await owner.approveAutoRollover(enabled);if(current(owner,attempt)){$('continuation-keep-chat').checked=!!owner.keepChat?.();$('continuation-keep-reading').checked=!!owner.keepChat?.()||!!owner.readingMode?.();$('continuation-auto-rollover-status').textContent=enabled?'本机一次许可已保存；关闭续窗包后才开始核对条件，材料仍未发送。':'本次许可已撤销。';}}
    catch{if(current(owner,attempt))$('continuation-auto-rollover-status').textContent='许可未确认；请核对来源、材料或原创建请求，不会重复自动建窗。';}
    finally{if(current(owner,attempt))controls(false);}
  };
  $('continuation-copy').onclick=()=>window.GuitingDialogs.copy($('continuation-text').value);
  $('continuation-keep-chat').onchange=async()=>{
    if(busy||uncertain||!target?.setKeepChat)return;const owner=target,attempt=serial,value=$('continuation-keep-chat').checked;controls(true);
    try{await owner.setKeepChat(value);if(current(owner,attempt)){$('continuation-keep-reading').checked=value||!!owner.readingMode?.();$('continuation-draft-status').textContent='对话入口选择已保存到本机；创建与发送仍需本人确认。';}}
    catch{if(current(owner,attempt)){$('continuation-keep-chat').checked=!!owner.keepChat?.();$('continuation-draft-status').textContent='对话入口选择未保存，请稍后重试。';}}
    finally{if(current(owner,attempt))controls(false);}
  };
  $('continuation-keep-reading').onchange=async()=>{
    if(busy||uncertain||!target?.setReadingMode)return;const owner=target,attempt=serial,value=$('continuation-keep-reading').checked;controls(true);
    try{await owner.setReadingMode(value);if(current(owner,attempt))$('continuation-draft-status').textContent='阅读选择已保存在当前设备；续窗仍需本人确认。';}
    catch{if(current(owner,attempt)){$('continuation-keep-reading').checked=!!owner.readingMode?.();$('continuation-draft-status').textContent='阅读选择未保存，请稍后重试。';}}
    finally{if(current(owner,attempt))controls(false);}
  };
  $('continuation-context-copy').onclick=()=>window.GuitingDialogs.copy($('continuation-context-value').textContent);
  $('continuation-refresh').onclick=()=>{if(busy||uncertain||!target?.isCurrent())return;if((record||unavailable)&&!confirm('放弃本机续窗包编辑及设置副本，重新读取当前设置与最近原文？'))return;void read();};
  $('continuation-create').onclick=async()=>{
    if(busy||uncertain||unavailable||!record||!target?.isCurrent())return;
    const text=$('continuation-text').value.trim();if(!text||text.length>12000)return;
    const owner=target,attempt=serial;controls(true);
    try{
      await save();if(!current(owner,attempt))return;
      if(!registration?.supported&&owner.saveContinuationDraft){record={...record,creation_unknown:true};await save(false);if(!current(owner,attempt))return;}
      $('continuation-draft-status').textContent='续窗包已保留，正在核对创建结果；尚未发送消息。';
      await owner.continueDraft(text,registration,record.context_snapshot);if(current(owner,attempt))dialog.close();
    }
    catch(error){if(current(owner,attempt)){
      if(error.message==='continuation_selection_changed')$('continuation-feedback').textContent='来源版本已变化。编辑仍保留，请复制后重新整理，或先回到原来的版本。';
      else if(error.message==='continuation_source_busy')$('continuation-feedback').textContent='请等本窗回复和待确认发送结束后再续窗，原稿仍保留；尚未创建新窗。';
      else if(error.message==='continuation_source_unavailable')$('continuation-feedback').textContent='本窗记录或回复状态尚未确认，未创建新窗。请联网同步后重试，原稿仍保留。';
      else if(error.message==='continuation_context_source_unavailable')$('continuation-feedback').textContent='设置副本不可用，尚未创建新窗。请重新勾选核对，或取消复制后再试。';
      else if(error.message==='continuation_storage'){if(record?.creation_unknown||owner.pendingContinuation?.())uncertain=true;$('continuation-feedback').textContent='本机保存尚未确认，请先复制续窗包；不会自动重新建窗。';}
      else{uncertain=true;const pending=owner.pendingContinuation?.();contextPreview(pending?.context_snapshot||record.context_snapshot);$('continuation-draft-status').textContent='续窗包已保留，创建及设置状态仍待核对。';$('continuation-sources').hidden=true;$('continuation-feedback').textContent=error.message==='continuation_context_target_changed'?'新窗设置已有不同内容，未覆盖。请核对设置副本，或停止后续复制再核对新窗。':error.message==='continuation_context_unconfirmed'?'设置复制尚未确认。原请求和副本已保留；核对只读取当前设置，不会重发已提交的复制请求。':registration?.supported?unknown:'新窗创建结果尚未确认，请先查看会话列表。续窗包仍在这里，可以复制保存。';}
    }}finally{if(current(owner,attempt))controls(false);}
  };
  $('continuation-reconcile').onclick=async()=>{
    if(busy||!uncertain||!target?.isCurrent()||!target.reconcileDraft)return;
    const owner=target,attempt=serial;controls(true);$('continuation-feedback').textContent='正在核对原创建请求…';
    try{await owner.reconcileDraft();if(current(owner,attempt))dialog.close();}
    catch(error){if(current(owner,attempt))$('continuation-feedback').textContent=error.message==='continuation_target_used'?'新窗已有消息、附件或其他草稿；为避免覆盖，续窗包仍保留在这里，可复制后手动核对。':error.message==='continuation_context_target_changed'?'新窗设置已有不同内容，未覆盖。可手动核对，或停止后续复制再核对新窗。':error.message==='continuation_context_unconfirmed'?'仍未确认设置复制，副本继续保留；不会重发已提交的复制请求。':'仍未确认创建结果，续窗包继续保留。请稍后核对，或复制后查看会话列表；不会重复建窗。';}
    finally{if(current(owner,attempt))controls(false);}
  };
  $('continuation-context-skip').onclick=async()=>{
    if(busy||!uncertain||!target?.reconcileDraft||!target?.pendingContinuation?.()?.context_snapshot)return;
    if(!confirm('停止后续设置复制并核对原建窗请求？此前提交的设置可能已生效；此操作不撤回已保存的设置，不会再次建窗或发送消息。'))return;
    const owner=target,attempt=serial;controls(true);try{await owner.reconcileDraft({skipContext:true});if(current(owner,attempt))dialog.close();}catch{if(current(owner,attempt))$('continuation-feedback').textContent='仍未确认新窗。停止复制的选择及原请求继续保留，可稍后核对。';}finally{if(current(owner,attempt))controls(false);}
  };
  window.addEventListener('guiting:auth-change',event=>{if(event.detail?.connected)return;++serial;++saveSerial;if(dialog.open)dialog.close();target=null;registration=null;record=null;contextPreview(null);$('continuation-text').value='';$('continuation-feedback').textContent='';$('continuation-draft-status').textContent='';$('continuation-source-list').replaceChildren();});
  window.GuitingContinuation=Object.freeze({open});
})();
