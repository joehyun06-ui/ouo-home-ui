const {chooseChatTool} = require('./chat-controls.browser.cjs');
const {test}=require('node:test');
const assert=require('node:assert/strict');
const http=require('node:http');
const {chromium}=require('playwright');
const {createPreview}=require('../scripts/provider-settings-preview.cjs');

test('root aliases and a previously installed root worker open the only web shell',{timeout:90000},async()=>{
  const config=require('../vercel.json');
  const aliases=['/','/index.html','/design-preview/board.html'].map(path=>config.redirects.find(rule=>rule.source===path));
  for(const rule of aliases){
    assert.equal(rule.destination,'/design-preview/');
    assert.equal(rule.permanent,false);
  }
  let serveLegacy=false,redirectEnabled=true,browser;
  const legacy=createPreview({nativeShell:true}),current=createPreview({fixture:false});
  const server=http.createServer((req,res)=>{
    const url=new URL(req.url,'http://fixture');
    if(serveLegacy){
      legacy.emit('request',req,res);return;
    }
    const alias=redirectEnabled&&aliases.find(rule=>url.pathname===rule.source);
    if(alias){
      res.writeHead(307,{'Location':alias.destination+url.search,'Cache-Control':'no-store'}).end();return;
    }
    current.emit('request',req,res);
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const origin=`http://127.0.0.1:${server.address().port}`;
  try{
    browser=await chromium.launch({headless:true,...(process.env.TEST_CHROME?{executablePath:process.env.TEST_CHROME}:{}),args:['--no-sandbox']});
    for(const hasLegacyWorker of [false,true]){
      const context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'allow'});
      await context.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
      const page=await context.newPage(),errors=[];
      page.on('pageerror',error=>errors.push(error.message));
      if(hasLegacyWorker){
        serveLegacy=true;
        await page.goto(origin+'/?pwa=1');
        await page.waitForFunction(()=>navigator.serviceWorker.controller?.scriptURL===location.origin+'/sw.js');
        await page.evaluate(()=>localStorage.setItem('retained-root-test-data','untouched'));
      }
      serveLegacy=false;
      await page.goto(origin+'/');
      await page.waitForURL(origin+'/design-preview/');
      await page.evaluate(()=>window.GuitingAppearance.ready);
      await page.waitForFunction(()=>navigator.serviceWorker.controller?.scriptURL===location.origin+'/design-preview/sw.js');
      assert.equal(await page.locator('#page-desktop').isVisible(),true);
      assert.equal(await page.locator('#page-chat').isVisible(),false);
      assert.equal(await page.locator('#bottom-nav,.desktop-nav,#relic-home-default').count(),0);
      assert.equal(await page.locator('script[src*="autonomous-sync"]').count(),0,'legacy worker must not inject old adapters into the new page');
      assert.equal(await page.locator('link[rel="manifest"]').evaluate(el=>new URL(el.href).pathname),'/design-preview/manifest.webmanifest');
      const manifest=await page.evaluate(async()=>await (await fetch('manifest.webmanifest')).json());
      assert.equal(manifest.id,'./');
      assert.equal(manifest.start_url,'./?source=homescreen');

      // A device can retain the old manifest launch URL and either value of
      // the retired preference. Ordinary explicit deep links remain distinct.
      await page.evaluate(()=>localStorage.setItem('guiting_relic_desktop_home','0'));
      await page.goto(origin+'/design-preview/?source=homescreen&page=list');
      assert.equal(await page.locator('#page-desktop').isVisible(),true);
      assert.equal(await page.evaluate(()=>localStorage.getItem('guiting_relic_desktop_home')),'0');
      await page.goto(origin+'/design-preview/?page=list&view=desktop');
      assert.equal(await page.locator('#page-list').isVisible(),true);
      await page.locator('#conversation-list .session-row > button').first().click();
      assert.ok(await page.locator('#message-input').isVisible());
      assert.equal(await page.locator('#messages .message').count(),7);
      await page.goto(origin+'/index.html?page=profile#desktop');
      await page.waitForURL(origin+'/design-preview/?page=profile#desktop');
      assert.equal(await page.locator('#page-profile').isVisible(),true);

      if(hasLegacyWorker){
        await page.evaluate(async()=>{
          // No historical documents are open. It may already have updated
          // automatically while loading the new shell.
          const registration=await navigator.serviceWorker.getRegistration('/');
          const previous=registration.active;
          await registration.update();
          const candidate=registration.installing || registration.waiting;
          if(candidate && candidate!==previous){
            await new Promise(resolve=>{
              if(['activated','redundant'].includes(candidate.state)){resolve();return;}
              candidate.addEventListener('statechange',()=>{
                if(['activated','redundant'].includes(candidate.state))resolve();
              });
            });
          }
        });
        await page.close();
        await context.setOffline(true);
        const reopened=await context.newPage();
        reopened.on('pageerror',error=>errors.push(error.message));
        await reopened.goto(origin+'/index.html?page=saved');
        await reopened.waitForURL(origin+'/design-preview/?page=saved');
        assert.equal(await reopened.locator('#page-saved').isVisible(),true);
        assert.equal(await reopened.evaluate(()=>localStorage.getItem('retained-root-test-data')),'untouched');
      }else{
        await page.goto(origin+'/design-preview/board.html');
        await page.waitForURL(origin+'/design-preview/');
        assert.equal(await page.locator('#page-desktop').isVisible(),true);
        // The same compatibility link also works on a static file server.
        redirectEnabled=false;
        await page.goto(origin+'/index.html?page=saved#desktop');
        await page.waitForURL(origin+'/design-preview/?page=saved#desktop');
        assert.equal(await page.locator('#page-saved').isVisible(),true);
        redirectEnabled=true;
      }
      assert.deepEqual(errors,[]);
      await context.close();
    }
  }finally{
    await browser?.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));
  }
});

test('paper PWA: scoped install, offline cold boot, private-cache boundaries and deliberate updates',{timeout:120000},async()=>{
  let version='one',assetLoginWall=false,loginWall=false,browser,page;
  const streams=new Set(),requests=[],posts=[],errors=[];
  const secret='isolated-paper-pwa-secret';
  const keepsakes=require('./keepsake-relay.fixture.cjs')(secret);
  const message=(id,text,from='ai',meta={})=>({id,text,from,kind:from==='human'?'user':'reply',ts:'2026-10-04T09:00:00Z',meta:{api_session:'a',...meta}});
  const messages=[message(1,'只在本机缓存中保存的问题','human'),message(2,'**离线保存的回答**\n\n```js\nconst offline = true;\n```')];
  const staticServer=createPreview({fixture:false,transform:(pathname,content)=>{
    if(pathname==='/design-preview/sw.js')return content.toString().replace(/const CACHE = '[^']+';/,`const CACHE = 'guiting-preview-shell-test-${version}';`);
    if(pathname==='/runtime-config.js')return "globalThis.GUITING_CONFIG={apiBase:location.origin+'/relay',previewApiBase:''};\n"+content.toString();
    return content;
  }});
  const server=http.createServer(async(req,res)=>{
    const url=new URL(req.url,'http://test');requests.push({method:req.method,url:req.url});
    const json=(body,status=200)=>res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store'}).end(JSON.stringify(body));
    if(url.pathname.startsWith('/relay/')){
      if((req.headers.authorization||`Bearer ${url.searchParams.get('token')}`)!==`Bearer ${secret}`){json({error:'unauthorized'},401);return;}
      const path=url.pathname.slice(6);
      if(path==='/app/keepsakes')return keepsakes(req,res);
      if(path==='/app/provider/capabilities'){json({contract_version:1,web_sessions:{provider_immutable:true,providers:{api:{create:true},codex:{create:false,text_only:true}}}});return;}
      if(path==='/app/sessions'){json({sessions:[{id:'a',title:'离线小窝',provider:'api',delete_allowed:true}],active_session:'a',legacy_available:false,legacy_delete_allowed:false});return;}
      if(path==='/app/history'){json({messages:messages.filter(m=>m.id>Number(url.searchParams.get('since')))});return;}
      if(path==='/app/stream'){res.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-store'});res.write(': ready\n\n');streams.add(res);req.on('close',()=>streams.delete(res));return;}
      if(path==='/app/send'){posts.push(req.url);json({id:99,ok:true});return;}
      json({private:true});return;
    }
    if(loginWall&&['/design-preview/','/design-preview/index.html'].includes(url.pathname)){res.writeHead(401,{'Content-Type':'text/html'}).end('<h1>Preview login required</h1>');return;}
    if(assetLoginWall&&url.pathname==='/design-preview/appearance.css'){res.writeHead(200,{'Content-Type':'text/html'}).end('<h1>Sign in to preview</h1>');return;}
    if(url.pathname==='/private-resource'){json({private:true});return;}
    staticServer.emit('request',req,res);
  });
  const emit=value=>{for(const stream of streams)stream.write(`data: ${JSON.stringify(value)}\n\n`);};
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const origin=`http://127.0.0.1:${server.address().port}`;
  try{
    browser=await chromium.launch({headless:true,...(process.env.TEST_CHROME?{executablePath:process.env.TEST_CHROME}:{}),args:['--no-sandbox']});
    const context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'allow'});
    await context.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
    page=await context.newPage();page.on('pageerror',error=>errors.push(error.message));const bootConsole=[];
    page.on('console',message=>{if(message.type()==='error')bootConsole.push(message.text());});
    await page.goto(origin+'/design-preview/?page=chat');
    try{await page.waitForFunction(()=>navigator.serviceWorker.controller && document.querySelector('#pwa-offline-status').textContent==='离线界面已准备好');}
    catch(error){const diagnostic=await page.evaluate(async()=>({status:document.querySelector('#pwa-offline-status')?.textContent,feedback:document.querySelector('#pwa-feedback')?.textContent,controller:navigator.serviceWorker.controller?.scriptURL,caches:await caches.keys(),registrations:(await navigator.serviceWorker.getRegistrations()).map(r=>({scope:r.scope,active:r.active?.state,waiting:r.waiting?.state,installing:r.installing?.state}))}));throw new Error(JSON.stringify({diagnostic,errors,bootConsole,requests}),{cause:error});}
    const manifest=await page.evaluate(async()=>fetch(document.querySelector('link[rel="manifest"]').href).then(r=>r.json()));
    assert.equal(manifest.name,'归汀');assert.equal(manifest.display,'standalone');assert.equal(new URL(manifest.scope,origin+'/design-preview/').pathname,'/design-preview/');
    assert.equal(new URL(manifest.start_url,origin+'/design-preview/').pathname,'/design-preview/');
    for(const size of [192,512]){
      const icon=manifest.icons.find(icon=>icon.sizes===`${size}x${size}`);
      assert.ok(icon,`manifest must declare the ${size}px app icon`);
      assert.deepEqual(await page.evaluate(src=>new Promise((resolve,reject)=>{const image=new Image();image.onload=()=>resolve([image.naturalWidth,image.naturalHeight]);image.onerror=reject;image.src=src;}),icon.src),[size,size]);
    }
    assert.equal(await page.evaluate(async()=>!!await navigator.serviceWorker.getRegistration(location.origin+'/')) ,false,'child worker must not control the old homepage');
    // An already authenticated pre-upgrade window migrates without typing.
    await page.evaluate(({base,token})=>sessionStorage.setItem('guiting_preview_login_v1',JSON.stringify({base,token})),{base:origin+'/relay',token:secret});await page.reload();
    await page.waitForFunction(()=>document.querySelector('#live-toolbar').dataset.status==='online'&&!document.querySelector('#connection-dialog').open);
    assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('guiting_preview_device_login_v1')).token),secret);
    await page.locator('#messages').getByText('离线保存的回答',{exact:true}).waitFor();await page.locator('#message-input').fill('离线冷启动前的草稿');
    const localEntry='只在礼拜堂里保存的约定';
    const openChapel=async()=>{
      await page.locator('#chat-back').click();await page.locator('#page-list .workspace-back').click();
      await page.locator('.rd-page-dot').last().click();
      await page.locator('[data-relic-action=chapel]').click();
    };
    const leaveChapel=async()=>{
      await page.locator('#keep-back').click();
      await page.locator('#rd-dock [data-relic-action=chat]').click();
    };
    await openChapel();
    await page.getByRole('button',{name:'写下第一句约定'}).click();
    await page.locator('#keepsake-dialog [name=text]').fill(localEntry);
    await page.locator('#keepsake-dialog [data-level=sealed]').click();
    await page.locator('#keepsake-dialog button[type=submit]').click();
    await page.getByRole('button',{name:'查看封存'}).waitFor();
    await leaveChapel();
    await page.evaluate(async()=>{
      await window.GuitingLive.prepareUpdate();await caches.open('companion-v-existing-home');await caches.open('unrelated-app-cache');
      await fetch('/private-resource?token=isolated-paper-pwa-secret');await fetch('/private-resource',{headers:{Authorization:'Bearer isolated-paper-pwa-secret'}});
      await fetch('/design-preview/index.html?token=isolated-paper-pwa-secret');await fetch('/design-preview/preview.css',{headers:{Authorization:'Bearer isolated-paper-pwa-secret'}});
    });
    const cached=await page.evaluate(async()=>{
      const cache=await caches.open('guiting-preview-shell-test-one'),keys=await cache.keys();
      return {urls:keys.map(r=>r.url),text:(await Promise.all(keys.filter(r=>/\.(js|html|webmanifest|css)$/.test(r.url)).map(async r=>(await cache.match(r)).text()))).join('\n')};
    });
    assert.ok(cached.urls.every(url=>!url.includes('/relay/')&&!url.includes('token=')&&!url.includes('private-resource')));
    assert.equal(cached.text.includes(secret),false);assert.equal(cached.text.includes('离线保存的回答'),false);
    assert.equal(cached.text.includes(localEntry),false);
    await context.setOffline(true);await page.reload();await page.locator('#messages').getByText('离线保存的回答',{exact:true}).waitFor();
    assert.equal(await page.locator('[data-message-id="2"] strong').textContent(),'离线保存的回答');assert.equal(await page.locator('[data-message-id="2"] pre code').textContent(),'const offline = true;\n');
    assert.equal(await page.locator('#message-input').inputValue(),'离线冷启动前的草稿');assert.equal(await page.locator('#send-button').isDisabled(),true);
    // A queued item remains independent from the editable draft, even if
    // the page closes while offline or a later update replaces the worker.
    await page.locator('#message-input').fill('只在本机待发的文字');
    await page.locator('#pending-save').click();
    await page.waitForFunction(()=>document.querySelector('#message-input').value==='');
    await page.locator('#message-input').fill('离线冷启动前的草稿');
    await page.evaluate(()=>window.GuitingLive.prepareUpdate());
    // Closing every window loses sessionStorage. The trusted device still opens
    // its own offline account and draft automatically, without a login form.
    await page.close();page=await context.newPage();page.on('pageerror',error=>errors.push(error.message));
    await page.goto(origin+'/design-preview/?source=homescreen&page=chat');await page.locator('#messages').getByText('离线保存的回答',{exact:true}).waitFor();
    assert.equal(await page.locator('#message-input').inputValue(),'离线冷启动前的草稿');assert.equal(await page.locator('#live-login').isHidden(),true);
    assert.equal(await page.locator('#connection-dialog').evaluate(el=>el.open),false);
    await openChapel();
    await page.getByRole('button',{name:'查看封存'}).click();
    assert.equal(await page.locator('#keepsake-dialog .keep-text').textContent(),localEntry);
    await page.locator('#keepsake-dialog').getByText(/离线阅读中/).waitFor();
    assert.equal(await page.getByRole('button',{name:'解封',exact:true}).count(),0);
    await page.locator('#keep-back').click();await leaveChapel();
    await page.locator('#pending-open').click();
    assert.equal(await page.locator('#pending-list li p').textContent(),'只在本机待发的文字');
    assert.equal(await page.locator('[data-pending=send]').isDisabled(),true);
    await page.locator('#pending-close').click();
    // Retain the account-isolation check: a different supplied credential may
    // never select this account's IDB, even when this device once remembered it.
    await page.evaluate(()=>{const saved=JSON.parse(localStorage.getItem('guiting_preview_device_login_v1'));window.GuitingLogin.forget(saved.base,saved.token);});await page.reload();
    await chooseChatTool(page,'#model-button');await page.locator('#relay-secret').fill('different-key');await page.locator('#live-connect').click();
    await page.waitForFunction(()=>document.querySelector('#connection-feedback').textContent.includes('还没有离线记录'));assert.equal(await page.locator('#messages').getByText('离线保存的回答',{exact:true}).count(),0);
    assert.equal(await page.evaluate(()=>localStorage.getItem('guiting_preview_device_login_v1')),null);
    await page.locator('#relay-secret').fill(secret);await page.locator('#live-connect').click();await page.waitForFunction(()=>!document.querySelector('#connection-dialog').open);
    await page.locator('#messages').getByText('离线保存的回答',{exact:true}).waitFor();await page.locator('#message-input').fill('离线写下的新草稿');assert.equal(await page.locator('#send-button').isDisabled(),true);
    messages.push(message(3,'断网期间保存的消息'));await context.setOffline(false);await page.locator('#messages').getByText('断网期间保存的消息',{exact:true}).waitFor();
    assert.equal(await page.locator('#message-input').inputValue(),'离线写下的新草稿');assert.equal(posts.length,0,'resume never submits a draft');

    // Install prompt is invoked only from a user click, never at page load.
    await page.locator('#chat-back').click();await page.locator('#page-list .workspace-back').click();await page.locator('#rd-dock [data-relic-action="settings"]').click();await page.locator('[data-open-pwa]').click();
    await page.evaluate(()=>{window.__installCalls=0;const event=new Event('beforeinstallprompt',{cancelable:true});event.prompt=async()=>{window.__installCalls++;};event.userChoice=Promise.resolve({outcome:'dismissed'});window.dispatchEvent(event);});
    assert.equal(await page.evaluate(()=>window.__installCalls),0);await page.locator('#pwa-install').click();assert.equal(await page.evaluate(()=>window.__installCalls),1);
    for(const width of [320,390,1440]){await page.setViewportSize({width,height:900});assert.equal(await page.locator('#pwa-dialog').evaluate(el=>el.scrollWidth<=el.clientWidth+1),true);}
    await page.locator('#pwa-close').click();await page.setViewportSize({width:390,height:844});await page.locator('#page-profile .workspace-back').click();await page.locator('.rd-brand-mark').click();await page.locator('#conversation-list [data-session-id="a"]').click();

    emit({type:'reply_delta',api_session:'a',stream_id:'pwa-stream',text:'正在写的新回答'});await page.locator('#messages .live-message-state').waitFor();
    await page.evaluate(()=>{window.__sameDocument=true;});version='two';await page.evaluate(async()=>{await (await navigator.serviceWorker.ready).update();});
    await page.locator('#pwa-update').waitFor({state:'visible'});assert.equal(await page.evaluate(()=>window.__sameDocument),true);
    await page.locator('#pwa-apply').click();await page.waitForFunction(()=>document.querySelector('#pwa-update-text').textContent.includes('正在发送或回复'));assert.equal(await page.evaluate(()=>window.__sameDocument),true);
    const final=message(4,'新回答已经完成','ai',{stream_id:'pwa-stream'});messages.push(final);emit(final);await page.locator('#messages').getByText('新回答已经完成',{exact:true}).waitFor();
    await Promise.all([page.waitForEvent('load'),page.locator('#pwa-apply').click()]);
    await page.waitForFunction(()=>navigator.serviceWorker.controller&&document.querySelector('#live-toolbar').dataset.status==='online');assert.equal(await page.locator('#message-input').inputValue(),'离线写下的新草稿');
    await page.locator('#pending-open').click();
    assert.equal(await page.locator('#pending-list li p').textContent(),'只在本机待发的文字');
    await page.locator('#pending-close').click();
    assert.equal(posts.length,0);
    const afterUpdate=await page.evaluate(()=>caches.keys());assert.ok(afterUpdate.includes('guiting-preview-shell-test-two'));assert.ok(!afterUpdate.includes('guiting-preview-shell-test-one'));assert.ok(afterUpdate.includes('companion-v-existing-home'));assert.ok(afterUpdate.includes('unrelated-app-cache'));

    version='bad';assetLoginWall=true;
    const failed=await page.evaluate(async()=>{
      const reg=await navigator.serviceWorker.ready,old=reg.active;
      const failure=new Promise(resolve=>reg.addEventListener('updatefound',()=>{const worker=reg.installing;worker.addEventListener('statechange',()=>{if(worker.state==='redundant')resolve();});},{once:true}));
      await reg.update();await failure;return {same:reg.active===old,waiting:!!reg.waiting};
    });
    assert.deepEqual(failed,{same:true,waiting:false});assert.equal((await page.evaluate(()=>caches.keys())).includes('guiting-preview-shell-test-bad'),false);assetLoginWall=false;
    loginWall=true;const blocked=await page.goto(origin+'/design-preview/?page=profile');assert.equal(blocked.status(),401);assert.equal(await page.locator('h1').textContent(),'Preview login required');loginWall=false;
    await context.setOffline(true);await page.goto(origin+'/design-preview/?page=chat');await page.locator('#messages').getByText('新回答已经完成',{exact:true}).waitFor();assert.equal(await page.locator('#message-input').inputValue(),'离线写下的新草稿');
    // Logging out clears both login stores and stops another open window from
    // restoring a pre-upgrade session or repopulating the cleared chat cache.
    const sibling=await context.newPage();sibling.on('pageerror',error=>errors.push(error.message));await sibling.goto(origin+'/design-preview/?page=chat');await sibling.locator('#messages').getByText('新回答已经完成',{exact:true}).waitFor();
    // Two real tabs can see the same snapshot. Only one may claim a POST.
    const auth={base:origin+'/relay',token:secret};
    const [pending]=await page.evaluate(async({base,token})=>(await GuitingChatStore(base,token)).loadPending(),auth);
    assert.equal(pending.phase,'queued');
    const competing=await Promise.all([page,sibling].map(tab=>tab.evaluate(async({base,token,pending})=>{
      const store=await GuitingChatStore(base,token);
      return store.changePending({...pending,phase:'unknown'},'queued','replace');
    },{...auth,pending})));
    assert.equal(competing.filter(Boolean).length,1);
    const [sealed]=await page.evaluate(async({base,token})=>(await (await GuitingChatStore(base,token)).keepsakeSnapshot()).items,auth);
    assert.equal(sealed.level,'sealed');
    // Simulate a pre-upgrade row: two older tabs must still use compare-and-swap.
    await page.evaluate(async({base,token,sealed})=>(await GuitingChatStore(base,token)).commitKeepsake(
      GuitingKeepsakeData.address(sealed.space,sealed),null,sealed,()=>true),{...auth,sealed});
    const competingEdits=await Promise.all([page,sibling].map(tab=>tab.evaluate(async({base,token,sealed})=>{
      const repo=GuitingKeepsakeData.localRepository(await GuitingChatStore(base,token),()=>true);
      try{await repo.update(sealed,'level','protected');return 'saved';}catch(e){return e.message;}
    },{...auth,sealed})));
    assert.deepEqual(competingEdits.sort(),['conflict','saved']);
    assert.equal(await sibling.evaluate(async({base})=>(await (await GuitingChatStore(base,'different-key')).loadPending()).length,auth),0);
    await sibling.locator('#messages [data-message-id="4"] .message-more').click();
    await sibling.locator('#message-details summary').click();
    assert.equal(await sibling.locator('#message-excerpt').textContent(),'新回答已经完成');
    const pendingCount=async p=>p.evaluate(async ({base,token})=>{
      const store=await GuitingChatStore(base,token);
      return (await store.loadPending()).length;
    },{base:origin+'/relay',token:secret});
    assert.equal(await pendingCount(page),1);
    await chooseChatTool(page,'#model-button');page.once('dialog',dialog=>dialog.accept());
    await Promise.all([page.waitForEvent('load'),page.locator('#live-logout').click()]);
    assert.equal(await pendingCount(page),0);
    assert.deepEqual(await page.evaluate(async({base,token})=>(await GuitingChatStore(base,token)).loadKeepsakes(),auth),[]);
    assert.equal(await page.evaluate(async({base,token})=>(await GuitingChatStore(base,token)).keepsakeSnapshot(),auth),undefined);
    assert.equal(posts.length,0);
    await sibling.waitForFunction(()=>document.querySelector('#connection-feedback').textContent.includes('此设备的登录已退出'));
    assert.equal(await sibling.locator('#messages .message').count(),0);
    assert.equal(await sibling.locator('#message-options-dialog').isVisible(),false);
    assert.equal(await sibling.locator('#chat-tools-refresh').evaluate(el=>el.hidden),true);
    assert.equal(await sibling.locator('#model-label').textContent(),'未连接');
    for(const id of ['message-excerpt','message-options-list','message-details-content']){
      assert.equal(await sibling.locator('#'+id).textContent(),'','signed-out windows discard menu contents');
    }
    assert.equal(await page.evaluate(()=>localStorage.getItem('guiting_preview_device_login_v1')),null);
    assert.equal(await page.evaluate(()=>sessionStorage.getItem('guiting_preview_login_v1')),null);
    assert.equal(await sibling.evaluate(()=>sessionStorage.getItem('guiting_preview_login_v1')),null);
    await page.reload();assert.equal(await page.locator('#messages').getByText('新回答已经完成',{exact:true}).count(),0);
    await page.waitForFunction(async({base,token})=>{
      const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(base+'\n'+token));
      const scope=Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,'0')).join('');
      if(localStorage.getItem('guiting_chat_drafts:'+scope)!==null)return false;
      return new Promise((resolve,reject)=>{const request=indexedDB.open('guiting_chat_v1',1);request.onerror=reject;request.onsuccess=()=>{const db=request.result,read=db.transaction('accounts').objectStore('accounts').get(scope);read.onsuccess=()=>{db.close();resolve(read.result===undefined);};read.onerror=reject;};});
    },{base:origin+'/relay',token:secret});
    assert.equal(posts.length,0);assert.deepEqual(errors,[]);await context.close();
  }catch(error){
    const diagnostic=page&&!page.isClosed()?await page.evaluate(()=>({online:navigator.onLine,feedback:document.querySelector('#connection-feedback')?.textContent,connectionOpen:document.querySelector('#connection-dialog')?.open,liveStatus:document.querySelector('#live-toolbar')?.dataset.status,pwaStatus:document.querySelector('#pwa-offline-status')?.textContent,updateText:document.querySelector('#pwa-update-text')?.textContent})).catch(()=>null):null;
    throw new Error(JSON.stringify({diagnostic,errors,cause:error.message,stack:error.stack}),{cause:error});
  }finally{await browser?.close();for(const stream of streams)stream.end();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
});

test('offline worker applies the saved device preview after closing the page',{timeout:60000},async()=>{
  const server=createPreview({fixture:false});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const origin='http://127.0.0.1:'+server.address().port;
  let browser;
  try{
    browser=await chromium.launch({headless:true,...(process.env.TEST_CHROME?{executablePath:process.env.TEST_CHROME}:{})});
    const ctx=await browser.newContext({serviceWorkers:'allow'});
    await ctx.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
    const page=await ctx.newPage();
    await page.goto(origin+'/design-preview/');
    await page.waitForFunction(()=>navigator.serviceWorker.controller?.scriptURL===location.origin+'/design-preview/sw.js');
    const worker=ctx.serviceWorkers().find(w=>w.url()===origin+'/design-preview/sw.js');
    assert.ok(worker);
    // Keep the real push listener and IndexedDB, intercept the OS display only.
    await worker.evaluate(()=>{
      self.alerts=[];
      Object.defineProperty(self.registration,'showNotification',{value:async(title,opts)=>{
        self.alerts.push({title,body:opts.body});
      }});
    });
    const deliver=async data=>worker.evaluate(async data=>{
      const event=new Event('push');
      let pending;
      Object.assign(event,{data:{json:()=>data},waitUntil:p=>{pending=p;}});
      self.dispatchEvent(event);
      await pending;
      return self.alerts.pop();
    },data);
    const generic={title:'归汀',body:'你有一条新消息'};
    const sample={version:1,session:'a',body:'花开了',title:'不能直接用这个标题',url:'https://example.invalid'};
    assert.deepEqual(await deliver(sample),generic);
    await page.evaluate(()=>GuitingNoticePolicy.write({enabled:true,mode:'full',ordinary:[]}));
    assert.deepEqual(await deliver(sample),{title:'归汀',body:sample.body});
    assert.deepEqual(await deliver({body:'旧格式'}),generic);
    await page.evaluate(()=>GuitingNoticePolicy.write({enabled:true,mode:'hide',ordinary:['b']}));
    await ctx.setOffline(true);
    await page.close();
    assert.deepEqual(await deliver(sample),generic);
    assert.deepEqual(await deliver({...sample,session:'b'}),{title:'归汀',body:sample.body});
    assert.deepEqual(await deliver({...sample,session:'unseen'}),generic);
    await ctx.close();
  }finally{await browser?.close();server.closeAllConnections();await new Promise(r=>server.close(r));}
});
