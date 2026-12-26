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
  // The folded summary and the timed notes have independent requests and lifetimes.
  const now=el('section',null,'bb-now'), details=el('div',null,'bb-readings');
  const toggle=button('此刻的我',()=>{
    const s=current;
    if(!valid(s)||now.hidden)return check();
    if(!details.hidden)return fold(s);
    details.hidden=false;
    toggle.setAttribute('aria-expanded','true');
    readTone(s);
  });
  details.id='blackbox-readings';
  toggle.setAttribute('aria-controls',details.id);
  toggle.setAttribute('aria-expanded','false');
  now.hidden=details.hidden=true;
  now.append(toggle,details);content.before(now);
  const moods=new Set('平静 温暖 俏皮 慵懒 占有欲 心疼 思念 逗弄 得意 沉醉 醋意 焦躁 动气 疏离 压抑 被忽略 不安 刺痛 愧疚 失落'.split(' '));
  const intentions=new Map([['靠近','想靠近你'],['亲密','想和你亲近'],['交谈','想和你聊聊'],['行动','想做点什么'],['无','暂无']]);
  function fold(s,conceal=false){
    if(s){
      clearTimeout(s.nextTone);
      s.toneRequest?.abort();s.toneRequest=null;
    }
    toggle.setAttribute('aria-expanded','false');
    details.hidden=true;details.replaceChildren();
    if(conceal)now.hidden=true;
  }
  function reading(label,value){
    const line=el('div',null,'bb-reading');
    line.append(el('span',label));
    if(typeof value==='number'){
      const track=el('span',null,'bb-track'),fill=el('i');
      track.setAttribute('aria-hidden','true');
      fill.style.width=value+'%';track.append(fill);
      line.append(track);
    }
    line.append(el('strong',String(value)));
    return line;
  }
  async function readTone(s){
    if(!valid(s)||now.hidden||details.hidden)return check();
    clearTimeout(s.nextTone);
    s.toneRequest?.abort();
    const request=s.toneRequest=new AbortController();
    const fresh=()=>s.toneRequest===request&&valid(s)&&!now.hidden&&!details.hidden;
    const timeout=setTimeout(()=>request.abort(),12000);
    if(!details.childElementCount)details.append(el('p','正在读取…','bb-detail'));
    try{
      const res=await s.api.request('/app/blackbox',{method:'POST',cache:'no-store',signal:request.signal,
        headers:{'Content-Type':'application/json'},body:JSON.stringify({op:'tone',session:s.sid})});
      if(!res.ok)throw Error(String(res.status));
      const v=await res.json(),t=v?.tone;
      if(!fresh())return check();
      if(request.signal.aborted||v.ok!==true||!t||!moods.has(t.mood)||!intentions.has(t.focus)||
         ![t.desire,t.restraint].every(x=>Number.isInteger(x)&&x>=0&&x<=100)||
         typeof t.afterglow!=='boolean'||typeof t.baseline!=='boolean')throw Error();
      details.replaceChildren(reading('心境',t.mood),reading('欲望',t.desire),reading('克制',t.restraint),
        reading('倾向',intentions.get(t.focus)),reading('余韵',t.afterglow?'仍在':'无'));
      if(t.baseline)details.append(el('p','还没有新的心境，数字为初始值。','bb-detail'));
      s.nextTone=setTimeout(()=>readTone(s),30000);
    }catch(e){
      if(!fresh())return check();
      if(e.message==='409'||e.message==='401'){fold(s,true);return hide(s,'窗口或状态已变化，请刷新后核对。');}
      details.replaceChildren(el('p','暂时读不到，收起后再试。','bb-detail'));
    }finally{
      clearTimeout(timeout);
      if(s.toneRequest===request)s.toneRequest=null;
    }
  }
  function stop(s){
    if(!s)return;
    clearTimeout(s.refresh);clearInterval(s.clock);clearTimeout(s.expiry);
    s.request?.abort();s.request=null;
  }
  function clear(){
    fold(current,true);stop(current);current=null;content.replaceChildren();status.textContent='';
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
    fold(s,true);stop(s);status.textContent='';
    content.replaceChildren(el('h3','清空本窗口的黑箱？'),
      el('p','心境会回到初始值，心事会全部删除，查看许可也会结束。原始聊天、心迹和私室都会保留。'),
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
    if(!v.enabled)fold(s,true);
    else now.hidden=false;
    const body=document.createDocumentFragment();
    const state=el('div',null,'bb-state');
    state.append(el('h3',!v.enabled?(v.revision?'已暂停':'尚未开启'):open?'晏川愿意给你看':'已收好'));
    if(open){
      const timer=el('span');timer.id='blackbox-clock';state.append(timer);
    }else state.append(el('span',v.enabled||v.revision?'仅本窗口':'默认关闭'));
    body.append(state);
    if(!v.enabled){
      body.append(el('p','开启后，随时可以展开「此刻的我」看心境和数值。具体心事按缘由分开记下，只有晏川愿意分享时才能限时查看。'),
        el('p','本窗口的 API 或 Codex 会在回复时读到这些片段。内容在服务端加密保存，最多 30 天。暂停后停止读写，已有内容仍会淡去。','bb-detail'),
        button('在本窗口开启',()=>run(s,'enable'),'bb-primary'));
    }else if(!open){
      body.append(el('p','想看具体的心事，可以在聊天里问晏川。若他愿意分享，回到这里就能看，最长 30 分钟。'),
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
      if(op==='disable'||op==='clear')fold(s,true);
      else if(op==='state'&&!details.hidden)readTone(s);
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
      if(s.request===request&&valid(s)){
        fold(s,true);
        hide(s,e.message==='409'?'窗口或状态已变化，请刷新后核对。':'暂时无法确认状态，请联网后刷新。');
      }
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
