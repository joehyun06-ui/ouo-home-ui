/* The shared scrapbook lives on the signed-in relay. No content in localStorage. */
(() => {
  'use strict';
  const $ = s => document.querySelector(s), ui=window.GuitingPreview, data=window.GuitingHomeData;
  const dialog=$('#nest-dialog'), body=$('#nest-body'), paper=$('#nest-paper'), root=document.documentElement;
  const pref='guiting_nest_mode_v1';
  const names={note:'纸条',timeline:'时间线',media:'媒体柜',material:'素材库',diary:'日记',star:'收藏的纸条'};
  const shelves={note:'信箱',timeline:'时间线',star:'纸条收藏'};
  const kinds={
    note:['想说的话','提醒','小记录'],
    timeline:['日常','项目','电影','共读','AU','修好的问题','重要对话','决定'],
    media:['电影','书','视频','帖子','论文','图片','链接','音乐'],
    material:['文件','AU 设定','Prompt','项目资料','常用链接','图片','贴纸'],
    diary:['日记']
  };
  const invite={note:'写张纸条',timeline:'记一件事',media:'收进媒体柜',material:'添加素材',diary:'写日记'};
  const intro={note:'信箱',timeline:'我们一起走过的日子',media:'一起看，一起读',material:'以后还会用到的东西',diary:'写下今天',star:'收藏的纸条'};
  const hints={note:'在这里写下想说的话，或从对话里选一句。',timeline:'记下一个决定、一次共读，或今天解决的小问题。',
    media:'从聊天里收下电影、书和链接，也可以直接添加。',material:'存一份文件、图片或常用的文字。',diary:'从一件很小的事开始写吧。',star:'点一下纸条上的收藏，就能在这里找到它。'};
  const errors={changed:'另一台设备已更新。请先保留编辑内容，再重新打开核对。',missing:'这条记录已移除，请重新打开。',invalid:'请核对日期、网址或文字长度。',
    too_large:'单个文件最多 2 MiB。',full:'小窝的文件空间已满（128 MiB）。',login:'请先连接归汀。',link:'请填写有效的 http 或 https 网址。',
    reference_missing:'原消息已不可用，保存在小窝的内容仍在。',reference_busy:'请等当前回复结束后再打开原文。',reference_changed:'原文或会话版本已变化，未跳转。',reference_offline:'原文未缓存，联网后再试。'};
  let owner=null,home=null,left=null,homeTicket=0,page=0,tab='note',writing=false,editing=false,dirty=false;
  const active=new Set(), urls=new Set();
  const notice=el('div','notice');
  notice.hidden=true;notice.setAttribute('role','status');body.before(notice);
  let undo=null,editingSource=null;
  const current=own=>own&&own===owner;
  const today=()=>{const d=new Date();return new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,10);};
  const status=t=>$('#nest-status').textContent=t;
  const speak=t=>dialog.open?status(t):ui.toast(t);
  function el(tag,cls='',text) {
    const x=document.createElement(tag);
    if(cls)x.className='nest-'+cls;
    if(text!=null)x.textContent=text;
    return x;
  }
  function row(cls,...children){const x=el('div',cls);x.append(...children);return x;}
  function btn(label,fn,cls='',glyph=''){
    const b=el('button',cls);b.type='button';b.onclick=fn;
    if(glyph)b.append(ui.icon(glyph));
    b.append(label);return b;
  }
  function mode(){
    let enabled=false;
    try{enabled=localStorage.getItem(pref)==='1';}catch{}
    enabled=!!owner&&enabled;
    root.dataset.nest=enabled?'on':'off';
    $('#settings-connection-title').textContent=enabled?'共同创作':'账号与连接';
    $('#nest-mode-status').textContent=enabled?'已开启':'已关闭';
    $('#nest-logout').hidden=!enabled;
    $('#nest-switch').textContent=enabled?'小窝模式 · 开':'小窝模式 · 关';
    for(const id of ['#nest-switch','#nest-mode'])$(id).setAttribute('aria-checked',String(enabled));
    window.dispatchEvent(new Event('guiting:nest-mode'));
  }
  function toggle(){
    if(!owner)return ui.toast('请先连接归汀。');
    try{localStorage.setItem(pref,root.dataset.nest==='on'?'0':'1');mode();}
    catch{ speak('没有保存成功，请检查浏览器的存储设置。'); }
  }
  $('#nest-mode').onclick=$('#nest-switch').onclick=toggle;
  $('#nest-logout').onclick=()=>$('#live-logout').click();
  window.addEventListener('storage',e=>{if(!e.key||e.key===pref)mode();});

  async function request(own,suffix='',post=null,signal){
    if(!current(own))throw Error('login');
    const c=new AbortController(),timer=setTimeout(()=>c.abort(),25000);active.add(c);
    const stop=()=>c.abort();
    if(signal?.aborted)stop();
    else signal?.addEventListener('abort',stop,{once:true});
    try{
      const r=await own.request('/app/nest'+suffix,{cache:'no-store',signal:c.signal,redirect:'error',
        ...(post?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(post)}:{})});
      const v=await r.json();
      if(!current(own))throw Error('login');
      if(!r.ok||v.ok!==true||v.contract_version!==1)throw Error(v.error||'load');
      return v;
    }finally{active.delete(c);clearTimeout(timer);signal?.removeEventListener('abort',stop);}
  }
  function safeUrl(s){
    if(!/^https?:\/\/[^\s\\]+$/i.test(s))return '';
    try{const u=new URL(s);if(!u.username&&!u.password&&u.hostname&&u.port!=='0')return u.href;}catch{}
    return '';
  }
  function release(){
    for(const url of urls)URL.revokeObjectURL(url);
    urls.clear();page++;editing=dirty=false;editingSource=null;
    notice.replaceChildren();notice.hidden=true;
    if(!dialog.open)undo=null;
    body.replaceChildren();body.scrollTop=0;status('');
    if(['wake','later','choices'].includes(body.dataset.shelf)){
      delete body.dataset.shelf;
      $('#nest-close').setAttribute('aria-label','关闭小窝');
    }
    $('#nest-switch').hidden=false;
  }
  function busy(v){
    writing=v;dialog.dataset.busy=String(v||editing);
    body.inert=notice.inert=v;paper.inert=v;$('#nest-close').disabled=v;$('#nest-switch').disabled=v;
    if(v)status('正在保存…');
  }
  function leave(){
    if(writing||dirty&&!confirm('还没有保存，放弃这次编辑吗？'))return;
    dialog.close();release();
  }
  $('#nest-close').onclick=leave;
  dialog.addEventListener('cancel',e=>{e.preventDefault();leave();});
  dialog.addEventListener('close',()=>{if(!dialog.open)release();});
  function clear(){
    owner=null;home=null;left=null;undo=null;homeTicket++;
    $('#session-wake')?.remove();$('#session-choices')?.remove();forgetChoices();
    for(const c of active)c.abort();
    release();busy(false);dialog.close();paintHome();mode();
    $('#nest-home').hidden=true;$('#chat-tools-dialog [data-nest-open]').hidden=true;
  }
  function bind(next){
    owner=next;$('#nest-home').hidden=false;$('#chat-tools-dialog [data-nest-open]').hidden=false;
    mode();void refreshHome();
  }
  async function refreshHome(){
    const own=owner;
    if(!own||writing)return;
    const n=++homeTicket;
    try{
      const result=await request(own,'?tab=home');
      if(!current(own)||n!==homeTicket||!Array.isArray(result.items))return;
      home=result.items[0]||null;left=result.giving?.enabled?result.left:null;paintHome();
    }catch{/* Leave the last known paper on screen during a reconnect. */}
  }
  window.addEventListener('guiting:page-change',e=>{if(['desktop','list'].includes(e.detail?.page))void refreshHome();});
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)void refreshHome();});
  window.addEventListener('online',refreshHome);

  const concealed=r=>r?.source&&(window.GuitingPrivacy?.sensitive(r.source.sessionId)||window.GuitingPrivacy?.sensitive(r.source.conversationId));
  window.addEventListener('guiting:privacy-change',()=>{
    if(!owner)return;
    forgetChoices();undo=null;notice.hidden=true;notice.replaceChildren();
    paintHome();
    if(dialog.open&&(['wake','later','choices','home'].includes(body.dataset.shelf)||concealed(editingSource)||window.GuitingPrivacy?.locked)){
      dialog.close();release();busy(false);return;
    }
    if(dialog.open&&!editing&&!writing)showList(tab);
  });
  const giftName=r=>({短信:'一封短信',一句话:'一句话',帖子:'一个帖子',链接:'一个链接',
    图片:'一张图片',音乐:'一首歌',以后聊:'一个想聊的话题',约定:'一件答应过的事'})[r.tag]||'一张纸条';
  function paintHome(){
    const h=concealed(home)?null:home,whisper=$('#nest-whisper');
    const gift=concealed(left)?null:left,widget=$('#rd-us-widget');
    paper.replaceChildren();paper.hidden=whisper.hidden=!(h||gift);
    whisper.textContent=h?.text||(gift?'给你留了'+giftName(gift)+'。':'');
    widget.toggleAttribute('data-paper',!!(h||gift));
    widget.toggleAttribute('data-left',!!gift);
    $('#nest-whisper-label').textContent=gift?'留给你 ›':h?'读纸条 ›':'';
    if(gift)paper.append(btn('留给你的'+giftName(gift)+' ›',()=>open('note'),'invitation','letter'));
    if(!h)return;
    const close=btn('',()=>flag(h,'pin',false,'home'),'dismiss','close');
    const label=el('span','caption',h.tag+'　·　'+h.day.replaceAll('-','.'));
    label.prepend(ui.icon('letter'));
    close.setAttribute('aria-label','仅撤下首页置顶');
    const content=btn(h.text,()=>open('note',h),'hand');
    content.setAttribute('aria-label','读完整纸条 · '+h.text.slice(0,32));
    paper.append(row('byline',label,close),content,
      row('paper-actions',star(h,'home'),line(h,'home'),btn('信箱 ›',()=>open('note'))));
  }
  function star(r,from){const b=btn(r.starred?'已收藏':'收藏',()=>flag(r,'star',!r.starred,from),'','heart');b.setAttribute('aria-pressed',String(!!r.starred));return b;}
  function line(r,from){const b=btn(r.on_line?'已在时间线':'存入时间线',()=>flag(r,'timeline',!r.on_line,from),'','check');b.setAttribute('aria-pressed',String(!!r.on_line));return b;}
  function removeHere(r,shelf){
    if(writing||concealed(r)||!Object.hasOwn(shelves,shelf))return;
    if(!confirm('仅从'+shelves[shelf]+'删除这条记录和这里的备注？聊天原文和其他位置的记录都会保留。'))return;
    return change({id:r.id,rev:r.rev,op:'delete',shelf},dialog.open?tab:shelf);
  }
  function flag(r,op,value,from){
    if(op!=='pin'&&!value)return removeHere(r,op);
    if(op==='pin'&&value&&home&&!confirm('换掉首页上的纸条？其他位置的记录不受影响。'))return;
    return change({id:r.id,rev:r.rev,op,value,from,pin:op==='pin'&&value?home?.id||'':''},from==='home'?'note':tab);
  }
  function showUndo(){
    if(!undo)return;
    const deletion=undo;
    notice.hidden=false;
    notice.replaceChildren(el('span','','已从'+shelves[deletion.shelf]+'删除'),
      btn('撤销',()=>{if(undo===deletion)void change(deletion,deletion.shelf);},'undo','retry'));
  }
  function preference(pref){
    return toggleRow('允许晏川主动留东西',pref.enabled,()=>change({op:'giving',rev:pref.rev,value:!pref.enabled},'note'),
      '聊天或后台唤醒时，悄悄留在信箱。不推送，不用回。随当轮生成，计入当轮用量。','nest-giving-help');
  }
  function toggleRow(label,checked,action,description='',id=''){
    const sw=btn('',action,'giving');
    sw.setAttribute('role','switch');sw.setAttribute('aria-checked',String(checked));
    sw.setAttribute('aria-label',label);
    const title=el('span','',label);
    if(description){
      const hint=el('small','',description);
      hint.id=id;sw.setAttribute('aria-describedby',id);title.append(hint);
    }
    const track=el('span','track');track.setAttribute('aria-hidden','true');
    sw.append(title,track);
    return sw;
  }
  async function unfold(r,x){
    const own=owner,n=page;
    if(!own||writing||concealed(r))return;
    ++homeTicket;busy(true);status('正在拆开…');
    try{
      const {item}=await request(own,'',{op:'view',id:r.id,rev:r.rev});
      if(!current(own)||n!==page)return;
      if(item?.id!==r.id||item.viewed!==true)throw Error('load');
      if(left?.id===r.id)left=null;
      paintHome();busy(false);status('');
      if(concealed(item))showList(tab);
      else{
        const opened=card(item,true);
        opened.tabIndex=-1;x.replaceWith(opened);opened.focus({preventScroll:true});
        window.GuitingFeel.unfold(opened);
      }
    }catch(e){
      if(!current(own)||n!==page)return;
      busy(false);status(errors[e.message]||'暂时拆不开，请联网后再试。');
    }
    void refreshHome();
  }
  async function change(payload,after=tab){
    const own=owner,n=page;
    if(!own||writing)return;
    ++homeTicket;busy(true);
    try{
      const res=await request(own,'',payload);
      if(!current(own)||n!==page)return;
      if(payload.op==='giving'){
        if(res.giving?.enabled!==payload.value)throw Error('save');
        if(!payload.value)left=null;
      }else if(payload.op==='delete'&&payload.shelf){
        if(res.deleted!==payload.id||res.shelf!==payload.shelf||res.rev!==payload.rev+1)throw Error('save');
        // Only a short-lived reference is needed for undo, never the letter or a chat body.
        undo={op:'restore',id:res.deleted,shelf:res.shelf,rev:res.rev};
        if(res.shelf==='note'&&left?.id===res.deleted)left=null;
        if(home?.id===res.deleted){
          home.rev=res.rev;
          if(res.shelf==='star')home.starred=false;
          if(res.shelf==='timeline')home.on_line=false;
        }
        if(!dialog.open)dialog.showModal();
      }else{
        if((payload.op==='delete'?res.deleted:res.item?.id)!==payload.id)throw Error('save');
        if(payload.op==='restore'||(undo?.id===payload.id&&payload.op===undo.shelf&&payload.value))undo=null;
        if(res.item?.pinned&&(payload.op==='create'||payload.op==='pin'))home=res.item;
        else if(home?.id===payload.id&&res.item){
          const {rev,pinned,starred,on_line}=res.item;
          home=pinned?{...home,rev,starred,on_line}:null;
        }
      }
      if(payload.op==='delete'&&dialog.open){
        const deleted=[...body.querySelectorAll('.nest-card')].find(x=>x.dataset.entry===String(payload.id));
        await window.GuitingFeel.collapse(deleted);
        if(!current(own)||n!==page)return;
      }
      paintHome();busy(false);
      if(dialog.open){
        const feedback=payload.op==='restore'?'已恢复到'+shelves[after]+'。':
          payload.op==='memo'?(payload.memo?'备注已保存。':'备注已清空。'):'';
        showList(after,null,feedback);
      }
      else if(payload.op==='pin'&&!payload.value)ui.toast('已撤下首页置顶');
      else if(payload.op==='star')ui.toast(payload.value?'已存入收藏里的小纸条':'已取消收藏');
      else if(payload.op==='timeline')ui.toast(payload.value?'已存入时间线':'已从时间线移除');
      if(!dialog.open||after!=='note')void refreshHome();
    }catch(e){
      if(!current(own)||n!==page)return;
      if(payload.op==='restore'&&['changed','missing'].includes(e.message)){
        undo=null;notice.replaceChildren();notice.hidden=true;
      }
      busy(false);speak(errors[e.message]||'还不能确认保存结果。请稍后核对，原文不会改变。');
      void refreshHome();
    }
  }
  function open(which='note',featured=null){
    if(!owner||writing||!Object.hasOwn(names,which))return false;
    if(!dialog.open)dialog.showModal();
    if(which==='note'&&featured?.pinned){void readPin(featured);return true;}
    showList(which,featured);return true;
  }
  async function readPin(featured){
    tab='note';head('首页置顶');body.dataset.shelf='home';
    const own=owner,n=page;
    body.append(btn('‹ 信箱',()=>showList('note'),'source'));
    status('正在翻开…');
    try{
      const result=await request(own,'?tab=home');
      if(n!==page||!current(own))return;
      const item=result.items[0];
      if(!item||item.id!==featured.id||concealed(item))return showList('note');
      status('');body.append(card(item,true,'home'));
    }catch{if(current(own)&&n===page)status('暂时无法读取，请重新打开。');}
  }
  for(const b of document.querySelectorAll('[data-nest-open]'))b.onclick=()=>open(b.dataset.nestOpen);
  function head(title){
    release();dialog.dataset.busy='false';
    $('#nest-title').textContent=title;$('#nest-title').focus({preventScroll:true});
  }
  function showList(which,featured=null,feedback=''){
    tab=which;head('小窝');
    showUndo();
    const n=page,own=owner;
    body.dataset.shelf=tab;
    const tabs=row('tabs');
    tabs.setAttribute('role','group');tabs.setAttribute('aria-label','共同生活');
    for(const k of Object.keys(kinds)){
      const b=btn(names[k],()=>showList(k));
      b.setAttribute('aria-pressed',String(k===tab));tabs.append(b);
    }
    body.append(tabs);
    const heading=row('heading',el('h3','',intro[tab]));
    if(which!=='star')heading.append(btn(invite[tab],()=>edit(tab),'primary','plus'));
    body.append(heading);
    if(tab==='note'||tab==='star'){
      const links=row('links',btn(tab==='star'?'所有纸条':'收藏的纸条',()=>showList(tab==='star'?'note':'star'),'','heart'),
        btn('未说完',()=>showLater(),'later-link'),
        btn('聊天收藏 ›',()=>{dialog.close();release();ui.showPage('saved');}));
      body.append(links);
    }
    const list=el('div','entries'),more=btn('查看更多',()=>load(next),'more');
    let next='';
    const book=which==='diary'||which==='note';
    const cards=()=>[...list.querySelectorAll('.nest-card')];
    let reading=false,index=0,top=0;
    const canRead=()=>n===page&&current(own)&&!writing&&!editing&&dialog.open;
    const unit=which==='diary'?'篇':'封';
    const toggle=btn('翻阅',()=>{
      if(!canRead())return;
      if(!reading)top=body.scrollTop;
      reading=!reading;
      toggle.setAttribute('aria-pressed',String(reading));
      toggle.textContent=reading?'返回列表':'翻阅';
      if(reading)turn(0);
      else{refresh();body.scrollTop=top;}
    },'reader');
    const previous=btn('上一'+unit,()=>turn(-1)),following=btn('下一'+unit,()=>turn(1));
    const count=el('span','count');
    count.setAttribute('aria-live','polite');
    const nav=row('turns',previous,count,following);
    function refresh(){
      const items=cards();
      toggle.hidden=!items.length;nav.hidden=!reading;
      list.toggleAttribute('data-reading',reading);
      items.forEach((item,i)=>{item.hidden=reading&&index!==i;});
      previous.disabled=index===0;following.disabled=index>=items.length-1;
      count.textContent=(index+1)+' / '+items.length;
    }
    function turn(delta){
      if(!reading||!canRead())return;
      const target=cards()[index+delta];
      if(!target)return;
      index+=delta;refresh();
      body.scrollTop=0;
      if(nav.getBoundingClientRect().bottom>body.getBoundingClientRect().top+body.clientHeight*.45){
        body.scrollTop=Math.max(0,nav.getBoundingClientRect().top-body.getBoundingClientRect().top-6);
      }
      window.GuitingFeel.paper(target,delta||1);
    }
    if(book){
      toggle.hidden=nav.hidden=true;toggle.setAttribute('aria-pressed','false');
      heading.insertBefore(toggle,heading.lastChild);
      body.append(nav);
      window.GuitingFeel.book(list,turn,()=>reading&&canRead());
    }
    // A paper can be repinned from years ago, outside the first page of the inbox.
    const priority=which==='note'?refreshHome():null;
    const displayed=new Set();
    function append(item,full=false){
      if(!item||concealed(item)||displayed.has(item.id))return;
      displayed.add(item.id);list.append(card(item,full));
    }
    body.append(list,more);
    async function load(cursor){
      more.hidden=true;status('正在翻开…');
      try{
        const [v]=await Promise.all([
          request(own,'?tab='+which+(cursor?'&before='+encodeURIComponent(cursor):'')),priority
        ]);
        if(n!==page||!current(own))return;
        if(!Array.isArray(v.items)||typeof v.next!=='string')throw Error('load');
        status(cursor?'':feedback);
        if(!cursor&&which==='note'){
          if(v.giving)nav.before(preference(v.giving));
          if(v.giving?.enabled)append(v.left);
          append(Object.hasOwn(v,'pinned_note')?v.pinned_note:v.items.find(r=>r.pinned)||home,true);
        }
        if(!cursor&&featured)append(v.items.find(r=>r.id===featured.id),true);
        for(const r of v.items)append(r);
        if(!list.childElementCount){
          const img=el('img','art');img.alt='';img.src='relic-assets/26_satin_bow_heart.png';
          list.append(row('empty',img,el('p','',hints[tab])));
        }
        next=v.next;more.hidden=!next;more.textContent='查看更多';
        if(book)refresh();
      }catch{
        if(n!==page||!current(own))return;
        status('暂时无法读取，请联网后重试。');more.textContent='重试';more.hidden=false;
      }
    }
    void load('');
  }
  function reference(s,label){
    const own=owner,n=page;
    const b=btn(label+' ›',async()=>{
      b.disabled=true;
      try{
        await own.openReference({source:s},()=>current(own)&&n===page&&dialog.open);
        if(current(own)&&n===page){dialog.close();release();document.querySelector('.favorite-target')?.focus({preventScroll:true});}
      }catch(e){if(n===page)status(errors[e.message]||'暂时没有找到原消息。');}
      finally{b.disabled=false;}
    },'source');
    return b;
  }
  function showLater(view='open',feedback=''){
    head('未说完');body.dataset.shelf='later';
    $('#nest-switch').hidden=true;$('#nest-close').setAttribute('aria-label','关闭未说完');
    const n=page,own=owner,valid=()=>current(own)&&n===page&&dialog.open;
    const back=btn('‹ 信箱',()=>showList('note')),pref=row('later-pref'),tabs=row('tabs'),list=el('div','entries');
    const more=btn('查看更多',()=>load(next),'more');
    let next='',loading=false;
    more.hidden=true;
    for(const [key,label] of [['open','待聊'],['archive','已提过与已关闭']]){
      const b=btn(label,()=>showLater(key));
      b.setAttribute('aria-pressed',String(key===view));tabs.append(b);
    }
    body.append(row('links',back),pref,tabs,list,more);
    async function save(data){
      if(!valid()||writing||loading)return;
      const top=body.scrollTop;
      busy(true);
      try{
        const v=await request(own,'/later',data);
        if(!valid())return;
        busy(false);status('');
        if(data.op==='enabled'){
          renderSetting(v.setting);
          status(v.setting.enabled?'已开启，从下一轮聊天开始。':'已关闭，已有的话仍保留在这里。');
        }else{
          const old=Array.from(list.children).find(x=>x.dataset.later===data.id);
          if(v.item.state==='pending'||view==='archive')old.replaceWith(thought(v.item));
          else old.remove();
          if(data.op!=='allow')status(data.op==='dismiss'?'已设为不再提。':'这件事已聊完。');
          empty();
        }
        body.scrollTop=top;
      }catch(e){
        if(!valid())return;
        busy(false);
        showLater(view,e.message==='changed'?'另一处刚更新过，已重新读取。':'未能确认保存结果，请核对当前状态。');
      }
    }
    function renderSetting(setting){
      const sw=toggleRow('允许晏川留下未说完的话',setting.enabled,
        ()=>save({op:'enabled',rev:setting.rev,value:!setting.enabled}),
        '最多留 6 件，换窗口或模型也能接着聊。只随普通文字回复生成，计入当轮用量，不单独发消息。关闭后保留已有内容，停止记录和提起。','nest-later-help');
      pref.replaceChildren(sw);
    }
    function thought(r){
      const x=el('article','card');x.dataset.later=r.id;
      const stamp=new Date(r.created).toLocaleString('zh-CN',{year:'numeric',month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false});
      const state={pending:'待聊',mentioned:'已提过',resolved:'已聊完',dismissed:'不再提'}[r.state];
      const copy=el('p','copy',r.text);
      x.append(row('meta',el('span','date',stamp+' · '+(r.provider==='codex'?'Codex':'API')),el('span','date',state)),copy);
      if(r.state==='pending'){
        x.append(el('small','from',r.trigger?'聊到「'+r.trigger+'」时':'等合适的时候'));
        const allow=toggleRow('允许再提',r.allowed,()=>save({op:'allow',id:r.id,rev:r.rev,value:!r.allowed}));
        copy.id='nest-later-'+r.id;allow.setAttribute('aria-describedby',copy.id);x.append(allow);
      }
      const links=row('paper-actions',reference(r.source,'当时的对话'));
      if(r.mentioned)links.append(reference(r.mentioned,'提起的那一刻'));
      x.append(links);
      if(['pending','mentioned'].includes(r.state)){
        const finish=(op,prompt)=>{if(confirm(prompt))void save({op,id:r.id,rev:r.rev});};
        x.append(row('paper-actions',
          btn('聊完了',()=>finish('resolve','将这件事标为已聊完？关闭后不能重新开启。')),
          btn('不再提',()=>finish('dismiss','以后不再主动提起这件事？记录仍可查看，这个操作不能撤销。'))));
      }
      return x;
    }
    function empty(){
      if(!next&&!list.childElementCount)list.append(row('empty',el('p','',view==='open'?'还没有留下的话。':'提过或关闭的话会留在这里。')));
    }
    async function load(cursor){
      if(loading||writing||!valid())return;
      loading=true;more.disabled=true;status('正在读取…');
      try{
        const v=await request(own,'/later?view='+view+'&before='+encodeURIComponent(cursor));
        if(!valid())return;
        if(!Array.isArray(v.items)||typeof v.next!=='string'||typeof v.setting?.enabled!=='boolean')throw Error('load');
        const cards=v.items.filter(r=>!concealed(r)&&!concealed({source:r.mentioned})).map(thought);
        renderSetting(v.setting);list.append(...cards);next=v.next;empty();
        status(feedback);feedback='';more.hidden=!next;more.textContent='查看更多';
      }catch{
        if(!valid())return;
        status('暂时无法读取，请联网后重试。');more.textContent='重试';more.hidden=false;
      }finally{more.disabled=false;loading=false;}
    }
    void load('');
  }
  function card(r,full=false,shelf=tab){
    const x=el('article','card');x.dataset.entry=r.id;
    const gift=r.creator==='ai'&&r.proactive;
    const stamp=gift?new Date(r.created).toLocaleString('zh-CN',{year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false}).replaceAll('/','.'):r.day.replaceAll('-','.');
    const meta=el('span','date',stamp+' · '+r.tag+(r.pinned?' · 首页':''));
    const options=el('details','options'),summary=el('summary','','管理');
    const remove=btn('删除',()=>{
      if(Object.hasOwn(shelves,shelf))return removeHere(r,shelf);
      if(confirm('从'+names[shelf]+'删除这条记录及其附件？聊天原文不受影响。'))
        void change({op:'delete',id:r.id,rev:r.rev});
    },'danger');
    options.append(summary);
    if(!gift)options.append(btn('编辑',()=>edit(r.kind,r)));
    else if(r.viewed)options.append(btn(r.memo?'编辑备注':'添加备注',()=>annotate(r,shelf)));
    options.append(remove);
    const header=row('meta',meta);
    if(shelf!=='home')header.append(options);
    x.append(header);
    if(gift){
      x.classList.add('nest-letter');
      const from=r.origin==='wake'?'聊天之外':'对话中';
      if(!r.viewed){
        const seal=btn('',()=>unfold(r,x),'seal');
        const art=el('img','stamp');art.src='relic-assets/26_satin_bow_heart.png';art.alt='';
        const label=el('span','','留给你的'+giftName(r));
        label.append(el('small','','晏川留下 · '+from));
        seal.append(art,label,el('span','unfold','拆开 ›'));x.append(seal);
        return x;
      }
      x.append(el('span','from','晏川留下 · '+from+' · 已拆开'));
    }
    if(r.title)x.append(el('h4','',r.title));
    if(r.text){
      const text=el('p','copy',r.text);
      x.append(text);
      if(!full&&r.text.length>160){
        text.classList.add('nest-clamp');
        const toggle=btn('展开全文',()=>{toggle.textContent=text.classList.toggle('nest-clamp')?'展开全文':'收起全文';},'source');
        toggle.classList.add('nest-expand');x.append(toggle);
      }
    }
    if(safeUrl(r.url)){
      const action=gift&&({图片:'看图片',音乐:'听歌',帖子:'看帖子'})[r.tag]||'打开';
      const a=el('a','source',action+' '+new URL(r.url).hostname+' ↗');
      a.href=safeUrl(r.url);a.rel='noopener noreferrer';a.target='_blank';x.append(a);
    }
    if(gift&&r.memo)x.append(row('memo',el('small','','我的备注'),el('p','',r.memo)));
    if(r.size){
      const file=btn(r.filename+' · '+Math.ceil(r.size/1024)+' KiB',()=>getFile(r,file),'file','down');
      x.append(file);
    }
    if(r.source){
      const s=r.source;
      x.append(reference(s,'回到原文 · '+s.title+(s.imageCount?' · '+s.imageCount+' 张图':'')));
    }
    if(r.kind==='note'){
      x.append(row('paper-actions',star(r,shelf),line(r,shelf),btn(r.pinned?'撤下首页':'放到首页',()=>flag(r,'pin',!r.pinned,shelf))));
    }else if(r.text)x.append(btn('复制文字',()=>uiCopy(r.text),'source','copy'));
    return x;
  }
  async function uiCopy(text){
    try{await navigator.clipboard.writeText(text);status('文字已复制。');}
    catch{status('请按住文字手动复制。');}
  }
  function photoType(bytes){
    // Only preview known raster signatures, independent of the uploaded filename.
    const matches=(...signature)=>signature.every((value,i)=>bytes[i]===value);
    if(matches(137,80,78,71,13,10,26,10))return 'image/png';
    if(matches(255,216,255))return 'image/jpeg';
    if(matches(71,73,70,56,55,97)||matches(71,73,70,56,57,97))return 'image/gif';
    if(matches(82,73,70,70)&&String.fromCharCode(...bytes.slice(8,12))==='WEBP')return 'image/webp';
    return '';
  }
  async function getFile(r,b){
    const own=owner,n=page;b.disabled=true;
    try{
      const v=await request(own,'/'+encodeURIComponent(r.id)+'/file');
      if(!current(own)||n!==page)return;
      const bytes=Uint8Array.from(atob(v.data),s=>s.charCodeAt(0));
      if(bytes.length!==r.size)throw Error('file');
      const type=photoType(bytes),url=URL.createObjectURL(new Blob([bytes],{type:type||'application/octet-stream'}));urls.add(url);
      const a=el('a','source','下载 '+r.filename);a.href=url;a.download=r.filename;b.replaceWith(a);
      if(type){
        const img=el('img','photo');img.alt=r.filename;img.src=url;img.onerror=()=>img.remove();a.before(img);
      }else a.click();
    }catch{if(n===page)status('未能读取文件，请稍后重试。');}
    finally{b.disabled=false;}
  }
  function field(name,control,label){
    control.id='nest-'+name;
    const l=el('label','field');l.append(el('span','',label),control);return l;
  }
  function choices(values){
    const x=el('select');
    for(const [k,label] of Object.entries(values))x.add(new Option(label,k));
    return x;
  }
  function encode(file){
    return new Promise((resolve,reject)=>{
      const reader=new FileReader();reader.onerror=reader.onabort=()=>reject(Error('file'));
      reader.onload=()=>resolve({name:file.name,data:String(reader.result).split(',')[1]});reader.readAsDataURL(file);
    });
  }
  function annotate(record,shelf){
    if(!owner||writing||!record.viewed||concealed(record))return;
    head(record.memo?'编辑备注':'添加备注');
    const n=page,own=owner;
    editing=true;editingSource=record;dialog.dataset.busy='true';
    const form=el('form','editor'),memo=el('textarea'),count=el('span','hint');
    memo.rows=5;memo.maxLength=600;memo.value=record.memo||'';
    memo.placeholder='写下你读到这里时的想法…';
    const cancel=btn('取消',()=>{if(!dirty||confirm('放弃这次编辑吗？'))showList(shelf,record);});
    const save=el('button','primary','保存');save.id='nest-save';save.type='submit';
    const update=()=>{
      count.textContent=memo.value.length+' / 600';
      dirty=memo.value.trim()!==(record.memo||'');save.disabled=!dirty;
    };
    memo.oninput=update;update();
    form.append(el('p','excerpt',record.text),field('memo-text',memo,'我的备注'),
      row('memo-info',el('p','hint','只在'+shelves[shelf]+'显示，保留原信。'),count),
      row('form-actions',cancel,save));
    form.onsubmit=e=>{
      e.preventDefault();
      if(n!==page||!current(own)||writing||!dirty||concealed(record))return;
      void change({op:'memo',shelf,id:record.id,rev:record.rev,memo:memo.value.trim()},shelf);
    };
    body.append(form);
  }
  function edit(initial,record=null,origin=null){
    const own=owner;
    if(!own||writing)return;
    if(!dialog.open)dialog.showModal();
    head(origin?'收进小窝':record?'编辑'+names[initial]:invite[initial]);
    editing=true;editingSource=record||origin;dialog.dataset.busy='true';
    const n=page,pin=home?.id||'',id=record?.id||Array.from(crypto.getRandomValues(new Uint8Array(16)),x=>x.toString(16).padStart(2,'0')).join('');
    const form=el('form','editor');form.autocomplete='off';form.addEventListener('input',()=>{dirty=true;});
    const source=record?.source||origin?.source||null;
    const shelf=record&&Object.hasOwn(shelves,tab)?tab:null;
    if(shelf)form.append(el('p','hint','只修改'+shelves[shelf]+'里的这条记录，其他位置和聊天原文保持不变。'));
    if(source)form.append(el('p','from','摘自「'+source.title+'」 · '+(source.role==='ai'?'回复':'提问')+(source.imageCount?' · 图片请回到原文查看':'')));
    const destination=choices(Object.fromEntries(Object.keys(kinds).map(k=>[k,names[k]])));
    destination.value=initial;
    const tag=el('select'),date=el('input'),title=el('input'),text=el('textarea'),url=el('input'),file=el('input');
    date.type='date';date.value=record?.day||today();date.required=true;
    title.maxLength=100;title.value=record?.title||'';title.placeholder='留个名字，方便再找';
    text.value=record?.text??origin?.text??'';text.rows=6;
    url.maxLength=2048;url.inputMode='url';url.placeholder='https://';url.value=record?.url||origin?.url||'';
    file.type='file';
    const tagField=field('tag',tag,'分类'),titleField=field('name',title,'标题 · 选填'),urlField=field('url',url,'网址 · 选填'),
      fileField=field('file',file,'图片或文件 · 选填，最多 2 MiB');
    const hint=el('p','hint'),save=el('button','primary','保存');save.type='submit';save.id='nest-save';
    function update(){
      const k=destination.value,note=k==='note';
      tag.replaceChildren(...kinds[k].map(v=>new Option(v,v)));
      if(record)tag.value=record.tag;
      else if(source?.imageCount&&kinds[k].includes('图片'))tag.value='图片';
      else if(url.value&&kinds[k].includes('链接'))tag.value='链接';
      tagField.hidden=tag.options.length===1;
      titleField.hidden=note;urlField.hidden=note||k==='diary';
      fileField.hidden=!!record||!['media','material'].includes(k);
      text.placeholder=note?'一句想说的话…':hints[k];text.required=note||k==='diary';
      text.maxLength=note?500:12000;
      save.textContent=note&&!record?'放到首页':'保存';
      hint.textContent=note&&!record?(pin?'会替换首页置顶，其他位置不变。':'首页会显示这一张纸条。')+'最多 500 字。':
        record?.filename?'保留附件 · '+record.filename:'保存在归汀的小窝里，登录后可以跨设备查看。';
    }
    destination.onchange=update;update();
    if(!record)form.append(field('kind',destination,'放在哪里'));
    form.append(row('fields',tagField,field('date',date,'日期')),titleField,field('text',text,'内容'),urlField,fileField,hint,
      row('form-actions',btn('取消',()=>{
        if(origin)return leave();
        if(!dirty||confirm('放弃这次编辑吗？'))showList(tab);
      }),save));
    form.onsubmit=async e=>{
      e.preventDefault();
      if(writing||!current(own)||n!==page)return;
      const k=destination.value,link=urlField.hidden?'':url.value.trim(),f=fileField.hidden?null:file.files[0],
        name=titleField.hidden?'':title.value.trim(),value=text.value;
      if(value.length>text.maxLength)return status('请将内容缩短至 '+text.maxLength+' 字以内再保存。');
      if(!value.trim()&&(text.required||!(name||link||f)))return status('写点内容、填个标题或添加文件后再保存。');
      if(link&&!safeUrl(link))return status(errors.link);
      if(f&&(!f.size||f.size>2*1024*1024||f.name.length>160))return status('请选择非空文件，文件名不超过 160 字，大小不超过 2 MiB。');
      const fields={id,tag:tag.value,day:date.value,title:name,text:value,url:link};
      status('');
      if(record)return change({...fields,op:'edit',rev:record.rev,...(shelf?{shelf}:{})},tab);
      let payload=null;
      if(f){
        busy(true);
        try{payload=await encode(f);}
        catch{if(n===page)status('无法读取这个文件，请重新选择。');return;}
        finally{if(n===page)busy(false);}
      }
      if(!current(own)||n!==page)return;
      await change({...fields,op:'create',kind:k,file:payload,source,pin:k==='note'?pin:''},k);
    };
    body.append(form);
  }
  async function collect(client,sid,m){
    const own=owner,n=page;
    if(!own||client!==own.client||sid!==client.state.active||writing||dialog.open)return;
    try{
      const conversationId=client.conversationOf(sid);
      const images=data.questionImages(m);
      const source={conversationId,sessionId:sid,messageId:m.id,role:m.from,
        title:(client.state.sessions.find(s=>s.id===conversationId)?.title||'旧主线记录').slice(0,240),
        textHash:await data.hashText(m.text),imageCount:images.length,imageHash:images.length?await data.imageHash(images):''};
      if(!current(own)||n!==page||sid!==client.state.active||dialog.open||$('#page-chat').hidden)return;
      const text=m.text||images.length+' 张图片',link=text.match(/https?:\/\/[^\s<>"「」]+/i)?.[0].replace(/[。，、；！？）]+$/,'')||'';
      const url=safeUrl(link)?link:'';
      edit(images.length||url?'media':text.length<=500?'note':'timeline',null,{source,text,url});
    }catch{if(current(own))ui.toast('暂时无法保存原文位置，请稍后再试。');}
  }
  // Permissions follow the selected conversation version. Only status lives
  // in this tab, and the relay makes the final decision on each send.
  let choiceState=null,choiceKey='',generation=0,refresh;
  const quiet=btn('禁言中 · 点此解除',()=>releaseMute(),'chat-mute-badge');
  quiet.hidden=true;
  $('#message-input')?.closest('.composer-line')?.before(quiet);
  function forgetChoices(){
    generation++;clearTimeout(refresh);choiceState=null;choiceKey='';quiet.hidden=true;
  }
  function permitted(own,sid){
    const p=window.GuitingPrivacy;
    return current(own)&&sid&&sid!==window.GuitingChat.LEGACY&&!p?.locked&&!p?.sensitive(sid)&&
      !p?.sensitive(own.client.conversationOf(sid));
  }
  async function chatSettings(own,sid,op='get',value,rev){
    const data=op==='get'?await request(own,'/chat-choices?sid='+encodeURIComponent(sid)):
      await request(own,'/chat-choices',{sid,op,value,rev});
    if(!permitted(own,sid)||!Number.isSafeInteger(data.rev)||
        !['muted','follow','pending','allow'].every(k=>typeof data[k]==='boolean'))throw Error('unavailable');
    return {...data,sid};
  }
  function rememberChoices(own,v){
    if(!permitted(own,v.sid)||own.client.state.active!==v.sid||
        choiceState?.sid===v.sid&&v.rev<choiceState.rev)return;
    own.client.rememberRhythm?.(v.sid,v.rhythm,v);
    choiceState=v;quiet.hidden=!v.muted;
  }
  function syncChoices(client,view,force=false){
    const own=owner,sid=client?.state.active;
    if(!permitted(own,sid)||own.client!==client||!['api','codex'].includes(view?.session?.provider)||
        client.state.status!=='online'||$('#app-shell').dataset.page!=='chat')return forgetChoices();
    if(choiceState?.sid!==sid&&choiceState)forgetChoices();
    if(view.chatChoices)rememberChoices(own,view.chatChoices);
    const latest=view.messages.findLast(m=>m.from==='ai'&&m.kind==='reply'&&!m.streaming);
    const key=[sid,latest?.id].join('|');
    if(!force&&key===choiceKey)return;
    const previous=choiceKey;
    choiceKey=key;clearTimeout(refresh);
    const ticket=++generation;
    // Opening a conversation uses the existing history response. Only a new
    // assistant turn with permission to change mute can need a fresh read.
    if(!choiceState||(!choiceState.muted&&!choiceState.allow))return;
    if(!force&&(!latest||!previous.startsWith(sid+'|')||view.loading))return;
    refresh=setTimeout(async()=>{
      if(ticket!==generation||!permitted(own,sid))return;
      try{
        const v=await chatSettings(own,sid);
        if(ticket===generation)rememberChoices(own,v);
      }catch{if(ticket===generation)choiceKey='';}
    },350);
  }
  async function releaseMute(){
    const v=choiceState,own=owner;
    if(!v?.muted||!permitted(own,v.sid)||own.client.state.active!==v.sid)return;
    quiet.disabled=true;
    try{
      const updated=await chatSettings(own,v.sid,'muted',false,v.rev);
      rememberChoices(own,updated);
      if(current(own))ui.toast('禁言已解除。');
    }catch{
      if(current(own)){ui.toast('状态已变化，请重新核对。');syncChoices(own.client,own.client.view(),true);}
    }finally{quiet.disabled=false;}
  }
  function preventWords(client,text,file){
    const v=choiceState;
    if(!v?.muted||owner?.client!==client||client.state.active!==v.sid)return false;
    if(!file&&!/[\p{Script=Han}]|[a-z]{4}|https?:/iu.test(text.replace(/\[sticker:[1-9][0-9]{7}\]/g,'')))return false;
    ui.toast('禁言中，只能发表情、表情包或颜文字。点输入框上方即可解除。');return true;
  }
  document.addEventListener('visibilitychange',()=>{
    if(document.hidden)forgetChoices();
    else if(owner)syncChoices(owner.client,owner.client.view());
  });
  function choiceMenu(own,session){
    $('#session-choices')?.remove();
    const sid=own.client.selectedVersion?.(session.id)||session.id;
    if(!permitted(own,sid)||!['api','codex'].includes(session.provider))return;
    const trigger=btn('聊天节奏、续话与禁言',()=>{
      if(!permitted(own,sid)||writing||dialog.open)return;
      $('#session-actions-dialog').close();dialog.showModal();head('聊天节奏');
      body.dataset.shelf='choices';$('#nest-switch').hidden=true;
      $('#nest-close').setAttribute('aria-label','关闭聊天节奏');
      const n=page,valid=()=>permitted(own,sid)&&dialog.open&&page===n;
      async function load(op='get',value,rev){
        if(!valid()||writing)return;
        if(op==='get')status('正在读取…');else busy(true);
        try{
          const v=await chatSettings(own,sid,op,value,rev);
          if(!valid())return;
          busy(false);rememberChoices(own,v);
          const change=key=>()=>load(key,!v[key],v.rev);
          const panel=row('wake-actions',toggleRow('续话标记',v.follow,change('follow'),
            '还有话想说时，晏川可以做个标记。这个窗口轮到自唤醒时可以回来接着说，你先回复就取消。','follow-help'));
          if(v.pending)panel.append(btn('有一句待续 · 取消标记',()=>load('cancel',false,v.rev),'wake-option'));
          panel.append(toggleRow('禁言模式',v.muted,change('muted'),
            '你们只能发表情、表情包和颜文字。双方都能解除，期间暂停本窗的主动消息。','mute-help'),
            toggleRow('允许晏川主动开启禁言',v.allow,change('allow'),
            '开启后，晏川也能在聊天中发起。你随时可以解除。','allow-mute-help'));
          const t=v.time_sense;
          if(t&&Number.isSafeInteger(t.rev)&&typeof t.editing==='boolean'&&typeof t.life==='boolean'){
            const rows=[
              toggleRow('编辑时间',t.editing,()=>load('editing',!t.editing,t.rev),
                '发送文字时，随消息保存从动笔到发送的总时长和活跃编辑估时。停顿超过 5 秒或切到后台只计入总时长。不会上传未发送的内容。','time-editing'),
              toggleRow('生活时间',t.life,()=>load('life',!t.life,t.rev),
                '你说要去做什么，晏川可以记下大约要多久。只在聊天和原有自唤醒时看一眼，不额外唤醒。最多同时三件，超过预计时长两倍就忘记，关闭即清空。','time-life')
            ];
            if(t.life&&Array.isArray(t.activities)&&t.activities.length){
              for(const a of t.activities)rows.push(el('small','',a.what+' · 已过'+a.elapsed+' · 估计'+a.minutes+'分钟'));
              rows.push(btn('清空生活时间',()=>load('clear_life',false,t.rev),'wake-option'));
            }
            panel.prepend(...rows);
          }
          const pace=v.rhythm;
          if(pace&&Number.isSafeInteger(pace.rev)){
            const option=(key,label,hint)=>toggleRow(label,pace[key]===true,
              ()=>load(key,!pace[key],pace.rev),hint,'rhythm-'+key);
            panel.prepend(
              option('split','分段气泡','晏川可以分几句发。很短的相邻句子会合在一起，整轮仍可收藏或重新生成。'),
              option('burst','等你说完','连发的文字会等 2.5 秒再一起送出。还在写就多等一会儿，最多 20 秒。切到后台立即提交已发送的部分。'),
              option('hesitation','欲言又止','本窗负责自唤醒时，写满 4 字后清空 3 秒、停笔 90 秒或带着草稿离开，晏川会再等 40 秒。你继续写或发送就取消。只传输入状态和大致长短，正文留在本机。10 分钟内最多一次。')
            );
          }
          body.replaceChildren(row('wake-current',el('small','','仅此对话'),el('h3','',session.title||'当前对话')),panel);
          status(op==='get'?'':op==='cancel'?'已取消这次续话。':'已保存。');
        }catch{
          if(!valid())return;
          busy(false);status('暂时无法确认设置，请重新读取。');
          body.replaceChildren(btn('重新读取',()=>load()));
        }
      }
      void load();
    });
    trigger.id='session-choices';trigger.setAttribute('aria-haspopup','dialog');
    $('#session-wake').after(trigger);
  }
  function wakeMenu(client,session){
    $('#session-wake')?.remove();
    const own=owner;
    if(!own||own.client!==client||!session?.id)return;
    const trigger=btn('自唤醒',()=>{
      if(!current(own)||writing||dialog.open)return;
      $('#session-actions-dialog').close();
      dialog.showModal();head('自唤醒');
      body.dataset.shelf='wake';$('#nest-switch').hidden=true;
      $('#nest-close').setAttribute('aria-label','关闭自唤醒设置');
      const n=page;
      const valid=()=>current(own)&&dialog.open&&page===n;
      const accessible=s=>s&&!window.GuitingPrivacy?.sensitive(s.id);
      const lookup=id=>client.state.sessions.find(s=>s.id===id&&s.provider==='codex'&&accessible(s));
      async function load(payload=null){
        if(!valid()||writing)return;
        if(payload?.mode==='codex'&&!lookup(session.id))return status('请重新打开可用的 Codex 会话。');
        if(payload)busy(true);else status('正在读取…');
        try{
          const {target,enabled,surf,surf_rev,surf_ready,attention,attention_rev}=await request(own,'/wake',payload);
          if(!valid())return;
          if(!target||!['codex','paused','api'].includes(target.mode)||typeof enabled!=='boolean')throw Error('load');
          busy(false);status('');
          const selected=lookup(target.sid),here=lookup(session.id);
          const label=target.mode==='paused'?'已暂停':target.mode==='api'?'原有 API 会话':
            selected?'Codex · '+(selected.title||'未命名会话'):'Codex · 会话不可用或已隐藏';
          const currentChoice=row('wake-current',el('small','',enabled?'服务器总开关已开启':'服务器总开关未开启'),
            el('h3','',label),el('p','',enabled?'一次只唤醒一个会话。切换聊天窗口不会改变选择。':
              '现在只保存选择。开启 Render 的 AUTONOMOUS_WAKE_ENABLED 后才会运行。'));
          const actions=row('wake-actions');
          function choice(mode,sid,title,description){
            const active=target.mode===mode&&target.sid===sid;
            const b=btn('',()=>load({mode,sid,rev:target.rev}),'wake-option');
            b.setAttribute('aria-pressed',String(active));b.disabled=active;
            const text=el('span','',title);text.append(el('small','',description));
            b.append(text,el('span','',active?'已选':'选择'));actions.append(b);
          }
          if(here)choice('codex',here.id,'当前 Codex 会话','沿用「'+(here.title||'未命名会话')+'」的模型，消耗 Codex 额度。不可用时跳过，不切换到 API。');
          else actions.append(el('p','','要使用 Codex，请在想唤醒的普通 Codex 会话中打开这里。'));
          choice('api','','原有 API 会话','沿用原来的会话，消耗 API 额度。');
          choice('paused','','暂停自唤醒','停止后续唤醒，保留正常聊天和信箱。');
          body.replaceChildren(currentChoice,actions,el('p','wake-help','主动消息沿用原有通知渠道。想让晏川安静地留纸条，可以在「信箱」开启「允许晏川主动留东西」。'));
          if(typeof attention==='boolean'&&Number.isSafeInteger(attention_rev)){
            const control=toggleRow('持续情境与字条',attention,()=>{
              if(attention&&!window.confirm('关闭并清空 API 和 Codex 的短期情境与字条？原有自唤醒、泡泡和信件会保留。'))return;
              load({attention:!attention,attention_rev});
            },'仅限选中的会话。API 和 Codex 分开存，各留 3 条，最长 24 小时。关闭即清空。','wake-attention-help');
            const detail=el('details','wake-detail');
            detail.append(el('summary','','醒来可以做什么'),el('p','',
              '字条和发给晏川的泡泡邀请可以让他提前醒来。他可以接着聊、回泡泡，也可以休息。选看一条邀请时会额外调用一次当前模型。只留在这里的留言不会发给他。'),
              el('p','','珍藏、冲浪和留信各用原来的开关。连续两次安静后，第三次仍会准备一条消息，发送受冷却限制。'));
            body.insertBefore(row('wake-attention',control,detail),body.lastChild);
          }
          if(typeof surf==='boolean'&&Number.isSafeInteger(surf_rev)){
            const description='随当前唤醒目标生效。晏川偶尔会到檐廊浏览公开网页，有趣时可以带回来聊。使用所选模型的额度。';
            const control=toggleRow('主动冲浪',surf,()=>load({surf:!surf,surf_rev}),
              description+(surf_ready?'':' 檐廊暂不可用，恢复后再浏览。'),'wake-surf-help');
            body.insertBefore(control,body.lastChild);
          }
          if(payload&&'attention' in payload)status(attention?'已开启，随自唤醒生效。':'已关闭并清空短期情境与字条。');
          else if(payload&&'surf' in payload)status(surf?'冲浪偏好已保存，随自唤醒生效。':'已关闭主动冲浪。');
          else if(payload)status(enabled?'选择已保存。':'选择已保存，服务器总开关仍未开启。');
        }catch(e){
          if(!valid())return;
          busy(false);
          status(e.message==='wake_unavailable'?'请先完成一次普通 Codex 对话，等当前回复结束后再试。':
            e.message==='changed'?'另一台设备已修改选择，请重新打开核对。':'暂时无法确认设置，请联网后重新打开。');
        }
      }
      void load();
    });
    trigger.id='session-wake';trigger.setAttribute('aria-haspopup','dialog');
    $('#session-context').after(trigger);choiceMenu(own,session);
  }
  async function overview(tab,signal){
    if(!owner||!['home','timeline'].includes(tab))throw Error('unavailable');
    const result=await request(owner,'?tab='+tab,null,signal);
    if(!Array.isArray(result.items))throw Error('load');
    return result.items.filter(item=>item&&!concealed(item)&&!concealed({source:item.mentioned})&&
      !(item.creator==='ai'&&item.proactive&&!item.viewed)).slice(0,tab==='home'?1:3);
  }
  window.GuitingNest=Object.freeze({bind,clear,open,collect,wakeMenu,syncChoices,preventWords,overview,prepareUpdate(){
    if(writing||dirty)throw Error('nest_busy');
  }});
})();
