/* Direct, private dedications. Only an explicit tap opens the music service.
   A song card belongs to a verified message, never to a pattern in model text. */
(()=>{
  'use strict';
  const by=id=>document.getElementById(id);
  const root=by('record-book'),body=by('rec-content'),status=by('rec-status'),head=by('rec-title');
  const el=(tag,cls='',s='')=>{const n=document.createElement(tag);n.className=cls;n.textContent=s;return n;};
  const group=(cls,...kids)=>{const n=el('div',cls);n.append(...kids);return n;};
  const btn=(s,fn,cls='')=>{
    const n=el('button',cls,s);n.type='button';n.onclick=fn;return n;
  };
  const word=(tag,s)=>el(tag,'',s);
  const hint=s=>el('p','rec-hint',s);
  const caption=o=>'♫ 送你《'+o.title+'》'+(o.artist?' · '+o.artist:'')+(o.note?'\n'+o.note:'');
  const date=t=>new Date(t).toLocaleDateString('zh-CN',{year:'numeric',month:'numeric',day:'numeric'});
  const who=c=>c.by==='me'?'送给晏川':'晏川送给我';
  const time=c=>who(c)+' · '+date(c.created);
  const newId=()=>crypto.randomUUID().replaceAll('-','');
  const fields=(name,max,placeholder,value='',rows=0)=>{
    const n=el(rows?'textarea':'input');
    n.maxLength=max;n.value=value;n.placeholder=placeholder;
    n.autocomplete='off';n.spellcheck=false;if(rows)n.rows=rows;
    const box=el('label','rec-field',name);box.append(n);
    return [box,n];
  };
  function vinyl(text){
    const disc=el('span','rec-vinyl');
    disc.setAttribute('aria-hidden','true');
    disc.style.setProperty('--rec-hue',String(Array.from(text).reduce((s,c)=>s+c.codePointAt(0),0)%4));
    disc.append(el('i'));return disc;
  }
  function outbound(c){
    const link=el('a','rec-main',c.song?'在网易云打开':'在网易云查找');
    const url='https://music.163.com/';
    link.href=/^[1-9]\d{0,18}$/.test(c.song)?url+'song?id='+c.song:
      url+'#/search/m/?s='+encodeURIComponent([c.title,c.artist].filter(Boolean).join(' '))+'&type=1';
    link.referrerPolicy='no-referrer';link.rel='noopener noreferrer';link.target='_blank';
    return link;
  }
  const errors={
    limit:'已达到数量上限。',name:'已经有同名歌单了。',added:'这张卡已经在歌单里了。',
    invalid:'请检查歌名、歌手和附言，避免粘贴网址或特殊标记。',unavailable:'请先打开一个已连接的普通聊天窗。',
    changed:'另一台设备更新了歌单，已重新读取。',stale:'页面已经变化，请重新打开。',
    login:'请先在「一起听」里连接网易云，也可以直接手填歌名。',lookup:'未能搜索，请稍后再试，或手填歌名。',
    busy:'请先处理聊天里的附件或等待这一轮结束。',emoji_only:'禁言中，解除后再送歌。',
    gift_unavailable:'这次没能送出，请检查连接、附言和当前会话。',send_unavailable:'现在无法发送，请稍后再试。'
  };
  const explain=e=>errors[e.message]||'暂时无法确认结果，重新打开核对后再试。';
  const same=(a,b)=>!!a&&!!b&&a.client===b.client&&a.relay===b.relay&&a.sid===b.sid&&a.provider===b.provider;
  let connection=()=>null,book=null,feed=null;
  const alive=b=>book===b&&root.open&&same(b,connection())&&!b.signal.aborted;
  function report(s=''){status.textContent=s;}
  async function api(s,path,q){
    const ac=new AbortController(),cancel=()=>ac.abort();
    const timeout=setTimeout(cancel,path==='/app/listening'?28000:12000);
    s.signal.addEventListener('abort',cancel,{once:true});
    try{
      if(!same(s,connection())||s.signal.aborted)throw Error('stale');
      const r=await s.relay.request(path,{method:q?'POST':'GET',cache:'no-store',redirect:'error',
        signal:ac.signal,referrerPolicy:'no-referrer',...(q?{headers:{'Content-Type':'application/json'},body:JSON.stringify(q)}:{})});
      if(s.signal.aborted||!same(s,connection()))throw Error('stale');
      const v=await r.json();
      if(!r.ok||v.ok===false)throw Error(v.error||'unavailable');
      return v;
    }finally{s.signal.removeEventListener('abort',cancel);clearTimeout(timeout);}
  }
  const rpc=(s,op,q={})=>api(s,'/app/records',{op,sid:s.sid,...q});
  function context(link){
    const life=new AbortController();
    return {...link,life,signal:life.signal};
  }
  function close(){
    book?.life.abort();book=null;if(root.open)root.close();
    body.replaceChildren();body.inert=false;head.textContent='唱片柜';report();
  }
  function clearFeed(){
    if(feed){clearTimeout(feed.timer);feed.life.abort();feed=null;}
    document.querySelectorAll('#messages .rec-entry').forEach(n=>n.remove());
  }
  function reset(){close();clearFeed();}
  function page(b,title,back,children){
    if(!alive(b))return;
    b.back=back;head.textContent=title;report();body.replaceChildren(...children);
    body.scrollTop=0;head.focus({preventScroll:true});
  }
  function back(){
    if(book?.busy)return;
    if(book?.back)book.back();else close();
  }
  async function run(b,fn,msg='正在读取…'){
    if(!alive(b)||b.busy)return;
    b.busy=true;body.inert=true;report(msg);
    try{await fn();}
    catch(e){
      if(!alive(b))return;
      if(e.message==='changed'){
        try{b.data=await rpc(b,'library');if(alive(b))library(b);}catch{}
      }
      if(alive(b))report(explain(e));
    }finally{if(alive(b)){b.busy=false;body.inert=false;}}
  }
  function update(b,op,params,done){
    return run(b,async()=>{
      b.data=await rpc(b,op,{rev:b.data.rev,...params});
      if(alive(b))done();
    },'正在保存…');
  }
  function open(focus=0){
    close();
    const link=connection();
    const b=book=context(link);
    root.showModal();head.focus();
    if(!link){
      body.append(hint(errors.unavailable));return true;
    }
    b.tab='all';
    void run(b,async()=>{
      b.data=await rpc(b,'library');
      if(!alive(b))return;
      if(focus&&b.data.cards.some(c=>c.id===focus))detail(b,focus);
      else library(b);
    });
    return true;
  }
  function send(b,gift){
    const question=gift?caption(gift):'请送我一首歌。';
    return run(b,async()=>{
      const v=b.client.view();
      if(!v.canSend||v.outbox||v.file||v.fileMissing||v.retainedAttachments?.length||v.generationActive||v.queueBusy)throw Error('busy');
      const ack=await b.client.send({question,record:{gift,valid:()=>alive(b)}});
      if(!alive(b))return;
      if(!ack)throw Error('gift_unavailable');
      close();clearFeed();
      window.GuitingPreview.showPage('chat');
      window.GuitingPreview.toast(gift?'歌已送出':'已请晏川选一首歌');
      b.client.refreshGeneration?.(b.sid)?.catch?.(()=>{});
    },'正在发送…');
  }
  function compose(b,seed={},leave=()=>library(b)){
    let picked=seed.song||'';
    const [titleBox,title]=fields('歌名',96,'填歌名，也可以搜网易云',seed.title);
    const [artistBox,artist]=fields('歌手',96,'选填',seed.artist);
    const [noteBox,note]=fields('写给晏川',240,'为什么想把这首歌送给他？', '',3);
    const hits=el('div','rec-results');
    const tag=el('small','rec-hint',picked?'已选网易云版本':'');
    const resetId=()=>{picked='';tag.textContent='';hits.replaceChildren();};
    title.oninput=artist.oninput=resetId;
    const search=btn('搜网易云',()=>{
      const keywords=[title.value,artist.value].join(' ').trim();
      if(!keywords||Array.from(keywords).length>64){report('请填入 1 至 64 个字的关键词。');return;}
      void run(b,async()=>{
        hits.replaceChildren();
        const state=await api(b,'/app/listening');
        if(!state.account)throw Error('login');
        const result=await api(b,'/app/listening',{op:'search',rev:state.rev,keywords});
        if(!alive(b))return;
        for(const item of result.results||[]){
          const choice=btn('',()=>{
            resetId();title.value=item.title;artist.value=item.artist||'';picked=String(item.id);
            tag.textContent='已选网易云版本';report();note.focus();
          },'rec-row');
          choice.append(vinyl(item.title),group('rec-copy',word('strong',item.title),word('small',[item.artist,item.album].filter(Boolean).join(' · '))));
          hits.append(choice);
        }
        report(hits.childElementCount?'点一下想送的版本。':'没搜到，可以手填歌名继续。');
      },'正在搜歌…');
    },'rec-search');
    const sendButton=btn('送给晏川',()=>{
      if(!title.value.trim()){report('先写下歌名。');title.focus();return;}
      const gift={title:title.value.trim(),artist:artist.value.trim(),note:note.value.trim(),song:picked};
      if(/[\r\n]/.test(gift.note))gift.note=gift.note.replace(/[\r\n]+/g,' ');
      void send(b,gift);
    },'rec-main');
    page(b,'送一首歌',leave,[
      group('rec-search-row',titleBox,search),hits,artistBox,tag,noteBox,
      hint('歌名和附言会发到当前对话。搜歌时只把歌名和歌手交给网易云。'),sendButton
    ]);
  }
  const card=(b,id)=>b.data.cards.find(c=>c.id===id);
  const list=(b,id)=>b.data.lists.find(p=>p.id===id);
  function row(c,open){
    const button=btn('',open,'rec-row');
    button.append(vinyl(c.title),group('rec-copy',word('strong',c.title),word('small',[c.artist,who(c)].filter(Boolean).join(' · '))),word('span','›'));
    return button;
  }
  function namePage(b,lid='',mid=0){
    const p=list(b,lid);
    const [form,name]=fields('歌单名称',32,'比如，周五晚上的散步',p?.name);
    const leave=()=>p?playlist(b,lid):mid?addTo(b,mid):library(b);
    const ok=btn(p?'保存名称':mid?'新建并加入':'新建歌单',()=>{
      if(!name.value.trim()){report('给歌单起个名字吧。');return;}
      const id=lid||newId();
      void update(b,p?'rename':'create',{id,name:name.value.trim(),...(mid?{mid}:{})},()=>playlist(b,id));
    },'rec-main');
    page(b,p?'编辑歌单':'新建歌单',leave,[form,ok]);
    if(p){
      const del=btn('删除歌单',()=>{
        if(confirm('删除这个歌单？双方的音乐卡片都会保留。'))void update(b,'delete',{id:lid},()=>library(b));
      },'rec-plain');
      body.append(del);
    }
    name.focus();
  }
  function addTo(b,mid,leave=()=>detail(b,mid)){
    const c=card(b,mid);
    if(!c){library(b);return;}
    const create=btn('＋ 新建歌单',()=>namePage(b,'',mid),'rec-main');
    page(b,'加入歌单',leave,[hint('《'+c.title+'》'),create]);
    for(const p of b.data.lists){
      const added=p.items.includes(mid);
      const choose=btn('',()=>void update(b,'add',{id:p.id,mid},()=>playlist(b,p.id)),'rec-row');
      choose.disabled=added;
      choose.append(word('strong',p.name),word('small',added?'已加入':p.items.length+' 首 ＋'));body.append(choose);
    }
  }
  function playlist(b,lid){
    const p=list(b,lid);
    if(!p){library(b);return;}
    const edit=btn('编辑',()=>namePage(b,lid));
    const label=group('rec-line',word('h3',p.name),edit);
    const select=btn('＋ 从唱片柜添加',()=>{
      const other=b.data.cards.filter(c=>!p.items.includes(c.id));
      page(b,'选择歌曲',()=>playlist(b,lid),[hint(other.length?'点歌曲加入「'+p.name+'」。':'还没有可添加的歌。')]);
      for(const c of other)body.append(row(c,()=>void update(b,'add',{id:lid,mid:c.id},()=>playlist(b,lid))));
    },'rec-main');
    const content=[label,hint(p.items.length+' 首'),select];
    for(const [i,id] of p.items.entries()){
      const c=card(b,id);if(!c)continue;
      const tools=group('rec-actions');
      for(const [op,title,disabled] of [['up','上移',!i],['down','下移',i===p.items.length-1],['remove','移出',false]]){
        const move=btn(title,()=>{
          if(op==='remove'&&!confirm('将《'+c.title+'》移出歌单？'))return;
          const position=body.scrollTop;
          void update(b,op,{id:lid,mid:id},()=>{playlist(b,lid);body.scrollTop=position;});
        });
        move.disabled=disabled;move.setAttribute('aria-label',title+'《'+c.title+'》');tools.append(move);
      }
      content.push(row(c,()=>detail(b,id,lid)),tools);
    }
    page(b,'专属歌单',()=>library(b),content);
  }
  function detail(b,id,lid=''){
    const c=card(b,id);
    if(!c){library(b);return;}
    const tile=group('rec-feature',vinyl(c.title),word('small',time(c)),word('h3',c.title),word('p',c.artist));
    if(c.note)tile.append(word('blockquote',c.note));
    const actions=group('rec-actions',btn('加入歌单',()=>addTo(b,id,()=>detail(b,id,lid))),btn('再送一张',()=>compose(b,c,()=>detail(b,id,lid))));
    page(b,'音乐卡片',()=>lid?playlist(b,lid):library(b),[tile,outbound(c),actions,
      hint(c.song?'播放由网易云音乐提供。':'这张卡没有指定版本，点上方按钮可在网易云按歌名和歌手查找。')]);
    const ids=list(b,lid)?.items;
    if(ids?.length>1){
      const i=ids.indexOf(id);
      body.append(group('rec-actions',btn('上一首',()=>detail(b,ids[(i+ids.length-1)%ids.length],lid)),word('small',(i+1)+' / '+ids.length),btn('下一首',()=>detail(b,ids[(i+1)%ids.length],lid))));
    }
  }
  function library(b){
    const {cards,lists,enabled}=b.data;
    const intro=group('rec-line rec-welcome',vinyl('唱片柜'),group('rec-copy',word('h3','我们互赠的歌'),word('small',(b.provider==='codex'?'Codex':'API')+' · 当前对话 · '+cards.length+' 首')));
    const actions=group('rec-actions',btn('送一首歌',()=>compose(b),'rec-main'),btn('请晏川选一首',()=>void send(b,null)));
    const toggle=btn('',()=>void update(b,'toggle',{enabled:!enabled},()=>library(b)),'rec-switch');
    toggle.setAttribute('role','switch');toggle.setAttribute('aria-checked',String(enabled));toggle.setAttribute('aria-label','允许晏川主动送歌');
    toggle.append(word('span','允许晏川主动送歌'),word('i',''));
    const newList=btn('＋ 新建',()=>namePage(b));
    const line=group('rec-line',word('h3','专属歌单'),newList);
    const covers=group('rec-covers');
    for(const p of lists){
      const cover=btn('',()=>playlist(b,p.id));
      cover.append(vinyl(p.name),word('strong',p.name),word('small',p.items.length+' 首'));covers.append(cover);
    }
    const tabs=group('rec-tabs');
    for(const [id,label] of [['all','全部'],['partner','晏川送的'],['me','我送的']]){
      const tab=btn(label,()=>{b.tab=id;library(b);});
      tab.setAttribute('aria-pressed',String(id===b.tab));tabs.append(tab);
    }
    page(b,'唱片柜',null,[intro,actions,toggle,hint('只在本窗聊天时生效。关着也能请晏川选歌。收到卡片时不会自动播放。'),line]);
    body.append(lists.length?covers:hint('给喜欢的歌起个共同的名字。'),tabs);
    const visible=cards.filter(c=>b.tab==='all'||b.tab===c.by);
    if(!visible.length)body.append(hint('这里会留下送歌时的那句话。'));
    for(const c of visible)body.append(row(c,()=>detail(b,c.id)));
    if(cards.length)body.append(hint('歌单随当前对话同步。删除或改写原消息时，对应的卡片也会移除。'));
  }
  const players=new WeakMap();
  const normal=s=>String(s||'').normalize('NFKC').trim().toLowerCase();
  function labelColor(node,title){
    const hue=Array.from(normal(title)).reduce((h,c)=>(h*31+c.codePointAt(0))%360,0);
    const tint='hue-rotate('+hue+'deg)';
    if(node.style.filter!==tint)node.style.filter=tint;
  }
  function paintPlayer(tile,now){
    const player=players.get(tile);
    if(!player)return;
    const {card,link,toggle,fill}=player;
    // An explicit edition must match by ID, even for identical song names.
    const match=!!now&&now.sid===player.sid&&(card.song?card.song===now.id:
      !!card.artist&&normal(card.title)===normal(now.title)&&normal(card.artist)===normal(now.artist));
    const state=match?(now.playing?'playing':'paused'):'idle';
    if(tile.dataset.playback!==state){
      tile.dataset.playback=state;
      link.hidden=match;toggle.hidden=!match;
      toggle.setAttribute('aria-label',(state==='playing'?'暂停':'继续播放')+'《'+card.title+'》');
    }
    toggle.disabled=!match||now.busy;
    toggle.onclick=match?now.toggle:null;
    const width=(match?now.fraction*100:0).toFixed(3)+'%';
    if(player.width!==width){player.width=width;fill.style.width=width;}
  }
  function playback(now){
    const art=by('ls-current')?.querySelector('.rec-art');
    if(art)labelColor(art,now?.title);
    for(const tile of document.querySelectorAll('#messages .rec-card'))paintPlayer(tile,now);
  }
  function mount(node,m,c){
    const box=node.querySelector('.message-body'),old=box.querySelector('.rec-entry');
    if(!c){old?.remove();return;}
    if(old?.dataset.songMid===String(c.id))return;
    old?.remove();
    const entry=el('div','rec-entry'),tile=el('div','rec-card');
    entry.dataset.songMid=String(c.id);
    if(c.by==='me'&&caption(c)===m.text)entry.dataset.standalone='true';
    const face=btn('',()=>open(c.id),'rec-face');
    face.setAttribute('aria-label',who(c)+'《'+c.title+'》'+c.artist+'，查看音乐卡片和附言');
    face.setAttribute('aria-haspopup','dialog');
    const copy=el('span','rec-byline');
    copy.append(word('small',c.by==='me'?'♫  送给晏川':'♫  为你点播'),word('strong',c.title));
    if(c.artist)copy.append(word('span',c.artist));
    const disc=el('span','rec-disc');
    const art=el('span','rec-art');labelColor(art,c.title);
    disc.setAttribute('aria-hidden','true');disc.append(art);
    face.append(copy,disc);
    const link=outbound(c);
    link.className='rec-switch-play rec-outbound';
    link.title=link.textContent+'《'+c.title+'》';
    link.setAttribute('aria-label',link.title);
    link.textContent='';
    const toggle=btn('',null,'rec-switch-play rec-toggle');
    const fill=el('span'),track=el('span','rec-progress');
    track.setAttribute('aria-hidden','true');track.append(fill);
    tile.append(face,link,toggle,track);entry.append(tile);
    players.set(tile,{card:c,link,toggle,fill,sid:m.meta.api_session});
    paintPlayer(tile,window.GuitingListening?.playback());
    // Join the content row ahead of the timestamp divider. A split reply
    // already has a stack. Never insert a song inside its individual bubbles.
    const anchor=box.querySelector(':scope > .rhythm-stack, :scope > .bubble');
    if(anchor)anchor.after(entry);else box.prepend(entry);
  }
  // A completed trace, an imported reply, or a reply copied into a branch
  // cannot own a song. Require the original Web turn before asking for cards.
  function eligible(m,link){
    const meta=m.meta;
    if(!Number.isSafeInteger(m.id)||m.id<=0||meta?.api_session!==link.sid||m.streaming||m.incomplete||
       meta.web_deleted||meta.version_copy||meta.branch_origin||meta.fork_origin||meta.autonomous||
       meta.private||meta.sensitive||meta.whisper||meta.ephemeral)return false;
    if(m.from==='human')return m.kind==='user'&&m.text?.startsWith('♫ 送你《');
    const parent=Number(meta.reply_to);
    return m.from==='ai'&&m.kind==='reply'&&meta.finish_reason==='completed'&&meta.channel==='web'&&
      meta.provider===link.provider&&meta.source===link.provider+'_generation'&&
      Number.isSafeInteger(parent)&&parent>0&&parent<m.id&&String(parent)===String(meta.reply_to);
  }
  // Codex commits auxiliary data after delivery. A short second read only for
  // the newest reply covers that race without ever resubmitting a dedication.
  function sync(messages,nodes){
    const link=connection();
    if(book&&!same(book,link))close();
    if(feed&&!same(feed,link))clearFeed();
    if(!link||document.hidden||by('app-shell').dataset.page!=='chat')return;
    const visible=messages.filter(m=>eligible(m,link));
    const key=visible.map(m=>m.id).join(',');
    if(!key){if(feed)clearFeed();return;}
    if(feed?.key===key&&visible.every(m=>feed.texts.get(m.id)===m.text)){
      if(feed.data)for(const m of visible){const n=nodes.get(String(m.id));if(n)mount(n,m,feed.data.get(m.id));}
      return;
    }
    const texts=new Map(visible.map(m=>[m.id,m.text]));
    if(feed){
      clearTimeout(feed.timer);feed.life.abort();
      for(const [id,text] of feed.texts){
        if(!texts.has(id)||text!==texts.get(id))nodes.get(String(id))?.querySelector('.rec-entry')?.remove();
      }
    }
    const f=feed={...context(link),key,texts};
    async function load(again){
      if(feed!==f||!same(f,connection()))return;
      try{
        const found=new Map();
        for(let i=0;i<visible.length;i+=150){
          const {cards}=await rpc(f,'cards',{ids:visible.slice(i,i+150).map(m=>m.id)});
          for(const card of cards)found.set(card.id,card);
        }
        if(feed!==f||!same(f,connection()))return;
        f.data=found;
        for(const m of visible){
          const n=nodes.get(String(m.id));
          if(n)mount(n,m,found.get(m.id));
        }
        const tail=visible.at(-1);
        if(!again&&link.provider==='codex'&&tail.from==='ai'&&!found.has(tail.id)
            &&Math.abs(Date.now()-Date.parse(tail.ts))<12000)f.timer=setTimeout(()=>load(true),1300);
      }catch{
        if(feed===f&&!again)f.timer=setTimeout(()=>load(true),1700);
      }
    }
    f.timer=setTimeout(()=>load(false),230);
  }
  function install(connect,paint){
    connection=connect;
    by('record-tool').onclick=()=>{by('chat-tools-dialog').close();open();};
    by('rec-close').onclick=close;by('rec-back').onclick=back;
    root.addEventListener('cancel',e=>{e.preventDefault();back();});
    root.addEventListener('close',()=>{if(!root.open)close();});
    for(const event of ['guiting:privacy-change','guiting:auth-change','guiting:page-change','pagehide'])
      window.addEventListener(event,()=>{reset();if(event!=='pagehide')paint();});
    document.addEventListener('visibilitychange',()=>{if(document.hidden)reset();else paint();});
    window.addEventListener('online',()=>{clearFeed();paint();});
    return {sync};
  }
  window.GuitingRecords=Object.freeze({install,open,playback});
})();
