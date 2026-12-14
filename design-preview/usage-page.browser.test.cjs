const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {chromium,webkit}=require('playwright');
const {createPreview}=require('../scripts/provider-settings-preview.cjs');

// A real authenticated local relay transport, with synthetic usage and no LLM.
async function run(engine,body,bookmark){
  const server=createPreview({fixture:false}),serve=server.listeners('request')[0];
  server.removeAllListeners('request');
  const streams=new Set(),requests=[];
  const sessions=[{id:'usage-api',title:'合成 API 会话',provider:'api',delete_allowed:true},{id:'usage-codex',title:'合成 Codex 会话',provider:'codex',delete_allowed:false}];
  let fail=false,rejectAuth=false,revokeOnRefresh=false,hold=false,release=null,heldReady=null;
  const report=(id,q)=>{
    const metrics=Object.fromEntries(['input','output','reasoning','total','cache_read','cache_write','cache_miss'].map(k=>[k,{value:null,reported_requests:0,requests:1,complete:false}]));
    const summary={requests:1,observed_turns:1,metrics,costs:[],cache_hit_rate:null,cache_rate_complete:false,latency_ms:null,latency_requests:0,status_requests:1,error_rate:0,timeouts:0,rate_limited:0,retries:0};
    return {ok:true,contract_version:1,session_id:id,mode:q.get('mode'),scope:q.get('scope'),timezone:'Asia/Singapore',summary,daily:summary,monthly:summary,last_round:summary,
      context:{tokens:null,limit:null,remaining:null,used_percent:null,distance_to_threshold:null,warning:false,stale:true,source:null},
      collection_health:{unconfirmed:0,issues:{},retention:{}},message_counts:{total:null,visible:null,turns:null,folded:null,archived:null},
      settings:{revision:1,policy:{threshold_tokens:null,warning_margin_tokens:null,timezone:'Asia/Singapore',budgets:[]}},models:['synthetic-model'],events:[],configuration_changes:[],cache_diagnostics:[],trends:[],budgets:[]};
  };
  server.on('request',(req,res)=>{
    const url=new URL(req.url,'http://local.invalid');if(!url.pathname.startsWith('/relay/'))return serve(req,res);
    requests.push({path:url.pathname,query:url.search,method:req.method});
    // Expire the session on the ledger request being tested. A concurrent
    // background read must not dismiss the page before the refresh click.
    if(revokeOnRefresh&&url.pathname.endsWith('/usage-ledger'))rejectAuth=true;
    const json=(value,status=200)=>{res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'private, no-store'});res.end(JSON.stringify(value));};
    if(rejectAuth||req.headers.authorization!=='Bearer synthetic-usage-key'&&url.searchParams.get('token')!=='synthetic-usage-key')return json({error:'unauthorized'},401);
    const p=url.pathname.slice(6);
    if(p==='/app/provider/capabilities')return json({ok:true,contract_version:1,web_sessions:{provider_immutable:true,default_provider:'api',providers:{api:{create:true},codex:{create:true,text_only:true}}}});
    if(p==='/app/sessions')return json({sessions,active_session:'usage-api',legacy_available:false,legacy_delete_allowed:false});
    if(p==='/app/history')return json({messages:[{id:1,from:'ai',kind:'reply',text:'合成聊天原文',ts:'2026-10-29T01:00:00Z',meta:{api_session:'usage-api'}}]});
    if(p==='/app/stream'){res.writeHead(200,{'Content-Type':'text/event-stream'});res.write(': ready\n\n');streams.add(res);req.on('close',()=>streams.delete(res));return;}
    if(p.endsWith('/usage-ledger')){
      if(fail)return json({error:'unavailable'},503);
      const id=decodeURIComponent(p.split('/')[3]),value=report(id,url.searchParams);
      if(hold){hold=false;release=()=>json(value);heldReady();return;}
      return json(value);
    }
    if(p.endsWith('/usage-ledger/records'))return json({ok:true,session_id:url.searchParams.get('scope')==='session'?p.split('/')[3]:null,mode:url.searchParams.get('mode'),scope:url.searchParams.get('scope'),model:url.searchParams.get('model'),next_cursor:null,records:[]});
    if(p==='/app/nest')return json({ok:true,contract_version:1,items:[],next:''});
    if(p==='/app/au')return json({ok:true,contract_version:1,books:[],active:''});
    if(p==='/app/relationship')return json({ok:true,contract_version:1,revision:0,relationship_id:'a'.repeat(32),
      user_remark_for_ai:'',ai_remark_for_user:'',allow_ai_change_user_remark:false,pending:null});
    if(p==='/app/sessions/usage-api/context/relationship')return json({ok:true,contract_version:1,revision:0,
      api_session:'usage-api',root_id:'usage-api',relationship_enabled:true,state_enabled:true,
      fields:{user_name:'',assistant_name:'',relationship:'',tone:'轻声',avoid:'',agreements:''}});
    if(p==='/provider/status')return json({connected:false});
    if(p==='/provider/models')return json({models:[]});
    if(p==='/app/provider/api/config')return json({url:'https://synthetic.invalid/v1',model:'synthetic-model',has_key:true});
    if(p==='/app/brain')return json({target:'loop'});
    return json({error:'not_supported'},404);
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const origin=`http://127.0.0.1:${server.address().port}`;
  let browser;
  try{
    browser=await engine.launch({headless:true});const context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'});
    const unexpected=[],errors=[];
    await context.route('**/*',route=>{if(new URL(route.request().url()).origin===origin)return route.continue();unexpected.push(route.request().url());return route.abort();});
    await context.addInitScript(apiBase=>{window.GUITING_CONFIG={apiBase};},origin+'/relay');
    const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));
    await page.goto(origin+'/design-preview/?page=chat');
    await page.evaluate(base=>GuitingLogin.remember(base,'synthetic-usage-key'),origin+'/relay');
    // Start the remembered login at the requested bookmark directly, without
    // interrupting a second authenticated page as its stream is connecting.
    if(bookmark)await page.goto(origin+'/design-preview/'+bookmark);
    else await page.reload();
    await page.waitForFunction(()=>document.querySelector('#live-toolbar').dataset.status==='online');
    await page.waitForFunction(()=>document.querySelector('#connection-feedback').textContent.includes('已连接归汀'));
    await body({page,requests,sessions,setFail:v=>fail=v,revoke:()=>{revokeOnRefresh=true;},hold:()=>{hold=true;return new Promise(resolve=>heldReady=resolve);},release:()=>release?.(),origin,engine});
    assert.deepEqual(errors,[]);assert.deepEqual(unexpected,[]);
    assert.equal(requests.some(r=>r.method!=='GET'),false,'navigation never sends a message, creates a session or changes settings');
  }finally{await browser?.close();for(const stream of streams)stream.end();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
}

for(const engine of [chromium,webkit]){
  test(`My links to personal and account tools without changing the chat in ${engine.name()}`,{timeout:90000},async()=>run(engine,async({page,requests})=>{
    page.setDefaultTimeout(8000);
    const loc=s=>page.locator(s),mine=loc('#page-profile'),dock=loc('#rd-dock');
    const settings=()=>dock.locator('[data-relic-action="settings"]').click();
    const profileBack=()=>mine.locator('.workspace-back').click();
    const open=async (trigger,dialog,ready)=>{
      await mine.locator(trigger).click();
      await loc(dialog).waitFor();
      if(ready)await ready();
      await page.keyboard.press('Escape');
      await loc(dialog).waitFor({state:'hidden'});
      assert.ok(await mine.isVisible());
    };
    await loc('#message-input').fill('未发送的聊天草稿');
    await loc('#chat-back').click();
    await loc('#page-list .workspace-back').click();
    assert.deepEqual(await dock.locator('.rd-dock-item').allTextContents().then(a=>a.map(t=>t.trim())),['聊天','记忆','我们','设置']);
    await settings();
    assert.equal(await loc('#profile-title').innerText(),'我的');
    for(const width of [320,390,1440]){
      await page.setViewportSize({width,height:760});
      assert.ok(await mine.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
      assert.ok(await mine.locator('button:visible').evaluateAll(rows=>rows.every(b=>b.offsetWidth>=44&&b.offsetHeight>=44&&b.scrollWidth<=b.clientWidth+1)));
    }
    await page.setViewportSize({width:390,height:844});
    const saved=mine.locator('[data-page="saved"]'),back=loc('#page-saved .workspace-back');
    await saved.click();await loc('#saved-real').waitFor();
    assert.equal(await back.innerText(),'我的');
    await back.click();
    await open('#profile-mirror','#mirror-dialog',()=>loc('#mirror-facts').getByText('轻声').waitFor());
    await open('#profile-shared','#nest-dialog',async()=>{
      assert.equal(await loc('#nest-body').getAttribute('data-shelf'),'timeline');
      for(const label of ['媒体柜','素材库','日记','纸条'])await loc('.nest-tabs').getByText(label,{exact:true}).click();
    });
    await open('[data-open-worlds]','#au-dialog',()=>loc('#au-dialog .au-empty').waitFor());
    for(const [trigger,dialog] of [['[data-open-appearance]','#appearance-dialog'],['[data-open-pwa]','#pwa-dialog'],
        ['#privacy-open','#privacy-panel'],['#portable-open','#portable-panel'],['[data-open-connection]','#connection-dialog'],
        ['[data-open-memory]','#memory-dialog'],['[data-open-mcp]','#mcp-dialog']])await open(trigger,dialog);
    const quota=loc('#quota-toggle'),reads=()=>requests.filter(r=>r.path==='/relay/provider/status').length;
    const before=reads();
    assert.equal(await quota.getAttribute('aria-expanded'),'false');
    await quota.click();
    await loc('#quota-status').getByText('尚未登录 Codex 账户').waitFor();
    assert.ok(reads()>before);
    assert.equal(await loc('#home-mode').getAttribute('aria-checked'),'true');
    await saved.click();await back.click();
    assert.ok(await loc('#quota-card').isHidden());
    await quota.click();await loc('#nest-mode').click();
    for(const s of ['[data-open-connection]','[data-open-memory]','[data-open-mcp]','#quota-toggle','#quota-card','[data-open-usage]','.process-settings'])
      assert.ok(await mine.locator(s).isHidden(),s);
    assert.equal(await mine.locator('.profile-shortcuts button:visible').count(),4);
    await open('#profile-shared','#nest-dialog');
    await loc('#nest-mode').click();
    assert.ok(await quota.isVisible());
    assert.ok(await loc('#quota-card').isHidden());
    await profileBack();
    await loc('[data-relic-action="saved"]').click();
    assert.equal(await back.innerText(),'桌面');
    await back.click();await dock.locator('[data-relic-action="chat"]').click();
    assert.equal(await loc('#message-input').inputValue(),'未发送的聊天草稿');
    assert.equal(await loc('html').getAttribute('data-home-mode'),'cozy');
  }));

  test(`usage is a bookmarkable independent page with browser navigation in ${engine.name()}`,{timeout:90000},async()=>run(engine,async({page,requests,engine})=>{
    await page.locator('#message-input').fill('未发送的聊天草稿');
    await page.evaluate(()=>GuitingPreview.showPage('profile'));
    await page.locator('[data-open-usage]').click();
    await page.waitForFunction(()=>document.querySelector('#ledger-record-status').textContent.includes('第 1 页'));
    assert.equal(await page.locator('#ledger-dialog').evaluate(el=>el.tagName),'MAIN');
    assert.equal(await page.locator('#app-shell').isVisible(),false);
    assert.equal(await page.title(),'归汀 · 使用量');
    assert.equal(await page.evaluate(()=>document.activeElement.id),'ledger-title');
    assert.match(page.url(),/#usage\?session=usage-api&mode=api&scope=session$/);
    await page.locator('#ledger-session-select').selectOption('usage-codex');
    await page.waitForFunction(()=>document.querySelector('#ledger-budgets').textContent.includes('不适用'));
    assert.match(page.url(),/session=usage-codex&mode=codex/);
    await page.locator('#ledger-scope').selectOption('all');await page.locator('#ledger-model').selectOption('synthetic-model');
    await page.waitForFunction(()=>document.querySelector('#ledger-record-status').textContent.includes('第 1 页'));
    const bookmark=page.url();await page.reload();
    await page.waitForFunction(()=>document.querySelector('#ledger-record-status').textContent.includes('第 1 页'));
    assert.equal(page.url(),bookmark);assert.equal(await page.locator('#ledger-mode').inputValue(),'codex');
    assert.equal(await page.locator('#ledger-scope').inputValue(),'all');assert.equal(await page.locator('#ledger-model').inputValue(),'synthetic-model');
    assert.equal(await page.locator('#ledger-context-percent').textContent(),'不可用');
    assert.ok(requests.some(r=>r.path.endsWith('/usage-ledger/records')&&r.query.includes('mode=codex')&&r.query.includes('scope=all')&&r.query.includes('model=synthetic-model')));
    for(const width of [320,390,1440]){await page.setViewportSize({width,height:844});assert.ok(await page.locator('#ledger-dialog').evaluate(el=>el.scrollWidth<=el.clientWidth+1));}
    await page.setViewportSize({width:390,height:844});
    fs.mkdirSync(path.join(__dirname,'../test-artifacts'),{recursive:true});await page.screenshot({path:path.join(__dirname,`../test-artifacts/home-usage-page-${engine.name()}.png`)});
    await page.goBack();await page.waitForFunction(()=>document.querySelector('#ledger-session-select').value==='usage-api');
    await page.goBack();await page.locator('#app-shell').waitFor({state:'visible'});
    await page.goForward();await page.locator('#ledger-dialog').waitFor({state:'visible'});
    await page.locator('#ledger-close').click();await page.locator('#app-shell').waitFor({state:'visible'});
    await page.evaluate(()=>GuitingPreview.showPage('chat'));assert.equal(await page.locator('#message-input').inputValue(),'未发送的聊天草稿');
  }));

  test(`usage route discards late responses and unavailable ownership in ${engine.name()}`,{timeout:90000},async()=>run(engine,async({page,hold,release,setFail,revoke,origin,requests})=>{
    await page.getByText('此会话已删除或当前连接不可访问，请选择其他会话。',{exact:true}).waitFor();
    assert.equal(await page.locator('#ledger-body').isVisible(),false);
    await page.locator('#ledger-session-select').selectOption('usage-api');await page.waitForFunction(()=>document.querySelector('#ledger-record-status').textContent.includes('第 1 页'));
    const ready=hold();await page.locator('#ledger-refresh').click();await ready;
    await page.locator('#ledger-close').click();release();
    await page.locator('#app-shell').waitFor({state:'visible'});assert.equal(await page.locator('#ledger-cards').textContent(),'');
    setFail(true);await page.evaluate(()=>GuitingPreview.showPage('profile'));await page.locator('[data-open-usage]').click();
    await page.waitForFunction(()=>document.querySelector('#ledger-feedback').dataset.error==='true');assert.equal(await page.locator('#ledger-body').isVisible(),false);
    revoke();
    const denied=page.waitForResponse(r=>new URL(r.url()).pathname.endsWith('/usage-ledger')&&r.status()===401);
    await Promise.all([denied,page.locator('#ledger-refresh').click()]);
    await page.locator('#connection-dialog').waitFor({state:'visible'});
    assert.equal(await page.locator('#ledger-dialog').isVisible(),false);assert.equal(await page.locator('#ledger-session-select option').count(),0);
    const reads=requests.length;await page.goto(origin+'/design-preview/?page=profile');
    for(const trigger of ['#profile-shared','#profile-mirror']){
      await page.locator(trigger).click();
      await page.locator('#connection-dialog #profile-login-note').waitFor();
      await page.keyboard.press('Escape');
      await page.locator('#connection-dialog').waitFor({state:'hidden'});
    }
    await page.locator('#quota-toggle').click();
    assert.ok(await page.locator('#quota-refresh').isDisabled());
    assert.equal(requests.length,reads,'signed-out profile does not request private data');
    await page.goto(origin+'/design-preview/#usage?session=usage-api&mode=api&scope=session');
    await page.getByText('连接归汀后可查看真实使用量。请先回到会话完成连接。',{exact:true}).waitFor();
    assert.equal(await page.locator('#ledger-body').isVisible(),false);assert.equal(requests.length,reads,'logged-out bookmark does not fetch private usage');
  },'#usage?session=missing&mode=codex&scope=session'));
}
