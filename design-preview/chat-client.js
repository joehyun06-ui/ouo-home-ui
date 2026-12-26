/* Relay business protocol, independent of the view. SSE is live-only; only a
   completed history page may advance its durable cursor. POSTs never retry. */
((root,factory) => {
  const common=typeof module==='object'&&module.exports,exported=factory(common?require('./context-copy.js'):root.GuitingContextCopy,common?require('./context-stages.js'):root.GuitingContextStages,common?require('./continuous-chat.js'):root.GuitingContinuousChat,common?require('./continuation-links.js'):root.GuitingContinuationLinks,
    text=>(common?require('./home-data.js'):root.GuitingHomeData).hashText(text));
  if (typeof module==='object' && module.exports) module.exports=exported;
  else root.GuitingChat=exported;
})(globalThis,(contextCopy,contextStages,continuousChat,continuationLinks,hashText) => {
  'use strict';
  // Memory only. Count gaps between nearby edits, never an idle tail,
  // focus loss, a submit delay or any text. Wall time includes interruptions.
  function createEditTimer(wall=()=>Date.now(),tick=()=>performance.now()){
    let draft;
    const reset=()=>{draft=undefined;};
    const pause=()=>{if(draft)draft.last=null;};
    function input(scope,empty,wasEmpty){
      if(!scope||empty){reset();return;}
      const t=tick();
      if(wasEmpty){
        draft={scope,start:wall(),last:t,active:0};
        return;
      }
      if(draft?.scope!==scope){reset();return;}
      const delta=t-draft.last;
      if(draft.last!==null&&delta>0&&delta<=5000)draft.active+=delta;
      draft.last=t;
    }
    function sample(scope){
      if(!scope||scope!==draft?.scope)return;
      const elapsed=wall()-draft.start;
      if(!Number.isSafeInteger(elapsed)||elapsed<0||elapsed>86400000)return;
      return {draft_wall_ms:elapsed,active_typing_ms:Math.min(elapsed,Math.round(draft.active))};
    }
    return {input,pause,reset,sample};
  }
  const LEGACY='__legacy__', PAGE=500;
  const sessionOf=m=>String(m?.meta?.api_session || LEGACY);
  const providerOf=s=>s && ['api','codex'].includes(s.provider) ? s.provider : 'invalid';
  const streamKey=m=>`${m.meta?.stream_id || ''}:${m.kind}`;
  const validMessage=m=>m && Number.isSafeInteger(Number(m.id)) && Number(m.id)>0 && ['human','ai'].includes(m.from) && typeof m.text==='string';
  const positiveId=value=>Number.isSafeInteger(value)&&value>0;
  const nonnegativeId=value=>Number.isSafeInteger(value)&&value>=0;
  const validDeletion=(d,id)=>d&&d.api_session===id&&positiveId(d.revision)&&positiveId(d.through_id)&&
    nonnegativeId(d.previous_revision)&&d.previous_revision<d.revision&&nonnegativeId(d.after_id)&&d.after_id<d.through_id&&
    (d.reply_key===undefined||positiveId(d.reply_key))&&
    (d.regenerate===undefined||positiveId(d.regenerate?.prompt_id)&&positiveId(d.regenerate?.reply_id)&&d.regenerate.prompt_id<d.regenerate.reply_id&&d.regenerate.reply_id<=d.through_id);
  const validRemovedChoice=c=>c&&typeof c.api_session==='string'&&!!c.api_session&&positiveId(c.point_key);
  const fileTag=file=>file ? JSON.stringify([file.name || '',file.type,file.size,file.lastModified || 0]) : '';
  const validSendId=value=>typeof value==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value);
  const sameAttachments=(a,b)=>Array.isArray(a)&&Array.isArray(b)&&a.length===b.length&&a.every((item,i)=>{
    const other=b[i];return item&&other&&['url','kind','mime','name'].every(key=>(item[key]??null)===(other[key]??null));
  });
  const pendingAttachments=item=>!item?.file&&!item?.fileMissing&&Array.isArray(item?.attachments)?item.attachments:[];
  const attachmentForkId=attempt=>(attempt.provider||'codex')+'-fork-'+attempt.requestId.replaceAll('-','');
  const isImageList=items=>Array.isArray(items)&&items.length>0&&items.length<=4&&items.every(item=>item?.kind==='image'&&typeof item.url==='string');
  const isRecording=items=>Array.isArray(items)&&items.length===1&&items[0]?.kind==='audio'&&
    typeof items[0].url==='string'&&typeof items[0].mime==='string'&&items[0].mime.startsWith('audio/')&&positiveId(items[0].size);
  const transcriptOf=m=>m.kind==='voice'?m.text.replace(/^🎤 /,''):m.text;
  const restoreAttachmentForks=items=>Array.isArray(items)?items.filter(a=>a&&validSendId(a.requestId)&&
    typeof a.source==='string'&&positiveId(a.messageId)&&typeof a.text==='string'&&
    (a.provider===undefined||['api','codex'].includes(a.provider))&&
    (a.mode===undefined||['branch','edit','regenerate'].includes(a.mode))&&
    (isImageList(a.attachments)||a.provider!=='api'&&isRecording(a.attachments)||
      a.mode==='edit'&&Array.isArray(a.attachments)&&!a.attachments.length&&a.text.trim())):[];
  const validContinuation=value=>value&&['api','codex'].includes(value.provider)&&typeof value.request_id==='string'&&/^(?:[a-f0-9]{32}|[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})$/i.test(value.request_id)&&typeof value.source_version_id==='string'&&value.source_version_id.length>0&&value.source_version_id.length<=128&&!/[\r\n\0]/.test(value.source_version_id)&&typeof value.text==='string'&&!!value.text.trim()&&value.text===value.text.trim()&&value.text.length<=12000;
  const validCopy=value=>(value.auto_rollover===undefined||typeof value.auto_rollover==='boolean')&&(value.keep_chat===undefined||typeof value.keep_chat==='boolean')&&(value.reading_mode===undefined||typeof value.reading_mode==='boolean')&&(value.context_snapshot===undefined||contextCopy.validSnapshot(value.context_snapshot))&&['context_copy_started','context_copy_skipped'].every(k=>value[k]===undefined||typeof value[k]==='boolean'&&!!value.context_snapshot);
  const restoreContinuation=(value,id)=>value==null?null:validContinuation(value)&&validCopy(value)&&(!value.context_snapshot||value.context_snapshot.source_root_id===id)?structuredClone(value):{unavailable:true};
  const validContinuationDraft=value=>value?.contract_version===1&&['api','codex'].includes(value.provider)&&typeof value.text==='string'&&value.text.length<=12000&&typeof value.edited==='boolean'&&typeof value.partial==='boolean'&&(value.auto_prepared===undefined||typeof value.auto_prepared==='boolean')
    &&(value.creation_unknown===undefined||typeof value.creation_unknown==='boolean')
    &&(value.source_version_id===null||typeof value.source_version_id==='string'&&value.source_version_id.length>0&&value.source_version_id.length<=128&&!/[\r\n\0]/.test(value.source_version_id))
    &&(value.created_at===null||typeof value.created_at==='string'&&value.created_at.length<=64&&Number.isFinite(Date.parse(value.created_at)))
    &&Array.isArray(value.sources)&&value.sources.length<=24&&value.sources.every(r=>r&&Number.isSafeInteger(r.message_id)&&r.message_id>0&&(r.truncated===null||typeof r.truncated==='boolean'))&&new Set(value.sources.map(r=>r.message_id)).size===value.sources.length;
  const validCopyDraft=(value,id)=>(value.context_copy_requested===undefined||typeof value.context_copy_requested==='boolean')&&(value.context_copy_unavailable===undefined||typeof value.context_copy_unavailable==='boolean')&&(!value.context_copy_unavailable||value.context_copy_requested===true)&&(value.context_snapshot===undefined||value.context_copy_requested!==false&&contextCopy.validSnapshot(value.context_snapshot)&&value.context_snapshot.source_root_id===id);
  const restoreContinuationDraft=(value,id)=>value==null?null:validContinuationDraft(value)&&validCopyDraft(value,id)?structuredClone(value):{unavailable:true};
  function validRollover(v){return v&&validSendId(v.request_id)&&validContinuationDraft(v.packet)&&v.packet.provider==='codex'&&!!v.packet.text.trim()&&typeof v.packet.source_version_id==='string'&&Number.isSafeInteger(v.cursor)&&v.cursor>=0&&typeof v.approved_at==='string'&&v.approved_at.length<=64&&Number.isFinite(Date.parse(v.approved_at));}
  const restoreRollover=v=>v==null?null:validRollover(v)?structuredClone(v):{unavailable:true};
  function restorePreparation(value){
    if(value==null)return null;
    return value&&typeof value.key==='string'&&value.key.length<=1000&&['reading','ready','unconfirmed','skipped'].includes(value.status)?{key:value.key,status:value.status==='reading'?'unconfirmed':value.status}:{key:'',status:'unconfirmed'};
  }
  function preparedExtract(value,id,version,provider){
    if(value?.ok!==true||value.contract_version!==1||value.api_session!==id||value.kind!=='editable_extract'||value.registration?.supported!==true||value.registration.source_version_id!==version||!Array.isArray(value.sources)||value.sources.length>24||typeof value.created_at!=='string'||!Number.isFinite(Date.parse(value.created_at)))throw Error('preparation_invalid');
    const record={contract_version:1,provider,text:value.text,source_version_id:version,sources:value.sources.map(r=>({message_id:r?.message_id,truncated:r?.truncated??null})),partial:value.partial,created_at:value.created_at,edited:false,auto_prepared:true};
    if(!validContinuationDraft(record)||!record.text.trim())throw Error('preparation_invalid');return record;
  }
  function create({api,storage,onChange=()=>{},isSensitive=()=>false,now=()=>Date.now(),readTimeout=20000,writeTimeout=90000}) {
    let closed=false, epoch=0, source=null, retryTimer=null, watchdog=null, retryCount=0, seenAt=0, paused=false, creating=false;
    let saveQueue=Promise.resolve(), savedRevision=0, journalRevision=0, revision=0, saveTimer=null,generationTimer=null;
    let pendingAttachmentForks=[];
    const generationReads=new Map();
    const syncing=new Map(), rooms=new Map(), requests=new Set(), deletedIds=new Set(), deleting=new Set(), renaming=new Set();
    let sessionRevision=0,selectionRevision=0,navigationRevision=0,continuityRevision=0,continuityRead=0,continuitySpecs=[],verifiedContinuities=[];
    const burstTimers=new Map();
    const pendingSelections=new Map(),selectionWrites=new Map();
    const state={active:'',sessions:[],versions:[],versionSelections:{},removedAnswerChoices:[],legacyAvailable:true,legacyDeleteAllowed:false,capabilities:null,continuityError:'',status:'connecting',error:'',storageError:false,cacheRestored:false};
    const notify=()=>{if(!closed)onChange(state);};
    function room(id) {
      if (!rooms.has(id)) rooms.set(id,{messages:new Map(),streams:new Map(),cursor:0,messageDeletion:null,draft:'',file:null,fileMissing:false,retainedAttachments:[],outbox:null,pending:[],queueBusy:false,continuation:null,continuationDraft:null,readingMode:false,readingChosen:false,keepChat:false,autoPrepare:false,prepAttempt:null,prepBusy:false,prepNote:'',autoRollover:null,rollBusy:false,rollClaimed:false,rollNote:'',autoArrival:false,loaded:false,error:'',loading:false,generation:null,generationChecked:false,generationError:false,stopping:false});
      return rooms.get(id);
    }
    function snapshot() {
      return {version:1,pendingAttachmentForks,chatContinuities:continuitySpecs,active:state.active,sessions:state.sessions,versions:state.versions,versionSelections:state.versionSelections,removedAnswerChoices:state.removedAnswerChoices,deletedIds:[...deletedIds],rooms:[...rooms].filter(([id])=>!deletedIds.has(id)).map(([id,r])=>[id,{messages:[...r.messages.values()],cursor:r.cursor,messageDeletion:r.messageDeletion,draft:r.draft,file:r.file,fileMissing:r.fileMissing,retainedAttachments:r.retainedAttachments,outbox:r.outbox,continuation:r.continuation,continuationDraft:r.continuationDraft,readingMode:r.readingMode,readingChosen:r.readingChosen,keepChat:r.keepChat,autoPrepare:r.autoPrepare,prepAttempt:r.prepAttempt,autoRollover:r.autoRollover,autoArrival:r.autoArrival,loaded:r.loaded,generation:r.generation}])};
    }
    function persist(immediate=false) {
      revision++;
      // A refresh can cancel an IndexedDB transaction. Journal small draft text
      // synchronously; keep binary files and history out of localStorage.
      try {if(storage?.journal){storage.journal({version:1,pendingAttachmentForks,chatContinuities:continuitySpecs,active:state.active,deletedIds:[...deletedIds],rooms:[...rooms].filter(([id])=>!deletedIds.has(id)).map(([id,r])=>[id,{draft:r.draft,fileTag:fileTag(r.file),fileMissing:r.fileMissing,retainedAttachments:r.retainedAttachments,messageDeletion:r.messageDeletion,
        continuation:r.continuation,continuationDraft:r.continuationDraft,readingMode:r.readingMode,readingChosen:r.readingChosen,keepChat:r.keepChat,autoPrepare:r.autoPrepare,prepAttempt:r.prepAttempt,autoRollover:r.autoRollover,autoArrival:r.autoArrival,outbox:r.outbox ? {text:r.outbox.text,...(r.outbox.burst?{burst:true}:{}),phase:r.outbox.phase,ts:r.outbox.ts,error:r.outbox.error,request_id:r.outbox.request_id,since:r.outbox.since,attachments:r.outbox.attachments,fileTag:fileTag(r.outbox.file),fileMissing:r.outbox.fileMissing} : null}])});journalRevision=revision;}}
      catch {state.storageError=true;notify();}
      clearTimeout(saveTimer);
      if(!immediate){saveTimer=setTimeout(()=>persist(true),200);return saveQueue;}
      const current=revision, value=snapshot();
      saveQueue=saveQueue.catch(()=>{}).then(()=>storage?.save(value)).then(()=>{savedRevision=current;state.storageError=false;},()=>{state.storageError=true;notify();});
      return saveQueue;
    }
    async function saveReceipt(storageError='send_storage'){
      const saving=persist(true),required=revision;
      // The synchronous journal contains the request identity and
      // uploaded references even when a browser cannot cache a File in IDB.
      // Binary cache failure remains visible; never pretend a file was saved.
      if(journalRevision>=required)return;
      await saving;
      if(savedRevision<required&&journalRevision<required)throw new Error(storageError);
    }
    async function jsonRequest(path,options={}) {
      const controller=new AbortController(), timer=setTimeout(()=>controller.abort(),options.method ? writeTimeout : readTimeout);
      requests.add(controller);
      try {
        const response=await api.request(path,{cache:'no-store',...options,signal:controller.signal});
        const data=await response.json().catch(()=>({}));
        if(!response.ok){let category=data.error || (typeof data.detail==='string' ? data.detail : `http_${response.status}`);try{category=JSON.parse(category).error || category;}catch{}const error=new Error(category);error.status=response.status;throw error;}
        return data;
      } finally {clearTimeout(timer);requests.delete(controller);}
    }
    async function request(path,body,method='POST',keepalive=false) {
      return jsonRequest(path,body===undefined ? {} : {method,...(keepalive?{keepalive:true}:{}),headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
    }
    function setStatus(status,error=''){state.status=status;state.error=error;notify();}
    function applyDeletion(id,change){
      const r=room(id);
      const previous=r.messageDeletion?.revision??0;
      if(change.revision<=previous)return false;
      if(r.loaded&&change.previous_revision===previous){
        for(const mid of r.messages.keys()){if(mid>change.after_id&&mid<=change.through_id)r.messages.delete(mid);}
      }else{r.messages.clear();r.loaded=false;}
      r.messageDeletion=change;
      r.streams.clear();r.cursor=0;
      r.generation=null;clearImageStop(r);r.generationChecked=false;r.generationError=false;r.generationHistoryCheckAt=0;
      return true;
    }
    function clearPriorStreams(r,g) {
      for(const [key,m] of r.streams){
        const stream=m.meta.stream_id,turn=/^(api|codex)-gen-([1-9]\d*)$/.exec(stream);
        if(m.kind==='thinking'&&stream!==g.id||
           turn&&g.id.startsWith(turn[1]+'-gen-')&&Number(turn[2])<g.canonical_message_id)r.streams.delete(key);
      }
    }
    function merge(id,m) {
      if(deletedIds.has(id) || !validMessage(m) || sessionOf(m)!==id || m.meta?.web_deleted)return false;
      if(m.kind==='thinking' && (m.meta?.public_summary!==true || m.from!=='ai' || !m.text))return false;
      const r=room(id);
      if(m.kind==='thinking'){
        // Older cached summaries can include attachments and provider payloads.
        // Keep only the explicitly public text and routing information.
        const meta={api_session:id,public_summary:true};
        if(typeof m.meta.stream_id==='string')meta.stream_id=m.meta.stream_id;
        const summary={id:Number(m.id),from:'ai',kind:'thinking',text:m.text,ts:m.ts,meta};
        r.messages.set(summary.id,summary);
        if(meta.stream_id)r.streams.delete(streamKey(summary));
        return true;
      }
      const value={...m,id:Number(m.id)};
      r.messages.set(value.id,value);
      if(m.meta?.stream_id)r.streams.delete(streamKey(m));
      if(m.kind==='reply'){
        if(m.meta?.stream_id)r.streams.delete(m.meta.stream_id+':thinking');
        if(m.meta?.generation_id){
          r.streams.delete(m.meta.generation_id+':thinking');
          r.streams.delete(m.meta.generation_id+':reply');
        }
      }
      if(m.from==='ai' && m.kind==='reply' && r.generation && m.meta?.generation_id===r.generation.id){
        r.generation={...r.generation,status:replyStatus(m),terminal:true,can_stop:false,assistant_message_id:value.id};
        r.generationError=false;clearImageStop(r);
      }
      if(r.outbox?.id===value.id)r.outbox=null;
      return true;
    }
    async function sync(id=state.active) {
      if(!id || closed || paused || deletedIds.has(id))return;
      if(syncing.has(id))return syncing.get(id);
      const generation=epoch, r=room(id);
      r.loading=true;r.error='';notify();
      const promise=(async()=>{
        try {
          let cursor=r.cursor,restarts=0;
          for (;;) {
            const query=new URLSearchParams({session_id:id,since:String(cursor),limit:String(PAGE)});
            const data=await request(`/app/history?${query}`);
            if(closed || generation!==epoch || rooms.get(id)!==r || deletedIds.has(id))return;
            if(!Array.isArray(data.messages))throw new Error('invalid_history');
            const change=data.message_deletion;
            if(change!==undefined&&!validDeletion(change,id))throw new Error('invalid_history');
            const stale=(change?.revision??0)<(r.messageDeletion?.revision??0);
            const reset=change&&!stale&&applyDeletion(id,change);
            if(reset)persist(true);
            if(stale||reset&&cursor!==0){
              if(++restarts>4)throw new Error('history_changed');
              cursor=0;continue;
            }
            if(change)r.messageDeletion=change;
            // Runtime-only controls, deliberately excluded from saved rooms.
            rememberTime(id,data.time_sense);
            rememberRhythm(id,data.chat_rhythm);
            const mode=data.chat_choices;
            if(mode&&Number.isSafeInteger(mode.rev)&&mode.rev>0&&mode.rev>=(r.chatChoices?.rev||0)&&typeof mode.muted==='boolean'&&typeof mode.allow==='boolean'){
              r.chatChoices={sid:id,rev:mode.rev,allow:mode.allow,muted:mode.muted};
            }
            const rows=data.messages;
            // Reject a mixed/malformed page rather than skipping messages forever.
            if(rows.some(m=>!validMessage(m)||sessionOf(m)!==id||Number(m.id)<=cursor))throw new Error('invalid_history');
            rows.forEach(m=>merge(id,m));
            const next=rows.reduce((max,m)=>Math.max(max,Number(m.id)),cursor);
            if(rows.length && next<=cursor)throw new Error('history_stalled');
            cursor=next;r.cursor=cursor;r.loaded=true;
            if(rows.length<PAGE&&!paused&&r.stopWhenReady&&r.generation?.id===r.stopWhenReady&&
               !isTurnImage(r,r.generation.canonical_message_id)){
              // A stale tab marker cannot manufacture a missing turn.
              if(r.generation.restoredImageStop)r.generation=null;
              clearImageStop(r);
            }
            persist();notify();
            if(rows.length<PAGE || paused)break;
          }
        }catch(error){if(!closed && generation===epoch){r.error=error.message;notify();}throw error;}
        finally {r.loading=false;syncing.delete(id);notify();if(hasGenerationControls(id))void refreshGeneration(id).catch(()=>{});}
      })();
      syncing.set(id,promise);return promise;
    }
    function applySessions(data) {
      if(!Array.isArray(data.sessions) || data.sessions.some(s=>!s?.id || providerOf(s)==='invalid'))throw new Error('invalid_sessions');
      state.sessions=data.sessions;
      // The branch may have been published while its response was lost or the page was closed.
      pendingAttachmentForks=pendingAttachmentForks.filter(attempt=>{
        const targetId=attachmentForkId(attempt);
        if(deletedIds.has(targetId))return false;
        const provider=attempt.provider||'codex';
        if(!data.sessions.some(s=>s.id===targetId&&s.provider===provider))
          return data.sessions.some(s=>s.id===attempt.source&&s.provider===provider);
        if(attempt.mode&&attempt.mode!=='branch'&&!state.versions.some(edge=>
            edge.version_id===targetId&&edge.parent_id===attempt.source&&edge.mode===attempt.mode&&
            edge.message_id===attempt.messageId))return true;
        const target=room(targetId);
        if(!target.draft&&!target.file&&!target.fileMissing&&!target.retainedAttachments.length&&!target.outbox){
          target.draft=attempt.text;
          target.retainedAttachments=attempt.attachments;
        }
        return false;
      });
      state.legacyAvailable=data.legacy_available!==false;state.legacyDeleteAllowed=data.legacy_delete_allowed===true;
      if(state.legacyAvailable)deletedIds.delete(LEGACY);
      for(const id of rooms.keys())if(id===LEGACY ? !state.legacyAvailable : !data.sessions.some(s=>s.id===id)){clearImageStop(rooms.get(id));rooms.delete(id);deletedIds.add(id);}
      if(!state.sessions.some(s=>s.id===state.active) && !(state.active===LEGACY && state.legacyAvailable)){
        state.active=state.sessions.find(s=>s.id===data.active_session)?.id || state.sessions[0]?.id || LEGACY;
      }
      persist();notify();
    }
    async function refreshSessions() {
      const generation=epoch, revision=sessionRevision, selectedRevision=selectionRevision, data=await request('/app/sessions');
      const versions=hasVersions()?await request('/app/conversation-versions'):null;
      if(closed || generation!==epoch || revision!==sessionRevision || renaming.size)return;
      if(versions)applyVersions(versions,data.sessions,selectedRevision!==selectionRevision);
      applySessions(data);
      // A stale session snapshot may predate an independently stored intent.
      if(pendingUnmatched)try{await reloadPending();}catch{state.storageError=true;notify();}
      await refreshContinuities();await restoreRolloverReceipt(conversationOf());return data;
    }
    const hasVersions=()=>Object.values(state.capabilities?.web_sessions?.providers || {}).some(p=>p.message_versions===true);
    function applyVersions(data,sessions=state.sessions,preserveSelections=false){
      const rows=new Map(sessions.map(s=>[s.id,s]));
      const removed=data.removed_answer_choices??[];
      if(data.ok!==true || !Array.isArray(data.versions) || !Array.isArray(data.selections))throw new Error('invalid_versions');
      if(!Array.isArray(removed)||removed.some(c=>!validRemovedChoice(c)))throw new Error('invalid_versions');
      const ids=new Set();
      for(const e of data.versions){
        if(!e || ids.has(e.version_id) || e.version_id===e.root_id || !['edit','regenerate'].includes(e.mode) ||
          ![e.point_key,e.prompt_key,e.message_id].every(n=>Number.isSafeInteger(n)&&n>0) ||
          !rows.has(e.root_id)||!rows.has(e.version_id)||rows.get(e.root_id).provider!==rows.get(e.version_id).provider)throw new Error('invalid_versions');
        ids.add(e.version_id);
      }
      if(data.versions.some(e=>ids.has(e.root_id)))throw new Error('invalid_versions');
      const selections={};
      for(const s of data.selections){if(!rows.has(s.root_id) || (s.version_id!==s.root_id && !data.versions.some(e=>e.root_id===s.root_id&&e.version_id===s.version_id)))throw new Error('invalid_versions');selections[s.root_id]=s.version_id;}
      const valid=(root,id)=>rows.has(root)&&(id===root||data.versions.some(e=>e.root_id===root&&e.version_id===id));
      if(preserveSelections)for(const [root,id]of Object.entries(state.versionSelections))if(valid(root,id))selections[root]=id;
      for(const [root,value]of pendingSelections)if(valid(root,value.id))selections[root]=value.id;
      state.versions=data.versions;state.versionSelections=selections;state.removedAnswerChoices=removed;
    }
    function conversationOf(id=state.active){return state.versions.find(e=>e.version_id===id)?.root_id || id;}
    function readingMode(id=state.active){return rooms.get(conversationOf(id))?.readingMode===true;}
    async function setReadingMode(id,enabled){
      id=conversationOf(id);const row=state.sessions.find(s=>s.id===id);
      if(closed||typeof enabled!=='boolean'||!row||!['api','codex'].includes(providerOf(row)))throw Error('reading_unavailable');
      if(typeof storage?.save!=='function')throw Error('continuation_storage');const r=room(id),previous=r.readingMode,previousChosen=r.readingChosen;r.readingMode=enabled;r.readingChosen=true;
      await persist(true);if(closed||state.storageError){r.readingMode=previous;r.readingChosen=previousChosen;if(!closed)await persist(true);throw Error('continuation_storage');}notify();
    }
    function preparationStatus(id=state.active){const r=rooms.get(conversationOf(id));return {enabled:r?.autoPrepare===true&&providerOf(state.sessions.find(s=>s.id===conversationOf(id)))==='codex',busy:r?.prepBusy===true,status:r?.prepAttempt?.status||'',hasDraft:!!r?.continuationDraft,note:r?.prepNote||''};}
    async function setAutoPrepare(id,enabled){
      id=conversationOf(id);const row=state.sessions.find(s=>s.id===id);
      if(closed||typeof enabled!=='boolean'||!row||providerOf(row)!=='codex')throw Error('preparation_unavailable');
      if(typeof storage?.claimPreparation!=='function'||typeof storage?.savePreparedDraft!=='function')throw Error('preparation_storage');const r=room(id),old=r.autoPrepare;r.autoPrepare=enabled;
      await persist(true);if(closed||state.storageError){r.autoPrepare=old;if(!closed)await persist(true);throw Error('continuation_storage');}notify();
    }
    async function prepareContinuationDraft(id,{isCurrent=()=>true}={}){
      id=conversationOf(id);const row=state.sessions.find(s=>s.id===id),r=room(id),version=selectedVersion(id);
      if(closed||paused||state.status!=='online'||creating||providerOf(row)!=='codex'||!r.autoPrepare||r.prepBusy||state.storageError||!isCurrent())return;
      const current=()=>!closed&&!paused&&state.status==='online'&&!creating&&r.autoPrepare&&rooms.get(id)===r&&state.sessions.some(s=>s.id===id&&s.provider==='codex')&&selectedVersion(id)===version&&isCurrent();
      const empty=()=>!r.continuation&&!r.continuationDraft;
      if(!empty()){r.prepNote='已有续窗包或待确认请求，未自动覆盖。';notify();return;}
      if(r.prepAttempt?.key===''){r.prepNote='上次自动准备记录不可用，请手动整理续窗包。';notify();return;}
      const keyOf=value=>{
        const phase=contextStages.analyze(value,{id:version,provider:'codex',now:now()});
        if(!phase.available||phase.stage==='normal')return {reason:phase.reason};
        if(value.model!=null&&value.model.length>160)throw Error('preparation_invalid');
        return {key:JSON.stringify([version,value.model??null,value.observed_at,value.context_tokens,value.context_window])};
      };
      let claim=null;r.prepBusy=true;r.prepNote='正在核对 500K 准备条件…';notify();
      try{
        await Promise.all([...selectionWrites.values()]);if(!current()||!empty())return;
        const observed=keyOf(await jsonRequest(`/app/sessions/${encodeURIComponent(version)}/context-budget`));if(!current()||!empty())return;
        if(!observed.key){r.prepNote=observed.reason;return;}
        if(r.prepAttempt?.key===observed.key){r.prepNote='本次观测已处理；未确认时请打开续窗包手动核对。';return;}
        if(!current()||!empty())return;
        const sourceRoom=room(version),idle=()=>{const last=[...sourceRoom.messages.values()].filter(m=>m.kind!=='thinking').sort((a,b)=>a.id-b.id).at(-1);return !sourceRoom.error&&sourceRoom.loaded&&!sourceRoom.loading&&!sourceRoom.outbox&&!sourceRoom.pending.length&&!sourceRoom.queueBusy&&!sourceRoom.streams.size&&!generationActive(sourceRoom)&&(!hasGenerationControls(version)||sourceRoom.generationChecked&&!sourceRoom.generationError)&&(last?.from!=='human'||sourceRoom.generation?.terminal);};
        if(!idle()){r.prepNote='本窗回复或发送状态未结束，稍后再核对。';return;}
        const reserved=await storage.claimPreparation(id,observed.key);if(!current()||!empty())return;if(!reserved?.claimed){r.prepAttempt={key:observed.key,status:'unconfirmed'};r.prepNote='本次观测已处理，请打开续窗包手动核对。';return;}
        claim={key:observed.key,status:'reading'};r.prepAttempt=claim;if(!current()||!empty())throw Error('preparation_changed');
        const raw=await jsonRequest(`/app/sessions/${encodeURIComponent(id)}/continuation`);if(!current()||!empty())throw Error('preparation_changed');
        const record=preparedExtract(raw,id,version,'codex');if(record.sources.some(ref=>!sourceRoom.messages.has(ref.message_id)))throw Error('preparation_invalid');
        const fresh=keyOf(await jsonRequest(`/app/sessions/${encodeURIComponent(version)}/context-budget`));if(!current()||!empty()||!idle()||fresh.key!==observed.key)throw Error('preparation_changed');
        if(!await storage.savePreparedDraft(id,observed.key,record))throw Error('preparation_changed');if(closed||rooms.get(id)!==r||!empty())return;
        claim.status='ready';r.continuationDraft=record;r.prepNote='接续材料已准备，尚未核对、创建或发送。';
      }catch{if(!closed&&rooms.get(id)===r){if(claim&&r.prepAttempt===claim){claim.status='unconfirmed';try{await storage.finishPreparation(id,claim.key,'unconfirmed');}catch{}}if(!r.continuationDraft&&!r.continuation){try{const saved=await storage.load(),journal=storage.readJournal?.(),value=journal?.rooms?.find(([sid])=>sid===id)?.[1]||saved?.rooms?.find(([sid])=>sid===id)?.[1];if(!r.continuationDraft&&value?.continuationDraft)r.continuationDraft=restoreContinuationDraft(value.continuationDraft,id);if(!r.continuation&&value?.continuation)r.continuation=restoreContinuation(value.continuation,id);}catch{}}r.prepNote='自动准备尚未确认，请打开续窗包手动核对；不会自动重试本次观测。';}}
      finally{r.prepBusy=false;if(!closed)notify();}
    }
    function rolloverStatus(id=state.active){const r=rooms.get(conversationOf(id)),approved=validRollover(r?.autoRollover);return {armed:!!approved&&!r.continuation&&!r.rollClaimed,hasApproval:!!r?.autoRollover,unavailable:!!r?.autoRollover&&!approved,busy:!!r?.rollBusy,pending:r?.continuation?.auto_rollover===true,arrived:r?.autoArrival===true&&!r.messages.size&&!!r.draft,note:r?.rollNote||''};}
    function rolloverIdle(version){const r=room(version),last=[...r.messages.values()].filter(m=>m.kind!=='thinking').sort((a,b)=>a.id-b.id).at(-1);return r.loaded&&!r.loading&&!r.error&&!r.draft&&!r.file&&!r.fileMissing&&!r.retainedAttachments.length&&!r.outbox&&!r.queueBusy&&!r.pending.length&&!r.streams.size&&!generationActive(r)&&(!hasGenerationControls(version)||r.generationChecked&&!r.generationError)&&(last?.from!=='human'||r.generation?.terminal);}
    async function approveAutoRollover(id,enabled){
      id=conversationOf(id);const r=room(id),version=selectedVersion(id);if(closed||creating||r.continuation||enabled&&(paused||state.status!=='online')||typeof enabled!=='boolean'||providerOf(state.sessions.find(s=>s.id===id))!=='codex'||typeof storage?.reserveRollover!=='function')throw Error('rollover_unavailable');
      const previous=r.autoRollover,oldKeep=r.keepChat;if(enabled){if(await storage.rolloverClaim(id))throw Error('rollover_claimed');await sync(version);if(closed||version!==selectedVersion(id)||r.continuation)throw Error('rollover_changed');const packet=r.continuationDraft,source=room(version);
        if(!validContinuationDraft(packet)||packet.provider!=='codex'||!packet.text.trim()||packet.source_version_id!==version||!source.loaded||source.error||packet.context_copy_unavailable||packet.context_copy_requested&&!packet.context_snapshot||packet.sources.some(ref=>!source.messages.has(ref.message_id)))throw Error('rollover_material');
        r.autoRollover={request_id:crypto.randomUUID(),packet:structuredClone(packet),cursor:source.cursor,approved_at:new Date(now()).toISOString()};r.keepChat=true;r.rollClaimed=false;
      }else r.autoRollover=null;
      await persist(true);if(closed||state.storageError){r.autoRollover=previous;r.keepChat=oldKeep;if(!closed)await persist(true);throw Error('continuation_storage');}r.rollNote=enabled?'已核对材料；等待有效 600K 观测和本窗空闲，仅自动建窗一次。':'本次自动建窗许可已关闭。';notify();
    }
    async function restoreRolloverReceipt(id){
      if(typeof storage?.rolloverClaim!=='function')return;let claim;try{claim=await storage.rolloverClaim(id);}catch{if(!closed){room(id).rollClaimed=true;room(id).rollNote='自动建窗记录暂不可读取，保留普通聊天；请手动核对。';}return;}if(closed||!claim)return;const r=room(id),a=claim.attempt;
      r.rollClaimed=true;if(claim.root_id!==id||a?.provider!==providerOf(state.sessions.find(s=>s.id===id))||!validContinuation(a)||!validCopy(a)||a.auto_rollover!==true){r.rollNote='本机自动建窗记录不可用，请手动核对窗口。';return;}
      const target=a.provider+'-continuation-'+a.request_id.replaceAll('-','').toLowerCase();if(continuitySpecs?.some(g=>g.path.some(e=>e.source_id===id&&e.source_version_id===a.source_version_id&&e.target_id===target)))return;
      if(!r.continuation)r.continuation=structuredClone(a);r.rollNote='自动建窗请求待核对（含提交前中止）；原请求已保存，不会自动重试。';notify();
    }
    async function checkRolloverSource(version,approval){
      const data=await jsonRequest('/app/history?'+new URLSearchParams({session_id:version,since:String(approval.cursor),limit:'1'}));if(!Array.isArray(data.messages))throw Error('rollover_source');if(data.messages.length)throw Error('rollover_source_changed');
      if(hasGenerationControls(version)){const live=await jsonRequest(`/app/sessions/${encodeURIComponent(version)}/generation`),g=live.generation,lastHuman=[...room(version).messages.values()].filter(m=>m.from==='human').sort((a,b)=>a.id-b.id).at(-1);
        if(live.ok!==true||live.contract_version!==1||live.api_session!==version||g!==null&&(!validGeneration(g,version)||!g.terminal)||lastHuman&&(!g||g.canonical_message_id!==lastHuman.id)||live.snapshot)throw Error('rollover_source');}
    }
    async function runAutoRollover(id,{isCurrent=()=>true}={}){
      id=conversationOf(id);const r=room(id),approval=r.autoRollover,version=selectedVersion(id);
      if(closed||paused||creating||state.status!=='online'||state.storageError||r.rollBusy||r.rollClaimed||r.continuation||!validRollover(approval)||!isCurrent())return;
      const valid=()=>!closed&&!paused&&state.status==='online'&&isCurrent()&&rooms.get(id)===r&&r.autoRollover===approval&&r.keepChat&&selectedVersion(id)===version&&providerOf(state.sessions.find(s=>s.id===id))==='codex'&&JSON.stringify(r.continuationDraft)===JSON.stringify(approval.packet)&&approval.packet.source_version_id===version;
      const current=()=>valid()&&rolloverIdle(version)&&room(version).cursor===approval.cursor;
      const budgetKey=v=>{const stage=contextStages.analyze(v,{id:version,provider:'codex',now:now()});if(!stage.available||!['switch','fallback','emergency'].includes(stage.stage))return null;return JSON.stringify([v.observed_at,v.context_tokens,v.context_window,v.model??null]);};
      r.rollBusy=true;r.rollNote='正在核对 600K 自动建窗条件…';notify();
      try{
        if(await storage.rolloverClaim(id)){await restoreRolloverReceipt(id);return;}if(!valid())return;
        await checkRolloverSource(version,approval);if(!valid())return;
        if(room(version).cursor!==approval.cursor){r.autoRollover=null;r.rollNote='来源消息已更新，请重新整理并核对材料。';return;}
        if(!current()){r.rollNote='等待本窗回复结束、输入与附件为空后再核对。';return;}
        const observed=budgetKey(await jsonRequest(`/app/sessions/${encodeURIComponent(version)}/context-budget`));if(!current())return;if(!observed){r.rollNote='有效占用尚未达到 600K，或当前观测/容量不可用。';return;}
        const check=async()=>{await checkRolloverSource(version,approval);if(!current())throw Error('rollover_changed');const next=budgetKey(await jsonRequest(`/app/sessions/${encodeURIComponent(version)}/context-budget`));if(!current()||next!==observed)throw Error('rollover_changed');};
        await createContinuation(id,approval.packet.text.trim(),version,approval.request_id,{contextSnapshot:approval.packet.context_snapshot,automatic:{approval,current,check,sourceCheck:()=>checkRolloverSource(version,approval),scope:()=>!closed&&!paused&&state.status==='online'&&isCurrent()&&selectedVersion(id)===version&&rooms.get(id)===r}});
        if(!r.continuation)r.rollNote='新窗已确认，材料保留为草稿；尚未发送。';
      }catch(error){if(!closed){if(!r.continuation){try{const a=storage.readJournal?.()?.rooms?.find(([sid])=>sid===id)?.[1]?.continuation;if(a?.auto_rollover&&validContinuation(a)&&validCopy(a)&&a.provider===providerOf(state.sessions.find(s=>s.id===id)))r.continuation=structuredClone(a);}catch{}}if(error.message==='rollover_source_changed'){r.autoRollover=null;r.rollNote='来源消息已更新，请重新整理并核对材料。';}else if(r.continuation?.auto_rollover)r.rollNote='自动建窗请求待核对（含提交前中止）；不会自动重试，请打开续窗包核对原请求。';else r.rollNote='本次未自动建窗，材料仍保留；请核对条件或手动处理。';}}
      finally{r.rollBusy=false;if(!closed)notify();}
    }
    function restoreContinuities(value){try{continuitySpecs=continuousChat.restore(value===undefined?[]:value);}catch{continuitySpecs=null;state.continuityError='本机连续对话记录不可用，保留独立窗口。';}verifiedContinuities=[];continuityRevision++;}
    const continuityContext=()=>({sessions:state.sessions,conversationOf});
    function continuityInfo(id=state.active){if(closed||paused)return null;const root=conversationOf(id),g=verifiedContinuities.find(g=>continuousChat.nodes(g).includes(root));if(!g||!continuousChat.available(g,continuityContext()))return null;return {...structuredClone(g),target_id:continuousChat.leaf(g),at_latest:root===continuousChat.leaf(g),windows:g.path.length+1};}
    const savedGroup=id=>continuitySpecs?.find(g=>continuousChat.nodes(g).includes(conversationOf(id)));
    async function refreshContinuities(){
      const attempt=++continuityRead,revision=continuityRevision,specs=continuitySpecs,generation=epoch;
      if(!specs){state.continuityError='本机连续对话记录不可用，保留独立窗口。';verifiedContinuities=[];notify();return;}
      if(!specs.length){verifiedContinuities=[];state.continuityError='';return;}
      const current=()=>!closed&&generation===epoch&&revision===continuityRevision&&attempt===continuityRead;
      try{const result=await continuousChat.verify(specs,{...continuityContext(),normalize:continuationLinks.normalize,read:id=>jsonRequest(`/app/sessions/${encodeURIComponent(id)}/continuation/links`),isCurrent:current});if(current()){verifiedContinuities=result;state.continuityError='';}}
      catch{if(current()){verifiedContinuities=[];state.continuityError='连续对话来源暂不可核对，已显示独立窗口；草稿与原文仍保留。';}}if(current())notify();
    }
    function displaySessions(){const groups=(closed||paused?[]:verifiedContinuities).filter(g=>continuousChat.available(g,continuityContext())),hidden=new Set(groups.flatMap(g=>continuousChat.nodes(g).slice(1)));return visibleSessions().filter(s=>!hidden.has(s.id));}
    function displayTarget(id){return continuityInfo(id)?.target_id||id;}
    function displayTitle(id=state.active){const g=continuityInfo(id);return state.sessions.find(s=>s.id===(g?.anchor_id||id))?.title||'';}
    async function selectDisplay(id){
      if(!savedGroup(id))return select(id);
      const initial=state.active,navigation=navigationRevision,revision=continuityRevision,had=savedGroup(id),current=()=>!closed&&initial===state.active&&navigation===navigationRevision&&revision===continuityRevision;
      await persist(true);if(state.storageError)throw Error('continuation_storage');await refreshSessions();if(!current())throw Error('related_changed');const g=continuityInfo(id);if(had&&!g)throw Error('continuity_unavailable');
      if(g){await continuousChat.verify([g],{...continuityContext(),normalize:continuationLinks.normalize,read:sid=>jsonRequest(`/app/sessions/${encodeURIComponent(sid)}/continuation/links`),isCurrent:current});const fresh=continuityInfo(id);if(!current()||!fresh||fresh.anchor_id!==g.anchor_id||fresh.target_id!==g.target_id||fresh.path.length!==g.path.length||!fresh.path.every((e,i)=>continuousChat.same(e,g.path[i])))throw Error('continuity_unavailable');}await select(g?.target_id||id);
    }
    async function detachContinuity(id){
      const old=continuitySpecs,verified=verifiedContinuities;if(!old)throw Error('continuity_unavailable');const group=savedGroup(id);if(!group)return;if(creating||continuousChat.nodes(group).some(sid=>rooms.get(sid)?.continuation))throw Error('session_busy');
      continuitySpecs=old.filter(g=>g!==group);verifiedContinuities=verified.filter(g=>g.anchor_id!==group.anchor_id);continuityRevision++;await persist(true);
      if(state.storageError){continuitySpecs=old;verifiedContinuities=verified;continuityRevision++;throw Error('continuation_storage');}notify();
    }
    function keepChat(id=state.active){return rooms.get(conversationOf(id))?.keepChat===true;}
    async function setKeepChat(id,enabled){
      id=conversationOf(id);if(closed||typeof enabled!=='boolean'||!state.sessions.some(s=>s.id===id)||typeof storage?.save!=='function')throw Error('continuity_unavailable');
      const r=room(id),old=r.keepChat,oldApproval=r.autoRollover;r.keepChat=enabled;if(!enabled)r.autoRollover=null;await persist(true);if(closed||state.storageError){r.keepChat=old;r.autoRollover=oldApproval;if(!closed)await persist(true);throw Error('continuation_storage');}notify();
    }
    async function continuationGroup(sourceId,attempt,targetId){
      if(!continuitySpecs)throw Error('continuity_unavailable');const original=savedGroup(sourceId),group=continuityInfo(sourceId);
      if(original&&(!group||group.target_id!==sourceId)||original?.path.length>=continuousChat.MAX_EDGES)throw Error('continuity_unavailable');
      const report=continuationLinks.normalize(await jsonRequest(`/app/sessions/${encodeURIComponent(targetId)}/continuation/links`),targetId,attempt.provider),edge=report.relations.find(e=>e.source_id===sourceId&&e.source_version_id===attempt.source_version_id&&e.target_id===targetId);
      if(!report.supported||!edge)throw Error('continuity_unavailable');const next={anchor_id:group?.anchor_id||sourceId,provider:attempt.provider,path:[...(group?.path||[]),edge]},specs=[...continuitySpecs.filter(g=>g.anchor_id!==next.anchor_id),next];
      await continuousChat.verify(specs,{...continuityContext(),normalize:continuationLinks.normalize,read:id=>jsonRequest(`/app/sessions/${encodeURIComponent(id)}/continuation/links`),isCurrent:()=>!closed&&room(sourceId).continuation===attempt});return specs;
    }
    function visibleSessions(){return state.sessions.filter(s=>!state.versions.some(e=>e.version_id===s.id));}
    function selectedVersion(id){return state.versionSelections[id] || id;}
    function writeSelection(root,id){
      const value={id};pendingSelections.set(root,value);selectionRevision++;
      const task=(selectionWrites.get(root)||Promise.resolve()).catch(()=>{}).then(async()=>{
        if(closed||paused||pendingSelections.get(root)!==value)return;
        if(deletedIds.has(root)||deletedIds.has(id))throw new Error('reference_missing');
        const result=await request(`/app/sessions/${encodeURIComponent(root)}/version-selection`,{version_id:id});
        if(result.ok!==true||result.root_id!==root||result.version_id!==id)throw new Error('invalid_versions');
      }).finally(()=>{
        if(pendingSelections.get(root)===value){pendingSelections.delete(root);selectionRevision++;}
        if(selectionWrites.get(root)===task)selectionWrites.delete(root);
      });
      selectionWrites.set(root,task);return task;
    }
    const searchText=value=>String(value||'').normalize('NFKC').toLocaleLowerCase().replace(/\s+/g,' ').trim();
    // A shared version history and a continuous conversation must not bypass a
    // screen lock when the browser is offline or switches answer versions.
    function privacyFamily(id){
      const group=savedGroup(id),roots=group?continuousChat.nodes(group):[conversationOf(id)];
      return [...new Set([id,...roots,...state.versions.filter(v=>roots.includes(v.root_id)).map(v=>v.version_id)])];
    }
    function searchMessages(query){
      const terms=searchText(query).split(' ').filter(Boolean);if(!terms.length)return [];
      const matches=text=>{const normalized=searchText(text);return terms.every(term=>normalized.includes(term));},results=[],matchedRoots=new Set();
      for(const session of [...state.sessions,...(state.legacyAvailable?[{id:LEGACY,title:'旧主线记录'}]:[])]){
        if(isSensitive(session.id))continue;
        const root=conversationOf(session.id),title=state.sessions.find(s=>s.id===root)?.title||session.title||'新的日常';
        for(const message of rooms.get(session.id)?.messages.values()||[]){
          if(message.kind==='thinking'||!matches(message.text))continue;
          results.push({conversationId:root,sessionId:session.id,messageId:message.id,message,title});matchedRoots.add(root);
        }
      }
      results.sort((a,b)=>b.message.id-a.message.id);
      for(const session of [...visibleSessions(),...(state.legacyAvailable?[{id:LEGACY,title:'旧主线记录'}]:[])]){
        if(isSensitive(session.id))continue;
        if(matches(session.title)&&!matchedRoots.has(session.id))results.unshift({conversationId:session.id,sessionId:selectedVersion(session.id),title:session.title});
      }
      return results;
    }
    // Read only committed messages from existing rooms. Opening a gallery must
    // not create empty rooms, change selected versions or touch drafts.
    function* sharedHistory(){
      // Pausing the transport (offline mode) preserves locally available text.
      if(closed)return;
      for(const session of visibleSessions()){
        const conversationId=session.id,sessionId=selectedVersion(conversationId);
        if(deletedIds.has(sessionId)||deleting.has(conversationId)||isSensitive(conversationId)||isSensitive(sessionId))continue;
        for(const message of rooms.get(sessionId)?.messages.values()||[]){
          const meta=message.meta||{};
          if(message.streaming||message.incomplete||message.private||message.whisper||
             meta.private||meta.whisper||meta.web_deleted||meta.incomplete||!Number.isSafeInteger(message.id)||message.id<=0)continue;
          if(message.from==='human'&&['user','voice'].includes(message.kind)||message.from==='ai'&&message.kind==='reply'){
            yield {conversationId,sessionId,title:session.title||'新的日常',message};
          }
        }
      }
    }
    async function prepareSearch({isCurrent=()=>true,onProgress=()=>{},selectedOnly=false}={}){
      const progress={done:0,total:0,failed:0,offline:state.status!=='online'};
      if(closed||!isCurrent()||progress.offline)return progress;
      try{await refreshSessions();}catch{progress.failed++;}
      if(closed||!isCurrent())return progress;
      const candidates=selectedOnly?visibleSessions().filter(s=>!isSensitive(s.id)).map(s=>selectedVersion(s.id)):
        [...state.sessions.map(s=>s.id),...(state.legacyAvailable?[LEGACY]:[])];
      const ids=candidates.filter(id=>!isSensitive(id));progress.total=ids.length;onProgress({...progress});
      let next=0;
      await Promise.all([0,1].map(async()=>{
        while(!closed&&isCurrent()&&next<ids.length){
          if(paused||state.status!=='online'){progress.offline=true;break;}
          const id=ids[next++];if(isSensitive(id))continue;try{await sync(id);}catch{progress.failed++;}
          progress.done++;if(isCurrent())onProgress({...progress});
        }
      }));return progress;
    }
    function versionFamily(mode,key){
      const family=state.versions.filter(e=>e.root_id===conversationOf() && e.mode===mode && e.point_key===key);
      if(!family.length)return null;
      const removed=id=>mode==='regenerate'&&(rooms.get(id)?.messageDeletion?.reply_key===key||
        state.removedAnswerChoices.some(c=>c.api_session===id&&c.point_key===key));
      const choices=[family[0].parent_id,...family.map(e=>e.version_id)].filter((id,i,all)=>all.indexOf(id)===i && state.sessions.some(s=>s.id===id)&&!removed(id));
      let selected=state.active,index=choices.indexOf(selected),visited=new Set();
      while(index<0&&!visited.has(selected)){visited.add(selected);selected=state.versions.find(e=>e.version_id===selected)?.parent_id;if(!selected)break;index=choices.indexOf(selected);}
      return choices.length>1?{choices,index:Math.max(0,index),mode}:null;
    }
    function messageKey(message,id=state.active){
      if(Number.isSafeInteger(message.meta?.version_key))return message.meta.version_key;
      const edge=state.versions.find(e=>e.version_id===id);
      if(!edge)return message.id;
      if(room(id).messageDeletion&&message.id>room(id).messageDeletion.through_id)return message.id;
      const fresh=[...room(id).messages.values()].filter(m=>['user','voice','reply'].includes(m.kind)&&!m.meta?.version_copy).sort((a,b)=>a.id-b.id);
      const first=fresh.find(m=>m.from===message.from);
      if(first?.id===message.id){
        if(message.from==='human'){
          if(fresh[0].id!==message.id)return message.id;
          return edge.mode==='regenerate'?edge.prompt_key:edge.point_key;
        }
        if(edge.mode==='regenerate')return edge.point_key;
      }
      return message.id;
    }
    function messageVersions(message){return message.streaming||message.kind==='thinking'?null:versionFamily(message.from==='human'?'edit':'regenerate',messageKey(message));}
    function stoppedVersions(message){
      if(message.from!=='human')return null;
      const child=state.versions.find(e=>e.parent_id===state.active&&e.mode==='regenerate'&&e.message_id===message.id);
      return child?versionFamily('regenerate',child.point_key):null;
    }
    function pendingVersion(){
      const edge=state.versions.find(e=>e.version_id===state.active);
      const r=room(state.active);
      if(!edge || r.messageDeletion || [...r.messages.values()].some(m=>!m.meta?.version_copy && m.kind!=='thinking' && m.from===(edge.mode==='edit'?'human':'ai')))return null;
      return versionFamily(edge.mode,edge.point_key);
    }
    function conversationBranches(){
      const root=conversationOf(),edges=state.versions.filter(e=>e.root_id===root);
      if(!edges.length||![root,...edges.map(e=>e.version_id)].some(id=>rooms.get(id)?.messageDeletion))return [];
      return [{id:root,label:'原分支'},...edges.map((e,i)=>({id:e.version_id,label:`${e.mode==='edit'?'编辑':'回答'}分支 ${i+1}`}))];
    }
    async function selectVersion(id){
      const source=state.active,root=conversationOf(),r=room(source);
      if(creating || r.outbox || r.streams.size || generationActive(r) || closed || state.status!=='online')throw new Error('session_busy');
      if(id!==root && !state.versions.some(e=>e.root_id===root && e.version_id===id))throw new Error('version_selection_conflict');
      creating=true;notify();
      try{
        await writeSelection(root,id);
        if(closed || source!==state.active)throw new Error('fork_selection_changed');
        state.versionSelections[root]=id;await select(id,{exact:true});
      }finally{creating=false;notify();}
    }
    async function refreshCapabilities() {
      const data=await request('/app/provider/capabilities');
      if(closed)return;
      if(data.contract_version!==1 || data.web_sessions?.provider_immutable!==true)throw new Error('invalid_capabilities');
      state.capabilities=data;notify();return data;
    }
    function generationProvider(id=state.active){return state.sessions.find(s=>s.id===id)?.provider;}
    function hasGenerationControls(id=state.active){const p=generationProvider(id);return ['api','codex'].includes(p)&&state.capabilities?.web_sessions?.providers?.[p]?.generation_controls===true;}
    function replyStatus(m){return ['interrupted','failed'].includes(m.meta?.finish_reason)?m.meta.finish_reason:'completed';}
    const generationActive=r=>!!r.generation&&!r.generation.terminal;
    // An unsent tap belongs to one account, tab, session and canonical image.
    // Snapshot writes may finish out of order on refresh, so keep this tiny
    // receipt separate and consume it synchronously BEFORE the first stop POST.
    function saveImageStops(){
      try{
        storage?.saveImageStops?.([...rooms].filter(([,r])=>r.stopWhenReady)
          .map(([id,r])=>[id,r.stopWhenReady]));
      }catch{state.storageError=true;}
    }
    function clearImageStop(r){
      if(!r?.stopWhenReady)return;
      r.stopWhenReady=null;saveImageStops();
    }
    function isTurnImage(r,mid){
      const m=r.messages.get(mid);
      return m?.from==='human'&&m.kind==='user'&&!m.meta?.version_copy&&isImageList(m.meta?.attachments);
    }
    function restoreImageStops(){
      let saved;
      try{saved=storage?.readImageStops?.();}catch{return;}
      if(!Array.isArray(saved)||!saved.length)return;
      for(const row of saved){
        if(!Array.isArray(row)||row.length!==2)continue;
        const [id,gid]=row,mid=typeof gid==='string'&&Number(/^codex-gen-([1-9]\d*)$/.exec(gid)?.[1]);
        if(!positiveId(mid)||deletedIds.has(id)||!state.sessions.some(s=>s.id===id&&s.provider==='codex'&&s.delete_allowed!==true))continue;
        const r=room(id),g=r.generation;
        if(mid<=(r.messageDeletion?.through_id??0)||g?.canonical_message_id>mid||
           g?.canonical_message_id===mid&&(g.id!==gid||g.terminal||!['starting','queued','running'].includes(g.status))||
           r.messages.has(mid)&&!isTurnImage(r,mid))continue;
        r.stopWhenReady=gid;
        if(g?.id!==gid)r.generation={id:gid,canonical_message_id:mid,status:'starting',terminal:false,can_stop:false,restoredImageStop:true};
        // The same-tab receipt can outlive an interrupted IndexedDB save.
        if(!r.messages.has(mid)&&id!==state.active)void sync(id).catch(()=>{});
      }
      saveImageStops();
    }
    const stoppingTurn=(r,gid)=>!!gid&&r.generation?.id===gid&&
      (r.stopWhenReady===gid||['stopping','stop_uncertain'].includes(r.generation.status));
    function validGeneration(g,id){return g && Number.isSafeInteger(g.canonical_message_id)&&g.canonical_message_id>0&&
      (id?g.id===`${generationProvider(id)}-gen-${g.canonical_message_id}`:['api','codex'].some(p=>g.id===`${p}-gen-${g.canonical_message_id}`))&&
      ['queued','starting','running','stopping','stop_uncertain','dispatch_uncertain','callback_pending','completed','failed','interrupted'].includes(g.status)&&
      typeof g.terminal==='boolean'&&g.terminal===['completed','failed','interrupted'].includes(g.status)&&typeof g.can_stop==='boolean';}
    function applyGeneration(id,data){
      const r=room(id);
      let g=data.generation;
      if(data.ok!==true||data.contract_version!==1||data.api_session!==id||(g!==null&&!validGeneration(g,id)))throw new Error('generation_response_invalid');
      if(!g&&r.generation || g&&r.generation&&g.canonical_message_id<r.generation.canonical_message_id)return;
      if(g&&r.generation?.id===g.id&&r.generation.terminal&&!g.terminal)return;
      // A poll begun while the interrupt is in flight may still say running.
      // Keep the stop visible until a matching final result or a newer turn.
      if(g&&r.generation?.id===g.id&&['stopping','stop_uncertain'].includes(r.generation.status)&&
          ['queued','starting','running'].includes(g.status)){
        g={...g,status:r.generation.status,can_stop:r.generation.status==='stop_uncertain'&&g.can_stop};
      }
      // A delayed status GET cannot undo an already committed canonical reply.
      const canonical=g&&[...r.messages.values()].find(m=>m.from==='ai'&&m.kind==='reply'&&m.meta?.generation_id===g.id);
      r.generation=canonical?{...g,status:replyStatus(canonical),terminal:true,can_stop:false,assistant_message_id:canonical.id}:g;
      r.generationChecked=true;r.generationError=false;
      if(g)clearPriorStreams(r,g);
      if(r.stopWhenReady){
        if(r.stopWhenReady!==g?.id||r.generation.terminal||!['starting','queued','running'].includes(g.status)){
          clearImageStop(r);
        }else if(g.can_stop&&state.status==='online'){
          if(isTurnImage(r,g.canonical_message_id)){
            clearImageStop(r);
            void sendStop(id,r,g).catch(()=>{}); // sendStop publishes an uncertain result on failure.
            return;
          }
          if(r.messages.has(g.canonical_message_id)||r.loaded&&!r.loading&&!r.error&&r.cursor>=g.canonical_message_id)clearImageStop(r);
        }
      }
      if(r.generation?.terminal){
        r.streams.delete(`${g.id}:reply`);
        r.streams.delete(`${g.id}:thinking`);
        if(g.assistant_message_id&&!r.messages.has(g.assistant_message_id)&&(!r.generationHistoryCheckAt||now()-r.generationHistoryCheckAt>5000)){r.generationHistoryCheckAt=now();void sync(id).catch(()=>{});}
      }else if(data.snapshot)receive(data.snapshot);
      persist();notify();
    }
    async function refreshGeneration(id=state.active){
      if(closed||paused||deletedIds.has(id)||!hasGenerationControls(id))return;
      if(generationReads.has(id))return generationReads.get(id);
      const r=room(id),generation=epoch,operation=r.generationOperation||0,deletionRevision=r.messageDeletion?.revision;
      const task=(async()=>{
        try{const data=await request(`/app/sessions/${encodeURIComponent(id)}/generation`);
          if(closed||paused||generation!==epoch||rooms.get(id)!==r||deletedIds.has(id))return;
          if(deletionRevision!==r.messageDeletion?.revision||operation!==(r.generationOperation||0)&&!data.generation?.terminal)return;
          applyGeneration(id,data);return data;
        }catch(error){if(!closed&&rooms.get(id)===r&&operation===(r.generationOperation||0)){r.generationError=true;notify();}throw error;}
        finally{generationReads.delete(id);}
      })();generationReads.set(id,task);return task;
    }
    async function stopGeneration(){
      const id=state.active,r=room(id),g=r.generation,v=view(id);
      if(v.canWaitToStop){
        // The relay saved the image but the worker has not published a
        // stoppable turn. Only a matching status can release this one tap.
        r.stopWhenReady=g.id;saveImageStops();notify();
        void refreshGeneration(id).catch(()=>{});
        return;
      }
      if(!v.canStop)throw new Error('generation_not_interruptible');
      return sendStop(id,r,g);
    }
    async function sendStop(id,r,g){
      const deletionRevision=r.messageDeletion?.revision;
      const current=()=>!closed&&!deletedIds.has(id)&&rooms.get(id)===r&&
        r.messageDeletion?.revision===deletionRevision&&r.generation?.id===g.id;
      r.stopping=g.id;r.generationOperation=(r.generationOperation||0)+1;
      r.generation={...g,status:'stopping',can_stop:false};persist(true);notify();
      try{
        const result=await request(`/app/sessions/${encodeURIComponent(id)}/generation/stop`,{generation_id:g.id});
        if(!current()||r.generation.terminal)return;
        if(result.generation?.id!==g.id)throw new Error('generation_response_invalid');
        applyGeneration(id,result);return result;
      }catch(error){
        if(current()&&!r.generation.terminal){r.generation={...r.generation,status:'stop_uncertain',can_stop:false};r.generationError=true;persist();notify();}
        throw error;
      }finally{
        if(r.stopping===g.id)r.stopping=false;
        if(current()){r.generationOperation++;notify();void refreshGeneration(id).catch(()=>{});}
      }
    }
    async function steerGeneration(id, generationId, requestId, text, revision, {confirm=false}={}){
      if(closed||id!==state.active||state.status!=='online'||(!confirm&&
          (!view(id).canSteer||room(id).generation.id!==generationId||
           (revision!==undefined&&room(id).generation.steer_revision!==revision))))
        throw new Error('generation_not_steerable');
      const result=await request(`/app/sessions/${encodeURIComponent(id)}/generation/steer`,
        {generation_id:generationId,request_id:requestId,text,...(revision===undefined?{}:{revision,...(confirm?{check_only:true}:{})})});
      if(revision!==undefined&&!closed)void refreshGeneration(id).catch(()=>{});
      if(result.ok!==true||result.api_session!==id||result.generation_id!==generationId||
         result.request_id!==requestId||result.state!=='acknowledged'||result.revision!==revision)throw new Error('generation_steer_uncertain');
      return result;
    }
    function pollGenerations(){
      for(const id of new Set([state.active,...[...rooms].filter(([,r])=>generationActive(r)).map(([id])=>id)]))void refreshGeneration(id).catch(()=>{});
    }
    function receive(m) {
      if(closed || !m || typeof m!=='object')return;
      if(m.type==='message_deleted'){
        const id=m.api_session;
        if(state.sessions.some(s=>s.id===id)&&validDeletion(m,id)&&!deletedIds.has(id)&&applyDeletion(id,m)){
          persist(true);notify();if(id===state.active)void sync(id).catch(()=>{});
        }
        return;
      }
      if(m.type==='reply_snapshot'){
        const id=m.api_session;if(typeof id!=='string'||!id||!hasGenerationControls(id)||deletedIds.has(id)||m.provider!==generationProvider(id)||m.stream_id!==m.generation_id||
          !Number.isSafeInteger(m.canonical_message_id)||m.canonical_message_id<=0||m.generation_id!==`${m.provider}-gen-${m.canonical_message_id}`||
          typeof m.text!=='string'||m.text.length>64000||typeof m.epoch!=='string'||!m.epoch||m.epoch.length>160||!Number.isSafeInteger(m.revision)||m.revision<=0)return;
        const r=room(id),key=`${m.stream_id}:reply`,previous=r.streams.get(key);
        if(stoppingTurn(r,m.generation_id))return;
        if(m.canonical_message_id<=(r.messageDeletion?.through_id??0))return;
        if(r.generation&&m.canonical_message_id<r.generation.canonical_message_id||r.generation?.id===m.generation_id&&r.generation.terminal||
          [...r.messages.values()].some(item=>item.kind==='reply'&&item.meta?.generation_id===m.generation_id)||previous?.streamEpoch===m.epoch&&previous.streamRevision>=m.revision)return;
        if(r.generation?.id!==m.generation_id){
          clearImageStop(r);
          r.generation={id:m.generation_id,canonical_message_id:m.canonical_message_id,status:'running',terminal:false,can_stop:false};
          clearPriorStreams(r,r.generation);
        }
        r.streams.set(key,{id:`stream:${key}`,from:'ai',kind:'reply',text:m.text,ts:previous?.ts||m.ts,meta:{stream_id:m.stream_id,api_session:id,generation_id:m.generation_id},
          streaming:true,incomplete:false,streamEpoch:m.epoch,streamRevision:m.revision});
        notify();return;
      }
      if(m.type==='reply_delta' || m.type==='thinking_delta') {
        if(m.type==='thinking_delta' && (m.public_summary!==true || typeof m.stream_id!=='string' ||
          (m.api_session!=null && typeof m.api_session!=='string')))return;
        const id=String(m.api_session || LEGACY);if(deletedIds.has(id))return;
        if(m.type==='reply_delta'&&hasGenerationControls(id)&&generationProvider(id)==='api'&&/^api-gen-[1-9]\d*$/.test(m.stream_id||''))return;
        const r=room(id), kind=m.type.slice(0,-6), key=`${m.stream_id}:${kind}`;
        if(!m.stream_id || typeof m.text!=='string')return;
        const generationId=/^(?:api|codex)-gen-([1-9]\d*)$/.exec(m.stream_id)?.[1];
        if(generationId&&r.generation&&(Number(generationId)<r.generation.canonical_message_id||
            r.generation.id===m.stream_id&&(r.generation.terminal||stoppingTurn(r,m.stream_id))))return;
        if(r.messageDeletion&&(!generationId||Number(generationId)<=r.messageDeletion.through_id))return;
        if(kind==='thinking' && hasGenerationControls(id) &&
          (!generationId || !positiveId(Number(generationId)) || m.stream_id!==generationProvider(id)+'-gen-'+generationId ||
            r.generation && r.generation.id!==m.stream_id))return;
        if(kind==='thinking' && r.generation?.id===m.stream_id && r.generation.terminal)return;
        if([...r.messages.values()].some(item=>(item.meta?.stream_id===m.stream_id ||
          kind==='thinking' && item.meta?.generation_id===m.stream_id) &&
          (item.kind===kind || kind==='thinking' && item.kind==='reply')))return;
        const previous=r.streams.get(key);
        // The relay emits true chunks: repeated characters must not be deduplicated.
        r.streams.set(key,{id:`stream:${key}`,from:'ai',kind,text:(previous?.text || '')+m.text,ts:previous?.ts || m.ts,
          meta:{stream_id:m.stream_id,api_session:id,...(kind==='thinking'?{public_summary:true}:{})},streaming:true,incomplete:!!previous?.incomplete});
        notify();return;
      }
      if(validMessage(m)) {
        const id=sessionOf(m),r=rooms.get(id);
        if(Number(m.id)<=(r?.messageDeletion?.through_id??0)&&!r.messages.has(Number(m.id)))return;
        if(merge(id,m)){persist();notify();}
      }
      else if(m.type==='reaction' && Number(m.id)>0) {
        for(const r of rooms.values()){const msg=r.messages.get(Number(m.id));if(msg)msg.meta={...msg.meta,reactions:m.reactions};}
        persist();notify();
      }
    }
    function markInterrupted(){for(const r of rooms.values())for(const m of r.streams.values())m.incomplete=true;}
    function stopStream(){clearTimeout(retryTimer);clearInterval(watchdog);clearInterval(generationTimer);retryTimer=watchdog=generationTimer=null;if(source){source.close();source=null;}}
    function reopen() {
      if(closed || paused)return;
      stopStream();
      const current=source=api.openStream();seenAt=now();
      generationTimer=setInterval(pollGenerations,2000);
      current.onmessage=e=>{if(current!==source)return;seenAt=now();try{receive(JSON.parse(e.data));}catch{}};
      current.addEventListener?.('ping',()=>{
        if(current!==source)return;
        seenAt=now();setStatus('online');
        if(room(state.active).error)void sync().catch(()=>{});
      });
      current.onopen=()=>{
        if(current!==source)return;
        retryCount=0;seenAt=now();setStatus('online');
        pollGenerations();
        // No Last-Event-ID replay exists on /app/stream.
        void sync().catch(()=>{});
      };
      current.onerror=()=>{
        if(current!==source)return;
        markInterrupted();stopStream();setStatus('reconnecting');
        retryTimer=setTimeout(reopen,Math.min(30000,3000*2**Math.min(retryCount++,4)));
        // A GET also discovers revoked credentials; never resend a POST.
        void sync().catch(()=>{});
      };
      watchdog=setInterval(()=>{if(now()-seenAt>45000){markInterrupted();setStatus('reconnecting');reopen();}},10000);
    }
    async function start({offline=false}={}) {
      let cleanSummaries=false;
      try {
        const cached=await storage?.load();
        if(closed)return;
        if(cached?.version===1) {
          pendingAttachmentForks=restoreAttachmentForks(cached.pendingAttachmentForks ?? cached.pendingImageForks);
          restoreContinuities(cached.chatContinuities);
          for(const id of cached.deletedIds || [])deletedIds.add(id);
          state.active=String(cached.active || '');state.sessions=Array.isArray(cached.sessions)?cached.sessions:[];
          state.versions=Array.isArray(cached.versions)?cached.versions:[];state.versionSelections=cached.versionSelections || {};
          state.removedAnswerChoices=Array.isArray(cached.removedAnswerChoices)?cached.removedAnswerChoices.filter(validRemovedChoice):[];
          for(const [id,value] of cached.rooms || []) {
            if(deletedIds.has(id))continue;
            const r=room(id);r.cursor=Number(value.cursor)||0;r.draft=String(value.draft || '');r.file=value.file || null;r.fileMissing=!!value.fileMissing;
            if(validDeletion(value.messageDeletion,id))r.messageDeletion=value.messageDeletion;
            r.loaded=!!value.loaded;r.outbox=value.outbox || null;
            r.retainedAttachments=Array.isArray(value.retainedAttachments)?value.retainedAttachments:pendingAttachments(r.outbox);
            r.continuation=restoreContinuation(value.continuation,id);
            r.continuationDraft=restoreContinuationDraft(value.continuationDraft,id);
            r.readingMode=value.readingMode===true;r.readingChosen=value.readingChosen===true;r.keepChat=value.keepChat===true;r.autoPrepare=value.autoPrepare===true;r.prepAttempt=restorePreparation(value.prepAttempt);r.autoRollover=restoreRollover(value.autoRollover);r.autoArrival=value.autoArrival===true;
            r.generation=validGeneration(value.generation)?value.generation:null;
            // A tab may have closed before its stop reached the relay. Allow
            // an explicit retry only after a fresh, stoppable status arrives.
            if(r.generation?.status==='stopping')r.generation={...r.generation,status:'stop_uncertain',can_stop:false};
            if(r.outbox?.phase==='posting')r.outbox.phase='unknown';
            if(r.outbox?.phase==='buffered')r.outbox.phase='failed';
            for(const m of value.messages || []){
              const kept=merge(id,m);
              if(m?.kind==='thinking'){
                const summary=kept && r.messages.get(Number(m.id));
                if(!summary || Object.keys(m).some(k=>!Object.hasOwn(summary,k)) ||
                  Object.keys(m.meta).some(k=>!Object.hasOwn(summary.meta,k)))cleanSummaries=true;
              }
            }
          }
          notify();
        }
      }catch {state.storageError=true;notify();}
      try {
        const journal=storage?.readJournal?.();
        if(journal?.version===1 && Array.isArray(journal.rooms)) {
          if(Object.hasOwn(journal,'chatContinuities'))restoreContinuities(journal.chatContinuities);
          for(const id of journal.deletedIds || []){deletedIds.add(id);rooms.delete(id);}
          state.sessions=state.sessions.filter(s=>!deletedIds.has(s.id));
          if(deletedIds.has(LEGACY))state.legacyAvailable=false;
          pendingAttachmentForks=restoreAttachmentForks(journal.pendingAttachmentForks ?? journal.pendingImageForks);
          state.active=String(journal.active || state.active);
          for(const [id,value] of journal.rooms) {
            if(deletedIds.has(id))continue;
            const r=room(id);r.draft=String(value.draft || '');
            if(validDeletion(value.messageDeletion,id))applyDeletion(id,value.messageDeletion);
            // A synchronous journal may contain a newer cleared/pending receipt.
            if(Object.hasOwn(value,'continuation'))r.continuation=restoreContinuation(value.continuation,id);
            if(Object.hasOwn(value,'continuationDraft'))r.continuationDraft=restoreContinuationDraft(value.continuationDraft,id);
            if(Object.hasOwn(value,'readingMode'))r.readingMode=value.readingMode===true;if(Object.hasOwn(value,'readingChosen'))r.readingChosen=value.readingChosen===true;if(Object.hasOwn(value,'keepChat'))r.keepChat=value.keepChat===true;if(Object.hasOwn(value,'autoPrepare'))r.autoPrepare=value.autoPrepare===true;if(Object.hasOwn(value,'prepAttempt'))r.prepAttempt=restorePreparation(value.prepAttempt);if(Object.hasOwn(value,'autoRollover'))r.autoRollover=restoreRollover(value.autoRollover);if(Object.hasOwn(value,'autoArrival'))r.autoArrival=value.autoArrival===true;
            r.fileMissing=!!value.fileMissing || (!!value.fileTag && fileTag(r.file)!==value.fileTag);
            if(!value.fileTag || r.fileMissing)r.file=null;
            const pending=value.outbox, binary=r.outbox?.file;
            r.outbox=pending ? {...pending,phase:pending.phase==='posting'?'unknown':pending.phase==='buffered'?'failed':pending.phase,
              file:pending.fileTag && fileTag(binary)===pending.fileTag ? binary : null,
              fileMissing:!!pending.fileMissing || (!!pending.fileTag && fileTag(binary)!==pending.fileTag)} : null;
            r.retainedAttachments=Array.isArray(value.retainedAttachments)?value.retainedAttachments:pendingAttachments(r.outbox);
          }
          if(journal.deletedIds?.length && !cleanSummaries)persist(true);
          notify();
        }
      } catch {state.storageError=true;notify();}
      if(closed)return;
      // Preserve newer drafts and receipt state before replacing an old cache.
      if(cleanSummaries && !state.storageError)await persist(true);
      if(closed)return;
      state.cacheRestored=state.sessions.some(s=>{
        const r=rooms.get(s.id);return r?.loaded||!!r?.messageDeletion;
      }) || !!rooms.get(LEGACY)?.loaded;
      try{await reloadPending();}catch{state.storageError=true;notify();}
      if(closed)return;
      if(offline){paused=true;setStatus('offline');if(!state.cacheRestored)throw new Error('offline_cache_missing');return;}
      try {await refreshCapabilities();await refreshSessions();state.active=selectedVersion(conversationOf());}
      catch(error){
        if(!closed){paused=true;setStatus('offline',error.message);}
        if(state.cacheRestored && error.status!==401 && !closed)return;
        // navigator.onLine can remain true with no usable route to the relay.
        // A failed transport still needs the same explicit empty-cache result.
        if(!closed && !state.cacheRestored && ['TypeError','AbortError'].includes(error.name))throw new Error('offline_cache_missing');
        throw error;
      }
      if(closed)return;
      restoreImageStops();reopen();await sync();
    }
    async function select(id,{exact=false}={}) {
      if(closed)return;
      if(!exact)id=selectedVersion(id);
      if(id!==LEGACY && !state.sessions.some(s=>s.id===id))throw new Error('session_missing');
      if(id!==state.active)void flushBurst(state.active);
      // Explicit session_id on send means switching view needs no global-active mutation.
      navigationRevision++;state.active=id;persist();notify();await sync(id);
    }
    async function createSession(provider,title='新的日常') {
      if(creating || closed)throw new Error('session_busy');
      if(!canCreate(provider))throw new Error('provider_unavailable');
      creating=true;
      try {
        const data=await request('/app/sessions',{provider,title,activate:false});
        if(closed)return;
        if(providerOf(data.created)!==provider)throw new Error('invalid_sessions');
        await refreshSessions();await select(data.created.id);return data.created;
      } finally {creating=false;}
    }
    async function captureContinuationContext(sourceId){
      const source=state.sessions.find(row=>row.id===sourceId),provider=providerOf(source);
      if(closed||creating||!['api','codex'].includes(provider)||conversationOf(sourceId)!==sourceId||room(sourceId).continuation)throw Error('continuation_context_source_unavailable');
      try{const value=await jsonRequest(`/app/sessions/${encodeURIComponent(sourceId)}/context`);if(closed||!state.sessions.some(s=>s.id===sourceId&&providerOf(s)===provider)||room(sourceId).continuation)throw Error('changed');return contextCopy.capture(value,sourceId);}
      catch{throw Error('continuation_context_source_unavailable');}
    }
    async function createContinuation(sourceId,text,sourceVersionId,requestId,{contextSnapshot,automatic}={}) {
      if(creating||closed)throw new Error('session_busy');
      const source=state.sessions.find(row=>row.id===sourceId),provider=providerOf(source);
      if(!source||!canCreate(provider))throw new Error('provider_unavailable');
      if(room(sourceId).continuation)throw new Error('continuation_pending');
      if(sourceVersionId!==selectedVersion(sourceId))throw new Error('continuation_selection_changed');
      if(room(sourceId).continuationDraft?.context_copy_unavailable||room(sourceId).continuationDraft?.context_copy_requested===true&&contextSnapshot===undefined)throw Error('continuation_context_source_unavailable');
      const attempt={request_id:requestId,source_version_id:sourceVersionId,text,provider,reading_mode:readingMode(sourceId)||keepChat(sourceId),keep_chat:keepChat(sourceId)};
      if(contextSnapshot!==undefined){if(!contextCopy.validSnapshot(contextSnapshot)||contextSnapshot.source_root_id!==sourceId)throw Error('continuation_context_source_unavailable');attempt.context_snapshot=structuredClone(contextSnapshot);}
      if(automatic){if(automatic.approval!==room(sourceId).autoRollover||!automatic.current()||requestId!==automatic.approval.request_id)throw Error('rollover_changed');attempt.auto_rollover=true;attempt.keep_chat=true;attempt.reading_mode=true;}
      if(!validContinuation(attempt))throw new Error('continuation_invalid');
      creating=true;
      try{
        if(attempt.keep_chat){await refreshContinuities();const saved=savedGroup(sourceId),g=continuityInfo(sourceId);if(!continuitySpecs||state.continuityError||saved&&(!g||g.target_id!==sourceId||g.path.length>=continuousChat.MAX_EDGES)||!saved&&continuitySpecs.length>=continuousChat.MAX_GROUPS)throw Error('continuation_source_unavailable');}
        if(attempt.reading_mode){
          try{if(automatic)await automatic.sourceCheck();else{await sync(sourceVersionId);if(hasGenerationControls(sourceVersionId))await refreshGeneration(sourceVersionId);}}catch(error){if(automatic)throw error;throw Error('continuation_source_unavailable');}
          if(closed)return;if(sourceVersionId!==selectedVersion(sourceId)||providerOf(state.sessions.find(s=>s.id===sourceId))!==provider)throw Error('continuation_selection_changed');
          const current=room(sourceVersionId),last=[...current.messages.values()].filter(m=>m.kind!=='thinking').sort((a,b)=>a.id-b.id).at(-1);
          if(current.error||!current.loaded||current.outbox||current.streams.size||generationActive(current)||hasGenerationControls(sourceVersionId)&&(!current.generationChecked||current.generationError)||last?.from==='human'&&!current.generation?.terminal)throw Error('continuation_source_busy');
        }
        if(automatic){await automatic.check();if(!await storage.reserveRollover(sourceId,automatic.approval,attempt)){await restoreRolloverReceipt(sourceId);throw Error('rollover_claimed');}room(sourceId).rollClaimed=true;room(sourceId).continuation=attempt;if(!automatic.current())throw Error('rollover_changed');}
        else{room(sourceId).continuation=attempt;if(typeof storage?.save!=='function')throw new Error('continuation_storage');await persist(true);
        if(closed)return;if(state.storageError)throw new Error('continuation_storage');}
        const data=await request(`/app/sessions/${encodeURIComponent(sourceId)}/continuation`,{request_id:requestId,source_version_id:sourceVersionId,text});
        return await finishContinuation(sourceId,attempt,data,automatic);
      }finally{creating=false;}
    }
    function pendingContinuation(sourceId){const value=rooms.get(sourceId)?.continuation;return value?structuredClone(value):null;}
    function continuationDraft(sourceId){
      const value=rooms.get(sourceId)?.continuationDraft;
      if(!value)return null;
      return value.unavailable||value.provider!==providerOf(state.sessions.find(s=>s.id===sourceId))?{unavailable:true}:structuredClone(value);
    }
    async function saveContinuationDraft(sourceId,value,{defer=false}={}){
      const source=state.sessions.find(s=>s.id===sourceId);
      if(closed||!source||deletedIds.has(sourceId))throw new Error('continuation_missing');
      const r=room(sourceId);if(r.continuation)throw new Error('continuation_pending');
      if(r.continuationDraft?.creation_unknown&&value!==null)throw new Error('continuation_pending');
      const saved=value===null?null:{...value,provider:providerOf(source)};
      if(saved!==null&&(!validContinuationDraft(saved)||!validCopyDraft(saved,sourceId)))throw new Error('continuation_invalid');
      if(typeof storage?.save!=='function')throw new Error('continuation_storage');
      if(JSON.stringify(r.continuationDraft)!==JSON.stringify(saved))r.autoRollover=null;
      r.continuationDraft=saved===null?null:structuredClone(saved);
      if(defer){persist();if(state.storageError)throw new Error('continuation_storage');return;}
      await persist(true);
      if(closed)throw new Error('continuation_changed');
      if(state.storageError)throw new Error('continuation_storage');
    }
    async function reconcileContinuation(sourceId,{skipContext=false}={}){
      if(creating||closed)throw new Error('session_busy');
      const attempt=rooms.get(sourceId)?.continuation,source=state.sessions.find(row=>row.id===sourceId);
      if(!validContinuation(attempt)||!validCopy(attempt)||attempt.context_snapshot&&attempt.context_snapshot.source_root_id!==sourceId||!source||providerOf(source)!==attempt.provider)throw new Error('continuation_missing');
      creating=true;
      try{
        if(skipContext){if(!attempt.context_snapshot)throw Error('continuation_missing');attempt.context_copy_skipped=true;await persist(true);if(closed||state.storageError)throw Error('continuation_storage');}
        const {request_id,source_version_id,text}=attempt;
        const data=await request(`/app/sessions/${encodeURIComponent(sourceId)}/continuation/reconcile`,{request_id,source_version_id,text});
        return await finishContinuation(sourceId,attempt,data);
      }finally{creating=false;}
    }
    async function finishContinuation(sourceId,attempt,data,autoGuard){
      if(closed)return;
      const expected=attempt.provider+'-continuation-'+attempt.request_id.replaceAll('-','').toLowerCase();
      if(data.ok!==true||data.contract_version!==1||data.api_session!==sourceId||data.registered!==true||providerOf(data.created)!==attempt.provider||data.created.id!==expected)throw new Error('invalid_sessions');
      await refreshSessions();if(closed)return;
      const row=state.sessions.find(s=>s.id===data.created.id);
      if(!row||providerOf(row)!==attempt.provider||rooms.get(sourceId)?.continuation!==attempt)throw new Error('continuation_changed');
      await sync(row.id);if(closed)return;
      if(hasGenerationControls(row.id))await refreshGeneration(row.id);if(closed)return;
      const target=room(row.id);
      const pristine=()=>{if(autoGuard&&!autoGuard.current())throw Error('rollover_changed');if(closed||rooms.get(sourceId)?.continuation!==attempt||!state.sessions.some(s=>s.id===row.id&&providerOf(s)===attempt.provider))throw Error('continuation_changed');
        if(!target.loaded||target.error||target.outbox||target.file||target.fileMissing||target.retainedAttachments.length||target.streams.size||generationActive(target)||hasGenerationControls(row.id)&&(!target.generationChecked||target.generationError)||target.messages.size||target.draft&&target.draft!==attempt.text)throw Error('continuation_target_used');};pristine();
      if(attempt.context_snapshot&&!attempt.context_copy_skipped){
        await contextCopy.ensure(attempt.context_snapshot,row.id,{read:id=>jsonRequest(`/app/sessions/${encodeURIComponent(id)}/context`),
          patch:(id,body)=>jsonRequest(`/app/sessions/${encodeURIComponent(id)}/context`,{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}),started:attempt.context_copy_started===true,check:pristine,
          beforeWrite:async()=>{await sync(row.id);if(hasGenerationControls(row.id))await refreshGeneration(row.id);pristine();attempt.context_copy_started=true;await persist(true);if(closed||state.storageError)throw Error('continuation_storage');pristine();}});
        await sync(row.id);if(hasGenerationControls(row.id))await refreshGeneration(row.id);pristine();
      }
      const groupSpecs=attempt.keep_chat?await continuationGroup(sourceId,attempt,row.id):continuitySpecs;pristine();
      const oldSpecs=continuitySpecs,oldVerified=verifiedContinuities,previousKeep=target.keepChat,oldApproval=room(sourceId).autoRollover,oldArrival=target.autoArrival;
      const editor=room(sourceId).continuationDraft,previousReading=target.readingMode;
      if(attempt.keep_chat){continuitySpecs=groupSpecs;verifiedContinuities=structuredClone(groupSpecs);continuityRevision++;target.keepChat=true;}
      if(!target.readingChosen)target.readingMode=attempt.reading_mode===true;target.draft=attempt.text;target.autoArrival=attempt.auto_rollover===true;room(sourceId).autoRollover=null;room(sourceId).continuation=null;room(sourceId).continuationDraft=null;
      await persist(true);
      if(state.storageError){continuitySpecs=oldSpecs;verifiedContinuities=oldVerified;continuityRevision++;target.keepChat=previousKeep;target.autoArrival=oldArrival;room(sourceId).autoRollover=oldApproval;target.readingMode=previousReading;room(sourceId).continuation=attempt;room(sourceId).continuationDraft=editor;throw new Error('continuation_storage');}
      if(closed)return;if(!autoGuard||autoGuard.scope())await select(row.id,{exact:true});return row;
    }
    async function selectRelated(rootId,versionId,provider,{isCurrent=()=>true}={}){
      if(closed||creating||deleting.size||renaming.size||state.status!=='online')throw new Error('related_unavailable');
      const initial=state.active,navigation=navigationRevision;
      const check=()=>{if(closed||!isCurrent()||state.active!==initial||navigationRevision!==navigation)throw new Error('related_changed');};
      await refreshSessions();check();
      const id=versionId??selectedVersion(rootId),root=state.sessions.find(s=>s.id===rootId),row=state.sessions.find(s=>s.id===id);
      if(!root||!row||!['api','codex'].includes(provider)||root.provider!==provider||row.provider!==provider||conversationOf(rootId)!==rootId||conversationOf(id)!==rootId)throw new Error('related_missing');
      await persist(true);check();if(state.storageError)throw new Error('related_storage');
      const previous=selectedVersion(rootId);navigationRevision++;state.active=id;
      if(state.versions.some(e=>e.root_id===rootId)){
        state.versionSelections[rootId]=id;
        if(previous!==id)void writeSelection(rootId,id).catch(()=>{if(!closed&&state.versionSelections[rootId]===id){room(id).error='version_selection_unsaved';notify();}});
      }
      persist();notify();void sync(id).catch(()=>{});return id;
    }
    async function openReference(reference,{isCurrent=()=>true,verify=null}={}){
      if(closed||creating||deleting.size||renaming.size)throw new Error('reference_busy');
      const {sessionId,conversationId,messageId}=reference||{};
      if(typeof sessionId!=='string'||typeof conversationId!=='string'||!Number.isSafeInteger(messageId)||messageId<=0)throw new Error('reference_invalid');
      const initial=state.active,navigation=navigationRevision;creating=true;notify();
      try{
        const check=()=>{if(closed||!isCurrent()||navigation!==navigationRevision||state.active!==initial)throw new Error('reference_changed');};
        const available=()=>!(sessionId===LEGACY?!state.legacyAvailable:!state.sessions.some(s=>s.id===sessionId))&&conversationOf(sessionId)===conversationId;
        let message=rooms.get(sessionId)?.messages.get(messageId);
        // Completed cached messages can be shown without a list, version or
        // history round trip. Missing sources still verify against the relay.
        if((!message||!available())&&state.status==='online'){await refreshSessions();check();}
        check();if(!available())throw new Error('reference_missing');
        const current=room(state.active),target=room(sessionId);
        if(current.outbox||current.streams.size||generationActive(current)||target.outbox||target.streams.size||generationActive(target))throw new Error('reference_busy');
        if(!message&&state.status==='online'){await sync(sessionId);check();message=room(sessionId).messages.get(messageId);}
        if(!message)throw new Error(state.status==='online'?'reference_missing':'reference_offline');
        // Verify the pinned content before changing the active or persisted version.
        if(verify&&(!await verify(message)||target.messages.get(messageId)!==message))throw new Error('reference_changed');
        check();if(!available())throw new Error('reference_missing');
        if(current.outbox||current.streams.size||generationActive(current)||target.outbox||target.streams.size||generationActive(target))throw new Error('reference_busy');
        const previous=selectedVersion(conversationId);
        navigationRevision++;state.active=sessionId;
        if(state.versions.some(e=>e.root_id===conversationId)){
          state.versionSelections[conversationId]=sessionId;
          if(state.status==='online'&&previous!==sessionId)void writeSelection(conversationId,sessionId).catch(()=>{
            if(!closed&&state.versionSelections[conversationId]===sessionId&&!deletedIds.has(sessionId)){target.error='version_selection_unsaved';notify();}
          });
        }
        persist();notify();
        if(state.status==='online')void sync(sessionId).catch(()=>{});
        return message;
      }finally{creating=false;notify();}
    }
    async function switchProvider(provider) {
      if(activeProvider()===provider)return state.active;
      await refreshSessions();await refreshCapabilities();
      const reusable=visibleSessions().find(s=>providerOf(s)===provider && !(provider==='codex' && s.delete_allowed===true));
      if(reusable){await select(reusable.id);return reusable.id;}
      const created=await createSession(provider);return created?.id;
    }
    function pendingEdit(messageId){
      return pendingAttachmentForks.findLast(a=>a.mode==='edit'&&a.source===state.active&&
        (a.provider||'codex')===activeProvider()&&a.messageId===messageId);
    }
    // The version receipt, not a second (possibly older) session listing, identifies
    // the only branch allowed to receive this edit. A GET can confirm a lost
    // receipt. It must never cause a second fork or a retry of /app/send.
    function matchesEdit(edge,attempt,root){
      return edge?.mode==='edit'&&edge.root_id===root&&edge.parent_id===attempt.source&&
        edge.version_id===attachmentForkId(attempt)&&edge.message_id===attempt.messageId&&
        positiveId(edge.prompt_key)&&edge.prompt_key===edge.point_key;
    }
    function acceptEdit(created,edge,attempt,root){
      const id=attachmentForkId(attempt);
      if(!matchesEdit(edge,attempt,root)||created?.id!==id||created.provider!==attempt.provider||
        deletedIds.has(id)||!state.sessions.some(s=>s.id===root&&s.provider===attempt.provider))
        throw Error('fork_contract_mismatch');
      sessionRevision++;selectionRevision++;
      state.sessions=[...state.sessions.filter(s=>s.id!==id),created];
      state.versions=[...state.versions.filter(e=>e.version_id!==id),edge];
      state.versionSelections[root]=id;
      const target=room(id);
      if(!target.outbox&&!target.file&&!target.fileMissing&&(!target.draft||target.draft===attempt.text)){
        target.draft=attempt.text;
        target.retainedAttachments=attempt.attachments;
      }
      pendingAttachmentForks=pendingAttachmentForks.filter(a=>a!==attempt);
      persist(true);
    }
    async function confirmEdit(path,body,attempt,root){
      const id=attachmentForkId(attempt),source=attempt.source;
      const current=()=>!closed&&!paused&&state.active===source&&conversationOf()===root;
      if(selectionWrites.has(root))await selectionWrites.get(root);
      if(!current())throw Error('fork_selection_changed');
      let result;
      try{result=await request(path,body);}
      catch(error){
        if(!current()||error.status>=400&&error.status<500)throw error;
        try{await refreshSessions();}catch{throw error;}
        const edge=state.versions.find(e=>e.version_id===id);
        const created=state.sessions.find(s=>s.id===id);
        if(!current()||!created||selectedVersion(root)!==id||!matchesEdit(edge,attempt,root))throw error;
        result={ok:true,created,version:edge};
      }
      if(!current())throw Error('fork_selection_changed');
      if(result?.ok!==true)throw Error('fork_contract_mismatch');
      acceptEdit(result.created,result.version,attempt,root);
      return result;
    }
    async function forkSession(messageId,mode,requestId,{version=false,versionDraft=null}={}) {
      if(closed || state.status!=='online')throw new Error('fork_offline');
      const source=state.active,provider=activeProvider();
      if(!state.capabilities?.web_sessions?.providers?.[activeProvider()]?.[version?'message_versions':'message_fork'])throw new Error('fork_unavailable');
      if(creating || deleting.size || renaming.size || room(source).outbox || generationActive(room(source)))throw new Error('session_busy');
      const message=room(source).messages.get(messageId);
      const questionBranch=!version&&mode==='branch'&&provider==='codex'&&message?.from==='human';
      const attachments=questionBranch?message.meta?.attachments:versionDraft?.attachments;
      const saveVersion=version&&versionDraft&&(mode==='edit'||attachments?.length);
      const features=state.capabilities.web_sessions.providers[provider];
      const recording=isRecording(attachments);
      if(recording&&!canReuseRecording(source))throw Error('voice_versions_unavailable');
      if(attachments?.length&&!recording&&(!canAttachImage(source)||!isImageList(attachments)||
          (questionBranch?(!features.image_branch_draft||message.kind!=='user'):!version||!features.message_image_versions)))
        throw Error('fork_attachment_resend_unavailable');
      let attempt;
      creating=true;notify();
      try {
        const body={message_id:messageId,mode,request_id:requestId};
        if(attachments?.length||saveVersion){
          attempt=pendingAttachmentForks.find(a=>a.source===source&&a.messageId===messageId&&
            (a.mode||'branch')===mode&&(!version||a.requestId===requestId));
          const newRequest=!attempt;
          if(newRequest){
            if(!validSendId(requestId))throw Error('invalid_fork_request');
            const text=version?versionDraft.text:transcriptOf(message);
            attempt={requestId,source,messageId,mode,provider,text,attachments};
          }else if(saveVersion){
            // A second explicit save can change the text while the same
            // version request is unresolved. Never post a second version ID.
            attempt.text=versionDraft.text;
          }
          if(questionBranch){
            const key=recording?'voice_draft':'image_draft';
            const sourceText=recording?message.text:attempt.text;
            if(recording&&transcriptOf(message)!==attempt.text)throw Error('fork_draft_changed');
            body[key]={text_sha256:await hashText(sourceText),attachments:attempt.attachments};
          }
          if(closed||state.active!==source)throw Error('fork_selection_changed');
          if(newRequest&&!state.sessions.some(s=>s.id===attachmentForkId(attempt)))pendingAttachmentForks=[...pendingAttachmentForks,attempt];
          await saveReceipt('fork_draft_storage');
          if(closed||state.active!==source){
            if(newRequest&&!closed){pendingAttachmentForks=pendingAttachmentForks.filter(a=>a!==attempt);persist(true);}
            throw Error('fork_selection_changed');
          }
          body.request_id=attempt.requestId;
        }
        const path=`/app/sessions/${encodeURIComponent(source)}/${version?'versions':'fork'}`;
        const editing=version&&mode==='edit'&&attempt;
        const result=editing?await confirmEdit(path,body,attempt,conversationOf(source)):await request(path,body);
        if(closed)throw new Error('fork_closed');
        if(result.ok!==true || result.created?.provider!==provider || result.created.id===source || (result.draft!==undefined&&typeof result.draft!=='string'))throw new Error('fork_contract_mismatch');
        if(attempt&&(result.created.id!==attachmentForkId(attempt)||
            (questionBranch&&!sameAttachments(result.draft_attachments,attempt.attachments))))throw Error('fork_contract_mismatch');
        if(!editing)await refreshSessions();
        if(version && !state.versions.some(e=>e.version_id===result.created.id && e.root_id===conversationOf(source)))throw new Error('invalid_versions');
        // Do not redirect a user who has selected another session meanwhile.
        if(state.active!==source)throw new Error('fork_selection_changed');
        await select(result.created.id,{exact:true});
        // Editing/regenerating sends immediately after this method returns.
        // Wait for the new context's status before enabling that explicit send.
        await refreshGeneration(result.created.id);
        if(closed)throw new Error('fork_closed');
        if(editing){
          const target=room(result.created.id);
          if(target.outbox||target.file||target.fileMissing||target.draft!==attempt.text||
             !sameAttachments(target.retainedAttachments,attempt.attachments)||target.generation||
             [...target.messages.values()].some(m=>m.kind!=='thinking'&&!m.meta?.version_copy))
            throw Error('edit_target_changed');
        }
        if(!attempt&&typeof result.draft==='string'&&!room(result.created.id).draft)draft(result.draft,null,result.created.id);
        if(state.active!==result.created.id)throw new Error('fork_selection_changed');
        return result.created;
      }catch(error){
        if(!closed&&attempt&&(error.message==='fork_draft_storage'||(error.status>=400&&error.status<500&&error.message!=='codex_fork_result_unknown'))){
          pendingAttachmentForks=pendingAttachmentForks.filter(a=>a!==attempt);persist(true);
        }
        throw error;
      }finally{creating=false;notify();}
    }
    function canRewrite(){
      const provider=state.capabilities?.web_sessions?.providers?.[activeProvider()];
      return provider?.message_rewrite===true&&provider.message_versions===true;
    }
    function idleForMessageAction(id){
      const r=room(id);
      return !closed&&state.status==='online'&&
        r.loaded&&!r.error&&!creating&&!deleting.size&&!renaming.size&&!r.outbox&&!r.queueBusy&&!r.streams.size&&!generationActive(r)&&
        (!hasGenerationControls(id)||r.generationChecked&&!r.generationError);
    }
    function canDeleteMessage(id=state.active){
      return idleForMessageAction(id)&&state.capabilities?.web_sessions?.providers?.[generationProvider(id)]?.message_delete===true;
    }
    function messageDeletePath(id,mid){return `/app/sessions/${encodeURIComponent(id)}/messages/${mid}`;}
    async function messageDeletePlan(mid){
      const id=state.active;
      if(!canDeleteMessage(id)||!positiveId(mid)||!['user','voice','reply'].includes(room(id).messages.get(mid)?.kind))throw Error('message_delete_unavailable');
      const plan=await request(`${messageDeletePath(id,mid)}/delete-plan`);
      if(plan.ok!==true||plan.api_session!==id||plan.message_id!==mid||typeof plan.plan!=='string'||!/^[a-f0-9]{64}$/.test(plan.plan)||
        ![plan.following,plan.answer_alternatives].every(n=>Number.isSafeInteger(n)&&n>=0))throw Error('message_delete_invalid');
      return plan;
    }
    async function deleteMessage(plan,requestId){
      const id=state.active,mid=plan.message_id;
      if(plan.api_session!==id||!positiveId(mid)||!validSendId(requestId)||!canDeleteMessage(id))throw Error('message_delete_changed');
      creating=true;notify();
      try{
        const result=await request(`${messageDeletePath(id,mid)}/delete`,{request_id:requestId,plan:plan.plan});
        if(closed)return;
        if(result.ok!==true||result.api_session!==id||result.message_id!==mid||result.request_id!==requestId||
          !Array.isArray(result.changes)||!result.changes.some(c=>c?.api_session===id)||result.changes.length>64||
          result.changes.some(c=>typeof c?.api_session!=='string'||!c.api_session||!validDeletion(c,c.api_session)))throw Error('message_delete_unconfirmed');
        for(const change of result.changes){if(!deletedIds.has(change.api_session))applyDeletion(change.api_session,change);}
        persist(true);notify();
        await sync(id).catch(()=>{});
      }catch(error){if(!closed)void sync(id).catch(()=>{});throw error;}
      finally{creating=false;notify();}
    }
    async function rewriteReply(body,{save=false}={}){
      const source=state.active,r=room(source),root=conversationOf(source),provider=activeProvider();
      if(closed||state.status!=='online'||!canRewrite())throw new Error('rewrite_unavailable');
      if(creating||deleting.size||renaming.size||r.outbox||r.streams.size||generationActive(r))throw new Error('session_busy');
      if(r.messages.get(body.message_id)?.kind!=='reply')throw new Error('rewrite_source_not_found');
      const path=`/app/sessions/${encodeURIComponent(source)}/rewrite/${save?'versions':'preview'}`;
      if(!save){
        const result=await request(path,body);
        if(result.ok!==true||result.request_id!==body.request_id||typeof result.replacement!=='string'||!result.replacement.trim())throw new Error('rewrite_generation_failed');
        return result.replacement;
      }
      creating=true;notify();
      try{
        const result=await request(path,body),id=provider+'-fork-'+body.request_id.replaceAll('-','');
        if(result.ok!==true||result.created?.id!==id||result.created.provider!==provider||result.version?.version_id!==id||
           result.version.parent_id!==source||result.version.root_id!==root||result.version.message_id!==body.message_id||
           result.version.mode!=='regenerate')throw new Error('rewrite_save_unconfirmed');
        await refreshSessions();
        if(closed||state.active!==source||!state.versions.some(v=>v.version_id===id&&v.root_id===root))throw new Error('rewrite_save_unconfirmed');
        return id;
      }finally{creating=false;notify();}
    }
    async function renameSession(id,value) {
      id=conversationOf(id);
      const title=typeof value==='string' ? value.trim() : '';
      if(!title || [...title].length>120)throw new Error('title_invalid');
      if(closed || state.status!=='online')throw new Error('rename_offline');
      const target=state.sessions.find(s=>s.id===id);
      if(!target || id===LEGACY || deletedIds.has(id))throw new Error('session_missing');
      if(renaming.size || deleting.size)throw new Error('session_busy');
      if(title===target.title)return target;
      renaming.add(id);sessionRevision++;notify();
      try {
        const data=await request(`/app/sessions/${encodeURIComponent(id)}`,{title},'PATCH');
        if(closed || deletedIds.has(id))throw new Error('session_missing');
        const updated=data.sessions?.find(s=>s.id===id);
        if(!updated || updated.provider!==target.provider || updated.title!==title)throw new Error('rename_contract_mismatch');
        // Update only this title. A late PATCH cannot change selection, provider,
        // permission flags or other sessions after a concurrent list refresh.
        state.sessions=state.sessions.map(s=>s.id===id?{...s,title:updated.title}:s);
        await persist(true);return updated;
      }finally{renaming.delete(id);sessionRevision++;notify();}
    }
    async function deleteSession(id) {
      id=conversationOf(id);
      if(closed || state.status!=='online')throw new Error('delete_offline');
      if(deleting.size || renaming.size || room(id).outbox?.phase==='posting')throw new Error('session_busy');
      const provider=id===LEGACY ? null : providerOf(state.sessions.find(s=>s.id===id));
      if(provider==='invalid')throw new Error('session_missing');
      deleting.add(id);notify();let retired=false,attempted=false;
      try {
        await refreshSessions();
        if(closed)throw new Error('delete_closed');
        let target=state.sessions.find(s=>s.id===id);
        if(id!==LEGACY && (!target || providerOf(target)!==provider))throw new Error('session_missing');
        const members=state.versions.filter(e=>e.root_id===id).map(e=>e.version_id),group=members.length>0;
        if([id,...members].some(sid=>room(sid).pending.length || room(sid).queueBusy || room(sid).outbox || room(sid).streams.size || generationActive(room(sid))))throw new Error('session_busy');
        if(provider==='codex' && !group && target.delete_allowed!==true) {
          const result=await request(`/app/sessions/${encodeURIComponent(id)}/retire`,{});
          const row=result.retired;
          if(result.ok!==true || row?.id!==id || row.provider!=='codex' || row.status!=='retired' || row.delete_allowed!==true)throw new Error('web_session_retire_unavailable');
          retired=true;await refreshSessions();target=state.sessions.find(s=>s.id===id);
        }
        if(closed)throw new Error('delete_closed');
        if(id===LEGACY ? !state.legacyDeleteAllowed : !target || target.provider!==provider || (!group && target.delete_allowed!==true))throw new Error('web_session_delete_forbidden');
        attempted=true;
        const data=await jsonRequest(`/app/${group?'conversations':'sessions'}/${encodeURIComponent(id)}`,{method:'DELETE'}), deleted=data.deleted;
        if(closed)throw new Error('delete_closed');
        if(deleted?.id!==id || deleted.content_deleted!==true || deleted.memory_deleted!==false ||
          (id===LEGACY ? deleted.scope!=='legacy' || deleted.provider!=null : deleted.scope!=='session' || deleted.provider!==provider) ||
          !Array.isArray(data.sessions) || data.sessions.some(s=>!s?.id || providerOf(s)==='invalid' || s.id===id) ||
          typeof data.active_session!=='string' || typeof data.legacy_available!=='boolean' || typeof data.legacy_delete_allowed!=='boolean')throw new Error('session_delete_contract_mismatch');
        const removed=group?data.deleted_ids:[id];
        if(!Array.isArray(removed) || !removed.includes(id) || members.some(sid=>!removed.includes(sid)) || removed.some(sid=>sid!==id&&!members.includes(sid)) || data.sessions.some(s=>removed.includes(s.id)))throw new Error('session_delete_contract_mismatch');
        sessionRevision++;for(const sid of removed){clearImageStop(rooms.get(sid));deletedIds.add(sid);rooms.delete(sid);}state.versions=state.versions.filter(e=>e.root_id!==id);delete state.versionSelections[id];applySessions(data);await persist(true);
        await sync().catch(()=>{});return deleted;
      }catch(error){error.deletionUncertain=attempted;error.retired=retired;throw error;}
      finally {deleting.delete(id);notify();}
    }
    function canCreate(provider){return state.capabilities?.web_sessions?.providers?.[provider]?.create===true;}
    function activeProvider(){return providerOf(state.sessions.find(s=>s.id===state.active));}
    function canAttachImage(id=state.active){const s=state.sessions.find(s=>s.id===id);return providerOf(s)==='api'||providerOf(s)==='codex'&&s.delete_allowed!==true&&state.capabilities?.web_sessions?.providers?.codex?.image_input===true;}
    function canReuseRecording(id){
      const session=state.sessions.find(s=>s.id===id);
      return session?.provider==='codex'&&session.delete_allowed!==true&&
        state.capabilities?.web_sessions?.providers?.codex?.message_voice_versions===true;
    }
    function view(id=state.active) {
      const r=room(id), session=state.sessions.find(s=>s.id===id) || {id:LEGACY,title:'旧主线记录',provider:'invalid'};
      const messages=[...r.messages.values()].sort((a,b)=>a.id-b.id),retry=r.messageDeletion?.regenerate;
      const tip=messages.findLast(m=>['user','voice','reply'].includes(m.kind)),g=r.generation;
      const stopped=session.provider==='api'&&hasGenerationControls(id)&&g?.terminal&&g.status==='interrupted'&&
        g.assistant_message_id===null&&tip?.kind==='user'&&tip.from==='human'&&tip.id===g.canonical_message_id&&
        state.capabilities.web_sessions.providers.api.message_versions===true;
      const collecting=r.outbox?.phase==='buffered';
      const onlineReady=!closed && !creating && !deleting.has(conversationOf(id)) && !deletedIds.has(id) && state.status==='online' && r.loaded && !r.error && (!r.outbox||collecting) && !r.reconciling && providerOf(session)!=='invalid' && !(session.provider==='codex' && session.delete_allowed===true)&&(!hasGenerationControls(id)||r.generationChecked&&!r.generationError&&!generationActive(r));
      const waiting=!!g&&!g.terminal&&r.stopWhenReady===g.id;
      const interruptible=hasGenerationControls(id)&&generationActive(r)&&!waiting&&r.stopping!==g.id&&
        state.status==='online'&&!r.generationError;
      return {...r,collecting,messages:messages.concat([...r.streams.values()]),canDeleteMessage:canDeleteMessage(id),
        generation:waiting?{...g,status:'stopping',can_stop:false}:g,waitingToStop:waiting,
        stoppedPrompt:stopped&&idleForMessageAction(id)?tip.id:null,
        regenerate:retry&&tip?.id===retry.prompt_id?retry:null,
        canReuseRecording:canReuseRecording(id),canAttachImage:canAttachImage(id),generationActive:hasGenerationControls(id)&&generationActive(r),canStop:interruptible&&g.can_stop,
        canWaitToStop:interruptible&&!g.can_stop&&session.provider==='codex'&&['starting','running'].includes(g.status)&&
          isTurnImage(r,g.canonical_message_id),
        canSteer:state.capabilities?.web_sessions?.providers?.[session.provider]?.steer===true&&
          state.status==='online'&&!r.generationError&&!r.stopping&&!waiting&&r.generation?.status==='running'&&
          (session.provider==='api'?r.generation.can_steer===true&&Number.isSafeInteger(r.generation.steer_revision):r.generation.can_stop===true),
        session:{...session,id:conversationOf(id),title:state.sessions.find(s=>s.id===conversationOf(id))?.title || session.title},
        versionBusy:creating,deleting:deleting.has(conversationOf(id)),sending:r.outbox?.phase==='posting',canSubmitPending:onlineReady&&!collecting,
        canSend:onlineReady&&!r.fileMissing&&!r.queueBusy,
        canQueue:!collecting&&!!storage?.changePending&&!closed&&!creating&&!r.queueBusy&&!r.reconciling&&r.outbox?.phase!=='posting'&&
          !(r.outbox?.phase==='unknown'&&r.outbox.text===r.draft.trim())&&
          ['offline','reconnecting'].includes(state.status)&&!deleting.has(conversationOf(id))&&!deletedIds.has(id)&&
          providerOf(session)!=='invalid'&&!(session.provider==='codex'&&session.delete_allowed===true)&&
          !r.fileMissing&&!isRecording(r.retainedAttachments)&&!!(r.draft.trim()||r.file||r.retainedAttachments.length)};
    }
    function draft(text,file=null,id=state.active,clearMissing=false){
      if(deletedIds.has(id))return;
      const r=room(id);if(r.reconciling||r.queueBusy)return;
      r.draft=text;r.file=file;
      if(file || clearMissing){r.fileMissing=false;r.retainedAttachments=[];}
      persist();
    }
    function matchesSendDraft(r,item){
      return !item.burst&&r.draft.trim()===item.text && r.file===item.file && (r.file || r.fileMissing || sameAttachments(r.retainedAttachments,item.attachments||[]));
    }
    function clearSentDraft(r){r.draft='';r.file=null;r.fileMissing=false;r.retainedAttachments=[];}
    // Keep local intents separate from posted messages, including on startup.
    // Each mutation compares the exact prior phase inside one IndexedDB transaction.
    let pendingRead=0,pendingUnmatched=false;
    async function reloadPending(){
      if(!storage?.loadPending||closed)return;
      const read=++pendingRead, items=await storage.loadPending();
      if(closed||read!==pendingRead)return;
      pendingUnmatched=false;
      for(const r of rooms.values())r.pending=[];
      for(const item of items.sort((a,b)=>Date.parse(a.ts)-Date.parse(b.ts))){
        if(!item||!validSendId(item.request_id)||typeof item.text!=='string'||
          !Array.isArray(item.attachments)||!nonnegativeId(item.since)||
          !['queued','unknown'].includes(item.phase)||deletedIds.has(item.sid))continue;
        if(state.sessions.some(s=>s.id===item.sid&&s.provider===item.provider))room(item.sid).pending.push(item);
        else pendingUnmatched=true;
      }
      notify();
    }
    async function changePending(r,item,expected,action){
      const changed=await storage.changePending(item,expected,action);
      if(!changed){await reloadPending();throw Error('queue_changed');}
      pendingRead++;
      const index=r.pending.findIndex(p=>p.request_id===item.request_id);
      if(action==='remove'){if(index>=0)r.pending.splice(index,1);}
      else if(index<0)r.pending.push(item);
      else r.pending[index]=item;
      notify();
    }
    async function enqueue(){
      const id=state.active,r=room(id);
      if(!view(id).canQueue)throw Error('queue_unavailable');
      const draft=r.draft, item={sid:id,provider:activeProvider(),request_id:crypto.randomUUID(),
        phase:'queued',ts:new Date(now()).toISOString(),since:r.cursor,text:draft.trim(),file:r.file,
        attachments:r.retainedAttachments};
      r.queueBusy=true;notify();
      try{
        await changePending(r,item,null,'add');
        if(!closed&&rooms.get(id)===r&&r.draft===draft&&r.file===item.file&&r.retainedAttachments===item.attachments){
          clearSentDraft(r);await persist(true);
        }
      }finally{r.queueBusy=false;notify();}
    }
    async function pendingAction(id,key,action){
      const r=rooms.get(id),item=r?.pending.find(p=>p.request_id===key);
      if(closed||state.active!==id||!item||item.provider!==activeProvider()||r.queueBusy||r.reconciling||
         r.outbox?.phase==='posting'||deleting.has(conversationOf(id)))throw Error('queue_changed');
      const current=()=>!closed&&rooms.get(id)===r&&!deletedIds.has(id);
      const remove=()=>changePending(r,item,item.phase,'remove');
      const canSubmit=()=>current()&&id===state.active&&activeProvider()===item.provider&&
        !paused&&view(id).canSubmitPending&&!r.loading&&!r.streams.size;
      if(action==='send'&&(item.phase!=='queued'||!canSubmit()))throw Error('queue_unavailable');
      r.queueBusy=true;notify();
      try{
        if(action==='remove')return await remove();
        if(action==='restore'){
          if(r.draft||r.file||r.fileMissing||r.retainedAttachments.length)throw Error('queue_draft');
          r.draft=item.text;r.file=item.file;r.retainedAttachments=pendingAttachments(item);
          try{
            await persist(true);
            if(state.storageError||!current())throw Error('queue_storage');
            return await remove();
          }catch(error){
            // A sibling may have claimed the item during the draft save. Do
            // not leave a second, sendable copy in this window on conflict.
            if(current()&&r.draft===item.text&&r.file===item.file){
              clearSentDraft(r);await persist(true);
            }
            throw error;
          }
        }
        if(action==='check'){
          if(item.phase!=='unknown'||paused||state.status!=='online')throw Error('queue_unavailable');
          const candidate=await findReceipt(id,item,current);
          if(!current())throw Error('queue_changed');
          confirmReceipt(id,r,candidate);await persist(true);
          await remove();void refreshGeneration(id).catch(()=>{});
          return;
        }
        if(action!=='send')throw Error('queue_unavailable');
        let attachments=item.attachments;
        if(item.file||attachments.length){
          if(!canAttachImage(id)||(!item.file&&!isImageList(attachments)))throw Error('image_input_unavailable');
          if(item.file)attachments=[await uploadImage(item.file)];
        }
        if(!canSubmit())throw Error('queue_unavailable');
        // The relay's request ID is correlation only. Claim BEFORE any message
        // POST. A crash or lost acknowledgement must never re-enable Send.
        const attempt={...item,phase:'unknown',attachments,since:r.cursor};
        await changePending(r,attempt,'queued','replace');
        if(!canSubmit()){
          if(current())await changePending(r,item,'unknown','replace');
          throw Error('queue_unavailable');
        }
        const sent={...attempt,ts:new Date(now()).toISOString()};
        const result=await sendPost(id,sent);
        if(!current())return;
        acceptSend(id,r,sent,result);
        await persist(true);
        await changePending(r,attempt,'unknown','remove');
        void sync(id).catch(()=>{});
      }finally{r.queueBusy=false;notify();}
    }
    async function uploadImage(file){
      const uploaded=await jsonRequest(`/app/upload?name=${encodeURIComponent(file.name || 'image')}`,{method:'POST',headers:{'Content-Type':file.type || 'application/octet-stream'},body:file});
      if(typeof uploaded.url!=='string')throw Error('upload_failed');
      return uploaded;
    }
    function editRevision(id){
      const r=rooms.get(id);
      if(id===state.active&&r?.timeSense?.editing&&!r.chatChoices?.muted&&!r.file&&!r.fileMissing&&
          !r.retainedAttachments.length&&!isSensitive(id)&&!isSensitive(conversationOf(id)))return r.timeSense.rev;
    }
    function rememberTime(id,opts){
      if(!opts||!Number.isSafeInteger(opts.rev)||opts.rev<1||
         typeof opts.life!=='boolean'||typeof opts.editing!=='boolean')return;
      const r=room(id);
      if(opts.rev>=(r.timeSense?.rev||0))r.timeSense={rev:opts.rev,life:opts.life,editing:opts.editing};
    }
    // Submitted lines only. Never journal timings, or attach them to retries.
    const submittedTimes=new WeakMap();
    function submission(id,timing,prior){
      const r=room(id),opts=r.timeSense;
      if(!(opts?.life||opts?.editing)||r.chatChoices?.muted||isSensitive(id)||isSensitive(conversationOf(id)))return;
      const rev=opts.rev;
      if(prior&&prior.rev!==rev)return;
      const wall=timing?.draft_wall_ms,active=timing?.active_typing_ms;
      if(opts.editing&&(!prior||prior.parts)&&Number.isSafeInteger(wall)&&Number.isSafeInteger(active)&&
          active>=0&&active<=wall&&wall+(prior?.draft_wall_ms||0)<=86400000){
        return {rev,parts:(prior?.parts||0)+1,draft_wall_ms:(prior?.draft_wall_ms||0)+wall,
          active_typing_ms:(prior?.active_typing_ms||0)+active};
      }
      if(opts.life)return {rev};
    }
    function rememberRhythm(id,opts,mode){
      rememberTime(id,mode?.time_sense);
      const r=room(id);
      if(mode&&Number.isSafeInteger(mode.rev)&&mode.rev>=(r.chatChoices?.rev||0)){
        r.chatChoices={sid:id,rev:mode.rev,muted:mode.muted,allow:mode.allow};
      }
      if(!opts||!Number.isSafeInteger(opts.rev)||opts.rev<(r.rhythm?.rev||0)||
        !['split','burst','hesitation'].every(k=>typeof opts[k]==='boolean'))return;
      r.rhythm={...opts};
      if(!opts.burst&&r.outbox?.phase==='buffered')void flushBurst(id);
    }
    // Keep submitted lines in the regular receipt journal, separate from
    // the editable draft. A reload never replays a possible delivery.
    function collectBurst(timing){
      const id=state.active,r=room(id),v=view(id),line=r.draft.trim();
      const prior=v.collecting?r.outbox:null;
      const text=prior?prior.text+'|||'+line:line;
      if(!v.canSend||!r.rhythm?.burst||r.chatChoices?.muted||isSensitive(id)||isSensitive(conversationOf(id))||
         !line||r.file||r.retainedAttachments.length||text.length>12000||
         /\|\|\||^\||\|$|```|~~~|\[sticker:|!\[|^[/／]/.test(line)||(prior?.count||0)>=64){
        if(prior){void flushBurst(id);return 'wait';}
        return false;
      }
      const item=r.outbox=prior||{burst:true,phase:'buffered',request_id:crypto.randomUUID(),file:null,attachments:[],
        since:r.cursor,ts:new Date(now()).toISOString(),deadline:now()+20000,count:0};
      const earlier=submittedTimes.get(item);
      submittedTimes.set(item,prior&&!earlier?undefined:submission(id,timing,earlier));
      item.text=text;item.count++;r.draft='';
      persist();notify();
      clearTimeout(burstTimers.get(id));
      function tick(){
        if(closed||rooms.get(id)?.outbox!==item||item.phase!=='buffered')return;
        if(r.draft.trim()&&now()<item.deadline){schedule();return;}
        void flushBurst(id);
      }
      function schedule(){burstTimers.set(id,setTimeout(tick,Math.max(0,Math.min(2500,item.deadline-now()))));}
      schedule();
      return true;
    }
    async function flushBurst(id){
      const r=rooms.get(id),item=r?.outbox;
      if(closed||item?.phase!=='buffered')return;
      clearTimeout(burstTimers.get(id));burstTimers.delete(id);
      item.phase='posting';
      let posted=false;
      try{
        if(paused||deletedIds.has(id)||deleting.has(conversationOf(id))||isSensitive(id)||
           isSensitive(conversationOf(id))||state.status!=='online'||r.chatChoices?.muted||
           generationActive(r)||r.streams.size)throw Error('send_unavailable');
        const saving=persist(true),required=revision;
        if(journalRevision<required){
          await saving;
          if(savedRevision<required)throw Error('send_storage');
        }
        if(closed||rooms.get(id)!==r||r.outbox!==item)return;
        posted=true;
        const delivery=sendPost(id,item,null,null,null,submittedTimes.get(item));
        notify();
        const result=await delivery;
        if(closed||rooms.get(id)!==r||r.outbox!==item)return;
        acceptSend(id,r,item,result);r.outbox=null;
      }catch(error){
        if(closed||rooms.get(id)!==r||r.outbox!==item)return;
        item.phase=posted?'unknown':'failed';item.error=error.message;
      }
      persist(true);notify();
      if(posted&&!paused)void sync(id).catch(()=>{});
    }
    function sendPost(id,item,handoff,call,record,submitted){
      const r=room(id);
      const timing=submitted&&submitted.rev===r.timeSense?.rev&&!r.chatChoices?.muted&&
        !isSensitive(id)&&!isSensitive(conversationOf(id))&&!item.attachments.length&&!handoff&&!call&&!record;
      // Limit this turn to ordinary windows without sending any locked window IDs.
      const ordinary=isSensitive(id)?[]:state.sessions.some(s=>isSensitive(s.id))?
        state.sessions.filter(s=>!isSensitive(s.id)).map(s=>s.id):null;
      return request('/app/send',{text:item.text,session_id:id,client_request_id:item.request_id,
        ...(timing?{time_sense:submitted}:{}),
        ...(item.burst&&item.count>1?{chat_batch:true}:{}),
        ...(record?.gift?{song_gift:record.gift}:{}),
        ...(call?{call:{key:call.key,cue:call.cue,cut:call.cut,...(call.scene?{scene:call.scene}:{})}}:{}),...(handoff?{handoff}:{}),...(ordinary?{pending_windows:ordinary}:{}),
        timezone:Intl.DateTimeFormat().resolvedOptions().timeZone||'UTC',...(item.attachments.length?{attachments:item.attachments}:{})},'POST',!!item.burst);
    }
    function acceptSend(id,r,item,result,edit,recording){
      const {text,attachments}=item;
      const canonical=Number(result.id || result.canonical_message_id);
      if(!Number.isSafeInteger(canonical)||canonical<=0)throw new Error('invalid_send_ack');
      if(edit||item.sid){
        const actual=r.messages.get(canonical);
        if((result.api_session&&result.api_session!==id)||canonical<=item.since||
           (item.sid&&actual?.meta?.client_request_id&&actual.meta.client_request_id!==item.request_id)||
           actual&&(actual.from!=='human'||actual.meta?.version_copy||transcriptOf(actual)!==text))
          throw Error('send_receipt_conflict');
      }
      if(recording&&(result.ok!==true||result.api_session!==id||result.generation_id!==`codex-gen-${canonical}`))throw Error('invalid_send_ack');
      if(hasGenerationControls(id)&&canonical>(r.messageDeletion?.through_id??0)){
        const generationId=`${generationProvider(id)}-gen-${canonical}`;
        if(result.queued===true&&(result.generation_id!==generationId||result.api_session!==id))throw new Error('invalid_send_ack');
        // The relay may ACK only durable human-message acceptance, before the
        // loop has queued a turn. An early tap may record intent locally,
        // but the stop POST still requires a matching, stoppable job.
        if(!r.generation||r.generation.canonical_message_id<canonical)r.generation={id:generationId,canonical_message_id:canonical,status:result.queued?'queued':'starting',terminal:false,can_stop:result.queued===true};
      }
      // ACK confirms only the human message. It is never rendered as an AI reply.
      if(!r.messages.has(canonical)&&canonical>(r.messageDeletion?.through_id??0))merge(id,{id:canonical,from:'human',kind:'user',text,ts:item.ts,meta:{api_session:id,attachments,client_request_id:item.request_id,...(item.burst&&item.count>1?{chat_batch:true}:{}),channel:'web',source:'relay'}});
    }
    function confirmReceipt(id,r,candidate){
      merge(id,candidate);
      const canonical=Number(candidate.id);
      if(hasGenerationControls(id)&&(!r.generation||r.generation.canonical_message_id<canonical))r.generation={id:`${generationProvider(id)}-gen-${canonical}`,canonical_message_id:canonical,status:'starting',terminal:false,can_stop:false};
    }
    async function findReceipt(id,item,current){
      // Re-read authoritative history, including rows already seen over SSE.
      // Finish all pages before confirming uniqueness. Absence never proves
      // non-delivery and must never cause another POST.
      let cursor=item.since,candidate=null;
      for(;;){
        const data=await request('/app/history?'+new URLSearchParams({session_id:id,since:String(cursor),limit:String(PAGE)}));
        if(!current())throw new Error('send_reconcile_changed');
        const rows=data.messages;
        if(!Array.isArray(rows)||rows.some(m=>!validMessage(m)||sessionOf(m)!==id||Number(m.id)<=cursor)||new Set(rows.map(m=>Number(m.id))).size!==rows.length)throw new Error('invalid_history');
        for(const m of rows)if(m.meta?.client_request_id===item.request_id){
          if(candidate||m.from!=='human'||m.kind!=='user'||m.meta.channel!=='web'||m.meta.source!=='relay'||m.meta.branch_origin||m.meta.version_copy||m.text!==item.text||!sameAttachments(m.meta.attachments||[],item.attachments))throw new Error('send_receipt_conflict');
          candidate=m;
        }
        if(rows.length<PAGE)break;
        cursor=Math.max(...rows.map(m=>Number(m.id)));
      }
      if(!candidate)throw new Error('send_receipt_unavailable');
      if(!current())throw new Error('send_reconcile_changed');
      return candidate;
    }
    async function send({retainedAttachments,edit,handoff,question,call,watch,record,timing}={}) {
      const submitted=!(edit||handoff||question||call||watch||record||retainedAttachments)&&submission(state.active,timing);
      const id=state.active,r=room(id), text=(handoff||call||watch||record)?String(question||'').trim():r.draft.trim(), file=watch?watch.frame:r.file;
      if(r.outbox?.phase==='buffered'){void flushBurst(id);throw Error('send_unavailable');}
      if(record&&(call||handoff||watch||edit||retainedAttachments||file||r.fileMissing||r.retainedAttachments.length||
         isSensitive(id)||!record.valid()||!text||text.length>1100))throw Error('gift_unavailable');
      if(watch&&(call||handoff||edit||retainedAttachments||r.file||r.fileMissing||r.retainedAttachments.length||
         isSensitive(id)||!watch.valid()||!validSendId(watch.nonce)||!text||text.length>1600||
         file&&(file.type!=='image/jpeg'||file.size>524288)))throw Error('watch_unavailable');
      if(call&&(handoff||edit||retainedAttachments||file||r.fileMissing||r.retainedAttachments.length||
         isSensitive(id)||!call.valid()||!text||text.length>1200))throw Error('call_unavailable');
      if(handoff&&(edit||retainedAttachments||file||r.fileMissing||r.retainedAttachments.length||isSensitive(id)||
          !text||!Number.isSafeInteger(handoff.revision)||typeof handoff.receipt!=='string'))throw Error('handoff_unavailable');
      if(edit&&(edit.target!==id||edit.text!==text||file||r.fileMissing||
         !validSendId(edit.requestId)||!sameAttachments(r.retainedAttachments,retainedAttachments||[])))
        throw Error('edit_target_changed');
      if(retainedAttachments?.length&&!file&&!r.outbox&&!deletedIds.has(id)){r.retainedAttachments=retainedAttachments;persist();}
      const originalAttachments=r.retainedAttachments;
      if(!view().canSend || (!text&&!file&&!originalAttachments.length))throw new Error('send_unavailable');
      const recording=isRecording(originalAttachments);
      if(recording){
        if(!canReuseRecording(id)||file)throw Error('voice_versions_unavailable');
        if(!text)throw Error('voice_transcript_required');
      }else if((file||originalAttachments.length)&&!canAttachImage(id))throw Error('image_input_unavailable');
      if(!recording&&originalAttachments.length&&!isImageList(originalAttachments))throw Error('fork_attachment_resend_unavailable');
      const item=r.outbox={text,file,phase:'posting',ts:new Date(now()).toISOString(),request_id:watch?.nonce??edit?.requestId??crypto.randomUUID(),since:r.cursor,attachments:originalAttachments};notify();
      let posted=false;
      try {
        await saveReceipt();
        let attachments=originalAttachments;
        if(watch&&!watch.valid()){r.outbox=null;persist(true);notify();throw Error('watch_unavailable');}
        if(file)attachments=[await uploadImage(file)];
        if(closed)return;
        item.attachments=attachments;
        await saveReceipt();
        if(closed||deletedIds.has(id)||rooms.get(id)!==r)return;
        if(watch&&(!watch.valid()||id!==state.active||isSensitive(id)||state.status!=='online')){
          r.outbox=null;persist(true);notify();throw Error('watch_unavailable');
        }
        if(record&&(!record.valid()||id!==state.active||isSensitive(id)||state.status!=='online')){
          r.outbox=null;persist(true);notify();throw Error('gift_unavailable');
        }
        if(call&&(!call.valid()||id!==state.active||isSensitive(id)||state.status!=='online')){
          r.outbox=null;persist(true);notify();throw Error('call_unavailable');
        }
        if(handoff&&(id!==state.active||isSensitive(id)||state.status!=='online')){
          r.outbox=null;persist(true);notify();throw Error('handoff_unavailable');
        }
        posted=true;
        const timezone=Intl.DateTimeFormat().resolvedOptions().timeZone||'UTC';
        const result=recording
          ? await request(`/app/sessions/${encodeURIComponent(id)}/voice/reuse`,{text,request_id:item.request_id,timezone,attachment:attachments[0]})
          : await sendPost(id,item,handoff,call,record,submitted);
        if(closed)return;
        acceptSend(id,r,item,result,edit,recording);
        r.outbox=null;
        if(!call&&!watch&&!record&&matchesSendDraft(r,item))clearSentDraft(r);
        persist(true);notify();void sync(id).catch(()=>{});
        return result;
      }catch(error) {
        if(closed)return;
        if((handoff||call||watch||record)&&(!r.outbox||[400,403,409].includes(error.status))){
          r.outbox=null;persist(true);notify();throw error;
        }
        if(recording&&error.status===409&&['rewrite_voice_recording_unavailable','voice_draft_changed','codex_generation_busy'].includes(error.message)){
          r.outbox=null;persist(true);notify();throw error;
        }
        r.outbox.phase=posted ? 'unknown' : 'failed';
        r.outbox.error=error.message;persist(true);notify();
        if(posted)void sync(id).catch(()=>{});
        throw error;
      }
    }
    async function reconcileSend() {
      const id=state.active,r=rooms.get(id),item=r?.outbox;
      if(closed||paused||!item||item.phase!=='unknown'||r.reconciling||r.queueBusy)throw new Error('send_reconcile_unavailable');
      if(!validSendId(item.request_id)||typeof item.text!=='string'||!Array.isArray(item.attachments)||!Number.isSafeInteger(item.since)||item.since<0)throw new Error('send_receipt_unavailable');
      const current=()=>!closed&&!deletedIds.has(id)&&rooms.get(id)===r&&r.outbox===item;
      r.reconciling=true;notify();
      try {
        const candidate=await findReceipt(id,item,current);
        if(!current())throw Error('send_reconcile_changed');
        const before={draft:r.draft,file:r.file,fileMissing:r.fileMissing,retainedAttachments:r.retainedAttachments};
        confirmReceipt(id,r,candidate);r.outbox=null;
        if(matchesSendDraft(r,item))clearSentDraft(r);
        try{await saveReceipt();}
        catch(error){if(!closed&&rooms.get(id)===r&&!r.outbox){r.outbox=item;Object.assign(r,before);persist();}throw error;}
        notify();void refreshGeneration(id).catch(()=>{});return {id:Number(candidate.id)};
      }finally{r.reconciling=false;notify();}
    }
    function dismissUncertain({restore=false}={}) {
      const r=room(state.active), item=r.outbox;if(!item || item.phase==='posting'||r.reconciling)return;
      if(restore){
        r.draft=item.text;r.file=item.file || null;r.fileMissing=!!item.fileMissing;
        r.retainedAttachments=pendingAttachments(item);
      }else if(matchesSendDraft(r,item))clearSentDraft(r);
      r.outbox=null;persist(true);notify();
    }
    async function resume() {
      if(closed)return;paused=false;setStatus('connecting');
      // After an offline cold boot, capability data has not been loaded yet.
      // Read it before sessions so answer versions stay grouped on reconnect.
      try {await refreshCapabilities();if(closed)return;await refreshSessions();if(!closed){restoreImageStops();reopen();await sync();}}
      catch(error){if(!closed){paused=true;setStatus('offline',error.message);}}
    }
    function busyForUpdate(){
      return creating || deleting.size>0 || renaming.size>0 || [...rooms.values()].some(r=>r.queueBusy||r.outbox?.phase==='posting'||r.streams.size>0||generationActive(r)) ||
        (state.status==='online' && view().messages.filter(m=>m.kind!=='thinking').at(-1)?.from==='human' && !room(state.active).outbox && !room(state.active).generation?.terminal);
    }
    async function prepareUpdate(){
      if(closed || busyForUpdate())throw new Error('update_busy');
      await Promise.all([...selectionWrites.values()]);
      await persist(true);
      if(state.storageError)throw new Error('update_storage');
      if(closed || busyForUpdate())throw new Error('update_busy');
    }
    function pause(){for(const id of burstTimers.keys())void flushBurst(id);paused=true;markInterrupted();stopStream();setStatus('offline');persist(true);}
    async function close({clear=false}={}) {
      if(closed)return;
      for(const timer of burstTimers.values())clearTimeout(timer);burstTimers.clear();
      closed=true;epoch++;stopStream();clearTimeout(saveTimer);
      for(const controller of requests)controller.abort();
      await persist(true);if(clear)await storage?.clear();
    }
    return {state,start,sync,editRevision,rememberRhythm,collectBurst,flushBurst,privacyFamily,select,rolloverStatus,approveAutoRollover,runAutoRollover,keepChat,setKeepChat,hasContinuity:id=>!!savedGroup(id),continuityInfo,refreshContinuities,displaySessions,displayTarget,displayTitle,selectDisplay,detachContinuity,selectRelated,selectVersion,conversationOf,readingMode,setReadingMode,preparationStatus,setAutoPrepare,prepareContinuationDraft,visibleSessions,selectedVersion,messageVersions,stoppedVersions,pendingVersion,conversationBranches,createSession,createContinuation,captureContinuationContext,reconcileContinuation,pendingContinuation,continuationDraft,saveContinuationDraft,renameSession,forkSession,pendingEdit,canRewrite,rewriteReply,messageDeletePlan,deleteMessage,deleteSession,switchProvider,refreshSessions,refreshCapabilities,canCreate,activeProvider,view,draft,enqueue,pendingAction,reloadPending,queueSignal:storage?.queueSignal,send,reconcileSend,dismissUncertain,openReference,searchMessages,prepareSearch,sharedHistory,
      receive,resume,pause,close,request,prepareUpdate,refreshGeneration,stopGeneration,steerGeneration,flush:()=>savedRevision===revision ? saveQueue : persist(true)};
  }
  return {create,createEditTimer,LEGACY,providerOf,isRecording,transcriptOf};
});
