const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {chromium,webkit}=require('playwright');
const {createPreview}=require('../scripts/provider-settings-preview.cjs');

for(const engine of [chromium,webkit])test(`home entry, lost receipts and offline queue with explicit sends in ${engine.name()}`,{timeout:90000},async()=>{
  const server=createPreview({fixture:false}),serve=server.listeners('request')[0],streams=new Set(),posts=[],messages=[],errors=[],unexpected=[];
  let visible=false,offlineRelay=false,acknowledge=false;server.removeAllListeners('request');
  server.on('request',async(req,res)=>{
    const u=new URL(req.url,'http://local.invalid');if(!u.pathname.startsWith('/relay/'))return serve(req,res);
    const json=(data,status=200)=>{res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'private, no-store'}).end(JSON.stringify(data));};
    if(req.headers.authorization!=='Bearer synthetic-receipt-key'&&u.searchParams.get('token')!=='synthetic-receipt-key')return json({error:'unauthorized'},401);
    const p=u.pathname.slice(6);if(offlineRelay)return json({error:'synthetic_offline'},503);
    const match=/^\/app\/sessions\/([ab])\/context\/mode$/.exec(p);
    if(match&&req.method==='GET'){
      const presets=Object.entries({comfort:'安慰',talk:'正经讨论',work:'技术工作',play:'玩闹',quiet:'安静陪伴',write:'写作 / AU'})
        .map(([id,name])=>({id,name,cue:'测试会话偏好'}));
      return json({ok:true,contract_version:1,api_session:match[1],root_id:match[1],presets,
        revision:0,mode:'',selected:'',state_enabled:true,capsule_enabled:true});
    }
    if(p==='/app/provider/capabilities')return json({contract_version:1,web_sessions:{provider_immutable:true,providers:{api:{create:true},codex:{create:true}}}});
    if(p==='/app/sessions')return json({sessions:[{id:'a',title:'合成 API 会话',provider:'api'},{id:'b',title:'合成 Codex 会话',provider:'codex'}],active_session:'a',legacy_available:false});
    if(p==='/app/history')return json({messages:visible?messages.filter(m=>m.meta.api_session===u.searchParams.get('session_id')&&m.id>Number(u.searchParams.get('since'))):[]});
    if(p==='/app/send'&&req.method==='POST'){
      const chunks=[];for await(const c of req)chunks.push(c);const body=JSON.parse(Buffer.concat(chunks).toString());posts.push(body);
      messages.push({id:posts.length,from:'human',kind:'user',text:body.text,ts:'2026-10-29T12:00:00Z',meta:{api_session:body.session_id,channel:'web',source:'relay',client_request_id:body.client_request_id,attachments:[]}});
      if(acknowledge)return json({id:posts.length,api_session:body.session_id});
      return json({error:'synthetic_lost_response'},504);
    }
    if(p==='/app/stream'){res.writeHead(200,{'Content-Type':'text/event-stream'});res.write(': connected\n\n');streams.add(res);req.on('close',()=>streams.delete(res));return;}
    if(p==='/app/provider/api/config')return json({url:'https://synthetic.invalid/v1',model:'synthetic-model',has_key:true});
    if(p==='/provider/status')return json({connected:false});
    if(p==='/provider/models')return json({models:[]});
    if(p==='/app/brain')return json({target:'loop'});
    return json({error:'unsupported'},404);
  });
  await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin=`http://127.0.0.1:${server.address().port}`;let browser;
  try{
    browser=await engine.launch({headless:true});const context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'});
    await context.route('**/*',route=>{if(new URL(route.request().url()).origin===origin)return route.continue();unexpected.push(route.request().url());return route.abort();});
    await context.addInitScript(apiBase=>window.GUITING_CONFIG={apiBase},origin+'/relay');
    const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));await page.goto(origin+'/design-preview/');
    assert.equal(await page.locator('#page-desktop').isVisible(),true);
    await page.locator('#rd-dock [data-relic-action="settings"]').click();await page.locator('#page-profile [data-open-connection]').click();await page.locator('#relay-secret').fill('synthetic-receipt-key');await page.locator('#live-connect').click();
    await page.waitForFunction(()=>!document.querySelector('#connection-dialog').open&&document.querySelector('#live-toolbar').dataset.status==='online');
    assert.equal(await page.locator('#page-profile').isVisible(),true);
    await page.locator('#page-profile .workspace-back').click();
    await page.locator('.rd-brand-mark').click();
    assert.equal(await page.locator('#page-list').isVisible(),true);
    fs.mkdirSync(path.join(__dirname,'../test-artifacts'),{recursive:true});await page.screenshot({path:path.join(__dirname,`../test-artifacts/home-entry-list-${engine.name()}.png`)});
    await page.locator('#conversation-list [data-session-id="a"]').click();
    // The header reads the current mode asynchronously. Wait for its acknowledged
    // state before leaving a chat so WebKit doesn't cancel an in-flight fixture
    // response during document teardown. Keep the page-error assertion intact.
    const modeReady=()=>page.locator('#chat-mode[aria-label="会话温度 · 自然聊天"]').waitFor({state:'attached'});
    for(const [sid,mode]of [['a','API'],['b','Codex']]){
      if(sid==='b'){await page.locator('#chat-back').click();await page.locator('#conversation-list [data-session-id="b"]').click();}
      visible=false;await page.locator('#message-input').fill(`${mode} 合成消息，等待核对`);await page.waitForFunction(()=>!document.querySelector('#send-button').disabled);await page.locator('#send-button').click();
      await page.locator('#send-recovery').waitFor({state:'visible'});const count=posts.length;
      await modeReady();
      await page.reload();await page.waitForFunction(()=>document.querySelector('#live-toolbar').dataset.status==='online');assert.equal(await page.locator('#page-desktop').isVisible(),true);await page.locator('.rd-brand-mark').click();await page.locator(`#conversation-list [data-session-id="${sid}"]`).click();await page.locator('#send-recovery').waitFor({state:'visible'});await page.waitForFunction(()=>document.querySelector('#live-toolbar').dataset.status==='online');
      await page.locator('#recovery-check').click();await page.waitForFunction(()=>!document.querySelector('#recovery-check').disabled);assert.equal(await page.locator('#send-recovery').isVisible(),true);assert.equal(posts.length,count);
      await page.locator('#message-input').fill(`${mode} 新写的草稿`);
      fs.mkdirSync(path.join(__dirname,'../test-artifacts'),{recursive:true});await page.screenshot({path:path.join(__dirname,`../test-artifacts/home-send-unknown-${mode.toLowerCase()}-${engine.name()}.png`)});
      visible=true;await page.locator('#recovery-check').click();await page.locator('#send-recovery').waitFor({state:'hidden'});
      assert.equal(await page.locator('#message-input').inputValue(),`${mode} 新写的草稿`);assert.equal(posts.length,count);
      assert.equal(await page.locator('#messages .human').count(),1);assert.equal(await page.locator('#messages .ai').count(),0);
      await modeReady();
      await page.reload();await page.waitForFunction(()=>document.querySelector('#live-toolbar').dataset.status==='online');assert.equal(await page.locator('#page-desktop').isVisible(),true);await page.locator('.rd-brand-mark').click();await page.locator(`#conversation-list [data-session-id="${sid}"]`).click();assert.equal(await page.locator('#send-recovery').isVisible(),false);assert.equal(await page.locator('#message-input').inputValue(),`${mode} 新写的草稿`);
      await page.screenshot({path:path.join(__dirname,`../test-artifacts/home-send-confirmed-${mode.toLowerCase()}-${engine.name()}.png`)});
      await modeReady();
    }
    offlineRelay=true;await page.reload();await page.waitForFunction(()=>document.querySelector('#live-toolbar').dataset.status==='offline');assert.equal(await page.locator('#page-desktop').isVisible(),true);await page.locator('.rd-brand-mark').click();await page.locator('#conversation-list [data-session-id="b"]').click();assert.equal(await page.locator('#message-input').inputValue(),'Codex 新写的草稿');
    offlineRelay=false;await page.goto(origin+'/design-preview/?page=profile');await page.waitForFunction(()=>document.querySelector('#live-toolbar').dataset.status==='online');assert.equal(await page.locator('#page-profile').isVisible(),true);
    assert.equal(posts.length,2);assert.notEqual(posts[0].client_request_id,posts[1].client_request_id);assert.deepEqual(errors,[]);assert.deepEqual(unexpected,[]);
    for(const width of [320,390,1440]){await page.setViewportSize({width,height:900});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);}
    // Save two messages in one version. A cold boot, another session and
    // network recovery must never dispatch them or overwrite a later draft.
    const input=page.locator('#message-input'), sheet=page.locator('#pending-sheet');
    const waitStatus=status=>page.waitForFunction(s=>document.querySelector('#live-toolbar').dataset.status===s,status);
    const offline=async()=>{
      offlineRelay=true;
      await page.evaluate(()=>window.dispatchEvent(new Event('offline')));
      await waitStatus('offline');
    };
    const resume=async()=>{
      offlineRelay=false;
      await page.evaluate(()=>window.dispatchEvent(new Event('online')));
      await waitStatus('online');
    };
    const add=async text=>{
      await input.fill(text);await page.locator('#pending-save').click();
      await page.waitForFunction(()=>document.querySelector('#message-input').value==='');
    };
    await page.setViewportSize({width:390,height:844});
    await page.locator('#page-profile .workspace-back').click();
    await page.locator('.rd-brand-mark').click();
    await page.locator('#conversation-list [data-session-id="a"]').click();
    await modeReady();await offline();
    await add('雨停了。回家的路上，闻到了桂花香。');
    await add('等有信号了，把这句话也寄给你。');
    await input.fill('这句还想再改改。');
    await page.locator('#pending-open').click();await sheet.waitFor();
    assert.equal(await sheet.locator('li').count(),2);
    assert.equal(await sheet.locator('[data-pending=send]').first().isDisabled(),true);
    for(const width of [320,390,1440]){
      await page.setViewportSize({width,height:844});
      assert.ok(await sheet.evaluate(el=>el.scrollWidth<=el.clientWidth+1&&el.getBoundingClientRect().width<=innerWidth));
    }
    await page.setViewportSize({width:390,height:844});
    await page.locator('#pending-close').click();
    await page.goto(origin+'/design-preview/');await waitStatus('offline');await page.locator('.rd-brand-mark').click();
    await page.locator('#conversation-list [data-session-id="b"]').click();
    assert.equal(await input.inputValue(),'Codex 新写的草稿');
    assert.equal(await page.locator('#pending-open').isDisabled(),true);
    await page.locator('#chat-back').click();
    await page.locator('#conversation-list [data-session-id="a"]').click();
    await page.locator('#pending-open').click();await sheet.waitFor();
    assert.equal(await input.inputValue(),'这句还想再改改。');
    assert.equal(await sheet.locator('li').count(),2);
    await resume();await modeReady();
    assert.equal(posts.length,2);
    await sheet.locator('[data-pending=restore]').first().click();
    await page.locator('#pending-status').getByText(/还有草稿/).waitFor();
    assert.equal(await input.inputValue(),'这句还想再改改。');
    visible=false;
    await sheet.locator('[data-pending=send]').first().click();
    await sheet.locator('[data-pending=check]').waitFor();
    assert.equal(posts.length,3);
    await sheet.locator('[data-pending=check]').click();
    await page.locator('#pending-status').getByText(/还没查到回执/).waitFor();
    assert.equal(posts.length,3);
    visible=true;
    await sheet.locator('[data-pending=check]').click();
    await sheet.locator('[data-pending=check]').waitFor({state:'detached'});
    assert.equal(posts.length,3);
    acknowledge=true;
    await sheet.locator('[data-pending=send]').click();
    await sheet.waitFor({state:'hidden'});
    assert.equal(posts.length,4);
    assert.equal(posts[3].session_id,'a');
    assert.equal(new Set(posts.map(p=>p.client_request_id)).size,4);
    assert.equal(await input.inputValue(),'这句还想再改改。');
    await page.goto(origin+'/design-preview/');await waitStatus('online');await page.locator('.rd-brand-mark').click();
    await page.locator('#conversation-list [data-session-id="a"]').click();await modeReady();
    assert.equal(await input.inputValue(),'这句还想再改改。');
    assert.equal(await page.locator('#pending-bar').isVisible(),false);
    assert.deepEqual(errors,[]);assert.deepEqual(unexpected,[]);
  }finally{await browser?.close();for(const s of streams)s.end();server.closeAllConnections();await new Promise(r=>server.close(r));}
});
