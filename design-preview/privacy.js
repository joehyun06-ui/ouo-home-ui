/* One screen lock per browser profile. Sensitive identities are account scoped.
   Grants live in this document only and never enter the saved chat state. */
(()=>{
  'use strict';
  const $=s=>document.querySelector(s), core=window.GuitingPrivacyCore;
  const KEY='guiting_device_privacy_v1', RETRY='guiting_device_pin_attempts_v1';
  const panel=$('#privacy-panel'),gate=$('#privacy-gate'),input=$('#privacy-code'),error=$('#privacy-error');
  const shell=$('#app-shell'),root=document.documentElement;
  const brand='归汀',defaultConfig=()=>({version:1,app:false,pin:null,device:null,private:{},mode:'minimal',notify:false});
  let raw,config,broken=false,owner=null,scope='',grant='',screen=false,flow=null,deviceOK=false,serial=0,clock;
  const ready=[];
  function read(){
    try{
      raw=localStorage.getItem(KEY);
      config=raw===null?defaultConfig():JSON.parse(raw);
      if(config.version!==1||typeof config.app!=='boolean'||!config.private||
         !Object.values(config.private).every(a=>Array.isArray(a)&&a.every(id=>typeof id==='string'))||
         ((config.app||Object.values(config.private).some(v=>v.length))&&!config.pin)||
         (config.pin&&(!config.pin.hash||!config.pin.salt)))throw Error('bad privacy settings');
      broken=false;
    }catch{broken=true;config=defaultConfig();}
  }
  read();
  function feedback(text){$('#privacy-feedback').textContent=text;}
  function announce(text){if(panel.open)feedback(text);else window.GuitingPreview?.toast(text);}
  function redraw(){
    paint();
    window.dispatchEvent(new Event('guiting:privacy-change'));
  }
  function save(fields){
    try{
      if(broken||localStorage.getItem(KEY)!==raw)throw Error('changed');
      const next={...config,...fields},value=JSON.stringify(next);
      localStorage.setItem(KEY,value);
      if(localStorage.getItem(KEY)!==value)throw Error('unsaved');
      raw=value;config=next;redraw();return true;
    }catch{announce('本机设置未能保存，请重新打开归汀后再试。');return false;}
  }
  const ids=()=>config.private[scope]||[];
  function family(id){return owner?.privacyFamily(id)||[id];}
  function sensitive(id){return !!(id&&scope&&ids().length&&family(id).some(sid=>ids().includes(sid)));}
  const active=()=>owner?.state.active;
  const isChat=()=>shell.dataset.page==='chat';
  const rootOf=id=>owner?.conversationOf(id)||id;
  const granted=id=>!!grant&&isChat()&&grant===rootOf(id)&&rootOf(active())===grant;
  const blocked=id=>screen||sensitive(id)&&!granted(id);
  function link(client,account,api){
    if(account&&config.notify&&config.notifyScope!==account)forgetPush();
    transport=api||null;
    owner=client;scope=account||'';grant='';
    if(flow?.kind==='session'||flow?.kind==='verify'||flow?.kind==='setup')finish(false);
    paint();
  }
  function showGuard(){
    root.setAttribute('data-privacy-block','');
    document.title=brand;
    if(!gate.open)gate.showModal();
  }
  function finish(result){
    const old=flow;flow=null;serial++;clearInterval(clock);input.value='';error.textContent='';
    if(gate.open)gate.close();
    if(!screen)root.removeAttribute('data-privacy-block');
    old?.done?.(result);
  }
  function attempts(){
    try{return JSON.parse(localStorage.getItem(RETRY)||'null')||{attempts:0,until:0};}
    catch{return {attempts:5,until:Date.now()+30000};}
  }
  function refreshPin(){
    if(!flow)return;
    const seconds=flow.kind==='setup'?0:Math.ceil((attempts().until-Date.now())/1000);
    if(seconds>0){error.textContent='请在 '+seconds+' 秒后再试';flow.waiting=true;}
    else if(flow.waiting){error.textContent='';flow.waiting=false;}
    input.disabled=!!(flow.busy||flow.waiting||broken);
    for(const b of $('#privacy-pad').querySelectorAll('button'))b.disabled=input.disabled;
    $('#privacy-device').disabled=!!flow.busy;
  }
  function begin(kind,heading,prompt,allowDevice=false){
    if(flow)finish(false);
    return new Promise(done=>{
      flow={kind,heading,prompt,done,id:++serial,account:scope,owner,root:rootOf(active()),allowDevice};
      $('#privacy-heading').textContent=heading;$('#privacy-prompt').textContent=prompt;
      $('#privacy-back').hidden=kind==='app';
      $('#privacy-back').textContent=kind==='session'?'返回会话列表':'取消';
      $('#privacy-device').hidden=!(allowDevice&&config.device&&deviceOK);
      input.value='';error.textContent='';showGuard();refreshPin();
      clock=setInterval(refreshPin,1000);
      if(!input.disabled)input.focus({preventScroll:true});
    });
  }
  function unlock(f){
    if(f!==flow||document.hidden)return;
    if(f.kind==='app'){
      screen=false;finish(true);
      // Never expose a previously open sensitive chat through the app grant.
      guard();redraw();for(const start of ready.splice(0))start();
    }else if(f.kind==='session'){
      if(f.owner!==owner||f.root!==rootOf(active())||f.account!==scope||!isChat()){finish(false);guard();return;}
      grant=f.root;finish(true);redraw();
    }else finish(true);
  }
  function lock(force=false){
    grant='';
    if(force||config.app||broken)screen=true;
    if(screen){
      begin('app',broken?'暂时无法打开归汀':'归汀已锁定',broken?'无法读取本机隐私设置。请恢复站点存储权限后重新打开。':'输入本机 PIN 继续',true);
    }else{
      if(flow)finish(false);
      guard();
    }
  }
  function guard(){
    if(screen)return false;
    const id=active();
    if(!isChat()||grant!==rootOf(id))grant='';
    const needed=id&&isChat()&&sensitive(id)&&!granted(id);
    if(flow?.kind==='session'&&(!needed||flow.root!==rootOf(id)))finish(false);
    if(needed&&!flow)begin('session','敏感会话','输入本机 PIN，查看这段对话',true);
    return !needed;
  }
  function cancel(){
    if(!flow||flow.kind==='app')return;
    const session=flow.kind==='session';
    if(session)closeOverlays();
    finish(false);
    if(session)window.GuitingPreview.showPage('list');
    else guard();
  }
  $('#privacy-back').onclick=cancel;
  gate.addEventListener('cancel',e=>{e.preventDefault();cancel();});
  gate.addEventListener('close',()=>{if(flow&&!gate.open)showGuard();});
  // An async dialog opened by another feature cannot cover the lock screen.
  new MutationObserver(records=>{
    if(flow&&gate.open&&records.some(r=>r.target!==gate&&r.target.matches('dialog[open]'))){
      gate.close();gate.showModal();
    }
  }).observe(document.body,{attributes:true,attributeFilter:['open'],subtree:true});
  async function submit(bio=false){
    const f=flow;
    if(!f||f.busy||broken||(!bio&&input.disabled))return;
    const pin=input.value;
    if(!bio&&!/^\d{6}$/.test(pin))return;
    input.value='';error.textContent='';f.busy=true;refreshPin();
    try{
      if(f.kind==='setup'){
        if(!f.first){f.first=pin;$('#privacy-heading').textContent='再输入一次';$('#privacy-prompt').textContent='确认刚才设置的 6 位 PIN';return;}
        if(f.first!==pin){f.first='';$('#privacy-heading').textContent=f.heading;$('#privacy-prompt').textContent=f.prompt;error.textContent='两次输入不同，请重新设置';return;}
        f.first='';
        const record=await core.enroll(pin);
        if(flow!==f||document.hidden)return;
        if(save({pin:record,app:config.pin?config.app:true})){
          localStorage.removeItem(RETRY);finish(true);announce('本机 PIN 已设置');
        }else finish(false);
        return;
      }
      if(!bio&&attempts().until>Date.now())return;
      const ok=bio?await core.verifyDevice(config.device):await core.match(pin,config.pin);
      if(f!==flow||document.hidden)return;
      if(localStorage.getItem(KEY)!==raw){externalChange();return;}
      if(!ok){
        const retry=core.failed(attempts().attempts,Date.now());localStorage.setItem(RETRY,JSON.stringify(retry));
        error.textContent='PIN 不正确，请重试';return;
      }
      localStorage.removeItem(RETRY);unlock(f);
    }catch{if(flow===f)error.textContent=bio?'未完成系统验证，可改用 PIN':'无法完成验证，请检查本机存储和浏览器设置。';}
    finally{if(flow===f){f.busy=false;refreshPin();if(!input.disabled)input.focus({preventScroll:true});}}
  }
  $('#privacy-device').onclick=()=>void submit(true);
  function digit(d){
    if(!flow||input.disabled)return;
    if(d==='erase')input.value=input.value.slice(0,-1);
    else if(input.value.length<6)input.value+=d;
    if(input.value.length===6)void submit();
  }
  for(const n of ['1','2','3','4','5','6','7','8','9','','0','erase']){
    if(!n){$('#privacy-pad').append(document.createElement('span'));continue;}
    const b=document.createElement('button');b.type='button';b.textContent=n;
    if(n==='erase'){b.dataset.erase='';b.setAttribute('aria-label','退格');b.textContent='⌫';}
    b.onclick=()=>digit(n);$('#privacy-pad').append(b);
  }
  input.oninput=()=>{input.value=input.value.replace(/[^0-9]/g,'').slice(0,6);if(input.value.length===6)void submit();};
  window.addEventListener('keydown',event=>{
    if(!flow)return;
    if(!event.ctrlKey&&!event.metaKey&&!event.altKey&&(/^[0-9]$/.test(event.key)||event.key==='Backspace')){
      event.preventDefault();event.stopImmediatePropagation();digit(event.key==='Backspace'?'erase':event.key);
    }else if(!gate.contains(event.target)){event.preventDefault();event.stopImmediatePropagation();}
  },true);
  const verify=()=>begin('verify','确认本机 PIN','修改隐私设置前，请验证当前 PIN');
  const setup=()=>begin('setup',config.pin?'设置新 PIN':'设置本机 PIN',config.pin?'请输入新的 6 位数字':'输入 6 位数字，同时开启应用锁');
  function paint(){
    const has=!!config.pin;
    $('#privacy-menu').textContent=config.app?'应用锁已开启 · 返回时验证':'应用锁、敏感会话、锁屏通知';
    $('#privacy-summary').textContent=config.app?'本机应用锁已开启':'仅在这台设备生效';
    $('#privacy-pin span').textContent=has?'更改本机 PIN':'设置 6 位 PIN';
    $('#privacy-now').hidden=!config.app;
    $('#privacy-remove').hidden=!has||Object.values(config.private).some(a=>a.length);
    $('#privacy-app').setAttribute('aria-checked',String(config.app));
    $('#privacy-bio').setAttribute('aria-checked',String(!!config.device));
    $('#privacy-bio').disabled=!config.device&&(!has||!deviceOK);
    $('#privacy-bio-note').textContent=!deviceOK?'此浏览器暂不支持，请使用 PIN':!has?'设置 PIN 后可用':'可用面容、指纹或系统密码，具体由设备决定';
    $('#privacy-notify').setAttribute('aria-checked',String(config.notify&&window.Notification?.permission==='granted'));
    $('#privacy-mode').disabled=submitting;
    $('#privacy-notify').disabled=submitting||!config.notify&&!('Notification' in window&&'serviceWorker' in navigator&&'PushManager' in window);
    $('#privacy-notify-note').textContent=!('Notification' in window&&'PushManager' in window)?'当前环境不支持，可在主屏幕应用中检查':Notification.permission==='denied'?'通知已被浏览器或系统阻止':'所有聊天窗口断开实时连接后，由服务推送';
    $('#privacy-mode').value=config.mode;
    $('#privacy-example').textContent=core.notification(config.mode,true,'窗边那枝桂花，今天开了。').body;
    $('#privacy-notice').textContent=({minimal:'所有会话都只提示有新消息。',hide:'普通会话显示正文，敏感会话只显示提示。',full:'敏感会话也会显示正文，锁屏时旁人可能看见。'})[config.mode]+' 长消息可能截断，最终显示由系统设置决定。';
  }
  $('#privacy-open').onclick=()=>{feedback('');paint();panel.showModal();};
  $('#privacy-close').onclick=()=>panel.close();
  $('#privacy-pin').onclick=async()=>{if(!config.pin||await verify())await setup();};
  $('#privacy-now').onclick=()=>{panel.close();lock(true);};
  $('#privacy-app').onclick=async()=>{
    if(!config.pin){await setup();return;}
    if(await verify())save({app:!config.app});
  };
  $('#privacy-remove').onclick=async()=>{
    if(!await verify()||Object.values(config.private).some(a=>a.length))return;
    if(confirm('移除本机 PIN 后，应用锁和系统验证会一起关闭。继续吗？'))save({pin:null,app:false,device:null});
  };
  $('#privacy-bio').onclick=async()=>{
    if(!await verify())return;
    if(config.device){save({device:null});return;}
    const version=serial;
    try{
      const device=await core.register();
      if(version===serial&&!screen&&panel.open&&!document.hidden)save({device});
    }catch{feedback('未启用系统验证，仍可使用 PIN。');}
  };
  const policy=window.GuitingNoticePolicy;
  let transport=null,publishing=Promise.resolve(),submitting=false;
  function localPolicy(){
    const enabled=!!(config.notify&&scope&&scope===config.notifyScope&&owner);
    const ordinary=enabled&&config.mode==='hide'?owner.state.sessions.filter(s=>!sensitive(s.id)).map(s=>s.id):[];
    return {enabled,mode:enabled?config.mode:'minimal',ordinary};
  }
  function publish(value=localPolicy()){
    publishing=publishing.catch(()=>{}).then(()=>policy.write(value));
    return publishing;
  }
  async function subscription(reg,api,mode){
    const publicKey=await api.request('/app/vapid_public');
    if(!publicKey.ok)throw Error('vapid');
    const {key}=await publicKey.json();
    if(!key)throw Error('vapid');
    const normalized=key.replaceAll('-','+').replaceAll('_','/');
    const rawKey=Uint8Array.from(atob(normalized),c=>c.charCodeAt(0));
    let sub=await reg.pushManager.getSubscription();
    if(!sub)sub=await reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:rawKey});
    try{
      const response=await api.request('/app/subscribe',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({endpoint:sub.endpoint,keys:sub.toJSON().keys,preview:mode})});
      const result=await response.json();
      if(!response.ok||!result.ok||result.preview!==mode)throw Error('subscription');
      return sub;
    }catch(e){await sub.unsubscribe().catch(()=>{});throw e;}
  }
  async function unsubscribe(reg,api){
    const sub=await reg?.pushManager?.getSubscription();
    if(!sub)return;
    const post=api?.request('/app/unsubscribe',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({endpoint:sub.endpoint})});
    if(post)void post.catch(()=>{});
    await sub.unsubscribe();
  }
  function forgetPush(){
    if(!config.notify)return;
    const api=transport;
    void publish({enabled:false}).catch(()=>{});
    save({notify:false,notifyScope:''});
    if('serviceWorker' in navigator)void navigator.serviceWorker.getRegistration().then(reg=>unsubscribe(reg,api)).catch(()=>{});
  }
  async function updatePush(enable,mode=config.mode){
    if(submitting)return;
    const api=transport,account=scope;
    if(enable&&(!owner||!api||!scope)){feedback('请先连接归汀，再开启通知。');return;}
    submitting=true;paint();feedback('');
    let reg,sub;
    try{
      if(enable&&Notification.permission!=='granted'&&await Notification.requestPermission()!=='granted')throw Error('permission');
      reg=await navigator.serviceWorker.getRegistration();
      if(enable&&(!reg?.pushManager||!reg.active||new URL(reg.scope).pathname!=='/design-preview/'))throw Error('support');
      await publish({enabled:false});
      if(enable)sub=await subscription(reg,api,mode);
      else await unsubscribe(reg,api);
      if(scope!==account||api!==transport||!save({mode,notify:enable,notifyScope:enable?scope:''}))throw Error('changed');
      await publish();
      feedback(enable?'此设备已开启新回复通知。':'已关闭新回复通知。');
    }catch(e){
      if(sub)await sub.unsubscribe().catch(()=>{});
      if(config.notify&&scope===account)save({notify:false,notifyScope:''});
      feedback(e.message==='vapid'?'当前服务没有可用的推送公钥。':e.message==='permission'?'请先在系统设置中允许通知。':'通知设置未完成，请检查网络、主屏幕安装状态和服务支持。');
    }finally{submitting=false;paint();}
  }
  $('#privacy-mode').onchange=async event=>{
    const mode=event.target.value;paint();
    if(!['full','minimal','hide'].includes(mode)||mode===config.mode)return;
    if(config.pin&&mode!=='minimal'&&!await verify())return;
    if(mode==='full'&&!confirm('锁屏通知也会显示敏感会话的正文，确定继续吗？'))return;
    if(config.notify)await updatePush(true,mode);else save({mode});
  };
  $('#privacy-notify').onclick=()=>void updatePush(!config.notify);
  function sessionButton(client,id){
    const b=$('#session-privacy');
    b.hidden=owner!==client||!scope||!id;
    const was=sensitive(id),target=scope;
    b.textContent=was?'解除敏感会话锁':'锁定为敏感会话';
    b.onclick=async()=>{
      if(owner!==client||target!==scope||screen)return;
      $('#session-actions-dialog').close();
      if(!config.pin){if(!await setup())return;}
      else if(was&&!await verify())return;
      if(client!==owner||scope!==target||screen||was!==sensitive(id))return;
      const group=family(id),existing=ids();
      const list=was?existing.filter(x=>!group.includes(x)):[...new Set([...existing,...group])];
      const before=grant;grant='';
      if(config.notify&&config.mode==='hide'){
        try{await publish({enabled:false});}catch{announce('无法保护通知，请先关闭锁屏通知。');return;}
        if(client!==owner||scope!==target||screen)return;
      }
      if(!save({private:{...config.private,[scope]:list}})){grant=before;return;}
      if(!was)for(const member of group)void window.GuitingHandoff?.protect(member,scope,transport);
      if(!was&&isChat()&&sensitive(active()))window.GuitingPreview.showPage('list');
      if(config.notify)void publish().catch(()=>announce('暂时只显示新消息提示。'));
      announce(was?'已解除本机敏感会话锁':'已上锁，首页预览和普通搜索已隐藏');
    };
  }
  function closeOverlays(){
    for(const d of document.querySelectorAll('dialog[open]'))if(d!==gate)d.close();
  }
  function externalChange(){
    closeOverlays();
    if(flow)finish(false);read();grant='';screen=false;
    if(config.app||broken)lock();
    else{root.removeAttribute('data-privacy-block');guard();for(const next of ready.splice(0))next();}
    redraw();
  }
  window.addEventListener('storage',event=>{
    if(!event.key||event.key===KEY)externalChange();
    if(event.key===RETRY)refreshPin();
  });
  window.addEventListener('guiting:auth-change',e=>{
    if(e.detail?.connected&&config.notify&&config.notifyScope===scope)void publish().catch(()=>{});
  });
  window.addEventListener('guiting:page-change',()=>{guard();});
  function background(){
    if(!screen||flow?.kind==='app')lock();
    if(owner&&sensitive(active()))redraw();
  }
  function foreground(){
    try{if(localStorage.getItem(KEY)!==raw)externalChange();}catch{lock(true);}
    guard();
  }
  document.addEventListener('visibilitychange',()=>document.hidden?background():foreground(),true);
  window.addEventListener('pagehide',background,true);
  window.addEventListener('pageshow',foreground,true);
  window.GuitingPrivacy=Object.freeze({link,sensitive,blocked,guard,sessionButton,forgetPush,
    get hasSensitive(){return !!ids().length;},
    get notificationMode(){return ['full','hide'].includes(config.mode)?config.mode:'minimal';},
    async authorizeExport(includeSensitive){
      if(screen||broken||flow||document.hidden||includeSensitive&&!config.pin)return false;
      if(!config.pin)return true;
      return begin('verify','确认导出',includeSensitive?'本次包含敏感会话，请验证身份':'验证后在本机生成导出文件',true);
    },
    get locked(){return screen;},get busy(){return !!flow;},
    onReady(fn){if(screen)ready.push(fn);else fn();}});
  if(broken||config.app)lock();else root.removeAttribute('data-privacy-block');
  paint();
  void core.supported().then(ok=>{deviceOK=ok;paint();if(flow?.allowDevice)$('#privacy-device').hidden=!(ok&&config.device);});
})();
