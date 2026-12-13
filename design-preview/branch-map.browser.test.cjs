const {test}=require('node:test');
const assert=require('node:assert/strict');
const {chromium,webkit}=require('playwright');
const {createPreview}=require('../scripts/provider-settings-preview.cjs');

for(const engine of [chromium,webkit])test('branch review, navigation and stale results in '+engine.name(),{timeout:90000},async()=>{
  const server=createPreview({fixture:false}),serve=server.listeners('request')[0],streams=new Set();
  const errors=[],writes=[],reads=[],external=[];
  const sessions=[{id:'root',title:'阅读计划'},{id:'alt',title:'阅读计划'},{id:'side',title:'雨天备选'}].map(s=>({...s,provider:'codex'}));
  const nodes=sessions.map(({id,title},i)=>({id,title,root_id:i===2?id:'root',kind:['main','regenerate','branch'][i],
    parent_id:i?'root':null,point:i?{role:'assistant',message_id:i===1?4:2}:null}));
  const edge={root_id:'root',version_id:'alt',parent_id:'root',mode:'regenerate',message_id:4,point_key:4,prompt_key:3};
  let selected='alt',scenario='ok',release,waiting;
  const delayed=new Promise(resolve=>{waiting=resolve;});
  const base={ok:true,contract_version:1,provider:'codex'};
  server.removeAllListeners('request');
  server.on('request',async(req,res)=>{
    const u=new URL(req.url,'http://fixture.invalid');
    if(!u.pathname.startsWith('/relay/'))return serve(req,res);
    const path=u.pathname.slice(6),sid=path.split('/')[3],source=path.split('/')[5];
    const json=(payload,status=200)=>res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'private, no-store'}).end(JSON.stringify(payload));
    if(req.headers.authorization!=='Bearer fixture-branch'&&u.searchParams.get('token')!=='fixture-branch')return json({},401);
    if(req.method==='GET')reads.push(path);
    if(path==='/app/provider/capabilities')return json({contract_version:1,web_sessions:{provider_immutable:true,providers:{api:{create:true,message_versions:true},codex:{create:true,message_versions:true}}}});
    if(path==='/app/sessions')return json({sessions,active_session:'root',legacy_available:false});
    if(path==='/app/conversation-versions')return json({ok:true,versions:[edge],selections:[{root_id:'root',version_id:selected}]});
    if(path==='/app/stream'){
      res.writeHead(200,{'Content-Type':'text/event-stream'});res.write(': ready\n\n');
      streams.add(res);req.on('close',()=>streams.delete(res));return;
    }
    if(path==='/app/history'){
      const session=u.searchParams.get('session_id'),since=Number(u.searchParams.get('since'));
      const rows=['读书会在哪里？','书店二楼。','周几见？','周六下午。'].map((text,i)=>({
        id:i+1,kind:i%2?'reply':'user',from:i%2?'ai':'human',text,ts:'2026-10-31T00:00:00Z',meta:{api_session:session}}));
      return json({messages:rows.filter(x=>x.id>since)});
    }
    if(path.endsWith('/context-budget'))return json({...base,api_session:sid,usage:{},context_tokens:512000,
      context_window:1000000,observed_at:new Date().toISOString(),stale:scenario==='stale'});
    if(path.endsWith('/branch-map'))return json({...base,api_session:sid,nodes,partial:false});
    if(path.includes('/branch-merge/')&&req.method==='GET'){
      if(scenario==='late')await new Promise(r=>{release=r;waiting();});
      const same=sid!=='side'&&source!=='side';
      return json({...base,target:nodes.find(n=>n.id===sid),source:nodes.find(n=>n.id===source),
        target_revision:2,source_revision:same?2:1,proof:'c'.repeat(64),
        current:scenario==='off'?null:{recent:'已有的事',project:'已读第一章',agreements:''},
        suggestions:same?null:{recent:'书店见',project:'读完第二章',agreements:''},
        excerpts:[{message_id:9,role:'user',text:'<img src=x>周六见',truncated:true}]});
    }
    if(req.method!=='GET'){
      const chunks=[];for await(const c of req)chunks.push(c);
      const body=JSON.parse(Buffer.concat(chunks).toString());
      if(path==='/app/sessions/root/version-selection'){selected=body.version_id;return json({ok:true,root_id:'root',version_id:selected});}
      writes.push({path,body});
      if(!path.includes('/branch-merge/'))return json({},405);
      if(scenario==='stale')return json({},409);
      if(scenario==='lost')return json({},504);
      return json({...base,source_id:source,target_id:sid,root_id:sid==='side'?'side':'root',proof:body.proof,revision:3,applied:Object.keys(body.entries).sort()});
    }
    if(path==='/app/provider/api/config')return json({url:'https://example.invalid',model:'fixture',has_key:true});
    if(path==='/provider/status')return json({connected:false});
    if(path==='/provider/models')return json({models:[]});
    if(path==='/app/brain')return json({target:'loop'});
    return json({},404);
  });
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const origin='http://127.0.0.1:'+server.address().port;
  let browser;
  try{
    browser=await engine.launch({headless:true});
    const ctx=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'});
    await ctx.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():(external.push(r.request().url()),r.abort()));
    await ctx.addInitScript(apiBase=>window.GUITING_CONFIG={apiBase},origin+'/relay');
    const page=await ctx.newPage(),$=selector=>page.locator(selector),body=$('#branch-body'),sheet=$('#branch-dialog');
    page.setDefaultTimeout(9000);
    page.on('pageerror',e=>errors.push(e.message));
    await page.goto(origin+'/design-preview/?page=chat');
    await page.evaluate(base=>GuitingLogin.remember(base,'fixture-branch'),origin+'/relay');
    await page.reload();await page.waitForFunction(()=>document.querySelector('#live-toolbar').dataset.status==='online');
    const open=async()=>{await $('#chat-more').click();await $('#session-branches').click();await $('.branch-here').waitFor();};
    const act=(name,parent=body)=>parent.getByRole('button',{name,exact:true}).click();
    const node=title=>$('.branch-row').filter({hasText:title});
    const merge=async()=>{await act('选择合并',node('独立分支'));await $('.branch-submit').waitFor();};
    const close=()=>sheet.getByRole('button',{name:'关闭分支与版本'}).click();
    const tick=k=>body.locator('input[name="'+k+'"]').check();
    const noOverflow=async()=>assert.equal(await sheet.evaluate(d=>d.scrollWidth<=d.clientWidth+1),true);
    await open();
    await $('.branch-meter').waitFor();
    assert.match(await $('.branch-here').textContent(),/回答版本.*当前位置/);
    assert.equal(await $('.branch-meter').getAttribute('value'),'512000');
    assert.ok(reads.includes('/app/sessions/alt/branch-map'));
    assert.ok(!reads.some(p=>p.includes('/branch-merge/')));
    assert.equal(writes.length,0);
    await noOverflow();
    await act('选择合并',node('主线').first());
    await body.getByText(/共用本窗状态/).waitFor();await act('返回分支');
    await merge();assert.ok(await $('.branch-submit').isDisabled());
    await act('交换方向');
    await $('.branch-route strong').last().filter({hasText:'雨天备选'}).waitFor();
    await tick('project');
    await body.getByLabel('为项目进展选择来源').selectOption({index:1});
    await act('加入编辑框');
    assert.equal(await $('.branch-after:visible').innerText(),'已读第一章\n读完第二章');
    await act('标为下一步');
    assert.match(await $('#branch-name').textContent(),/雨天备选/);
    await tick('recent');
    await body.getByLabel('为结论选择来源').selectOption({index:2});
    assert.equal(await body.locator('img').count(),0);
    await act('加入编辑框');await body.getByLabel('结论内容').fill('周六见');await act('标为关键决定');
    await page.setViewportSize({width:320,height:640});await noOverflow();
    await act('确认合并');await $('.branch-done').waitFor();
    assert.deepEqual(writes,[{path:'/app/sessions/side/branch-merge/alt',body:{proof:'c'.repeat(64),entries:{recent:'【关键决定】周六见',project:'【下一步】读完第二章'}}}]);
    await close();
    scenario='off';await open();await act('选择合并',node('独立分支'));
    await body.getByText(/本窗状态已关闭/).waitFor();assert.equal(await $('.branch-submit').count(),0);
    await close();
    for(const mode of ['stale','lost']){
      scenario=mode;await open();
      if(mode==='stale'){await body.getByText(/历史或未确认/).waitFor();assert.equal(await $('.branch-meter').count(),0);}
      await merge();await tick('agreements');await body.getByLabel('设定内容').fill('核对时间');
      await act('确认合并');await body.getByText(mode==='stale'?/请复制需要的文字/:/保存结果未确认/).waitFor();
      assert.ok(await $('.branch-submit').isDisabled());
      assert.equal(await body.getByLabel('设定内容').inputValue(),'核对时间');
      await close();
    }
    assert.equal(writes.length,3);
    scenario='ok';await page.setViewportSize({width:1200,height:800});await open();await noOverflow();
    await $('.branch-here .branch-origin').click();await sheet.waitFor({state:'hidden'});
    await $('.favorite-target').filter({hasText:'周六下午。'}).waitFor();
    await open();assert.match(await $('.branch-here').textContent(),/主线/);
    await act('切换到这里',node('独立分支'));await sheet.waitFor({state:'hidden'});
    await open();assert.match(await $('.branch-here').textContent(),/雨天备选/);
    scenario='late';
    const response=page.waitForResponse(r=>r.url().includes('/branch-merge/'));
    await act('选择合并',node('主线').first());await delayed;
    await page.evaluate(()=>window.dispatchEvent(new Event('guiting:auth-change')));
    await sheet.waitFor({state:'hidden'});
    assert.equal(typeof release,'function');release();
    await (await response).finished();
    assert.equal(await body.textContent(),'');assert.deepEqual(external,[]);assert.deepEqual(errors,[]);
    assert.equal(writes.length,3);
  }finally{
    release?.();await browser?.close();for(const stream of streams)stream.end();
    server.closeAllConnections();await new Promise(r=>server.close(r));
  }
});
