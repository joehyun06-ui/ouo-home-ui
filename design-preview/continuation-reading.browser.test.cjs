const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {chromium,webkit}=require('playwright'),{createPreview}=require('../scripts/provider-settings-preview.cjs');
for(const engine of [chromium,webkit])test(`manual continuation preserves opted-in reading and current-stream ownership in ${engine.name()}`,{timeout:120000},async()=>{
  const server=createPreview({fixture:false}),serve=server.listeners('request')[0],streams=new Set(),calls=[],errors=[],unexpected=[],created=new Map(),links=[],data=new Map();
  const sessions=[],versions=[];for(const mode of ['api','codex']){
    sessions.push({id:mode+'-a',title:'合成 '+mode+' 旧窗',provider:mode},{id:mode+'-v',title:'合成 '+mode+' 原版本',provider:mode},{id:mode+'-b',title:'合成 '+mode+' 当前窗',provider:mode});
    versions.push({root_id:mode+'-a',version_id:mode+'-v',parent_id:mode+'-a',mode:'regenerate',point_key:1,prompt_key:1,message_id:1});
    links.push({source_id:mode+'-a',source_version_id:mode+'-v',target_id:mode+'-b',provider:mode,created_at:'2026-11-01T00:00:00Z'});
    data.set(mode+'-v',Array.from({length:603},(_,i)=>({id:i+1,from:i%2?'ai':'human',kind:i%2?'reply':'user',text:'合成 '+mode+' 原版本 '+(i+1),ts:'2026-11-01T00:00:00Z',meta:{api_session:mode+'-v'}})));
    data.set(mode+'-b',[{id:1,from:'ai',kind:'reply',text:'当前窗已有回复 '+mode,ts:'2026-11-02T00:00:00Z',meta:{api_session:mode+'-b'}}]);
  }
  let factory=0,lost=false,missing=false,hold=false,release,started;
  const emit=value=>{for(const res of streams)res.write('data: '+JSON.stringify(value)+'\n\n');};
  server.removeAllListeners('request');server.on('request',async(req,res)=>{
    const u=new URL(req.url,'http://local.invalid');if(!u.pathname.startsWith('/relay/'))return serve(req,res);const p=u.pathname.slice(6);calls.push({path:p,method:req.method});
    const json=(value,status=200)=>res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'private, no-store'}).end(JSON.stringify(value));
    if(req.headers.authorization!=='Bearer synthetic-reading-key'&&u.searchParams.get('token')!=='synthetic-reading-key')return json({error:'unauthorized'},401);
    if(p==='/app/provider/capabilities')return json({contract_version:1,web_sessions:{provider_immutable:true,providers:{api:{create:true,message_versions:true},codex:{create:true,message_versions:true}}}});
    if(p==='/app/sessions')return json({sessions,active_session:'api-b',legacy_available:false});
    if(p==='/app/conversation-versions')return json({ok:true,versions,selections:['api','codex'].map(mode=>({root_id:mode+'-a',version_id:mode+'-a'}))});
    if(p==='/app/history'){const id=u.searchParams.get('session_id'),since=Number(u.searchParams.get('since')),limit=Number(u.searchParams.get('limit'));if(hold&&limit===101&&since>0){hold=false;await new Promise(resolve=>{release=resolve;started();});}return json({messages:(data.get(id)||[]).filter(m=>m.id>since).slice(0,limit)});}
    if(p==='/app/stream'){res.writeHead(200,{'Content-Type':'text/event-stream'});res.write(': ready\n\n');streams.add(res);req.on('close',()=>streams.delete(res));return;}
    if(p.endsWith('/continuation/links')){const sid=decodeURIComponent(p.split('/')[3]);return json({ok:true,contract_version:1,api_session:sid,supported:true,partial:false,relations:links.filter(e=>e.source_id===sid||e.target_id===sid).map(e=>({...e,source_version_id:missing?null:e.source_version_id}))});}
    if(p.endsWith('/continuation/reconcile')){const sid=decodeURIComponent(p.split('/')[3]);return json({ok:true,contract_version:1,api_session:sid,registered:true,created:created.get(sid)});}
    if(p.endsWith('/continuation')){
      const sid=decodeURIComponent(p.split('/')[3]);if(req.method==='GET')return json({ok:true,contract_version:1,api_session:sid,text:'合成续窗包',partial:false,sources:[],created_at:'2026-11-02T00:00:00Z',registration:{supported:true,source_version_id:sid}});
      const chunks=[];for await(const chunk of req)chunks.push(chunk);const body=JSON.parse(Buffer.concat(chunks).toString());assert.deepEqual(Object.keys(body).sort(),['request_id','source_version_id','text']);factory++;
      const provider=sessions.find(s=>s.id===sid).provider,target={id:provider+'-continuation-'+body.request_id.replaceAll('-',''),title:'合成 '+provider+' 接续窗',provider};sessions.push(target);created.set(sid,target);data.set(target.id,[]);links.push({source_id:sid,source_version_id:sid,target_id:target.id,provider,created_at:'2026-11-02T00:00:00Z'});
      if(lost){lost=false;return json({error:'synthetic_lost_creation_ack'},504);}return json({ok:true,contract_version:1,api_session:sid,registered:true,created:target});
    }
    if(p==='/app/provider/api/config')return json({url:'https://synthetic.invalid/v1',model:'synthetic',has_key:true});if(p==='/provider/status')return json({connected:false});if(p==='/provider/models')return json({models:[]});if(p==='/app/brain')return json({target:'loop'});return json({error:'unsupported'},404);
  });
  await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+server.address().port;let browser;
  try{
    browser=await engine.launch({headless:true});const context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'});await context.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():(unexpected.push(r.request().url()),r.abort()));await context.addInitScript(apiBase=>window.GUITING_CONFIG={apiBase},origin+'/relay');const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));await page.goto(origin+'/design-preview/?page=chat');await page.evaluate(base=>GuitingLogin.remember(base,'synthetic-reading-key'),origin+'/relay');await page.reload();await page.waitForFunction(()=>document.querySelector('#live-toolbar').dataset.status==='online');
    const open=async()=>{await page.locator('#chat-more').click();await page.locator('#session-continuation').click();await page.waitForFunction(()=>!document.querySelector('#continuation-create').disabled);};
    fs.mkdirSync(path.join(__dirname,'../test-artifacts'),{recursive:true});
    for(const mode of ['api','codex']){
      if(mode==='codex'){await page.locator('#chat-back').click();await page.locator('#conversation-list [data-session-id="codex-b"]').click();}
      await page.locator('#message-input').fill(mode+' 原窗普通草稿');await open();assert.equal(await page.locator('#continuation-keep-reading').isChecked(),false);await page.locator('#continuation-keep-reading').check();await page.waitForFunction(()=>!document.querySelector('#continuation-keep-reading').disabled);await page.locator('#continuation-close').click();
      await page.waitForFunction(()=>document.querySelector('#continuation-history-status').textContent.startsWith('连续阅读'));assert.equal(await page.locator('#continuation-history-messages article').count(),100);assert.equal(await page.locator('#messages [data-message-id="1"]').count(),1);assert.equal(await page.locator('#continuation-history-messages [data-source-message-id="1"]').count(),1);
      const focusRow=async id=>page.locator(`#continuation-history-messages [data-source-message-id="${id}"]`).evaluate(row=>{const scroller=document.getElementById('message-scroll');scroller.scrollTop+=row.getBoundingClientRect().top-scroller.getBoundingClientRect().top-80;});
      const rowTop=async id=>page.locator(`#continuation-history-messages [data-source-message-id="${id}"]`).evaluate(row=>row.getBoundingClientRect().top);
      for(let pageIndex=1;pageIndex<=6;pageIndex++){
        const id=(pageIndex-1)*100+40;await focusRow(id);
        // Use the panel's real action without Playwright scrolling to its footer.
        // Scroll again while a delayed response is pending; the later position wins.
        hold=true;const pending=new Promise(resolve=>started=resolve);
        await page.locator('#continuation-history-next').evaluate(button=>button.click());await pending;
        await focusRow(id+1);const beforeTop=await rowTop(id+1);release();
        await page.waitForFunction(index=>document.querySelector('#continuation-history-status').textContent.includes(`～${index+1} 页`)&&document.querySelector('#continuation-history-messages').getAttribute('aria-busy')==='false',pageIndex);
        await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
        assert.ok(Math.abs(await rowTop(id+1)-beforeTop)<2,`page ${pageIndex+1} retains the visible row after async expansion`);
        assert.equal(await page.locator('#continuation-history-messages article').count(),Math.min((pageIndex+1)*100,603)-(Math.max(0,pageIndex-4)*100));
      }
      assert.match(await page.locator('#continuation-history-status').textContent(),/更早页已收起/);
      assert.equal(await page.locator('#continuation-history-messages article').first().getAttribute('data-source-message-id'),'201');
      assert.equal(await page.locator('#continuation-history-next').isDisabled(),true);
      assert.equal(await page.locator('#message-input').inputValue(),mode+' 原窗普通草稿');
      await page.locator('#continuation-reading-bar').scrollIntoViewIfNeeded();await page.screenshot({path:path.join(__dirname,`../test-artifacts/home-continuation-reading-expanded-${mode}-${engine.name()}.png`)});
      const stream='reading-'+mode;emit({type:'reply_delta',api_session:mode+'-b',stream_id:stream,text:'合成正在生成的回复 '+mode,ts:'2026-11-02T00:00:00Z'});await page.locator('#messages').getByText('合成正在生成的回复 '+mode,{exact:true}).waitFor();await open();await page.locator('#continuation-text').fill(mode+' 接续草稿');const before=factory;await page.locator('#continuation-create').click();await page.waitForFunction(()=>document.querySelector('#continuation-feedback').textContent.includes('请等本窗回复'));assert.equal(factory,before);assert.equal(await page.locator('#continuation-reconcile').isVisible(),false);
      const reply={id:2,from:'ai',kind:'reply',text:'合成当前窗已完成回复 '+mode,ts:'2026-11-02T00:00:01Z',meta:{api_session:mode+'-b',stream_id:stream}};data.get(mode+'-b').push(reply);emit(reply);await page.locator('#messages').getByText(reply.text,{exact:true}).waitFor();
      lost=mode==='codex';await page.locator('#continuation-create').click();if(mode==='codex'){await page.locator('#continuation-reconcile').waitFor({state:'visible'});assert.equal(await page.locator('#continuation-keep-reading').isDisabled(),true);await page.reload();await page.waitForFunction(()=>document.querySelector('#live-toolbar').dataset.status==='online');await page.locator('#chat-more').click();await page.locator('#session-continuation').click();await page.locator('#continuation-reconcile').waitFor({state:'visible'});assert.equal(await page.locator('#continuation-keep-reading').isChecked(),true);await page.locator('#continuation-reconcile').click();}
      await page.locator('#continuation-dialog').waitFor({state:'hidden'});await page.waitForFunction(()=>document.querySelector('#continuation-history-status').textContent.startsWith('连续阅读')&&document.querySelectorAll('#continuation-history-messages article').length===2);assert.equal(factory,before+1);assert.equal(await page.locator('#message-input').inputValue(),mode+' 接续草稿');assert.match(await page.locator('#chat-name').textContent(),/接续窗/);
      await page.locator('#continuation-reading-bar').scrollIntoViewIfNeeded();await page.screenshot({path:path.join(__dirname,`../test-artifacts/home-continuation-reading-inherited-${mode}-${engine.name()}.png`)});
      await page.reload();await page.waitForFunction(()=>document.querySelector('#live-toolbar').dataset.status==='online');await page.waitForFunction(()=>document.querySelector('#continuation-history-status').textContent.startsWith('连续阅读'));assert.equal(await page.locator('#message-input').inputValue(),mode+' 接续草稿');await page.locator('#continuation-history-earlier').click();await page.waitForFunction(()=>document.querySelector('#continuation-history-source').textContent.startsWith('第 2 级来源')&&document.querySelector('#continuation-history-status').textContent.startsWith('连续阅读')&&document.querySelectorAll('#continuation-history-messages article').length===100);assert.equal(await page.locator('#continuation-history-messages article').count(),100);
      missing=true;await page.locator('#continuation-reading-retry').click();await page.waitForFunction(()=>document.querySelector('#continuation-reading-note').textContent.includes('暂不可用'));assert.equal(await page.locator('#continuation-history-panel').isHidden(),true);assert.equal(await page.locator('#continuation-history-messages').textContent(),'');missing=false;await page.locator('#continuation-reading-retry').click();await page.waitForFunction(()=>document.querySelector('#continuation-history-status').textContent.startsWith('连续阅读'));
      await page.locator('#continuation-reading-stop').click();await page.locator('#continuation-reading-bar').waitFor({state:'hidden'});await page.reload();await page.waitForFunction(()=>document.querySelector('#live-toolbar').dataset.status==='online');assert.equal(await page.locator('#continuation-reading-bar').isHidden(),true);assert.equal(await page.locator('#continuation-history-panel').isHidden(),true);
    }
    assert.equal(factory,2);assert.equal(calls.filter(r=>r.method==='POST'&&r.path.endsWith('/continuation/reconcile')).length,1);assert.equal(calls.some(r=>r.path==='/app/send'||r.method==='PATCH'),false);assert.deepEqual(errors,[]);assert.deepEqual(unexpected,[]);
  }finally{await browser?.close();for(const res of streams)res.end();server.closeAllConnections();await new Promise(r=>server.close(r));}
});

