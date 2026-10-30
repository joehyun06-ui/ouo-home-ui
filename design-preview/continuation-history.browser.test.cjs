const {test}=require('node:test'),assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs');
const {chromium,webkit}=require('playwright'),{createPreview}=require('../scripts/provider-settings-preview.cjs');
for(const engine of [chromium,webkit])test(`source history stays read-only in the current API/Codex chat in ${engine.name()}`,{timeout:120000},async()=>{
  const server=createPreview({fixture:false}),serve=server.listeners('request')[0],streams=new Set(),requests=[],errors=[],unexpected=[];
  let corrupt=false,fail=false,missing=false,changed=false,deleted=false,delay=false,heldResolve,heldResponse;
  const all=[{id:'a',title:'合成 API 来源',provider:'api'},{id:'alt',title:'合成 API 原版本',provider:'api'},{id:'b',title:'合成 API 后续窗',provider:'api'},{id:'cs',title:'合成 Codex 来源',provider:'codex'},{id:'cv',title:'合成 Codex 原版本',provider:'codex'},{id:'ct',title:'合成 Codex 后续窗',provider:'codex'}];
  const edges=[{root_id:'a',version_id:'alt',parent_id:'a',mode:'regenerate',point_key:1,prompt_key:1,message_id:1},{root_id:'cs',version_id:'cv',parent_id:'cs',mode:'regenerate',point_key:2,prompt_key:2,message_id:2}];
  const links=[{source_id:'a',source_version_id:'alt',target_id:'b',provider:'api',created_at:'2026-10-30T00:00:00Z'},{source_id:'cs',source_version_id:'cv',target_id:'ct',provider:'codex',created_at:'2026-10-30T00:00:00Z'}],selections={a:'a',cs:'cs'};
  const original=sid=>Array.from({length:203},(_,i)=>({id:i+1,from:i%2?'ai':'human',kind:i%2?'reply':'user',text:i===0?'合成原文 <img src=x onerror=alert(1)>':`${sid} 原文 ${i+1}`,ts:'2026-10-29T23:00:00Z',meta:{api_session:sid,...(i===0?{attachments:[{url:'https://private.invalid/image.png'}]}:{})}}));
  const replies=new Map();const emit=data=>{for(const res of streams)res.write(`data: ${JSON.stringify(data)}\n\n`);};
  server.removeAllListeners('request');server.on('request',async(req,res)=>{
    const u=new URL(req.url,'http://local.invalid');if(!u.pathname.startsWith('/relay/'))return serve(req,res);requests.push({path:u.pathname,method:req.method,search:u.search});
    const json=(v,status=200)=>res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'private, no-store'}).end(JSON.stringify(v));
    if(req.headers.authorization!=='Bearer source-history-key'&&u.searchParams.get('token')!=='source-history-key')return json({error:'unauthorized'},401);
    const p=u.pathname.slice(6),sessions=all.filter(s=>!deleted||!['a','alt'].includes(s.id));
    if(p==='/app/provider/capabilities')return json({contract_version:1,web_sessions:{provider_immutable:true,providers:{api:{message_versions:true},codex:{message_versions:true}}}});
    if(p==='/app/sessions')return json({sessions,active_session:'b',legacy_available:false});
    if(p==='/app/conversation-versions')return json({ok:true,versions:edges.filter(e=>!deleted||e.root_id!=='a'),selections:Object.entries(selections).filter(([root])=>!deleted||root!=='a').map(([root_id,version_id])=>({root_id,version_id}))});
    if(p.endsWith('/version-selection')){const chunks=[];for await(const c of req)chunks.push(c);const body=JSON.parse(Buffer.concat(chunks).toString()),sid=decodeURIComponent(p.split('/')[3]);selections[sid]=body.version_id;return json({ok:true,root_id:sid,version_id:body.version_id});}
    if(p.endsWith('/continuation/links')){const sid=decodeURIComponent(p.split('/')[3]);return json({ok:true,contract_version:1,api_session:sid,supported:true,partial:false,relations:links.filter(l=>(l.source_id===sid||l.target_id===sid)&&(!deleted||l.source_id!=='a')).map(l=>({...l,source_version_id:missing?null:l.source_version_id,...(changed?{created_at:'2026-10-30T01:00:00Z'}:{})}))});}
    if(p==='/app/history'){
      const sid=u.searchParams.get('session_id'),since=Number(u.searchParams.get('since')),limit=Number(u.searchParams.get('limit'));
      const data={messages:(['alt','cv'].includes(sid)?original(sid):[{id:1,from:'human',kind:'user',text:'后续窗原消息 '+sid,ts:'2026-10-30T00:01:00Z',meta:{api_session:sid}},...(replies.has(sid)?[replies.get(sid)]:[])]).filter(m=>m.id>since).slice(0,limit)};
      if(limit===101){if(fail)return json({error:'unavailable'},503);if(corrupt&&data.messages.length)data.messages.at(-1).meta.api_session='foreign';if(delay){heldResponse=()=>json(data);heldResolve();return;}}
      return json(data);
    }
    if(p==='/app/stream'){res.writeHead(200,{'Content-Type':'text/event-stream'});res.write(': ready\n\n');streams.add(res);req.on('close',()=>streams.delete(res));return;}
    if(p==='/app/provider/api/config')return json({url:'https://synthetic.invalid/v1',model:'synthetic',has_key:true});
    if(p==='/provider/status')return json({connected:false});if(p==='/provider/models')return json({models:[]});if(p==='/app/brain')return json({target:'loop'});return json({error:'unsupported'},404);
  });
  await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin=`http://127.0.0.1:${server.address().port}`;let browser;
  try{
    browser=await engine.launch({headless:true});const context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'});
    await context.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():(unexpected.push(route.request().url()),route.abort()));
    await context.addInitScript(apiBase=>window.GUITING_CONFIG={apiBase},origin+'/relay');const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));
    await page.goto(origin+'/design-preview/?page=chat');await page.evaluate(base=>GuitingLogin.remember(base,'source-history-key'),origin+'/relay');await page.reload();await page.waitForFunction(()=>document.querySelector('#live-toolbar').dataset.status==='online');
    const menu=async()=>{await page.locator('#chat-more').click();await page.locator('#session-continuation-links').click();await page.getByRole('button',{name:'在本窗回看原文',exact:true}).waitFor();};
    const preview=async()=>{await menu();await page.getByRole('button',{name:'在本窗回看原文',exact:true}).click();await page.locator('#continuation-links-dialog').waitFor({state:'hidden'});await page.waitForFunction(()=>!document.querySelector('#continuation-history-messages').getAttribute('aria-busy')||document.querySelector('#continuation-history-messages').getAttribute('aria-busy')==='false');};
    for(const [sid,version,mode]of [['b','alt','api'],['ct','cv','codex']]){
      if(sid==='ct'){await page.locator('#chat-back').click();await page.locator('#conversation-list [data-session-id="ct"]').click();}
      await page.locator('#message-input').fill(mode+' 当前窗草稿');await preview();await page.getByText('第 1 页 · 100 条 · 后面还有原文',{exact:true}).waitFor();
      assert.match(await page.locator('#chat-name').textContent(),/后续窗/);assert.equal(await page.locator('#message-input').inputValue(),mode+' 当前窗草稿');assert.equal(await page.locator('#messages [data-message-id="1"]').count(),1);
      assert.equal(await page.locator('#continuation-history-messages article').count(),100);assert.equal(await page.locator('#continuation-history-messages img, #continuation-history-messages script, #continuation-history-messages a').count(),0);assert.match(await page.locator('#continuation-history-messages').textContent(),/<img src=x/);
      fs.mkdirSync(path.join(__dirname,'../test-artifacts'),{recursive:true});await page.screenshot({path:path.join(__dirname,`../test-artifacts/home-continuation-history-${mode}-${engine.name()}.png`)});
      await page.locator('#continuation-history-next').click();await page.getByText('第 2 页 · 100 条 · 后面还有原文',{exact:true}).waitFor();assert.equal(await page.locator('#continuation-history-messages article').first().getAttribute('data-source-message-id'),'101');
      const stream='history-stream-'+sid;emit({type:'reply_delta',api_session:sid,stream_id:stream,text:'合成当前窗流式回复',ts:'2026-10-30T00:02:00Z'});await page.locator('#messages').getByText('合成当前窗流式回复',{exact:true}).waitFor();
      assert.equal(await page.locator('#continuation-history-messages').getByText('合成当前窗流式回复',{exact:true}).count(),0);await page.locator('#message-input').fill(mode+' 回看中继续写的草稿');
      await page.locator('#continuation-history-next').click();await page.getByText('第 3 页 · 3 条 · 已读至当前末尾',{exact:true}).waitFor();assert.equal(await page.locator('#continuation-history-next').isDisabled(),true);
      await page.locator('#continuation-history-previous').click();await page.getByText('第 2 页 · 100 条 · 后面还有原文',{exact:true}).waitFor();assert.equal(await page.locator('#message-input').inputValue(),mode+' 回看中继续写的草稿');
      const done={id:500,from:'ai',kind:'reply',text:'合成当前窗流式回复已完成',ts:'2026-10-30T00:02:00Z',meta:{api_session:sid,stream_id:stream}};replies.set(sid,done);emit(done);await page.locator('#messages').getByText(done.text,{exact:true}).waitFor();
      await page.screenshot({path:path.join(__dirname,`../test-artifacts/home-continuation-history-stream-${mode}-${engine.name()}.png`)});
      await page.locator('#continuation-history-jump').click();await page.locator('#continuation-history-panel').waitFor({state:'hidden'});await page.locator('#messages').getByText(version+' 原文 203',{exact:true}).waitFor();
      await page.locator('#chat-back').click();await page.locator(`#conversation-list [data-session-id="${sid}"]`).click();assert.equal(await page.locator('#message-input').inputValue(),mode+' 回看中继续写的草稿');
      await page.reload();await page.waitForFunction(()=>document.querySelector('#live-toolbar').dataset.status==='online');assert.equal(await page.locator('#continuation-history-panel').isHidden(),true);assert.equal(await page.locator('#message-input').inputValue(),mode+' 回看中继续写的草稿');
    }
    missing=true;await menu();assert.equal(await page.getByRole('button',{name:'在本窗回看原文',exact:true}).isDisabled(),true);await page.getByRole('button',{name:'关闭续窗关系',exact:true}).click();missing=false;
    corrupt=true;await preview();await page.getByText('原文暂不可用，当前草稿和发送对象保持不变。请重试核对。',{exact:true}).waitFor();assert.equal(await page.locator('#continuation-history-messages article').count(),0);corrupt=false;
    await page.locator('#continuation-history-retry').click();await page.getByText('第 1 页 · 100 条 · 后面还有原文',{exact:true}).waitFor();fail=true;await page.locator('#continuation-history-next').click();await page.getByText('原文暂不可用，当前草稿和发送对象保持不变。请重试核对。',{exact:true}).waitFor();assert.equal(await page.locator('#continuation-history-messages').textContent(),'');fail=false;
    await page.locator('#continuation-history-retry').click();await page.getByText('第 1 页 · 100 条 · 后面还有原文',{exact:true}).waitFor();changed=true;await page.locator('#continuation-history-next').click();await page.getByText('原文暂不可用，当前草稿和发送对象保持不变。请重试核对。',{exact:true}).waitFor();changed=false;
    await page.locator('#continuation-history-close').click();await preview();await page.getByText('第 1 页 · 100 条 · 后面还有原文',{exact:true}).waitFor();
    for(const width of [320,390,1440]){await page.setViewportSize({width,height:900});assert.equal(await page.locator('#continuation-history-panel').evaluate(el=>el.scrollWidth<=el.clientWidth+1),true);}
    delay=true;const held=new Promise(r=>heldResolve=r);await page.locator('#continuation-history-next').click();await held;await page.locator('#continuation-history-close').click();const response=page.waitForResponse(r=>r.url().includes('limit=101'));heldResponse();heldResponse=null;await response;await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));assert.equal(await page.locator('#continuation-history-panel').isHidden(),true);assert.equal(await page.locator('#continuation-history-messages').textContent(),'');delay=false;
    await preview();await page.getByText('第 1 页 · 100 条 · 后面还有原文',{exact:true}).waitFor();await page.evaluate(()=>window.dispatchEvent(new Event('guiting:auth-change')));assert.equal(await page.locator('#continuation-history-panel').isHidden(),true);assert.equal(await page.locator('#continuation-history-source').textContent(),'');
    await page.locator('#chat-back').click();await page.locator('#conversation-list [data-session-id="b"]').click();await preview();await page.getByText('第 1 页 · 100 条 · 后面还有原文',{exact:true}).waitFor();deleted=true;await page.locator('#live-refresh').click();await page.locator('#continuation-history-panel').waitFor({state:'hidden'});assert.equal(await page.locator('#continuation-history-messages').textContent(),'');assert.equal(await page.locator('#message-input').inputValue(),'api 回看中继续写的草稿');
    assert.equal(requests.some(r=>r.method!=='GET'&&!r.path.endsWith('/version-selection')),false,'source history cannot send, create or stop a generation');assert.deepEqual(errors,[]);assert.deepEqual(unexpected,[]);
  }finally{heldResponse?.();await browser?.close();for(const res of streams)res.end();server.closeAllConnections();await new Promise(r=>server.close(r));}
});
