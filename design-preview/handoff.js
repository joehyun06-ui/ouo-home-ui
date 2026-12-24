/* Optional, explicit single-window handoff. Note text lives only in this open dialog. */
(()=>{
  'use strict';
  const $=id=>document.getElementById(id);
  const dialog=$('handoff-dialog'),body=$('handoff-body'),status=$('handoff-feedback');
  if(!dialog||!body)return;
  const toast=t=>window.GuitingPreview.toast(t);
  const privacy=()=>window.GuitingPrivacy;
  let host,active,account='',serial=0;
  const errors={source_unavailable:'这条问答已变化或不支持分享，请选本版本完整的文字回复。',
    handoff_changed:'便签或窗口已变动，请刷新后核对。',handoff_disabled:'请先开启这个方向的权限。',
    handoff_not_ready:'请先回到当前对话，等回复结束并移除附件后再试。',
    window_unavailable:'请切回当前选中的普通对话。',handoff_invalid:'请检查便签内容。',
    handoff_unavailable:'暂时连不上接续服务，请稍后刷新。'};
  const el=(tag,t,cls)=>{const e=document.createElement(tag);if(t!=null)e.textContent=t;if(cls)e.className=cls;return e;};
  const button=(label,fn,cls='')=>{const e=el('button',label,cls);e.type='button';e.onclick=fn;return e;};
  const showTime=t=>new Date(t).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false});
  const ordinary=m=>m?.from==='ai'&&m.kind==='reply'&&Number.isSafeInteger(m.id)&&!m.streaming&&!m.incomplete&&!!m.text?.trim()&&
    !['version_copy','private','whisper','sensitive','web_deleted','ephemeral','voice','recording'].some(k=>m.meta?.[k])&&
    !m.meta?.attachments?.length&&(!m.meta?.finish_reason||m.meta.finish_reason==='completed')&&
    (!m.meta?.source||['api_generation','codex_generation'].includes(m.meta.source));
  function valid(s){
    return s===active&&s.owner===host.client()&&s.api===host.transport()&&s.sid===s.owner?.state.active&&
      !privacy().blocked(s.sid)&&!privacy().sensitive(s.sid)&&s.owner.view().session?.provider===s.provider;
  }
  function clear(){
    clearTimeout(active?.timer);active=null;serial++;status.textContent='';
    body.inert=false;body.replaceChildren();$('handoff-window').textContent='';$('handoff-pause').hidden=true;
    $('handoff-pause').onclick=null;$('handoff-refresh').disabled=false;
  }
  function close(){if(dialog.open)dialog.close();clear();}
  function check(){if(active&&!valid(active))close();}
  async function post(api,payload){
    const ctrl=new AbortController(),timer=setTimeout(()=>ctrl.abort(),15000);
    try{
      const r=await api.request('/app/handoff',{method:'POST',cache:'no-store',signal:ctrl.signal,
        headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});
      const v=await r.json();
      if(!r.ok||v?.ok!==true)throw Error(v?.error||v?.detail||'unknown');
      return v;
    }finally{clearTimeout(timer);}
  }
  // Queue only an account-scoped lock intent. Never queue a handoff or its contents.
  const key=scope=>'guiting_handoff_lock_v1_'+scope;
  const pending=scope=>{try{return JSON.parse(localStorage.getItem(key(scope))||'[]');}catch{return [];}};
  function flush(scope,api){
    account=scope;
    if(!scope||!api||api!==host?.transport())return;
    for(const id of pending(scope))void protect(id,scope,api);
  }
  async function protect(id,scope,api){
    if(!id||!scope||!api)return;
    close();
    try{localStorage.setItem(key(scope),JSON.stringify([...new Set([...pending(scope),id])]))}catch{}
    try{
      await post(api,{op:'lock',session:id});
      localStorage.setItem(key(scope),JSON.stringify(pending(scope).filter(k=>k!==id)));
    }catch{
      if(host.transport()===api)toast('本机已锁，官端接续撤回待确认，请联网后核对。');
    }
  }
  function toggle(text,value){
    const label=el('label',null,'gh-toggle'),input=el('input');
    input.type='checkbox';input.checked=value;label.append(input,el('span',text));return {label,input};
  }
  function editor(label,placeholder,max,text=''){
    const box=el('label',null,'gh-edit'),area=el('textarea'),count=el('small');
    area.setAttribute('aria-label',label);area.maxLength=max;area.rows=3;area.placeholder=placeholder;area.value=text;
    area.autocomplete='off';area.oninput=()=>{count.textContent=area.value.length+' / '+max;};area.oninput();
    box.append(el('span',label),area,count);return {box,area};
  }
  function note(n,lane,s){
    const box=el('div',null,'gh-paper'),row=el('div',null,'gh-line');
    row.append(el('small',showTime(n.expires_at)+' 到期'),button('撤回',()=>{
      if(confirm('撤回这条便签？已发出的聊天记录会保留。'))void run(s,{op:'revoke',lane},'已撤回这条便签。');
    },'gh-subtle'));
    box.append(el('p',n.summary),row);return box;
  }
  function paint(s){
    if(!valid(s))return;
    const v=s.data;
    body.replaceChildren();clearTimeout(s.timer);
    $('handoff-pause').hidden=!v.here&&!v.other;
    $('handoff-pause').onclick=()=>{
      if(confirm('暂停两个方向并撤回现有便签？已进入聊天的文字会保留。'))void run(s,{op:'pause'},'已暂停，两边的便签都已撤回。');
    };
    const rights=el('section',null,'gh-settings');
    if(!v.eligible){
      body.append(el('p','这个版本无法使用官端接续。请打开当前选中的普通对话。'));return;
    }
    const receive=toggle('接收官端便签',v.receive),share=toggle('允许官端读取我发送的便签',v.share);
    const save=button(v.other?'改到本窗并保存':v.here?'保存更改':'在本窗开启',()=>{
      if(v.other&&!confirm('切换到本窗口并撤回原窗口的两条便签？'))return;
      if(v.here&&((!receive.input.checked&&v.incoming)||(!share.input.checked&&v.outgoing))&&
          !confirm('关闭此方向会一并撤回对应便签，继续吗？'))return;
      void run(s,{op:'configure',receive:receive.input.checked,share:share.input.checked},'接续设置已保存。');
    },'gh-save');
    const update=()=>{save.disabled=v.receive===receive.input.checked&&v.share===share.input.checked;};
    receive.input.onchange=share.input.onchange=update;update();
    rights.append(el('p',v.other?'已绑定其他窗口。切换会撤回原有便签。':v.here?'已绑定本窗 · 仅主动收发':'选一个或两个方向。仅本窗生效，不会自动同步聊天。'),
      receive.label,share.label,save);
    body.append(rights);
    if(v.receive){
      const incoming=el('section');incoming.append(el('h3','带回归汀'));
      if(!v.incoming)incoming.append(el('p','在 ChatGPT 里说“把这件事带回归汀”，确认摘要后回来刷新。'));
      else{
        incoming.append(note(v.incoming,'in',s));
        if(v.delivery)incoming.append(el('p',v.delivery==='provided'?'已交给本轮生成。回复结果请看聊天。':'本轮已登记，尚未确认交付。请在聊天里核对。'));
        else{
          const q=editor('接着聊','输入这次想说的话',1000,s.owner.view().draft?.trim().slice(0,1000)||'接着这条便签聊吧。');
          incoming.append(q.box,button('带着便签发送',async()=>{
            if(s.busy||!valid(s))return;
            if(!q.area.value.trim()){q.area.focus();return;}
            s.busy=true;body.inert=true;status.textContent='正在送到本窗…';
            try{
              await host.resume(s.owner,s.sid,{revision:v.revision,receipt:v.incoming.receipt},q.area.value.trim());
              if(valid(s)){close();toast('已提交本轮提问');}
            }catch(e){
              if(valid(s))status.textContent=errors[e.message]||'发送尚未确认，请先核对聊天和便签状态。';
            }finally{if(valid(s)){s.busy=false;body.inert=false;}}
          },'gh-primary'));
        }
      }
      body.append(incoming);
    }
    if(v.share){
      const out=el('section');out.append(el('h3','带到官端'));
      if(v.outgoing)out.append(note(v.outgoing,'out',s),el('p','已保存。在 ChatGPT 里说“接着归汀聊”。'));
      const replies=s.owner.view().messages.filter(ordinary);
      const m=s.chosen?replies.find(t=>t.id===s.chosen.id&&t.text===s.chosen.text):replies.at(-1);
      if(!m)out.append(el('p','请从本窗已完成的文字回复菜单里选择「带到官端」。'));
      else{
        const draft=editor('给官端的摘要','写一句进度或下一步，最多 300 字',300,s.draft||'');
        const quote=button('摘取回复开头',()=>{
          if(draft.area.value&&!confirm('用回复开头替换当前草稿？'))return;
          draft.area.value=m.text.trim().slice(0,300).replace(/[\uD800-\uDBFF]$/,'');draft.area.oninput();draft.area.focus();
        },'gh-subtle');
        const line=el('div',null,'gh-line');line.append(el('small',s.chosen?'已选回复':'最近一条完整回复'),quote);
        const submit=button(v.outgoing?'确认替换并发送':'确认带到官端',()=>{
          const summary=draft.area.value.trim();
          if(!summary){draft.area.focus();status.textContent='请先写下要带走的内容。';return;}
          if(!s.owner.view().messages.some(t=>t.id===m.id&&t.text===m.text&&ordinary(t))){status.textContent='原消息已变，请重新打开。';return;}
          if(!confirm((v.outgoing?'替换上一条便签。':'')+'允许 ChatGPT 读取以下摘要，有效期 24 小时？\n\n'+summary))return;
          void run(s,{op:'publish',summary,reply_id:m.id,request_id:crypto.randomUUID()},'已保存，回官端说“接着归汀聊”。');
        },'gh-primary');
        draft.area.addEventListener('input',()=>{s.draft=draft.area.value;});
        out.append(line,el('p',m.text.trim().slice(0,95)+(m.text.trim().length>95?'…':''),'gh-snippet'),draft.box,submit);
      }
      body.append(out);
    }
    body.append(el('p','每个方向保留一条，24 小时后失效。仅发送确认的摘要。撤回不删除双方已产生的聊天记录。','gh-hint'));
    const until=[v.incoming,v.outgoing].filter(Boolean).map(n=>Date.parse(n.expires_at)).filter(Number.isFinite);
    if(until.length)s.timer=setTimeout(()=>{if(valid(s)){body.replaceChildren();void run(s);}},Math.max(2000,Math.min(...until)-Date.now()+100));
    if(s.chosen&&v.share)body.querySelector('.gh-snippet')?.scrollIntoView({block:'nearest'});
  }
  async function run(s,payload={op:'state'},notice=''){
    if(!valid(s)||s.busy)return;
    const refresh=payload.op==='state',n=++serial;
    s.busy=true;body.inert=true;$('handoff-refresh').disabled=true;
    status.textContent=refresh?'正在读取…':'正在核对…';
    if(refresh)body.replaceChildren();
    try{
      const v=await post(s.api,{session:s.sid,...payload,...(!refresh?{revision:s.data.revision}:{})});
      if(!valid(s)||n!==serial)return;
      if(!Number.isSafeInteger(v.revision)||typeof v.here!=='boolean')throw Error('unknown');
      if(payload.op==='publish'||payload.op==='pause'||!v.share)s.draft='';
      s.data=v;paint(s);status.textContent=notice;
    }catch(e){
      if(!valid(s)||n!==serial)return;
      status.textContent=errors[e.message]||(refresh?'暂时读不到，请检查网络后刷新。':'结果还未确认，请刷新核对，先不要重复提交。');
      if(refresh||!errors[e.message]||e.message==='handoff_changed'){body.replaceChildren();$('handoff-pause').hidden=true;}
    }finally{
      if(n===serial){body.inert=false;s.busy=false;$('handoff-refresh').disabled=false;}
    }
  }
  function open(owner,sid,chosen){
    if(!owner||owner!==host.client()||!sid||owner.state.active!==sid||privacy().sensitive(sid)||privacy().blocked(sid)){
      toast('请先打开要接续的普通对话。');return;
    }
    const session=owner.view().session;
    if(!['api','codex'].includes(session?.provider)){toast('这个窗口暂不支持接续。');return;}
    close();
    const s=active={owner,sid,api:host.transport(),provider:session.provider,chosen};
    $('handoff-window').textContent=(session.title||'当前对话')+' · '+session.provider.toUpperCase();
    dialog.showModal();void run(s);
  }
  function menu(owner,session){
    const b=$('session-handoff');
    const sid=owner?.state.active;
    b.hidden=!sid||owner.conversationOf(sid)!==session.id||privacy().sensitive(sid)||session.provider==='invalid';
    b.onclick=()=>{$('session-actions-dialog').close();open(owner,sid);};
  }
  function install(h){
    host=h;
    $('handoff-settings').onclick=()=>open(h.client(),h.client()?.state.active);
    $('handoff-refresh').onclick=()=>{if(active)void run(active);};
    $('handoff-close').onclick=close;
    dialog.addEventListener('close',()=>{if(!dialog.open)clear();});
    for(const e of ['guiting:auth-change','guiting:page-change','pagehide'])window.addEventListener(e,close);
    window.addEventListener('online',()=>flush(account,h.transport()));
    document.addEventListener('visibilitychange',()=>{if(active&&!document.hidden)void run(active);});
  }
  window.GuitingHandoff={install,check,menu,open,ordinary,protect,flush};
})();
