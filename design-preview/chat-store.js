/* Local cache is scoped to a hash of relay URL + login secret, never the secret. */
(() => {
  'use strict';
  window.GuitingChatStore = async (base, token) => {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${base}\n${token}`));
    const scope = Array.from(new Uint8Array(digest), n => n.toString(16).padStart(2,'0')).join('');
    const journalKey='guiting_chat_drafts:'+scope;
    // Only this tab should resume a tap which has not sent its interrupt yet.
    // Store no attachment, draft, access token or chat content here.
    const stopKey='guiting_unsent_image_stop:'+scope;
    let database, favoriteDatabase, favoriteQueue=Promise.resolve(), clearing=false;
    function open() {
      if (database) return database;
      database = new Promise((resolve,reject) => {
        const request = indexedDB.open('guiting_chat_v1',1);
        request.onupgradeneeded = () => request.result.createObjectStore('accounts');
        request.onsuccess = () => { const db=request.result; db.onversionchange=()=>{db.close();database=null;}; resolve(db); };
        request.onerror = () => { database=null;reject(request.error); };
        request.onblocked = () => { database=null;reject(new Error('storage_blocked')); };
      });
      return database;
    }
    async function operation(mode, task) {
      const db=await open();
      return new Promise((resolve,reject) => {
        const tx=db.transaction('accounts',mode), request=task(tx.objectStore('accounts'));
        tx.oncomplete=()=>resolve(request.result);
        tx.onerror=tx.onabort=()=>reject(tx.error || new Error('storage_failed'));
      });
    }
    const prepKey=(id,key)=>'preparation:'+scope+':'+id+':'+key;
    async function preparationWrite(task){const db=await open();return new Promise((resolve,reject)=>{const tx=db.transaction('accounts','readwrite'),store=tx.objectStore('accounts');let value;const safe=fn=>()=>{try{fn();}catch(error){tx.abort();reject(error);}};try{task(store,result=>value=result,safe);}catch(error){tx.abort();reject(error);return;}tx.oncomplete=()=>resolve(value);tx.onerror=tx.onabort=()=>reject(tx.error||new Error('preparation_storage'));});}
    function claimPreparation(id,key){return preparationWrite((store,done,safe)=>{const req=store.get(prepKey(id,key));req.onsuccess=safe(()=>{const old=req.result;if(old?.key===key){done({claimed:false,status:old.status});return;}store.put({key,status:'reading'},prepKey(id,key));done({claimed:true,status:'reading'});});});}
    function finishPreparation(id,key,status){return preparationWrite((store,done,safe)=>{const req=store.get(prepKey(id,key));req.onsuccess=safe(()=>{if(req.result?.key===key)store.put({key,status},prepKey(id,key));done(true);});});}
    function savePreparedDraft(id,key,record){return preparationWrite((store,done,safe)=>{const claim=store.get(prepKey(id,key));claim.onsuccess=safe(()=>{if(claim.result?.key!==key||claim.result.status!=='reading'){done(false);return;}const request=store.get(scope);request.onsuccess=safe(()=>{
      const value=request.result,room=value?.rooms?.find(([sid])=>sid===id)?.[1],journal=JSON.parse(localStorage.getItem(journalKey)||'null'),cached=journal?.rooms?.find(([sid])=>sid===id)?.[1];
      if(!room||room.autoPrepare!==true||cached?.autoPrepare===false||room.continuation||room.continuationDraft||cached?.continuation||cached?.continuationDraft){done(false);return;}
      room.continuationDraft=structuredClone(record);room.prepAttempt={key,status:'ready'};store.put(value,scope);store.put({key,status:'ready'},prepKey(id,key));
      if(cached){cached.continuationDraft=structuredClone(record);cached.prepAttempt={key,status:'ready'};localStorage.setItem(journalKey,JSON.stringify(journal));}done(true);
    });});});}
    const rolloverKey=id=>'rollover:'+scope+':'+id;
    // Independent records keep stale tabs and delayed chat snapshots from
    // replaying, replacing or removing another tab's pending messages.
    const queuePrefix='pending:'+scope+':', queueSignal='guiting_pending:'+scope;
    const queueRange=prefix=>IDBKeyRange.bound(prefix,prefix+'\uffff');
    const sessionPrefix=id=>queuePrefix+encodeURIComponent(id)+':';
    function loadPending(){
      return operation('readonly',store=>store.getAll(queueRange(queuePrefix)));
    }
    async function changePending(item,expected,action){
      if(clearing)throw Error('queue_closed');
      const key=sessionPrefix(item.sid)+item.request_id;
      const changed=await preparationWrite((store,done,safe)=>{
        if(clearing)throw Error('queue_closed');
        const read=store.get(key);
        read.onsuccess=safe(()=>{
          if((read.result?.phase??null)!==expected){done(false);return;}
          if(action==='remove')store.delete(key);
          else store.put(item,key);
          done(true);
        });
      });
      if(changed)try{localStorage.setItem(queueSignal,crypto.randomUUID());}catch{}
      return changed;
    }
    const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
    function rolloverClaim(id){return operation('readonly',store=>store.get(rolloverKey(id)));}
    function reserveRollover(id,approval,attempt){return preparationWrite((store,done,safe)=>{const claim=store.get(rolloverKey(id));claim.onsuccess=safe(()=>{if(claim.result){done(false);return;}const req=store.get(scope);req.onsuccess=safe(()=>{
      const value=req.result,journal=JSON.parse(localStorage.getItem(journalKey)||'null'),root=value?.rooms?.find(([sid])=>sid===id)?.[1],cached=journal?.rooms?.find(([sid])=>sid===id)?.[1],version=approval.packet.source_version_id;
      const source=value?.rooms?.find(([sid])=>sid===version)?.[1],draft=journal?.rooms?.find(([sid])=>sid===version)?.[1];
      const empty=r=>r&&!r.draft&&!r.file&&!r.fileTag&&!r.fileMissing&&!r.retainedAttachments?.length&&!r.outbox;
      if(!root||!cached||!source||!draft||!root.keepChat||!cached.keepChat||!same(root.autoRollover,approval)||!same(cached.autoRollover,approval)||!same(root.continuationDraft,approval.packet)||!same(cached.continuationDraft,approval.packet)||root.continuation||cached.continuation||source.cursor!==approval.cursor||!empty(source)||!empty(draft)||(value.versionSelections?.[id]||id)!==version||attempt.request_id!==approval.request_id||attempt.source_version_id!==version||attempt.text!==approval.packet.text.trim()||attempt.auto_rollover!==true){done(false);return;}
      root.continuation=structuredClone(attempt);cached.continuation=structuredClone(attempt);store.put(value,scope);store.put({root_id:id,attempt:structuredClone(attempt)},rolloverKey(id));localStorage.setItem(journalKey,JSON.stringify(journal));done(true);
    });});});}
    // Separate from the chat snapshot and ordinary favorites. A second tab
    // cannot overwrite a new protection level using an old edit form.
    const keepsakePrefix='keepsake:'+scope+':';
    const keepsakeSignal='guiting_keepsakes_revision:'+scope;
    // A server snapshot can be read offline, never uploaded as pending work.
    const snapshotKey='keepsake-snapshot:'+scope;
    async function cacheKeepsakes(snapshot,guard){
      return preparationWrite((store,done,safe)=>{
        const request=store.get(snapshotKey);
        request.onsuccess=safe(()=>{
          if(clearing||!guard())throw Error('unavailable');
          if(!request.result||request.result.version<=snapshot.version)store.put(snapshot,snapshotKey);
          done(true);
        });
      });
    }
    async function commitKeepsake(key,expected,next,guard){
      const id=keepsakePrefix+key;
      if(clearing||!guard())throw Error('unavailable');
      await preparationWrite((store,done,safe)=>{
        const read=store.get(id);
        read.onsuccess=safe(()=>{
          if(clearing||!guard())throw Error('unavailable');
          if(expected===null ? read.result!==undefined : read.result?.revision!==expected)throw Error('conflict');
          if(next===null)store.delete(id);
          else store.put(next,id);
          done(true);
        });
      });
      try{localStorage.setItem(keepsakeSignal,crypto.randomUUID());}catch{/* Re-read when opening. */}
    }
    function openFavorites(){
      if(favoriteDatabase)return favoriteDatabase;
      favoriteDatabase=new Promise((resolve,reject)=>{
        const request=indexedDB.open('guiting_favorites_v1',1);
        request.onupgradeneeded=()=>request.result.createObjectStore('favorites',{keyPath:['scope','id']}).createIndex('scope','scope');
        request.onsuccess=()=>{const db=request.result;db.onversionchange=()=>{db.close();favoriteDatabase=null;};resolve(db);};
        request.onerror=request.onblocked=()=>{favoriteDatabase=null;reject(new Error('favorites_storage_unavailable'));};
      });return favoriteDatabase;
    }
    async function favoriteOperation(mode,task){
      const db=await openFavorites();
      return new Promise((resolve,reject)=>{
        const tx=db.transaction('favorites',mode);let request;
        try{request=task(tx.objectStore('favorites'));}catch(error){tx.abort();reject(error);return;}
        tx.oncomplete=()=>resolve(request?.result);tx.onerror=tx.onabort=()=>reject(tx.error||new Error('favorites_storage_failed'));
      });
    }
    function favoriteWrite(task){
      if(clearing)return Promise.reject(new Error('favorites_logged_out'));
      const operation=favoriteQueue.catch(()=>{}).then(()=>favoriteOperation('readwrite',task));favoriteQueue=operation;return operation;
    }
    return {
      claimPreparation,finishPreparation,savePreparedDraft,rolloverClaim,reserveRollover,
      loadPending,changePending,queueSignal,privacyScope:scope,
      keepsakeSignal,commitKeepsake,cacheKeepsakes,
      keepsakeSnapshot:()=>operation('readonly',store=>store.get(snapshotKey)),
      loadKeepsakes:()=>operation('readonly',store=>store.getAll(queueRange(keepsakePrefix))),
      load:()=>operation('readonly',store=>store.get(scope)),
      save:value=>preparationWrite((store,done)=>{
        store.put(value,scope);
        for(const id of value.deletedIds||[]){
          store.delete(rolloverKey(id));
          store.delete(queueRange(sessionPrefix(id)));
        }
        done(true);
      }),
      readJournal:()=>JSON.parse(localStorage.getItem(journalKey) || 'null'),
      journal:value=>localStorage.setItem(journalKey,JSON.stringify(value)),
      readImageStops:()=>JSON.parse(sessionStorage.getItem(stopKey)||'[]'),
      saveImageStops:rows=>rows.length ? sessionStorage.setItem(stopKey,JSON.stringify(rows)) : sessionStorage.removeItem(stopKey),
      favoritesSignal:'guiting_favorites_revision:'+scope,
      loadFavorites:()=>favoriteOperation('readonly',store=>store.index('scope').getAll(scope)).then(rows=>rows.map(({scope:_,...entry})=>entry)),
      putFavorite:entry=>favoriteWrite(store=>store.put({...entry,scope})),
      removeFavorite:id=>favoriteWrite(store=>store.delete([scope,id])),
      removeFavorites:ids=>favoriteWrite(store=>{for(const id of new Set(ids))store.delete([scope,id]);}),
      clear:async()=>{
        try{sessionStorage.removeItem(stopKey);}catch{}
        clearing=true;localStorage.removeItem(journalKey);await favoriteQueue.catch(()=>{});
        await operation('readwrite',store=>{
          store.delete(queueRange(keepsakePrefix));
          store.delete(snapshotKey);
          return store.delete(queueRange(queuePrefix));
        });
        await favoriteOperation('readwrite',store=>{const request=store.index('scope').openKeyCursor(IDBKeyRange.only(scope));request.onsuccess=()=>{const cursor=request.result;if(cursor){store.delete(cursor.primaryKey);cursor.continue();}};});
        await preparationWrite((store,done)=>{store.delete(scope);for(const prefix of ['preparation:'+scope+':','rollover:'+scope+':']){const cursor=store.openKeyCursor(IDBKeyRange.bound(prefix,prefix+'\uffff'));cursor.onsuccess=()=>{if(cursor.result){store.delete(cursor.result.primaryKey);cursor.result.continue();}};}done(true);});
      },
    };
  };
})();
