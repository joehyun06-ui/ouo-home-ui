/* Live adapter for the approved visual shell. Demo never connects by itself. */
(() => {
  'use strict';
  const $=s=>document.querySelector(s), $$=s=>[...document.querySelectorAll(s)];
  const ui=window.GuitingPreview, input=$('#message-input'), scroll=$('#message-scroll');
  const login=window.GuitingLogin,privacy=window.GuitingPrivacy;
  const hiddenSession=id=>privacy.sensitive(id);
  const currentBlocked=()=>privacy.locked||!!client&&privacy.blocked(client.state.active);
  const rewrite=window.GuitingRewrite?.create(document);
  const chatApiBase=()=>window.GUITING_CONFIG.previewApiBase || window.GUITING_CONFIG.apiBase;
  let client=null, relay=null, token='', active=false, connecting=false, loginSaved=false, file=null, fileMissing=false, fileUrl='', retainedAttachments=null, shownSession='', displayCount=100, frame=0,offlineRetry=null,loginOnDevice=false;
  const processUI=window.GuitingProcess.create(document,()=>render(),
    ()=>client&&token&&!privacy.locked?relay:null);
  const nodes=new Map();let lastReplyId=0,displayEnd=null,referenceNavigation=0,searchJob=null,searchQuery='',searchLimit=50;
  const stickers=window.GuitingStickers?.create({
    session:()=>client && token && active && !currentBlocked() && !privacy.busy &&
      ['api','codex'].includes(client.activeProvider()) ? client.state.active : null,
    provider:()=>client?.activeProvider(),
    readyForVision:()=>client?.state.status==='online'&&!client.view().generationActive&&!client.view().queueBusy,
    request:(...args)=>relay.request(...args),
    draft:()=>input.value,
    post(id,sid,previous){
      const view=client?.view();
      if(!view || sid!==shownSession || sid!==client.state.active || !token || currentBlocked() ||
         privacy.busy || !liveChatVisible() || !view.canSend || view.generationActive || view.outbox || view.queueBusy ||
         input.value!==previous)return '请等当前对话就绪后再发。';
      if(view.file || view.retainedAttachments?.length)return '请先发送或移除输入框中的附件。';
      const text=(previous.trim()?previous.trim()+'\n':'')+'[sticker:'+id+']';
      if(text.length>input.maxLength)return '文字太长了，请先发送文字。';
      input.value=text;
      inputChanged();
      void send();
      return '';
    }
  });
  const records=window.GuitingRecords?.install(()=>{
    if(!client||!relay||!active||!token||privacy.busy||currentBlocked()||
        privacy.sensitive(client.state.active)||privacy.sensitive(client.conversationOf())||
        !['api','codex'].includes(client.activeProvider()))return null;
    return {client,relay,sid:client.state.active,provider:client.activeProvider()};
  },()=>{if(client&&token)scheduleRender();});
  const calls=window.GuitingWebCall?.install({
    connection:()=>client && relay && active && token && !privacy.busy && !currentBlocked() &&
      !privacy.sensitive(client.state.active) && !privacy.sensitive(client.conversationOf()) &&
      ['api','codex'].includes(client.activeProvider()) && $('#app-shell').dataset.page==='chat'
        ? {owner:client,sid:client.state.active,transport:relay,provider:client.activeProvider()} : null
  });
  let continuationReturn=null;
  function updateContinuationReturn(){
    if(continuationReturn&&(continuationReturn.owner!==client||!token||!client.state.sessions.some(s=>s.id===continuationReturn.id)))continuationReturn=null;
    $('#continuation-return-bar').hidden=!continuationReturn||client.conversationOf()!==continuationReturn.id;
  }
  $('#continuation-return').onclick=()=>{if(!continuationReturn)return;const {owner,id}=continuationReturn;const session=owner.state.sessions.find(s=>s.id===id);if(owner===client&&session)openContext(session,owner,'continuation');};
  $('#continuation-return-close').onclick=()=>{continuationReturn=null;updateContinuationReturn();};
  window.addEventListener('guiting:auth-change',event=>{if(!event.detail?.connected){continuationReturn=null;updateContinuationReturn();}});
  if(rewrite)for(const event of ['guiting:auth-change','guiting:page-change','pagehide'])window.addEventListener(event,rewrite.close);
  const steerButton=$('#live-steer'),steerDialog=$('#live-steer-dialog'),steerInput=$('#live-steer-text');
  const steerSlot=document.createElement('div');
  steerSlot.className='message-steer-actions';steerSlot.setAttribute('role','group');
  steerSlot.setAttribute('aria-label','当前回复操作');
  steerSlot.hidden=true;steerSlot.append(steerButton);steerDialog.before(steerSlot);
  const steerFeedback=$('#live-steer-feedback'),steerSubmit=$('#live-steer-submit');
  let steering=null;
  function closeSteer(){
    steering=null;steerInput.value='';steerFeedback.textContent='';
    if(steerDialog.open)steerDialog.close();
  }
  for(const event of ['guiting:auth-change','guiting:page-change','pagehide'])window.addEventListener(event,closeSteer);
  steerDialog.addEventListener('close',()=>{if(!steerDialog.open)closeSteer();});
  function mountSteer(view,messages){
    // Keep the same control attached across deltas, including while it has focus.
    const id=view?.canSteer&&window.crypto?.randomUUID&&view.generation?.id;
    const row=id&&messages.findLast(m=>m.from==='ai'&&m.kind==='reply'&&m.streaming&&m.meta?.generation_id===id);
    const body=row&&nodes.get(String(row.id))?.querySelector('.message-body');
    steerSlot.hidden=steerButton.hidden=!body;
    if(body){
      if(steerSlot.parentElement!==body)body.append(steerSlot);
    }else if(steerSlot.parentElement!==steerDialog.parentElement)steerDialog.before(steerSlot);
  }
  function updateSteer(view){
    const attempt=steering;
    if(!attempt)return;
    if(attempt.owner!==client||attempt.id!==client.state.active){closeSteer();return;}
    const activeTurn=view.canSteer&&view.generation?.id===attempt.generationId&&
      (attempt.revision===undefined||view.generation.steer_revision===attempt.revision);
    const canConfirm=attempt.confirm&&client.state.status==='online';
    steerSubmit.textContent=attempt.confirm?'核对送达':attempt.revision===undefined?'发送给当前回复':'按补充指令重答';
    steerSubmit.disabled=!(activeTurn||canConfirm)||attempt.busy||attempt.finished||!steerInput.value.trim();
    if(!activeTurn&&!attempt.confirm&&!attempt.busy&&!attempt.finished)
      steerFeedback.textContent='本次回复已无法接收纠偏。你可以复制指令。';
  }
  steerButton.onclick=()=>{
    const view=client?.view();
    if(!view?.canSteer)return;
    const isApi=view.session.provider==='api';
    steering={owner:client,id:client.state.active,generationId:view.generation.id,requestId:crypto.randomUUID(),
      revision:isApi?view.generation.steer_revision:undefined};
    $('#live-steer-api-note').hidden=!isApi;
    steerInput.value='';steerInput.readOnly=false;steerFeedback.textContent='';
    steerDialog.showModal();steerInput.focus({preventScroll:true});updateSteer(view);
  };
  steerInput.addEventListener('input',()=>{if(client)updateSteer(client.view());});
  $('#live-steer-form').onsubmit=async event=>{
    event.preventDefault();
    const attempt=steering;
    if(!attempt||steerSubmit.disabled)return;
    attempt.busy=true;steerInput.readOnly=true;steerFeedback.textContent='正在提交…';
    updateSteer(client.view());
    try{
      await attempt.owner.steerGeneration(attempt.id,attempt.generationId,attempt.requestId,steerInput.value.trim(),attempt.revision,{confirm:attempt.confirm});
      if(steering!==attempt)return;
      attempt.finished=true;
      steerFeedback.textContent=attempt.revision===undefined?'Codex 已收到指令。':'已接收补充指令。';
    }catch(error){
      if(steering!==attempt)return;
      attempt.finished=['generation_not_found','generation_not_steerable','generation_steer_limit','generation_steer_conflict','generation_request_invalid'].includes(error.message);
      attempt.confirm=!attempt.finished;
      steerFeedback.textContent=attempt.finished?'当前回复无法再接收这条指令。':
        error.message==='generation_steer_not_received'?'暂未查到接收记录。可以再次核对。':'送达待确认。再次点击会核对同一条指令。';
    }finally{
      if(steering===attempt){attempt.busy=false;updateSteer(client.view());}
    }
  };
  const errorText=error=>{
    const message=String(error?.message || error || '');
    if(message==='emoji_only')return '禁言中，只能发表情、表情包或颜文字。';
    if(message==='401')return '通行密钥无效或已过期，请重新登录。';
    if(message==='chat_ui_load_failed')return '聊天界面加载失败，请更新或重新打开归汀。';
    if(message==='voice_transcript_required')return '请填写录音的转写文字。';
    if(message==='voice_versions_unavailable')return '此连接暂不支持保留原录音，请刷新连接后重试。';
    if(message==='rewrite_voice_recording_unavailable')return '原录音暂不可读取，草稿已保留。';
    if(message==='voice_draft_changed')return '转写或录音与原提问不符，请重新打开原提问。';
    if(message==='text_only'||message==='image_input_unavailable')return '此连接尚未启用图片，请刷新连接后重试。';
    if(message==='provider_unavailable')return '服务器尚未启用这个连接，请先检查登录与配置。';
    if(message==='offline_cache_missing')return '此密钥下还没有离线记录，请联网后连接并同步一次。';
    return '暂时未能连接，请检查网络或稍后重新同步。';
  };
  function feedback(text,error=false){$('#connection-feedback').textContent=text;$('#connection-feedback').dataset.error=String(error);}
  // Textarea ownership follows the rendered session, including the frame between
  // selecting another row and rendering it. Never write the old text to a new ID.
  function rememberDraft(){if(client&&shownSession)client.draft(input.value,file,shownSession);}
  const editTimer=window.GuitingChat.createEditTimer();
  let startedEmpty=false;
  function editScope(){
    const revision=client?.editRevision(shownSession);
    if(revision&&token&&!file&&!privacy.busy&&!currentBlocked()&&liveChatVisible())
      return shownSession+'#'+revision;
  }
  input.addEventListener('beforeinput',event=>{startedEmpty=event.isTrusted&&!!client?.editRevision(shownSession)&&!input.value.trim();});
  input.addEventListener('input',event=>{
    if(!event.isTrusted||document.hidden)editTimer.reset();
    else {
      const scope=editScope();
      if(scope)editTimer.input(scope,!input.value.trim(),startedEmpty);
      else editTimer.reset();
    }
    startedEmpty=false;
  });
  for(const name of ['blur','pagehide','guiting:page-change'])window.addEventListener(name,editTimer.pause);
  input.addEventListener('blur',editTimer.pause);
  document.addEventListener('visibilitychange',editTimer.pause);
  for(const name of ['guiting:auth-change','guiting:privacy-change'])window.addEventListener(name,editTimer.reset);
  // Draft content stays in the composer. This timer holds only an enum,
  // a local peak, and the identity of the last already delivered turn.
  let episode=null,signalStamp=0;
  function signalScope(){
    if(!client||!relay||!token||!active||privacy.busy||currentBlocked()||
       shownSession!==client.state.active||client.state.status!=='online'||hiddenSession(shownSession)||
       hiddenSession(client.conversationOf(shownSession))||!['api','codex'].includes(client.activeProvider()))return;
    const v=client.view(),opts=v.rhythm;
    if(!opts?.hesitation||v.chatChoices?.muted||v.generationActive||v.streams.size||v.file||v.retainedAttachments.length)return;
    const last=v.messages.findLast(m=>!m.streaming&&['reply','voice','user'].includes(m.kind));
    if(!Number.isSafeInteger(last?.id)||last.meta?.version_copy)return;
    return {owner:client,sid:shownSession,rev:opts.rev,anchor:last.id};
  }
  function sameEpisode(a,b){
    return a&&b&&a.owner===b.owner&&a.sid===b.sid&&a.rev===b.rev&&a.anchor===b.anchor;
  }
  function postSignal(e,kind){
    if(!sameEpisode(e,signalScope()))return;
    const size=['typing','cancel'].includes(kind)?'':e.peak<=10?'一小句':e.peak<=32?'一句话':'挺长一段';
    signalStamp=Math.max(Date.now(),signalStamp+1);
    const body=JSON.stringify({sid:e.sid,op:'input',rev:e.rev,stamp:signalStamp,anchor:e.anchor,kind,size});
    // sendBeacon cannot set the relay's required Authorization header.
    void relay.request('/app/nest/chat-choices',{method:'POST',cache:'no-store',keepalive:true,
      headers:{'Content-Type':'application/json'},body}).catch(()=>{});
  }
  function forgetEpisode(cancel=false){
    const e=episode;if(!e)return;
    clearTimeout(e.timer);episode=null;
    if(cancel)postSignal(e,'cancel');
  }
  function trackInput(event){
    if(!event.isTrusted||document.hidden||!liveChatVisible())return;
    const scope=signalScope();
    if(!scope){forgetEpisode();return;}
    if(!sameEpisode(episode,scope)){
      forgetEpisode();episode={...scope,peak:0,last:0};
    }
    const e=episode;
    clearTimeout(e.timer);
    if(!e.last||Date.now()-e.last>=25000){
      postSignal(e,'typing');e.last=Date.now();
    }
    if(event.isComposing||event.type==='compositionstart')return;
    const length=Array.from(input.value.trim()).length;
    e.peak=Math.max(e.peak,length);
    if(!length&&e.peak<4){forgetEpisode(true);return;}
    e.timer=setTimeout(()=>{
      if(episode!==e||document.hidden||!liveChatVisible())return;
      if(!!input.value.trim()===!!length)postSignal(e,length?'idle':'clear');
      forgetEpisode();
    },length?90000:3000);
  }
  function leaveComposer(){
    if(episode&&input.value.trim()&&episode.peak)postSignal(episode,'leave');
    else if(episode)postSignal(episode,'cancel');
    forgetEpisode();
  }
  for(const name of ['input','compositionstart','compositionend'])input.addEventListener(name,trackInput);
  document.addEventListener('visibilitychange',()=>{if(document.hidden)leaveComposer();});
  window.addEventListener('pagehide',leaveComposer);
  for(const name of ['guiting:auth-change','guiting:page-change','guiting:privacy-change'])
    window.addEventListener(name,()=>forgetEpisode(true));
  // Keep only a boolean and the visible row key. Never retain draft text or typing duration.
  let typedHere=false, withdrawnTimer=0, observedRow=null;
  const traceEnabled=()=>!privacy.busy&&!currentBlocked()&&client?.state.capabilities?.trace_activity===true&&
    !!token&&client.state.status==='online'&&liveChatVisible()&&!document.hidden;
  function reportActivity(event,row){
    if(!traceEnabled()||!row||!Number.isSafeInteger(row.id)||row.streaming||
       row.meta?.api_session!==client.state.active||row.meta?.version_copy)return;
    const payload={event,session_id:client.state.active,message_id:row.id};
    void relay.request('/api/thoughts/activity',{method:'POST',cache:'no-store',
      headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)}).catch(()=>{});
  }
  function resetTraceInput(){clearTimeout(withdrawnTimer);typedHere=false;}
  input.addEventListener('input',event=>{
    clearTimeout(withdrawnTimer);
    if(!traceEnabled()||client.view().rhythm?.hesitation||event.isComposing){typedHere=false;return;}
    const hasText=!!input.value.trim();
    if(typedHere&&!hasText&&event.inputType?.startsWith('delete')){
      const owner=client, sid=client.state.active, row=client.view().messages.at(-1);
      withdrawnTimer=setTimeout(()=>{
        if(owner===client&&sid===owner.state.active&&!input.value.trim()&&
            row?.id===owner.view().messages.at(-1)?.id&&!owner.view().generationActive)
          reportActivity('withdraw',row);
      },2500);
    }
    typedHere=hasText;
  });
  for(const event of ['guiting:auth-change','guiting:page-change','pagehide'])window.addEventListener(event,resetTraceInput);
  function checkSeen(){
    if(!traceEnabled()||episode||input.value.trim()||client.view().collecting)return;
    const row=client.view().messages.at(-1);
    if(!row||row.from!=='ai'||row.meta?.autonomous!==true||row.meta.source!=='autonomous_wake'||
       row.meta.reply_to||row.streaming||row.kind!=='reply')return;
    const node=nodes.get(String(row.id));
    if(!node||observedRow===node)return;
    const rect=node.getBoundingClientRect(),pane=scroll.getBoundingClientRect();
    if(rect.height>0&&Math.min(rect.bottom,pane.bottom)-Math.max(rect.top,pane.top)>=Math.min(32,rect.height)){
      observedRow=node;
      reportActivity('read',row);
    }
  }
  let seenFrame=0;
  function scheduleSeen(){
    if(!seenFrame&&client?.state.capabilities?.trace_activity)
      seenFrame=requestAnimationFrame(()=>{seenFrame=0;checkSeen();});
  }
  scroll.addEventListener('scroll',scheduleSeen,{passive:true});
  document.addEventListener('visibilitychange',scheduleSeen);
  window.addEventListener('guiting:page-change',scheduleSeen);
  // The queue is always tied to the currently displayed conversation version.
  // A reconnect updates the controls only. Only an explicit tap can submit.
  const pendingUI=(()=>{
    const bar=$('#pending-bar'),open=$('#pending-open'),save=$('#pending-save'),panel=$('#pending-sheet'),
      list=$('#pending-list'),note=$('#pending-note'),status=$('#pending-status');
    let owner=null,sid='',signature='',urls=[];
    function clear(){
      if(panel.open)panel.close();
      urls.forEach(url=>URL.revokeObjectURL(url));urls=[];
      list.replaceChildren();owner=null;signature='';sid='';status.textContent='';
    }
    function message(error,submitted){
      switch(error.message){
        case 'queue_changed':return '这条待发消息已经变动，请重新查看。';
        case 'queue_draft':return '输入框里还有草稿，请先保留或清空。';
        case 'queue_storage':return '本机保存失败，待发消息仍在。';
        case 'queue_unavailable':return '请等待连接和当前回复恢复后，再手动发送。';
        case 'image_input_unavailable':return '此会话暂不支持图片，原图仍保存在本机。';
        case 'send_receipt_unavailable':return '还没查到回执。请先查看聊天记录，避免重复发送。';
        case 'send_receipt_conflict':return '收件记录不一致，原文已保留。';
        default:return submitted?'未确认送达，请先核对记录。':'暂时无法完成，待发消息已保留。';
      }
    }
    async function act(item,action){
      const c=owner,id=sid;
      if(!c||client!==c||id!==c.state.active||c.view().queueBusy||!checkDeviceLogin())return;
      if(action==='remove'&&!confirm('移除这条本机待发记录？已经送达的消息不会被撤回。'))return;
      if(action==='restore'&&item.phase==='unknown'&&!confirm('消息可能已经送达。请先核对聊天记录，再决定是否重新发送。仍要取回原文吗？'))return;
      status.textContent=({check:'正在核对回执…',send:'正在发送…',restore:'正在取回…',remove:'正在移除…'})[action];
      try{
        await c.pendingAction(id,item.request_id,action);
        if(c!==client||c.state.active!==id)return;
        const feedback=({check:'已确认送达',send:'已送达',restore:'已取回到输入框',remove:'已移除'})[action];
        if(!panel.open||action==='restore'||!c.view().pending.length){clear();ui.toast(feedback);}
        else status.textContent=feedback;
        render();
      }catch(error){
        if(c!==client||c.state.active!==id)return;
        const text=message(error,c.view().pending.some(p=>p.request_id===item.request_id&&p.phase==='unknown'));
        if(panel.open)status.textContent=text;else ui.toast(text);
        render();
      }
    }
    function draw(view){
      const online=owner.state.status==='online';
      const sendable=view.canSubmitPending&&!view.loading&&!view.streams.size;
      const next=JSON.stringify([online,sendable,view.queueBusy,view.reconciling,view.sending,view.pending.map(i=>[i.request_id,i.phase])]);
      if(next===signature)return;
      signature=next;
      const was=list.scrollTop;
      urls.forEach(url=>URL.revokeObjectURL(url));urls=[];
      list.replaceChildren();
      const count=view.pending.length;
      $('#pending-count').textContent=count+' 条';
      const uncertain=view.pending.some(item=>item.phase==='unknown');
      note.textContent=uncertain?(online?'有消息已尝试发送。核对只查记录，不会重发。':'当前离线。联网后可核对送达情况。'):
        online?'已联网。选一条发送，其余继续留在本机。':'当前离线。联网后由你决定何时发送。';
      for(const item of view.pending){
        const card=document.createElement('li'),line=document.createElement('div'),stamp=document.createElement('time'),
          state=document.createElement('span'),text=document.createElement('p'),actions=document.createElement('div');
        const unknown=item.phase==='unknown';
        line.className='pq-meta';stamp.dateTime=item.ts;
        stamp.textContent=new Date(item.ts).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false});
        state.textContent=unknown?'未确认送达 · 请核对':'仅本机 · 尚未发送';
        line.append(state,stamp);card.append(line);
        if(item.file){
          const img=document.createElement('img');img.alt='待发图片';img.src=URL.createObjectURL(item.file);urls.push(img.src);card.append(img);
        }else if(item.attachments.length)card.append(document.createTextNode('附带 '+item.attachments.length+' 张图片'));
        if(item.text){text.textContent=item.text;card.append(text);}
        actions.className='pq-actions';
        function button(action,title,enabled=true){
          const b=document.createElement('button');b.type='button';b.dataset.pending=action;
          b.disabled=!enabled||view.queueBusy||view.reconciling||view.sending;
          if(action==='remove'){b.setAttribute('aria-label',title);b.append(ui.icon('trash'));}
          else b.textContent=title;
          b.onclick=()=>void act(item,action);actions.append(b);
        }
        button('remove','移除这条记录');
        button('restore','取回草稿');
        if(unknown)button('check','核对送达',online);
        else button('send','发送这条',sendable);
        card.append(actions);list.append(card);
      }
      list.scrollTop=was;
    }
    function paint(view){
      if(!view||!client)return;
      const offline=['offline','reconnecting'].includes(client.state.status);
      const n=view.pending.length;
      bar.hidden=!offline&&!n;
      save.hidden=!offline;save.disabled=!view.canQueue;
      open.disabled=!n;open.querySelector('span').textContent=n?n+' 条待发 · 未确认送达':'离线 · 仅存本机';
      open.querySelector('.pq-review').hidden=!n;
      if(!panel.open)return;
      if(owner!==client||sid!==client.state.active||!n){clear();return;}
      draw(view);
    }
    save.onclick=async()=>{
      const c=client,id=c?.state.active;
      if(!c||id!==shownSession||!checkDeviceLogin()||c.view().queueBusy)return;
      rememberDraft();
      try{
        await c.enqueue();
        if(client===c&&id===c.state.active){render();ui.toast('已存入本机，联网后不会自动发送');}
      }catch{if(client===c)ui.toast('没有存入待发，原文仍在输入框。请检查本机存储。');}
    };
    open.onclick=()=>{
      if(!client?.view().pending.length||!checkDeviceLogin())return;
      owner=client;sid=client.state.active;signature='';status.textContent='';
      draw(owner.view());panel.showModal();
    };
    $('#pending-close').onclick=clear;
    panel.addEventListener('close',()=>{if(!panel.open)clear();});
    window.addEventListener('guiting:auth-change',()=>{clear();bar.hidden=true;});
    window.addEventListener('guiting:page-change',()=>{if(panel.open)clear();});
    window.addEventListener('storage',event=>{
      if(client&&event.key===client.queueSignal)void client.reloadPending().catch(()=>ui.toast('待发列表未同步，请重新打开归汀。'));
    });
    return {paint};
  })();
  function inputChanged(){rememberDraft();resize();paintPriority();routePanel.preview();}
  let measuredWidth=0;
  function resize(changed=true){
    const restore=window.GuitingFeel.holdChat();
    const width=input.offsetWidth;
    if(width&&(changed||measuredWidth!==width))window.GuitingFeel.sizeInput(input);
    measuredWidth=width;
    const view=client?.view(),button=$('#send-button'),stop=!!view?.generationActive;
    pendingUI.paint(view);
    restore?.();
    button.dataset.turn=stop?view.generation.id:'';button.dataset.action=stop?'stop':'send';button.type=stop?'button':'submit';
    button.setAttribute('aria-label',stop?'停止生成':'发送消息');button.title=stop?'停止本次回复':'发送消息';
    button.querySelector('use').setAttribute('href',stop?'#i-stop':'#i-arrow');
    const recording=window.GuitingChat.isRecording(retainedAttachments);
    const blocked=recording?!view?.canReuseRecording||!input.value.trim():retainedAttachments&&!view?.canAttachImage;
    button.disabled=stop?!(view.canStop||view.canWaitToStop):!view?.canSend||(!input.value.trim()&&!file&&!retainedAttachments)||!!blocked;
  }
  $('#send-button').addEventListener('click',async event=>{
    if(!active||!client?.view().generationActive)return;
    event.preventDefault();
    const owner=client,sid=owner.state.active,turn=owner.view().generation.id;
    if(shownSession!==sid||event.currentTarget.dataset.turn!==turn)return;
    rememberDraft();
    try{await owner.stopGeneration();}
    catch{if(owner===client&&owner.state.active===sid&&owner.view().generation?.id===turn&&!owner.view().generation.terminal)ui.toast('暂时无法确认停止结果，正在核对回复状态。');}
  });
  function scheduleRender(){if(!frame)frame=requestAnimationFrame(()=>{frame=0;render();});}
  function nearLatest(){return scroll.scrollHeight-scroll.scrollTop-scroll.clientHeight<100;}
  let latestTop=null;
  function liveChatVisible(){
    return active && client && ['api','codex'].includes(client.activeProvider()) &&
      $('#app-shell').dataset.page==='chat' && !$('#app-shell').hidden && scroll.clientHeight>0;
  }
  function alignLatest(){
    scroll.scrollTop=scroll.scrollHeight;
    latestTop=displayEnd===null && liveChatVisible()?scroll.scrollTop:null;
  }
  function followLayout(){
    if(displayEnd===null&&liveChatVisible())latestTop=scroll.scrollTop;
  }
  function followingLatest(){
    return latestTop!==null && Math.abs(scroll.scrollTop-latestTop)<=1 && liveChatVisible();
  }
  // An explicit disclosure is a reading action, not a new reply. The resize
  // observer must not jump past the first line when the prose arrives.
  function startReadingTrace(){latestTop=null;}
  function showLatest(){
    displayEnd=null;displayCount=100;
    clearSavedRange();
    for(const node of $$('#messages .favorite-target')){
      node.classList.remove('favorite-target');node.removeAttribute('tabindex');
    }
    render({resetHistory:true});
  }
  function updateLatestButton(){
    $('#jump-latest').hidden=!active||!client||!scroll.clientHeight||(displayEnd===null&&nearLatest());
  }
  const readingKey=message=>message.meta?.stream_id?`stream:${message.meta.stream_id}:${message.kind}`:`message:${message.id}`;
  function readingAnchor(){
    if(!scroll.clientHeight)return null;
    const bounds=scroll.getBoundingClientRect();
    for(const node of $('#messages').children){
      if(!node.readingKey)continue;
      const rect=node.getBoundingClientRect();
      if(rect.bottom>bounds.top&&rect.top<bounds.bottom)return {key:node.readingKey,offset:rect.top-bounds.top};
    }
    return null;
  }
  function cancelOfflineRetry(){clearTimeout(offlineRetry);offlineRetry=null;}
  function scheduleOfflineRetry(){
    // Some browsers report online throughout an outage and never emit another
    // online event. A cached account may retry reads while this page is visible.
    if(!client || !token || connecting || document.hidden || !navigator.onLine || client.state.status!=='offline' || !client.state.cacheRestored){cancelOfflineRetry();return;}
    if(offlineRetry!==null)return;
    const owner=client;
    offlineRetry=setTimeout(()=>{
      offlineRetry=null;
      if(owner===client && !connecting && !document.hidden && navigator.onLine && owner.state.status==='offline')void owner.resume();
    },10000);
  }
  function time(ts){const date=new Date(ts);return Number.isFinite(date.getTime()) ? date.toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit',hour12:false}) : '';}
  function groupText(m,source){
    if(!source||m.streaming||m.incomplete||m.meta?.attachments?.length||m.meta?.voice_reply)return;
    if(m.from==='human'&&m.meta?.chat_batch===true&&source.includes('|||')){
      const lines=source.split('|||');
      if(lines.length<=64&&lines.every(Boolean))return lines;
    }
    const lengths=m.meta?.chat_parts;
    if(m.from!=='ai'||!Array.isArray(lengths)||lengths.length<2||lengths.length>64)return;
    const chars=Array.from(source),parts=[];
    let offset=0;
    for(const length of lengths){
      if(!Number.isSafeInteger(length)||length<=0||offset+length>chars.length)return;
      parts.push(chars.slice(offset,offset+length).join(''));offset+=length+2;
    }
    if(parts.join('\n\n')===source)return parts;
  }
  function showParts(article,bubble,m,group){
    const key=group?JSON.stringify(group):'';
    if((article.groupKey||'')===key)return;
    article.groupKey=key;
    for(const node of article.querySelectorAll('.rhythm-part'))node.remove();
    if(!group){
      if(bubble.parentElement.classList.contains('rhythm-stack'))bubble.parentElement.replaceWith(bubble);
      return;
    }
    if(!bubble.parentElement.classList.contains('rhythm-stack')){
      const stack=document.createElement('div');stack.className='rhythm-stack';
      bubble.before(stack);stack.append(bubble);
    }
    const fresh=m.from==='ai'&&liveChatVisible()&&!document.hidden&&
      Math.abs(Date.now()-Date.parse(m.ts))<15000&&!article.revealed;
    article.revealed=true;
    let previous=bubble;
    for(const [i,part] of group.slice(1).entries()){
      const node=document.createElement('div'),content=document.createElement('div');
      node.className='bubble rhythm-part';content.className='message-content live-message-text';
      node.append(content);previous.after(node);previous=node;
      if(m.from==='ai'&&window.GuitingMarkdown)window.GuitingMarkdown.render(content,part,{reply:true,streaming:false,ink:false});
      else content.textContent=part;
      stickers?.decorate(content,{...m,text:part});
      if(fresh){node.classList.add('rhythm-arrive');node.style.animationDelay=Math.min((i+1)*380,2600)+'ms';}
    }
  }
  // Preview only submitted text. The receipt, source id, and reply still
  // belong to a single turn, even if SSE races the HTTP acknowledgement.
  function showBurst(view,atEnd){
    const item=view.outbox,old=$('#rhythm-preview');
    if(!atEnd||!item?.burst||!['buffered','posting'].includes(item.phase)||
       view.messages.some(m=>m.meta?.client_request_id===item.request_id)){old?.remove();return;}
    if(old&&old.previewText===item.text)return;
    old?.remove();
    const preview=document.createElement('div');preview.id='rhythm-preview';
    preview.className='message human';preview.previewText=item.text;
    const body=document.createElement('div');body.className='rhythm-stack';
    for(const line of item.text.split('|||')){
      const node=document.createElement('div');node.className='bubble';node.textContent=line;body.append(node);
    }
    const label=document.createElement('small');label.textContent='待发送';label.className='live-message-state';
    body.append(label);preview.append(body);$('#messages').append(preview);
  }
  function makeMessage(m,view) {
    let article=nodes.get(String(m.id));
    if(!article) {
      article=document.createElement('article');article.className=`message ${m.from}`;article.dataset.messageId=String(m.id);
      article.setAttribute('aria-label',m.from==='human'?'你的消息':'晏川的消息');
      const avatar=document.createElement('div');avatar.className='message-avatar';avatar.setAttribute('aria-hidden','true');avatar.append(ui.icon('bunny'));window.GuitingAppearance.attachAvatar(avatar,m.from);
      const body=document.createElement('div');body.className='message-body';const bubble=document.createElement('div');bubble.className='bubble';body.append(bubble);article.append(avatar,body);nodes.set(String(m.id),article);
    }
    article.readingKey=readingKey(m);
    const retryId=view.stoppedPrompt===m.id?m.id:view.regenerate?.prompt_id===m.id?view.regenerate.reply_id:null;
    const stoppedVersions=client.stoppedVersions(m);
    const voice=window.GuitingVoiceReply;
    const note=voice&&m.from==='ai'&&m.kind==='reply'&&!m.incomplete&&!m.streaming&&
      m.meta?.finish_reason==='completed'&&Number.isSafeInteger(m.id)&&Number.isSafeInteger(m.meta.voice_reply)&&
      !m.meta.version_copy&&!m.meta.branch_origin&&m.meta.api_session===client.state.active;
    const voicing=voice&&m.streaming&&!m.incomplete&&m.from==='ai'&&m.kind==='reply'&&view.messages.some(q=>
      q.from==='human'&&q.meta?.web_context_v1?.voice_request>0&&
      m.meta?.generation_id===view.session.provider+'-gen-'+q.id);
    const turnStatus=m.streaming&&m.meta?.stream_id===view.generation?.id?view.generation?.status:null;
    const signature=JSON.stringify([m.meta?.chat_batch,m.meta?.chat_parts,note,voicing,turnStatus,m.meta?.voice_reply,m.text,m.kind,m.ts,m.streaming,m.incomplete,m.meta?.finish_reason,m.meta?.attachments,m.meta?.api,m.meta?.model_route,m.meta?.generation,m.meta?.usage,m.meta?.usage_complete,m.meta?.version_copy,Object.hasOwn(m.meta||{},'version_usage'),m.meta?.version_usage,m.meta?.version_usage_complete,m.meta?.public_process,m.meta?.thought_id,m.meta?.provider,m.meta?.reply_to,m.meta?.generation_id,m.meta?.source,m.meta?.branch_origin,processUI.revision,client.messageVersions(m),view.versionBusy,view.outbox,view.generationActive,view.canDeleteMessage,retryId,stoppedVersions,client.state.status,window.GuitingHome.revision]);
    if(article.signature===signature)return article;
    article.signature=signature;const bubble=article.querySelector('.bubble');
    const parts=[],attachments=m.meta?.attachments || [],attachmentSignature=JSON.stringify(attachments);
    if(article.attachmentSignature!==attachmentSignature){
      article.attachmentSignature=attachmentSignature;article.attachmentNodes=[];
      for(const attachment of attachments) {
        const url=relay.attachmentUrl(attachment.url);if(!url)continue;
        const link=document.createElement('a');link.href=url;link.target='_blank';link.rel='noopener noreferrer';link.referrerPolicy='no-referrer';link.className='live-attachment';
        if(attachment.kind==='image' || /^image\//.test(attachment.mime || '')){const image=document.createElement('img');image.src=url;image.alt=attachment.name || '图片';image.loading='lazy';link.append(image);}
        else link.textContent=attachment.name || '打开附件';article.attachmentNodes.push(link);
      }
    }
    parts.push(...article.attachmentNodes);
    let text=bubble.querySelector('.message-content');
    if(!text){text=document.createElement(m.from==='human'?'span':'div');text.className='message-content live-message-text';}
    const sourceText=stickers?.display(m)??m.text,group=groupText(m,sourceText);
    const visibleText=group?.[0]??sourceText;
    if(m.from==='ai' && window.GuitingMarkdown){
      const ink=!group&&m.kind==='reply'&&!!m.meta?.stream_id&&!m.incomplete&&!note&&!voicing&&!attachments.length&&
        !m.text?.includes('[sticker:')&&liveChatVisible()&&client.state.status==='online'&&
        !['stopping','stop_uncertain'].includes(turnStatus)&&!['failed','interrupted'].includes(m.meta?.finish_reason);
      if(ink&&m.streaming&&!text.parentNode)bubble.append(text);
      window.GuitingMarkdown.render(text,visibleText,{reply:m.kind==='reply',streaming:!!m.streaming&&!m.incomplete,ink});
    }
    else {
      text.classList.add('live-message-text');
      if(text.stickerSource!==visibleText || !text.querySelector('img.gt-sticker'))text.textContent=visibleText;
      text.stickerSource=visibleText;
    }
    if(m.kind==='thinking') {
      let details=bubble.querySelector('.live-thinking');
      if(!details){details=document.createElement('details');details.className='live-thinking';const summary=document.createElement('summary');summary.textContent='公开摘要';details.append(summary,text);}
      parts.push(details);
    }else {
      if(note)parts.push(voice.mount(article,m,text,client.state.active));
      else text.hidden=!!voicing;
      parts.push(text);
    }
    if(m.streaming){const label=bubble.querySelector('.live-message-state') || document.createElement('small');label.className='live-message-state';label.textContent=
      turnStatus==='stopping'?'正在停止…':turnStatus==='stop_uncertain'?'停止待确认…':
      m.incomplete?'连接曾中断，等待完整回复…':voicing?'正在准备语音…':'正在回复…';parts.push(label);}
    else if(['interrupted','failed'].includes(m.meta?.finish_reason)){const label=document.createElement('small');label.className='live-message-state';label.textContent=m.meta.finish_reason==='failed'?'回复未完成，已保留收到的内容':m.meta.provider==='api'?'已停止接收':'已停止生成';parts.push(label);}
    const stamp=article.querySelector('.message-timestamp') || document.createElement('time');stamp.className='message-timestamp';stamp.textContent=window.GuitingHomeData.messageTime(m.ts);stamp.hidden=!stamp.textContent;if(stamp.textContent){stamp.dateTime=m.ts;stamp.title=new Date(m.ts).toLocaleString('zh-CN');}article.querySelector('.message-body').prepend(stamp);
    // Leave the content subtree attached during streaming so focused controls
    // and horizontal code/table scroll positions survive each delta.
    for(const node of [...bubble.childNodes])if(!parts.includes(node))node.remove();
    parts.forEach((node,i)=>{if(bubble.childNodes[i]!==node)bubble.insertBefore(node,bubble.childNodes[i] || null);});
    stickers?.decorate(text,group?{...m,text:visibleText}:m);
    showParts(article,bubble,m,group);
    if(m.kind==='thinking')return article;
    const info=window.GuitingUsage.messageUsageInfo(m);
    let usage=article.querySelector('.message-usage');
    if(!usage){
      usage=document.createElement('small');usage.className='message-usage';
      article.querySelector('.message-body').append(usage);
    }
    usage.textContent=info.text;usage.title=info.title;
    usage.setAttribute('aria-label',info.text+'。'+info.title);
    const details=window.GuitingUsage.messageDetails(m,view.session.provider);
    let cost=article.querySelector('.message-model-cost');
    if(details){
      if(!cost){cost=document.createElement('small');cost.className='message-model-cost';usage.after(cost);}
      cost.textContent=details;
      cost.title='本次回复的模型。API 费用按可核对的回复请求和当时的价格估算，仅含 Token，不含后台任务。';
    }else cost?.remove();
    const owner=client,sid=owner.state.active;
    window.GuitingInnerTrace.render(article,m,sid,relay,()=>owner===client && !!token && !currentBlocked() &&
      owner.state.active===sid && nodes.get(String(m.id))===article,startReadingTrace);
    const runLabel=processUI.reply(article,m,client.state.active,view.session.provider);
    const detailLabel=runLabel&&details.startsWith(runLabel.split(' · ')[0]+' · ')
      ?[runLabel,...details.split(' · ').slice(1)].join(' · '):[runLabel,details===runLabel?'':details].filter(Boolean).join(' · ');
    renderMessageActions(article,m,view,retryId,stoppedVersions,detailLabel);
    return article;
  }
  // Fetch only a validated relay upload. Never pass the authenticated URL,
  // uploaded filename or the original file's metadata to the system share sheet.
  async function shareImage(transport,attachment,signal){
    const response=await transport.request(attachment.url.replace(/^\/relay\//,'/'),{signal,cache:'no-store'});
    const max=8*1024*1024;
    if(!response.ok||response.headers.get('content-type')?.split(';')[0]!==attachment.mime||
       Number(response.headers.get('content-length'))>max)throw Error('image_unavailable');
    const reader=response.body.getReader(),parts=[];
    let length=0;
    while(true){
      const {done,value}=await reader.read();if(done)break;
      length+=value.byteLength;
      if(length>max){await reader.cancel();throw Error('image_too_large');}
      parts.push(value);
    }
    if(!length||(attachment.size!=null&&length!==attachment.size))throw Error('image_changed');
    const bitmap=await createImageBitmap(new Blob(parts,{type:attachment.mime}));
    const canvas=document.createElement('canvas');
    try{
      signal.throwIfAborted();
      const scale=Math.min(1,4096/Math.max(bitmap.width,bitmap.height));
      canvas.width=Math.max(1,Math.round(bitmap.width*scale));canvas.height=Math.max(1,Math.round(bitmap.height*scale));
      canvas.getContext('2d').drawImage(bitmap,0,0,canvas.width,canvas.height);
      const png=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));
      if(!png)throw Error('image_encode_failed');
      return new File([png],'归汀-图片.png',{type:'image/png'});
    }finally{bitmap.close();canvas.width=canvas.height=0;}
  }
  function shareMessage(message,copyImage=false){
    const owner=client,sessionId=owner.state.active,transport=relay;
    const images=window.GuitingHomeData.questionImages(message);
    const signature=JSON.stringify(images);
    window.GuitingDialogs.share(message.text,{
      copyImage,imageCount:images.length,
      readImage:(index,signal)=>shareImage(transport,images[index],signal),
      current:()=>owner===client&&!!token&&owner.state.active===sessionId&&$('#app-shell').dataset.page==='chat'&&
        owner.view().messages.some(row=>row.id===message.id&&row.text===message.text&&
          JSON.stringify(window.GuitingHomeData.questionImages(row))===signature)
    });
  }
  function renderMessageActions(article,m,view,retryId,stoppedVersions,runLabel) {
    article.querySelector('.message-actions')?.remove();if(m.streaming)return;
    const owner=client,sessionId=owner.state.active;
    const hasText=!!m.text?.trim(),canExport=hasText||window.GuitingHomeData.questionImages(m).length>0;
    const actions=ui.messageActions(article,{
      human:m.from==='human',text:m.text,busy:view.versionBusy,runLabel,
      favorite:window.GuitingHome.buttonFor(m),onAction:mode=>messageAction(m,mode),
      isCurrent:()=>client===owner&&owner.state.active===sessionId&&nodes.get(String(m.id))===article&&
        owner.view().messages.some(row=>row.id===m.id&&row.text===m.text&&row.kind===m.kind&&row.from===m.from&&
          !row.streaming&&!!row.incomplete===!!m.incomplete&&
          JSON.stringify(row.meta?.attachments||[])===JSON.stringify(m.meta?.attachments||[])),
      canExport,onCopy:()=>hasText?window.GuitingDialogs.copy(m.text):shareMessage(m,true),
      onShare:()=>shareMessage(m),
      moreActions:add=>{
        if(canExport&&!m.incomplete&&Number.isSafeInteger(m.id)&&['user','voice','reply'].includes(m.kind)&&window.GuitingNest)
          add('letter','收进小窝',()=>window.GuitingNest.collect(owner,sessionId,m),view.versionBusy,true);
        if(canExport&&m.from==='ai'&&m.kind==='reply'&&hasText&&!m.incomplete&&Number.isSafeInteger(m.id)&&
            !privacy.sensitive(sessionId)&&window.GuitingHandoff?.ordinary(m))
          add('letter','带到官端',()=>window.GuitingHandoff.open(owner,sessionId,m),view.versionBusy,true);
        if(retryId)add('retry','重新生成',()=>retryUnanswered(m,retryId),view.stoppedPrompt!==m.id&&!view.canDeleteMessage);
        if(rewrite&&m.from==='ai'&&m.kind==='reply'&&hasText&&!m.incomplete){
          add('edit','局部改写预览',()=>rewrite.open(m.text,()=>owner===client&&!!token&&sessionId===owner.state.active&&
            $('#app-shell').dataset.page==='chat'&&owner.view().messages.some(row=>row.id===m.id&&row.text===m.text&&row.from==='ai'&&row.kind==='reply'&&!row.streaming&&!row.incomplete),
            owner.canRewrite()?{
              hash:window.GuitingHomeData.hashText,
              request:(range,save)=>{
                if(save)rememberDraft();
                return owner.rewriteReply({...range,message_id:m.id},{save});
              }
            }:null),false,true);
        }
        if(view.canDeleteMessage&&Number.isSafeInteger(m.id)&&['user','voice','reply'].includes(m.kind)){
          add('trash','删除消息',()=>askDeleteMessage(m),false,true);
        }
      }
    });
    // Announce the extra action only once the current prompt is eligible again.
    if(retryId&&(view.stoppedPrompt===m.id||view.canDeleteMessage)){
      actions.querySelector('.message-more').setAttribute('aria-description','可重新生成这条提问的回答');
    }
    const versions=client.messageVersions(m);if(versions)actions.append(versionNav(versions,view));
    if(stoppedVersions&&!client.pendingVersion())actions.append(versionNav(stoppedVersions,view));
  }
  function versionNav(versions,view=client.view()){
    const nav=document.createElement('span');nav.className='message-version-nav';nav.setAttribute('role','group');nav.setAttribute('aria-label',versions.mode==='edit'?'问题版本':'回答版本');
    const count=document.createElement('span');count.textContent=`${versions.index+1} / ${versions.choices.length}`;count.setAttribute('aria-live','polite');
    for(const [offset,label,glyph]of [[-1,'上一个版本','‹'],[1,'下一个版本','›']]){
      const button=document.createElement('button');button.type='button';button.textContent=glyph;button.title=label;button.setAttribute('aria-label',label);
      const target=versions.choices[versions.index+offset];button.disabled=!target||view.versionBusy||!!view.outbox||view.streams.size>0||view.generationActive||client.state.status!=='online';
      button.onclick=async()=>{const owner=client;rememberDraft();button.disabled=true;try{await owner.selectVersion(target);if(owner===client)render();}catch{ui.toast('版本暂未切换，请等回复完成或同步后再试');}};
      if(offset<0)nav.append(button,count);else nav.append(button);
    }
    return nav;
  }
  async function askDeleteMessage(message){
    const owner=client,source=owner.state.active;
    let plan;
    try{plan=await owner.messageDeletePlan(message.id);}
    catch(error){if(owner===client&&source===owner.state.active)ui.toast(messageDeleteError(error,'暂时无法读取删除范围，请同步后重试。'));return;}
    if(owner!==client||source!==owner.state.active||!owner.view().messages.some(m=>m.id===message.id))return;
    const requestId=crypto.randomUUID();
    // Only the server knows which alternatives have no follow-up messages.
    let description='确定删除这条消息？';
    if(plan.following)description=`删除这条消息会同时删除当前分支之后的 ${plan.following} 条消息。`;
    else if(plan.answer_alternatives)description=`将删除当前回答和另外 ${plan.answer_alternatives} 个回答版本。原提问和已有后续对话的分支会保留。`;
    window.GuitingDialogs.askDelete({title:'删除消息？',description,
      onDelete:async()=>{
        if(owner!==client||source!==owner.state.active)throw Error('会话已切换，请重新选择要删除的消息。');
        const done=window.GuitingFeel.rows($('#messages'),'data-message-id',message.id);
        try{
          await owner.deleteMessage(plan,requestId);
          if(owner===client&&source===owner.state.active){displayEnd=null;render();ui.toast('已删除消息');}
        }catch(error){throw Error(messageDeleteError(error,'删除结果尚未确认，请同步聊天后再查看。'));}
        finally{done();}
      }});
  }
  function messageDeleteError(error,fallback){
    const messages={message_delete_changed:'聊天已更新，请重新查看删除范围。',message_delete_source_not_found:'聊天已更新，请重新查看删除范围。',
      message_delete_busy:'请等当前回复结束后再删除。',message_delete_native_prompt_unavailable:'这条提问缺少可保留的内容，已保留原消息。',
      message_delete_attachment_unavailable:'原图暂不可读取，已保留原消息。',
      codex_fork_history_unavailable:'这个 Codex 会话缺少截断上下文所需的历史记录。'};
    return Object.hasOwn(messages,error.message)?messages[error.message]:fallback;
  }
  function messageVersionError(error,fallback){
    const reasons={
      codex_generation_busy:'Codex 还在处理上一轮，请稍后再保存。',
      session_busy:'会话正在同步，请稍后再保存。',
      codex_fork_unavailable:'Codex 暂时无法准备新版本，请稍后再保存。',
      codex_fork_result_unknown:'Codex 还无法确认新版本，请同步会话后核对。',
      codex_session_unavailable:'原 Codex 会话暂不可用，请先同步会话。',
      codex_generation_persona_changed:'Codex 的角色设置已变更，暂时无法沿用原会话。',
      codex_fork_storage_unavailable:'Codex 暂时无法保存新版本，请稍后再试。',
      fork_storage_unavailable:'服务器暂时无法保存新版本，请稍后再试。',
      fork_contract_mismatch:'新版本信息不一致，请同步会话后核对。',
      fork_offline:'连接已断开，请联网后再保存。',
      generation_unavailable:'暂时无法核对回复状态，请同步后查看草稿。',
      send_unavailable:'新版本已建立，改稿尚未发出，请同步后查看草稿。'
    };
    if(Object.hasOwn(reasons,error.message))return reasons[error.message];
    if(error.status===401)return '登录已失效，请复制改稿并重新登录。';
    if(error.message==='rewrite_voice_recording_unavailable')return '原录音暂不可读取，原消息已保留。';
    if(error.message==='rewrite_voice_transcript_unavailable')return '无法核对原转写，原消息已保留。';
    if(['voice_versions_unavailable','voice_draft_changed','voice_transcript_required'].includes(error.message))return errorText(error);
    if(error.message==='fork_history_attachment_unavailable')return '原图暂不可读取，原消息已保留。';
    if(error.message==='fork_draft_changed')return '原提问已更新，请同步后再创建分支。';
    if(error.message==='edit_target_changed'||error.message==='send_receipt_conflict')return '新版本内容与本次编辑不一致，请同步后核对。不会自动重发。';
    if(error.message==='codex_fork_history_unavailable')return '这条消息之前的 Codex 记录不完整，无法建立新版本。改稿仍在编辑框中。';
    if(error.message==='fork_history_too_large')return '这段历史过长，无法建立新版本。请先复制改稿。';
    if(error.message==='fork_draft_storage')return '无法保存草稿，请检查本机存储后重试。';
    if(error.message==='fork_attachment_resend_unavailable')return '暂时无法保留这条消息的附件。';
    return fallback;
  }
  async function sendMessageVersion(owner,messageId,{mode,requestId,text,attachments,progress}){
    if(window.GuitingChat.isRecording(attachments)&&!text.trim())throw Error('voice_transcript_required');
    const created=await owner.forkSession(messageId,mode,requestId,{version:true,versionDraft:{text,attachments}});
    if(owner!==client||owner.state.active!==created.id)throw Error('fork_selection_changed');
    const edit=mode==='edit'?{target:created.id,requestId,text}:null;
    if(!edit)owner.draft(text);
    if(progress)progress.sending=true;
    const sending=owner.send({retainedAttachments:attachments,edit});
    render();
    try{await sending;}
    catch(error){
      const item=owner.view().outbox;
      // Read back this exact request once. Never repeat a send on a lost ACK.
      if(edit&&owner===client&&owner.state.active===created.id&&item?.phase==='unknown'&&
         item.request_id===requestId&&error.message!=='send_receipt_conflict'){
        try{await owner.reconcileSend();return;}
        catch(check){if(check.message==='send_receipt_conflict')throw check;}
      }
      throw error;
    }
  }
  async function retryUnanswered(prompt,retryId){
    const owner=client,view=owner.view();
    const stopped=view.stoppedPrompt===prompt.id&&retryId===prompt.id;
    const deleted=view.canDeleteMessage&&view.regenerate?.reply_id===retryId&&view.regenerate.prompt_id===prompt.id;
    if(!stopped&&!deleted)return;
    rememberDraft();
    try{await sendMessageVersion(owner,retryId,{mode:'regenerate',requestId:crypto.randomUUID(),text:window.GuitingChat.transcriptOf(prompt),attachments:prompt.meta?.attachments||[]});}
    catch(error){if(owner===client)ui.toast(messageVersionError(error,'新回答尚未确认，请同步聊天后查看。'));}
  }
  async function messageAction(message,mode){
    const owner=client,source=owner.state.active;
    const capability=mode==='branch'?'message_fork':'message_versions';
    if(!owner.state.capabilities?.web_sessions?.providers?.[owner.activeProvider()]?.[capability]){
      try{await owner.refreshCapabilities();}catch{ui.toast('暂时无法连接，请恢复网络后重试');return;}
      if(owner!==client||source!==owner.state.active)return;
      if(!owner.state.capabilities?.web_sessions?.providers?.[owner.activeProvider()]?.[capability]){ui.toast('服务正在更新，请稍后同步会话再试');return;}
    }
    const view=owner.view();
    if(view.versionBusy||view.sending||view.outbox||view.generationActive||view.messages.some(m=>m.streaming)){ui.toast('请等当前回复结束并确认发送结果后操作');return;}
    const index=view.messages.findIndex(m=>m.id===message.id);
    if(index<0){ui.toast('消息已更新，请重新选择。');return;}
    const human=mode==='regenerate'?view.messages.slice(0,index).findLast(m=>m.from==='human'):view.messages[index];
    const attachments=human?.meta?.attachments||[];
    const questionBranch=mode==='branch'&&owner.activeProvider()==='codex'&&message.from==='human';
    const recording=owner.activeProvider()==='codex'&&human?.from==='human'&&window.GuitingChat.isRecording(attachments);
    if(recording&&(mode!=='branch'||questionBranch)){
      if(!view.canReuseRecording){ui.toast(errorText('voice_versions_unavailable'));return;}
    }else if(mode!=='branch'||questionBranch){
      if(!human||!Array.isArray(attachments)||(attachments.length&&(human.kind!=='user'||attachments.some(item=>item?.kind!=='image')))){
        ui.toast('暂时无法保留这条消息的附件。');return;
      }
      if(attachments.length&&(!view.canAttachImage||owner.state.capabilities?.web_sessions?.providers?.[owner.activeProvider()]?.[questionBranch?'image_branch_draft':'message_image_versions']!==true)){
        ui.toast(questionBranch?'此连接暂不支持带原图创建分支。':'此连接暂不支持保留原图的新版本。');return;
      }
    }
    if(mode==='regenerate'){
      rememberDraft();
      try{await sendMessageVersion(owner,message.id,{mode,requestId:crypto.randomUUID(),text:window.GuitingChat.transcriptOf(human),attachments});}
      catch(error){if(owner===client)ui.toast(messageVersionError(error,'新回答尚未确认完成，请同步后查看。原回答已保留，不会自动重发。'));}
      return;
    }
    const dialog=$('#message-action-dialog'),field=$('#message-action-text'),confirm=$('#message-action-confirm'),cancel=$('#message-action-cancel');
    const names={branch:'创建分支',edit:'编辑消息',regenerate:'重新生成'};$('#message-action-title').textContent=names[mode];
    $('#message-action-description').textContent=mode==='branch'?'保留到这条消息的上下文，在新的会话继续。原会话不变。':'保存为这条消息的新版本并发送。原文和后续对话会保留，可用左右箭头切换。';
    if(recording){
      $('#message-action-description').textContent=questionBranch
        ?'把原录音和转写放入分支草稿。可以先修改转写或移除录音，确认后再发送。'
        :'按修改后的转写重新回答，并保留原录音。可用版本箭头找回原提问及后续对话。';
    }else if(questionBranch){
      $('#message-action-description').textContent=attachments.length?`将这条提问和 ${attachments.length} 张原图放入分支草稿。可以修改说明，点发送后再继续。`:'保留此前已完成的对话，并将这条问题放入新会话草稿。发送后继续，原会话不变。';
    }else if(mode==='edit'&&attachments.length){
      $('#message-action-description').textContent=`保存并发送文字的新版本，随新版本保留 ${attachments.length} 张原图。可用左右箭头找回原消息及后续对话。`;
    }
    $('#message-action-form label').textContent=recording?'转写文字':'消息内容';
    const pending=mode==='edit'?owner.pendingEdit(message.id):null;
    const original=recording?window.GuitingChat.transcriptOf(human):view.messages[index].text;
    field.value=pending?.text??original;
    let composing=false;
    const ime=new AbortController();
    field.addEventListener('compositionstart',()=>{composing=true;},{signal:ime.signal});
    field.addEventListener('compositionend',()=>{composing=false;},{signal:ime.signal});
    dialog.addEventListener('close',()=>ime.abort(),{once:true});
    field.oninput=()=>{if(!attempted)$('#message-action-feedback').textContent='';};
    field.readOnly=mode!=='edit';confirm.textContent=mode==='branch'?'创建分支':'保存并发送';confirm.disabled=cancel.disabled=false;$('#message-action-feedback').textContent='';dialog.dataset.busy='false';
    if(pending)$('#message-action-feedback').textContent='已恢复上次未确认的改稿。请核对后再保存。';
    const requestId=pending?.requestId??crypto.randomUUID();let attempted=false;
    cancel.onclick=()=>dialog.close();dialog.oncancel=e=>{if(dialog.dataset.busy==='true')e.preventDefault();};
    $('#message-action-form').onsubmit=async event=>{event.preventDefault();if(dialog.dataset.busy==='true'||attempted)return;
      if(mode==='edit'&&composing){$('#message-action-feedback').textContent='请先确认输入法中的文字。';return;}
      const text=field.value.trim();
      if(mode==='edit'&&text===original.trim()){
        $('#message-action-feedback').textContent='文字还没有变化，请修改后再发送。';return;
      }
      if(mode!=='branch'&&!text&&(recording||!attachments.length)){
        $('#message-action-feedback').textContent=recording?'请填写录音的转写文字。':'消息不能为空。';return;
      }
      if(owner!==client||owner.state.active!==source){$('#message-action-feedback').textContent='当前会话已变化，请关闭后重试。';return;}
      const current=owner.view().messages.find(row=>row.id===message.id);
      if(!current||current.text!==message.text||current.kind!==message.kind||
         JSON.stringify(current.meta?.attachments||[])!==JSON.stringify(message.meta?.attachments||[])){
        $('#message-action-feedback').textContent='消息内容已更新，请复制改稿后重新打开。';return;
      }
      const progress={sending:false};
      rememberDraft();attempted=true;field.readOnly=true;dialog.dataset.busy='true';confirm.disabled=cancel.disabled=true;
      try{
        if(mode==='branch'){
          const created=await owner.forkSession(message.id,mode,requestId);
          if(owner!==client||owner.state.active!==created.id)throw Error('fork_selection_changed');
          render();ui.showPage('chat');
        }else await sendMessageVersion(owner,message.id,{mode,requestId,text,attachments,progress});
        dialog.close();ui.toast(mode==='branch'?'已创建分支':'已创建新的消息版本');
      }catch(error){
        const onSource=owner===client&&owner.state.active===source;
        const retryEdit=mode==='edit'&&onSource&&!progress.sending&&!owner.view().outbox;
        if(retryEdit||(mode==='branch'&&onSource&&['fork_history_attachment_unavailable','rewrite_voice_recording_unavailable','fork_draft_storage'].includes(error.message))){
          attempted=false;confirm.disabled=false;
        }
        const status=Number.isInteger(error.status)?'（HTTP '+error.status+'）':'';
        const fallback=mode==='branch'?'分支尚未确认，请同步会话列表后查看。':
          retryEdit?'还未确认新版本'+status+'，改稿没有发出。可在这里再次保存。':
          !progress.sending?'改稿未发出'+status+'，请关闭后核对新版本和草稿。':
          '请关闭后在新版本中核对发送结果'+status+'。不会自动重发。';
        $('#message-action-feedback').textContent=messageVersionError(error,fallback);
      }
      finally{dialog.dataset.busy='false';cancel.disabled=false;field.readOnly=mode!=='edit';}
    };
    const restore=window.GuitingFeel.holdChat();
    dialog.showModal();
    (mode==='edit'?field:cancel).focus({preventScroll:true});
    restore?.();
  }
  function renderMessages(view,changedSession,resetHistory=false) {
    $('#message-version-recovery')?.remove();
    const previousPicker=$('#message-branch-picker');
    // Images can expand between the cached render and the history response,
    // before ResizeObserver runs. An unchanged scroll position still follows
    // the tail. Keep the reading anchor when the user has actually moved.
    const stick=nearLatest()||followingLatest(), previousTop=scroll.scrollTop;
    const anchor=!changedSession&&!resetHistory&&!stick?readingAnchor():null;
    let end=Math.min(displayEnd??view.messages.length,view.messages.length),start=Math.max(0,end-displayCount);
    if(anchor){
      const index=view.messages.findIndex(message=>readingKey(message)===anchor.key);
      // A new tail or history backfill must not evict the message being read.
      // Keep the same bounded window size; latest navigation releases it.
      if(index>=0&&(index<start||index>=end)){
        start=index;end=Math.min(view.messages.length,start+displayCount);displayEnd=end<view.messages.length?end:null;
      }
    }
    const messages=view.messages.slice(start,end), wanted=new Set(messages.map(m=>String(m.id)));
    // The relay replaces a provisional stream id with a permanent message id.
    // Keep only that exact session's matching reply. Never identify by prose.
    for(const m of messages){
      if(m.streaming||m.from!=='ai'||m.kind!=='reply'||!m.meta?.stream_id||nodes.has(String(m.id)))continue;
      const key='stream:'+m.meta.stream_id+':reply',article=nodes.get(key);
      if(!article||wanted.has(key)||article.readingKey!==readingKey(m))continue;
      nodes.delete(key);nodes.set(String(m.id),article);
      article.dataset.messageId=String(m.id);article.signature=null;
    }
    for(const [id,node] of nodes){
      if(wanted.has(id))continue;
      window.GuitingMarkdown?.detach(node);node.remove();nodes.delete(id);
    }
    let previous=null;const sequence=[];
    for(const message of messages) {
      const node=makeMessage(message,view);node.classList.toggle('continued',previous?.from===message.from);sequence.push(node);
      previous=message;
    }
    sequence.forEach((node,index)=>{const expected=$('#messages').childNodes[index];if(node!==expected)$('#messages').insertBefore(node,expected||null);});
    records?.sync(messages,nodes);
    showBurst(view,end>=view.messages.length);
    window.GuitingVoiceReply?.update();
    stickers?.sync();
    ui.checkMessageOptions();
    const pending=client.pendingVersion();if(pending){const recovery=document.createElement('div');recovery.id='message-version-recovery';recovery.className='message-version-recovery';recovery.append(document.createTextNode('新版本尚未完成 '),versionNav(pending));$('#messages').append(recovery);}
    const branches=client.conversationBranches();
    if(branches.length){
      const picker=previousPicker||document.createElement('label');picker.id='message-branch-picker';picker.className='message-version-recovery';
      const select=picker.querySelector('select')||document.createElement('select');select.setAttribute('aria-label','会话分支');
      if(!previousPicker)picker.append(document.createTextNode('会话分支 '),select);
      if(branches.map(b=>b.id).join(',')!==[...select.options].map(o=>o.value).join(',')){
        select.replaceChildren(...branches.map(b=>new Option(b.label,b.id)));
      }
      select.value=client.state.active;select.disabled=view.versionBusy||!!view.outbox||view.streams.size>0||view.generationActive||client.state.status!=='online';
      select.onchange=async()=>{const owner=client;rememberDraft();select.disabled=true;
        try{await owner.selectVersion(select.value);}
        catch{if(owner===client)ui.toast('分支暂未切换，请同步后再试。');}
        if(owner===client)render();};
      if($('#messages').lastChild!==picker)$('#messages').append(picker);
    }else previousPicker?.remove();
    processUI.live(view,client.state.active,client.state.status==='online',end>=view.messages.length);
    mountSteer(view,messages);
    $('#load-earlier').hidden=start===0;$('#load-later').hidden=end>=view.messages.length;
    if(changedSession || resetHistory || stick)alignLatest();
    else {
      latestTop=null;
      scroll.scrollTop=previousTop;
      const target=anchor&&sequence.find(node=>node.readingKey===anchor.key);
      if(target)scroll.scrollTop+=target.getBoundingClientRect().top-scroll.getBoundingClientRect().top-anchor.offset;
    }
    updateLatestButton();
  }
  function renderAttachment(next,missing=false,attachments=null) {
    const retained=attachments?.length?attachments:null, preview=$('#attachment-preview');
    const visible=!!(next||missing||retained);
    if(next===file&&missing===fileMissing&&retained===retainedAttachments&&preview.hidden===!visible)return;
    if(fileUrl)URL.revokeObjectURL(fileUrl);
    fileUrl='';file=next;fileMissing=missing;retainedAttachments=retained;routePanel.preview();
    preview.replaceChildren();preview.hidden=!visible;if(!visible)return;
    if(file){fileUrl=URL.createObjectURL(file);const image=document.createElement('img');image.src=fileUrl;image.alt='待发送的图片';preview.append(image);}
    const recording=window.GuitingChat.isRecording(retained);
    if(recording){
      const url=relay.attachmentUrl(retained[0].url);
      if(url){
        const audio=document.createElement('audio');
        audio.controls=true;audio.preload='none';audio.src=url;
        audio.setAttribute('aria-label','试听原录音');preview.append(audio);
      }
    }else if(retained){
      for(const [i,attachment] of retained.entries()){
        if(attachment?.kind!=='image')continue;
        const url=relay.attachmentUrl(attachment.url);if(!url)continue;
        const image=document.createElement('img');image.referrerPolicy='no-referrer';
        image.alt=attachment.name||`原图 ${i+1}`;image.src=url;preview.append(image);
      }
    }
    const name=document.createElement('span');
    name.textContent=file ? file.name : missing ? '图片尚未保存完整，请重新添加或移除' : recording?'已保留原录音':`已保留 ${retained.length} 张原图`;
    const remove=document.createElement('button');remove.type='button';remove.className='icon-button';remove.setAttribute('aria-label',recording?'移除录音':'移除图片');remove.append(ui.icon('close'));
    remove.onclick=()=>{renderAttachment(null);client?.draft(input.value,null,shownSession,true);resize();};preview.append(name,remove);
  }
  window.addEventListener('guiting:nest-mode',()=>{if(client)scheduleRender();});
  function renderNavigation() {
    if(!client)return;
    const query=window.GuitingFeel.searchValue($('#conversation-search')).trim().toLocaleLowerCase(), rows=client.displaySessions();
    if(query!==searchQuery){searchQuery=query;searchLimit=50;if(!query)searchJob=null;}
    $('#search-navigation').hidden=!query;$('#search-more').hidden=true;
    if(client.state.legacyAvailable)rows.push({id:window.GuitingChat.LEGACY,title:'旧主线记录',provider:'invalid',delete_allowed:client.state.legacyDeleteAllowed});
    $('#sidebar-conversations').replaceChildren();$('#conversation-list').replaceChildren();let count=0;
    for(const session of rows) {
      const view=client.view(client.selectedVersion(client.displayTarget(session.id))), last=view.messages.filter(m=>!m.streaming).at(-1), detail=stickers?.summary(last?.text) || last?.text || (document.documentElement.dataset.nest==='on'?'还没有消息':session.provider==='codex'?'Codex CLI':session.provider==='api'?'API':'仅查看历史');
      const confidential=hiddenSession(session.id),label=confidential?'敏感会话':session.title||'新的日常';
      function button(side) {
        const grouped=!!client.continuityInfo(session.id),b=document.createElement('button');b.type='button';b.dataset.sessionId=session.id;b.setAttribute('aria-current',String(session.id===(client.continuityInfo()?.anchor_id||client.conversationOf())));
        const avatar=document.createElement('span');avatar.className=side?'sidebar-avatar':'list-avatar';avatar.append(ui.icon(confidential?'lock':'bunny'));if(!confidential)window.GuitingAppearance.attachAvatar(avatar,'ai');
        const title=document.createElement('strong');title.textContent=label;const subtitle=document.createElement('small');subtitle.textContent=confidential?'已上锁 · 验证后查看':view.pending.length?'待发 '+view.pending.length+' 条 · 未确认送达':detail;
        if(side){const text=document.createElement('span');text.append(title,subtitle);b.append(avatar,text);}
        else{b.className='conversation-item';const stamp=document.createElement('time');stamp.textContent=confidential?'':window.GuitingHomeData.dayKey(last?.ts)===window.GuitingHomeData.dayKey(new Date().toISOString())?time(last?.ts):window.GuitingHomeData.dateLabel(last?.ts).split(' · ')[0];b.append(avatar,title,stamp,subtitle);}
        b.onclick=async()=>{rememberDraft();try{const task=grouped?client.selectDisplay(session.id):client.select(session.id);render();ui.showPage('chat');await task;}catch(error){ui.toast(errorText(error));}};
        const row=document.createElement('div');row.className='session-row';row.append(b);
        const remove=document.createElement('button');remove.type='button';remove.className='session-delete';remove.dataset.deleteSession=session.id;
        remove.hidden=confidential;remove.setAttribute('aria-label',`删除会话：${label}`);remove.title='删除会话';remove.append(ui.icon('trash'));
        remove.disabled=confidential||!!client.continuityInfo(session.id)||view.deleting || view.sending || client.state.status!=='online' || (session.provider!=='codex' && session.delete_allowed!==true);
        remove.onclick=()=>askDeleteSession(session);row.append(remove);
        const more=document.createElement('button');more.type='button';more.className='session-more';more.setAttribute('aria-label',confidential?'验证后管理敏感会话':`会话选项：${label}`);more.append(ui.icon(confidential?'lock':'more'));more.onclick=()=>confidential?b.click():sessionActions(client.state.sessions.find(s=>s.id===client.displayTarget(session.id))||session);row.append(more);return row;
      }
      $('#sidebar-conversations').append(button(true));
      if(query)continue;
      count++;$('#conversation-list').append(button(false));
    }
    if(query){renderSearch(query);return;}
    $('#search-empty').hidden=count!==0;$('#search-empty').textContent='没有找到，换个词试试吧。';
  }
  function renderSearch(query){
    const owner=client,results=owner.searchMessages(query),list=$('#conversation-list');
    for(const result of results.slice(0,searchLimit)){
      const button=document.createElement('button');button.type='button';button.className='conversation-item search-result';button.dataset.sessionId=result.sessionId;
      if(result.message)button.dataset.searchMessageId=String(result.messageId);
      const avatar=document.createElement('span');avatar.className='list-avatar';avatar.append(ui.icon('search'));
      const title=document.createElement('strong');title.textContent=result.title;
      const date=document.createElement('time');date.textContent=window.GuitingHomeData.messageTime(result.message?.ts);
      const snippet=document.createElement('small'),text=stickers?.summary(result.message?.text)||result.message?.text||'会话名称匹配';
      const index=Math.max(0,text.toLocaleLowerCase().indexOf(query.split(/\s+/)[0])),start=Math.max(0,index-28);
      snippet.textContent=(result.message?`${result.message.from==='human'?'你':'晏川'}${result.sessionId!==owner.selectedVersion(result.conversationId)?' · 其他版本':''} · `:'')+(start?'…':'')+text.slice(start,start+150).replace(/\s+/g,' ');
      button.append(avatar,title,date,snippet);button.onclick=async()=>{
        if(owner!==client)return;button.disabled=true;
        try{
          if(result.message)await openFavorite({source:result});
          else{rememberDraft();const task=owner.select(result.sessionId,{exact:true});render();ui.showPage('chat');await task;}
        }catch(error){if(owner===client)ui.toast(error.message==='reference_busy'?'请等当前回复结束后再定位消息':'这条记录暂时无法打开，请重新搜索或同步');}
        finally{button.disabled=false;}
      };list.append(button);
    }
    $('#search-empty').hidden=results.length>0;
    $('#search-more').hidden=results.length<=searchLimit;
    if(!searchJob&&$('#app-shell').dataset.page==='list'){
      const job={owner,pending:true,done:0,total:0,failed:0,offline:false};searchJob=job;
      const isCurrent=()=>searchJob===job&&client===owner&&!!window.GuitingFeel.searchValue($('#conversation-search')).trim();
      setTimeout(async()=>{
        if(!isCurrent())return;
        try{Object.assign(job,await owner.prepareSearch({isCurrent,onProgress:value=>{if(isCurrent()){Object.assign(job,value);scheduleRender();}}}));}
        catch{job.failed++;}
        finally{if(isCurrent()){job.pending=false;scheduleRender();}}
      },180);
    }
    const job=searchJob;
    $('#search-empty').textContent=job?.pending?'正在继续查找历史记录…':job?.failed||job?.offline||owner.state.status==='offline'?'已读取的记录中暂无匹配，联网或重试后可继续查找。':'没有找到，换个词试试吧。';
    $('#search-status').textContent=`找到 ${results.length} 条回忆`+(job?.pending?` · 正在查找更多记录${job.total?` ${job.done}/${job.total}`:''}…`:job?.offline||owner.state.status==='offline'?' · 离线，仅搜索本机记录':job?.failed?' · 部分记录未同步，可重试':'');
    $('#search-retry').hidden=!job||job.pending||(!job.failed&&!job.offline);
  }
  $('#search-more').onclick=()=>{searchLimit+=50;renderNavigation();};
  $('#search-retry').onclick=()=>{searchJob=null;renderNavigation();};
  function sessionActions(session=client?.view().session){
    if(!session||privacy.blocked(session.id))return;
    privacy.sessionButton(client,session.id);
    window.GuitingHandoff?.menu(client,session);
    window.GuitingBlackbox?.menu(client,session);
    window.GuitingNest?.wakeMenu?.(client,session);
    const owner=client,identity=owner.continuityInfo(session.id),renameSource=owner.state.sessions.find(s=>s.id===identity?.anchor_id)||session,continuationSource=owner.state.sessions.find(s=>s.id===owner.conversationOf(session.id))||session;window.GuitingDialogs.sessionActions({branches:session.provider==='invalid'?null:()=>openBranches(continuationSource,owner),context:session.provider==='invalid'?null:()=>openContext(session,owner),budget:session.provider==='invalid'?null:()=>openContext(session,owner,'budget'),ledger:session.provider==='invalid'?null:()=>openLedger(session,owner),memory:session.provider==='invalid'?null:()=>openMemory(session,owner),memoryReview:session.provider==='invalid'||!window.GuitingMemoryConfirmReview?.isEnabled()?null:()=>openMemoryReview(session,owner),continuationLinks:session.provider==='invalid'?null:()=>openContinuationLinks(continuationSource,owner),continuationPending:!!owner.pendingContinuation(continuationSource.id),continuation:session.provider==='invalid'?null:()=>openContext(continuationSource,owner,'continuation'),rename:session.provider==='invalid'?null:()=>window.GuitingDialogs.askRename({value:renameSource.title||'新的日常',onSave:async title=>{if(owner!==client)throw new Error('登录状态已变化，请重新打开会话。');try{await owner.renameSession(renameSource.id,title);render();ui.toast('会话名称已更改');}catch{throw new Error('名称尚未确认保存，请联网后同步列表再试。');}}}),remove:()=>askDeleteSession(session)});}
  function openMemoryReview(session,owner=client){
    if(!owner||owner!==client||!token||!window.GuitingMemoryConfirmReview?.isEnabled())return;
    window.GuitingMemoryConfirmReview.open({
      id:session.id,title:session.title,
      isCurrent:()=>owner===client&&!!token&&owner.state.sessions.some(row=>row.id===session.id),
    });
  }
  function memoryTarget(session,owner){
    if(!owner||owner!==client||!token||!session||session.provider==='invalid')return null;
    const transport=relay;
    return {id:session.id,title:session.title,
      isCurrent:()=>owner===client&&!!token&&transport===relay&&owner.state.sessions.some(row=>row.id===session.id&&row.provider!=='invalid'),
      request:async path=>{
        const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),20000);
        try{
          const response=await transport.request(path,{cache:'no-store',redirect:'error',signal:controller.signal});
          if(!response.ok)throw Error(String(response.status));
          return await response.json();
        }finally{clearTimeout(timer);}
      }
    };
  }
  function openMemory(session,owner=client){
    window.GuitingMemoryEvidence?.open(memoryTarget(session,owner));
  }
  function openMemorySpace(){
    if(!active||!client||!token||!window.GuitingMemoryEvidence)return false;
    const owner=client;
    const choices=owner.state.sessions.filter(s=>s.id&&!hiddenSession(s.id)&&s.provider!=='invalid').map(s=>{
      const target=memoryTarget(s,owner),root=owner.conversationOf(s.id);
      if(!privacy.sensitive(s.id)&&!privacy.sensitive(root))target.offerKeepsake=row=>{
        if(target.isCurrent()&&!privacy.locked&&!privacy.sensitive(s.id)&&!privacy.sensitive(root))
          window.GuitingKeepsakes.open('deep',window.GuitingKeepsakeData.fromEvidence(row,s.id,root,s.title));
      };
      return target;
    });
    if(!choices.length)return false;
    const current=choices.find(s=>s.id===client.state.active);
    return window.GuitingMemoryEvidence.open(current,choices);
  }
  function ledgerTarget(session,owner=client){
    if(!session||session.provider==='invalid'||!owner||owner!==client)return null;const transport=relay;
    return {id:session.id,title:session.title,provider:session.provider,
      isCurrent:()=>owner===client&&!!token&&owner.state.sessions.some(s=>s.id===session.id),
      request:async(path,options={},format='json')=>{const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),20000);
        try{const response=await transport.request(path,{cache:'no-store',...options,signal:controller.signal});
          if(!response.ok)throw Error(String(response.status));return format==='text'?await response.text():await response.json();
        }finally{clearTimeout(timer);}}
    };
  }
  function historyDescriptor(session,owner,initial,link){
    const isCurrent=()=>owner===client&&!!token&&owner.state.active===initial&&owner.state.sessions.some(s=>s.id===session.id);
    const transport=ledgerTarget(session,owner);
    const navigate=async(edge,guard)=>{if(!isCurrent()||!guard())throw Error('changed');rememberDraft();await owner.selectRelated(edge.source_id,edge.source_version_id,session.provider,{isCurrent:()=>isCurrent()&&guard()});if(owner!==client||!token)throw Error('changed');displayEnd=null;render();ui.showPage('chat');};
        const history=window.GuitingContinuationHistory;
        const versionVisible=edge=>!!edge.source_version_id&&!privacy.blocked(edge.source_version_id)&&[edge.source_id,edge.target_id,edge.source_version_id].every(id=>owner.state.sessions.some(s=>s.id===id&&s.provider===session.provider))&&owner.conversationOf(edge.source_version_id)===edge.source_id;
        const readRelations=async id=>{await owner.refreshSessions();if(!isCurrent())throw Error('changed');return transport.request(`/app/sessions/${encodeURIComponent(id)}/continuation/links`);};
        const descriptor=path=>{
          const edge=path.at(-1),available=()=>isCurrent()&&owner.conversationOf(initial)===session.id&&path.every(versionVisible);
          const options=(stillCurrent=()=>true)=>({targetId:session.id,provider:session.provider,readRelations,versionVisible,isCurrent:()=>available()&&stillCurrent()});
          const verify=stillCurrent=>history.verifyPath(path,options(stillCurrent));
          return {sourceId:edge.source_version_id,depth:path.length,title:`第 ${path.length} 级来源 · ${owner.state.sessions.find(s=>s.id===edge.source_id)?.title||'来源版本'}`,isCurrent:available,verify,stopReading:()=>owner.setReadingMode(session.id,false),
            read:(sid,since,limit)=>transport.request('/app/history?'+new URLSearchParams({session_id:sid,since:String(since),limit:String(limit)})),
            jump:async(stillCurrent=()=>true)=>{await verify(stillCurrent);if(!stillCurrent())throw Error('changed');await navigate(edge,()=>available()&&stillCurrent());},
            earlier:async stillCurrent=>{const result=await history.extendPath(path,options(stillCurrent));return result.status==='added'?{...result,owner:descriptor(result.path)}:result;},
            nearer:path.length>1?async stillCurrent=>{const shorter=path.slice(0,-1);await history.verifyPath(shorter,options(stillCurrent));return {owner:descriptor(shorter)};}:null};
        };
    return descriptor([{...link}]);
  }
  function openContinuationLinks(session,owner=client){
    if(!owner||owner!==client)return;rememberDraft();const initial=owner.state.active;
    const isCurrent=()=>owner===client&&!!token&&owner.state.active===initial&&owner.state.sessions.some(s=>s.id===session.id);
    const transport=ledgerTarget(session,owner);
    const navigate=async(link,incoming,guard=()=>true)=>{const valid=()=>isCurrent()&&guard();if(!valid())throw Error('changed');rememberDraft();await owner.selectRelated(incoming?link.source_id:link.target_id,incoming?link.source_version_id:null,session.provider,{isCurrent:valid});if(owner!==client||!token)throw Error('changed');displayEnd=null;render();ui.showPage('chat');};
    window.GuitingContinuationLinks.open({id:session.id,title:session.title,provider:session.provider,isCurrent,
      resolve:id=>owner.state.sessions.find(s=>s.id===id),
      read:async()=>{await owner.refreshSessions();if(!isCurrent())throw Error('changed');return transport.request(`/app/sessions/${encodeURIComponent(session.id)}/continuation/links`);},
      readOutcome:link=>ledgerTarget({id:link.source_id,provider:link.provider},owner).request(`/app/sessions/${encodeURIComponent(link.source_id)}/usage-ledger?`+new URLSearchParams({mode:link.provider,scope:'session'})),
      openOutcomeMessage:async(link,messageId)=>{if(!isCurrent())throw Error('changed');rememberDraft();await openFavorite({source:{conversationId:link.target_id,sessionId:link.target_id,messageId}});},
      navigate,
      history:owner.conversationOf(initial)!==session.id?null:link=>{
        const value=historyDescriptor(session,owner,initial,link);if(!value.isCurrent())throw Error('changed');ui.showPage('chat',{openLatest:false});window.GuitingContinuationHistory.open(value,{continuous:owner.readingMode(session.id)});
      }
    });
  }
  let readingClient=null,readingSession='',readingSerial=0,readingOnline=false;
  function resetReading(){readingClient=null;readingSession='';readingOnline=false;++readingSerial;$('#continuation-reading-bar').hidden=true;if(window.GuitingContinuationHistory.isContinuous())window.GuitingContinuationHistory.clear();}
  async function updateReading({retry=false}={}){
    const owner=client,root=owner?.conversationOf(),session=owner?.state.sessions.find(s=>s.id===root),bar=$('#continuation-reading-bar');
    if(!owner||!active||!token||$('#app-shell').dataset.page!=='chat'||!owner.readingMode(root)){resetReading();return;}
    bar.hidden=false;
    const online=owner.state.status==='online',initial=owner.state.active;
    if(!retry&&readingClient===owner&&readingSession===initial&&readingOnline===online)return;
    resetReading();bar.hidden=false;readingClient=owner;readingSession=initial;readingOnline=online;const attempt=++readingSerial;
    const current=()=>attempt===readingSerial&&client===owner&&owner.state.active===initial&&owner.readingMode(root)&&$('#app-shell').dataset.page==='chat'&&!!token;
    const note=$('#continuation-reading-note');note.textContent=online?'正在核对旧原文来源…':'连续阅读已开启；联网后重新核对旧原文。';if(!online)return;
    try{
      await owner.refreshSessions();if(!current())return;
      const report=window.GuitingContinuationLinks.normalize(await ledgerTarget(session,owner).request(`/app/sessions/${encodeURIComponent(root)}/continuation/links`),root,session.provider);if(!current())return;
      if(!report.supported)throw Error('reading_unavailable');
      const incoming=report.relations.find(edge=>edge.target_id===root);
      if(!incoming){if(report.partial)throw Error('reading_unavailable');note.textContent='连续阅读已开启；创建续窗后会重新核对旧原文。';return;}
      if(!incoming.source_version_id)throw Error('reading_unavailable');
      const descriptor=historyDescriptor(session,owner,initial,incoming);if(!descriptor.isCurrent())throw Error('reading_unavailable');
      window.GuitingContinuationHistory.open(descriptor,{continuous:true});note.textContent='连续阅读 · 旧原文只读，当前草稿与发送对象仍在本窗。';
    }catch{if(current())note.textContent='旧原文来源暂不可用，未展开。当前草稿仍保留，可重新核对。';}
  }
  $('#continuation-reading-retry').onclick=()=>void updateReading({retry:true});
  $('#continuation-reading-stop').onclick=async()=>{const owner=client;if(!owner)return;try{await owner.setReadingMode(owner.conversationOf(),false);resetReading();}catch{ui.toast('阅读选择未保存，请稍后再试。');}};
  window.addEventListener('guiting:auth-change',e=>{if(!e.detail?.connected)resetReading();});
  window.addEventListener('guiting:page-change',()=>void updateReading());
  // Read-only foreground advice is independent of both opt-in automations.
  // It never creates, sends, stops a generation or writes a continuation draft.
  let priorityState=null,priorityTimer=null,priorityJob=null,priorityAbort=null,prioritySerial=0;
  const priorityVisible=owner=>owner&&owner===client&&active&&!!token&&!document.hidden&&navigator.onLine&&owner.state.status==='online'&&$('#app-shell').dataset.page==='chat'&&owner.view().session.provider==='codex';
  function resetPriority(){
    ++prioritySerial;clearTimeout(priorityTimer);priorityTimer=null;priorityAbort?.abort();priorityAbort=null;priorityJob=null;priorityState=null;
    const bar=$('#rollover-priority-bar');bar.hidden=true;delete bar.dataset.stage;$('#rollover-priority-title').textContent='';$('#rollover-priority-note').textContent='';
  }
  function paintPriority(){
    const state=priorityState,owner=state?.owner;
    if(!state||!priorityVisible(owner)||owner.state.active!==state.version){if(state)resetPriority();return null;}
    const bar=$('#rollover-priority-bar'),view=owner.view();let plan=null;
    try{if(state.budget)plan=window.GuitingContextStages.analyze(state.budget,{id:state.version,provider:'codex'});}catch{}
    const pending=!!owner.pendingContinuation(state.root),roll=owner.rolloverStatus(state.root),last=view.messages.filter(m=>m.kind!=='thinking').at(-1);
    const busy=!!(view.versionBusy||view.loading||view.error||view.generationError||view.outbox||view.reconciling||view.generationActive||view.streams.size||last?.from==='human'&&!view.generation?.terminal);
    const advice=window.GuitingContextStages.priority(plan,{pending,busy,hasDraft:!!(view.draft||view.file||view.fileMissing||view.retainedAttachments.length),armed:roll.armed,viewingVersion:state.version!==state.root});
    if(advice)state.hadHigh=true;else if(plan?.available)state.hadHigh=false;
    if(!advice&&!state.hadHigh){bar.hidden=true;delete bar.dataset.stage;return null;}
    bar.hidden=false;bar.dataset.stage=advice?.stage||'unavailable';
    $('#rollover-priority-title').textContent=advice?.headline||'换窗观测不可用，请重新核对上下文。';
    $('#rollover-priority-note').textContent=advice?`${state.budget.context_tokens.toLocaleString('en-US')} / ${state.budget.context_window.toLocaleString('en-US')} Token · ${advice.detail}`:'先前的 700K／800K 阶段已撤下；当前输入、回复与接续材料继续保留。';
    $('#rollover-priority-open').textContent=advice?.label||'核对上下文';
    return advice;
  }
  function readPriority(){
    if(priorityJob)return priorityJob;const state=priorityState;if(!state||!priorityVisible(state.owner))return Promise.resolve();
    const attempt=prioritySerial,transport=relay,controller=new AbortController();priorityAbort=controller;
    const current=()=>prioritySerial===attempt&&priorityState===state&&priorityVisible(state.owner)&&state.owner.state.active===state.version;
    const timeout=setTimeout(()=>controller.abort(),20000);
    const job=(async()=>{
      try{const response=await transport.request(`/app/sessions/${encodeURIComponent(state.version)}/context-budget`,{cache:'no-store',redirect:'error',signal:controller.signal});const value=await response.json();if(!response.ok)throw Error('budget_unavailable');if(!current())return;window.GuitingContextStages.analyze(value,{id:state.version,provider:'codex'});state.budget=value;}
      catch{if(current())state.budget=null;}
      finally{clearTimeout(timeout);if(current()){priorityJob=null;priorityAbort=null;paintPriority();priorityTimer=setTimeout(()=>{priorityTimer=null;void readPriority();},15000);}}
    })();priorityJob=job;return job;
  }
  function updatePriority(){
    const owner=client;if(!priorityVisible(owner)){resetPriority();return;}
    if(priorityState?.owner!==owner||priorityState?.version!==owner.state.active){resetPriority();priorityState={owner,version:owner.state.active,root:owner.conversationOf(),budget:null,hadHigh:false};}
    paintPriority();if(!priorityJob&&priorityTimer===null)void readPriority();
  }
  $('#rollover-priority-open').onclick=async()=>{
    const state=priorityState;if(!state||!priorityVisible(state.owner))return;rememberDraft();clearTimeout(priorityTimer);priorityTimer=null;
    const button=$('#rollover-priority-open');button.disabled=true;
    try{await readPriority();if(priorityState!==state||!priorityVisible(state.owner)||state.owner.state.active!==state.version)return;
      const advice=paintPriority(),session=state.owner.state.sessions.find(s=>s.id===state.root);if(!session)return;
      if(state.version!==state.root){const transport=ledgerTarget({...session,id:state.version},state.owner);window.GuitingContext.openBudget({id:state.version,title:'当前消息版本 · '+session.title,provider:'codex',isCurrent:()=>priorityState===state&&priorityVisible(state.owner)&&state.owner.state.active===state.version,request:transport.request});}
      else openContext(session,state.owner,advice?.action||'budget');
    }finally{button.disabled=false;}
  };
  window.addEventListener('guiting:auth-change',e=>{if(!e.detail?.connected)resetPriority();});
  window.addEventListener('guiting:page-change',()=>{resetPriority();updatePriority();});
  document.addEventListener('visibilitychange',()=>{resetPriority();updatePriority();});
  window.addEventListener('pagehide',resetPriority);
  let prepTimer=null,prepClient=null,prepSession='',prepActive=false,prepSerial=0;
  function resetPreparation(){clearTimeout(prepTimer);prepTimer=null;prepClient=null;prepSession='';++prepSerial;$('#continuation-preparation-bar').hidden=true;$('#auto-rollover-bar').hidden=true;}
  function updatePreparation(){
    const owner=client,root=owner?.conversationOf(),bar=$('#continuation-preparation-bar');
    if(!owner||!active||!token||document.hidden||$('#continuation-dialog').open||$('#app-shell').dataset.page!=='chat'||owner.state.status!=='online'){resetPreparation();return;}
    if(!(owner.preparationStatus(root).enabled||owner.rolloverStatus(root).hasApproval||owner.rolloverStatus(root).pending||owner.rolloverStatus(root).arrived)){bar.hidden=true;$('#auto-rollover-bar').hidden=true;if(prepActive&&prepClient===owner&&prepSession===owner.state.active)return;resetPreparation();return;}
    const status=owner.preparationStatus(root),roll=owner.rolloverStatus(root);bar.hidden=!status.enabled;$('#auto-rollover-bar').hidden=!(roll.hasApproval||roll.pending||roll.arrived);$('#auto-rollover-note').textContent=roll.pending?'自动建窗请求待核对（含提交前中止）；不会自动重试。':roll.arrived?'此窗由一次 600K 许可创建；当前内容仍是未发送草稿。':roll.unavailable?'许可记录不可用，请打开续窗包重新核对。':roll.note||'已保存一次许可，等待有效 600K 观测及本窗空闲。';$('#auto-rollover-review').hidden=roll.arrived;$('#continuation-preparation-note').textContent=status.note||(status.hasDraft?'已有接续材料草稿，待本人核对。':'已启用 500K 自动准备，等待符合条件的观测。');
    if(prepActive||prepTimer!==null&&prepClient===owner&&prepSession===owner.state.active)return;
    clearTimeout(prepTimer);prepTimer=null;prepClient=owner;prepSession=owner.state.active;const initial=owner.state.active,attempt=++prepSerial;
    const current=()=>client===owner&&attempt===prepSerial&&owner.state.active===initial&&!document.hidden&&$('#app-shell').dataset.page==='chat'&&!$('#continuation-dialog').open;
    prepActive=true;void (async()=>{await owner.prepareContinuationDraft(root,{isCurrent:current});if(current())await owner.runAutoRollover(root,{isCurrent:current});})().finally(()=>{prepActive=false;if(current())prepTimer=setTimeout(()=>{prepTimer=null;updatePreparation();},15000);else updatePreparation();});
  }
  $('#auto-rollover-review').onclick=()=>{$('#continuation-preparation-open').onclick();};
  $('#continuation-preparation-open').onclick=()=>{const owner=client,session=owner?.state.sessions.find(s=>s.id===owner.conversationOf());if(owner&&session)openContext(session,owner,'continuation');};
  window.addEventListener('guiting:auth-change',e=>{if(!e.detail?.connected)resetPreparation();});
  window.addEventListener('guiting:page-change',()=>{resetPreparation();updatePreparation();});
  document.addEventListener('visibilitychange',()=>{resetPreparation();updatePreparation();});
  window.addEventListener('pagehide',resetPreparation);
  $('#continuation-dialog').addEventListener('close',()=>{resetPreparation();updatePreparation();});
  function updateContinuousChat(){
    const owner=client,bar=$('#continuous-chat-bar'),g=owner?.continuityInfo();bar.hidden=!owner||!token||!active||$('#app-shell').dataset.page!=='chat'||!g&&!owner.hasContinuity(owner.state.active);if(bar.hidden)return;
    $('#continuous-chat-note').textContent=g?`连续对话 · 共 ${g.windows} 窗 · ${g.at_latest?'当前续窗':'正在查看旧窗'}；发送和窗口选项指向本窗。`:owner.state.continuityError||'连续对话来源尚待核对，当前按独立窗口显示。';
    $('#continuous-chat-current').textContent=g?'回到当前续窗':'重新核对分组';$('#continuous-chat-current').hidden=!!g?.at_latest;$('#continuous-chat-current').disabled=owner.state.status!=='online';
  }
  $('#continuous-chat-current').onclick=async()=>{const owner=client;if(!owner)return;rememberDraft();try{const g=owner.continuityInfo();if(g)await owner.selectDisplay(g.anchor_id);else await owner.refreshSessions();if(client===owner)render();}catch{if(client===owner)ui.toast('连续对话尚未核对，保留当前草稿与独立窗口。');}};
  $('#continuous-chat-detach').onclick=async()=>{const owner=client;if(!owner)return;rememberDraft();try{await owner.detachContinuity(owner.state.active);if(client===owner)render();}catch{if(client===owner)ui.toast('分组选择尚未保存，原记录继续保留。');}};
  window.addEventListener('guiting:auth-change',e=>{if(!e.detail?.connected){$('#continuous-chat-bar').hidden=true;$('#continuous-chat-note').textContent='';}});
  window.addEventListener('guiting:page-change',updateContinuousChat);
  function openBranches(session,owner){
    const link=ledgerTarget(session,owner);
    if(!link)return;
    const initial=owner.state.active,root=session.id,transport=relay;
    const activeRoot=owner.conversationOf(initial)===root;
    const id=activeRoot?initial:owner.selectedVersion(root);
    const valid=()=>link.isCurrent()&&relay===transport&&owner.state.active===initial&&
      owner.state.status==='online'&&owner.conversationOf(id)===root&&(activeRoot||owner.selectedVersion(root)===id);
    const idle=key=>{
      const view=owner.view(key);
      return !view.outbox&&!view.streams.size&&!view.generationActive&&!view.reconciling&&!view.versionBusy&&!view.deleting;
    };
    window.GuitingBranches.open({...link,id,root,activeId:initial,isCurrent:valid,
      budget:()=>openContext({...session,id},owner,'budget'),
      continuation:()=>openContext(session,owner,'continuation'),
      navigate:async(node,mid,guard)=>{
        const ready=()=>valid()&&guard();
        if(!ready()||!idle(initial)||!idle(node.id))throw Error('busy');
        rememberDraft();
        if(mid){
          await owner.refreshSessions();
          if(!ready()||owner.conversationOf(node.id)!==node.root_id)throw Error('changed');
          await owner.sync(node.id);
          if(!ready()||!idle(initial)||!idle(node.id))throw Error('changed');
          await openFavorite({source:{conversationId:node.root_id,sessionId:node.id,messageId:mid}},guard);
        }else{
          await owner.selectRelated(node.root_id,node.id,session.provider,{isCurrent:ready});
          if(owner!==client||!token||owner.state.active!==node.id)throw Error('changed');
          displayEnd=null;render();ui.showPage('chat',{openLatest:false});
        }
      }});
  }
  function openLedger(session,owner=client){window.GuitingLedger.open(ledgerTarget(session,owner));}
  function openContext(session,owner=client,mode='settings'){
    if(!owner||owner!==client)return;const transport=relay;
    const root=owner.conversationOf(session.id),version=owner.state.active;
    window.GuitingContext[mode==='budget'?'openBudget':mode==='continuation'?'openContinuation':'open']({id:session.id,title:session.title,provider:session.provider,
      root,
      clockVersion:()=>{
        if(owner!==client||!token||relay!==transport||owner.state.status!=='online'||owner.state.active!==version)return null;
        const id=owner.conversationOf(version)===root?version:owner.selectedVersion(root);
        return owner.conversationOf(id)===root&&owner.state.sessions.some(s=>s.id===id&&s.provider===session.provider)?id:null;
      },
      identitySources:()=>owner.visibleSessions().filter(s=>s.id!==root&&['api','codex'].includes(s.provider))
        .map(({id,title,provider})=>({id,title,provider})),
      recentMessages:()=>{
        if(owner!==client||transport!==relay||!token||owner.state.active!==version||owner.conversationOf(version)!==root||
           owner.selectedVersion(root)!==version||owner.state.status!=='online')return [];
        const view=owner.view();
        if(view.loading||view.error||view.versionBusy)return [];
        return view.messages.filter(m=>m.from==='human'&&m.kind==='user'&&m.meta?.api_session===version&&
          !m.meta.web_deleted&&!m.meta.whisper&&!m.meta.private&&!m.meta.attachments?.length&&m.text.trim())
          .slice(-4).reverse().map(m=>({id:m.id,text:m.text}));
      },
      autoPrepareEnabled:()=>owner.preparationStatus(session.id).enabled,setAutoPrepare:enabled=>owner.setAutoPrepare(session.id,enabled),
      rolloverStatus:()=>owner.rolloverStatus(session.id),approveAutoRollover:enabled=>owner.approveAutoRollover(session.id,enabled),
      keepChat:()=>owner.keepChat(session.id),setKeepChat:enabled=>owner.setKeepChat(session.id,enabled),
      readingMode:()=>owner.readingMode(session.id),setReadingMode:enabled=>owner.setReadingMode(session.id,enabled),
      continuationDraft:()=>owner===client&&token?owner.continuationDraft(session.id):null,
      saveContinuationDraft:async(value,options)=>{if(owner!==client||!token)throw Error('changed');await owner.saveContinuationDraft(session.id,value,options);},
      openSource:async reference=>{if(owner!==client||!token||reference.conversationId!==session.id)throw Error('changed');await openFavorite({source:reference});if(owner!==client||!token)throw Error('changed');continuationReturn={owner,id:session.id};updateContinuationReturn();},
      captureContext:async()=>{if(owner!==client||!token)throw Error('changed');return owner.captureContinuationContext(session.id);},
      pendingContinuation:()=>owner===client&&token?owner.pendingContinuation(session.id):null,reconcileDraft:async(options)=>{
      if(owner!==client||!token)throw Error('changed');rememberDraft();
      const created=await owner.reconcileContinuation(session.id,options);if(owner!==client||!created)throw Error('changed');
      render();ui.showPage('chat');ui.toast(options?.skipContext?'已停止后续设置复制，续窗包保留为草稿，尚未发送。':'已核对原创建请求，续窗包保留为草稿，尚未发送。');
    },request:async(path,options={})=>{
      const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),20000);
      try{const response=await transport.request(path,{cache:'no-store',...options,signal:controller.signal});
        const data=await response.json();if(!response.ok)throw Error(String(response.status));return data;
      }finally{clearTimeout(timer);}},
      isCurrent:()=>owner===client&&!!token&&owner.state.sessions.some(row=>row.id===session.id),
      continueDraft:async(text,registration,contextSnapshot)=>{
        if(owner!==client||!token||!owner.canCreate(session.provider))throw Error('unavailable');
        if(contextSnapshot&&registration?.supported!==true)throw Error('continuation_context_source_unavailable');
        rememberDraft();const created=registration?.supported===true
          ?await owner.createContinuation(session.id,text,registration.source_version_id,registration.request_id,{contextSnapshot})
          :await owner.createSession(session.provider,(session.title||'新的日常').slice(0,100)+' · 续窗');
        if(owner!==client||!created)throw Error('changed');
        if(registration?.supported!==true){await owner.setReadingMode(created.id,owner.readingMode(session.id));owner.draft(text,null,created.id);await owner.flush();if(owner.state.storageError)throw Error('continuation_storage');await owner.saveContinuationDraft(session.id,null);}
        render();ui.showPage('chat');ui.toast('续窗包已放入新窗草稿，确认后再发送。');
      }});
  }
  function askDeleteSession(session) {
    const owner=client;rememberDraft();
    window.GuitingDialogs.askDelete({description:`${owner.continuityInfo(session.id)?'这里只删除当前底层窗口；本机连续对话分组将撤下，其他窗口保留。\n':''}确定删除“${session.title || '新的日常'}”吗？\n本会话的聊天记录、所有消息版本和本机草稿将永久删除，无法恢复。独立分支及其草稿引用的附件、收藏的文字副本和已保存的记忆会保留。`,onDelete:async()=>{
      if(!owner || owner!==client)throw new Error('登录状态已变化，请重新打开会话后操作。');
      const done=window.GuitingFeel.rows($('#conversation-list'),'data-session-id',session.id);
      try {const deleted=await owner.deleteSession(session.id);render();ui.toast(deleted.attachment_cleanup_failed>0?'会话已删除，部分附件尚未清理':'会话已删除');}
      catch(error){
        const category=String(error.message || '');
        let message='暂时无法删除，请检查网络后重试。';
        if(category.includes('web_session_delete_job_active') || category==='session_busy')message='此会话仍有任务运行，请等回复结束后再删除。';
        else if(error.deletionUncertain)message='暂时无法确认删除结果。请取消弹窗并重新同步列表，核对后再操作。';
        else if(error.retired)message='Codex 会话已结束，但尚未删除。请重新同步后再试。';
        else if(category.includes('forbidden') || category.includes('unavailable'))message='服务器暂不允许删除此会话，请重新同步后再试。';
        else if(category==='delete_offline')message='当前处于离线状态，请联网后再删除。';
        else if(category==='session_missing')message='此会话已经变化或不存在，请取消并重新同步。';
        throw new Error(message);
      }finally{done();}
    }});
  }
  // Keep one in-memory view, scoped to the authorized session version. Do not cache a draft or key here.
  const routePanel=(()=>{
    const dialog=$('#route-dialog'),form=$('#route-form'),entry=$('#chat-route'),settings=$('#settings-route');
    const fields=$('#route-fields'),catalog=$('#route-models'),feedback=$('#route-feedback'),usage=window.GuitingUsage;
    const tasks={image:'图片',translate:'翻译',code:'编程',write:'写作',long:'长文'};
    const labels={api:'API',codex:'Codex CLI'};
    const hints={default:'使用上方默认模型。修改连接中的默认模型后，本窗跟随更新。',
      locked:'本窗一直使用指定模型。切换消息版本时保留这项选择。',
      auto:'从上到下取第一个匹配项。留空或未匹配时用默认模型。文字按开头 512 字判断，长文从 2,000 字起。'};
    const errors={model_route_changed:'本窗设置或连接已变化，请重新读取后再保存。',
      model_busy:'Codex 正在工作，请稍后再保存。',model_unavailable:'Codex 未提供这个模型，请读取列表重新选择。',
      model_connection_unavailable:'请在「模型与连接」中确认当前配置。API 选模需要一个已配置的连接。',
      model_session_unavailable:'当前会话暂时无法设置模型，请切回可用会话。',
      model_route_invalid:'请检查模型 ID 和选择方式。',offline:'当前离线，重新连接后再试。'};
    for(const [key,label] of Object.entries(tasks)){
      const row=document.createElement('label'),field=$('#route-locked').cloneNode();
      field.id='route-'+key;field.placeholder='默认模型';field.setAttribute('aria-label',label+'模型');
      row.append(label,field);$('#route-rules').append(row);
    }
    let target=null,data=null,readKey='',mode='default',busy=false,serial=0,controller=null,failed=false,liveModel='';
    const valid=()=>!!target&&client===target.owner&&active&&!!token&&client.state.active===target.sid&&
      client.activeProvider()===target.provider&&client.state.capabilities?.model_routing===1;
    function note(text,error=false){feedback.textContent=text;feedback.dataset.error=String(error);}
    function choose(value){
      mode=value;
      for(const button of $$('[data-route-mode]'))button.setAttribute('aria-pressed',String(button.dataset.routeMode===mode));
      $('#route-lock').hidden=mode!=='locked';$('#route-rules').hidden=mode!=='auto';
      $('#route-hint').textContent=hints[mode];
    }
    function fill(policy){
      choose(policy?.mode||'default');
      $('#route-locked').value=policy?.locked||'';$('#route-once').value=policy?.once||'';
      for(const key of Object.keys(tasks))$('#route-'+key).value=policy?.rules?.[key]||'';
    }
    function pending(value){
      busy=value;
      for(const el of dialog.querySelectorAll('input,button:not([data-close-dialog])'))el.disabled=value||!data&&el.id!=='route-reload';
    }
    function cancel(){
      serial++;controller?.abort();controller=null;pending(false);
    }
    function clearPanel(){
      catalog.replaceChildren();fill(null);fields.hidden=true;note('');
      for(const id of ['route-name','route-provider','route-default'])$('#'+id).textContent='';
    }
    function reset(){
      cancel();target=data=null;readKey=liveModel='';failed=false;
      if(dialog.open)dialog.close();
      clearPanel();entry.hidden=settings.hidden=true;entry.firstElementChild.textContent='';entry.removeAttribute('title');entry.removeAttribute('aria-label');
    }
    function preview(){
      if(!valid())return;
      const name=labels[target.provider];
      let label=name+' · '+(failed?'重新读取':'本窗模型');
      if(client.state.status!=='online')label=name+' · 离线';
      else if(liveModel)label='回复中 · '+liveModel;
      else if(data?.stale)label='连接已更改 · 核对模型';
      else if(data){
        const hasImage=!!file||!!retainedAttachments?.some(a=>a.kind==='image'||a.mime?.startsWith('image/'));
        const choice=usage.routePreview(data,input.value,hasImage);
        label=[choice.reason,choice.model].filter(Boolean).join(' · ');
      }
      entry.firstElementChild.textContent=label;entry.title=name+' · '+label;
      entry.setAttribute('aria-label','本窗模型，'+name+'，'+label);
    }
    function display(){
      if(!dialog.open||!valid())return;
      $('#route-name').textContent=client.displayTitle(client.conversationOf())||client.view().session.title||'当前会话';
      $('#route-provider').textContent=labels[target.provider]+' · 默认模型';
      $('#route-default').textContent=data?.default_model||'暂不可用';fields.hidden=!data;
      if(!data)return;
      fill(data.stale?null:data.policy);
      if(data.stale)note('连接已更改。旧规则已暂停，请重新设置，或直接保存以恢复默认。',true);
      else note(target.provider==='codex'?'保存时会核对新模型是否可用。':'请使用当前 API 支持的模型 ID。');
    }
    function policy(){
      const read=id=>$('#route-'+id).value.trim();
      const p={mode,once:read('once'),locked:mode==='locked'?read('locked'):'',rules:{}};
      if(mode==='auto')for(const key of Object.keys(tasks))if(read(key))p.rules[key]=read(key);
      if(mode==='auto'&&!Object.keys(p.rules).length)throw Error('请至少为一种任务选择模型。');
      if(mode==='locked'&&!p.locked)throw Error('请填写要锁定的模型 ID。');
      if([p.once,p.locked,...Object.values(p.rules)].some(v=>v&&!usage.modelName(v)))throw Error('只需填写模型 ID，请勿填写密钥或网址。');
      return p;
    }
    function check(value){
      const p=value?.policy;
      if(value?.ok!==true||value.contract_version!==1||value.api_session!==target.sid||value.provider!==target.provider||
        value.root_id!==client.conversationOf()||!/^[a-f0-9]{64}$/.test(value.basis)||usage.count(value.revision)===null||
        !usage.modelName(value.default_model)||!Object.hasOwn(hints,p?.mode)||!p.rules||typeof p.rules!=='object'||
        typeof p.once!=='string'||typeof p.locked!=='string'||Object.keys(p.rules).some(k=>!Object.hasOwn(tasks,k))||
        [p.once,p.locked,...Object.values(p.rules)].some(v=>v!==''&&!usage.modelName(v)))throw Error('invalid');
      return value;
    }
    async function request(kind='read',body=null){
      if(!valid())return;
      cancel();const run=serial,own=controller=new AbortController(),timeout=setTimeout(()=>own.abort(),25000);
      const current=()=>run===serial&&valid(),saving=kind==='save',listing=kind==='list';
      const path=listing?(target.provider==='codex'?'/provider/models':'/app/provider/api/models')
        :'/app/sessions/'+encodeURIComponent(target.sid)+'/model-routing';
      pending(true);
      if(dialog.open)note(saving?'正在保存…':listing?'正在读取可用模型…':'正在读取本窗设置…');
      try{
        if(client.state.status!=='online'||!navigator.onLine)throw Error('offline');
        const response=await relay.request(path,{cache:'no-store',redirect:'error',signal:own.signal,
          ...(saving?{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})});
        const value=await response.json();if(!current())return;
        if(!response.ok)throw Error(value?.detail||value?.error||'failed');
        if(listing){
          const names=Array.isArray(value.models)?value.models.map(m=>usage.modelName(target.provider==='api'?m:m?.model)).filter(Boolean):[];
          if(!names.length)throw Error('empty');
          catalog.replaceChildren(...[...new Set(names)].map(name=>new Option(name,name)));
          note('已读取 '+catalog.options.length+' 个模型。点输入框选择，也可以填写模型 ID。');
          return;
        }
        const checked=check(value);
        if(saving&&checked.revision!==body.revision+1)throw Error('invalid');
        data=checked;failed=false;
        if(saving){dialog.close();ui.toast('已保存本窗模型');}
        else display();
      }catch(error){
        if(!current())return;
        const editable=['model_busy','model_unavailable','model_route_invalid'].includes(error.message);
        if(kind==='read'||saving&&!editable){data=null;failed=true;}
        if(kind==='read')display();
        if(dialog.open)note(Object.hasOwn(errors,error.message)?errors[error.message]:listing?'暂时无法读取列表，可以手动填写模型 ID。':
          saving?'尚未确认保存结果。请重新读取核对，不会自动重试。':'暂时无法读取本窗模型，请重新读取。',true);
      }finally{
        clearTimeout(timeout);
        if(current()){controller=null;pending(false);preview();}
      }
    }
    function paint(view){
      const provider=view.session.provider,sid=client.state.active;
      if(!active||!token||!sid||!Object.hasOwn(labels,provider)||client.state.capabilities?.model_routing!==1||
          provider==='codex'&&view.session.delete_allowed===true){if(target)reset();return;}
      if(!valid()){reset();target={owner:client,sid,provider};}
      entry.hidden=settings.hidden=false;
      liveModel=view.generationActive?usage.modelName(view.generation?.model):'';
      const mid=view.messages.findLast(m=>m.from==='human'&&!m.streaming)?.id||0;
      const key=String(mid);
      if(client.state.status!=='online')readKey='';
      else if(!dialog.open&&liveChatVisible()&&readKey!==key){
        readKey=key;void request();
      }
      preview();
    }
    function open(){
      if(!valid()||dialog.open)return;
      clearPanel();dialog.showModal();dialog.scrollTop=0;display();void request();
    }
    form.onsubmit=event=>{
      event.preventDefault();if(!valid()||busy||!data)return;
      try{void request('save',{basis:data.basis,root_id:data.root_id,revision:data.revision,policy:policy()});}
      catch(e){note(e.message,true);}
    };
    const changed=()=>{if(data&&!busy)note('保存后只影响本窗接下来的消息。');};
    form.addEventListener('input',changed);
    for(const button of $$('[data-route-mode]'))button.onclick=()=>{choose(button.dataset.routeMode);changed();};
    $('#route-clear').onclick=()=>{fill(null);note('保存后将清除本窗规则和单次选择。');};
    $('#route-catalog').onclick=()=>void request('list');
    $('#route-reload').onclick=()=>{catalog.replaceChildren();void request();};
    entry.onclick=settings.onclick=open;
    dialog.addEventListener('close',()=>{
      if(dialog.open)return;
      const refresh=busy||failed;cancel();clearPanel();if(refresh)invalidate();
    });
    function invalidate(){
      if(!target||dialog.open)return;
      readKey='';if(valid()){data=null;paint(client.view());}
    }
    for(const event of ['guiting:profile-close','guiting:page-change','online','pageshow'])window.addEventListener(event,invalidate);
    window.addEventListener('guiting:auth-change',event=>{if(!event.detail?.connected)reset();});
    document.addEventListener('visibilitychange',()=>{if(!document.hidden)invalidate();});
    return {paint,preview};
  })();

  const interactionMode=window.GuitingMood?.create(()=>{
    if(!client||!token||!active||$('#app-shell').dataset.page!=='chat')return null;
    const owner=client,id=owner.state.active,session=owner.state.sessions.find(s=>s.id===id);
    if(!session||!['api','codex'].includes(session.provider))return null;
    const transport=relay,root=owner.conversationOf(id);
    return {owner,id,root,online:owner.state.status==='online',title:owner.displayTitle(id)||session.title||'当前对话',
      request:(...args)=>transport.request(...args),settings:()=>openContext(session,owner)};
  });
  function render({resetHistory=false}={}) {
    window.GuitingHandoff?.check();
    window.GuitingBlackbox?.check();
    if(!client || !active)return;
    privacy.guard();
    if(privacy.locked){window.GuitingElsewhere?.clear();return;}
    if(privacy.blocked(client.state.active)){
      window.GuitingElsewhere?.clear();
      mountSteer(null);
      if(shownSession){window.GuitingMarkdown?.settleInk();rememberDraft();shownSession='';nodes.clear();input.value='';renderAttachment(null);}
      $('#messages').replaceChildren();$('#chat-name').textContent='敏感会话';
      $('#pending-bar').hidden=true;$('#send-recovery').hidden=true;
      $('#send-button').disabled=true;$('#add-image').disabled=true;
      resetReading();renderNavigation();window.GuitingHome.renderSaved();
      return;
    }
    interactionMode?.sync();
    window.GuitingMemoryEvidence?.reconcile(client.state.sessions);
    window.GuitingDialogs.reconcileShare();
    rewrite?.reconcile();
    window.GuitingVoiceQuestion?.reconcile();
    updateContinuationReturn();
    window.GuitingContinuationLinks.update();
    window.GuitingContinuationHistory.update();
    void updateReading();
    updatePreparation();updatePriority();
    updateContinuousChat();
    const view=client.view(), changedSession=shownSession!==client.state.active;
    window.GuitingNest?.syncChoices?.(client,view);
    const voiceEnabled=client.activeProvider()==='codex'&&client.state.capabilities?.web_sessions?.providers?.codex?.recorded_questions===true;
    updateVoiceButton(voiceEnabled);
    calls?.sync(view);
    updateSteer(view);
    const owner=client;
    window.GuitingLedger.updateAccount({key:owner,selectedId:owner.state.active,sessions:owner.state.sessions.filter(s=>s.provider!=='invalid'&&!privacy.blocked(s.id)),resolve:id=>ledgerTarget(owner.state.sessions.find(s=>s.id===id),owner)});
    window.GuitingMoment?.sync({owner,online:!!token&&owner.state.status==='online',request:(...args)=>relay.request(...args)});
    window.GuitingMirror?.sync({owner,sid:owner.state.active,root:owner.conversationOf(owner.state.active),
      title:owner.displayTitle(owner.state.active)||view.session?.title||'当前对话',
      online:!!token&&owner.state.status==='online',active:!!view.generationActive,
      request:(...args)=>relay.request(...args)});
    window.GuitingMcpChat?.update({sid:client.state.active,provider:view.session.provider,online:client.state.status==='online',generationActive:view.generationActive});
    const latest=view.messages.findLast(m=>m.from==='ai'&&m.kind==='reply'&&!m.streaming);if(latest&&Number(latest.id)>lastReplyId){lastReplyId=Number(latest.id);window.dispatchEvent(new Event('guiting:reply-complete'));}
    if(token && client.state.status==='online') {
      $('#live-login').hidden=true;$('#live-settings').hidden=false;
      if(!loginSaved)rememberLogin();
    }
    if(changedSession){editTimer.reset();window.GuitingMarkdown?.settleInk();forgetEpisode();resetTraceInput();shownSession=client.state.active;displayCount=100;displayEnd=null;nodes.clear();$('#messages').replaceChildren();}
    const labels={connecting:'正在连接…',online:'已连接',reconnecting:'连接中断，正在恢复…',offline:'离线 · 已保留草稿'};
    let status=labels[client.state.status] || '正在连接…';
    if(view.loading)status='正在同步聊天记录…';
    else if(view.error)status='记录未同步完整，请重新同步';
    else if(view.collecting)status='等你说完…';
    else if(view.sending)status='正在发送…';
    else if(view.session.provider==='invalid')status='历史记录 · 新建对话即可继续';
    else if(view.session.provider==='codex' && view.session.delete_allowed===true)status='此会话已归档，请新建对话';
    else if(view.waitingToStop)status='已收到停止请求，正在核对图片任务…';
    else if(view.generationError&&view.generation?.status==='stop_uncertain')status='停止待确认，正在核对…';
    else if(view.generationError)status='正在核对回复状态，请稍候…';
    else if(view.generation && client.state.status==='online')status=({queued:'已送达，等待生成…',starting:'正在准备回复…',running:'正在回复…',stopping:'已请求停止，等待确认…',stop_uncertain:'停止结果待确认，正在核对…',dispatch_uncertain:'连接中断，正在核对回复…',callback_pending:'正在保存回复…',interrupted:'已停止生成',failed:'本次回复未完成，可核对后重试',completed:'已连接'})[view.generation.status]||status;
    else if(view.regenerate&&client.state.status==='online')status='已保留提问，可重新生成';
    else if(view.messages.at(-1)?.from==='human' && client.state.status==='online')status='已送达，等待回复…';
    if(view.session.provider==='api'&&client.state.status==='online'&&view.generation?.status==='interrupted')status='已停止接收 · 上游计费以供应商为准';
    if(view.session.provider==='api'&&client.state.status==='online'&&view.generation?.status==='failed'&&view.generation.upstream_result_unknown)status='本次回复未完成 · 上游结果不确定，不会自动重发';
    if(view.session.provider==='api'&&view.generation?.error==='api_mcp_unavailable')status='插件准备未完成，请在本窗插件中核对配置与连接';
    if(view.generation?.error==='api_route_changed')status='连接已变化，请点标题下的模型重新设置';
    if(view.generation?.error==='codex_generation_model_unavailable')status='当前模型不可用，请核对本窗模型';
    if(client.state.status==='online'&&!view.sending&&!view.error&&!view.loading&&
        view.generation?.error==='codex_image_not_queued'&&view.generation.status==='failed')status='图片已保存，回复未启动，可以重新发送。';
    if(client.state.storageError)status+=' · 本机保存失败，请勿关闭页面';
    $('#live-toolbar').hidden=false;$('#live-toolbar').dataset.status=client.state.status;$('#live-toolbar').dataset.error=String(!!view.error||client.state.storageError);$('#live-status').textContent=status;
    $('#live-toolbar').dataset.idle=String(status===labels.online);
    $('#chat-name').textContent=client.displayTitle(view.session.id)||view.session.title||'晏川';$('#model-label').textContent=view.session.provider==='codex'?'Codex CLI':view.session.provider==='api'?'API':'历史记录';
    window.GuitingElsewhere?.paint(client.state.active,client.conversationOf(),view.session.title||'',view.messages);
    $('#message-input').readOnly=view.queueBusy||view.sending||!!view.reconciling;
    const draftChanged=input.value!==view.draft;
    if(draftChanged)input.value=view.draft;
    renderAttachment(view.file,view.fileMissing,view.retainedAttachments);routePanel.paint(view);resize(draftChanged);renderMessages(view,changedSession,resetHistory);scheduleSeen();renderNavigation();window.GuitingHome.renderSaved();
    $('#add-image').disabled=view.queueBusy||view.sending || !view.canAttachImage;$('#add-image').title=view.canAttachImage?'添加图片':'此连接尚未启用图片';
    const uncertain=view.outbox && !view.collecting && view.outbox.phase!=='posting';$('#send-recovery').hidden=!uncertain;
    if(uncertain)$('#send-recovery-text').textContent=view.reconciling?'正在核对服务端收件记录；不会重新发送。':view.outbox.phase==='unknown'?'未确认送达。请先核对收件记录，归汀不会自动重发。':view.outbox.burst?'连发未提交，已保留在本机。恢复草稿后可重新发送。':view.outbox.error==='send_storage'?'本机保存尚未确认，消息没有提交。请先复制原文，再恢复草稿。':'图片未能上传，原文与图片已保留，可恢复草稿后再试。';
    for(const id of ['recovery-check','recovery-restore','recovery-dismiss'])$('#'+id).disabled=!!view.reconciling||view.queueBusy;
    $('#chat-tools-refresh').hidden=false;
    $('#chat-tools-note').textContent=client.state.storageError?'本机保存失败，请勿关闭页面':'草稿保存在本机';
    scheduleOfflineRetry();
  }
  function enterLiveUI() {
    active=true;document.documentElement.dataset.chatMode='live';nodes.clear();$('#messages').replaceChildren();
    $('#sample-connection').hidden=true;$('#send-button').setAttribute('aria-label','发送消息');$('#add-image').setAttribute('aria-label','添加图片');$('#message-scroll').setAttribute('aria-label','聊天消息');
    $('#page-chat').setAttribute('aria-label','聊天');$('#model-button').setAttribute('aria-label','模型与连接');$('#conversation-search').setAttribute('aria-label','搜索对话');
    $$('.day-stamp>span:first-child').forEach(el=>{el.textContent='我们的日常';});$('.sidebar-caption>span').textContent='真实聊天';
    $('#conversation-note').textContent='聊天记录来自归汀，断线后自动补回。';
    $('#saved-samples').hidden=true;$('#saved-real').hidden=false;
    $$('[data-new-chat]').forEach(b=>b.setAttribute('aria-label','新建对话'));
    shownSession='';render();
  }
  function rememberLogin(){
    if(!token||!relay)return;
    const saved=login.remember(relay.baseUrl,token);loginSaved=true;loginOnDevice=saved.device;
    $('#device-login-status').textContent=saved.device?'此设备已记住登录，下次打开会自动进入。':saved.window?'当前窗口已连接，但浏览器未能保存自动登录；关闭后需要重新验证。':'已连接，但浏览器无法保存登录；刷新前请保留当前页面。';
  }
  async function unauthorized(reason='401') {
    cancelOfflineRetry();
    window.GuitingHome.clear();
    privacy.forgetPush();privacy.link(null);
    const previous=token;if(previous&&relay)login.forget(relay.baseUrl,previous);token='';loginOnDevice=false;loginSaved=false;window.dispatchEvent(new Event('guiting:auth-change'));
    const owner=client;client=null;
    if(owner)void owner.close({clear:reason==='device_changed'&&!login.saved(relay.baseUrl)}).catch(()=>feedback('登录已退出，但浏览器未能清除部分聊天缓存，请清除此网站的数据。',true));
    processUI.clear();nodes.clear();$('#messages').replaceChildren();$('#conversation-list').replaceChildren();$('#sidebar-conversations').replaceChildren();input.value='';renderAttachment(null);updateLatestButton();
    mountSteer(null);closeSteer();
    $('#send-button').disabled=true;$('#live-settings').hidden=true;$('#live-login').hidden=false;$('#live-connect').disabled=false;
    updateVoiceButton(false);
    $('#chat-tools-refresh').hidden=true;
    $('#chat-tools-note').textContent='请重新连接后再同步聊天记录';
    $('#model-label').textContent='未连接';
    $('#live-status').textContent='请重新连接';feedback(reason==='device_changed'?'此设备的登录已退出或发生变化，请重新连接。':errorText('401'),true);
    window.dispatchEvent(new Event('guiting:profile-close'));if(!$('#connection-dialog').open)$('#connection-dialog').showModal();
  }
  async function connect(value,{automatic=false}={}) {
    if(connecting)return;cancelOfflineRetry();connecting=true;$('#live-connect').disabled=true;feedback('正在连接归汀…');
    try {
      window.dispatchEvent(new Event('guiting:auth-change'));
      privacy.link(null);window.GuitingHome.clear();if(client)await client.close();token=value;loginSaved=false;loginOnDevice=false;
      const nextRelay=window.GuiTingApi.create({apiBase:chatApiBase(),attachmentBase:window.GUITING_CONFIG.apiBase,getToken:()=>token,onUnauthorized:()=>{if(relay===nextRelay)void unauthorized();}});relay=nextRelay;
      const storage=await window.GuitingChatStore(relay.baseUrl,token);
      const next=window.GuitingChat.create({api:relay,storage,onChange:scheduleRender,isSensitive:hiddenSession});
      client=next;privacy.link(client,storage.privacyScope,relay);
      window.GuitingHandoff?.flush(storage.privacyScope,relay);
      try{enterLiveUI();}catch(cause){
        // A client that has not restored its storage must not save an empty session on pagehide.
        client=null;token='';privacy.link(null);
        throw new Error('chat_ui_load_failed',{cause});
      }
      await client.start({offline:!navigator.onLine});if(!client || !token)return;
      if(!loginSaved)rememberLogin();
      await window.GuitingHome.bind({client,storage,request:(...args)=>relay.request(...args),openReference:openFavorite,onChange:scheduleRender});
      window.dispatchEvent(new CustomEvent('guiting:auth-change',{detail:{connected:true}}));
      $('#relay-secret').value='';$('#live-login').hidden=true;$('#live-settings').hidden=false;
      feedback(client.state.status==='offline'?'已打开本机记录。可以写草稿或存入待发。':'已连接归汀。这里的消息会写入真实聊天记录。');
      if(!automatic)$('#connection-dialog').close();
    }catch(error){feedback(errorText(error),true);if(!automatic&&!$('#connection-dialog').open)$('#connection-dialog').showModal();}
    finally {connecting=false;$('#live-connect').disabled=false;resize();scheduleOfflineRetry();}
  }
  async function send(){
    if(privacy.busy||currentBlocked()||!client||shownSession!==client.state.active||client.view().generationActive||
       client.view().queueBusy||window.GuitingNest?.preventWords?.(client,input.value,file))return;
    rememberDraft();displayEnd=null;forgetEpisode(true);resetTraceInput();
    const timing=editTimer.sample(editScope());
    const collected=client.collectBurst(timing);
    if(collected===true){editTimer.reset();input.value='';resize();scheduleRender();return;}
    if(collected==='wait'){ui.toast('正在送出前面的消息，这条还在输入框里。');return;}
    editTimer.reset();
    try{await client.send({timing});}catch(error){ui.toast(errorText(error));}
  }
  function attach(next){if(!next || !client)return;if(!client.view().canAttachImage){ui.toast('此连接尚未启用图片，请刷新连接后重试');return;}if(!['image/jpeg','image/png','image/webp','image/gif'].includes(next.type)||next.size>8*1024*1024){ui.toast('请选择 8 MB 以内的 JPG、PNG、WebP 或 GIF 图片');return;}renderAttachment(next);rememberDraft();resize();}
  async function newChat(){if(!client)return;rememberDraft();const provider=client.activeProvider()==='codex'?'codex':'api';try{await client.createSession(provider);ui.showPage('chat');input.focus();}catch(error){ui.toast(errorText(error));}}
  function clearSavedRange(){
    window.CSS?.highlights?.delete('guiting-saved');
    $('#messages .saved-excerpt')?.remove();
  }
  // The saved offsets refer to the unformatted message. Never apply those
  // offsets directly to Markdown output or pick the first of two identical quotes.
  function revealSavedRange(target,source,range){
    const {start,end}=range,quote=source.slice(start,end);
    const content=target.querySelector('.rhythm-stack')||target.querySelector('.message-content');
    if(!quote||!content)return;
    if(window.CSS?.highlights&&window.Highlight){
      const walk=document.createTreeWalker(content,NodeFilter.SHOW_TEXT),leaves=[];
      for(let node=walk.nextNode();node;node=walk.nextNode()){
        if(!node.parentElement.closest('.md-code-header'))leaves.push(node);
      }
      const text=leaves.map(node=>node.data).join('');
      const pos=text===source?start:text.indexOf(quote);
      const certain=text===source||(pos>=0&&text.lastIndexOf(quote)===pos&&
        source.indexOf(quote)===start&&source.lastIndexOf(quote)===start);
      if(certain){
        const r=document.createRange();let cursor=0;
        for(const node of leaves){
          const next=cursor+node.length;
          if(pos>=cursor&&pos<next)r.setStart(node,pos-cursor);
          if(pos+quote.length<=next){
            r.setEnd(node,pos+quote.length-cursor);
            const box=r.getClientRects()[0];
            if(!box)break;
            CSS.highlights.set('guiting-saved',new Highlight(r));
            scroll.scrollTop+=box.top-scroll.getBoundingClientRect().top-scroll.clientHeight*.28;
            return;
          }
          cursor=next;
        }
      }
    }
    // Ambiguous formatting or an older browser: show the exact selected
    // passage with its immediate context, leaving the reply and copy controls intact.
    const note=document.createElement('aside'),mark=document.createElement('mark');
    note.className='saved-excerpt';note.setAttribute('aria-label','收藏的原文片段');
    mark.textContent=quote;
    note.append(source.slice(Math.max(0,start-36),start),mark,source.slice(end,end+36));
    target.querySelector('.message-body').prepend(note);
    note.scrollIntoView({block:'center',behavior:'instant'});
  }
  for(const event of ['guiting:auth-change','guiting:page-change','guiting:privacy-change'])window.addEventListener(event,clearSavedRange);
  async function openFavorite(item,guard=()=>true){
    const owner=client,attempt=++referenceNavigation;if(!owner||privacy.blocked(item.source.sessionId))throw new Error('reference_changed');rememberDraft();
    const isCurrent=()=>owner===client&&attempt===referenceNavigation&&guard();
    const verify=item.source.textHash?message=>{
      const r=item.source.range;
      if(r&&item.text!==undefined&&message.text.slice(r.start,r.end)!==item.text)return false;
      return window.GuitingHomeData.matchesFavorite(item.source,message);
    }:null;
    await owner.openReference(item.source,{isCurrent,verify});
    if(!isCurrent()||owner.state.active!==item.source.sessionId)throw new Error('reference_changed');
    ui.showPage('chat',{openLatest:false});render();
    const all=owner.view().messages,index=all.findIndex(m=>m.id===item.source.messageId);displayCount=100;displayEnd=index<all.length-100?Math.min(all.length,index+51):null;render({resetHistory:true});
    const target=nodes.get(String(item.source.messageId));if(!target)throw new Error('reference_missing');
    $$('.favorite-target').forEach(node=>node.classList.remove('favorite-target'));
    latestTop=null;
    target.classList.add('favorite-target');target.tabIndex=-1;target.focus({preventScroll:true});target.scrollIntoView({block:'start',behavior:'instant'});
    if(item.source.range&&item.text!==undefined&&index>=0)revealSavedRange(target,all[index].text,item.source.range);
    updateLatestButton();
  }
  function updateVoiceButton(enabled){
    $('#call-button').hidden=!enabled;
    const label='录音提问';
    $('#call-label').textContent=label;
    $('#call-button').title=label;
    $('#call-button').setAttribute('aria-label',label);
    $('#call-note').textContent='录制或上传';
  }
  function openVoiceQuestion(){
    const owner=client,sid=owner?.state.active,transport=relay;
    if(!active||!token||!owner||owner.activeProvider()!=='codex'||
        owner.state.capabilities?.web_sessions?.providers?.codex?.recorded_questions!==true)return false;
    const session=owner.state.sessions.find(row=>row.id===sid);
    window.GuitingVoiceQuestion.open({sid,title:session?.title||owner.view().session.title,
      maxBytes:owner.state.capabilities.web_sessions.providers.codex.recording_max_bytes,
      valid:()=>owner===client&&!!token&&owner.state.active===sid&&owner.activeProvider()==='codex',
      canSend:()=>owner.view().canSend,request:transport.request,
      onSaved:async()=>{ui.toast('录音已发送');await owner.sync(sid);await owner.refreshGeneration(sid);}});
    return true;
  }
  window.GuitingBlackbox?.install({
    client:()=>token?client:null, transport:()=>token?relay:null,
    draft:(owner,sid,question)=>{
      if(!owner||owner!==client||!token||sid!==owner.state.active||sid!==shownSession||
         privacy.sensitive(sid)||currentBlocked()||privacy.busy||!owner.view().canSend||
         owner.view().generationActive||file||owner.view().retainedAttachments.length||
         input.value||input.disabled||input.readOnly)return false;
      input.value=question;
      input.dispatchEvent(new Event('input',{bubbles:true}));
      return true;
    }
  });
  window.GuitingHandoff?.install({
    client:()=>token?client:null, transport:()=>token?relay:null,
    resume:async(owner,sid,handoff,question)=>{
      if(!owner||owner!==client||!token||sid!==owner.state.active||sid!==shownSession||
         privacy.sensitive(sid)||currentBlocked()||privacy.busy||!owner.view().canSend||
         owner.view().generationActive||file||owner.view().retainedAttachments.length)throw Error('handoff_not_ready');
      rememberDraft();displayEnd=null;
      const result=await owner.send({handoff,question});
      if(!result)throw Error('handoff_unconfirmed');
      return result;
    }
  });
  window.GuitingLive={openMemorySpace,openVoiceQuestion,get active(){return active;},rememberDraft,inputChanged,followLayout,renderNavigation,send,attach,newChat,sessionActions,
    prepareUpdate:async()=>{if(calls?.busy())throw Error("update_busy");window.GuitingMoment?.prepareUpdate();window.GuitingMirror?.prepareUpdate();interactionMode?.prepareUpdate();if(connecting)throw new Error('update_busy');rememberDraft();await window.GuitingHome.prepareUpdate();await client?.prepareUpdate();}};
  window.GuiTingProviderHost={hasModelRouting:()=>client?.state.capabilities?.model_routing===1,request:(...args)=>relay.request(...args),authenticated:()=>!!token&&!!client,sessionId:()=>client?.state.active};
  window.GuiTingSessionProvider={activeProvider:()=>client?.activeProvider() || 'invalid',refreshCapabilities:()=>client?.refreshCapabilities(),canCreate:p=>client?.canCreate(p)};
  // Keep AU navigation on the existing session and per-session draft paths.
  window.GuitingWorldHost={
    authenticated:()=>Boolean(client&&token),
    sessionId:()=>client?.state.active,
    provider:()=>client?.activeProvider()==='codex'?'codex':'api',
    request:(...args)=>relay.request(...args),
    list:()=>ui.showPage('list'),
    available:id=>Boolean(client?.state.sessions.some(s=>s.id===id&&s.provider!=='invalid')&&!privacy.blocked(id)),
    toast:t=>ui.toast(t),
    async select(id,from,exact=false){
      const owner=client;
      const available=()=>{
        if(!owner||owner!==client||!token||owner.state.active!==from||owner.state.status!=='online')return false;
        const view=owner.view();
        return !view.generationActive&&!view.versionBusy&&!view.outbox&&!view.streams.size;
      };
      if(!available())throw Error('busy');
      rememberDraft();
      await owner.refreshSessions();
      if(!available()||privacy.blocked(id)||!owner.state.sessions.some(s=>s.id===id))throw Error('busy');
      await owner.select(id,{exact});
      if(owner!==client||!token)throw Error('changed');
      displayEnd=null;
      render();
      ui.showPage('chat',{openLatest:false});
    }
  };
  window.GuiTingProviderSwitch={switchProvider:async p=>{rememberDraft();return client?.switchProvider(p);}};
  $('#live-login').onsubmit=e=>{e.preventDefault();void connect($('#relay-secret').value.trim());};
  $$('[data-open-connection]').forEach(button=>button.addEventListener('click',()=>{if(client&&token)window.dispatchEvent(new Event('guiting:profile-open'));}));
  $('#connection-dialog').addEventListener('close',()=>window.dispatchEvent(new Event('guiting:profile-close')));
  $('#live-refresh').onclick=()=>void client?.resume();
  $('#recovery-check').onclick=async()=>{
    const owner=client,id=owner?.state.active;if(!owner||owner.view().reconciling)return;
    try{
      if(owner.state.status!=='online')await owner.resume();if(owner!==client||owner.state.active!==id)return;
      if(owner.view().outbox?.phase!=='unknown'){await owner.sync();return;}
      const checking=owner.reconcileSend();render();await checking;if(owner===client&&owner.state.active===id)ui.toast('已确认消息送达归汀；回复状态仍单独核对。');
    }catch(error){if(owner!==client||owner.state.active!==id)return;ui.toast(error.message==='send_storage'?'本机保存尚未确认，原文和待确认状态继续保留。':error.message==='send_receipt_conflict'?'收件记录存在不一致，原文继续保留，请手动核对。':'尚未找到可确认的收件记录，原文继续保留；不会重发。');await owner.sync(id).catch(()=>{});}
  };
  $('#recovery-restore').onclick=()=>{
    const v=client?.view();if(!v||v.queueBusy)return;
    if((v.draft&&v.draft.trim()!==v.outbox?.text||v.file&&v.file!==v.outbox?.file)&&!confirm('输入框已有另一份草稿，确定用原消息替换吗？'))return;
    if(client?.view().outbox?.phase==='unknown'&&!confirm('原消息可能已经送达。恢复草稿后，请先核对记录再决定是否发送。'))return;client?.dismissUncertain({restore:true});};
  $('#recovery-dismiss').onclick=()=>{if(confirm('确认已经核对聊天记录？这会移除待确认提示和这条发送草稿。'))client?.dismissUncertain();};
  $('#live-logout').onclick=async()=>{const leaving=client,notice=await window.GuitingKeepsakes.logoutNotice();
    if(client!==leaving||!confirm(notice+'退出此设备并清除聊天缓存、草稿、待发消息、本机收藏和离线副本？已存到服务端的深度收藏和礼拜堂会保留。下次进入需要重新验证，外观设置会保留。'))return;
    calls?.close();cancelOfflineRetry();privacy.forgetPush();const cleared=login.forget(relay.baseUrl,token);if(!cleared.device||!cleared.window){feedback('浏览器未能清除登录，请先在浏览器设置中清除此网站的数据。',true);return;}token='';loginOnDevice=false;processUI.clear();window.GuitingHome.clear();const owner=client;client=null;try{await owner?.close({clear:true});location.reload();}catch{feedback('登录已退出，但浏览器未能清除聊天缓存，请清除此网站的数据。',true);}};
  $('#load-earlier').onclick=()=>{const oldHeight=scroll.scrollHeight,oldTop=scroll.scrollTop;displayCount+=100;render();scroll.scrollTop=oldTop+scroll.scrollHeight-oldHeight;updateLatestButton();};
  $('#load-later').onclick=()=>{const total=client.view().messages.length;displayEnd=Math.min(total,(displayEnd??0)+100);if(displayEnd===total)displayEnd=null;displayCount+=100;render();};
  $('#jump-latest').onclick=()=>{if(!client)return;showLatest();scroll.focus({preventScroll:true});};
  window.addEventListener('guiting:privacy-change',()=>{
    searchJob=null;
    if(!privacy.locked&&client){render();window.GuitingHome.renderSaved();}
  });
  window.addEventListener('guiting:page-change',event=>{
    if(client&&hiddenSession(client.state.active))render();
    referenceNavigation++;latestTop=null;
    if($('#app-shell').dataset.page!=='list')searchJob=null;
    // The list can select the same session, or render it while hidden. Reset
    // only once the chat is visible, without overruling an explicit reference.
    if(event.detail?.openLatest && liveChatVisible())showLatest();
    updateLatestButton();
  });
  scroll.addEventListener('scroll',()=>{
    if(latestTop!==null && Math.abs(scroll.scrollTop-latestTop)>1)latestTop=null;
    updateLatestButton();
  },{passive:true});
  // Late attachments and expanded history can move the bottom after opening.
  // Only follow while the reader is still where we last placed them.
  // Expanding a trace or its translation changes the message height. Updating
  // the header button can resize the scrollport in turn. Coalesce those writes
  // outside ResizeObserver delivery, and recheck the reader's position then.
  let latestResizeFrame=0;
  const latestResize=new ResizeObserver(()=>{
    if(latestResizeFrame)return;
    latestResizeFrame=requestAnimationFrame(()=>{
      latestResizeFrame=0;
      if(followingLatest())alignLatest();
      updateLatestButton();
    });
  });
  for(const el of [scroll,$('#messages'),$('#live-process'),$('#continuation-history-panel')])latestResize.observe(el);
  window.addEventListener('offline',()=>{cancelOfflineRetry();client?.pause();});window.addEventListener('online',()=>{if(checkDeviceLogin())void client?.resume();});
  document.addEventListener('visibilitychange',()=>{cancelOfflineRetry();if(!checkDeviceLogin()||!client)return;rememberDraft();if(document.hidden)client.pause();else void client.resume();});
  window.addEventListener('pagehide',()=>{cancelOfflineRetry();rememberDraft();client?.pause();});
  window.addEventListener('pageshow',event=>{if(checkDeviceLogin()&&event.persisted)void client?.resume();});
  function checkDeviceLogin(){if(loginOnDevice&&token&&relay&&login.changed(relay.baseUrl,token)){void unauthorized('device_changed');return false;}return true;}
  window.addEventListener('storage',event=>{if(!event.key||Object.values(login.keys).includes(event.key))checkDeviceLogin();});
  setInterval(()=>{if(!document.hidden&&active&&client)scheduleRender();},60000);
  window.addEventListener('pageshow',checkDeviceLogin);
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)checkDeviceLogin();});
  // Embedded pages stay sample-only.
  if(window.top===window)try{const base=window.GuiTingApi.create({apiBase:chatApiBase(),getToken:()=>''}).baseUrl,saved=login.saved(base);if(saved)privacy.onReady(()=>{const current=login.saved(base);if(current)void connect(current.token,{automatic:true});});}catch{}
})();
