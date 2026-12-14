const {test}=require('node:test');
const assert=require('node:assert/strict');
const {chromium,webkit}=require('playwright');
const {createPreview}=require('../scripts/provider-settings-preview.cjs');
const key='guiting_device_privacy_v1';
const pin='820463';
const wait=async p=>p.waitForFunction(()=>!document.querySelector('#privacy-gate').open);
async function enter(p,code=pin){
  await p.locator('#privacy-code').fill(code);
}
async function fixture(engine,run){
  const server=createPreview({fixture:false}),serve=server.listeners('request')[0],streams=new Set();
  const messages=[{id:1,text:'桂花信笺，留在窗边。',from:'ai',kind:'reply',ts:new Date().toISOString(),meta:{api_session:'a'}},
    {id:2,text:'周日一起去看展。',from:'ai',kind:'reply',ts:new Date().toISOString(),meta:{api_session:'b'}}];
  const requests=[],outside=[],errors=[];
  server.removeAllListeners('request');
  server.on('request',async(req,res)=>{
    const u=new URL(req.url,'http://fixture');if(!u.pathname.startsWith('/relay/'))return serve(req,res);
    const path=u.pathname.slice(6);requests.push(path);
    const json=x=>res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store'}).end(JSON.stringify(x));
    if(path==='/app/provider/capabilities')return json({contract_version:1,web_sessions:{provider_immutable:true,providers:{api:{create:true},codex:{create:true}}}});
    if(path==='/app/sessions')return json({sessions:[{id:'a',title:'晚风来信',provider:'api'},{id:'b',title:'周末计划',provider:'codex'}],active_session:'a',legacy_available:false});
    if(path==='/app/history')return json({messages:messages.filter(m=>m.meta.api_session===u.searchParams.get('session_id')&&m.id>Number(u.searchParams.get('since')))});
    if(path==='/app/stream'){res.writeHead(200,{'Content-Type':'text/event-stream'});res.write(': connected\n\n');streams.add(res);req.on('close',()=>streams.delete(res));return;}
    if(path==='/app/relationship')return json({ok:true,contract_version:1,revision:1,relationship_id:'a'.repeat(32),
      user_remark_for_ai:'',ai_remark_for_user:'',allow_ai_change_user_remark:false,pending:null});
    if(path==='/app/vapid_public')return json({key:'AQID'});
    if(path==='/app/subscribe'){
      let input='';for await(const chunk of req)input+=chunk;
      const body=JSON.parse(input);return json({ok:true,preview:body.preview});
    }
    return json({});
  });
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const origin='http://localhost:'+server.address().port;
  const browser=await engine.launch({headless:true});
  try{
    const context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'});
    context.setDefaultTimeout(9000);
    await context.route('**/*',route=>{
      if(new URL(route.request().url()).origin===origin)return route.continue();
      outside.push(route.request().url());return route.abort();
    });
    await context.addInitScript(base=>{
      window.GUITING_CONFIG={apiBase:base};
      sessionStorage.setItem('guiting_preview_login_v1',JSON.stringify({base,token:'local-privacy-fixture'}));
    },origin+'/relay');
    const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));
    await run(page,context,origin,requests);
    assert.deepEqual(outside,[]);assert.deepEqual(errors,[]);
    assert.equal(requests.includes('/app/send'),false);
  }finally{await browser.close();for(const s of streams)s.end();server.closeAllConnections();await new Promise(r=>server.close(r));}
}
async function openSettings(p,origin){
  await p.goto(origin+'/design-preview/?page=profile');
  await p.waitForFunction(()=>document.querySelector('#live-toolbar').dataset.status==='online');
  await p.locator('#privacy-open').click();
}
async function setup(p){
  await p.locator('#privacy-pin').click();await enter(p);
  await p.getByText('再输入一次',{exact:true}).waitFor();
  await enter(p);await wait(p);
  assert.equal(await p.locator('#privacy-app').getAttribute('aria-checked'),'true');
}
for(const engine of [chromium,webkit])test('private chat, list, search, background and cold boot in '+engine.name(),{timeout:90000},()=>fixture(engine,async(p,ctx,origin,requests)=>{
  await openSettings(p,origin);
  for(const width of [320,390,1366]){
    await p.setViewportSize({width,height:844});
    assert.ok(await p.locator('#privacy-panel').evaluate(e=>e.scrollWidth<=e.clientWidth+1));
  }
  await p.setViewportSize({width:390,height:844});await setup(p);
  const saved=await p.evaluate(key=>localStorage.getItem(key),key);
  assert.ok(!saved.includes(pin)&&!saved.includes('local-privacy-fixture'));
  await p.locator('#privacy-now').click();await enter(p,'111111');
  await p.locator('#privacy-error').getByText('PIN 不正确',{exact:false}).waitFor();
  await p.keyboard.press('Escape');assert.equal(await p.locator('#privacy-gate').isVisible(),true);
  assert.equal(await p.locator('#app-shell').isVisible(),false);
  await enter(p);await wait(p);
  await p.locator('#page-profile .workspace-back').click();await p.locator('.rd-brand-mark').click();
  await p.locator('#conversation-list [data-session-id="a"]').click();
  await p.locator('#messages').getByText(/桂花信笺/).waitFor();
  await p.locator('#message-input').fill('保留这份草稿');
  await p.locator('#chat-more').click();await p.locator('#session-privacy').click();
  const row=p.locator('#conversation-list [data-session-id="a"]');
  await row.getByText('敏感会话',{exact:true}).waitFor();
  for(const selector of ['#conversation-list','#sidebar-conversations','#saved-items','#page-desktop']){
    assert.doesNotMatch(await p.locator(selector).innerHTML(),/桂花信笺|晚风来信|保留这份草稿/);
  }
  // Leaving this chat revokes its grant. My may show account remarks, never its title or preferences.
  await p.locator('#page-list .workspace-back').click();
  await p.locator('#rd-dock [data-relic-action="settings"]').click();
  const reads=()=>requests.filter(x=>x.endsWith('/context/relationship')).length;
  const before=reads();
  await p.locator('#profile-mirror').click();
  await p.locator('#mirror-main').waitFor();
  assert.doesNotMatch(await p.locator('#mirror-dialog').innerHTML(),/桂花信笺|晚风来信|保留这份草稿/);
  assert.equal(await p.locator('#mirror-prefs-open').isDisabled(),true);
  assert.equal(reads(),before);
  await p.locator('#mirror-close').click();
  await p.locator('#page-profile .workspace-back').click();
  await p.locator('.rd-brand-mark').click();
  await p.locator('#conversation-search').fill('桂花信笺');
  await p.waitForTimeout(450);assert.equal(await p.locator('.search-result').count(),0);
  await p.locator('#conversation-search').fill('晚风来信');
  assert.equal(await p.locator('.search-result').count(),0);
  await p.locator('#conversation-search').fill('周末计划');await p.locator('.search-result').first().waitFor();
  await p.locator('#conversation-search').fill('');await row.click();
  await p.locator('#privacy-heading').getByText('敏感会话').waitFor();
  await p.locator('#privacy-back').click();await row.click();
  await enter(p);await wait(p);
  await p.locator('#messages').getByText(/桂花信笺/).waitFor();
  assert.equal(await p.locator('#message-input').inputValue(),'保留这份草稿');
  await p.evaluate(()=>{Object.defineProperty(document,'hidden',{configurable:true,value:true});document.dispatchEvent(new Event('visibilitychange'));});
  await p.evaluate(()=>{delete document.hidden;document.dispatchEvent(new Event('visibilitychange'));});
  await p.locator('#privacy-heading').getByText('归汀已锁定').waitFor();
  await enter(p);await p.locator('#privacy-heading').getByText('敏感会话').waitFor();
  await enter(p);await wait(p);await p.locator('#messages').getByText(/桂花信笺/).waitFor();
  await p.locator('#chat-back').click();await row.click();
  assert.equal(await p.locator('#privacy-gate').isVisible(),true);
  await p.locator('#privacy-back').click();
  const n=requests.filter(x=>x==='/app/sessions').length;
  await p.goto(origin+'/design-preview/?page=chat');
  await p.locator('#privacy-gate').waitFor();
  assert.equal(await p.locator('#messages .message:visible').count(),0);
  assert.doesNotMatch(await p.locator('#messages').innerHTML(),/桂花信笺|晚风来信/);
  assert.equal(await p.evaluate(()=>GuitingLive.active),false);
  assert.equal(requests.filter(x=>x==='/app/sessions').length,n);
  await enter(p);await p.locator('#privacy-heading').getByText('敏感会话').waitFor();
  await enter(p);await wait(p);await p.locator('#messages').getByText(/桂花信笺/).waitFor();
  await p.locator('#chat-more').click();await p.locator('#session-privacy').click();
  await enter(p);await wait(p);await p.locator('#chat-back').click();
  await row.getByText('晚风来信',{exact:true}).waitFor();
}));
test('platform authenticator with UV unlocks the app using a signed challenge',()=>fixture(chromium,async(p,ctx,origin)=>{
  const session=await ctx.newCDPSession(p);
  await session.send('WebAuthn.enable');
  await session.send('WebAuthn.addVirtualAuthenticator',{options:{protocol:'ctap2',transport:'internal',hasResidentKey:true,hasUserVerification:true,isUserVerified:true,automaticPresenceSimulation:true}});
  await openSettings(p,origin);await setup(p);
  await p.locator('#privacy-bio').click();await enter(p);
  await p.waitForFunction(()=>document.querySelector('#privacy-bio').getAttribute('aria-checked')==='true');
  await p.locator('#privacy-now').click();await p.locator('#privacy-device').click();await wait(p);
  assert.equal(await p.locator('#page-profile').isVisible(),true);
}));
test('device notification enrollment, local redaction, and consent before full text',()=>fixture(chromium,async(p,ctx,origin,requests)=>{
  await ctx.addInitScript(()=>{
    const mock={endpoint:'https://push.invalid/unit',toJSON:()=>({keys:{p256dh:'unit',auth:'unit'}}),unsubscribe:async()=>{window.unsubscribed=true;return true;}};
    window.Notification=class{static permission='granted';};
    window.PushManager=class {};
    Object.defineProperty(navigator,'serviceWorker',{configurable:true,value:{
      register:async()=>{throw Error('isolated fixture');},addEventListener(){},
      getRegistration:async()=>({active:{},scope:location.origin+'/design-preview/',
        pushManager:{getSubscription:async()=>mock,subscribe:async()=>mock}})
    }});
  });
  await openSettings(p,origin);
  await p.locator('#privacy-notify').click();
  await p.waitForFunction(()=>document.querySelector('#privacy-notify').getAttribute('aria-checked')==='true');
  await p.locator('#privacy-mode').selectOption('hide');
  await p.waitForFunction(()=>document.querySelector('#privacy-mode').value==='hide'&&!document.querySelector('#privacy-mode').disabled);
  assert.equal(await p.evaluate(async()=>GuitingNoticePolicy.preview(await GuitingNoticePolicy.read(),{version:1,session:'a',body:'模拟正文'})),'模拟正文');
  p.once('dialog',d=>d.dismiss());await p.locator('#privacy-mode').selectOption('full');
  assert.equal(await p.locator('#privacy-mode').inputValue(),'hide');
  await setup(p);await p.locator('#privacy-close').click();
  await p.locator('#page-profile .workspace-back').click();await p.locator('.rd-brand-mark').click();
  await p.locator('#conversation-list [data-session-id="a"]').click();
  await p.locator('#chat-more').click();await p.locator('#session-privacy').click();
  await p.locator('#conversation-list').getByText('已上锁 · 验证后查看',{exact:true}).first().waitFor();
  for(let i=0;i<80;i++){
    const policy=await p.evaluate(()=>GuitingNoticePolicy.read());
    if(policy.mode==='hide'&&policy.ordinary.includes('b')&&!policy.ordinary.includes('a'))break;
    await p.waitForTimeout(50);
  }
  assert.deepEqual(await p.evaluate(()=>GuitingNoticePolicy.read()),{enabled:true,mode:'hide',ordinary:['b']});
  assert.equal(await p.evaluate(async()=>GuitingNoticePolicy.preview(await GuitingNoticePolicy.read(),{version:1,session:'a',body:'模拟正文'})),'你有一条新消息');
  await p.evaluate(()=>GuitingPreview.showPage('profile'));
  await p.locator('#privacy-open').click();await p.locator('#privacy-notify').click();
  await p.waitForFunction(()=>window.unsubscribed===true);
  assert.equal(await p.evaluate(async()=>(await GuitingNoticePolicy.read()).enabled),false);
  assert.ok(requests.includes('/app/subscribe')&&requests.includes('/app/unsubscribe'));
}));
test('PIN changes and sessions in another tab never transfer an unlocked grant',()=>fixture(chromium,async(p,ctx,origin)=>{
  await openSettings(p,origin);
  const other=await ctx.newPage();await other.goto(origin+'/design-preview/?page=chat');
  await other.locator('#messages').getByText(/桂花信笺/).waitFor();
  await setup(p);await other.locator('#privacy-gate').waitFor();
  assert.equal(await other.locator('#messages').isVisible(),false);await enter(other);await wait(other);
  await p.locator('#privacy-pin').click();await enter(p);
  await p.getByText('设置新 PIN',{exact:true}).waitFor();
  await enter(p,'765432');await p.getByText('再输入一次',{exact:true}).waitFor();await enter(p,'765432');await wait(p);
  await other.locator('#privacy-gate').waitFor();await enter(other);
  await other.getByText('PIN 不正确，请重试').waitFor();await enter(other,'765432');await wait(other);
  await other.close();
}));
