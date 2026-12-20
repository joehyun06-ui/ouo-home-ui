/* Device-local appearance only. IndexedDB stores preferences and image/font bytes atomically; legacy Blobs remain readable. */
(() => {
  'use strict';
  const $ = selector => document.querySelector(selector);
  const $$ = selector => [...document.querySelectorAll(selector)];
  const root = document.documentElement;
  const legacyKey = 'guiting_design_preview_v2';
  const syncKey = 'guiting_design_appearance_revision';
  const defaults = {palette:'pink', material:'paper', pattern:'dots', fontSize:15, avatars:true, humanAvatar:true, aiAvatar:true, humanFrame:'none', aiFrame:'none', font:'system', wallpaperOpacity:60, wallpaperBlur:0, wallpaperFit:'cover'};
  const enums = {palette:['pink','milk'], material:['paper','glass'], pattern:['dots','plain'], font:['system','sans','serif','custom'], wallpaperFit:['cover','contain'], humanFrame:['none','angel','bow-paw'], aiFrame:['none','angel','bow-paw']};
  const fontStacks = {
    system:'"Hiragino Maru Gothic ProN",ui-rounded,-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif',
    sans:'Arial,"Helvetica Neue","PingFang SC","Microsoft YaHei",sans-serif',
    serif:'Georgia,"Songti SC","Noto Serif CJK SC",SimSun,serif'
  };
  const assetKeys = ['font','human','ai','wallpaper'];
  const imageTypes = ['image/jpeg','image/png','image/webp','image/gif'];
  const emptyAssets = () => ({font:null,human:null,ai:null,wallpaper:null});
  let db = null, busy = true, loadedFont = null, saveQueue = Promise.resolve(), changeId = 0;
  let state = {prefs:{...defaults},assets:emptyAssets()};
  const assetUrls = {human:'',ai:'',wallpaper:''};
  const controls = $('#appearance-controls');

  function cleanPrefs(value) {
    const prefs = {...defaults};
    if (!value || typeof value !== 'object') return prefs;
    for (const [key,values] of Object.entries(enums)) if (values.includes(value[key])) prefs[key] = value[key];
    for (const [key,min,max,step] of [['fontSize',14,20,1],['wallpaperOpacity',15,100,5],['wallpaperBlur',0,12,1]]) {
      if (Number.isInteger(value[key]) && value[key] >= min && value[key] <= max && value[key] % step === 0) prefs[key] = value[key];
    }
    // V115 and earlier only persisted the shared switch. It remains readable
    // by older shells, but a role edit must not overwrite the other role.
    for (const key of ['humanAvatar','aiAvatar']) {
      prefs[key] = typeof value[key]==='boolean' ? value[key] : value.avatars!==false;
    }
    prefs.avatars = prefs.humanAvatar || prefs.aiAvatar;
    return prefs;
  }
  try { state.prefs = cleanPrefs(JSON.parse(localStorage.getItem(legacyKey) || '{}')); } catch { /* Defaults work without storage. */ }
  function feedback(text,error=false) {
    $('#appearance-feedback').textContent = text;
    $('#appearance-feedback').dataset.error = String(error);
  }
  function lock(value) { busy = value; controls.disabled = value; controls.setAttribute('aria-busy',String(value)); }
  function safeName(name) { return String(name || '自定义文件').replace(/[\u0000-\u001f\u007f]/g,'').slice(0,160); }
  function readRecord(record) {
    const next = {prefs:cleanPrefs(record?.prefs),assets:emptyAssets()};
    for (const key of assetKeys) {
      const asset = record?.assets?.[key];
      const blob=asset?.blob instanceof Blob?asset.blob:asset?.bytes instanceof ArrayBuffer?new Blob([asset.bytes],{type:typeof asset.type==='string'?asset.type:''}):null;
      if (blob && blob.size > 0 && blob.size <= (key === 'font' ? 20 : 12)*1024*1024 && (key === 'font' || imageTypes.includes(blob.type))) {
        next.assets[key] = {blob,name:safeName(asset.name)};
      }
    }
    if (!next.assets.font && next.prefs.font === 'custom') next.prefs.font = 'system';
    return next;
  }
  function openDatabase() {
    return new Promise((resolve,reject) => {
      const request = indexedDB.open('guiting_design_appearance',1);
      request.onupgradeneeded = () => request.result.createObjectStore('settings');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(new Error('无法打开本机存储'));
      request.onblocked = () => reject(new Error('请关闭其他预览页后重试'));
    });
  }
  function readSaved() {
    return new Promise((resolve,reject) => {
      const request = db.transaction('settings','readonly').objectStore('settings').get('appearance');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(new Error('无法读取本机外观'));
    });
  }
  async function writeSaved(snapshot,patch) {
    // Bytes avoid WebKit Blob/File serialization failures. Keep legacy Blobs readable.
    const assets={...snapshot.assets};
    for(const key of patch?.assets||assetKeys){const asset=assets[key];if(asset)assets[key]={name:asset.name,type:asset.blob.type,bytes:await asset.blob.arrayBuffer()};}
    return new Promise((resolve,reject) => {
      if (!db) { reject(new Error('浏览器未允许保存；请允许网站存储后重试')); return; }
      try {
        const transaction = db.transaction('settings','readwrite');
        const store=transaction.objectStore('settings');
        if(!patch)store.put({version:4,prefs:snapshot.prefs,assets},'appearance');
        else {
          // Merge only the edited fields inside the same read/write transaction.
          // Another open page may own a newer avatar, wallpaper or preference.
          const request=store.get('appearance');
          request.onsuccess=()=>{
            const saved=request.result;
            const next={prefs:cleanPrefs(saved?.prefs||snapshot.prefs),assets:saved?.assets?{...saved.assets}:emptyAssets()};
            for(const key of patch.assets||[])next.assets[key]=assets[key];
            for(const key of patch.prefs||[])next.prefs[key]=snapshot.prefs[key];
            next.prefs.avatars=next.prefs.humanAvatar||next.prefs.aiAvatar;
            store.put({version:4,prefs:next.prefs,assets:next.assets},'appearance');
          };
        }
        transaction.oncomplete = resolve;
        transaction.onerror = transaction.onabort = () => reject(new Error('保存失败，可能是本机空间不足；原来的图片和字体仍保留'));
      } catch { reject(new Error('保存失败，请检查网站存储或设备空间；原来的图片和字体仍保留')); }
    });
  }
  function persist(snapshot,patch) {
    // Serialize writes so a slow slider save cannot overwrite a later upload/reset.
    const operation = saveQueue.then(() => writeSaved(snapshot,patch));
    saveQueue = operation.catch(() => {});
    return operation;
  }
  function notifySaved(framesOnly=false) {
    try {
      localStorage.setItem(legacyKey,JSON.stringify(state.prefs));
      localStorage.setItem(syncKey,`${framesOnly?'frames:':''}${Date.now()}-${Math.random()}`);
    } catch { /* IndexedDB is authoritative; localStorage is only a compatibility hint. */ }
  }
  function attachAvatar(element,role) {
    element.dataset.avatarRole = role;
    element.dataset.avatarFrame = state.prefs[role+'Frame'] || 'none';
    if(element.matches('.message-avatar,.sample-avatar'))element.hidden=!state.prefs[role+'Avatar'];
    const url = assetUrls[role];
    let image = element.querySelector(':scope > img.custom-avatar');
    element.classList.toggle('has-custom-avatar',Boolean(url));
    if (!url) { image?.remove(); return; }
    if (!image) { image = document.createElement('img'); image.className = 'custom-avatar'; image.alt = ''; element.append(image); }
    if (image.getAttribute('src') !== url) image.src = url;
  }
  function render() {
    const prefs = state.prefs;
    for (const key of ['palette','material','pattern']) {
      root.dataset[key] = prefs[key];
      $$(`button[data-${key}]`).forEach(button => button.setAttribute('aria-pressed',String(button.dataset[key] === prefs[key])));
    }
    root.dataset.avatars = prefs.avatars ? 'on' : 'off';
    for(const role of ['human','ai']){
      const visible=prefs[role+'Avatar'];
      root.dataset[role+'Avatar']=visible?'on':'off';
      root.dataset[role+'Frame']=prefs[role+'Frame'];
      const button=$('#'+role+'-avatar-switch');
      button.setAttribute('aria-checked',String(visible));
      button.textContent=visible?'聊天中已显示':'聊天中已隐藏';
    }
    root.dataset.wallpaper = assetUrls.wallpaper ? 'custom' : 'paper';
    root.style.setProperty('--font-size',`${prefs.fontSize}px`);
    root.style.setProperty('--app-font',prefs.font === 'custom' && loadedFont ? `"GuitingUploaded",${fontStacks.system}` : fontStacks[prefs.font] || fontStacks.system);
    root.style.setProperty('--wallpaper-opacity',String(prefs.wallpaperOpacity/100));
    root.style.setProperty('--wallpaper-blur',`${prefs.wallpaperBlur}px`);
    root.style.setProperty('--wallpaper-fit',prefs.wallpaperFit);
    root.style.setProperty('--custom-wallpaper',assetUrls.wallpaper ? `url("${assetUrls.wallpaper}")` : 'none');
    $('#font-family').value = prefs.font;
    const custom = $('#font-family option[value="custom"]');
    custom.disabled = !state.assets.font;
    custom.textContent = state.assets.font ? '我的上传字体' : '我的字体（先上传）';
    for (const [id,key,suffix] of [['text-size','fontSize',' px'],['wallpaper-opacity','wallpaperOpacity','%'],['wallpaper-blur','wallpaperBlur','']]) {
      $(`#${id}`).value = prefs[key]; $(`#${id}-label`).value = `${prefs[key]}${suffix}`;
    }
    $('#wallpaper-fit').value = prefs.wallpaperFit;
    const shared=$('#avatar-switch'), sameVisibility=prefs.humanAvatar===prefs.aiAvatar;
    shared.setAttribute('aria-checked',String(prefs.avatars));
    shared.textContent=sameVisibility ? (prefs.avatars?'均已显示':'均已隐藏') : '部分显示';
    $('#avatar-summary').textContent=sameVisibility
      ? (prefs.avatars?'双方头像均已显示':'双方头像均已隐藏')
      : (prefs.humanAvatar?'只显示我的头像':'只显示晏川的头像');
    $('#wallpaper-adjustments').hidden = !state.assets.wallpaper;
    for (const key of assetKeys) {
      const label = $(`#${key}-file-name`), asset = state.assets[key];
      label.textContent = asset?.name || ({font:'还没有上传字体',wallpaper:'正在使用默认背景'}[key] || '默认小兔');
      label.title = asset?.name || '';
      $(`[data-remove="${key}"]`).disabled = !asset;
    }
    $$('button[data-avatar-frame-role]').forEach(button => button.setAttribute('aria-pressed',String(button.dataset.avatarFrame === prefs[button.dataset.avatarFrameRole+'Frame'])));
    $$('[data-avatar-role]').forEach(element => attachAvatar(element,element.dataset.avatarRole));
  }
  function refreshUrls(keys = ['human','ai','wallpaper']) {
    for (const key of keys) {
      const previous = assetUrls[key];
      assetUrls[key] = state.assets[key] ? URL.createObjectURL(state.assets[key].blob) : '';
      if (previous) URL.revokeObjectURL(previous);
    }
  }
  function useFont(face) {
    if (loadedFont) document.fonts.delete(loadedFont);
    loadedFont = face;
    if (face) document.fonts.add(face);
  }
  async function loadFont(blob) {
    if (!window.FontFace || !document.fonts) throw new Error('当前浏览器不支持上传字体，请选择预设字体');
    const bytes = await blob.arrayBuffer();
    const signature = [...new Uint8Array(bytes,0,Math.min(4,bytes.byteLength))].map(n => n.toString(16).padStart(2,'0')).join('');
    if (!['774f4646','774f4632','00010000','4f54544f','74727565'].includes(signature)) throw new Error('这不是有效的 WOFF2、WOFF、TTF 或 OTF 字体');
    try { return await new FontFace('GuitingUploaded',bytes).load(); }
    catch { throw new Error('字体无法读取，请换一个完整的字体文件'); }
  }
  async function prepareImage(file,key) {
    const bytes = new Uint8Array(await file.slice(0,12).arrayBuffer());
    const ascii = String.fromCharCode(...bytes);
    const valid = (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) ||
      (bytes[0] === 0x89 && ascii.slice(1,4) === 'PNG') || ascii.startsWith('GIF87a') || ascii.startsWith('GIF89a') ||
      (ascii.startsWith('RIFF') && ascii.slice(8,12) === 'WEBP');
    if (!valid) throw new Error('请选择有效的 JPG、PNG、WebP 或 GIF 图片');
    const url = URL.createObjectURL(file), image = new Image();
    try {
      image.src = url;
      try { await image.decode(); } catch { throw new Error('图片无法读取，请换一张完整的图片'); }
      const width = image.naturalWidth, height = image.naturalHeight;
      if (!width || !height || width*height > 40_000_000) throw new Error('图片尺寸过大，请先缩小到 4000 万像素以内');
      const canvas = document.createElement('canvas');
      const avatar = key !== 'wallpaper';
      const scale = Math.min(1,2048/Math.max(width,height));
      canvas.width = avatar ? 512 : Math.max(1,Math.round(width*scale));
      canvas.height = avatar ? 512 : Math.max(1,Math.round(height*scale));
      const context = canvas.getContext('2d');
      if (!context) throw new Error('浏览器无法处理图片，请重试');
      if (avatar) { const size = Math.min(width,height); context.drawImage(image,(width-size)/2,(height-size)/2,size,size,0,0,512,512); }
      else context.drawImage(image,0,0,canvas.width,canvas.height);
      const blob = await new Promise(resolve => canvas.toBlob(resolve,'image/webp',0.88));
      if (!blob || blob.size > 12*1024*1024) throw new Error('图片处理失败，请换一张较小的图片');
      return blob;
    } finally { URL.revokeObjectURL(url); }
  }
  async function setPreferences(patch) {
    if (busy) return;
    const id = ++changeId;
    state = {...state,prefs:cleanPrefs({...state.prefs,...patch})};
    render(); feedback('正在保存…');
    try {
      const keys = Object.keys(patch);
      await persist(state,{prefs:keys});
      notifySaved(keys.every(key=>key==='humanFrame'||key==='aiFrame'));
      if (id === changeId) feedback('已保存在当前设备');
    }
    catch { if (id === changeId) feedback('当前效果尚未保存，刷新后可能丢失；请检查网站存储或设备空间',true); }
  }
  const setPreference=(key,value)=>setPreferences({[key]:value});
  async function changeAsset(action) {
    if (busy) return;
    lock(true); ++changeId; feedback('正在处理，请稍候…');
    try {
      await saveQueue;
      const {next,font,patch} = await action();
      await persist(next,patch);
      state = next;
      if (font !== undefined) useFont(font);
      refreshUrls(patch ? (patch.assets||[]).filter(key=>key!=='font') : undefined); render(); notifySaved(); feedback('已保存在当前设备');
    } catch (error) { feedback(error.message || '未能保存，已保留原来的外观',true); }
    finally { lock(false); queueMicrotask(syncAppearance); }
  }
  for (const key of ['palette','material','pattern']) $$(`button[data-${key}]`).forEach(button => button.addEventListener('click',() => setPreference(key,button.dataset[key])));
  $$('button[data-avatar-frame-role]').forEach(button => button.addEventListener('click',() => setPreference(button.dataset.avatarFrameRole+'Frame',button.dataset.avatarFrame)));
  $('#font-family').addEventListener('change',event => setPreference('font',event.target.value));
  $('#wallpaper-fit').addEventListener('change',event => setPreference('wallpaperFit',event.target.value));
  for (const [id,key] of [['text-size','fontSize'],['wallpaper-opacity','wallpaperOpacity'],['wallpaper-blur','wallpaperBlur']]) $(`#${id}`).addEventListener('input',event => setPreference(key,Number(event.target.value)));
  $('#avatar-switch').addEventListener('click',() => {
    const on=!state.prefs.avatars;
    setPreferences({humanAvatar:on,aiAvatar:on});
  });
  for(const role of ['human','ai']){
    const key=role+'Avatar';
    $('#'+role+'-avatar-switch').addEventListener('click',()=>setPreference(key,!state.prefs[key]));
  }
  $$('[data-upload]').forEach(button => button.addEventListener('click',() => $(`#${button.dataset.upload}-upload`).click()));
  $$('[data-asset-input]').forEach(input => input.addEventListener('change',event => {
    const file = event.target.files[0], key = input.dataset.assetInput; input.value = '';
    if (!file) return;
    changeAsset(async () => {
      const limit = key === 'font' ? 20 : 12;
      if (!file.size || file.size > limit*1024*1024) throw new Error(`请选择 ${limit} MB 以内的非空文件`);
      let font, blob;
      if (key === 'font') { font = await loadFont(file); blob = new Blob([file],{type:file.type || 'application/octet-stream'}); }
      else blob = await prepareImage(file,key);
      const next = {prefs:{...state.prefs},assets:{...state.assets,[key]:{blob,name:safeName(file.name)}}};
      if (key === 'font') next.prefs.font = 'custom';
      const avatar=key==='human'||key==='ai';
      if (avatar) next.prefs[key+'Avatar']=next.prefs.avatars=true;
      return {next,font,patch:{assets:[key],prefs:key==='font'?['font']:avatar?[key+'Avatar']:[]}};
    });
  }));
  $$('[data-remove]').forEach(button => button.addEventListener('click',() => changeAsset(async () => {
    const key = button.dataset.remove;
    const next = {prefs:{...state.prefs},assets:{...state.assets,[key]:null}};
    if (key === 'font' && next.prefs.font === 'custom') next.prefs.font = 'system';
    return {next,font:key === 'font' ? null : undefined,patch:{assets:[key],prefs:key==='font'?['font']:[]}};
  })));
  $('#reset-appearance').addEventListener('click',() => {
    if (!confirm('恢复默认聊天外观？本机保存的字体、双方头像和壁纸也会移除。当前主题保持不变。')) return;
    changeAsset(async () => ({next:{prefs:{...defaults},assets:emptyAssets()},font:null}));
  });
  const tabs = $$('[data-appearance-tab]');
  function selectTab(button,focus=false) {
    for (const tab of tabs) { const selected = tab === button; tab.setAttribute('aria-selected',String(selected)); tab.tabIndex = selected ? 0 : -1; $(`#${tab.getAttribute('aria-controls')}`).hidden = !selected; }
    $('#appearance-dialog').scrollTop=0;
    if (focus) button.focus();
  }
  tabs.forEach((button,index) => {
    button.addEventListener('click',() => selectTab(button));
    button.addEventListener('keydown',event => {
      const destination = {ArrowRight:(index+1)%tabs.length,ArrowLeft:(index+tabs.length-1)%tabs.length,Home:0,End:tabs.length-1}[event.key];
      if (destination !== undefined) { event.preventDefault(); selectTab(tabs[destination],true); }
    });
  });
  async function restore(record) {
    const next = readRecord(record || state);
    let font = null, fontError = false;
    if (next.assets.font) {
      try { font = await loadFont(next.assets.font.blob); }
      catch { next.assets.font = null; next.prefs.font = 'system'; fontError = true; }
    }
    state = next; useFont(font); refreshUrls(); render();
    feedback(fontError ? '已恢复其他外观；原字体无法读取，请重新上传' : '外观保存在当前设备',fontError);
  }
  async function initialize() {
    render();
    try {
      db = await openDatabase();
      db.onversionchange = () => { db.close(); db = null; feedback('外观存储已更新，请刷新页面',true); };
      await restore(await readSaved());
    } catch { feedback('本机存储不可用，设置暂时无法保存',true); }
    finally { lock(false); queueMicrotask(syncAppearance); }
  }
  let pendingSync = null;
  async function syncAppearance() {
    if (!pendingSync || busy || !db || $('#appearance-dialog').open) return;
    const mode = pendingSync;
    pendingSync = null; lock(true);
    try {
      await saveQueue;
      const record = await readSaved();
      if (mode === 'frames' && record) {
        // WebKit can still be decoding the current photos and wallpaper.
        // A frame selection must leave their object URLs and the font intact.
        const {humanFrame,aiFrame} = cleanPrefs(record.prefs);
        state = {...state,prefs:{...state.prefs,humanFrame,aiFrame}};
        render();
      } else await restore(record);
    }
    catch { feedback('未能读取另一个页面的外观设置，请刷新后重试',true); }
    finally { lock(false); if (pendingSync) queueMicrotask(syncAppearance); }
  }
  window.addEventListener('storage',event => {
    if (event.key !== syncKey) return;
    // A queued upload, reset or legacy notification always needs a full read.
    if (pendingSync !== 'all') pendingSync = event.newValue?.startsWith('frames:') ? 'frames' : 'all';
    syncAppearance();
  });
  $('#appearance-dialog').addEventListener('close',syncAppearance);
  window.addEventListener('pagehide',event => {
    if (!event.persisted) { for (const url of Object.values(assetUrls)) if (url) URL.revokeObjectURL(url); db?.close(); }
  });
  const ready = initialize();
  window.GuitingAppearance = Object.freeze({attachAvatar,ready,preferences:()=>cleanPrefs(state.prefs)});
})();

