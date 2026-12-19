/* Installation and deliberate updates for the paper UI. No auth data is cached
   by the worker, and this module never sends chat messages or saves credentials. */
(() => {
  'use strict';
  const $=s=>document.querySelector(s),dialog=$('#pwa-dialog'),banner=$('#pwa-update');
  const embedded=window.top!==window,display=matchMedia('(display-mode: standalone)');
  const watched=new WeakSet();
  let registration=null,installPrompt=null,ready=false,waiting=null,applying=false,checking=false,failed=false,installed=false;
  // WebKit can start a queued fetch between beforeunload and pagehide. The same
  // passive reads can wake the old worker during an approved controller change.
  let readsPaused=false;
  function pauseReads(value){
    if(readsPaused===value)return;
    readsPaused=value;
    window.dispatchEvent(new CustomEvent('guiting:pause-background-reads',{detail:value}));
  }
  window.addEventListener('beforeunload',event=>{if(!event.defaultPrevented)pauseReads(true);});
  window.addEventListener('pagehide',()=>pauseReads(true));
  window.addEventListener('pageshow',()=>{if(!applying)pauseReads(false);});
  const standalone=()=>display.matches||navigator.standalone===true;
  function render(){
    document.documentElement.dataset.standalone=String(standalone());
    $('#pwa-install').hidden=!installPrompt||standalone();
    $('#pwa-install').disabled=applying;
    $('#pwa-menu-status').textContent=standalone()?'已在独立窗口打开':installed?'已添加到桌面':ready?'可以安装到桌面':'安装与离线使用';
    $('#pwa-installed').textContent=standalone()?'归汀已在独立窗口中打开。':'从桌面一点，就能回到这里。';
    const ios=/iPad|iPhone|iPod/.test(navigator.userAgent)||(navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1);
    $('#pwa-instructions').textContent=standalone()?'你可以直接从桌面图标打开归汀。':ios?'在 Safari 中打开此页面，点「分享」→「添加到主屏幕」。如出现「作为 Web App 打开」，保持开启。':'使用下方安装按钮，或在浏览器菜单中选择「安装应用」或「添加到主屏幕」。Mac 的 Safari 可选择「添加到程序坞」。';
    $('#pwa-offline-status').textContent=ready?'离线界面已准备好':failed?'离线界面尚未准备好，请联网后重试':'正在准备离线界面…';
    if(embedded)$('#pwa-offline-status').textContent='请在独立页面打开归汀，再安装到桌面。';
    else if(!('serviceWorker' in navigator))$('#pwa-offline-status').textContent='此浏览器不支持离线界面，可以联网使用。';
    $('#pwa-version').textContent=waiting?'有新版本，可保存草稿后更新。':ready?'当前界面可离线打开；发送和同步需要联网。':'首次准备需要联网，并保持此页面打开。';
    $('#pwa-check').disabled=checking||applying||embedded||!('serviceWorker' in navigator);
    $('#pwa-check').textContent=checking?'正在检查…':'检查更新';
    $('#pwa-dialog-update').hidden=!waiting;
  }
  async function cacheStatus(worker=registration?.active,repair=false){
    if(!worker||readsPaused)return;
    const channel=new MessageChannel();
    try{
      const result=await new Promise(resolve=>{
        const timer=setTimeout(()=>resolve(null),repair?15000:2500);
        channel.port1.onmessage=event=>{clearTimeout(timer);resolve(event.data);};
        worker.postMessage({type:repair?'GUITING_REPAIR_CACHE':'GUITING_CACHE_STATUS'},[channel.port2]);
      });
      ready=result?.ready===true;
    }catch{ready=false;}
    finally{channel.port1.close();render();}
  }
  function showUpdate(){
    if(!registration?.waiting)return;
    waiting=registration.waiting;banner.hidden=false;$('#pwa-update-text').textContent='新版本已准备好。更新前会保存聊天草稿。';render();
  }
  function watch(worker){
    if(!worker)return;
    worker.addEventListener('statechange',()=>{
      if(worker.state==='installed'){showUpdate();void cacheStatus();}
      if(worker.state==='activated')void cacheStatus(worker);
      if(worker.state==='redundant'){failed=true;$('#pwa-feedback').textContent=ready?'新版下载未完成，现有离线版本可以继续使用。':'离线界面下载未完成，请联网后重试。';render();}
    });
  }
  async function check(){
    if(checking||applying||embedded||!('serviceWorker' in navigator))return;
    checking=true;failed=false;$('#pwa-feedback').textContent='';render();
    try{
      if(!registration || (!registration.active&&!registration.installing&&!registration.waiting)){
        const scope=new URL('./',location.href).href,existing=await navigator.serviceWorker.getRegistration(scope);
        registration=existing?.scope===scope?existing:await navigator.serviceWorker.register(new URL('./sw.js',location.href),{scope,updateViaCache:'none'});
      }
      if(!watched.has(registration)){watched.add(registration);registration.addEventListener('updatefound',()=>watch(registration.installing));watch(registration.installing);}
      await cacheStatus();
      if(navigator.onLine&&registration.active&&!registration.installing)await registration.update();
      if(!ready&&navigator.onLine&&registration.active&&!registration.installing&&!registration.waiting)await cacheStatus(registration.active,true);
      showUpdate();
      $('#pwa-feedback').textContent=waiting?'新版本已就绪。':!navigator.onLine?(ready?'当前离线，已保存的界面可以继续使用。':'需要联网后完成离线准备。'):ready?'已检查更新。':'正在下载离线界面，请稍候。';
    }catch{failed=true;$('#pwa-feedback').textContent=ready?'暂时无法检查更新，现有离线界面仍可使用。':'暂未完成离线准备，请联网后再试。';}
    finally{checking=false;render();}
  }
  function activate(worker){
    return new Promise((resolve,reject)=>{
      const service=navigator.serviceWorker;
      const timer=setTimeout(()=>finish(new Error('update_timeout')),10000);
      function finish(error){
        clearTimeout(timer);
        service.removeEventListener('controllerchange',changed);
        worker.removeEventListener('statechange',changed);
        if(error)reject(error);else resolve();
      }
      function changed(){
        if(worker.state==='redundant')finish(new Error('update_replaced'));
        else if(service.controller===worker&&worker.state==='activated')finish();
      }
      service.addEventListener('controllerchange',changed);
      worker.addEventListener('statechange',changed);
      try{
        if(worker.state==='installed')worker.postMessage({type:'GUITING_APPLY_UPDATE'});
        changed();
      }catch(error){finish(error);}
    });
  }
  async function applyUpdate(){
    if(applying||!waiting)return;
    if([...document.querySelectorAll('dialog[open]')].some(el=>el!==dialog)){$('#pwa-update-text').textContent='请先保存或关闭正在编辑的设置，再更新。';return;}
    applying=true;document.body.inert=true;render();
    try{
      if(window.GuitingLive?.active)await window.GuitingLive.prepareUpdate();
      else window.GuitingPreview.prepareUpdate();
      if($('#appearance-controls').disabled)throw new Error('appearance_busy');
      await window.GuitingAppearance.ready;
      pauseReads(true);
      await activate(waiting);
      location.reload();
    }catch(error){
      pauseReads(false);
      const messages={update_busy:'还有消息正在发送或回复，请等完成后再更新。',update_storage:'草稿尚未保存成功，请先复制保留，再重试。',sample_draft:'示例草稿只在本页保留，请先复制或清空，再更新。',appearance_busy:'外观正在保存，请稍后更新。'};
      const text=messages[error.message] || '暂未完成更新，当前页面会继续保留，请稍后重试。';
      $('#pwa-update-text').textContent=text;$('#pwa-feedback').textContent=text;applying=false;document.body.inert=false;render();
    }
  }
  $('[data-open-pwa]').addEventListener('click',()=>{render();dialog.showModal();void cacheStatus();});
  $('#pwa-close').onclick=()=>dialog.close();$('#pwa-check').onclick=check;
  $('#pwa-later').onclick=()=>{banner.hidden=true;};
  $('#pwa-apply').onclick=applyUpdate;$('#pwa-dialog-update').onclick=applyUpdate;
  $('#pwa-install').onclick=async()=>{
    const prompt=installPrompt;if(!prompt)return;
    installPrompt=null;render();
    try{await prompt.prompt();const choice=await prompt.userChoice;$('#pwa-feedback').textContent=choice.outcome==='accepted'?'安装已交给浏览器，完成后可以从桌面打开。':'可以稍后从浏览器菜单安装。';}catch{$('#pwa-feedback').textContent='请从浏览器菜单安装归汀。';}
  };
  window.addEventListener('beforeinstallprompt',event=>{event.preventDefault();installPrompt=event;render();});
  window.addEventListener('appinstalled',()=>{installed=true;installPrompt=null;$('#pwa-feedback').textContent='已添加归汀。';render();});
  display.addEventListener?.('change',render);
  if(!embedded&&'serviceWorker' in navigator){
    navigator.serviceWorker.addEventListener('controllerchange',()=>{if(!applying){if(!registration?.waiting){waiting=null;banner.hidden=true;}void cacheStatus();}});
    window.addEventListener('online',()=>void check());
    void check();
  }
  render();
})();
