/* This worker owns only /design-preview/. Bump CACHE whenever a shell asset
   changes. Private API/SSE/uploads and token-bearing URLs never enter this cache. */
'use strict';
const CACHE = 'guiting-preview-shell-20261227-time-sense-v1';
const PREFIX = 'guiting-preview-shell-';
const ROOT = new URL('./', self.location.href);
const SHELL = new URL('index.html', ROOT).href;
const ASSETS = [
  'voice-space.js','voice-space-worker.js','voice-space-ir.js',
  'voice-translate.js','voice-translate-worker.js','voice-translate-assets.js','vendor/bergamot-translator.js',
  'records.js','records.css','web-call.js','call-scene.js','call-audio.js','call-pcm.js','web-call.css',
  'watch.js','watch.css',
  'journal.js','journal.css',
  'native-feel.js','native-feel.css',
  'circle.js','circle.css',
  'stickers.js','stickers.css',
  'blackbox.js','blackbox.css','handoff.js','handoff.css','listening.js','listening.css','shared-pages.js','shared-pages.css',
  'keepsake-data.js','keepsakes.js','keepsakes.css','bubbles.js','bubbles.css',
  'index.html','manifest.webmanifest','preview.css','appearance.css','live-chat.css','public-process.css','inner-trace.css','pwa.css','privacy.css','privacy-core.js','notification-policy.js','privacy.js','portable-data.js','portable.js','portable.css',
  'mcp-chat.js','mcp-chat.css','usage-ledger-data.js','usage-ledger.js','usage-ledger.css','home-data.js','home-features.js','home-features.css','continuation-editor.js','continuation-links.js','continuation-outcomes.js','continuation-history.js','continuation-search.js','context-stages.js','session-context.js','session-context.css','branch-map.js','branch-map.css','worldbook.js','worldbook.css','skill-zip.js','core-settings.js','core-settings.css','nest.js','nest.css','interaction-mode.js','interaction-mode.css','mirror.js','mirror.css','moment.js','moment.css','private-room.js','private-room.css','elevenlabs.js','voice-reply.js','elevenlabs.css','memory-evidence.js','memory-confirm-review.js',
  'message-markdown.js','message-markdown.css','message-rewrite.js','../voice-question.js','vendor/markdown-it-15.0.2.min.js',
  'preview.js','appearance.js','settings-data.js','workspace-settings.js','usage-data.js',
  'login-store.js','chat-store.js','context-copy.js','continuous-chat.js','chat-client.js','public-process.js','inner-trace.js','live-chat.js','account-usage.js','pwa.js',
  '../runtime-config.js','../api-client.js','../provider-settings.js',
  'icons/bunny-192-20261004.png','icons/bunny-512-20261004.png',
  'icons/bunny-apple-20261004.png','icons/bunny-favicon-20261004.png',
    'tokens.css', 'layout-shell.css', 'relic-desktop.css', 'relic-desktop.js',
    'relic-assets/01_clock_wall_round.png', 'relic-assets/02_will_clock_ivory.png', 'relic-assets/04_star_spark_ivory.png', 'relic-assets/05_intertwined_antlers_s.png',
    'relic-assets/09_raven.png', 'relic-assets/10_moth.png', 'relic-assets/11_oval_lamb_frame.png', 'relic-assets/12_oval_skull_frame.png',
    'relic-assets/13_heart_padlock.png', 'relic-assets/15_single_antler.png', 'relic-assets/18_human_tree_card.png', 'relic-assets/24_this_is_my_design_text.png',
    'relic-assets/26_satin_bow_heart.png', 'relic-assets/34_moth_eye_heart.png', 'relic-assets/35_skull_tile_fragment.png', 'relic-assets/37_bat_book_page.png',
    'relic-assets/38_glasses_ivory.png', 'relic-assets/44_butterflies_cluster.png', 'relic-assets/45_full_moon.png', 'relic-assets/dock4_antique_keyhole.png',
    'relic-assets/hero_chapel_medallion_hd.png', 'relic-assets/hero_dried_roses.png', 'relic-assets/widget_hero_study_desk.jpg', 'relic-assets/widget_music_plate.jpg',
    'relic-assets/icon_01_favorites.png', 'relic-assets/icon_02_relationship.png', 'relic-assets/icon_03_moment.png', 'relic-assets/icon_04_shared.png', 'relic-assets/icon_05_model.png', 'relic-assets/icon_06_voice.png', 'relic-assets/icon_07_memory.png', 'relic-assets/icon_08_memory_store.png', 'relic-assets/icon_09_mcp.png', 'relic-assets/icon_10_worldbook.png', 'relic-assets/icon_11_appearance.png', 'relic-assets/icon_12_privacy.png', 'relic-assets/icon_13_export.png', 'relic-assets/icon_14_install.png', 'relic-assets/private_hero_clean.jpg',
    'relic-assets/mirror_locket.png', 'relic-assets/moment_me_wings.jpg', 'relic-assets/moment_ai_statue.png', 'relic-assets/moment_xinchao_hands.jpg',
    'relic-assets/avatar_frame_angel.png', 'relic-assets/avatar_frame_bow_paw.png'
].map(path=>new URL(path,ROOT).href);
const STATIC = new Set(ASSETS);
const shellMarker = '<meta name="guiting-shell" content="paper-pwa">';

async function validAsset(url, response, html) {
  if(!response.ok || response.redirected || response.type==='opaque')return false;
  const path=new URL(url).pathname, type=response.headers.get('Content-Type') || '';
  if(url===SHELL)return type.includes('text/html') && (html ?? await response.clone().text()).includes(shellMarker);
  if(path.endsWith('.js'))return /javascript/.test(type);
  if(path.endsWith('.css'))return type.includes('text/css');
  if(path.endsWith('.png'))return type.includes('image/png');
  if(path.endsWith('.jpg')||path.endsWith('.jpeg'))return type.includes('image/jpeg');
  if(path.endsWith('.webmanifest'))return /json|manifest/.test(type);
  return false;
}
async function fillCache(){
  // Validate every response before publishing the bundle. Login redirects,
  // error pages and failed downloads cannot replace the working offline UI.
  async function fetchAsset(url){
    const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),15000);
    try{
      const response=await fetch(new Request(url,{cache:'reload',credentials:'same-origin',signal:controller.signal}));
      // Drain each body immediately so queued downloads cannot be blocked by
      // unconsumed response streams while the whole bundle is being validated.
      const body=await response.arrayBuffer();
      if(!await validAsset(url,response,url===SHELL?new TextDecoder().decode(body):undefined))throw new Error('shell_asset_unavailable');
      return [url,new Response(body,{status:response.status,statusText:response.statusText,headers:response.headers})];
    }finally{clearTimeout(timer);}
  }
  // The browser queues requests on slow links. Start each deadline only
  // when a download slot opens, without caching a partially checked build.
  const assets=[];
  let next=0;
  async function download(){
    while(next<ASSETS.length){
      const index=next++;
      try{assets[index]=await fetchAsset(ASSETS[index]);}
      catch(error){next=ASSETS.length;throw error;}
    }
  }
  await Promise.all(Array.from({length:Math.min(10,ASSETS.length)},download));
  const cache=await caches.open(CACHE);
  await Promise.all(assets.map(([url,response])=>cache.put(url,response)));
}
self.addEventListener('install',event=>{
  event.waitUntil((async()=>{
    try{await fillCache();}catch(error){await caches.delete(CACHE);throw error;}
    // Updates wait for explicit approval or for all old windows to close.
  })());
});
self.addEventListener('activate',event=>event.waitUntil((async()=>{
  for(const name of await caches.keys())if(name.startsWith(PREFIX)&&name!==CACHE)await caches.delete(name);
  await self.clients.claim();
})()));
self.addEventListener('message',event=>{
  if(event.data?.type==='GUITING_APPLY_UPDATE')event.waitUntil(self.skipWaiting());
  if(event.data?.type==='GUITING_CACHE_STATUS')event.waitUntil((async()=>{
    const cache=await caches.open(CACHE), ready=(await Promise.all(ASSETS.map(url=>cache.match(url)))).every(Boolean);
    event.ports[0]?.postMessage({ready,version:CACHE});
  })());
  if(event.data?.type==='GUITING_REPAIR_CACHE')event.waitUntil((async()=>{
    try{await fillCache();event.ports[0]?.postMessage({ready:true,version:CACHE});}
    catch{event.ports[0]?.postMessage({ready:false,version:CACHE});}
  })());
});
function navigationAllowed(url){
  if(![ROOT.pathname,new URL('index.html',ROOT).pathname].includes(url.pathname))return false;
  for(const [key,value] of url.searchParams){
    if(key==='page'&&['desktop','chat','list','profile','saved'].includes(value))continue;
    if(key==='view'&&value==='desktop')continue;
    if(key==='source'&&value==='homescreen')continue;
    return false;
  }
  return true;
}
async function navigation(request){
  const cached=await (await caches.open(CACHE)).match(SHELL);
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),4500);
  try{
    const response=await fetch(request,{signal:controller.signal});
    if(response.status>=500&&cached)return cached;
    // Honor an explicit authentication wall. Do not replace a 401, redirect or
    // login page with a cached shell when the host revokes access.
    if(!await validAsset(SHELL,response))return response;
    // Keep the document and scripts from the same installed bundle until the
    // user applies an update; never mix a new HTML page with old cached scripts.
    return cached || response;
  }catch(error){if(cached)return cached;throw error;}
  finally{clearTimeout(timer);}
}
// Only a controlled player tab can service media ranges. The page holds the
// login and the source handle. Never put either, or any bytes, into the cache.
async function watchRange(event, match) {
  const fail=code=>new Response(null,{status:code,headers:{'Cache-Control':'private, no-store'}});
  const size=Number(match[2]),range=event.request.headers.get('Range');
  const parts=/^bytes=(\d+)-(\d*)$/.exec(range||'bytes=0-');
  if(!parts||!size||size>16*1024**3||!event.clientId)return fail(416);
  const start=Number(parts[1]),end=Math.min(size-1,parts[2]?Number(parts[2]):size-1);
  if(start>end)return fail(416);
  const client=await self.clients.get(event.clientId);
  if(!client||!client.url.startsWith(ROOT.href))return fail(403);
  // WebKit can treat an artificially shortened 206 as the end of the movie
  // on an early seek. Stream exactly the requested range, in bounded pulls.
  let offset=start,stopped=false,cancelPiece;
  const stream=new ReadableStream({
    async pull(controller){
      if(stopped)return;
      const last=Math.min(end,offset+2097151),ch=new MessageChannel();
      let timer;
      try{
        const answer=new Promise(resolve=>{
          cancelPiece=()=>resolve(null);
          timer=setTimeout(cancelPiece,18000);
          ch.port1.onmessage=e=>resolve(e.data);
        });
        client.postMessage({type:'GUITING_WATCH_RANGE',token:match[1],start:offset,end:last},[ch.port2]);
        const bytes=await answer;
        if(stopped)return;
        if(!(bytes instanceof ArrayBuffer)||bytes.byteLength!==last-offset+1){
          controller.error(new Error('watch_range_unavailable'));return;
        }
        offset=last+1;
        controller.enqueue(new Uint8Array(bytes));
        if(offset>end)controller.close();
      }finally{clearTimeout(timer);ch.port1.close();cancelPiece=null;}
    },
    cancel(){stopped=true;cancelPiece?.();}
  },{highWaterMark:0});
  return new Response(stream,{status:range?206:200,headers:{
    'Content-Type':'video/mp4','Content-Length':String(end-start+1),'Accept-Ranges':'bytes',
    ...(range?{'Content-Range':'bytes '+start+'-'+end+'/'+size}:{}),
    'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'
  }});
}
self.addEventListener('fetch',event=>{
  const request=event.request,url=new URL(request.url);
  if(request.method!=='GET'||url.origin!==ROOT.origin||request.headers.has('Authorization'))return;
  if(url.href.startsWith(ROOT.href+'watch-stream/')&&!url.search){
    const match=/^watch-stream\/([a-f0-9]{32})\/(\d{1,11})\.mp4$/.exec(url.href.slice(ROOT.href.length));
    if(match&&request.destination==='video')event.respondWith(watchRange(event,match));
    return;
  }
  if(request.mode==='navigate'){
    if(navigationAllowed(url))event.respondWith(navigation(request));
    return;
  }
  if(!STATIC.has(url.href))return;
  event.respondWith((async()=>{
    const cached=await (await caches.open(CACHE)).match(url.href);
    return cached || fetch(request);
  })());
});



// Notifications are display-only. Unpaired, malformed and old relay payloads
// never supply a title, link or message text to the lock screen.
if(typeof importScripts==='function')importScripts('./notification-policy.js');
self.addEventListener('push',event=>event.waitUntil((async()=>{
  let data={},body='你有一条新消息';
  try{
    data=event.data?.json()||{};
    body=self.GuitingNoticePolicy.preview(await self.GuitingNoticePolicy.read(),data);
  }catch{/* A missing policy can only produce a generic alert. */}
  await self.registration.showNotification('归汀',{body,icon:'./icons/bunny-192-20261004.png',
    ...(Number.isSafeInteger(data?.id)?{tag:'guiting-reply-'+data.id}:{})});
})()));
self.addEventListener('notificationclick',event=>{
  event.notification.close();
  event.waitUntil((async()=>{
    const windows=await self.clients.matchAll({type:'window'});
    const target=windows.find(client=>client.url.startsWith(ROOT.href));
    if(target)return target.focus();
    return self.clients.openWindow(ROOT.href);
  })());
});
