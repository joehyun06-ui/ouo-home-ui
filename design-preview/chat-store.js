/* Local cache is scoped to a hash of relay URL + login secret, never the secret. */
(() => {
  'use strict';
  window.GuitingChatStore = async (base, token) => {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${base}\n${token}`));
    const scope = Array.from(new Uint8Array(digest), n => n.toString(16).padStart(2,'0')).join('');
    const journalKey='guiting_chat_drafts:'+scope;
    let database;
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
    return {
      load:()=>operation('readonly',store=>store.get(scope)),
      save:value=>operation('readwrite',store=>store.put(value,scope)),
      readJournal:()=>JSON.parse(localStorage.getItem(journalKey) || 'null'),
      journal:value=>localStorage.setItem(journalKey,JSON.stringify(value)),
      clear:()=>{localStorage.removeItem(journalKey);return operation('readwrite',store=>store.delete(scope));},
    };
  };
})();
