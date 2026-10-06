/* Local cache is scoped to a hash of relay URL + login secret, never the secret. */
(() => {
  'use strict';
  window.GuitingChatStore = async (base, token) => {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${base}\n${token}`));
    const scope = Array.from(new Uint8Array(digest), n => n.toString(16).padStart(2,'0')).join('');
    const journalKey='guiting_chat_drafts:'+scope;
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
      load:()=>operation('readonly',store=>store.get(scope)),
      save:value=>operation('readwrite',store=>store.put(value,scope)),
      readJournal:()=>JSON.parse(localStorage.getItem(journalKey) || 'null'),
      journal:value=>localStorage.setItem(journalKey,JSON.stringify(value)),
      favoritesSignal:'guiting_favorites_revision:'+scope,
      loadFavorites:()=>favoriteOperation('readonly',store=>store.index('scope').getAll(scope)).then(rows=>rows.map(({scope:_,...entry})=>entry)),
      putFavorite:entry=>favoriteWrite(store=>store.put({...entry,scope})),
      removeFavorite:id=>favoriteWrite(store=>store.delete([scope,id])),
      removeFavorites:ids=>favoriteWrite(store=>{for(const id of new Set(ids))store.delete([scope,id]);}),
      clear:async()=>{
        clearing=true;localStorage.removeItem(journalKey);await favoriteQueue.catch(()=>{});
        await favoriteOperation('readwrite',store=>{const request=store.index('scope').openKeyCursor(IDBKeyRange.only(scope));request.onsuccess=()=>{const cursor=request.result;if(cursor){store.delete(cursor.primaryKey);cursor.continue();}};});
        await operation('readwrite',store=>store.delete(scope));
      },
    };
  };
})();
