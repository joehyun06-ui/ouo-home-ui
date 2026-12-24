/* Session opt-in and one-use confirmations. Private actions stay on the server. */
(() => {
  'use strict';
  const $=s=>document.querySelector(s), dialog=$('#mcp-chat-dialog'), list=$('#mcp-chat-actions');
  const labels={pending:'等待确认',approved:'已确认，准备执行',executing:'正在执行',completed:'已完成',failed:'未完成',denied:'已取消',cancelled:'已取消',expired:'确认已过期',unknown:'结果待核对 · 不会自动重试'};
  const actionNames={read:'读取',write:'写入',delete:'删除',other:'其他'};
  let actionVersion=0;
  let scope=null,epoch=0,settings=null,busy=false,reading=false,ready=false,fingerprint='',timer=null,actions=[];
  const host=()=>window.GuiTingProviderHost;
  const enableButton=$('#mcp-chat-enable');
  let upgradeRevision=null;
  function offerUpgrade(revision){
    upgradeRevision=typeof revision==='string'&&/^[a-f0-9]{64}$/.test(revision)?revision:null;
    enableButton.hidden=!upgradeRevision;
  }
  function current(owner){return owner===epoch&&scope?.sid===host()?.sessionId()&&host()?.authenticated();}
  function feedback(text){$('#mcp-chat-feedback').textContent=text;}
  function updateLabel(label,warning=false){
    $('#mcp-chat-label').textContent=label;
    const tools=$('#chat-tools-button');
    tools.toggleAttribute('data-plugin-warning',warning);
    tools.title=warning?'聊天工具，插件需刷新':'聊天工具';
    if(warning)tools.setAttribute('aria-description','插件需刷新');
    else tools.removeAttribute('aria-description');
  }
  function controls(){
    $('#mcp-chat-save').disabled=busy||!ready||!scope?.online;
    $('#mcp-chat-refresh').disabled=busy;
    enableButton.disabled=busy||!upgradeRevision||!scope?.online||!!scope.generationActive;
    for(const input of $('#mcp-chat-plugins').querySelectorAll('input'))input.disabled=busy||!ready||!scope?.online;
    for(const button of list.querySelectorAll('button'))button.disabled=busy||!ready||!scope?.online;
  }
  async function request(path,options={}){
    if(!host()?.authenticated())throw Error('请先连接归汀。');
    const controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),path.endsWith('/enable-tools')?35000:20000);
    try{
      const response=await host().request(path,{...options,cache:'no-store',signal:controller.signal});
      if(!response.ok)throw Error(response.status===409?'状态已变化，请刷新后核对。':'暂时无法确认结果，请刷新核对。');
      const data=await response.json();
      if(path==='/app/listening'){
        if(data?.ok!==true||data.version!==1||typeof data.rev!=='string'||typeof data.codex_session!=='string')
          throw Error('插件状态格式不正确，请刷新核对。');
        return data;
      }
      if(data?.ok!==true||data.contract_version!==1||data.api_session!==scope?.sid)throw Error('插件状态格式不正确，请刷新核对。');
      return data;
    }catch(error){
      if(['状态已变化，请刷新后核对。','插件状态格式不正确，请刷新核对。'].includes(error?.message))throw error;
      throw Error('暂时无法确认结果，请刷新核对。');
    }finally{clearTimeout(timeout);}
  }
  function path(){return '/app/sessions/'+encodeURIComponent(scope.sid)+'/mcp';}
  function renderActions(values){
    if(!Array.isArray(values)||values.length>24||values.some(a=>!a||typeof a.id!=='string'||!Number.isSafeInteger(a.revision)||!Object.hasOwn(labels,a.status)||typeof a.tool_name!=='string'||typeof a.url!=='string'||!a.arguments||typeof a.arguments!=='object'))throw Error('工具操作格式不正确。');
    // Older servers may still return full payloads. Never retain those in the history UI.
    values=values.map(a=>({...a,result:null,arguments:a.status==='pending'?a.arguments:{},url:a.status==='pending'?a.url:''}));
    actions=values;
    const pending=values.filter(a=>a.status==='pending').length;
    $('#mcp-chat-notice').hidden=!pending;
    $('#mcp-chat-notice').textContent=pending?'有 '+pending+' 项插件调用待确认':'';
    updateLabel(pending?'插件 · 待确认':'插件');
    const next=JSON.stringify(values);if(next===fingerprint)return;fingerprint=next;list.replaceChildren();
    if(!values.length){const p=document.createElement('p');p.className='sheet-intro';p.textContent='还没有外部插件调用。';list.append(p);}
    for(const value of values){
      const card=document.createElement('section');card.className='mcp-card';card.dataset.actionId=value.id;
      const title=document.createElement('h3');title.textContent=value.plugin_name+' · '+value.tool_name;
      const status=document.createElement('p');status.className='mcp-status';status.textContent=labels[value.status];
      const source=document.createElement('small');source.textContent='对应消息 #'+value.message_id;
      const action=Object.hasOwn(actionNames,value.action)?value.action:'other';
      const badge=document.createElement('span');badge.className='mcp-action-kind';badge.dataset.kind=action;
      badge.textContent=actionNames[action];
      card.append(badge,title,status,source);
      if(value.status==='pending'){
        const address=document.createElement('p');address.className='mcp-address';
        if(value.transport==='stdio')address.textContent='归汀内置 · guiting-text';
        else{try{address.textContent=new URL(value.url).origin;}catch{address.textContent='请核对插件地址';}}
        const details=document.createElement('details');details.open=true;
        const summary=document.createElement('summary');summary.textContent='发送给插件的参数';
        const args=document.createElement('pre');args.textContent=JSON.stringify(value.arguments,null,2);details.append(summary,args);
        card.append(address,details);
        const note=document.createElement('p');note.className='field-note';
        note.textContent=({write:'此操作可能修改数据。',delete:'此操作可能删除数据且无法恢复。',other:'请核对工具用途和发送内容。'}[action]||'')+'确认后才会发送参数，仅授权这一次。';
        const buttons=document.createElement('div');buttons.className='dialog-actions';
        for(const [decision,label] of [['deny','取消'],['approve','确认执行']]){
          const button=document.createElement('button');button.type='button';button.textContent=label;button.dataset.decision=decision;
          button.onclick=()=>void decide(value,decision);buttons.append(button);
        }
        card.append(note,buttons);
      }
      list.append(card);
    }
    controls();
  }
  async function readActions(){
    if(reading||busy||!scope?.online)return;
    const owner=epoch,version=++actionVersion;reading=true;
    try{const value=await request(path()+'/actions');if(current(owner)&&version===actionVersion)renderActions(value.actions);}
    catch(error){if(current(owner)&&version===actionVersion){ready=false;controls();$('#mcp-chat-notice').hidden=true;updateLabel('插件 · 需刷新',true);if(dialog.open)feedback(error.message);}}
    finally{if(owner===epoch)reading=false;}
  }
  // A single built-in, scoped to this Codex chat. Its permission is independent of external MCP selection.
  const musicCard=$('#mcp-listening'),musicToggle=$('#mcp-listening-toggle');
  let music=null,musicBusy=false,musicOrder=0;
  function clearMusic(){
    music=null;musicBusy=false;musicOrder++;
    musicCard.hidden=true;
    $('#mcp-listening-state').textContent=$('#mcp-listening-note').textContent='';
    musicToggle.disabled=true;
  }
  function canShowMusic(){
    return dialog.open && scope?.provider==='codex' && scope.online && !window.GuitingPrivacy?.locked &&
      !window.GuitingPrivacy?.blocked?.(scope.sid);
  }
  function paintMusic(value){
    const here=value.codex_session===scope.sid;
    const other=!!(value.codex_session && !here || value.session && value.session!==scope.sid);
    music={rev:value.rev,here,other};
    musicCard.hidden=false;
    const live=value.phase==='live',idle=value.phase==='idle';
    musicToggle.hidden=!value.account;
    musicToggle.disabled=!value.account || value.phase==='joining' && !here;
    musicToggle.textContent=here?'停止点歌':other?'改到本窗':!idle&&!value.session?'同步并允许点歌':'允许点歌';
    musicToggle.setAttribute('aria-pressed',String(here));
    $('#mcp-listening-open').textContent=value.account?'打开一起听':'连接网易云';
    $('#mcp-listening-state').textContent=!value.account?'未连接':here?
      (live?'本窗已开启':idle?'本窗可搜歌':'等待进房'):other?'其他窗口':'未开启';
    $('#mcp-listening-note').textContent=!value.account?'连接网易云后，可以让晏川在聊天时选歌。':
      here?(idle?'晏川可以主动搜歌。开始一起听时勾选同步到本窗，进房后就能加队、切歌。':
        '晏川可在回复时搜歌、加队和切歌。切歌会同步到双方。结束房间后自动关闭。'):
      idle?'开启后，晏川可以主动搜歌。房间同步到本窗后，还能直接加队、切歌。':
      '开启后，曲目和歌词会同步到本窗。晏川能主动搜歌、加队和切歌，无需逐首确认。';
  }
  async function musicRequest(change=false){
    if(!canShowMusic() || musicBusy || (change && !music))return;
    const owner=epoch,serial=++musicOrder;
    const active=()=>serial===musicOrder && current(owner) && canShowMusic();
    if(change){
      if(music.other && !music.here && !confirm('把一起听切换到本窗？原窗口的点歌和曲目同步会停止。'))return;
      musicBusy=true;musicToggle.disabled=true;
    }
    try{
      const options=change?{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({op:'codex',session:music.here?'':scope.sid,rev:music.rev})}:{};
      const value=await request('/app/listening',options);
      if(!active())return;
      paintMusic(value);
      if(change)feedback(music.here?'本窗已允许点歌，下一条消息起生效。':'已停止点歌，原有曲目同步保持不变。');
    }catch(error){
      if(!active())return;
      clearMusic();musicCard.hidden=false;
      $('#mcp-listening-state').textContent='请刷新';
      $('#mcp-listening-note').textContent=error.message;
      musicToggle.hidden=true;
    }finally{if(serial===musicOrder)musicBusy=false;}
  }
  musicToggle.onclick=()=>void musicRequest(true);
  $('#mcp-listening-open').onclick=()=>{
    if(!canShowMusic()||!current(epoch))return;
    dialog.close();
    window.GuitingListening?.open();
  };
  async function load(){
    if(!scope||busy)return;
    clearMusic();
    const owner=epoch;ready=false;offerUpgrade(null);controls();feedback('正在读取…');
    try{
      const value=await request(path());if(!current(owner))return;
      if(value.supported===false){
        $('#mcp-chat-plugins').replaceChildren();
        if(scope.provider==='codex'&&value.reason==='codex_new_session_required')offerUpgrade(value.tool_upgrade_revision);
        feedback(upgradeRevision?'这个旧窗口尚未启用插件工具。回复结束后，可在这里启用并保留当前对话。':
          value.reason==='codex_new_session_required'?'此旧 Codex 会话尚未注册插件工具，请新建 Codex 会话后选择插件。':'此会话暂不支持插件调用。');
        return;
      }
      if(value.supported!==true||!Number.isSafeInteger(value.revision)||!Number.isSafeInteger(value.config_revision)||!Array.isArray(value.plugin_ids)||!Array.isArray(value.plugins))throw Error('插件选择格式不正确。');
      settings=value;ready=true;void musicRequest();const container=$('#mcp-chat-plugins');container.replaceChildren();
      for(const plugin of value.plugins){
        const label=document.createElement('label');label.className='mcp-preference';
        const input=document.createElement('input');input.type='checkbox';input.value=plugin.id;input.checked=value.plugin_ids.includes(plugin.id);
        const name=document.createElement('span');name.textContent=plugin.name+' · '+plugin.url+(plugin.restricted?' · 已设权限':'');label.append(input,name);container.append(label);
      }
      if(!value.plugins.length)container.textContent='先在「我的 → MCP 插件设置」添加并启用插件。';
      feedback(value.stale?'插件配置有变化，请核对选择后重新保存。':
        scope.provider==='codex'?'外部插件从下一条消息生效，每次调用需要单独确认。':'选择从下一条消息生效，每次调用都需要单独确认。');
      await readActions();
    }catch(error){if(current(owner)){ready=false;feedback(error.message);}}
    finally{if(current(owner))controls();}
  }
  enableButton.onclick=async()=>{
    const owner=epoch,revision=upgradeRevision;
    if(!current(owner)||!revision||!scope?.online||scope.generationActive||busy)return;
    if(!confirm('启用本窗工具？归汀会保留本窗和聊天记录，用当前可见消息重建 Codex 内部上下文。旧的压缩摘要不会转入，长对话下次可能使用更多 Token。不会改变备注授权或选中外部插件。'))return;
    busy=true;offerUpgrade(null);controls();feedback('正在为本窗启用工具…');
    try{
      const value=await request(path()+'/enable-tools',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({enable_tools:revision})});
      if(!current(owner))return;
      if(value.supported!==true)throw Error();
      busy=false;await load();
      if(current(owner)&&ready)feedback('已启用本窗工具。下一条消息起可使用一起听和备注工具，原有授权保持不变。');
    }catch{
      if(current(owner))feedback('暂时无法确认是否启用。请在回复结束后刷新状态，系统不会自动重试。');
    }finally{if(current(owner)){busy=false;controls();}}
  };
  async function save(){
    if(busy||!ready||!settings)return;
    const plugin_ids=[...$('#mcp-chat-plugins').querySelectorAll('input:checked')].map(input=>input.value);
    if(plugin_ids.length>4){feedback('一个会话最多选择 4 个插件。');return;}
    const owner=epoch;busy=true;controls();feedback('正在保存…');
    try{
      const value=await request(path(),{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({revision:settings.revision,config_revision:settings.config_revision,plugin_ids})});
      if(current(owner)){settings=value;feedback('已保存，从下一条消息生效。');}
    }catch(error){if(current(owner)){ready=false;feedback(error.message+' 不会自动重试保存。');}}
    finally{if(current(owner)){busy=false;controls();}}
  }
  async function decide(value,decision){
    if(busy||!ready||!actions.some(a=>a.id===value.id&&a.revision===value.revision&&a.status==='pending')||value.status!=='pending'||!current(epoch))return;
    const owner=epoch;++actionVersion;busy=true;controls();feedback('正在提交…');
    try{
      const data=await request(path()+'/actions/'+encodeURIComponent(value.id),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({revision:value.revision,decision})});
      if(current(owner)){renderActions(data.actions);feedback(decision==='approve'?'已确认，等待执行结果。':'已取消本次调用。');}
    }catch(error){if(current(owner)){ready=false;feedback(error.message+' 不会自动重发调用。');}}
    finally{if(current(owner)){busy=false;controls();}}
  }
  function open(){if(!scope||!host()?.authenticated()){window.GuitingPreview?.toast('请先连接归汀。');return;}dialog.showModal();update(scope);void load();}
  function update(next){
    const changed=scope?.sid!==next.sid||scope?.provider!==next.provider;
    scope=next;
    if(changed){epoch++;clearMusic();offerUpgrade(null);settings=null;busy=reading=ready=false;fingerprint='';actions=[];list.replaceChildren();$('#mcp-chat-plugins').replaceChildren();$('#mcp-chat-notice').hidden=true;updateLabel('插件');if(dialog.open)dialog.close();if(next.online)void readActions();}
    $('#mcp-chat-button').disabled=!next.sid||!next.online;
    controls();
    if(next.online&&(next.generationActive||dialog.open)){
      if(!timer)timer=setTimeout(()=>{timer=null;void readActions();if(scope)update(scope);},2000);
    }else{clearTimeout(timer);timer=null;}
  }
  $('#mcp-chat-button').onclick=open;$('#mcp-chat-notice').onclick=open;
  $('#mcp-chat-save').onclick=()=>void save();$('#mcp-chat-refresh').onclick=()=>{if(!busy)void load();};
  $('#mcp-chat-close').onclick=()=>dialog.close();
  dialog.addEventListener('close',()=>{if(!dialog.open)clearMusic();if(scope)update(scope);});
  window.addEventListener('guiting:auth-change',()=>{epoch++;clearMusic();offerUpgrade(null);clearTimeout(timer);timer=null;scope=null;settings=null;actions=[];ready=reading=busy=false;fingerprint='';list.replaceChildren();$('#mcp-chat-plugins').replaceChildren();$('#mcp-chat-notice').hidden=true;updateLabel('插件');$('#mcp-chat-button').disabled=true;if(dialog.open)dialog.close();});
  document.addEventListener('visibilitychange',()=>{if(!document.hidden&&scope)void readActions();});
  window.addEventListener('guiting:privacy-change',()=>{if(!canShowMusic())clearMusic();});
  window.GuitingMcpChat=Object.freeze({update});
})();
