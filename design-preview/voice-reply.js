/* Playback of server-created voice notes only. History and playback cannot start synthesis. */
(() => {
  'use strict';
  const clips=new Map(), host=()=>window.GuiTingProviderHost;
  const space=window.GuitingVoiceSpace;
  let current=null,seat=null;
  function direction(c){
    const previous=seat?.sid===c.sid&&seat.owner===c.owner&&seat.id<c.id?seat.pose:null;
    return c.route??=space.route(c.scene,previous);
  }
  function showSpace(c){
    c.space.hidden=!space?.enabled||!c.known||['off','failed','lost','unsupported'].includes(c.mode);
    const rendering=c.mode==='loading'&&!!c.renderJob;
    c.space.disabled=(c.mode==='loading'&&!rendering)||c.mode==='pending';
    c.space.textContent=rendering?'用原声':c.wet?'双耳':'原声';
    c.space.setAttribute('aria-pressed',String(!!c.wet));
    c.space.title=rendering?'跳过双耳处理，使用原声':c.wet?'当前双耳，切换到原声':'当前原声，切换到双耳';
    c.space.setAttribute('aria-label',c.space.title);
    c.alt.hidden=c.space.hidden||!c.fallback;
  }
  function dry(c){
    c.wet=false;c.fallback=true;showSpace(c);
  }
  const visible=()=>!document.hidden&&!window.GuitingPrivacy?.locked&&!window.GuitingPrivacy?.busy&&
    document.getElementById('app-shell').dataset.page==='chat';
  const valid=c=>c.node.isConnected&&visible()&&c.owner===host()&&
    c.owner?.authenticated()&&c.owner.sessionId()===c.sid&&!window.GuitingPrivacy?.blocked?.(c.sid);
  const observe='IntersectionObserver' in window?new IntersectionObserver(entries=>{
    for(const entry of entries){
      const c=clips.get(entry.target);if(!c)continue;
      c.near=entry.isIntersecting;
      if(c.near)void check(c);
    }
  },{root:document.getElementById('message-scroll'),rootMargin:'160px'}):null;
  function element(name,className){
    const node=document.createElement(name);node.className=className;
    if(name==='button')node.type='button';
    return node;
  }
  function transcript(c,show){
    c.text.hidden=!show;
    c.toggle.setAttribute('aria-expanded',String(show));
    c.toggle.textContent=show?'收起文字':'转文字';
    c.translation?.hint();
  }
  function paint(c,mode){
    c.mode=mode;c.node.dataset.state=mode;
    const duration=c.seconds>0?c.seconds+'″':'';
    const info={
      pending:['语音生成中','生成中'],loading:['正在加载语音','加载中'],
      ready:['播放语音',duration],playing:['暂停语音',duration],paused:['继续播放',duration],
      replay:['重播语音',duration],gesture:['点击播放语音','点播放'],
      retry:['重新加载语音','再试'],failed:['语音未生成','未生成'],off:['语音已关闭','已关闭'],
      lost:['语音已移除','不可用'],unsupported:['请查看文字','看文字']
    }[mode];
    c.label.textContent=info[1];
    const label=info[0]+(duration&&info[1]===duration?'，'+c.seconds+' 秒':'');
    c.button.setAttribute('aria-label',label);c.button.title=label;
    const fallback=['failed','lost','off','unsupported'].includes(mode);
    c.button.disabled=fallback||mode==='loading'||mode==='pending';
    c.toggle.hidden=fallback;showSpace(c);
    if(fallback||mode==='retry')transcript(c,true);
  }
  function endPlayback(player){
    player.attempt++;
    player.unwatch?.();player.unwatch=null;
    window.GuitingCallAudio?.playbackSession(player,false);
  }
  function release(){
    const old=current;current=null;
    if(!old)return;
    endPlayback(old);
    old.audio.onloadedmetadata=old.audio.onplaying=old.audio.onpause=null;
    old.audio.ontimeupdate=old.audio.onended=old.audio.onerror=null;
    old.audio.pause();old.audio.removeAttribute('src');old.audio.load();
    URL.revokeObjectURL(old.url);
    old.card.wave.style.removeProperty('--vr-progress');
    paint(old.card,'ready');
  }
  function cancel(c){
    c.playToken=null;c.renderJob?.abort();c.renderJob=null;
    clearTimeout(c.timer);c.timer=null;
    c.job?.abort();c.job=null;
    if(current?.card===c)release();
  }
  function reset(){
    seat=null;
    for(const c of clips.values()){
      cancel(c);c.known=false;c.seconds=0;
      c.scene=c.route=null;c.fallback=c.wet=false;
      c.translation?.close();
      transcript(c,false);paint(c,'pending');
    }
  }
  async function read(c,action){
    const job=c.job=new AbortController();
    const timer=setTimeout(()=>job.abort(),16000);
    try{
      const result=await c.owner.request('/app/elevenlabs/voice',{
        method:'POST',headers:{'Content-Type':'application/json'},cache:'no-store',redirect:'error',
        signal:job.signal,referrerPolicy:'no-referrer',
        body:JSON.stringify({action,session_id:c.sid,message_id:c.id})
      });
      if(!result.ok)throw Error(result.status===403?'off':result.status===404?'lost':'retry');
      const value=action==='play'?await result.blob():await result.json();
      if(c.job!==job||!valid(c))return;
      if(job.signal.aborted)throw Error('retry');
      return value;
    }catch(e){
      if(c.job===job&&valid(c))paint(c,['off','lost'].includes(e.message)?e.message:'retry');
    }finally{
      clearTimeout(timer);if(c.job===job)c.job=null;
    }
  }
  async function check(c,manual=false){
    if(c.job||!valid(c)||!manual&&(c.timer||!c.near||c.mode!=='pending'))return;
    clearTimeout(c.timer);c.timer=null;
    const data=await read(c,'status');
    if(!data||!valid(c))return;
    if(data.ok===true&&data.status==='ready'&&Number.isSafeInteger(data.seconds)&&data.seconds>0){
      c.scene=space?.scene(data.scene);
      c.wet=!!(space?.enabled&&c.scene);
      c.seconds=data.seconds;c.known=true;paint(c,'ready');
      if(manual)void play(c);
    }else if(data.ok===true&&data.status==='pending'){
      paint(c,'pending');c.timer=setTimeout(()=>{c.timer=null;void check(c);},1600);
    }else paint(c,data.status==='failed'?'failed':'retry');
  }
  async function start(player){
    if(current!==player||!valid(player.card))return;
    const attempt=++player.attempt;
    function manual(){
      if(current!==player||attempt!==player.attempt)return;
      endPlayback(player);
      player.audio.pause();
      paint(player.card,'gesture');
    }
    try{
      window.GuitingCallAudio?.playbackSession(player,true);
      if(player.audio.ended)player.audio.currentTime=0;
      player.unwatch?.();
      player.unwatch=window.GuitingCallAudio?.watchPlayback(player.audio,manual);
      await player.audio.play();
    }catch(e){
      if(current!==player||attempt!==player.attempt)return;
      if(e.name==='NotAllowedError')manual();
      else if(e.name==='NotSupportedError'&&player.audio.onerror)player.audio.onerror();
      else{release();paint(player.card,'retry');}
    }
  }
  let selected=null;
  async function play(c){
    if(!valid(c)||c.job)return;
    if(selected&&selected!==c){
      cancel(selected);
      if(selected.mode==='loading')paint(selected,'ready');
    }
    selected=c;
    if(current?.card===c){
      if(!current.audio.paused){current.audio.pause();return;}
      return start(current);
    }
    if(!c.known)return check(c,true);
    release();
    const token=c.playToken=Symbol();
    paint(c,'loading');
    const blob=await read(c,'play');
    if(!blob||!valid(c)||selected!==c)return;
    if(blob.type.split(';')[0].trim()!=='audio/mpeg'||blob.size<17||blob.size>3145728){paint(c,'retry');return;}
    await output(c,token,{blob},0,true);
  }
  async function output(c,token,data,offset,autoplay){
    const {blob}=data;
    let playable=blob;
    if(space?.enabled&&c.wet){
      if(!data.mix){
        const job=c.renderJob=new AbortController();
        showSpace(c);
        data.mix=await space.render(blob,direction(c),job.signal).catch(()=>null);
        if(c.renderJob!==job||!valid(c))return;
        c.renderJob=null;
        if(job.signal.aborted){c.wet=false;data.mix=null;}
        else if(!data.mix)dry(c);
        showSpace(c);
      }
      if(data.mix)playable=data.mix.blob;
    }else if(!space?.enabled){
      playable=await window.GuitingCallAudio?.noteAudio?.(blob,c.source)||blob;
    }
    if(c.playToken!==token||selected!==c||!valid(c)||c.mode!=='loading')return;
    const audio=new Audio();
    const player=current={card:c,audio,data,url:URL.createObjectURL(playable),attempt:0};
    audio.preload='auto';
    audio.onplaying=()=>{if(current===player&&!audio.paused)paint(c,'playing');};
    audio.onpause=()=>{
      if(current!==player||audio.ended||!audio.paused||c.mode==='gesture')return;
      endPlayback(player);paint(c,'paused');
    };
    audio.ontimeupdate=()=>{
      if(current===player&&audio.duration>0)
        c.wave.style.setProperty('--vr-progress',Math.min(100,100*audio.currentTime/audio.duration)+'%');
    };
    audio.onended=()=>{
      if(current!==player)return;
      if(c.wet&&data.mix&&valid(c))
        seat={sid:c.sid,id:c.id,owner:c.owner,pose:data.mix.end};
      endPlayback(player);c.wave.style.removeProperty('--vr-progress');paint(c,'replay');
    };
    let fallback=playable!==blob;
    audio.onerror=()=>{
      if(current!==player)return;
      if(fallback&&valid(c)){
        fallback=false;endPlayback(player);URL.revokeObjectURL(player.url);
        if(c.wet){dry(c);data.mix=null;}
        audio.src=player.url=URL.createObjectURL(blob);
        if(autoplay)void start(player);
        else paint(c,'paused');
        return;
      }
      release();paint(c,'retry');
    };
    if(offset>0)audio.onloadedmetadata=()=>{
      if(current!==player)return;
      audio.onloadedmetadata=null;
      try{audio.currentTime=Math.min(offset,Math.max(0,audio.duration-.03));}catch{}
    };
    audio.src=player.url;
    if(autoplay)await start(player);
    else paint(c,offset?'paused':'ready');
  }
  function switchSpace(c){
    if(!space?.enabled||!valid(c)||c.space.disabled||!c.known)return;
    // Explicit bypass retains this authorized play. Teardown instead invalidates
    // the job and token before its asynchronous continuation can start playback.
    if(c.renderJob){c.renderJob.abort();return;}
    c.wet=!c.wet;c.fallback=false;showSpace(c);
    if(current?.card!==c)return;
    // Swap from the already authorized bytes, never refetch or start synthesis.
    const {audio,data}=current;
    const offset=audio.ended?0:audio.currentTime||0,autoplay=!audio.paused&&!audio.ended;
    release();paint(c,'loading');
    const token=c.playToken=Symbol();
    void output(c,token,data,offset,autoplay);
  }
  function card(m,text,sid){
    const node=element('div','vr-note'),button=element('button','vr-play'),glyph=element('span','vr-glyph');
    const wave=element('span','vr-wave'),label=element('span','vr-length'),toggle=element('button','vr-text');
    glyph.setAttribute('aria-hidden','true');wave.setAttribute('aria-hidden','true');
    for(const h of [6,13,9,17,24,14,8,14,21,12,6,11,18,24,13,9,17,12,6,11,19,22,13,8,12,6]){
      const bar=document.createElement('i');bar.style.height=h+'px';wave.append(bar);
    }
    const headset=element('button','vr-space'),alt=element('span','vr-space-alt');
    alt.setAttribute('role','status');alt.textContent='双耳处理暂不可用，已保留原声。';
    button.append(glyph,wave,label);node.append(button,headset,toggle,alt);
    const c={node,button,wave,label,toggle,text,sid,id:m.id,owner:host(),seconds:0,known:false,near:!observe};
    c.space=headset;c.alt=alt;headset.onclick=()=>switchSpace(c);
    clips.set(node,c);
    text.id='vr-transcript-'+m.id;toggle.setAttribute('aria-controls',text.id);
    button.onclick=()=>void play(c);
    toggle.onclick=()=>transcript(c,text.hidden);
    c.source=m.text;
    c.translation=window.GuitingVoiceTranslate?.attach(node,text,()=>valid(c));
    c.unsupported=m.meta.voice_reply<0;
    transcript(c,false);paint(c,c.unsupported?'unsupported':'pending');
    if(!c.unsupported)observe?.observe(node);
    return node;
  }
  function update(){
    for(const [node,c] of clips){
      if(!node.isConnected){
        c.translation?.dispose();cancel(c);observe?.unobserve(node);clips.delete(node);
        if(selected===c)selected=null;
      }else if(!valid(c)){c.translation?.close();cancel(c);}
      else if(c.near&&!c.unsupported)void check(c);
    }
  }
  function mount(article,m,text,sid){
    const existing=article.querySelector('.vr-note');
    const previous=clips.get(existing);
    if(previous&&previous.sid===sid&&previous.source===m.text&&previous.owner===host())return existing;
    previous?.translation?.dispose();
    return card(m,text,sid);
  }
  function leave(){
    selected=null;reset();
    for(const c of clips.values())if(c.unsupported)paint(c,'unsupported');
  }
  for(const event of ['guiting:page-change','guiting:privacy-change','guiting:auth-change','guiting:voice-change','pagehide'])
    window.addEventListener(event,()=>{leave();queueMicrotask(update);},true);
  window.addEventListener('guiting:headphones',()=>{
    stop();seat=null;
    for(const c of clips.values()){
      c.route=null;c.fallback=false;c.wet=!!(space?.enabled&&c.scene);showSpace(c);
    }
  });
  document.addEventListener('visibilitychange',()=>{if(document.hidden)leave();else update();});
  window.addEventListener('pageshow',update);
  window.addEventListener('online',update);
  function stop(){
    if(selected?.mode==='loading'){
      cancel(selected);paint(selected,'ready');
    }
    selected=null;release();
  }
  window.GuitingVoiceReply=Object.freeze({mount,update,stop});
})();
