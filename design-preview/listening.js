/* NetEase plays audio in its own app. Only the authenticated relay talks to NetEase. */
(() => {
  'use strict';
  const byId = id => document.getElementById(id);
  const el = name => byId('ls-'+name);
  const dialog = byId('listen-dialog'), note = byId('listen-note'), refresh = byId('listen-refresh');
  const host = () => window.GuiTingProviderHost;
  const session = () => host()?.sessionId?.() || '';
  const allowed = () => !!host()?.authenticated() && !window.GuitingPrivacy?.locked;
  const errors = {
    login:'请先到「设置 → 模型与连接」登录归汀。',
    storage:'暂时无法读写连接信息，请稍后重试。',
    setup:'网易云组件未能启动，请重试。', invalid:'请检查输入内容。',
    expired:'网易云登录已失效，请解除连接后重新扫码。', qr_expired:'二维码已过期，请重新扫码。',
    network:'暂时连不上网易云，请稍后再试。', limited:'网易云请求过于频繁，稍后再试。',
    unconfirmed:'没有收到网易云确认，请刷新查看实际状态。', changed:'状态已改变，请刷新后再操作。',
    peer:'请填写数字 UID 或带有 id 的网易云个人主页链接。', same_account:'请填你的主号，不能与扫码账号相同。',
    order:'请在网易云切换到列表循环，并确认队列里还有其他歌。', sync:'正在重新同步播放进度…',
    elapsed:'等待已结束。需要时可以重新开始。', other_room:'晏川的账号已在其他房间，请先在网易云结束那次一起听。',
    join_failed:'未能确认加入房间，请重新等待并发出新邀请。', ended:'这次一起听已结束。',
    offline:'无法连接归汀，请检查网络后刷新。', unavailable:'当前服务还不支持一起听。'
  };
  let owner, state, latest = 0, controller, watch, clock, ticket, pairing, pageSession = '';
  let epoch = 0, view = '', blocked = false, reading = false, noticeUntil = 0;
  const at = ms => Math.floor(ms/60000)+':'+String(Math.floor(ms/1000)%60).padStart(2,'0');
  const chat = () => !byId('page-chat').hidden;
  const protectedWindow = sid => !!sid && !!window.GuitingPrivacy?.blocked?.(sid);
  const inWindow = () => !!pageSession && chat() && session()===pageSession && !protectedWindow(pageSession);
  const active = () => state && state.phase!=='idle';
  // Only resume in a tab that has actually joined or armed a room. A login,
  // privacy change or foreground event alone must not start music requests.
  const resumeKey = 'guiting_listening_resume_v1';
  let resume = false;
  try { resume=sessionStorage.getItem(resumeKey)==='1'; } catch {}
  function rememberRoom(value) {
    if (resume===value) return;
    resume=value;
    try {
      if (value) sessionStorage.setItem(resumeKey,'1');
      else sessionStorage.removeItem(resumeKey);
    } catch {}
  }
  function put(name,text) {
    const node = el(name);
    if (node.textContent!==text) node.textContent = text;
  }
  function tell(text='', warn=false, persistent=false) {
    note.textContent = text;
    note.dataset.warn=String(warn);
    noticeUntil = persistent ? Date.now()+6000 : 0;
  }
  function panel(next, status) {
    if (next!==view) {
      view=dialog.dataset.view=next;
      for (const name of ['connect','pair','review','paired','room']) {
        el(name).hidden = name!==next && !(name==='room' && ['waiting','joining','live'].includes(next));
      }
      byId('listen-scroll').scrollTop=0;
    }
    put('tag',status);
    el('record').hidden = next==='pair' || !next;
    el('unlink').hidden = !(state?.account && (next==='paired'||(active() && state.issue)));
    refresh.hidden = next==='pair'||next==='review';
  }
  function cleanPair() {
    ticket = pairing = null;
    el('qr').hidden = true;
    el('qr').removeAttribute('src');
    put('candidate',''); put('candidate-id','');
  }
  function abandonPair() {
    // Cancel only our own pending QR. The relay also invalidates it on expiry.
    const flow=ticket, rev=state?.rev;
    cleanPair();
    if (!flow || !rev || !allowed() || owner!==host()) return;
    void owner.request('/app/listening',{method:'POST',cache:'no-store',redirect:'error',
      headers:{'Content-Type':'application/json'},body:JSON.stringify({op:'cancel',flow,rev})})
      .catch(()=>{});
  }
  function shellsClear() {
    el('bar').hidden=el('widget').hidden=true;
    byId('rd-music-widget').hidden=false;
    for(const n of ['widget-state','widget-title','widget-artist','widget-time','bar-name','bar-time']) put(n,'');
    for(const n of [dialog,el('bar'),el('widget')]) delete n.dataset.lsPlay;
  }
  function stopRequests() {
    ++epoch;
    clearTimeout(watch);
    controller?.abort();
    controller=null;
    blocked=reading=false;
    byId('listen-scroll').inert=refresh.disabled=false;
    dialog.removeAttribute('aria-busy');
  }
  function erase() {
    cleanPair();
    el('peer').value='';
    el('share').checked=false;
    el('people').replaceChildren();
    for(const key of ['name','account-id','song','artist','line','before','trans','after','state','sharing','at','length']) put(key,'');
    pageSession='';
    panel('','');
    tell();
  }
  function reset() {
    stopRequests();
    clearInterval(clock); clock=null;
    state=owner=null;
    if(dialog.open) dialog.close();
    erase();
    shellsClear();
  }
  function finished() {
    if(dialog.open) return;
    stopRequests();
    abandonPair();
    erase();
    if(active()) schedule(150);
    else { state=null; clearInterval(clock); clock=null; }
  }
  function current() {
    if (!active() || !allowed() || owner!==host() || state.issue || protectedWindow(state.session)
        || performance.now()-latest>10500) return null;
    return state.playing;
  }
  function timing() {
    const song=current();
    if(!song) {
      shellsClear();
      if (dialog.open && state?.phase==='live' && !el('player').hidden) paintRoom();
      return;
    }
    const ms=Math.min(song.duration || Infinity,song.ms+(song.status==='PLAY'?Math.max(0,performance.now()-latest):0));
    const position=(song.duration?100*ms/song.duration:0)+'%';
    for (const n of ['position','widget-position']) el(n).style.width=position;
    for (const n of ['widget-time','at','bar-time']) put(n,at(ms));
    el('bar').hidden = !chat() || !state.session || state.session!==session();
  }
  function mini() {
    const song=current();
    if (!song) return shellsClear();
    const playing=song.status==='PLAY';
    for(const node of [dialog,el('bar'),el('widget')]) node.dataset.lsPlay=String(playing);
    byId('rd-music-widget').hidden=true;
    el('widget').hidden=false;
    put('widget-title',song.title);
    put('widget-artist',song.artist);
    put('widget-state',playing?'正在一起听':'一起听 · 已暂停');
    put('bar-name',(playing?'一起听':'已暂停')+' · '+song.title);
    timing();
  }
  function paintRoom() {
    const {phase,account}=state, song=current(), waiting=phase==='waiting';
    const playing=song?.status==='PLAY';
    panel(phase,waiting?'等待邀请':phase==='joining'?'正在加入':song?(playing?'正在播放':'已暂停'):'正在同步');
    put('song',song?.title || (waiting?'等你来邀请':phase==='joining'?'收到邀请了':'正在同步房间'));
    put('artist',song?.artist || (waiting?'在网易云切回主号，发起一起听，邀请 '+account.name+'。还可等待 '+at(state.remaining*1000)+'。':phase==='joining'?'正在核对网易云房间。':'请在网易云里播放一首歌。'));
    el('player').hidden=!song;
    if (song) {
      const lyric=song.lyric;
      put('before',lyric.prev||'');
      put('line',lyric.line||'此刻没有同步歌词');
      put('trans',lyric.translation||'');
      el('trans').hidden=!lyric.translation;
      put('after',lyric.next||'');
      put('length',song.duration?at(song.duration):'—');
      el('toggle').setAttribute('aria-label',playing?'暂停':'继续播放');
      el('shape').setAttribute('d',playing?'M6 4h4v16H6z M14 4h4v16h-4z':'M6 3l14 9-14 9z');
      el('next').disabled=!song.can_next;
      el('quote').disabled=!lyric.line || !inWindow();
      put('limits',!song.can_next?'切下一首需开启列表循环并有后续歌曲。':'');
      el('limits').hidden=!!song.can_next;
    } else {
      for(const name of ['line','before','after','trans']) put(name,'');
    }
    el('stop').hidden=phase==='joining';
    put('stop',waiting?'停止等待':'结束一起听');
    const here=inWindow() && pageSession===state.session;
    const shared=here?'发消息时会带上当时的曲目、进度和附近几句歌词。':
      state.session?'已选择其他聊天窗。':'尚未开启聊天同步。';
    put('sharing', shared + (!inWindow()?' 从聊天工具打开「一起听」，就能同步歌词或聊这句。':''));
    el('switch').hidden=!inWindow()&&!state.session;
    put('switch',here || !inWindow() ? '停止同步到聊天':state.session?'改为同步到本窗':'同步到本窗');
  }
  function paint() {
    mini();
    if (!dialog.open || pairing) return;
    if (active()) {
      paintRoom();
    } else if (!state.account) {
      panel('connect','未连接');
    } else {
      if (view!=='paired') {
        el('peer').value=state.peer || '';
        el('share').checked=false;
        el('people').replaceChildren();
      }
      panel('paired','已连接');
      put('name',state.account.name);
      put('account-id','网易云 UID '+state.account.id);
      el('option').hidden=!inWindow();
    }
    if (Date.now()>=noticeUntil)
      tell(errors[state.issue]||'',!!state.issue && !['elapsed','ended','sync'].includes(state.issue));
  }
  function schedule(ms=2200) {
    clearTimeout(watch);
    if (document.hidden || !allowed() || host()!==owner) return;
    if (pairing==='check' && dialog.open) watch=setTimeout(()=>call('check',{flow:ticket},true),ms);
    else if(active() && !pairing) watch=setTimeout(()=>call(null,{},true),ms);
  }
  function listPeople(follows) {
    el('people').replaceChildren();
    for (const person of follows) {
      const item=document.createElement('button');
      item.type='button';
      item.textContent=person.name+' · '+person.id;
      item.onclick=()=>{
        el('peer').value=person.id;
        el('people').replaceChildren();
        tell('已选 '+person.name+'。请确认是你的主号。');
      };
      el('people').append(item);
    }
    if(!follows.length) tell('没有读取到关注的人，可以直接填主号 UID。');
  }
  function pairResult(op,data) {
    if(op==='qr') {
      if(!/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(data.image)) throw Error('network');
      ticket=data.flow;
      pairing='check';
      el('qr').src=data.image;
      el('qr').hidden=false;
      put('state','等待扫码');
      tell();
    } else if (op==='check') {
      if(!data.candidate) return put('state',data.scanned?'已扫码，等你在网易云确认':'等待扫码');
      pairing='review';
      el('qr').hidden=true;
      el('qr').removeAttribute('src');
      panel('review','核对账号');
      put('candidate',data.candidate.name);
      put('candidate-id','网易云 UID '+data.candidate.id);
    } else if (op==='bind'||op==='cancel') cleanPair();
  }
  async function call(op=null,args={},quiet=false) {
    if (blocked || !allowed() || owner!==host() || (!dialog.open && op)) return;
    if (controller) {
      if(!reading) return;
      controller.abort();
    }
    clearTimeout(watch);
    const token=++epoch, job=controller=new AbortController();
    const timer=setTimeout(()=>job.abort(),op?29000:7500);
    reading=!op;
    blocked=!quiet || (!!op && op!=='check');
    if(blocked) {
      byId('listen-scroll').inert=refresh.disabled=true;
      dialog.setAttribute('aria-busy','true');
      tell(op?'正在处理…':'正在读取…');
    }
    let again=0;
    try {
      const options={cache:'no-store',signal:job.signal,redirect:'error'};
      if(op) Object.assign(options,{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({op,rev:state.rev,...args})});
      const response=await owner.request('/app/listening',options);
      if(response.status===404) throw Error('unavailable');
      if([401,403].includes(response.status)) throw Error('login');
      const data=await response.json();
      if(!response.ok || data.ok!==true || data.version!==1) throw Error(data.error||'offline');
      if(epoch!==token || !allowed() || host()!==owner) return;
      const {image,flow,candidate,follows,scanned,...safe}=data;
      state=safe;
      rememberRoom(!!active());
      latest=performance.now();
      if(active() && !clock) clock=setInterval(timing,500);
      if(!active() && clock) { clearInterval(clock); clock=null; }
      if(blocked) tell();
      pairResult(op,data);
      paint();
      if (op==='follows') listPeople(follows);
    } catch(error) {
      if(epoch!==token || !allowed() || host()!==owner) return;
      const code=error.message;
      if(code==='preparing' && ['qr','wait','follows'].includes(op)) {
        tell('首次连接正在准备网易云组件…');
        again=1400;
      } else {
        if (pairing && ['check','qr','bind'].includes(op)) {
          abandonPair();
          pairing='expired';
          panel('pair','需要重试');
          put('state','请重新获取二维码');
          el('new-qr').hidden=false;
        }
        if (active() && (!op || ['pause','resume','next','end'].includes(op))) {
          state.playing=null;
          mini();
          if(dialog.open) paintRoom();
        }
        if(dialog.open) tell(Object.hasOwn(errors,code)?errors[code]:op?'未收到确认，请刷新查看。':errors.offline,true,true);
      }
    } finally {
      clearTimeout(timer);
      if(epoch===token) {
        controller=null;
        blocked=reading=false;
        byId('listen-scroll').inert=refresh.disabled=false;
        dialog.removeAttribute('aria-busy');
        if(again && dialog.open) watch=setTimeout(()=>call(op,args,true),again);
        else schedule(pairing?2500:active()&&state.phase==='waiting'?3000:2100);
      }
    }
  }
  function link() {
    if (!allowed() || owner!==host() || blocked) return;
    abandonPair();
    pairing='qr';
    panel('pair','扫码连接');
    put('state','正在生成二维码…');
    el('new-qr').hidden=true;
    call('qr');
  }
  function peerId(raw) {
    const value=raw.trim();
    if (/^[1-9]\d{0,19}$/.test(value)) return value;
    const link=value.match(/https?:\/\/(?:y\.)?music\.163\.com\/(?:#\/)?(?:m\/)?user\/home\?[^\s]*/i);
    if(!link) return '';
    const id=new URLSearchParams(link[0].split('?')[1]).get('id');
    return /^[1-9]\d{0,19}$/.test(id)?id:'';
  }
  function open() {
    if(dialog.open || window.GuitingPrivacy?.locked) return;
    stopRequests();
    erase();
    owner=host();
    pageSession=chat()?session():'';
    dialog.showModal();
    if(!allowed()) {
      panel('connect','未登录');
      el('login').disabled=true;
      return tell(errors.login,true);
    }
    el('login').disabled=false;
    call();
  }
  el('login').onclick=el('new-qr').onclick=el('rescan').onclick=link;
  el('bind').onclick=()=>call('bind',{flow:ticket});
  el('cancel').onclick=()=>{
    stopRequests();
    abandonPair();
    tell();
    paint();
  };
  el('follows').onclick=()=>call('follows');
  el('wait').onclick=()=>{
    const peer=peerId(el('peer').value);
    if(!peer) return tell(errors.peer,true);
    if(el('share').checked && !inWindow()) return tell(errors.changed,true);
    call('wait',{peer,session:el('share').checked?pageSession:''});
  };
  el('switch').onclick=()=>{
    const sid=inWindow() && pageSession!==state.session?pageSession:'';
    if(sid && state.session && !confirm('停止在原聊天窗同步歌词，改为在本窗同步？')) return;
    call('session',{session:sid});
  };
  el('stop').onclick=()=>{
    if(state.phase==='waiting') call('stop');
    else if(confirm('在网易云里结束你们这次一起听？')) call('end');
  };
  el('unlink').onclick=()=>{
    if(confirm('解除晏川的网易云连接并删除服务端登录凭据？正在进行的房间请在网易云结束。')) call('unlink');
  };
  function control(next) {
    const song=current();
    if(!song) return tell(errors.sync,true);
    call(next?'next':song.status==='PLAY'?'pause':'resume',{frame:song.frame});
  }
  el('toggle').onclick=()=>control(false);
  el('next').onclick=()=>control(true);
  el('quote').onclick=()=>{
    const song=current(), field=byId('message-input');
    if (!song?.lyric?.line || !inWindow() || field.disabled || field.readOnly) return tell(errors.changed,true);
    const words='《'+song.title+'》 '+at(song.lyric.at)+'「'+song.lyric.line+'」';
    const text=field.value+(field.value?'\n':'')+words+'\n';
    if(field.maxLength>=0 && text.length>field.maxLength) return tell('草稿太长，请先缩短内容。',true);
    dialog.close();
    field.value=text;
    field.dispatchEvent(new Event('input',{bubbles:true}));
    field.focus();
    field.setSelectionRange(text.length,text.length);
  };
  refresh.onclick=()=>call();
  byId('listen-close').onclick=()=>dialog.close();
  dialog.addEventListener('close',finished);
  el('bar').onclick=el('widget').onclick=open;
  byId('listen-tool').onclick=()=>{byId('chat-tools-dialog').close();open();};
  window.GuitingListening={open};
  const restore=()=>{
    if(!resume || !allowed() || dialog.open || document.hidden) return;
    owner=host();
    call(null,{},true);
  };
  window.addEventListener('guiting:auth-change',e=>{
    if(!e.detail?.connected && owner) rememberRoom(false);
    reset();
    if(e.detail?.connected) restore();
  });
  window.addEventListener('guiting:privacy-change',()=>{if(!allowed()) reset(); else restore();});
  window.addEventListener('storage',e=>{if(e.key===null || !allowed()) reset();});
  window.addEventListener('pagehide',reset);
  window.addEventListener('pageshow',e=>{if(e.persisted) restore();});
  window.addEventListener('guiting:page-change',()=>{
    if(dialog.open) dialog.close();
    if(active()) mini();
  });
  document.addEventListener('visibilitychange',()=>{
    if(document.hidden) clearTimeout(watch);
    else if(pairing==='check') schedule(80);
    else if(!pairing && active()) call(null,{},true);
    else if(!dialog.open) restore();
  });
})();
