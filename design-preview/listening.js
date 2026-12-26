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
    order:'请在网易云切换到列表循环，再回来刷新。', sync:'正在重新同步播放进度…',
    queue_unknown:'没有读到完整队列，暂时无法添加。请回网易云核对后刷新。',
    duplicate:'这首歌已经在队列里了。', search_again:'搜索结果已过期，请重新搜索。',
    elapsed:'等待已结束。需要时可以重新开始。', other_room:'晏川的账号已在其他房间，请先在网易云结束那次一起听。',
    join_failed:'未能确认加入房间，请重新等待并发出新邀请。', ended:'这次一起听已结束。',
    offline:'无法连接归汀，请检查网络后刷新。', unavailable:'当前服务还不支持一起听。'
  };
  let owner, state, latest = 0, controller, watch, clock, ticket, pairing, pageSession = '';
  let epoch = 0, view = '', blocked = false, reading = false, noticeUntil = 0;
  let shelf='', results=null, resultRevision='', queue=null, rendered='';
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
    el('unlink').hidden = !(state?.account && (next==='paired'||(active() && state.issue && !transition())));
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
    for(const n of ['widget-state','widget-title','widget-artist','widget-time','bar-name','bar-artist','bar-time']) put(n,'');
    for(const n of [dialog,el('bar'),el('widget')]) delete n.dataset.lsPlay;
    inlinePlayer(null);
  }
  function stopRequests() {
    ++epoch;
    clearTimeout(watch);
    controller?.abort();
    controller=null;
    blocked=reading=false;
    byId('listen-scroll').inert=el('shelf').inert=refresh.disabled=false;
    dialog.removeAttribute('aria-busy');
  }
  function erase() {
    clearShelf();
    paintReceipt(null);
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
  // Keep a route back into the same room while a fresh song is being
  // verified. Do not render the previous title, lyric or active controls.
  function transition() {
    if(state?.phase!=='live' || !allowed() || owner!==host() || protectedWindow(state.session))return '';
    if(performance.now()-latest>10500)return '正在重新同步';
    if(state.switching)return '正在切歌';
    if(state.checking_room)return '正在核对房间';
    if(!state.issue && !state.playing)return '正在同步房间';
    return ['sync','network','limited'].includes(state.issue)?'正在重新同步':'';
  }
  function pendingMini() {
    const title=transition();
    if(!title)return shellsClear();
    for(const node of [dialog,el('bar'),el('widget')])node.dataset.lsPlay='false';
    byId('rd-music-widget').hidden=true;
    el('widget').hidden=false;
    el('bar').hidden=!chat() || !state.session || state.session!==session();
    put('widget-state','一起听');
    put('widget-title',title+'…');
    put('bar-name','一起听 · '+title+'…');
    for(const key of ['widget-artist','widget-time','bar-time','bar-artist'])put(key,'');
    el('widget-position').style.width='0%';
    inlinePlayer(null);
  }
  // A card can only mirror or pause/resume a fresh, already shared room.
  // It never grants sharing, starts a room, or requests a stream.
  function positionMs(song){
    return Math.min(song.duration || Infinity,song.ms+(song.status==='PLAY'?Math.max(0,performance.now()-latest):0));
  }
  function sharedTrack(){
    const song=current();
    if(!song || state.phase!=='live' || !state.session || state.session!==session() ||
       document.hidden || !chat() || transition())return null;
    return song;
  }
  function playback(){
    const song=sharedTrack();
    if(!song)return null;
    const sid=state.session,frame=song.frame,playing=song.status==='PLAY';
    return {sid, id:String(song.song_id||''), title:song.title, artist:song.artist,
      playing, busy:blocked, fraction:song.duration?Math.max(0,positionMs(song)/song.duration):0,
      toggle(){
        const fresh=sharedTrack();
        if(!fresh||!frame||fresh.frame!==frame||state.session!==sid||
            (fresh.status==='PLAY')!==playing||dialog.open||blocked)return;
        call(playing?'pause':'resume',{frame});
      }
    };
  }
  function inlinePlayer(now){
    const button=el('quick');
    button.hidden=!now;
    button.disabled=!now||now.busy;
    if(now)button.setAttribute('aria-label',now.playing?'暂停一起听':'继续一起听');
    button.onclick=now?.toggle||null;
    window.GuitingRecords?.playback?.(now);
  }
  function timing() {
    const song=current();
    if(!song) {
      pendingMini();
      if (dialog.open && state?.phase==='live' && !el('player').hidden) paintRoom();
      return;
    }
    const ms=positionMs(song);
    const position=(song.duration?100*ms/song.duration:0)+'%';
    for (const n of ['position','widget-position']) el(n).style.width=position;
    for (const n of ['widget-time','at','bar-time']) put(n,at(ms));
    el('bar').hidden = !chat() || !state.session || state.session!==session();
    inlinePlayer(playback());
  }
  function mini() {
    const song=current();
    if (!song) return pendingMini();
    const playing=song.status==='PLAY';
    for(const node of [dialog,el('bar'),el('widget')]) node.dataset.lsPlay=String(playing);
    byId('rd-music-widget').hidden=true;
    el('widget').hidden=false;
    put('widget-title',song.title);
    put('widget-artist',song.artist);
    put('widget-state',playing?'正在一起听':'一起听 · 已暂停');
    put('bar-name',song.title);
    put('bar-artist',song.artist || (playing?'正在一起听':'已暂停'));
    timing();
  }
  function paintReceipt(receipt=current() && state.last_enqueue) {
    const card=el('recent');
    if(!receipt){
      card.hidden=el('locate').hidden=true;
      put('recent-title','');put('recent-detail','');
      return;
    }
    const anchor=el(shelf?'help':'limits');
    if(card.parentNode!==anchor.parentNode)anchor.before(card);
    const {title,artist,position,page,by}=receipt;
    const located=receipt.present && position>0 && page>0;
    const confirmed=located && receipt.confirmed && receipt.state==='confirmed';
    const status=confirmed?(by==='codex'?'晏川已添加':'已添加'):
      receipt.state==='missing'?'曾在队列中，现已移出':
      receipt.state==='not_sent'?'未提交加歌':
      receipt.state==='checking'?'正在核对加歌':
      located?'已在队列，未确认由谁添加':'加歌未确认';
    const detail=located?'第 '+position+' 首 · 第 '+page+' 页':
      receipt.state==='missing'?'当前队列里没有这首歌':
      receipt.state==='not_sent'?(errors[receipt.reason]||'请重新查看队列'):
      receipt.state==='checking'?'等待网易云同步':'暂未在队列中找到';
    put('recent-title',status+' · '+title);
    put('recent-detail',[artist,detail].filter(Boolean).join(' · '));
    card.hidden=false;
    el('locate').hidden=!located;
  }
  function paintRoom() {
    const {phase,account}=state, song=current(), waiting=phase==='waiting';
    const playing=song?.status==='PLAY', pending=!song && transition();
    panel(phase,pending?'一起听':waiting?'等待邀请':phase==='joining'?'正在加入':song?(playing?'正在播放':'已暂停'):'正在同步');
    put('song',song?.title || pending || (waiting?'等你来邀请':phase==='joining'?'收到邀请了':'正在同步房间'));
    put('artist',pending?'等待网易云确认，稍后自动更新。':song?.artist || (waiting?'在网易云切回主号，发起一起听，邀请 '+account.name+'。还可等待 '+at(state.remaining*1000)+'。':phase==='joining'?'正在核对网易云房间。':'请在网易云里播放一首歌。'));
    el('player').hidden=!song;
    el('actions').hidden=phase!=='live';
    paintReceipt();
    el('queue').disabled=!song;
    put('queue','播放队列'+(song?.queue_size?' · '+song.queue_size:''));
    el('quote').disabled=!song?.lyric?.line || !inWindow();
    el('limits').hidden=true;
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
      el('previous').disabled=!song.can_previous;
      put('limits',song.can_next?'':!song.ordered?errors.order:song.can_add?'队列里只有一首歌，可以搜索并添加。':errors.queue_unknown);
      el('limits').hidden=!!song.can_next;
    } else {
      for(const name of ['line','before','after','trans','at','length']) put(name,'');
      el('position').style.width='0%';
    }
    el('stop').hidden=phase==='joining';
    put('stop',waiting?'停止等待':'结束一起听');
    const here=inWindow() && pageSession===state.session;
    const shared=here && pending?'同步完成前，聊天消息暂不附带歌曲和歌词。':
      here?'发消息时会带上当时的曲目、进度和附近几句歌词。':
      state.session?'已选择其他聊天窗。':'尚未开启聊天同步。';
    const access=here&&state.codex_session===pageSession?' 已允许晏川点歌，可在「插件」里关闭。':'';
    put('sharing', shared + access + (!inWindow()?' 从聊天工具打开「一起听」，就能同步歌词或聊这句。':''));
    el('switch').hidden=!inWindow()&&!state.session;
    put('switch',here || !inWindow() ? '停止同步到聊天':state.session?'改为同步到本窗':'同步到本窗');
  }
  function paint() {
    mini();
    if (!dialog.open || pairing) return;
    if(!active())paintReceipt(null);
    if (active()) {
      paintRoom();
    } else if (!state.account) {
      panel('connect','未连接');
    } else {
      if (view!=='paired') {
        el('peer').value=state.peer || '';
        el('share').checked=inWindow() && state.codex_session===pageSession;
        el('people').replaceChildren();
      }
      panel('paired','已连接');
      put('name',state.account.name);
      put('account-id','网易云 UID '+state.account.id);
      el('option').hidden=!inWindow();
    }
    if (Date.now()>=noticeUntil)
      tell(transition() && state.issue==='sync'?'':errors[state.issue]||'',!!state.issue && !['elapsed','ended','sync'].includes(state.issue));
    if(shelf) paintShelf();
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
    if (blocked || !allowed() || owner!==host()) return;
    if (!dialog.open && op) {
      const song=sharedTrack();
      if(!song||op!==(song.status==='PLAY'?'pause':'resume')||!args.frame||args.frame!==song.frame)return;
    }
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
      byId('listen-scroll').inert=el('shelf').inert=refresh.disabled=true;
      dialog.setAttribute('aria-busy','true');
      tell(op?'正在处理…':'正在读取…');
      if(!dialog.open)inlinePlayer(playback());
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
      const {image,flow,candidate,follows,scanned,results:hits,queue:list,added,...safe}=data;
      if(state && (safe.rev!==state.rev || safe.phase!==state.phase)) clearShelf();
      state=safe;
      rememberRoom(!!active());
      latest=performance.now();
      if(active() && !clock) clock=setInterval(timing,500);
      if(!active() && clock) { clearInterval(clock); clock=null; }
      if(blocked) tell();
      if(op==='search' && shelf==='search'){
        if(!Array.isArray(hits)) throw Error('network');
        results=hits;resultRevision=state.playing?.queue_revision;rendered='';
      }
      if(op==='queue' && shelf==='queue'){
        if(!Array.isArray(list?.items)) throw Error('network');
        queue=list;rendered='';
      }
      if(op==='enqueue') {
        if(added!==args.song || (state.last_enqueue &&
          (state.last_enqueue.song!==added || !state.last_enqueue.confirmed))) throw Error('unconfirmed');
        const row=results?.find(r=>r.id===added);
        if(row) row.queued=true;
        resultRevision=state.playing?.queue_revision;
        queue=null;rendered='';
        if(!state.last_enqueue)tell('已添加到房间队尾。',false,true);
      }
      if(op==='jump') {clearShelf();tell('已切换歌曲。',false,true);}
      pairResult(op,data);
      paint();
      if (op==='follows') listPeople(follows);
      if(op==='queue' && shelf==='queue'){
        el('shelf').scrollTop=0;
        if(args.offset==='current') el('results').querySelector('[aria-current]')?.scrollIntoView({block:'nearest'});
      }
    } catch(error) {
      if(epoch!==token || !allowed() || host()!==owner) return;
      const code=error.message;
      if(code==='preparing' && ['qr','wait','follows','search'].includes(op)) {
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
        if (active() && (!op || ['pause','resume','next','previous','jump','enqueue','end'].includes(op))) {
          state.playing=null;
          if(state.phase==='live' && code!=='login')state.issue='sync';
          if(code==='login')return reset();
          mini();
          if(dialog.open) paintRoom();
        }
        if(shelf==='search' && ['changed','duplicate','search_again'].includes(code)){
          results=null;rendered='';
        }
        if(shelf)paintShelf();
        if(dialog.open) tell(Object.hasOwn(errors,code)?errors[code]:op?'未收到确认，请刷新查看。':errors.offline,true,true);
      }
    } finally {
      clearTimeout(timer);
      if(epoch===token) {
        controller=null;
        blocked=reading=false;
        byId('listen-scroll').inert=el('shelf').inert=refresh.disabled=false;
        dialog.removeAttribute('aria-busy');
        if(!dialog.open)inlinePlayer(playback());
        // A room write can originate in chat while the queue is open. Read the
        // new page once, keeping its offset. Never replay the action itself.
        if(!op && dialog.open && shelf==='queue' && queue && current() && queue.frame!==current().frame){
          const last=Math.max(0,Math.floor((current().queue_size-1)/20)*20);
          loadQueue(Math.min(queue.offset,last));
        }else if(again && dialog.open) watch=setTimeout(()=>{
          if(op==='search' && (shelf!=='search' || window.GuitingFeel.searchValue(el('keywords')).trim()!==args.keywords))return schedule();
          call(op,args,true);
        },again);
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
  function clearShelf() {
    shelf=rendered=resultRevision='';results=queue=null;
    window.GuitingFeel.clearSearch(el('keywords'));
    el('results').replaceChildren();
    put('help','');put('count','');
    el('shelf').hidden=el('back').hidden=true;
    byId('listen-scroll').hidden=false;
    byId('listen-title').textContent='听觉';
  }
  function browse(which,offset='current') {
    if(blocked || !state?.account || !allowed() || !['idle','live'].includes(state.phase))return;
    shelf=which;rendered='';
    el('back').hidden=el('shelf').hidden=false;
    byId('listen-scroll').hidden=true;
    byId('listen-title').textContent='一起听';
    el('shelf').scrollTop=0;
    tell();paintShelf();
    if(which==='queue')return loadQueue(offset);
    if(!results)el('keywords').focus({preventScroll:true});
  }
  function search() {
    const keywords=window.GuitingFeel.searchValue(el('keywords')).trim();
    if(!keywords)return tell('请输入歌名、歌手或专辑。',true);
    el('keywords').blur();results=null;rendered='';paintShelf();
    return call('search',{keywords});
  }
  function loadQueue(offset='current') {
    const song=current();
    if(!song)return tell(errors.sync,true);
    queue=null;rendered='';paintShelf();
    return call('queue',{offset:String(offset),frame:song.frame});
  }
  function trackRow(item,index,fromQueue,song) {
    const row=document.createElement('li'),info=document.createElement('div');
    const name=document.createElement('strong'),description=document.createElement('small');
    const playing=!!song&&item.id===song.song_id, queued=fromQueue || item.queued || playing;
    if(fromQueue){
      const receipt=state.last_enqueue;
      if(receipt?.present && receipt.song===item.id && receipt.position===index+1)row.dataset.recent='true';
      const number=document.createElement('span');
      number.className='ls-number';number.textContent=String(index+1).padStart(2,'0');
      row.append(number);
    }
    info.className='ls-info';name.textContent=item.title;
    description.textContent=[item.artist,item.album,item.duration?at(item.duration):''].filter(Boolean).join(' · ');
    info.append(name,description);row.append(info);
    if(state.phase==='live'){
      const action=document.createElement('button');
      action.type='button';
      action.textContent=playing?'当前曲目':queued?'切到这首':'加入队列';
      action.disabled=!song || playing || (!queued&&!song.can_add);
      if(playing)action.setAttribute('aria-current','true');
      action.onclick=()=>{
        if(!song || current()?.frame!==song.frame)return tell(errors.changed,true);
        call(queued?'jump':'enqueue',{frame:song.frame,song:item.id});
      };
      row.append(action);
    }
    return row;
  }
  function paintShelf() {
    const song=current(), listing=shelf==='queue';
    paintReceipt();
    const key=[shelf,song?.frame,state.phase,state.last_enqueue?.song,state.last_enqueue?.position].join(':');
    if(key===rendered)return;
    rendered=key;
    el('find-tab').setAttribute('aria-pressed',String(!listing));
    el('list-tab').setAttribute('aria-pressed',String(listing));
    el('list-tab').disabled=!song;
    el('search-form').hidden=listing;
    el('pager').hidden=el('reload').hidden=true;
    let items,info;
    if(listing) {
      if(!song)info=errors.sync;
      else if(!queue || song.frame!==queue.frame){
        info=queue?'房间状态有变化，请刷新队列。':'请刷新以读取最新的房间队列。';
        el('reload').hidden=false;
      }else{
        items=queue.items;
        info=queue.total?'共 '+queue.total+' 首 · 切歌会同步到房间。':'队列还是空的。';
        if(queue.total>20){
          el('pager').hidden=false;
          el('earlier').disabled=queue.offset===0;
          el('later').disabled=queue.offset+20>=queue.total;
          put('count',(queue.offset/20+1)+' / '+Math.ceil(queue.total/20));
        }
      }
    }else{
      const outdated=results?.length && song && resultRevision!==song.queue_revision;
      items=outdated?null:results;
      info=outdated?'房间队列已改变，请重新搜索。':
        results&&!results.length?'没有找到歌曲，换个关键词试试。':
        state.phase!=='live'?'加入房间后，就能把歌曲加到播放队列。':
        !song?'请先在网易云播放一首歌，等房间同步后再添加。':!song.ordered?errors.order:!song.can_add?errors.queue_unknown:
        '加入队尾不打断当前歌曲。切歌会同步到房间。';
    }
    put('help',info);
    el('results').replaceChildren(...(items || []).map((item,i)=>trackRow(item,(listing?queue.offset:0)+i,listing,song)));
  }
  el('search-form').onsubmit=e=>{e.preventDefault();search();};
  window.GuitingFeel.bindSearch(el('keywords'),()=>{results=null;rendered='';paintShelf();tell();});
  el('browse').onclick=el('search').onclick=el('find-tab').onclick=()=>browse('search');
  el('queue').onclick=el('list-tab').onclick=()=>browse('queue');
  el('locate').onclick=async()=>{
    const receipt=current() && state.last_enqueue;
    if(!receipt?.present || !receipt.position || blocked)return;
    await browse('queue',Math.floor((receipt.position-1)/20)*20);
    if(shelf==='queue' && current() && state.last_enqueue?.song===receipt.song)
      el('results').querySelector('[data-recent]')?.scrollIntoView({block:'center'});
  };
  el('earlier').onclick=()=>loadQueue(queue.offset-20);
  el('later').onclick=()=>loadQueue(queue.offset+20);
  el('reload').onclick=()=>loadQueue();
  el('back').onclick=()=>{
    if(blocked)return;
    clearShelf();tell();paint();schedule();
  };
  dialog.addEventListener('cancel',e=>{
    if(shelf){e.preventDefault();el('back').click();}
  });
  function control(step) {
    const song=current();
    if(!song) return tell(errors.sync,true);
    call(step || (song.status==='PLAY'?'pause':'resume'),{frame:song.frame});
  }
  el('toggle').onclick=()=>control();
  el('next').onclick=()=>control('next');
  el('previous').onclick=()=>control('previous');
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
  refresh.onclick=()=>shelf==='queue'?loadQueue():shelf==='search'&&window.GuitingFeel.searchValue(el('keywords')).trim()?search():call();
  byId('listen-close').onclick=()=>dialog.close();
  dialog.addEventListener('close',finished);
  el('current').onclick=el('widget').onclick=open;
  byId('listen-tool').onclick=()=>{byId('chat-tools-dialog').close();open();};
  window.GuitingListening={open,playback};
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
    if(document.hidden){clearTimeout(watch);inlinePlayer(null);}
    else if(pairing==='check') schedule(80);
    else if(!pairing && active()) call(null,{},true);
    else if(!dialog.open) restore();
  });
})();
