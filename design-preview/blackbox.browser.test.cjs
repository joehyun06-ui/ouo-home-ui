// Isolated PWA, no external services. Exercise the signed-in chat and actual composer.
const {test}=require('node:test'), assert=require('node:assert/strict');
const {chromium,webkit}=require('playwright');
const {chooseChatTool}=require('./chat-controls.browser.cjs');
const {createPreview}=require('../scripts/provider-settings-preview.cjs');
for(const engine of [chromium,webkit])test('blackbox · '+engine.name(),{timeout:160000},async()=>{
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
  const v={ok:true,enabled:false,revision:0,remaining_ms:0};
  const why='迟到的白纸船';
  const tone={mood:'慵懒',desire:82,restraint:94,focus:'靠近',afterglow:true,baseline:false};
  let delay=0,toneDelay=0;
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
      if(path==='/app/blackbox'){
        const q=req.postDataJSON();
        assert.equal(req.headers().authorization,'Bearer browser-fixture-secret');
        assert.equal(q.session,'a');posts.push(q);
        if(q.op==='tone'){
          assert.deepEqual(q,{op:'tone',session:'a'});
          assert.ok(v.enabled);
          if(toneDelay)await new Promise(ok=>setTimeout(ok,toneDelay));
          return json({ok:true,tone});
        }
        if(q.op!=='state')assert.equal(q.revision,v.revision++);
        if(q.op==='enable')v.enabled=true;
        if(q.op==='disable')v.enabled=false;
        if(q.op!=='state'){delete v.items;v.remaining_ms=0;}
        const data={...v};
        if(delay)await new Promise(ok=>setTimeout(ok,delay));
        return json(data);
      }
      if(path==='/app/send'){sent.push(req.postDataJSON());return json({id:3});}
      return route.fulfill({status:404,json:{error:'not_found'}});
    });
    await ctx.addInitScript(apiBase=>{window.GUITING_CONFIG={apiBase};},root+'/relay');
    page=await ctx.newPage();const p=page;
    p.setDefaultTimeout(18000);
    p.on('pageerror',e=>errors.push(e.message));p.on('dialog',d=>d.accept());
    const click=sel=>p.locator(sel).click(),panel=p.locator('#blackbox-dialog');
    const button=name=>panel.getByRole('button',{name,exact:true});
    const open=async()=>{await click('#chat-more');await click('#session-blackbox');};
    const fit=async name=>{
      assert.ok(await panel.evaluate(d=>d.scrollWidth<=d.clientWidth+1&&d.getBoundingClientRect().right<=innerWidth+1));
      if(process.env.GT_BLACKBOX_SHOTS)await p.screenshot({path:process.env.GT_BLACKBOX_SHOTS+'/'+engine.name()+'-'+name+'.png'});
    };
    await p.goto(root+'/design-preview/?page=chat',{timeout:40000});
    await chooseChatTool(p,'#model-button');
    await p.locator('#relay-secret').fill('browser-fixture-secret');await click('#live-connect');
    const msg=p.locator('#messages .message').filter({hasText:'先画庭院'});
    await msg.waitFor();await p.waitForFunction(()=>document.querySelector('#live-toolbar').dataset.status==='online');
    assert.equal(posts.length,0);
    await open();await button('在本窗口开启').waitFor();await fit('off');
    const toggle=button('此刻的我'),details=panel.locator('#blackbox-readings');
    assert.equal(await toggle.isVisible(),false);
    await button('在本窗口开启').click();await button('放进输入框').waitFor();await fit('closed');
    assert.equal(await toggle.getAttribute('aria-expanded'),'false');
    assert.equal(posts.some(x=>x.op==='tone'),false);
    await toggle.click();await details.getByText('慵懒').waitFor();await fit('summary');
    assert.deepEqual(await details.locator('strong').allTextContents(),['慵懒','82','94','想靠近你','仍在']);
    assert.deepEqual(await details.locator('i').evaluateAll(nodes=>nodes.map(n=>n.style.width)),['82%','94%']);
    assert.equal(await toggle.getAttribute('aria-expanded'),'true');
    assert.ok(!(await panel.textContent()).includes(why));
    assert.ok(!await p.evaluate(()=>JSON.stringify([localStorage,sessionStorage]).includes('慵懒')));
    assert.equal(sent.length,0);
    await toggle.click();assert.equal(await details.textContent(),'');
    toneDelay=800;
    await toggle.click();await toggle.click();await p.waitForTimeout(900);
    assert.equal(await details.textContent(),'');
    toneDelay=0;
    tone.baseline=true;tone.mood='平静';tone.desire=35;tone.restraint=55;tone.focus='无';tone.afterglow=false;
    await toggle.click();await details.getByText(/初始值/).waitFor();await fit('initial');
    await button('放进输入框').click();await panel.waitFor({state:'hidden'});
    assert.equal(await details.textContent(),'');
    const field=p.locator('#message-input');
    const draft=await field.inputValue();
    assert.ok(draft.includes('黑箱'));
    await field.fill('保留的草稿');
    await open();await toggle.waitFor();assert.equal(await toggle.getAttribute('aria-expanded'),'false');
    await button('放进输入框').click();
    await panel.getByText(/请先处理输入框/).waitFor();
    assert.equal(await field.inputValue(),'保留的草稿');
    assert.equal(sent.length,0);await click('#blackbox-dismiss');
    const grant=(ttl=30000)=>{
      v.revision++;v.remaining_ms=ttl;
      v.items=[{kind:'思念',level:'轻',created:Date.now()/1000,reason:why,relief:'听你说已经收到',easing:true},
        {kind:'思念',level:'中',created:Date.now()/1000,reason:'冬日散步时撑过的那把伞',relief:'',easing:false}];
    };
    grant();await open();await button('提前结束查看').waitFor();
    assert.equal(await panel.locator('li').count(),2);
    await fit('open');
    await toggle.click();await details.getByText('平静').waitFor();
    assert.ok(!(await details.textContent()).includes(why));
    assert.equal(await panel.locator('li').count(),2);
    await fit('together');
    assert.ok(!await p.evaluate(str=>JSON.stringify([localStorage,sessionStorage]).includes(str),why));
    await button('提前结束查看').click();await button('放进输入框').waitFor();
    assert.ok(!(await panel.textContent()).includes(why));
    grant(1700);await button('刷新').click();await panel.getByText(why,{exact:true}).waitFor();
    await panel.getByText('查看时间已结束。').waitFor();
    assert.ok(!(await panel.textContent()).includes(why));
    assert.ok(await details.getByText('平静').isVisible());
    grant();await button('刷新状态').click();await button('提前结束查看').waitFor();
    await button('清空黑箱').click();assert.ok(!(await panel.textContent()).includes(why));
    await button('确认清空').click();await button('暂停').click();
    await button('在本窗口开启').waitFor();await click('#blackbox-dismiss');
    grant();v.enabled=true;delay=1200;
    await open();await p.evaluate(()=>window.dispatchEvent(new Event('pagehide')));
    await p.waitForTimeout(1400);
    assert.equal(await panel.isVisible(),false);
    assert.ok(!(await panel.textContent()).includes(why));
    assert.equal(sent.length,0);
    assert.deepEqual(errors,[]);
  }catch(e){
    if(page)console.log((await page.locator('#blackbox-dialog').innerText().catch(()=>'' )).slice(0,250),errors,posts.map(p=>p.op));
    throw e;
  }finally{await browser?.close();server.closeAllConnections();server.close();}
});
