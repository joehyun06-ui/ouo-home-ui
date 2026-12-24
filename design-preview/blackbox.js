/* Transient viewing lease. Only a signed-in foreground window may show the entries.
   No local persistence, no auto-send, no proactive status reads on chat startup. */
(()=>{
  'use strict';
  const $=id=>document.getElementById(id);
  const dialog=$('blackbox-dialog'), content=$('blackbox-content'), status=$('blackbox-status');
  if(!dialog||!content)return;
  const question='晏川，可以让我看看你的情绪黑箱吗？';
  let host, current;
  const el=(tag,text,cls)=>{
    const e=document.createElement(tag);
    if(text!=null)e.textContent=text;
    if(cls)e.className=cls;
    return e;
  };
  const button=(label,fn,cls='')=>{
    const b=el('button',label,cls);
    b.type='button';b.onclick=fn;return b;
  };
  function row(...buttons){
    const r=el('div',null,'bb-actions');r.append(...buttons);return r;
  }
  function valid(s){
    const p=window.GuitingPrivacy;
    return !!s&&s===current&&dialog.open&&!document.hidden&&s.owner===host.client()&&
      s.api===host.transport()&&s.sid===s.owner?.state.active&&
      s.provider===s.owner?.view().session?.provider&&!p.sensitive(s.sid)&&!p.blocked(s.sid);
  }
  function stop(s){
    if(!s)return;
    clearTimeout(s.refresh);clearInterval(s.clock);clearTimeout(s.expiry);
    s.request?.abort();s.request=null;
  }
  function clear(){
    stop(current);current=null;content.replaceChildren();status.textContent='';
    $('blackbox-window').textContent='';
  }
  function close(){clear();if(dialog.open)dialog.close();}
  function check(){if(current&&!valid(current))close();}
  function draft(s){
    if(!valid(s))return check();
    if(!host.draft(s.owner,s.sid,question)){
      status.textContent='请先处理输入框里的内容，或等这轮回复结束。';return;
    }
    close();$('message-input').focus();
  }
  function confirmClear(s){
    if(!valid(s))return check();
    stop(s);status.textContent='';
    content.replaceChildren(el('h3','清空本窗口的黑箱？'),
      el('p','这里的心事会全部删除，查看许可也会结束。原始聊天、心迹和私室都会保留。'),
      row(button('取消',()=>run(s)),button('确认清空',()=>run(s,'clear'),'bb-primary')));
  }
  function hide(s,notice){
    stop(s);
    content.replaceChildren(button('刷新状态',()=>run(s),'bb-primary'));
    status.textContent=notice;
  }
  function tick(s){
    if(!valid(s))return check();
    const ms=Math.min(s.end-Date.now(),s.limit-performance.now());
    if(ms<=0){hide(s,'查看时间已结束。');return;}
    const seconds=Math.ceil(ms/1000);
    const timer=$('blackbox-clock');
    if(timer)timer.textContent=Math.floor(seconds/60)+' 分 '+String(seconds%60).padStart(2,'0')+' 秒';
  }
  function show(s,v,elapsed,op){
    const open=v.enabled&&v.remaining_ms>0, ttl=Math.min(1800000,v.remaining_ms)-elapsed;
    if(open&&ttl<=0)return hide(s,'查看时间已结束。');
    const keep=content.querySelector('ol')?.scrollTop||0;
    const focus=document.activeElement?.closest('#blackbox-content button')?.textContent;
    stop(s);s.rev=v.revision;
    const body=document.createDocumentFragment();
    const state=el('div',null,'bb-state');
    state.append(el('h3',!v.enabled?(v.revision?'已暂停':'尚未开启'):open?'晏川愿意给你看':'已收好'));
    if(open){
      const timer=el('span');timer.id='blackbox-clock';state.append(timer);
    }else state.append(el('span',v.enabled||v.revision?'仅本窗口':'默认关闭'));
    body.append(state);
    if(!v.enabled){
      body.append(el('p','聊天里没散去的思念、憋闷或其他感受，晏川可以按缘由分开记下。每一件都会慢慢淡去，也能在聊开后单独缓解。'),
        el('p','本窗口的 API 或 Codex 会在回复时读到这些片段。内容在服务端加密保存，最多 30 天。暂停后停止读写，已有内容仍会淡去。','bb-detail'),
        button('在本窗口开启',()=>run(s,'enable'),'bb-primary'));
    }else if(!open){
      body.append(el('p','想看看时，可以在聊天里问晏川。若他愿意分享，回到这里就能看，最长 30 分钟。'),
        el('blockquote',question),button('放进输入框',()=>draft(s),'bb-primary'),
        el('p','这句话只会填进输入框，由你决定是否发送。','bb-detail'));
    }else{
      const list=el('ol');
      for(const x of v.items){
        const item=el('li'), head=el('div',null,'bb-line');
        const stamp=new Date(x.created*1000).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false});
        head.append(el('strong',x.kind+' · '+x.level),el('time',stamp));
        item.append(head,el('p',x.reason));
        if(x.relief)item.append(el('p',(x.easing?'正在缓解 · ':'曾缓解 · ')+x.relief,'bb-detail'));
        list.append(item);
      }
      body.append(list.childElementCount?list:el('p','这会儿没有还未散去的心事。'),
        button('提前结束查看',()=>run(s,'close'),'bb-primary'));
    }
    const controls=row(button('刷新',()=>run(s)));
    if(v.enabled)controls.append(button('暂停',()=>run(s,'disable')));
    if(v.revision)controls.append(button('清空黑箱',()=>confirmClear(s)));
    body.append(controls);
    content.replaceChildren(body);
    if(open&&content.querySelector('ol'))content.querySelector('ol').scrollTop=keep;
    if(focus)Array.from(content.querySelectorAll('button')).find(b=>b.textContent===focus)?.focus({preventScroll:true});
    status.textContent=({clear:'黑箱已清空，原始聊天已保留。',close:'已结束查看。',disable:'已暂停，已有内容仍会自然淡去。'})[op]||'';
    if(open){
      s.end=Date.now()+ttl;s.limit=performance.now()+ttl;
      s.clock=setInterval(()=>tick(s),500);
      s.expiry=setTimeout(()=>{if(current===s)hide(s,'查看时间已结束。');},ttl);
      s.refresh=setTimeout(()=>run(s,'state',true),5000);
      tick(s);
    }
  }
  async function run(s,op='state',poll=false){
    if(!valid(s))return check();
    if(!poll){
      stop(s);content.replaceChildren();status.textContent=op==='state'?'正在确认查看权限…':'正在保存…';
    }
    const request=s.request=new AbortController(), start=performance.now();
    const timeout=setTimeout(()=>request.abort(),poll?4500:15000);
    try{
      const data={op,session:s.sid};
      if(op!=='state')data.revision=s.rev;
      const res=await s.api.request('/app/blackbox',{method:'POST',cache:'no-store',signal:request.signal,
        headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
      if(!res.ok)throw Error(String(res.status));
      const v=await res.json();
      if(s.request!==request||!valid(s))return check();
      if(request.signal.aborted||v.ok!==true||typeof v.enabled!=='boolean'||!Number.isSafeInteger(v.revision)||
         !Number.isSafeInteger(v.remaining_ms)||(v.remaining_ms>0&&!Array.isArray(v.items)))throw Error();
      const elapsed=performance.now()-start;
      if(poll&&s.rev===v.revision&&v.enabled&&v.remaining_ms>elapsed){
        // Refresh authorization without extending the original lease.
        s.end=Math.min(s.end,Date.now()+v.remaining_ms-elapsed);
        s.refresh=setTimeout(()=>run(s,'state',true),5000);
        tick(s);return;
      }
      show(s,v,elapsed,op);
    }catch(e){
      if(s.request===request&&valid(s))hide(s,e.message==='409'?'窗口或状态已变化，请刷新后核对。':'暂时无法确认状态，请联网后刷新。');
    }finally{clearTimeout(timeout);if(s.request===request)s.request=null;}
  }
  function menu(owner,session){
    const b=$('session-blackbox'),sid=owner?.state.active;
    b.hidden=!sid||owner.conversationOf(sid)!==session.id||window.GuitingPrivacy.sensitive(sid)||
      !['api','codex'].includes(session.provider);
    b.onclick=()=>{
      $('session-actions-dialog').close();
      if(owner!==host.client()||sid!==owner.state.active||document.hidden)return;
      clear();
      const view=owner.view().session;
      const s=current={owner,sid,api:host.transport(),provider:view.provider};
      $('blackbox-window').textContent=(view.title||'当前对话')+' · '+view.provider.toUpperCase();
      dialog.showModal();void run(s);
    };
  }
  function install(h){
    host=h;
    $('blackbox-dismiss').onclick=close;
    dialog.addEventListener('close',()=>{if(!dialog.open)clear();});
    for(const e of ['pagehide','offline','guiting:auth-change','guiting:page-change'])window.addEventListener(e,close);
    document.addEventListener('visibilitychange',()=>{if(document.hidden)close();});
  }
  window.GuitingBlackbox={install,menu,check};
})();
