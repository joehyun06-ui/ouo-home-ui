/* Server MCP inventory, explicit local draft import and confirmation UI.
   Saving never connects to a plugin or executes its tools. */
(() => {
  'use strict';
  const $=s=>document.querySelector(s), ui=window.GuitingPreview;
  const dialog=$('#delete-dialog'), confirm=$('#delete-confirm'), cancel=$('#delete-cancel');
  let action=null, returnFocus=null;
  function askDelete({title='删除会话？',description,onDelete}) {
    if(dialog.open)return;
    returnFocus=document.activeElement;action=onDelete;dialog.dataset.busy='false';
    $('#delete-title').textContent=title;$('#delete-description').textContent=description;
    $('#delete-feedback').hidden=true;confirm.disabled=false;cancel.disabled=false;confirm.textContent='删除';
    dialog.showModal();cancel.focus();
  }
  cancel.onclick=()=>dialog.close();
  dialog.addEventListener('cancel',event=>{if(dialog.dataset.busy==='true')event.preventDefault();});
  dialog.addEventListener('close',()=>{action=null;if(returnFocus?.isConnected)returnFocus.focus();else {const heading=document.querySelector('.page:not([hidden]) h1');heading?.focus({preventScroll:true});}});
  confirm.onclick=async()=>{
    if(!action || dialog.dataset.busy==='true')return;
    dialog.dataset.busy='true';confirm.disabled=true;cancel.disabled=true;confirm.textContent='正在删除…';
    try {await action();dialog.close();}
    catch(error){$('#delete-feedback').textContent=error?.message || '未能完成删除，请稍后再试。';$('#delete-feedback').hidden=false;
      // Any retry must start with a new explicit confirmation and a fresh read.
      confirm.disabled=true;}
    finally {dialog.dataset.busy='false';cancel.disabled=false;confirm.textContent='删除';}
  };
  let renameAction=null, renameFocus=null;
  const rename=$('#rename-dialog');
  function askRename({value,onSave}) {
    if(rename.open)return;renameFocus=document.activeElement;renameAction=onSave;rename.dataset.busy='false';
    $('#rename-input').value=value;$('#rename-feedback').textContent='';$('#rename-save').disabled=false;$('#rename-cancel').disabled=false;
    rename.showModal();$('#rename-input').focus();$('#rename-input').select();
  }
  $('#rename-cancel').onclick=()=>rename.close();
  rename.addEventListener('cancel',e=>{if(rename.dataset.busy==='true')e.preventDefault();});
  rename.addEventListener('close',()=>{renameAction=null;if(renameFocus?.isConnected)renameFocus.focus();});
  $('#rename-form').onsubmit=async event=>{
    event.preventDefault();if(!renameAction||rename.dataset.busy==='true')return;
    const title=$('#rename-input').value.trim();if(!title||[...title].length>120){$('#rename-feedback').textContent='请填写 1–120 字的会话名称。';return;}
    rename.dataset.busy='true';$('#rename-save').disabled=true;$('#rename-cancel').disabled=true;
    try{await renameAction(title);rename.close();}catch(error){$('#rename-feedback').textContent=error.message;}
    finally{rename.dataset.busy='false';$('#rename-save').disabled=false;$('#rename-cancel').disabled=false;}
  };
  function sessionActions({rename:renameSession,remove,context,branches,budget,ledger,continuation,continuationLinks,continuationPending=false,memory,memoryReview}) {
    $('#session-context').disabled=!context;$('#session-context').onclick=()=>{$('#session-actions-dialog').close();context?.();};
    $('#session-branches').disabled=!branches;$('#session-branches').onclick=()=>{$('#session-actions-dialog').close();branches?.();};
    $('#session-budget').disabled=!budget;$('#session-budget').onclick=()=>{$('#session-actions-dialog').close();budget?.();};
    $('#session-ledger').disabled=!ledger;$('#session-ledger').onclick=()=>{$('#session-actions-dialog').close();ledger?.();};
    $('#session-memory').disabled=!memory;$('#session-memory').onclick=()=>{$('#session-actions-dialog').close();memory?.();};
    const reviewButton=$('#session-memory-review');
    reviewButton.hidden=!memoryReview;
    reviewButton.disabled=!memoryReview;
    reviewButton.onclick=()=>{$('#session-actions-dialog').close();memoryReview?.();};
    $('#session-continuation').disabled=!continuation;$('#session-continuation').onclick=()=>{$('#session-actions-dialog').close();continuation?.();};
    $('#session-continuation-links').disabled=!continuationLinks;$('#session-continuation-links').onclick=()=>{$('#session-actions-dialog').close();continuationLinks?.();};
    $('#session-continuation').textContent=continuationPending?'续窗包 · 创建待核对':'续窗包';
    $('#session-rename').disabled=!renameSession;$('#session-remove').disabled=!remove;
    $('#session-rename').onclick=()=>{$('#session-actions-dialog').close();renameSession?.();};
    $('#session-remove').onclick=()=>{$('#session-actions-dialog').close();remove?.();};
    $('#session-actions-dialog').showModal();
  }
  $('#session-settings').onclick=()=>{$('#session-actions-dialog').close();ui.showPage('profile');};
  function download(text,name,type='text/plain') {const url=URL.createObjectURL(text instanceof Blob?text:new Blob([text],{type})),a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
  async function copy(text) {try{await navigator.clipboard.writeText(text);ui.toast('已复制');}catch{ui.toast('复制受浏览器限制，可以在分享预览中手动选择文字。');}}
  const shareDialog=$('#share-dialog'),choices=$('#share-choices'),preview=$('#share-image'),shareFeedback=$('#share-feedback');
  const copyButton=$('#share-copy'),downloadButton=$('#share-download'),systemButton=$('#share-system');
  let sharing=null;
  function resetPreview(){
    sharing?.controller?.abort();
    if(preview.src)URL.revokeObjectURL(preview.src);
    preview.removeAttribute('src');preview.hidden=true;
    $('#share-text').value='';shareFeedback.textContent='';$('#share-retry').hidden=true;
  }
  function clearShare(){
    resetPreview();sharing=null;choices.replaceChildren();
    if(shareDialog.open)shareDialog.close();
  }
  shareDialog.addEventListener('close',()=>{if(!shareDialog.open)clearShare();});
  function reconcileShare(){
    if(sharing&&!sharing.current())clearShare();
  }
  for(const event of ['guiting:page-change','guiting:auth-change','pagehide'])window.addEventListener(event,clearShare);
  function share(text,{imageCount=0,readImage,current=()=>true,copyImage=false}={}){
    if(shareDialog.open||!current())return;
    clearShare();
    const hasText=!!text.trim(),first=hasText?-1:0;
    if(!hasText&&!imageCount)return;
    sharing={text,readImage,current,index:first};
    $('#share-title').textContent=copyImage?'复制图片':'分享消息';
    for(let index=first;index<imageCount;index++){
      const button=document.createElement('button');button.type='button';
      button.dataset.index=String(index);button.textContent=index<0?'文字':`图片 ${index+1}`;
      button.onclick=()=>showChoice(index);choices.append(button);
    }
    choices.hidden=choices.childElementCount<2;
    shareDialog.showModal();void showChoice(first);
  }
  async function showChoice(index){
    reconcileShare();if(!sharing||!shareDialog.open)return;
    resetPreview();
    const job=sharing={...sharing,index,file:null,controller:new AbortController()};
    const image=index>=0;
    for(const button of choices.children)button.setAttribute('aria-pressed',String(Number(button.dataset.index)===index));
    $('#share-note').textContent=image?'只导出当前预览的 PNG 图片，长边最多 4096 像素。动图取首帧，不含说明文字和原图链接。':'只分享这条消息的文字，附件不会一同分享。';
    $('#share-text').hidden=image;
    copyButton.textContent=image?'复制图片':'复制文字';downloadButton.textContent=image?'下载图片':'下载文本';
    copyButton.disabled=downloadButton.disabled=image;
    systemButton.hidden=image||!navigator.share;
    if(!image){$('#share-text').value=job.text;return;}
    shareFeedback.textContent='正在准备图片…';
    try{
      const file=await job.readImage(index,job.controller.signal);
      if(job!==sharing||!shareDialog.open||!job.current())return;
      preview.src=URL.createObjectURL(file);preview.alt=`图片 ${index+1} 预览`;preview.hidden=false;
      await preview.decode();
      if(job!==sharing||!shareDialog.open||!job.current())return;
      job.file=file;downloadButton.disabled=false;
      copyButton.disabled=!window.ClipboardItem||!navigator.clipboard?.write;
      try{systemButton.hidden=!navigator.share||!navigator.canShare?.({files:[file]});}catch{systemButton.hidden=true;}
      shareFeedback.textContent=copyButton.disabled?'浏览器不支持复制图片，可以下载后使用。':'';
    }catch{
      if(job!==sharing||!shareDialog.open)return;
      resetPreview();shareFeedback.textContent='暂时无法读取这张图片，请重试或选择其他内容。';$('#share-retry').hidden=false;
    }
  }
  $('#share-retry').onclick=()=>showChoice(sharing.index);
  // The exact preview is ready before the click, preserving browser user activation.
  function chosen(){
    reconcileShare();
    return shareDialog.open&&sharing&&(sharing.index<0||sharing.file)?sharing:null;
  }
  copyButton.onclick=async()=>{
    const job=chosen();if(!job)return;
    if(!job.file)return copy(job.text);
    try{
      await navigator.clipboard.write([new ClipboardItem({'image/png':job.file})]);
      if(job===sharing)shareFeedback.textContent='已复制图片';
    }catch{if(job===sharing)shareFeedback.textContent='浏览器未允许复制图片，可以下载后使用。';}
  };
  downloadButton.onclick=()=>{
    const job=chosen();if(!job)return;
    if(job.file)download(job.file,job.file.name);else download(job.text,'归汀-分享.txt');
  };
  systemButton.onclick=async()=>{
    const job=chosen();if(!job)return;
    try{await navigator.share(job.file?{files:[job.file]}:{title:'归汀',text:job.text});}
    catch(error){if(job===sharing&&error.name!=='AbortError')shareFeedback.textContent='暂时无法打开系统分享，可以复制或下载。';}
  };
  window.GuitingDialogs=Object.freeze({askDelete,askRename,sessionActions,copy,share,reconcileShare});
  $('#call-button').onclick=()=>{if(!window.GuitingLive?.openVoiceQuestion?.())$('#call-dialog').showModal();};

  const KEY='guiting_mcp_drafts_v1';let entries=[],editing='',loadFailed=false,remote=false,revision=0,busy=false,serial=0;
  const inspections=new Map();
  const policyDialog=$('#mcp-policy');
  const actionNames={read:'读取',write:'写入',delete:'删除',other:'其他'};
  const initialPolicy=()=>({blocked:['write','delete','other'],tools:[]});
  let policySession=null,policyCapable=false;
  function featureState(value){
    policyCapable=value;
    $('#mcp-sample').hidden=!value||!!editing;
    if(value)$('#mcp-storage-note').textContent='保存后先检测连接，再勾选工具。回到聊天，在「本窗插件与调用」保存选择。';
  }
  function updateOptions(){
    const stdio=$('#mcp-transport').value==='stdio';
    $('#mcp-env-label').textContent=stdio?'环境变量名（多个用逗号分隔）':'Bearer 环境变量名';
    let value;
    try{value=JSON.parse($('#mcp-options').value||'{}');}catch{return;}
    if(!value||typeof value!=='object'||Array.isArray(value))return;
    $('#mcp-startup').value=value.startup_timeout_sec??'';
    $('#mcp-timeout').value=value.tool_timeout_sec??'';
    $('#mcp-env').value=stdio?(Array.isArray(value.env_vars)?value.env_vars.join(', '):''):(value.bearer_token_env_var||'');
  }
  $('#mcp-options').oninput=updateOptions;
  function mergeOption(input){
    let value;
    try{value=JSON.parse($('#mcp-options').value||'{}');}catch{}
    if(!value||typeof value!=='object'||Array.isArray(value)){
      feedback('请先修复高级配置中的 JSON，再调整超时和环境变量名。',true);
      return;
    }
    const stdio=$('#mcp-transport').value==='stdio',raw=input.value.trim();
    const key={'mcp-startup':'startup_timeout_sec','mcp-timeout':'tool_timeout_sec','mcp-env':stdio?'env_vars':'bearer_token_env_var'}[input.id];
    if(!raw)delete value[key];
    else value[key]=input.id==='mcp-env'?(stdio?raw.split(/[,，\s]+/).filter(Boolean):raw):Number(raw);
    $('#mcp-options').value=JSON.stringify(value,null,2);
  }
  for(const id of ['#mcp-startup','#mcp-timeout','#mcp-env'])$(id).oninput=event=>mergeOption(event.target);
  $('#mcp-sample').onclick=()=>{
    if(!policyCapable||editing||busy)return;
    if($('#mcp-name').value||$('#mcp-url').value||$('#mcp-command').value||$('#mcp-server-id').value||
       $('#mcp-options').value.trim()!=='{}'||$('#mcp-args').value.trim()!=='[]'){
      feedback('请先保存或清空正在填写的配置。',true);return;
    }
    $('#mcp-name').value='字数统计';$('#mcp-transport').value='stdio';
    $('#mcp-command').value='guiting-text';$('#mcp-args').value='[]';transportFields();
    $('#mcp-name').focus();feedback('已填入内置工具。保存后可以检测连接。');
  };
  function currentPolicy(session){
    return policySession===session&&session.owner===serial&&session.revision===revision&&policyDialog.open;
  }
  function policyFeedback(text,error=false){
    $('#mcp-policy-feedback').textContent=text;$('#mcp-policy-feedback').dataset.error=String(error);
  }
  function updateRules(){
    if(!policySession)return;
    const {checks,rules}=policySession;
    let count=0;
    for(const {toggle,select,note,reason} of rules){
      const blocked=!checks[select.value].checked,allowed=toggle.checked&&!blocked&&!reason;
      if(allowed)count++;
      note.textContent=reason||(blocked?'动作未允许':allowed?'已勾选':'未勾选');
      note.dataset.allowed=String(allowed);
    }
    policyFeedback(count?'将开放 '+count+' 个工具，每次调用前单独确认。':'当前不开放任何工具。');
  }
  function openPolicy(item,check){
    if(busy||loadFailed||!policyCapable)return;
    const observed=inspections.get(item.id),saved=item.permissions||initialPolicy();
    const fresh=observed?.status==='reachable'&&!observed.truncated;
    const rules=[],checks={},session={item,owner:serial,revision,rules,checks};
    policySession=session;$('#mcp-policy-name').textContent=item.name+' · '+(item.transport==='stdio'?'STDIO':new URL(item.url).origin);
    const operations=$('#mcp-operation-list'),list=$('#mcp-rule-list');operations.replaceChildren();list.replaceChildren();
    for(const [action,label] of Object.entries(actionNames)){
      const row=document.createElement('label'),input=document.createElement('input');
      input.type='checkbox';input.value=action;input.checked=!saved.blocked.includes(action);input.onchange=updateRules;
      row.append(input,label);operations.append(row);checks[action]=input;
    }
    $('#mcp-read-only').onclick=()=>{
      for(const input of Object.values(checks))input.checked=input.value==='read';
      updateRules();
    };
    $('#mcp-policy-check').textContent=observed?'重新检测':'检测连接';
    $('#mcp-policy-check').onclick=async()=>{
      if(busy||!currentPolicy(session))return;
      for(const el of policyDialog.querySelectorAll('button:not([data-close-dialog]),input,select'))el.disabled=true;
      policyFeedback('正在读取工具，尚未调用…');
      await check();
      if(!currentPolicy(session))return;
      openPolicy(item,check);
      if(!inspections.has(item.id))policyFeedback($('#mcp-feedback').textContent,true);
    };
    const known=new Map(saved.tools.map(rule=>[rule.name,rule]));
    const tools=fresh?observed.tools:saved.tools;
    const missing=fresh?saved.tools.filter(t=>!tools.some(tool=>tool.name===t.name)).length:0;
    const note=$('#mcp-policy-note');
    note.textContent=fresh?'新工具或定义有变化的工具需要重新勾选。'+(missing?'本次缺少 '+missing+' 个旧工具，保存后将移除相应授权。':''):
      observed?.truncated?'工具列表不完整。请缩小插件返回范围后再检测。':
      observed?inspectionLabels[observed.status]+'。下面只显示已保存的权限。':
      saved.tools.length?'展示已保存的权限，检测可更新工具清单。':'先检测连接，读取可选工具。没有勾选的工具不会开放。';
    if(!item.permissions)note.textContent+=' 旧配置目前按原规则逐次确认，保存后仅开放勾选项。';
    for(const tool of tools){
      const prior=known.get(tool.name),same=prior?.digest===tool.digest;
      const suggested=tool.suggested_action||prior?.action||'other';
      const locked=item.options.disabled_tools?.includes(tool.name)||(item.options.enabled_tools&&!item.options.enabled_tools.includes(tool.name));
      const reason=tool.supported===false?'工具定义暂不支持':locked?'高级配置已禁用':'';
      const row=document.createElement('div'),label=document.createElement('label'),toggle=document.createElement('input');
      const select=document.createElement('select'),description=document.createElement('p'),state=document.createElement('small');
      row.className='mcp-rule';toggle.type='checkbox';toggle.checked=!reason&&same&&prior.enabled;
      toggle.disabled=!!reason;toggle.onchange=updateRules;toggle.value=tool.name;
      const name=document.createElement('strong');name.textContent=tool.name;label.append(toggle,name);
      for(const [key,text] of Object.entries(actionNames)){
        if(fresh&&(suggested==='delete'&&key!=='delete'||suggested==='write'&&!['write','delete'].includes(key)))continue;
        select.add(new Option(text,key));
      }
      select.value=same?prior.action:suggested;
      if(!select.value){select.value=suggested;toggle.checked=false;}
      select.disabled=!fresh||!!reason||select.options.length===1;select.onchange=updateRules;
      select.setAttribute('aria-label',tool.name+' 的动作');
      description.textContent=(prior&&!same?'定义已变化，请重新核对。':'')+(tool.description||'');
      row.append(label,select);
      if(description.textContent)row.append(description);
      row.append(state);list.append(row);rules.push({toggle,select,note:state,reason,tool});
    }
    $('#mcp-policy-save').disabled=!!observed?.truncated||(!fresh&&!item.permissions);
    $('#mcp-read-only').disabled=false;$('#mcp-policy-check').disabled=false;
    updateRules();
    if(!policyDialog.open)policyDialog.showModal();
    policyDialog.scrollTop=0;
  }
  $('#mcp-policy-form').onsubmit=async event=>{
    event.preventDefault();
    const session=policySession;
    if(!session||busy||!currentPolicy(session)||$('#mcp-policy-save').disabled)return;
    const {item,checks,rules}=session;
    const blocked=Object.keys(checks).filter(k=>!checks[k].checked);
    const tools=rules.filter(row=>row.tool.supported!==false).map(({toggle,select,tool})=>({
      name:tool.name,digest:tool.digest,enabled:!toggle.disabled&&toggle.checked,action:select.value
    }));
    try{
      const next=validate({...item,permissions:{blocked,tools}});
      for(const el of policyDialog.querySelectorAll('button:not([data-close-dialog]),input,select'))el.disabled=true;
      await save(entries.map(entry=>entry.id===item.id?next:entry));
      if(session.owner!==serial)return;
      if(policySession===session)policyDialog.close();
      feedback('权限已保存。请在本窗插件里核对并重新保存选择。');
      ui.toast('已保存工具权限');
    }catch(error){
      if(session.owner===serial){policyFeedback(error.message,true);feedback(error.message,true);}
    }
  };
  function clearPolicy(){
    policySession=null;$('#mcp-operation-list').replaceChildren();$('#mcp-rule-list').replaceChildren();
    $('#mcp-policy-name').textContent='';$('#mcp-policy-note').textContent='';policyFeedback('');
    $('#mcp-policy-check').onclick=null;$('#mcp-read-only').onclick=null;
  }
  policyDialog.addEventListener('close',()=>{if(!policyDialog.open)clearPolicy();});
  const inspectionLabels={stdio_not_registered:'仅支持已登记的 guiting-text，请清空参数、工作目录和环境变量',invalid_endpoint:'SSE 会话地址无效或与服务地址不同源',reachable:'检测通过',transport_not_supported:'此传输方式暂不支持检测',public_https_required:'检测需要公网 HTTPS 地址（443 端口）',credentials_not_connected:'凭据尚未接入',authentication_required:'服务要求授权',rate_limited:'服务请求过于频繁',server_unavailable:'插件服务暂时不可用',redirect_not_allowed:'请填写最终服务地址，不支持跳转',protocol_not_supported:'暂不支持此协议版本',protocol_error:'插件协议返回错误',invalid_response:'插件响应格式不正确',response_too_large:'工具列表超过响应大小限制',timeout:'检测超时',connection_failed:'连接失败，请核对地址后重试'};
  const feedback=(text,error=false)=>{$('#mcp-feedback').textContent=text;$('#mcp-feedback').dataset.error=String(error);};
  const validate=window.GuitingSettingsData.plugin;
  let credentialItem=null,credentialOwner=0,credentialRevision=0,credentialConfigRevision=0,credentialReady=false,credentialBusy=false;
  const credentialDialog=$('#mcp-credentials-dialog');
  let oauthReview=null,oauthCompleting=false;
  const OAUTH_PENDING='guiting_mcp_oauth_pending',OAUTH_CALLBACK='guiting_mcp_oauth_callback';
  function clearOAuthReview(){oauthReview=null;$('#mcp-oauth-review').hidden=true;$('#mcp-oauth-review-text').textContent='';}
  function credentialFeedback(text,error=false){$('#mcp-credentials-feedback').textContent=text;$('#mcp-credentials-feedback').dataset.error=String(error);}
  function credentialPending(value){credentialBusy=value;for(const el of credentialDialog.querySelectorAll('input,button:not([data-close-dialog])'))el.disabled=value||!credentialReady;$('#mcp-credentials-refresh').disabled=value;}
  function clearCredentialInputs(){for(const id of ['token','header-name','header-value'])$('#mcp-credentials-'+id).value='';for(const id of ['issuer','client-id'])$('#mcp-oauth-'+id).value='';clearOAuthReview();}
  function adoptCredential(value){
    if(value?.ok!==true||value.plugin_id!==credentialItem?.id||value.revision!==credentialConfigRevision||!Number.isSafeInteger(value.credential_revision)||value.credential_revision<0||typeof value.configured!=='boolean'||typeof value.bearer_configured!=='boolean'||!Array.isArray(value.header_names)||value.header_names.length>8||value.header_names.some(n=>typeof n!=='string'||!/^[a-z0-9][a-z0-9-]{0,79}$/.test(n))||new Set(value.header_names).size!==value.header_names.length||value.execution_enabled!==false)throw Error('密钥状态格式不正确，请刷新后重试。');
    credentialRevision=value.credential_revision;credentialReady=true;$('#mcp-credentials-status').textContent=value.configured?'已配置密钥 · 本窗插件中选择后可请求调用':'尚未配置密钥';$('#mcp-credentials-remove').hidden=!value.configured;
    const oauth=value.oauth;
    if(oauth&&(oauth.connected!==true||typeof oauth.issuer!=='string'||!Array.isArray(oauth.scopes)||oauth.scopes.some(s=>typeof s!=='string')))throw Error('授权状态格式不正确，请刷新后重试。');
    $('#mcp-oauth-status').textContent=oauth?`${oauth.reauthorization_required?'需要重新授权':'已连接'} · ${oauth.issuer}${oauth.scopes.length?' · 权限：'+oauth.scopes.join('、'):''}`:'支持 OAuth 的插件可以在服务商页面登录。';
    $('#mcp-oauth-login').textContent=oauth?'重新授权':'登录授权';$('#mcp-oauth-logout').hidden=!oauth;
    const list=$('#mcp-credentials-bound');list.replaceChildren();
    for(const name of [...(value.bearer_configured?['Bearer token']:[]),...value.header_names]){
      const row=document.createElement('div'),label=document.createElement('span'),remove=document.createElement('button');row.className='mcp-credential-row';label.textContent=name+' · 已配置';remove.type='button';remove.textContent='移除';remove.setAttribute('aria-label','移除认证 '+name);
      remove.onclick=()=>{if(credentialBusy||!credentialReady)return;const owner=credentialOwner;askDelete({title:'移除此认证信息？',description:`将移除 ${name}，其他认证信息保留。`,onDelete:async()=>{if(owner!==credentialOwner)throw Error('密钥页面已变化，请重新打开。');await changeCredential(false,name==='Bearer token'?{bearer_token:null}:{http_headers:{[name]:null}});}});};
      row.append(label,remove);list.append(row);
    }
  }
  async function loadCredential(){
    const owner=++credentialOwner;credentialReady=false;credentialPending(true);clearCredentialInputs();$('#mcp-credentials-bound').replaceChildren();credentialFeedback('');
    try{const value=await serverRequest({},`/app/mcp/plugins/${encodeURIComponent(credentialItem.id)}/credentials`);if(owner!==credentialOwner)return;adoptCredential(value);}
    catch(error){if(owner===credentialOwner){$('#mcp-credentials-status').textContent='暂时无法读取密钥状态';credentialFeedback(error.message,true);}}
    finally{if(owner===credentialOwner)credentialPending(false);}
  }
  function openCredentials(item){$('#mcp-oauth-section').hidden=item.transport!=='streamable-http';credentialItem=item;credentialConfigRevision=revision;$('#mcp-credentials-name').textContent=item.name+' · '+item.url;credentialDialog.showModal();void loadCredential();}
  credentialDialog.addEventListener('close',()=>{++credentialOwner;credentialItem=null;credentialReady=false;credentialBusy=false;clearCredentialInputs();$('#mcp-credentials-bound').replaceChildren();$('#mcp-credentials-name').textContent='';$('#mcp-credentials-status').textContent='';credentialFeedback('');});
  $('#mcp-credentials-refresh').onclick=()=>{if(!credentialBusy)void loadCredential();};
  $('#mcp-oauth-cancel').onclick=clearOAuthReview;
  $('#mcp-oauth-login').onclick=async()=>{
    if(credentialBusy||!credentialReady||!credentialItem)return;
    const owner=credentialOwner,id=credentialItem.id;
    const body={revision:credentialConfigRevision,credential_revision:credentialRevision};
    const clientId=$('#mcp-oauth-client-id').value.trim(),issuer=$('#mcp-oauth-issuer').value.trim();
    if(clientId||issuer){if(!clientId||!issuer){credentialFeedback('请同时填写服务商提供的 Issuer 和 Client ID。',true);return;}body.client_id=clientId;body.issuer=issuer;}
    credentialPending(true);clearOAuthReview();credentialFeedback('正在读取服务商授权信息…');
    try{
      const value=await serverRequest({method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)},`/app/mcp/plugins/${encodeURIComponent(id)}/oauth/start`);
      if(owner!==credentialOwner)return;
      const target=new URL(value.authorization_url);
      if(value.ok!==true||!/^[-_A-Za-z0-9]{43}$/.test(value.state)||!Number.isFinite(value.expires_at)||value.expires_at*1000<=Date.now()||target.protocol!=='https:'||target.username||target.password||typeof value.issuer!=='string'||!Array.isArray(value.scopes)||value.scopes.some(s=>typeof s!=='string'))throw Error('授权信息不完整，请重新发起登录。');
      oauthReview={...value,plugin_id:id};$('#mcp-oauth-review-text').textContent=`即将前往 ${target.origin}。授权来源：${value.issuer}。请求权限：${value.scopes.join('、')||'由服务商确认'}。授权成功会替换当前 Bearer token，自定义认证头保留。`;
      $('#mcp-oauth-review').hidden=false;credentialFeedback('请核对授权来源和权限。');
    }catch(error){if(owner===credentialOwner)credentialFeedback(error.message,true);}
    finally{if(owner===credentialOwner)credentialPending(false);}
  };
  $('#mcp-oauth-continue').onclick=async()=>{
    if(!oauthReview||credentialBusy)return;const owner=credentialOwner,flow=oauthReview;credentialPending(true);
    try{
      if(flow.expires_at*1000<=Date.now())throw Error('授权已过期，请重新发起登录。');
      await window.GuitingLive?.prepareUpdate();if(owner!==credentialOwner)return;
      sessionStorage.setItem(OAUTH_PENDING,JSON.stringify({state:flow.state,plugin_id:flow.plugin_id,expires_at:flow.expires_at}));sessionStorage.removeItem(OAUTH_CALLBACK);
      location.assign(flow.authorization_url);
    }catch(error){if(owner===credentialOwner){credentialFeedback(error.message||'无法保存授权进度，请检查浏览器存储后重试。',true);credentialPending(false);}}
  };
  $('#mcp-oauth-logout').onclick=()=>{
    if(!credentialReady||credentialBusy)return;const owner=credentialOwner;
    askDelete({title:'退出插件授权？',description:'归汀会删除此插件的 OAuth 令牌并停止使用授权，自定义认证头保留。服务商账户中的授权记录需要到服务商网站撤销。',onDelete:async()=>{
      if(owner!==credentialOwner||!credentialItem)throw Error('页面已变化，请重新打开。');
      credentialPending(true);clearOAuthReview();
      try{const value=await serverRequest({method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({revision:credentialConfigRevision,credential_revision:credentialRevision})},`/app/mcp/plugins/${encodeURIComponent(credentialItem.id)}/oauth/logout`);if(owner!==credentialOwner)return;adoptCredential(value);inspections.delete(credentialItem.id);render();credentialFeedback('已退出授权。');}
      catch(error){if(owner===credentialOwner){credentialReady=false;credentialFeedback(error.message,true);}throw error;}
      finally{if(owner===credentialOwner)credentialPending(false);}
    }});
  };
  async function finishOAuth(){
    if(oauthCompleting||!window.GuiTingProviderHost?.authenticated())return;
    let pending,response;
    try{pending=JSON.parse(sessionStorage.getItem(OAUTH_PENDING)||'null');response=JSON.parse(sessionStorage.getItem(OAUTH_CALLBACK)||'null');}catch{return;}
    if(!response)return;oauthCompleting=true;const attempt=serial;
    // Never automatically resend an authorization code after an uncertain reply.
    sessionStorage.removeItem(OAUTH_CALLBACK);sessionStorage.removeItem(OAUTH_PENDING);
    try{
      if(!pending||response.state!==pending.state||pending.expires_at*1000<Date.now())throw Error('授权已过期，请重新登录插件。');
      await serverRequest({method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(response)},'/app/mcp/oauth/complete');
      if(attempt!==serial||!window.GuiTingProviderHost?.authenticated())return;
      ui.showPage('profile');if(!$('#mcp-dialog').open)$('#mcp-dialog').showModal();await load();
      const item=entries.find(p=>p.id===pending.plugin_id);if(item)openCredentials(item);
      ui.toast('插件授权已保存。可以刷新状态或检测连接。');
    }catch(error){ui.toast(error.message||'授权结果暂时无法确认，请刷新插件密钥状态后核对。');}
    finally{oauthCompleting=false;}
  }
  window.addEventListener('guiting:auth-change',()=>{if(window.GuiTingProviderHost?.authenticated())setTimeout(()=>void finishOAuth(),0);else{sessionStorage.removeItem(OAUTH_PENDING);sessionStorage.removeItem(OAUTH_CALLBACK);}});
  setTimeout(()=>void finishOAuth(),0);
  async function changeCredential(remove=false,patch=null){
    if(!credentialReady||credentialBusy||!credentialItem)throw Error('请先刷新密钥状态。');
    const owner=credentialOwner,body={revision:credentialConfigRevision,credential_revision:credentialRevision};
    if(!remove){
      if(patch)Object.assign(body,patch);
      else{
        const token=$('#mcp-credentials-token').value,name=$('#mcp-credentials-header-name').value.trim(),secret=$('#mcp-credentials-header-value').value;
        if(token)body.bearer_token=token;
        if(name||secret){if(!name||!secret)throw Error('请同时填写请求头名称和密钥。');body.http_headers={[name]:secret};}
        if(!token&&!name)throw Error('请填写新的 Bearer token 或自定义认证头。');
      }
    }
    clearCredentialInputs();credentialPending(true);credentialFeedback('');
    try{const value=await serverRequest({method:remove?'DELETE':'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)},`/app/mcp/plugins/${encodeURIComponent(credentialItem.id)}/credentials`);if(owner!==credentialOwner)return;adoptCredential(value);inspections.delete(credentialItem.id);render();credentialFeedback(remove?'已移除密钥。':'密钥已保存，可返回检测连接。');}
    catch(error){if(owner===credentialOwner){credentialReady=false;credentialFeedback(error.message,true);}throw error;}
    finally{if(owner===credentialOwner)credentialPending(false);}
  }
  $('#mcp-credentials-form').onsubmit=async event=>{event.preventDefault();const owner=credentialOwner;try{await changeCredential();}catch(error){if(owner===credentialOwner)credentialFeedback(error.message,true);}};
  $('#mcp-credentials-remove').onclick=()=>{const owner=credentialOwner;askDelete({title:'移除全部插件密钥？',description:'移除后，连接检测和后续调用都不再携带此插件的 Bearer token 和自定义认证头。',onDelete:async()=>{if(owner!==credentialOwner)throw Error('密钥页面已变化，请重新打开。');await changeCredential(true);}});};
  function localEntries(){const saved=JSON.parse(localStorage.getItem(KEY) || '{"version":1,"plugins":[]}');
      if(saved.version!==1 || !Array.isArray(saved.plugins) || saved.plugins.length>50)throw new Error('invalid');
      return saved.plugins.map(validate);
  }
  function pending(value){busy=value;for(const el of $('#mcp-dialog').querySelectorAll('button:not([data-close-dialog]),input,select,textarea'))el.disabled=value;$('#mcp-save').disabled=value||loadFailed;$('#mcp-export').disabled=value||loadFailed;$('#mcp-import').disabled=value||loadFailed;}
  function adopt(value){if(value?.ok!==true||value.contract_version!==1||value.storage!=='server'||value.execution_enabled!==false||!Number.isSafeInteger(value.revision)||value.revision<0||!Array.isArray(value.plugins)||value.plugins.length>50)throw Error('invalid');entries=value.plugins.map(validate);revision=value.revision;featureState(value.action_policy===1);}
  async function serverRequest(options={},path='/app/mcp/settings'){
    const host=window.GuiTingProviderHost;if(!host?.authenticated())throw Error('请先连接归汀。');
    const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),20000);
    try{const response=await host.request(path,{cache:'no-store',...options,signal:controller.signal});const data=await response.json();
      const credentialErrors={mcp_header_invalid:'请求头名称只能包含英文字母、数字和短横线。',mcp_header_reserved:'此请求头由连接协议管理，不能自定义。Authorization 请使用 Bearer token 栏。',mcp_header_value_invalid:'密钥需为可打印的英文字符，不能含换行或首尾空格。',mcp_headers_invalid:'最多保存 8 个请求头，名称不能重复，内容合计不能超过 16 KB。',mcp_bearer_invalid:'Bearer token 不能含空格、换行或非英文字符。'};
      const oauthErrors={mcp_oauth_client_registration_required:'此服务暂不支持自动识别归汀。请先在服务商注册公开客户端，并填写 Issuer 和 Client ID。',mcp_oauth_public_client_required:'此服务要求 Client Secret；归汀目前仅支持公开客户端的 PKCE 授权。',mcp_oauth_pkce_required:'此服务未声明支持 PKCE S256，暂时不能安全登录。',mcp_oauth_issuer_mismatch:'授权来源不匹配，请核对 Issuer 后重新登录。',mcp_oauth_authorization_denied:'授权已取消或被服务商拒绝。',mcp_oauth_flow_expired:'这次授权已过期或已使用，请重新登录。',mcp_oauth_reauthorization_required:'授权需要更新，请重新授权。'};
      if(!response.ok&&path.includes('/oauth/'))throw Error(oauthErrors[data.error]||(response.status===409?'配置已变化，请刷新后重新授权。':'无法确认授权结果，请刷新密钥状态后核对；需要时重新发起授权。'));
      if(!response.ok&&data.error==='mcp_secret_in_config')throw Error('配置里疑似有密钥，请移除并在「密钥」中单独保存。');
      if(!response.ok)throw Error(path.endsWith('/credentials')&&Object.hasOwn(credentialErrors,data.error)?credentialErrors[data.error]:response.status===409?'配置已在其他设备修改；请刷新后再编辑。':path.endsWith('/credentials')?'暂时无法确认密钥状态，请刷新后核对；新密钥需要重新输入。':path.endsWith('/inspect')?'检测暂时无法完成，请稍后重试。':'暂时无法确认保存结果，请刷新服务器配置后核对。');return data;}finally{clearTimeout(timer);}
  }
  async function load() {
    const attempt=++serial;inspections.clear();featureState(false);remote=!!window.GuiTingProviderHost?.authenticated();pending(true);loadFailed=true;
    $('#mcp-storage-note').textContent=remote?'配置保存在归汀服务器，可在其他设备刷新读取。保存不会连接插件或启用工具调用。':'尚未连接归汀；这里保存的是本机草稿。连接后可手动导入服务器。';
    $('#mcp-refresh').textContent=remote?'刷新服务器配置':'刷新本机配置';$('#mcp-import').hidden=!remote;
    $('#mcp-storage-footnote').textContent=remote?'旧本机草稿会保留为备份；导入前请核对配置。':'本机草稿在清除网站数据后会丢失。';
    try{if(remote){const value=await serverRequest();if(attempt!==serial)return;adopt(value);}else entries=localEntries();loadFailed=false;feedback('');}
    catch{if(attempt===serial){entries=[];feedback(remote?'服务器配置读取失败，请联网后刷新；不会切回本机覆盖服务器。':'本机插件配置读取失败，请保留网站数据并稍后重试。',true);}}
    finally{if(attempt===serial){render();pending(false);}}
  }
  async function save(next) {
    if(loadFailed||busy)throw new Error('请先刷新并成功读取配置。');
    const attempt=serial;pending(true);
    try{
      if(remote){const value=await serverRequest({method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({revision,plugins:next})});if(attempt!==serial)throw Error('登录状态已变化。');adopt(value);}
      else{localStorage.setItem(KEY,JSON.stringify({version:1,plugins:next}));entries=next;}
      inspections.clear();render();
    }catch(error){if(attempt===serial&&remote)loadFailed=true;throw error;}
    finally{if(attempt===serial)pending(false);}
  }
  function resetForm() {
    editing='';$('#mcp-form').reset();transportFields();$('#mcp-sample').hidden=!policyCapable;$('#mcp-form-title').textContent='添加插件';$('#mcp-save').textContent='保存配置';$('#mcp-cancel-edit').hidden=true;
  }
  function render() {
    const list=$('#mcp-list');list.replaceChildren();
    if(!entries.length){const empty=document.createElement('p');empty.className='live-empty';empty.textContent=loadFailed?'插件配置暂时无法读取':'还没有插件，添加一个喜欢的服务吧。';list.append(empty);return;}
    for(const item of entries) {
      const row=document.createElement('div');row.className='mcp-card';row.dataset.pluginId=item.id;
      const title=document.createElement('strong');title.textContent=item.name;
      const status=document.createElement('span');status.className='mcp-status';status.textContent=remote?'服务器已保存 · 未连接 · '+(item.enabled?'计划启用':'计划停用'):(item.enabled?'待接入 · 计划启用':'待接入 · 计划停用');
      const url=document.createElement('p');url.className='mcp-address';url.textContent=item.url || [item.command,...item.args].join(' ');
      const transport=document.createElement('small');transport.textContent=item.transport==='sse'?'SSE':item.transport==='stdio'?'STDIO':'Streamable HTTP';
      const actions=document.createElement('div');actions.className='dialog-actions';
      const edit=document.createElement('button');edit.type='button';edit.textContent='编辑';edit.setAttribute('aria-label',`编辑 ${item.name}`);
      edit.onclick=()=>{editing=item.id;$('#mcp-sample').hidden=true;$('#mcp-name').value=item.name;$('#mcp-url').value=item.url || '';$('#mcp-server-id').value=item.serverId;$('#mcp-command').value=item.command||'';$('#mcp-args').value=JSON.stringify(item.args||[]);$('#mcp-options').value=JSON.stringify(item.options||{},null,2);$('#mcp-transport').value=item.transport;$('#mcp-enabled').checked=item.enabled;transportFields();
        $('#mcp-form-title').textContent='编辑插件';$('#mcp-save').textContent='保存修改';$('#mcp-cancel-edit').hidden=false;feedback('');$('#mcp-name').focus();};
      const remove=document.createElement('button');remove.type='button';remove.textContent='移除';remove.setAttribute('aria-label',`移除 ${item.name}`);
      remove.onclick=()=>{const owner=serial;askDelete({title:'移除插件配置？',description:`将从${remote?'归汀服务器（其他设备刷新后同步）':'本机'}移除“${item.name}”的配置。`,onDelete:async()=>{if(owner!==serial)throw Error('配置已变化，请重新打开。');await save(entries.filter(value=>value.id!==item.id));if(editing===item.id)resetForm();feedback('已移除插件配置。');}});};
      actions.append(edit,remove);row.append(title,status,url,transport,actions);list.append(row);
      if(remote){
        if(policyCapable){
          status.textContent=(item.enabled?'已启用':'已停用')+' · '+(item.permissions?'已选 '+item.permissions.tools.filter(t=>t.enabled&&!item.permissions.blocked.includes(t.action)).length+' 个工具':'逐次确认 · 尚未限制工具');
          url.textContent=item.transport==='stdio'?item.command:new URL(item.url).origin;
          const toggle=document.createElement('button');toggle.type='button';toggle.textContent=item.enabled?'停用':'启用';
          toggle.setAttribute('aria-label',toggle.textContent+' '+item.name);
          toggle.onclick=async()=>{
            if(busy||loadFailed)return;
            const owner=serial;
            try{
              await save(entries.map(p=>p.id===item.id?{...p,enabled:!p.enabled}:p));
              if(editing===item.id)$('#mcp-enabled').checked=!item.enabled;
              feedback('插件状态已更新。请在本窗插件里核对并重新保存选择。');
            }catch(error){if(owner===serial)feedback(error.message,true);}
          };
          actions.prepend(toggle);
        }
        if(item.transport==='streamable-http'||policyCapable&&item.transport==='sse'){const key=document.createElement('button');key.type='button';key.textContent='密钥';key.setAttribute('aria-label',`管理密钥 ${item.name}`);key.onclick=()=>{if(!busy&&!loadFailed)openCredentials(item);};actions.prepend(key);}
        const check=document.createElement('button');check.type='button';check.textContent='检测连接';check.setAttribute('aria-label',`检测 ${item.name}`);actions.prepend(check);
        check.onclick=async()=>{
          if(busy||loadFailed)return;
          const owner=serial,expectedRevision=revision;inspections.delete(item.id);render();pending(true);feedback('正在检测连接并读取工具列表…');
          try{
            const value=await serverRequest({method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({revision:expectedRevision})},`/app/mcp/plugins/${encodeURIComponent(item.id)}/inspect`);
            if(owner!==serial)return;
            if(value?.ok!==true||value.plugin_id!==item.id||value.revision!==expectedRevision||value.execution_enabled!==false||!Object.hasOwn(inspectionLabels,value.status)||!Array.isArray(value.tools)||value.tools.length>100||value.tools.some(t=>typeof t?.name!=='string'||typeof t.description!=='string')||!Number.isFinite(Date.parse(value.checked_at)))throw Error('检测结果格式不正确，请稍后重试。');
            if(policyCapable&&value.tools.some(t=>!Object.hasOwn(actionNames,t.suggested_action)||typeof t.supported!=='boolean'||typeof t.digest!=='string'||!/^[a-f0-9]{64}$/.test(t.digest)))throw Error('工具权限信息不完整，请重新检测。');
            inspections.set(item.id,value);feedback('检测结束；未启用工具调用。');
          }catch(error){if(owner===serial)feedback(error.name==='AbortError'?'检测超时，请稍后重试。':error.message,true);}
          finally{if(owner===serial){render();pending(false);}}
        };
        if(policyCapable){
          const policy=document.createElement('button');policy.type='button';policy.textContent='工具与权限';
          policy.setAttribute('aria-label','工具与权限 '+item.name);
          policy.onclick=()=>openPolicy(item,check.onclick);actions.prepend(policy);
        }
        const observed=inspections.get(item.id);
        if(observed){
          status.textContent=`${inspectionLabels[observed.status]} · ${new Date(observed.checked_at).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'})} 检测`;
          const details=document.createElement('details');details.className='mcp-tools';
          const summary=document.createElement('summary');summary.textContent=`可用工具 ${observed.tools.length}${observed.truncated?'（部分）':''} · 仅预览`;details.append(summary);
          const note=document.createElement('p');note.textContent=observed.status==='reachable'?`本次检测结果${observed.protocol_version?' · 协议 '+observed.protocol_version:''}。不会持续连接；工具名称和说明由插件提供。`:'检测未完成，暂时没有工具列表。';details.append(note);
          for(const tool of observed.tools){const entry=document.createElement('div'),name=document.createElement('strong'),description=document.createElement('p');name.textContent=tool.name;description.textContent=tool.description;entry.append(name,description);details.append(entry);}
          row.append(details);
        }
      }
    }
  }
  document.querySelectorAll('[data-open-mcp]').forEach(button=>button.addEventListener('click',()=>{resetForm();$('#mcp-dialog').showModal();void load();}));
  function transportFields(){const stdio=$('#mcp-transport').value==='stdio';$('#mcp-http-fields').hidden=stdio;$('#mcp-stdio-fields').hidden=!stdio;$('#mcp-url').required=!stdio;$('#mcp-command').required=stdio;updateOptions();}
  $('#mcp-transport').onchange=transportFields;
  $('#mcp-refresh').onclick=()=>{if(!busy){resetForm();void load();}};
  $('#mcp-import').onclick=async()=>{if(busy||loadFailed||!remote)return;try{const drafts=localEntries(),next=[...entries];let added=0;for(const draft of drafts){const same=next.find(p=>p.id===draft.id);if(same&&JSON.stringify(same)===JSON.stringify(draft))continue;if(next.some(p=>p.id===draft.id||p.serverId===draft.serverId||draft.url&&p.url===draft.url))throw Error('本机草稿与服务器配置重复，请先编辑或移除重复项再导入。');next.push(policyCapable&&!draft.permissions?{...draft,permissions:initialPolicy()}:draft);added++;}if(next.length>50)throw Error('最多保存 50 个插件配置。');if(added)await save(next);feedback(added?`已导入 ${added} 个配置，原本机草稿保留。`:'没有待导入的新草稿。');}catch(error){feedback(error.message,true);}};
  $('#mcp-export').onclick=()=>{try{if(loadFailed)throw new Error('请先成功读取配置。');download(window.GuitingSettingsData.toml(entries),'guiting-mcp.toml');feedback('已导出。请在服务端核对并部署后使用。');}catch(error){feedback(error.message,true);}};
  $('#mcp-cancel-edit').onclick=()=>{resetForm();feedback('');};
  $('#mcp-form').onsubmit=async event=>{
    event.preventDefault();
    try {
      if(!editing && entries.length>=50)throw new Error('最多保存 50 个插件配置。');
      const old=entries.find(p=>p.id===editing);
      const permissions=old?.permissions||(!editing&&policyCapable?initialPolicy():null);
      const value=validate({...(permissions?{permissions}:{}),id:editing,name:$('#mcp-name').value,url:$('#mcp-url').value,transport:$('#mcp-transport').value,enabled:$('#mcp-enabled').checked,serverId:$('#mcp-server-id').value.trim(),command:$('#mcp-command').value,args:JSON.parse($('#mcp-args').value||'[]'),options:JSON.parse($('#mcp-options').value||'{}')});
      if(old?.permissions){
        const binding=p=>JSON.stringify([p.serverId,p.transport,p.url,p.command,p.args,p.options.cwd,p.options.env_vars,p.options.env_http_headers,p.options.bearer_token_env_var]);
        if(binding(old)!==binding(value))value.permissions.tools=[];
      }
      if(entries.some(item=>item.id!==editing && (item.serverId===value.serverId || (value.url && item.url===value.url))))throw new Error('这个服务地址已经添加，可以直接编辑已有配置。');
      if(editing && !entries.some(item=>item.id===editing))throw new Error('此配置已在其他页面移除，请取消编辑后重新添加。');
      await save(editing ? entries.map(item=>item.id===editing?value:item) : [...entries,value]);resetForm();if(policyCapable){$('#mcp-list').querySelector('[data-plugin-id="'+CSS.escape(value.id)+'"]')?.scrollIntoView({block:'nearest'});ui.toast('配置已保存，请检测并核对工具权限');}
      feedback(remote?'配置已保存在服务器；插件尚未连接。':'配置已保存在本机，待后端接入后生效。');
    }catch(error){feedback(error instanceof SyntaxError?'JSON 格式有误，请检查括号和引号。':error.message,true);}
  };
  window.addEventListener('storage',event=>{if(!remote&&!busy&&(event.key===KEY||event.key===null))void load();});
  window.addEventListener('guiting:auth-change',()=>{++serial;++credentialOwner;featureState(false);clearPolicy();if(policyDialog.open)policyDialog.close();clearCredentialInputs();if(credentialDialog.open)credentialDialog.close();inspections.clear();entries=[];loadFailed=true;busy=false;resetForm();render();pending(false);if($('#mcp-dialog').open)$('#mcp-dialog').close();});
  const MEMORY='guiting_memory_connection_v1';let memorySaved=null,memoryFailed=false;
  function memoryFeedback(message,error=false){$('#memory-feedback').textContent=message;$('#memory-feedback').dataset.error=String(error);}
  function loadMemory(){try{const raw=JSON.parse(localStorage.getItem(MEMORY)||'null');if(raw&&raw.version!==1)throw new Error();memorySaved=raw?window.GuitingSettingsData.memory(raw.connection):null;memoryFailed=false;
    $('#memory-form').reset();for(const [id,key] of [['name','name'],['url','url'],['kind','kind'],['namespace','namespace'],['auth','authEnv']])$('#memory-'+id).value=memorySaved?.[key]|| (id==='kind'?'http':'');$('#memory-enabled').checked=memorySaved?.enabled!==false;
    $('#memory-delete').disabled=!memorySaved;$('#memory-save').disabled=false;
  }catch{memoryFailed=true;$('#memory-save').disabled=true;$('#memory-delete').disabled=true;memoryFeedback('本机配置读取失败，请保留网站数据并稍后重试。',true);}}
  document.querySelectorAll('[data-open-memory]').forEach(button=>button.onclick=()=>{memoryFeedback('');loadMemory();$('#memory-dialog').showModal();});
  $('#memory-refresh').onclick=()=>{loadMemory();if(!memoryFailed)memoryFeedback('已刷新本机连接配置。');};
  $('#memory-form').onsubmit=event=>{event.preventDefault();if(memoryFailed)return;try{const value=window.GuitingSettingsData.memory({name:$('#memory-name').value,url:$('#memory-url').value,kind:$('#memory-kind').value,namespace:$('#memory-namespace').value,authEnv:$('#memory-auth').value,enabled:$('#memory-enabled').checked});localStorage.setItem(MEMORY,JSON.stringify({version:1,connection:value}));loadMemory();memoryFeedback('连接配置已保存，待记忆库完成后接入。');}catch(error){memoryFeedback(error.message||'保存失败',true);}};
  $('#memory-delete').onclick=()=>askDelete({title:'删除记忆库连接配置？',description:'只删除此浏览器保存的连接信息。记忆库中的内容不会删除。',onDelete:()=>{localStorage.removeItem(MEMORY);loadMemory();memoryFeedback('已删除连接配置。');}});
  window.addEventListener('storage',event=>{if((event.key===MEMORY||event.key===null)&&$('#memory-dialog').open){loadMemory();if(!memoryFailed)memoryFeedback('配置已在其他页面更新。');}});
})();

