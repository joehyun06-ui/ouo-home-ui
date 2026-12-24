// Isolated PWA, no external services. Exercise the signed-in chat and actual composer.
const {test}=require('node:test'), assert=require('node:assert/strict');
const {chromium,webkit}=require('playwright');
const {chooseChatTool,chooseMessageAction}=require('./chat-controls.browser.cjs');
const {createPreview}=require('../scripts/provider-settings-preview.cjs');
for(const engine of [chromium,webkit])test('handoff · '+engine.name(),{timeout:160000},async()=>{
  const serve=createPreview({fixture:false}).listeners('request')[0];
  const server=require('node:http').createServer((req,res)=>{
    if(new URL(req.url,'http://localhost').pathname!=='/relay/app/stream')return serve(req,res);
    res.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-cache'});
    res.write('retry: 3000\n: connected\n\n');
  });
  await new Promise(ok=>server.listen(0,'127.0.0.1',ok));
  const root='http://127.0.0.1:'+server.address().port;
  const messages=[{id:2,from:'ai',kind:'reply',text:'合成回复：先画庭院',ts:new Date().toISOString(),meta:{api_session:'a',source:'api_generation',finish_reason:'completed'}}];
  const errors=[],posts=[],sent=[];
  const session={id:'a',title:'庭院方案 · 第二页',provider:engine===webkit?'codex':'api',delete_allowed:engine!==webkit};
  const v={ok:true,here:false,other:false,eligible:true,revision:0,share:false,receive:false};
  const receipt='b'.repeat(32),expires_at=new Date(Date.now()+86400000).toISOString();
  let browser,page;
  try{
    browser=await engine.launch({headless:true});
    const ctx=await browser.newContext({viewport:engine===webkit?{width:390,height:844}:{width:320,height:667},hasTouch:true,serviceWorkers:'block'});
    await ctx.route('**/*',async route=>{
      const req=route.request(),url=new URL(req.url());
      if(url.origin!==root)return route.abort();
      if(!url.pathname.startsWith('/relay/'))return route.continue();
      const path=url.pathname.slice(6),json=data=>route.fulfill({json:data});
      if(path==='/app/stream')return route.continue();
      if(path==='/app/provider/capabilities')return json({contract_version:1,web_sessions:{provider_immutable:true,providers:{api:{create:true},codex:{create:true,text_only:true}}}});
      if(path==='/app/provider/api/config')return json({url:'https://fixture.invalid/v1',model:'fixture',has_key:true});
      if(path==='/app/conversation-versions')return json({ok:true,versions:[],selections:[]});
      if(path==='/app/sessions')return json({sessions:[session],active_session:'a',legacy_available:false,legacy_delete_allowed:false});
      if(path==='/app/history')return json({messages:messages.filter(m=>m.id>Number(url.searchParams.get('since')))});
      if(path==='/app/handoff'){
        const q=req.postDataJSON();
        assert.equal(req.headers().authorization,'Bearer browser-fixture-secret');
        assert.equal(q.session,'a');posts.push(q);
        if(q.op!=='state')assert.equal(q.revision,v.revision++);
        if(q.op==='configure')Object.assign(v,{here:true,receive:q.receive,share:q.share});
        if(q.op==='publish')v.outgoing={summary:q.summary,expires_at};
        if(q.op==='revoke')v.outgoing=null;
        if(q.op==='pause')Object.assign(v,{here:false,receive:false,share:false,incoming:null,outgoing:null});
        return json(v);
      }
      if(path==='/app/send'){
        const q=req.postDataJSON();sent.push(q);
        messages.push({id:3,from:'human',kind:'user',text:q.text,ts:new Date().toISOString(),meta:{api_session:'a'}});
        v.delivery='provided';return json({id:3});
      }
      return route.fulfill({status:404,json:{error:'not_found'}});
    });
    await ctx.addInitScript(apiBase=>{window.GUITING_CONFIG={apiBase};},root+'/relay');
    page=await ctx.newPage();const p=page;
    p.setDefaultTimeout(18000);
    p.on('pageerror',e=>errors.push(e.message));p.on('dialog',d=>d.accept());
    const click=sel=>p.locator(sel).click(),panel=p.locator('#handoff-dialog');
    const button=name=>panel.getByRole('button',{name,exact:true});
    const open=async()=>{await click('#chat-more');await click('#session-handoff');};
    const fit=async name=>{
      assert.ok(await panel.evaluate(d=>d.scrollWidth<=d.clientWidth+1&&d.getBoundingClientRect().right<=innerWidth+1));
      if(process.env.GT_HANDOFF_SHOTS)await p.screenshot({path:process.env.GT_HANDOFF_SHOTS+'/'+engine.name()+'-'+name+'.png'});
    };
    await p.goto(root+'/design-preview/?page=chat',{timeout:40000});
    await chooseChatTool(p,'#model-button');
    await p.locator('#relay-secret').fill('browser-fixture-secret');await click('#live-connect');
    const msg=p.locator('#messages .message').filter({hasText:'先画庭院'});
    await msg.waitFor();await p.waitForFunction(()=>document.querySelector('#live-toolbar').dataset.status==='online');
    assert.equal(posts.length,0);
    await open();await panel.getByText('接收官端便签',{exact:true}).waitFor();
    await fit('empty');
    assert.equal(await panel.locator('input:checked').count(),0);
    await panel.getByText('接收官端便签',{exact:true}).click();
    await panel.getByText('允许官端读取我发送的便签',{exact:true}).click();
    await button('在本窗开启').click();await button('确认带到官端').waitFor();
    await click('#handoff-close');
    await chooseMessageAction(msg,'带到官端');
    await button('摘取回复开头').click();
    const area=panel.getByLabel('给官端的摘要',{exact:true});
    assert.equal(await area.inputValue(),messages[0].text);
    await area.fill('仅发送这段');await button('确认带到官端').click();
    await panel.getByText('仅发送这段',{exact:true}).first().waitFor();
    const post=posts.find(x=>x.op==='publish');assert.equal(post.summary,'仅发送这段');assert.equal(post.reply_id,2);
    await button('撤回').click();await panel.getByText('已撤回这条便签。').waitFor();
    v.incoming={summary:'<img src=x onerror=alert(1)> 外来引用',receipt,expires_at};v.revision++;
    await click('#handoff-refresh');await button('带着便签发送').waitFor();await fit('incoming');
    assert.equal(await panel.locator('img').count(),0);
    const rev=v.revision;
    await panel.getByLabel('接着聊',{exact:true}).fill('下一步呢？');
    await button('带着便签发送').click();
    await panel.waitFor({state:'hidden'});
    assert.equal(sent.length,1);assert.deepEqual(sent[0].handoff,{receipt,revision:rev});
    assert.equal(sent[0].text,'下一步呢？');assert.ok(!JSON.stringify(sent).includes('外来引用'));
    await open();await button('暂停并撤回全部').click();await panel.getByText('已暂停，两边的便签都已撤回。').waitFor();
    await click('#handoff-close');
    assert.equal(await panel.textContent().then(t=>t.includes('外来引用')),false);
    assert.deepEqual(errors,[]);
  }catch(e){
    if(page)console.log((await page.locator('#handoff-dialog').innerText().catch(()=>'' )).slice(0,250),errors,posts.map(p=>p.op));
    throw e;
  }finally{await browser?.close();server.closeAllConnections();server.close();}
});
