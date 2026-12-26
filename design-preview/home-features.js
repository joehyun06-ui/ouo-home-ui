/* Account-scoped text copies and references to images and AU editions. */
(() => {
  'use strict';
  const $=s=>document.querySelector(s), data=window.GuitingHomeData, ui=window.GuitingPreview;
  const MODE='guiting_home_preferences_v1';
  let context=null,items=[],ready=false,loadError='',epoch=0,revision=0,signature='',editor=null,focusReturn=null;
  const pending=new Set();
  const filters=[...document.querySelectorAll('#saved-filters button')];
  let filter='all';
  function setFilter(value){
    filter=value;
    for(const b of filters)b.setAttribute('aria-pressed',String(b.dataset.kind===value));
  }
  for(const b of filters)b.onclick=()=>{setFilter(b.dataset.kind);renderSaved();};
  function readMode(){
    // An explicit opt-out survives the quieter default, including upgrades.
    try{return JSON.parse(localStorage.getItem(MODE))?.cozy!==false;}catch{return true;}
  }
  function applyMode(){
    const quiet=document.documentElement.dataset.nest==='on';
    $('#profile-memory').hidden=quiet;
    $('#profile-help').hidden=true;
    const cozy=quiet||readMode();document.documentElement.dataset.homeMode=cozy?'cozy':'technical';
    $('#home-mode').setAttribute('aria-checked',String(cozy));$('#home-mode-status').textContent=cozy?'已开启':'已关闭';
    window.dispatchEvent(new Event('guiting:home-mode'));
  }
  window.addEventListener('guiting:nest-mode',applyMode);
  // These shortcuts reuse the existing account-bound readers. Opening the
  // profile itself must never fetch their contents or show private previews.
  const help=$('#profile-help');
  function shortcut(id,open){
    $('#profile-'+id).onclick=()=>{
      help.hidden=true;
      if(window.GuitingPrivacy?.locked||open())return;
      const connected=!!window.GuiTingProviderHost?.authenticated();
      $('#profile-tip').textContent=connected
        ? (id==='memory'?'还没有可回看的对话。':'暂时无法打开，请稍后再试。')
        : '请先连接归汀，再查看这里的内容。';
      $('#profile-connect').hidden=connected||document.documentElement.dataset.nest==='on';
      help.hidden=false;
      help.scrollIntoView({block:'nearest'});
    };
  }
  shortcut('mirror',()=>window.GuitingMirror?.open());
  shortcut('moment',()=>window.GuitingMoment?.open());
  shortcut('shared',()=>window.GuitingNest?.open('note'));
  shortcut('memory',()=>window.GuitingLive?.openMemorySpace());
  $('#profile-connect').onclick=()=>$('#page-profile [data-open-connection]').click();
  for(const event of ['guiting:page-change','guiting:auth-change','guiting:privacy-change'])
    window.addEventListener(event,()=>{help.hidden=true;});
  $('#home-mode').onclick=()=>{
    try{const cozy=document.documentElement.dataset.homeMode!=='cozy';localStorage.setItem(MODE,JSON.stringify({version:1,cozy}));applyMode();}
    catch{ui.toast('浏览器未能保存模式，请稍后重试');}
  };
  function notify(){revision++;signature='';updateEditorControls();context?.onChange();renderSaved();}
  function clear(){
    window.GuitingKeepsakes?.bind(null);
    window.GuitingSharedPages?.bind(null);
    window.GuitingPortable?.bind(null);window.GuitingNest?.clear();epoch++;context=null;items=[];ready=false;loadError='';editor=null;signature='';revision++;
    setFilter('all');$('#favorite-dialog').close();$('#favorite-text').value='';$('#saved-items').replaceChildren();window.GuitingFeel.clearSearch($('#saved-search'));
    $('#saved-feedback').textContent='连接归汀后查看当前设备的收藏。';$('#saved-count').textContent='';
  }
  async function bind(next){
    clear();context=next;window.GuitingPortable?.bind(next);window.GuitingNest?.bind(next);
    window.GuitingKeepsakes?.bind(next);
    window.GuitingSharedPages?.bind(next);
    $('#saved-samples').hidden=true;$('#saved-real').hidden=false;await refresh();
  }
  async function refresh(){
    const own=context,version=epoch;if(!own)return;
    try{const rows=await own.storage.loadFavorites();if(own!==context||version!==epoch)return;
      items=rows.filter(data.isFavorite).sort((a,b)=>b.savedAt.localeCompare(a.savedAt)||a.id.localeCompare(b.id));ready=true;
      loadError=items.length===rows.length?'':'部分收藏格式暂时无法读取，原数据仍保留。';
    }catch{if(own!==context||version!==epoch)return;ready=false;loadError='收藏暂时无法读取，请重试；原数据不会被覆盖。';}
    notify();
  }
  function track(promise){pending.add(promise);promise.finally(()=>pending.delete(promise)).catch(()=>{});return promise;}
  async function write(own,operation){
    if(context!==own||!ready)throw new Error('favorites_unavailable');
    await operation();if(context!==own)return;
    try{localStorage.setItem(own.storage.favoritesSignal,crypto.randomUUID());}catch{/* Other tabs also refresh on focus. */}
    await refresh();
  }
  function sourceItems(sessionId,messageId){return items.filter(item=>item.source.sessionId===sessionId&&item.source.messageId===messageId);}
  function hasEdition(id){return ready&&items.some(item=>item.version===3&&item.id===id);}
  async function saveEdition(book,sessionId){
    const own=context;
    if(!own||!ready||window.GuitingPrivacy?.locked)throw Error('favorites_unavailable');
    const origin=sessionId?{sessionId,conversationId:own.client.conversationOf(sessionId)}:null;
    const item=await data.bookmark(book,origin);
    if(own!==context||window.GuitingPrivacy?.locked)throw Error('favorites_unavailable');
    if(hasEdition(item.id)){
      if(!items.some(i=>i.id===item.id&&i.source.textHash===item.source.textHash))throw Error('changed');
      return;
    }
    await write(own,()=>own.storage.putFavorite(item));
    if(own!==context||!hasEdition(item.id))throw Error('favorites_unavailable');
  }
  function buttonFor(message){
    const own=context,sessionId=own?.client.state.active;
    if(!own||message.streaming||message.kind==='thinking')return null;
    const saved=sourceItems(sessionId,message.id).length>0,button=document.createElement('button');button.type='button';button.className='favorite-action';
    button.setAttribute('aria-label',saved?'查看收藏选项':'收藏消息');button.title=saved?'已收藏 · 管理收藏':'收藏';button.dataset.saved=String(saved);button.disabled=!ready||(!message.text?.trim()&&!data.questionImages(message).length);button.append(ui.icon('heart'),button.getAttribute('aria-label'));
    button.onclick=()=>openEditor(own,sessionId,message);return button;
  }
  function openEditor(own,sessionId,message){
    if(context!==own||!ready)return;
    const conversationId=own.client.conversationOf(sessionId),title=own.client.state.sessions.find(s=>s.id===conversationId)?.title||'旧主线记录';
    editor={own,sessionId,conversationId,message,title};focusReturn=document.activeElement;
    const count=message.text.trim()?0:data.questionImages(message).length;
    $('#favorite-title').textContent=count?'收藏图片消息':'把这段话收好';
    $('#favorite-dialog .field-note').textContent=count
      ?`这条消息有 ${count} 张图片。本机只记住原消息的位置，删除原消息后无法从收藏查看图片。`
      :'保存这次看到的文字版本，也可以只收藏其中一段。图片与其他附件请回到原文查看。';
    $('#favorite-snippet').hidden=!!count;
    $('#favorite-bubble').hidden=!!count||!!message.meta?.attachments?.length||
      !window.GuitingBubbles?.available(own,sessionId);
    $('#favorite-text').value=message.text;$('#favorite-text').setSelectionRange(0,0);$('#favorite-feedback').textContent='';
    $('#favorite-snippet').open=false;$('#favorite-selection').disabled=true;
    $('#favorite-dialog').dataset.busy='false';updateEditorControls();$('#favorite-dialog').showModal();$('#favorite-cancel').focus();
  }
  function updateEditorControls(){
    if(!editor)return;
    const saved=sourceItems(editor.sessionId,editor.message.id),busy=$('#favorite-dialog').dataset.busy==='true';
    const full=saved.some(item=>!item.source.range);
    $('#favorite-whole').textContent=full?'已收藏整条':'收藏整条';$('#favorite-whole').disabled=busy||full;
    $('#favorite-bubble').disabled=busy;
    $('#favorite-remove').hidden=!saved.length;$('#favorite-remove').disabled=busy;
    $('#favorite-remove').textContent=saved.length>1?`删除收藏（${saved.length}）`:'删除收藏';
    $('#favorite-remove').title='删除这条消息已保存的整条与片段收藏';$('#favorite-cancel').disabled=busy;selectionChanged();
  }
  function selectionChanged(){const input=$('#favorite-text');$('#favorite-selection').disabled=!editor||$('#favorite-dialog').dataset.busy==='true'||input.selectionEnd<=input.selectionStart||!input.value.slice(input.selectionStart,input.selectionEnd).trim();}
  for(const name of ['select','keyup','pointerup','touchend'])$('#favorite-text').addEventListener(name,selectionChanged);
  document.addEventListener('selectionchange',()=>{if($('#favorite-dialog').open)selectionChanged();});
  function selectedRange(current){
    const input=$('#favorite-text');
    const parts=window.GuitingRewrite.selectionParts(current.message.text,input.selectionStart,input.selectionEnd);
    if(!parts?.selected.trim()){
      $('#favorite-feedback').textContent='请重新选择要收藏的文字。';
      return null;
    }
    // Both destinations use the unmodified source, including CRLFs.
    return {start:parts.before.length,end:parts.before.length+parts.selected.length};
  }
  async function saveEditor(part){
    const current=editor;if(!current||$('#favorite-dialog').dataset.busy==='true')return;
    const range=part?selectedRange(current):null;
    if(part&&!range)return;
    const dialog=$('#favorite-dialog');dialog.dataset.busy='true';updateEditorControls();
    try{
      const item=await data.favorite({...current,range});
      await track(write(current.own,()=>current.own.storage.putFavorite(item)));
      if(editor===current&&context===current.own){dialog.close();ui.toast(part?'这段话已收藏':'已收藏这条消息');}
    }catch{if(editor===current)$('#favorite-feedback').textContent='收藏未能确认保存，请重试；不会影响聊天记录。';}
    finally{if(context===current.own){dialog.dataset.busy='false';updateEditorControls();}}
  }
  async function removeEditor(){
    const current=editor,dialog=$('#favorite-dialog');if(!current||dialog.dataset.busy==='true')return;
    const ids=sourceItems(current.sessionId,current.message.id).map(item=>item.id);if(!ids.length)return;
    dialog.dataset.busy='true';updateEditorControls();
    try{
      await track(write(current.own,()=>current.own.storage.removeFavorites(ids)));
      if(editor===current&&context===current.own){dialog.close();ui.toast('已删除这条消息的收藏');}
    }catch{if(editor===current)$('#favorite-feedback').textContent='未能删除收藏，请重试。';}
    finally{if(context===current.own){dialog.dataset.busy='false';updateEditorControls();}}
  }
  $('#favorite-remove').onclick=()=>void track(removeEditor());
  $('#favorite-whole').onclick=()=>void track(saveEditor(false));$('#favorite-selection').onclick=()=>void track(saveEditor(true));
  $('#favorite-bubble').onclick=()=>{
    const cur=editor,field=$('#favorite-text');
    if(!cur||cur.own!==context||$('#favorite-dialog').dataset.busy==='true'||!window.GuitingBubbles.available(context,cur.sessionId))return;
    const part=$('#favorite-snippet').open&&field.selectionEnd>field.selectionStart;
    const range=part?selectedRange(cur):null;
    if(part&&!range)return;
    const seed={sessionId:cur.sessionId,messageId:cur.message.id,original:cur.message.text,range};
    $('#favorite-dialog').close();
    window.GuitingKeepsakes.collect(seed);
  };
  $('#favorite-cancel').onclick=()=>$('#favorite-dialog').close();
  $('#favorite-dialog').addEventListener('cancel',event=>{if(event.currentTarget.dataset.busy==='true')event.preventDefault();});
  $('#favorite-dialog').addEventListener('close',()=>{const messageId=editor?.message.id;editor=null;$('#favorite-text').value='';const target=focusReturn?.isConnected?focusReturn:document.querySelector(`[data-message-id="${messageId}"] .message-more`);target?.focus({preventScroll:true});});
  function exists(item){return item.source.sessionId===window.GuitingChat.LEGACY?context.client.state.legacyAvailable:context.client.state.sessions.some(s=>s.id===item.source.sessionId);}
  const favoriteLabel=item=>item.version===3?`${item.chapter} · V${item.source.n}`:item.version===2?`${item.source.imageCount} 张图片`:item.text;
  const visibleToOwner=item=>
    !window.GuitingPrivacy?.sensitive(item.source.sessionId)&&!window.GuitingPrivacy?.sensitive(item.source.conversationId);
  const titleOf=item=>item.version===3?item.title:context.client.state.sessions.find(s=>s.id===item.source.conversationId)?.title||item.title;
  function action(label,fn){const b=document.createElement('button');b.type='button';b.textContent=label;b.onclick=fn;return b;}
  function renderSaved(){
    if(!context)return;
    const query=window.GuitingFeel.searchValue($('#saved-search')).trim().toLocaleLowerCase();
    const visible=items.filter(visibleToOwner);
    const nextSignature=JSON.stringify([revision,filter,visible.map(item=>item.id),query,data.dayKey(new Date().toISOString()),context.client.state.sessions.map(s=>[s.id,s.title]),context.client.state.legacyAvailable,context.client.state.status]);
    if(signature===nextSignature)return;signature=nextSignature;
    const list=$('#saved-items');list.replaceChildren();const own=context;
    const shown=visible.filter(item=>(filter==='all'||data.category(item)===filter)&&
      (!query||`${titleOf(item)} ${favoriteLabel(item)}`.toLocaleLowerCase().includes(query)));
    $('#saved-count').textContent=ready?`${shown.length} / ${visible.length} 条`:'';
    $('#saved-feedback').textContent=loadError||(!ready?'正在读取收藏…':shown.length?'':query?'没有找到匹配的收藏。':
      filter==='long'?'在「别处的我们」的「长文」里收藏当前版本。整条收藏的长消息也会出现在这里。':
      filter!=='all'?'还没有这类收藏。':'从消息菜单收藏整条或片段，也可以在「别处的我们」里收藏长文。');
    for(const item of shown){
      const card=document.createElement('article');card.className='saved-note real-favorite';card.dataset.favoriteId=item.id;
      const edition=item.version===3,images=item.version===2,kind=data.category(item);
      card.dataset.kind=kind;
      const title=document.createElement('h2');title.textContent=titleOf(item);
      const meta=document.createElement('p');meta.className='favorite-meta';
      const label=edition?'AU 长文':(item.role==='human'?'你':'晏川')+' · '+({snippet:'片段',images:'图片',message:'整条',long:'长消息'})[kind];
      meta.textContent=label+' · '+data.dateLabel(item.messageAt||item.savedAt);
      const content=document.createElement('p');content.className=edition?'edition-title':'favorite-copy';
      const long=!edition&&item.text.length>320;content.textContent=long?item.text.slice(0,320)+'…':favoriteLabel(item);
      card.append(title,meta,content);
      if(long){const expand=action('展开全文',()=>{const open=expand.getAttribute('aria-expanded')==='true';expand.setAttribute('aria-expanded',String(!open));expand.textContent=open?'展开全文':'收起全文';content.textContent=open?item.text.slice(0,320)+'…':item.text;});expand.setAttribute('aria-expanded','false');card.append(expand);}
      const available=edition||exists(item),note=document.createElement('small');note.className='favorite-source-state';
      if(edition)note.textContent='按收藏时的版本打开，需联网读取正文。';
      else if(images)note.textContent=available?'回到原消息查看图片，收藏中没有图片副本。':'暂时找不到原会话，收藏中没有图片副本。';
      else note.textContent=available?(item.hasAttachments?'已保存文字，附件请回到原文查看。':'收藏时的文字版本'):(own.client.state.status==='online'?'原会话已删除，收藏文字仍保留。':'本机未找到原会话，联网后可再核对。');
      card.append(note);
      const actions=document.createElement('div');actions.className='favorite-actions';
      const caption=edition?'打开原版':'回到原文';
      const open=action(caption,async()=>{
        if(context!==own||!visibleToOwner(item)||window.GuitingPrivacy?.locked)return;
        open.disabled=true;open.textContent='正在打开…';
        const active=()=>context===own&&visibleToOwner(item)&&!window.GuitingPrivacy?.locked;
        try{
          if(edition)await window.GuitingWorldReader.open(item,active);
          else await own.openReference(item,active);
        }
        catch(error){
          if(context!==own)return;
          if(images&&['reference_missing','reference_changed'].includes(error.message)){
            note.textContent='暂时无法核对原图片消息，收藏中没有图片副本。';return;
          }
          ui.toast(({reference_busy:'请等当前操作结束后再定位原文',reference_missing:'原消息已不可用，收藏文字仍保留',reference_offline:'这条原文尚未缓存，请联网后再打开',reference_changed:'页面或原文已变化，收藏版本仍保留'})[error.message]||'暂时无法定位原文，请同步后重试');
        }finally{open.disabled=false;open.textContent=caption;}
      });
      const remove=action('取消收藏',()=>window.GuitingDialogs.askDelete({title:'取消这条收藏？',description:edition?'只移除本机书签，别处的我们和所有长文版本都会保留。':images?'仅移除本机收藏，原图片消息不会改变。':'将移除当前设备保存的这份文字。聊天原文不会改变。',onDelete:async()=>{
        try{await track(write(own,()=>own.storage.removeFavorite(item.id)));}catch{throw new Error('未能移除收藏，请稍后重试。');}
      }}));
      actions.append(open);
      if(!images&&!edition&&available&&!item.hasAttachments&&window.GuitingBubbles?.available(own,item.source.sessionId))
        actions.append(action('存成泡泡',()=>{
          if(context===own&&visibleToOwner(item)&&!window.GuitingPrivacy.locked)window.GuitingKeepsakes.collect(item.source);
        }));
      if(!images&&!edition)actions.append(action('复制',()=>window.GuitingDialogs.copy(item.text)));
      actions.append(remove);card.append(actions);
      const deep=action('深度收藏',()=>{
        if(context===own&&visibleToOwner(item)&&!window.GuitingPrivacy.locked)
          window.GuitingKeepsakes.open('deep',window.GuitingKeepsakeData.fromFavorite(item));
      });
      deep.className='keep-from-saved';
      deep.setAttribute('aria-haspopup','dialog');
      card.append(deep);list.append(card);
    }
  }
  window.GuitingFeel.bindSearch($('#saved-search'),renderSaved);$('#saved-refresh').onclick=()=>void refresh();
  window.addEventListener('guiting:page-change',event=>{if(event.detail.page==='saved')void refresh();});
  window.addEventListener('storage',event=>{if(!event.key||event.key===MODE)applyMode();if(context&&(!event.key||event.key===context.storage.favoritesSignal))void refresh();});
  window.addEventListener('focus',()=>void refresh());
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)void refresh();});
  window.GuitingHome=Object.freeze({bind,clear,buttonFor,renderSaved,hasEdition,saveEdition:(b,sid)=>track(saveEdition(b,sid)),
    get revision(){return revision;},prepareUpdate:async()=>{window.GuitingSharedPages?.prepareUpdate();window.GuitingNest?.prepareUpdate();await window.GuitingKeepsakes?.prepareUpdate();await Promise.all([...pending]);}});
  applyMode();
})();
