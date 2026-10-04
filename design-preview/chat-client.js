/* Relay business protocol, independent of the view. SSE is live-only; only a
   completed history page may advance its durable cursor. POSTs never retry. */
((root,factory) => {
  const exported=factory();
  if (typeof module==='object' && module.exports) module.exports=exported;
  else root.GuitingChat=exported;
})(globalThis,() => {
  'use strict';
  const LEGACY='__legacy__', PAGE=500;
  const sessionOf=m=>String(m?.meta?.api_session || LEGACY);
  const providerOf=s=>s && ['api','codex'].includes(s.provider) ? s.provider : 'invalid';
  const streamKey=m=>`${m.meta?.stream_id || ''}:${m.kind}`;
  const validMessage=m=>m && Number.isSafeInteger(Number(m.id)) && Number(m.id)>0 && ['human','ai'].includes(m.from) && typeof m.text==='string';
  const fileTag=file=>file ? JSON.stringify([file.name || '',file.type,file.size,file.lastModified || 0]) : '';
  function create({api,storage,onChange=()=>{},now=()=>Date.now(),readTimeout=20000,writeTimeout=90000}) {
    let closed=false, epoch=0, source=null, retryTimer=null, watchdog=null, retryCount=0, seenAt=0, paused=false, creating=false;
    let saveQueue=Promise.resolve(), savedRevision=0, revision=0, saveTimer=null;
    const syncing=new Map(), rooms=new Map(), requests=new Set(), deletedIds=new Set(), deleting=new Set(), renaming=new Set();
    let sessionRevision=0;
    const state={active:'',sessions:[],legacyAvailable:true,legacyDeleteAllowed:false,capabilities:null,status:'connecting',error:'',storageError:false};
    const notify=()=>{if(!closed)onChange(state);};
    function room(id) {
      if (!rooms.has(id)) rooms.set(id,{messages:new Map(),streams:new Map(),cursor:0,draft:'',file:null,fileMissing:false,outbox:null,loaded:false,error:'',loading:false});
      return rooms.get(id);
    }
    function snapshot() {
      return {version:1,active:state.active,sessions:state.sessions,deletedIds:[...deletedIds],rooms:[...rooms].filter(([id])=>!deletedIds.has(id)).map(([id,r])=>[id,{messages:[...r.messages.values()],cursor:r.cursor,draft:r.draft,file:r.file,fileMissing:r.fileMissing,outbox:r.outbox,loaded:r.loaded}])};
    }
    function persist(immediate=false) {
      revision++;
      // A refresh can cancel an IndexedDB transaction. Journal small draft text
      // synchronously; keep binary files and history out of localStorage.
      try {storage?.journal?.({version:1,active:state.active,deletedIds:[...deletedIds],rooms:[...rooms].filter(([id])=>!deletedIds.has(id)).map(([id,r])=>[id,{draft:r.draft,fileTag:fileTag(r.file),fileMissing:r.fileMissing,
        outbox:r.outbox ? {text:r.outbox.text,phase:r.outbox.phase,ts:r.outbox.ts,error:r.outbox.error,fileTag:fileTag(r.outbox.file),fileMissing:r.outbox.fileMissing} : null}])});}
      catch {state.storageError=true;notify();}
      clearTimeout(saveTimer);
      if(!immediate){saveTimer=setTimeout(()=>persist(true),200);return saveQueue;}
      const current=revision, value=snapshot();
      saveQueue=saveQueue.catch(()=>{}).then(()=>storage?.save(value)).then(()=>{savedRevision=current;state.storageError=false;},()=>{state.storageError=true;notify();});
      return saveQueue;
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
    async function request(path,body,method='POST') {
      return jsonRequest(path,body===undefined ? {} : {method,headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
    }
    function setStatus(status,error=''){state.status=status;state.error=error;notify();}
    function merge(id,m) {
      if(deletedIds.has(id) || !validMessage(m) || sessionOf(m)!==id)return false;
      const r=room(id), value={...m,id:Number(m.id)};
      r.messages.set(value.id,value);
      if(m.meta?.stream_id)r.streams.delete(streamKey(m));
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
          let cursor=r.cursor;
          for (;;) {
            const query=new URLSearchParams({session_id:id,since:String(cursor),limit:String(PAGE)});
            const data=await request(`/app/history?${query}`);
            if(closed || generation!==epoch || rooms.get(id)!==r || deletedIds.has(id))return;
            if(!Array.isArray(data.messages))throw new Error('invalid_history');
            const rows=data.messages;
            // Reject a mixed/malformed page rather than skipping messages forever.
            if(rows.some(m=>!validMessage(m)||sessionOf(m)!==id||Number(m.id)<=cursor))throw new Error('invalid_history');
            rows.forEach(m=>merge(id,m));
            const next=rows.reduce((max,m)=>Math.max(max,Number(m.id)),cursor);
            if(rows.length && next<=cursor)throw new Error('history_stalled');
            cursor=next;r.cursor=cursor;r.loaded=true;
            persist();notify();
            if(rows.length<PAGE || paused)break;
          }
        }catch(error){if(!closed && generation===epoch){r.error=error.message;notify();}throw error;}
        finally {r.loading=false;syncing.delete(id);notify();}
      })();
      syncing.set(id,promise);return promise;
    }
    function applySessions(data) {
      if(!Array.isArray(data.sessions) || data.sessions.some(s=>!s?.id || providerOf(s)==='invalid'))throw new Error('invalid_sessions');
      state.sessions=data.sessions;
      state.legacyAvailable=data.legacy_available!==false;state.legacyDeleteAllowed=data.legacy_delete_allowed===true;
      if(state.legacyAvailable)deletedIds.delete(LEGACY);
      for(const id of rooms.keys())if(id===LEGACY ? !state.legacyAvailable : !data.sessions.some(s=>s.id===id)){rooms.delete(id);deletedIds.add(id);}
      if(!state.sessions.some(s=>s.id===state.active) && !(state.active===LEGACY && state.legacyAvailable)){
        state.active=state.sessions.find(s=>s.id===data.active_session)?.id || state.sessions[0]?.id || LEGACY;
      }
      persist();notify();
    }
    async function refreshSessions() {
      const generation=epoch, revision=sessionRevision, data=await request('/app/sessions');
      if(closed || generation!==epoch || revision!==sessionRevision || renaming.size)return;
      applySessions(data);return data;
    }
    async function refreshCapabilities() {
      const data=await request('/app/provider/capabilities');
      if(closed)return;
      if(data.contract_version!==1 || data.web_sessions?.provider_immutable!==true)throw new Error('invalid_capabilities');
      state.capabilities=data;notify();return data;
    }
    function receive(m) {
      if(closed || !m || typeof m!=='object')return;
      if(m.type==='reply_delta' || m.type==='thinking_delta') {
        const id=String(m.api_session || LEGACY);if(deletedIds.has(id))return;
        const r=room(id), kind=m.type.slice(0,-6), key=`${m.stream_id}:${kind}`;
        if(!m.stream_id || typeof m.text!=='string')return;
        if([...r.messages.values()].some(item=>item.meta?.stream_id===m.stream_id && item.kind===kind))return;
        const previous=r.streams.get(key);
        // The relay emits true chunks: repeated characters must not be deduplicated.
        r.streams.set(key,{id:`stream:${key}`,from:'ai',kind,text:(previous?.text || '')+m.text,ts:previous?.ts || m.ts,
          meta:{stream_id:m.stream_id,api_session:id},streaming:true,incomplete:!!previous?.incomplete});
        notify();return;
      }
      if(validMessage(m)) {merge(sessionOf(m),m);persist();notify();}
      else if(m.type==='reaction' && Number(m.id)>0) {
        for(const r of rooms.values()){const msg=r.messages.get(Number(m.id));if(msg)msg.meta={...msg.meta,reactions:m.reactions};}
        persist();notify();
      }
    }
    function markInterrupted(){for(const r of rooms.values())for(const m of r.streams.values())m.incomplete=true;}
    function stopStream(){clearTimeout(retryTimer);clearInterval(watchdog);retryTimer=watchdog=null;if(source){source.close();source=null;}}
    function reopen() {
      if(closed || paused)return;
      stopStream();
      const current=source=api.openStream();seenAt=now();
      current.onmessage=e=>{if(current!==source)return;seenAt=now();try{receive(JSON.parse(e.data));}catch{}};
      current.addEventListener?.('ping',()=>{
        if(current!==source)return;
        seenAt=now();setStatus('online');
        if(room(state.active).error)void sync().catch(()=>{});
      });
      current.onopen=()=>{
        if(current!==source)return;
        retryCount=0;seenAt=now();setStatus('online');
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
    async function start() {
      try {
        const cached=await storage?.load();
        if(closed)return;
        if(cached?.version===1) {
          for(const id of cached.deletedIds || [])deletedIds.add(id);
          state.active=String(cached.active || '');state.sessions=Array.isArray(cached.sessions)?cached.sessions:[];
          for(const [id,value] of cached.rooms || []) {
            if(deletedIds.has(id))continue;
            const r=room(id);r.cursor=Number(value.cursor)||0;r.draft=String(value.draft || '');r.file=value.file || null;r.fileMissing=!!value.fileMissing;
            r.loaded=!!value.loaded;r.outbox=value.outbox || null;
            if(r.outbox?.phase==='posting')r.outbox.phase='unknown';
            for(const m of value.messages || [])merge(id,m);
          }
          notify();
        }
      }catch {state.storageError=true;notify();}
      try {
        const journal=storage?.readJournal?.();
        if(journal?.version===1 && Array.isArray(journal.rooms)) {
          for(const id of journal.deletedIds || []){deletedIds.add(id);rooms.delete(id);}
          state.sessions=state.sessions.filter(s=>!deletedIds.has(s.id));
          if(deletedIds.has(LEGACY))state.legacyAvailable=false;
          state.active=String(journal.active || state.active);
          for(const [id,value] of journal.rooms) {
            if(deletedIds.has(id))continue;
            const r=room(id);r.draft=String(value.draft || '');
            r.fileMissing=!!value.fileMissing || (!!value.fileTag && fileTag(r.file)!==value.fileTag);
            if(!value.fileTag || r.fileMissing)r.file=null;
            const pending=value.outbox, binary=r.outbox?.file;
            r.outbox=pending ? {...pending,phase:pending.phase==='posting'?'unknown':pending.phase,
              file:pending.fileTag && fileTag(binary)===pending.fileTag ? binary : null,
              fileMissing:!!pending.fileMissing || (!!pending.fileTag && fileTag(binary)!==pending.fileTag)} : null;
          }
          if(journal.deletedIds?.length)persist(true);
          notify();
        }
      } catch {state.storageError=true;notify();}
      if(closed)return;
      try {await Promise.all([refreshSessions(),refreshCapabilities()]);}
      catch(error){if(!closed)setStatus('offline',error.message);throw error;}
      if(closed)return;
      reopen();await sync();
    }
    async function select(id) {
      if(closed)return;
      if(id!==LEGACY && !state.sessions.some(s=>s.id===id))throw new Error('session_missing');
      // Explicit session_id on send means switching view needs no global-active mutation.
      state.active=id;persist();notify();await sync(id);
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
    async function switchProvider(provider) {
      if(activeProvider()===provider)return state.active;
      await refreshSessions();await refreshCapabilities();
      const reusable=state.sessions.find(s=>providerOf(s)===provider && !(provider==='codex' && s.delete_allowed===true));
      if(reusable){await select(reusable.id);return reusable.id;}
      const created=await createSession(provider);return created?.id;
    }
    async function forkSession(messageId,mode,requestId) {
      if(closed || state.status!=='online')throw new Error('fork_offline');
      const source=state.active,provider=activeProvider();
      if(!state.capabilities?.web_sessions?.providers?.[activeProvider()]?.message_fork)throw new Error('fork_unavailable');
      if(creating || deleting.size || renaming.size || room(source).outbox)throw new Error('session_busy');
      creating=true;
      try {
        const result=await request(`/app/sessions/${encodeURIComponent(source)}/fork`,{message_id:messageId,mode,request_id:requestId});
        if(closed)throw new Error('fork_closed');
        if(result.ok!==true || result.created?.provider!==provider || result.created.id===source || (result.draft!==undefined&&typeof result.draft!=='string'))throw new Error('fork_contract_mismatch');
        await refreshSessions();
        // Do not redirect a user who has selected another session meanwhile.
        if(state.active!==source)throw new Error('fork_selection_changed');
        await select(result.created.id);
        if(closed)throw new Error('fork_closed');
        if(typeof result.draft==='string'&&!room(result.created.id).draft)draft(result.draft,null,result.created.id);
        if(state.active!==result.created.id)throw new Error('fork_selection_changed');
        return result.created;
      }finally{creating=false;}
    }
    async function renameSession(id,value) {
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
        if(provider==='codex' && target.delete_allowed!==true) {
          const result=await request(`/app/sessions/${encodeURIComponent(id)}/retire`,{});
          const row=result.retired;
          if(result.ok!==true || row?.id!==id || row.provider!=='codex' || row.status!=='retired' || row.delete_allowed!==true)throw new Error('web_session_retire_unavailable');
          retired=true;await refreshSessions();target=state.sessions.find(s=>s.id===id);
        }
        if(closed)throw new Error('delete_closed');
        if(id===LEGACY ? !state.legacyDeleteAllowed : !target || target.provider!==provider || target.delete_allowed!==true)throw new Error('web_session_delete_forbidden');
        attempted=true;
        const data=await jsonRequest(`/app/sessions/${encodeURIComponent(id)}`,{method:'DELETE'}), deleted=data.deleted;
        if(closed)throw new Error('delete_closed');
        if(deleted?.id!==id || deleted.content_deleted!==true || deleted.memory_deleted!==false ||
          (id===LEGACY ? deleted.scope!=='legacy' || deleted.provider!=null : deleted.scope!=='session' || deleted.provider!==provider) ||
          !Array.isArray(data.sessions) || data.sessions.some(s=>!s?.id || providerOf(s)==='invalid' || s.id===id) ||
          typeof data.active_session!=='string' || typeof data.legacy_available!=='boolean' || typeof data.legacy_delete_allowed!=='boolean')throw new Error('session_delete_contract_mismatch');
        sessionRevision++;deletedIds.add(id);rooms.delete(id);applySessions(data);await persist(true);
        await sync().catch(()=>{});return deleted;
      }catch(error){error.deletionUncertain=attempted;error.retired=retired;throw error;}
      finally {deleting.delete(id);notify();}
    }
    function canCreate(provider){return state.capabilities?.web_sessions?.providers?.[provider]?.create===true;}
    function activeProvider(){return providerOf(state.sessions.find(s=>s.id===state.active));}
    function view(id=state.active) {
      const r=room(id), session=state.sessions.find(s=>s.id===id) || {id:LEGACY,title:'旧主线记录',provider:'invalid'};
      return {...r,messages:[...r.messages.values()].sort((a,b)=>a.id-b.id).concat([...r.streams.values()]),
        session,
        deleting:deleting.has(id),sending:r.outbox?.phase==='posting',canSend:!closed && !deleting.has(id) && !deletedIds.has(id) && state.status==='online' && r.loaded && !r.error && !r.outbox && !r.fileMissing && providerOf(session)!=='invalid' && !(session.provider==='codex' && session.delete_allowed===true)};
    }
    function draft(text,file=null,id=state.active,clearMissing=false){if(deletedIds.has(id))return;const r=room(id);r.draft=text;r.file=file;if(file || clearMissing)r.fileMissing=false;persist();}
    async function send() {
      const id=state.active,r=room(id), text=r.draft.trim(), file=r.file;
      if(!view().canSend || (!text&&!file))throw new Error('send_unavailable');
      if(file && activeProvider()==='codex')throw new Error('text_only');
      r.outbox={text,file,phase:'posting',ts:new Date(now()).toISOString()};persist(true);notify();
      let posted=false;
      try {
        let attachments=[];
        if(file) {
          const uploaded=await jsonRequest(`/app/upload?name=${encodeURIComponent(file.name || 'image')}`,{method:'POST',headers:{'Content-Type':file.type || 'application/octet-stream'},body:file});
          if(typeof uploaded.url!=='string')throw new Error('upload_failed');
          attachments=[uploaded];
        }
        if(closed)return;
        posted=true;
        const result=await request('/app/send',{text,session_id:id,...(attachments.length?{attachments}:{})});
        if(closed)return;
        const canonical=Number(result.id || result.canonical_message_id);
        if(!Number.isSafeInteger(canonical)||canonical<=0)throw new Error('invalid_send_ack');
        // ACK confirms only the human message. It is never rendered as an AI reply.
        if(!r.messages.has(canonical))merge(id,{id:canonical,from:'human',kind:'user',text,ts:r.outbox.ts,meta:{api_session:id,attachments}});
        r.outbox=null;
        if(r.draft.trim()===text && r.file===file){r.draft='';r.file=null;}
        persist(true);notify();void sync(id).catch(()=>{});
        return result;
      }catch(error) {
        if(closed)return;
        r.outbox.phase=posted ? 'unknown' : 'failed';
        r.outbox.error=error.message;persist(true);notify();
        if(posted)void sync(id).catch(()=>{});
        throw error;
      }
    }
    function dismissUncertain({restore=false}={}) {
      const r=room(state.active), item=r.outbox;if(!item || item.phase==='posting')return;
      if(restore){r.draft=item.text;r.file=item.file || null;r.fileMissing=!!item.fileMissing;}
      else if(r.draft.trim()===item.text && r.file===item.file){r.draft='';r.file=null;r.fileMissing=false;}
      r.outbox=null;persist(true);notify();
    }
    async function resume() {
      if(closed)return;paused=false;setStatus('connecting');
      try {await Promise.all([refreshSessions(),refreshCapabilities()]);if(!closed){reopen();await sync();}}
      catch(error){if(!closed)setStatus('offline',error.message);}
    }
    function pause(){paused=true;markInterrupted();stopStream();setStatus('offline');persist(true);}
    async function close({clear=false}={}) {
      if(closed)return;
      closed=true;epoch++;stopStream();clearTimeout(saveTimer);
      for(const controller of requests)controller.abort();
      await persist(true);if(clear)await storage?.clear();
    }
    return {state,start,sync,select,createSession,renameSession,forkSession,deleteSession,switchProvider,refreshSessions,refreshCapabilities,canCreate,activeProvider,view,draft,send,dismissUncertain,
      receive,resume,pause,close,request,flush:()=>savedRevision===revision ? saveQueue : persist(true)};
  }
  return {create,LEGACY,providerOf};
});
