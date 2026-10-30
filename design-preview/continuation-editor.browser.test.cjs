const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {chromium,webkit}=require('playwright');
const {createPreview}=require('../scripts/provider-settings-preview.cjs');

async function run(engine,body){
  const server=createPreview({fixture:false}),serve=server.listeners('request')[0],streams=new Set(),requests=[];
  server.removeAllListeners('request');let fail=false,corrupt=false,reads=0,legacy=false,creations=0;
  const sessions=[{id:'source-root',provider:'api',title:'合成来源会话'},{id:'source-version',provider:'api',title:'合成回答版本'}];
  server.on('request',async(req,res)=>{
    const u=new URL(req.url,'http://local.invalid');if(!u.pathname.startsWith('/relay/'))return serve(req,res);
    requests.push({path:u.pathname,method:req.method});
    const json=(data,status=200)=>{res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'private, no-store'});res.end(JSON.stringify(data));};
    if(req.headers.authorization!=='Bearer synthetic-editor-key'&&u.searchParams.get('token')!=='synthetic-editor-key')return json({error:'unauthorized'},401);
    const p=u.pathname.slice(6);
    if(p==='/app/provider/capabilities')return json({ok:true,contract_version:1,web_sessions:{provider_immutable:true,default_provider:'api',providers:{api:{create:true,message_versions:true}}}});
    if(p==='/app/sessions'&&req.method==='GET')return json({sessions,active_session:'source-root',legacy_available:false});
    if(p==='/app/sessions'&&req.method==='POST'&&legacy){creations++;if(!sessions.some(s=>s.id==='legacy-created'))sessions.push({id:'legacy-created',title:'合成旧连接新窗',provider:'api'});return json({error:'synthetic_lost_creation_response'},504);}
    if(p==='/app/conversation-versions')return json({ok:true,versions:[{root_id:'source-root',version_id:'source-version',parent_id:'source-root',mode:'regenerate',point_key:2,prompt_key:1,message_id:2}],selections:[{root_id:'source-root',version_id:'source-version'}]});
    if(p.endsWith('/version-selection'))return json({ok:true,root_id:'source-root',version_id:'source-version'});
    if(p==='/app/history')return json({messages:u.searchParams.get('session_id')==='source-version'&&Number(u.searchParams.get('since'))<11?[{id:11,from:'ai',kind:'reply',text:'用于核对的合成版本原文',ts:'2026-10-29T12:00:00Z',meta:{api_session:'source-version'}}]:[]});
    if(p==='/app/sessions/source-root/continuation'){
      reads++;if(fail)return json({error:'unavailable'},503);
      return json({ok:true,contract_version:1,api_session:'source-root',text:'合成续窗包，等待核对。',created_at:'2026-10-29T12:00:00Z',sources:legacy?[]:[{message_id:corrupt?-1:11,truncated:false}],partial:false,...(legacy?{}:{registration:{supported:true,source_version_id:'source-version'}})});
    }
    if(p==='/app/stream'){res.writeHead(200,{'Content-Type':'text/event-stream'});res.write(': ready\n\n');streams.add(res);req.on('close',()=>streams.delete(res));return;}
    if(p==='/app/provider/api/config')return json({url:'https://synthetic.invalid/v1',model:'synthetic-model',has_key:true});
    if(p==='/provider/status')return json({connected:false});
    if(p==='/provider/models')return json({models:[]});
    if(p==='/app/brain')return json({target:'loop'});
    return json({error:'unsupported'},404);
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const origin=`http://127.0.0.1:${server.address().port}`;let browser;
  try{
    browser=await engine.launch({headless:true});const context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'}),unexpected=[];
    await context.route('**/*',route=>{if(new URL(route.request().url()).origin===origin)return route.continue();unexpected.push(route.request().url());return route.abort();});
    await context.addInitScript(apiBase=>{window.GUITING_CONFIG={apiBase};},origin+'/relay');
    const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));await page.goto(origin+'/design-preview/?page=chat');
    await page.evaluate(base=>GuitingLogin.remember(base,'synthetic-editor-key'),origin+'/relay');await page.reload();
    await page.waitForFunction(()=>document.querySelector('#live-toolbar').dataset.status==='online');
    await body({page,context,requests,reads:()=>reads,setFail:v=>fail=v,setCorrupt:v=>corrupt=v,setLegacy:()=>legacy=true,creations:()=>creations,engine});
    assert.deepEqual(errors,[]);assert.deepEqual(unexpected,[]);
    assert.equal(requests.some(r=>r.method!=='GET'&&!r.path.endsWith('/version-selection')&&!(legacy&&r.path==='/relay/app/sessions'&&r.method==='POST')),false,'only the explicit legacy creation is permitted to write');
  }finally{await browser?.close();for(const stream of streams)stream.end();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
}
const openEditor=async page=>{await page.locator('#chat-more').click();await page.locator('#session-continuation').click();await page.waitForFunction(()=>!document.querySelector('#continuation-create').disabled);};
const saved=page=>page.waitForFunction(()=>document.querySelector('#continuation-draft-status').textContent.includes('已保存'));

for(const engine of [chromium,webkit]){
  test(`legacy uncertain creation stays frozen after reload in ${engine.name()}`,{timeout:90000},async()=>run(engine,async({page,setLegacy,creations})=>{
    setLegacy();await openEditor(page);await saved(page);await page.locator('#continuation-text').fill('旧连接结果未知时保留的编辑');await saved(page);
    await page.locator('#continuation-create').click();await page.getByText('新窗创建结果尚未确认，请先查看会话列表。续窗包仍在这里，可以复制保存。',{exact:true}).waitFor();assert.equal(creations(),1);
    assert.doesNotMatch(await page.locator('#continuation-draft-status').textContent(),/尚未创建/);
    await page.locator('#continuation-close').click();await page.reload();await page.waitForFunction(()=>document.querySelector('#live-toolbar').dataset.status==='online');
    await page.locator('#chat-more').click();await page.locator('#session-continuation').click();await page.getByText('旧连接未提供创建回执，请先核对会话列表。续窗包可复制，不会再次建窗。',{exact:true}).waitFor();
    assert.equal(await page.locator('#continuation-text').inputValue(),'旧连接结果未知时保留的编辑');assert.equal(await page.locator('#continuation-text').isEditable(),false);
    for(const id of ['continuation-create','continuation-refresh'])assert.equal(await page.locator('#'+id).isDisabled(),true);
    assert.equal(await page.locator('#continuation-reconcile').isVisible(),false);assert.equal(await page.locator('#continuation-copy').isDisabled(),false);assert.equal(creations(),1);
    await page.locator('#continuation-copy').scrollIntoViewIfNeeded();fs.mkdirSync(path.join(__dirname,'../test-artifacts'),{recursive:true});await page.screenshot({path:path.join(__dirname,`../test-artifacts/home-continuation-legacy-${engine.name()}.png`)});
  }));
  test(`edited packet survives reload and returns from its pinned version source in ${engine.name()}`,{timeout:90000},async()=>run(engine,async({page,reads,setFail,setCorrupt})=>{
    await page.locator('#message-input').fill('保留普通聊天草稿');await openEditor(page);await saved(page);assert.equal(reads(),1);
    await page.locator('#continuation-text').fill('手工核对：保留未完成任务与下一步。');await saved(page);
    await page.locator('#continuation-sources summary').click();assert.match(await page.locator('#continuation-source-note').textContent(),/最初摘录/);
    for(const width of [320,390,1440]){await page.setViewportSize({width,height:844});assert.ok(await page.locator('#continuation-dialog').evaluate(el=>el.scrollWidth<=el.clientWidth+1));}
    await page.setViewportSize({width:390,height:844});await page.locator('#continuation-source-list button').scrollIntoViewIfNeeded();
    fs.mkdirSync(path.join(__dirname,'../test-artifacts'),{recursive:true});await page.screenshot({path:path.join(__dirname,`../test-artifacts/home-continuation-sources-${engine.name()}.png`)});
    await page.locator('#continuation-source-list button').click();await page.locator('#continuation-return-bar').waitFor({state:'visible'});
    await page.locator('[data-message-id="11"].favorite-target').waitFor();assert.equal(await page.locator('#message-input').inputValue(),'保留普通聊天草稿');
    await page.screenshot({path:path.join(__dirname,`../test-artifacts/home-continuation-return-${engine.name()}.png`)});
    await page.locator('#continuation-return').click();await page.waitForFunction(()=>document.querySelector('#continuation-text').value==='手工核对：保留未完成任务与下一步。');assert.equal(reads(),1);
    await page.locator('#continuation-close').click();await page.reload();await page.waitForFunction(()=>document.querySelector('#live-toolbar').dataset.status==='online');
    await openEditor(page);assert.equal(await page.locator('#continuation-text').inputValue(),'手工核对：保留未完成任务与下一步。');assert.equal(reads(),1);
    setFail(true);page.once('dialog',dialog=>dialog.accept());await page.locator('#continuation-refresh').click();await page.getByText('重新整理未确认，保留原续窗包；请先复制或稍后重试。',{exact:true}).waitFor();assert.equal(await page.locator('#continuation-text').inputValue(),'手工核对：保留未完成任务与下一步。');
    setFail(false);setCorrupt(true);page.once('dialog',dialog=>dialog.accept());await page.locator('#continuation-refresh').click();await page.waitForFunction(()=>!document.querySelector('#continuation-refresh').disabled);assert.equal(await page.locator('#continuation-text').inputValue(),'手工核对：保留未完成任务与下一步。');
    setCorrupt(false);page.once('dialog',dialog=>dialog.accept());await page.locator('#continuation-refresh').click();await page.waitForFunction(()=>document.querySelector('#continuation-text').value==='合成续窗包，等待核对。');await saved(page);
    await page.evaluate(()=>window.dispatchEvent(new Event('guiting:auth-change')));assert.equal(await page.locator('#continuation-dialog').isVisible(),false);assert.equal(await page.locator('#continuation-source-list').textContent(),'');assert.equal(await page.locator('#continuation-return-bar').isVisible(),false);
  }));
  test(`failed local save blocks source navigation and creation in ${engine.name()}`,{timeout:60000},async()=>run(engine,async({page})=>{
    await page.evaluate(()=>{
      window.editorCalls={source:0,create:0};GuitingContext.openContinuation({id:'offline-editor',title:'合成保存失败',isCurrent:()=>true,
        request:async()=>({ok:true,contract_version:1,api_session:'offline-editor',text:'请先复制这份编辑',sources:[{message_id:1,truncated:true}],partial:true}),
        saveContinuationDraft:async()=>{throw Error('continuation_storage');},openSource:async()=>{editorCalls.source++;},continueDraft:async()=>{editorCalls.create++;}});
    });
    await page.waitForFunction(()=>!document.querySelector('#continuation-refresh').disabled);await page.locator('#continuation-sources summary').click();await page.locator('#continuation-source-list button').click();
    await page.getByText('本机保存尚未确认，请先复制续窗包，再查看原文。',{exact:true}).waitFor();assert.equal(await page.locator('#continuation-dialog').isVisible(),true);
    await page.locator('#continuation-create').click();await page.getByText('本机保存尚未确认，请先复制续窗包；不会自动重新建窗。',{exact:true}).waitFor();
    assert.deepEqual(await page.evaluate(()=>editorCalls),{source:0,create:0});assert.equal(await page.locator('#continuation-text').inputValue(),'请先复制这份编辑');assert.equal(await page.locator('#continuation-copy').isDisabled(),false);
    await page.locator('#continuation-close').click();
  }));
}
