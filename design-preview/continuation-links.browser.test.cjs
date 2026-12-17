const {test}=require('node:test'),assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs');
const {chromium,webkit}=require('playwright');const {createPreview}=require('../scripts/provider-settings-preview.cjs');
for(const engine of [chromium,webkit])test(`confirmed continuation navigation preserves versions and drafts in ${engine.name()}`,{timeout:90000},async()=>{
  const server=createPreview({fixture:false}),serve=server.listeners('request')[0],streams=new Set(),requests=[],errors=[],unexpected=[];
  let fail=false,corrupt=false,deleted=false;const selections={a:'a',cs:'cs'};
  const all=[{id:'a',title:'合成 API 原窗 <img src=x>',provider:'api'},{id:'alt',title:'合成 API 来源版本',provider:'api'},{id:'b',title:'合成 API 续窗',provider:'api'},
    {id:'cs',title:'合成 Codex 原窗',provider:'codex'},{id:'cv',title:'合成 Codex 来源版本',provider:'codex'},{id:'ct',title:'合成 Codex 续窗',provider:'codex'}];
  const edges=[{root_id:'a',version_id:'alt',parent_id:'a',mode:'regenerate',point_key:1,prompt_key:1,message_id:1},{root_id:'cs',version_id:'cv',parent_id:'cs',mode:'regenerate',point_key:2,prompt_key:2,message_id:2}];
  const links=[{source_id:'a',source_version_id:'alt',target_id:'b',provider:'api',created_at:'2026-10-30T00:00:00Z'},{source_id:'cs',source_version_id:'cv',target_id:'ct',provider:'codex',created_at:'2026-10-30T00:00:00Z'}];
  server.removeAllListeners('request');server.on('request',async(req,res)=>{
    const u=new URL(req.url,'http://local.invalid');if(!u.pathname.startsWith('/relay/'))return serve(req,res);
    requests.push({path:u.pathname,method:req.method});const json=(v,status=200)=>res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'private, no-store'}).end(JSON.stringify(v));
    if(req.headers.authorization!=='Bearer synthetic-links-key'&&u.searchParams.get('token')!=='synthetic-links-key')return json({error:'unauthorized'},401);
    const p=u.pathname.slice(6),sessions=all.filter(s=>!deleted||!['a','alt'].includes(s.id));
    if(p==='/app/provider/capabilities')return json({contract_version:1,web_sessions:{provider_immutable:true,providers:{api:{message_versions:true},codex:{message_versions:true}}}});
    if(p==='/app/sessions')return json({sessions,active_session:'b',legacy_available:false});
    if(p==='/app/conversation-versions')return json({ok:true,versions:edges.filter(e=>!deleted||e.root_id!=='a'),selections:Object.entries(selections).filter(([root])=>!deleted||root!=='a').map(([root_id,version_id])=>({root_id,version_id}))});
    if(p.endsWith('/version-selection')){const chunks=[];for await(const c of req)chunks.push(c);const body=JSON.parse(Buffer.concat(chunks).toString()),sid=decodeURIComponent(p.split('/')[3]);selections[sid]=body.version_id;return json({ok:true,root_id:sid,version_id:body.version_id});}
    if(p.endsWith('/continuation/links')){
      if(fail)return json({error:'unavailable'},503);const sid=decodeURIComponent(p.split('/')[3]);
      return json({ok:true,contract_version:1,api_session:sid,supported:true,partial:false,relations:links.filter(l=>(l.source_id===sid||l.target_id===sid)&&(!deleted||l.source_id!=='a')).map(l=>corrupt?{...l,provider:'wrong'}:l)});
    }
    if(p==='/app/history'){const sid=u.searchParams.get('session_id'),n=all.findIndex(s=>s.id===sid)+1;return json({messages:n>Number(u.searchParams.get('since'))?[{id:n,from:'human',kind:'user',text:'合成原文 '+sid,ts:'2026-10-30T00:00:00Z',meta:{api_session:sid}}]:[]});}
    if(p==='/app/stream'){res.writeHead(200,{'Content-Type':'text/event-stream'});res.write(': ready\n\n');streams.add(res);req.on('close',()=>streams.delete(res));return;}
    if(p==='/app/provider/api/config')return json({url:'https://synthetic.invalid/v1',model:'synthetic-model',has_key:true});
    if(p==='/provider/status')return json({connected:false});if(p==='/provider/models')return json({models:[]});if(p==='/app/brain')return json({target:'loop'});
    return json({error:'unsupported'},404);
  });
  await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin=`http://127.0.0.1:${server.address().port}`;let browser;
  try{
    browser=await engine.launch({headless:true});const context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'});
    await context.route('**/*',route=>{if(new URL(route.request().url()).origin===origin)return route.continue();unexpected.push(route.request().url());return route.abort();});
    await context.addInitScript(apiBase=>window.GUITING_CONFIG={apiBase},origin+'/relay');const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));
    await page.goto(origin+'/design-preview/?page=chat');await page.evaluate(base=>GuitingLogin.remember(base,'synthetic-links-key'),origin+'/relay');await page.reload();await page.waitForFunction(()=>document.querySelector('#live-toolbar').dataset.status==='online');
    const open=async()=>{await page.locator('#chat-more').click();await page.locator('#session-continuation-links').click();await page.waitForFunction(()=>!document.querySelector('#continuation-links-refresh').disabled);};
    for(const [source,version,target,mode]of [['a','alt','b','API'],['cs','cv','ct','Codex']]){
      if(target==='ct'){await page.locator('#chat-back').click();await page.locator('#conversation-list [data-session-id="ct"]').click();}
      await page.locator('#message-input').fill(mode+' 续窗草稿');await open();await page.getByRole('button',{name:'回到来源对话',exact:true}).waitFor();
      assert.equal(await page.locator('#continuation-links-list img').count(),0);fs.mkdirSync(path.join(__dirname,'../test-artifacts'),{recursive:true});await page.screenshot({path:path.join(__dirname,`../test-artifacts/home-continuation-links-in-${mode.toLowerCase()}-${engine.name()}.png`)});
      await page.getByRole('button',{name:'回到来源对话',exact:true}).click();await page.locator('#continuation-links-dialog').waitFor({state:'hidden'});await page.locator('#messages').getByText('合成原文 '+version,{exact:true}).waitFor();
      await page.locator('#message-input').fill(mode+' 来源版本草稿');await open();await page.getByRole('button',{name:'打开后续对话',exact:true}).waitFor();await page.screenshot({path:path.join(__dirname,`../test-artifacts/home-continuation-links-out-${mode.toLowerCase()}-${engine.name()}.png`)});
      // WebKit can report a page error if a forced reload interrupts the
      // new chat header's GET. Finish that request before checking persistence.
      const headerReady=page.waitForResponse(response=>
        new URL(response.url()).pathname==='/relay/app/sessions/'+target+'/context/mode');
      await page.getByRole('button',{name:'打开后续对话',exact:true}).click();await page.locator('#continuation-links-dialog').waitFor({state:'hidden'});await page.locator('#messages').getByText('合成原文 '+target,{exact:true}).waitFor();assert.equal(await page.locator('#message-input').inputValue(),mode+' 续窗草稿');
      await headerReady;
      await page.reload();await page.waitForFunction(()=>document.querySelector('#live-toolbar').dataset.status==='online');assert.equal(await page.locator('#message-input').inputValue(),mode+' 续窗草稿');
    }
    fail=true;await open();await page.getByText('续窗关系暂不可用，请联网后重试。',{exact:true}).waitFor();assert.equal(await page.locator('#continuation-links-list button').count(),0);
    fail=false;corrupt=true;await page.locator('#continuation-links-refresh').click();await page.getByText('续窗关系暂不可用，请联网后重试。',{exact:true}).waitFor();assert.equal(await page.locator('#continuation-links-list button').count(),0);
    corrupt=false;await page.locator('#continuation-links-refresh').click();await page.getByRole('button',{name:'回到来源对话',exact:true}).waitFor();
    await page.evaluate(()=>window.dispatchEvent(new Event('guiting:auth-change')));await page.locator('#continuation-links-dialog').waitFor({state:'hidden'});assert.equal(await page.locator('#continuation-links-source').textContent(),'');assert.equal(await page.locator('#continuation-links-list').textContent(),'');
    await page.locator('#chat-back').click();await page.locator('#conversation-list [data-session-id="b"]').click();await open();await page.getByRole('button',{name:'回到来源对话',exact:true}).waitFor();deleted=true;
    await page.getByRole('button',{name:'回到来源对话',exact:true}).click();await page.getByText('关系或会话暂不可用，草稿仍保留。请刷新后重新核对。',{exact:true}).waitFor();assert.equal(await page.locator('#message-input').inputValue(),'API 续窗草稿');
    for(const width of [320,390,1440]){await page.setViewportSize({width,height:900});assert.equal(await page.locator('#continuation-links-dialog').evaluate(el=>el.scrollWidth<=el.clientWidth+1),true);}
    assert.equal(requests.some(r=>r.method!=='GET'&&!r.path.endsWith('/version-selection')),false,'navigation cannot create a session or send a message');assert.deepEqual(errors,[]);assert.deepEqual(unexpected,[]);
  }finally{await browser?.close();for(const s of streams)s.end();server.closeAllConnections();await new Promise(r=>server.close(r));}
});
