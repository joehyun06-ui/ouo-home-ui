/* Single-owner relationship state; only server receipts may change displayed names. */
(()=>{
  'use strict';
  const $=id=>document.getElementById('mirror-'+id);
  const dialog=$('dialog'),edit=$('edit-form'),input=$('input'),prefs=$('prefs');
  const fields=[
    ['user_name','怎么称呼我',80],['assistant_name','怎么称呼晏川',80],
    ['relationship','关系称谓',500],['tone','语气偏好',500],
    ['avoid','禁用表达',500],['agreements','临时互动约定',1000]
  ];
  const me='ai_remark_for_user',ai='user_remark_for_ai',permission='allow_ai_change_user_remark';
  const path='/app/relationship',hex=v=>typeof v==='string'&&/^[0-9a-f]{32}$/.test(v);
  const text=(v,max)=>typeof v==='string'&&[...v].length<=max&&!/[\x00-\x08\x0b-\x1f\ud800-\udfff]/u.test(v);
  const name=v=>text(v,32)&&v===v.trim()&&/[\p{L}\p{N}\p{S}]/u.test(v)&&
    !/[\p{C}\p{Zl}\p{Zp}\t\n<>\u034f\u3164\uffa0\u2800\u{e0100}-\u{e01ef}]/u.test(v)&&!/[^\S ]/u.test(v);
  const token=v=>({relationship_id:v.relationship_id,revision:v.revision});
  const channel=(()=>{try{return new BroadcastChannel('guiting-mirror-change');}catch{return null;}})();
  let host=null,state=null,local=null,screen='main',busy=false,editing=null,order=0,localTicket=0,logTicket=0;
  let timer,reading=false,stale=false,next=null,original='',needsReview=false,missingUntil=0,paused=false;
  const jobs=new Set();
  const current=h=>host&&h&&host.owner===h.owner;
  const sameChat=h=>current(h)&&h.sid===host.sid&&h.root===host.root;
  const el=(tag,value)=>{const item=document.createElement(tag);item.textContent=value;return item;};
  const say=s=>{$('status').textContent=s;};
  const notice=s=>dialog.open?say(s):window.GuitingPreview.toast(s);
  const dirty=()=>!edit.hidden&&input.value!==original||screen==='prefs'&&local&&
    fields.some(([key])=>prefs.elements.namedItem(key).value!==local.fields[key]);
  function valid(value){
    if(!hex(value.relationship_id)||!Number.isSafeInteger(value.revision)||value.revision<0||
       typeof value[permission]!=='boolean'||![value[me],value[ai]].every(s=>s===''||name(s))||
       value.pending!==null&&(!hex(value.pending?.request_id)||!name(value.pending?.remark)||value[permission]))throw Error('invalid');
    return value;
  }
  async function request(h,url,method='GET',body){
    if(!current(h)||!host.online||!navigator.onLine)throw Error('offline');
    const controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),15000);
    jobs.add(controller);
    try{
      const response=await h.request(url,{method,cache:'no-store',redirect:'error',signal:controller.signal,
        ...(body?{headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})});
      if(!response.ok)throw Error(String(response.status));
      const value=await response.json();
      if(!current(h)||value?.ok!==true||value.contract_version!==1)throw Error('unavailable');
      return value;
    }finally{clearTimeout(timeout);jobs.delete(controller);}
  }
  function lock(){
    dialog.dataset.busy=String(busy||!!dirty());
    $('back').disabled=$('close').disabled=busy;
    const blocked=busy||!host?.online;
    input.readOnly=busy;
    const v=input.value.normalize('NFC').trim();
    const invalid=!!input.value&&!name(v);
    input.setAttribute('aria-invalid',String(invalid));
    $('count').textContent=invalid&&[...v].length<=32?'请检查字符':[...v].length+' / 32';
    $('save').disabled=blocked||!name(v)||v===original||needsReview;
    $('clear').disabled=blocked||needsReview||!original;
    $('cancel').disabled=$('discard').disabled=busy;
    for(const node of $('fields').querySelectorAll('input,textarea'))node.readOnly=busy;
    $('edit').disabled=blocked||!state||!edit.hidden;
    $('allow').disabled=$('history-open').disabled=blocked||!state||!edit.hidden||needsReview;
    $('prefs-open').disabled=blocked||!local||!edit.hidden;
    $('prefs-save').disabled=blocked||!local||!dirty();
    for(const box of [$('request'),$('notice')])for(const b of box.querySelectorAll('button'))b.disabled=blocked||!edit.hidden||needsReview;
  }
  function proposal(box,v){
    const item=v?.pending;
    if((box.dataset.proposal||'')===(item?.request_id||''))return;
    box.dataset.proposal=item?.request_id||'';box.replaceChildren();box.hidden=!item;
    if(!item)return;
    const prompt=el('span',(v[ai]||'晏川')+'想把你的备注改成「'+item.remark+'」');
    const buttons=el('div','');
    for(const allow of [false,true]){
      const b=el('button',allow?'允许':'不要');
      b.type='button';b.dataset.allow=String(allow);
      b.onclick=()=>{if(state?.pending?.request_id===item.request_id)void change(v,{request_id:item.request_id,allow});};
      buttons.append(b);
    }
    box.append(prompt,buttons);
  }
  function paint(){
    const v=state;
    proposal($('notice'),v);proposal($('request'),v);
    if(v){
      $('ai').textContent=v[ai]||'添加备注';
      $('user').textContent=v[me]||'还没有备注';
      $('ai').dataset.empty=String(!v[ai]);$('user').dataset.empty=String(!v[me]);
      $('allow').firstElementChild.textContent='允许'+(v[ai]||'晏川')+'偷偷改我的备注';
      $('allow').setAttribute('aria-checked',String(v[permission]));
      $('rule').textContent=v[permission]?'开启中。改动会直接保存，随时可以关掉。':'关闭中。每次改动都要先问过你。';
    }
    $('main').hidden=screen!=='main'||!v;lock();
  }
  function schedule(delay){
    clearTimeout(timer);
    if(paused||!host?.online||document.hidden)return;
    // A previous backend may still be serving chat during an upgrade. Stop
    // background requests for a minute. Opening Mirror always probes directly.
    if(missingUntil>Date.now()){
      timer=setTimeout(()=>void refresh(),missingUntil-Date.now()+1);
      return;
    }
    if(delay===undefined){
      if(host.active)delay=1200;
      else if(dialog.open||state?.pending)delay=6500;
      else return;
    }
    timer=setTimeout(()=>void refresh(),delay);
  }
  async function refresh(){
    if(paused||!host||document.hidden)return;
    if(reading||busy){stale=true;return;}
    const h=host,n=++order;
    reading=true;stale=false;
    try{
      const v=valid(await request(h,path));
      if(n!==order||!current(h))return;
      const old=state;
      if(old&&(old.relationship_id!==v.relationship_id||old.revision>v.revision))throw Error('changed');
      missingUntil=0;state=v;paint();
      if(!needsReview){$('retry').hidden=true;if($('status').textContent==='正在读取…')say('');}
      if(old&&old.revision!==v.revision){
        if(screen==='history')void history();
        if(editing&&editing.revision!==v.revision)review('别处已修改设置。请核对后再保存。');
        else if(old[me]!==v[me])notice('你的备注已更新为「'+v[me]+'」');
      }
    }catch(e){
      if(n!==order||!current(h))return;
      if(e.message==='404')missingUntil=Date.now()+60000;
      if(dialog.open)review('暂时无法读取最新备注，请重新核对。');
      if(!dialog.open){state=null;paint();}
    }finally{if(n===order){reading=false;schedule(stale?120:undefined);}}
  }
  function review(msg){needsReview=true;$('retry').hidden=false;say(msg);lock();}
  function cancelEdit(){
    editing=null;edit.hidden=true;input.value=original='';lock();
  }
  async function change(base,patch){
    if(busy||!base||needsReview||!host)return;
    const h=host,n=++order,deciding=Object.hasOwn(patch,'allow');
    const key=deciding?me:Object.keys(patch)[0];
    const wanted=deciding?(patch.allow?base.pending.remark:base[me]):patch[key]??'';
    busy=true;reading=false;lock();
    try{
      const v=valid(await request(h,path+(deciding?'/decision':''),deciding?'POST':'PATCH',{...token(base),...patch}));
      if(n!==order||!current(h))return;
      if(v.relationship_id!==base.relationship_id||v[key]!==wanted||v.pending||
         v.revision!==base.revision+Number(base[key]!==wanted)||
         [ai,me,permission].some(k=>k!==key&&v[k]!==base[k]))throw Error('unconfirmed');
      state=v;cancelEdit();paint();
      notice(deciding?(patch.allow?'已将你的备注改成「'+v[me]+'」':'已拒绝，备注没有改变。'):
        key===permission?(v[permission]?'已允许自主修改。':'以后每次改动都会先问你。'):'已保存。');
      try{channel?.postMessage('refresh');}catch{}
    }catch(e){
      if(n!==order||!current(h))return;
      const msg=e.message==='409'?'请求已失效或设置已变更，请重新核对。':'未能确认结果，请联网后核对。';
      if(dialog.open)review(msg);else{notice(msg);state=null;paint();}
      stale=true;
    }finally{
      if(n===order){busy=false;lock();schedule(stale?150:undefined);}
    }
  }
  $('edit').onclick=()=>{
    editing=state;edit.hidden=false;input.value=original=state[ai];$('clear').hidden=!original;
    say('');lock();input.focus();input.select();
  };
  $('cancel').onclick=cancelEdit;
  input.oninput=lock;
  edit.onsubmit=e=>{e.preventDefault();if(!$('save').disabled)void change(editing,{[ai]:input.value.trim().normalize('NFC')});};
  $('clear').onclick=()=>{if(confirm('清除你给晏川的备注？历史记录会保留。'))void change(editing,{[ai]:null});};
  $('allow').onclick=()=>{if(state)void change(state,{[permission]:!state[permission]});};
  function show(where){
    ++logTicket;screen=where;next=null;
    $('main').hidden=where!=='main'||!state;$('history').hidden=where!=='history';prefs.hidden=where!=='prefs';
    $('title').textContent={main:'镜面',history:'以前怎么叫过彼此',prefs:'关系与称呼'}[where];
    $('scroll').scrollTop=0;$('title').focus({preventScroll:true});say('');lock();
  }
  function scopeTitle(){
    return host?.sid?'仅在「'+host.title+'」中使用':'打开已有对话后，可在这里调整称呼和偏好。';
  }
  function selected(v,h){
    if(!sameChat(h)||v.api_session!==h.sid||v.root_id!==h.root||!Number.isSafeInteger(v.revision)||v.revision<0||
       typeof v.state_enabled!=='boolean'||typeof v.relationship_enabled!=='boolean'||
       fields.some(([k,,limit])=>!text(v.fields?.[k],limit)))throw Error('invalid');
    return v;
  }
  function displayPrefs(){
    const note=local?[!local.relationship_enabled?'称呼偏好已暂停':'',!local.state_enabled?'临时约定已暂停':''].filter(Boolean):[];
    $('scope').textContent=scopeTitle()+(note.length?' · '+note.join('、'):'');
    const dl=$('facts');dl.replaceChildren();
    if(local)for(const [k,label] of fields)dl.append(el('dt',label),el('dd',local.fields[k]||'未设置'));
    lock();
  }
  const preferencePath=h=>'/app/sessions/'+encodeURIComponent(h.sid)+'/context/relationship';
  async function readPrefs(){
    const n=++localTicket,h=host;
    local=null;$('prefs-retry').hidden=true;displayPrefs();
    if(!h?.sid)return;
    try{
      const v=selected(await request(h,preferencePath(h)),h);
      if(n!==localTicket||!dialog.open)return;
      local=v;displayPrefs();
    }catch{if(n===localTicket&&sameChat(h))$('prefs-retry').hidden=false;}
  }
  $('prefs-retry').onclick=readPrefs;
  $('prefs-open').onclick=()=>{
    if(!local)return;
    const wrap=$('fields');wrap.replaceChildren();
    $('prefs-title').textContent=$('scope').textContent+'。不会改动双向备注、正式身份或开关。';
    for(const [k,title,limit] of fields){
      const label=el('label',title),field=el(limit>80||local.fields[k].includes('\n')?'textarea':'input','');
      field.name=k;field.value=local.fields[k];field.autocomplete='off';field.oninput=lock;
      field.placeholder='未设置';if(limit>80)field.rows=2;
      label.append(field);wrap.append(label);
    }
    show('prefs');
  };
  prefs.onsubmit=async e=>{
    e.preventDefault();
    if(!local||busy||!host||$('prefs-save').disabled)return;
    const changes={},h=host,initial=local,n=++localTicket;
    for(const [k,label,limit] of fields){
      const raw=prefs.elements.namedItem(k).value;
      if(raw===initial.fields[k])continue;
      const v=raw.trim();
      if(!text(v,limit)){say(label+'最多 '+limit+' 字，请检查内容。');return;}
      if(initial.fields[k]!==v)changes[k]=v;
    }
    if(!Object.keys(changes).length){show('main');return;}
    busy=true;lock();
    try{
      const data={revision:initial.revision,root_id:initial.root_id,changes};
      const v=selected(await request(h,preferencePath(h),'PATCH',data),h);
      if(n!==localTicket||!sameChat(h))return;
      if(v.revision!==initial.revision+1||Object.entries(changes).some(([k,s])=>v.fields[k]!==s))throw Error('unconfirmed');
      local=v;displayPrefs();show('main');say('已保存本窗偏好。');
    }catch(e){
      if(sameChat(h)&&n===localTicket)say(e.message==='409'?'本窗设置已更新。请保留你的修改，返回后重新核对。':'请返回核对保存结果。');
    }finally{if(n===localTicket){busy=false;lock();schedule(stale?100:undefined);}}
  };
  async function history(cursor=null){
    if(!state||!dialog.open||busy)return;
    if(!cursor){show('history');$('log').replaceChildren();}
    const h=host,n=++logTicket;
    $('more').hidden=true;
    try{
      const v=await request(h,path+'/history'+(cursor?'?before='+encodeURIComponent(cursor):''));
      if(n!==logTicket||!current(h)||!dialog.open)return;
      if(state.relationship_id!==v.relationship_id||!Array.isArray(v.items)||v.items.length>30||
        v.next!==null&&!/^\d+$/.test(v.next))throw Error('invalid');
      const rows=document.createDocumentFragment();
      for(const r of v.items){
        const date=new Date(r.created_at);
        if(!Number.isFinite(+date)||![r.previous_value,r.new_value].every(x=>x===''||name(x))||
           !['ai','user'].includes(r.target)||r.changed_by!==(r.target==='user'?'ai':'user'))throw Error('invalid');
        const line=el('li',''),names=el('strong','');
        names.append(el('span',r.previous_value||'未设置'),el('i','→'),el('span',r.new_value||'已清除'));
        line.append(el('time',date.toLocaleString('zh-CN',{year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false})),
          names,el('small',r.changed_by==='ai'?'晏川给你的备注 · '+(r.approved_by_user?'你已允许':'自主修改'):'你给晏川的备注'));
        rows.append(line);
      }
      $('log').append(rows);next=v.next;$('more').hidden=!next;
      say($('log').children.length?'':'还没有改过备注。');
    }catch{if(n===logTicket&&current(h))review('暂时读不到历史，请重新核对。');}
  }
  $('more').onclick=()=>void history(next);
  $('history-open').onclick=()=>void history();
  $('retry').onclick=async()=>{
    if(busy||reading)return;
    needsReview=false;$('retry').hidden=true;say('正在读取…');
    if(editing)editing=null;
    await refresh();
    if(!dialog.open||!state||needsReview)return;
    if(!edit.hidden){editing=state;original=state[ai];$('clear').hidden=!original;say('已核对最新备注。输入仍在，确认后再保存。');}
    if(screen==='history')void history();
    lock();
  };
  function exit(all=false){
    if(busy||dirty()&&!confirm('放弃还没有保存的修改？'))return;
    if(!all&&screen!=='main'){show('main');void readPrefs();return;}
    if(!all&&!edit.hidden){cancelEdit();return;}
    dialog.close();teardown();
  }
  function teardown(){
    ++localTicket;++logTicket;screen='main';local=null;needsReview=false;next=null;
    cancelEdit();$('fields').replaceChildren();$('facts').replaceChildren();$('log').replaceChildren();
    $('scope').textContent=$('prefs-title').textContent='';say('');$('retry').hidden=true;
    schedule();
  }
  function open(){
    if(!host||dialog.open)return false;
    // A chat grant expires when leaving chat. Don't reuse a previous host
    // when a locked conversation prevented the next live render.
    if(host.sid&&(window.GuitingPrivacy?.blocked(host.sid)||
       (host.owner?.state&&host.owner.state.active!==host.sid))){
      window.GuitingPreview.toast('请先打开可查看的对话，再从聊天里的小窝进入「镜面」。');
      return true;
    }
    dialog.showModal();show('main');paint();
    if(!state)say('正在读取…');
    void refresh();void readPrefs();
    return true;
  }
  $('open').onclick=open;
  $('discard').onclick=$('back').onclick=()=>exit();
  $('close').onclick=()=>exit(true);
  dialog.addEventListener('cancel',e=>{e.preventDefault();exit();});
  function reset(){
    ++order;missingUntil=0;clearTimeout(timer);for(const controller of jobs)controller.abort();
    host=state=null;busy=reading=stale=false;dialog.close();teardown();
    $('open').hidden=true;$('ai').textContent=$('user').textContent=$('rule').textContent='';
    $('allow').firstElementChild.textContent='';$('allow').setAttribute('aria-checked','false');paint();
  }
  function sync(nextHost){
    if(host&&host.owner!==nextHost.owner)reset();
    const changed=!sameChat(nextHost),activity=host?.active!==nextHost.active,online=host?.online!==nextHost.online;
    host=nextHost;$('open').hidden=false;
    if(changed&&dialog.open){
      if(screen==='prefs'){busy=false;show('main');say('对话已切换，请核对本窗偏好。');}
      void readPrefs();
    }
    if(changed||online||activity){lock();schedule(240);}
  }
  window.addEventListener('guiting:auth-change',e=>{if(!e.detail?.connected)reset();});
  window.addEventListener('guiting:reply-complete',()=>schedule(150));
  document.addEventListener('visibilitychange',()=>schedule(200));
  window.addEventListener('guiting:pause-background-reads',event=>{
    paused=event.detail;
    if(!paused){schedule(220);return;}
    clearTimeout(timer);
    if(busy)return;
    // Retain the last confirmed name when an interrupted read settles late.
    ++order;reading=stale=false;
    for(const c of jobs)c.abort();
  });
  window.addEventListener('pageshow',()=>schedule(220));
  if(channel)channel.onmessage=()=>schedule(120);
  function names(){
    return state?{human:state[me]||'绒绒',ai:state[ai]||'晏川'}:{human:'绒绒',ai:'晏川'};
  }
  window.GuitingMirror=Object.freeze({sync,open,names,prepareUpdate(){if(busy||dirty())throw Error('mirror_busy');}});
})();
