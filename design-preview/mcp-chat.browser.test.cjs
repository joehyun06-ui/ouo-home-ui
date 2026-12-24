const {chooseChatTool} = require('./chat-controls.browser.cjs');
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {chromium,webkit}=require('playwright');
const {createPreview}=require('../scripts/provider-settings-preview.cjs');

for(const engine of [chromium,webkit])test('MCP session opt-in, one-use decisions and recovery in '+engine.name(),{timeout:120000},async()=>{
  const server=createPreview({fixture:false});let browser;
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const origin='http://127.0.0.1:'+server.address().port;
  try{
    browser=await engine.launch({headless:true});const context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'});
    await context.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
    const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));await page.goto(origin+'/design-preview/?page=chat');
    await page.evaluate(()=>{
      window.fixture={sid:'mcp-a',auth:true,posts:[],puts:[],reads:0,fail:false,revision:0,selected:[],actions:[],old:false};
      fixture.room={ok:true,version:1,rev:'r0',session:'',codex_session:'',phase:'live',account:{id:'202',name:'模拟账号'}};
      fixture.music=[];
      window.GuiTingProviderHost={authenticated:()=>fixture.auth,sessionId:()=>fixture.sid,request:async(url,options={})=>{
        if(url==='/app/listening'){
          if(options.method==='POST'){
            const cmd=JSON.parse(options.body);
            fixture.music.push(cmd);
            if(cmd.rev!==fixture.room.rev)return new Response('{}',{status:409});
            fixture.room.codex_session=cmd.session;
            if(cmd.session)fixture.room.session=cmd.session;
            fixture.room.rev='r'+fixture.music.length;
          }
          return new Response(JSON.stringify(fixture.room));
        }
        const sid=url.split('/')[3],base={ok:true,contract_version:1,api_session:sid,supported:true};
        if(url.endsWith('/enable-tools')&&options.method==='POST'){
          fixture.upgrades.push({sid,body:JSON.parse(options.body)});fixture.old=false;
          return new Response(JSON.stringify(base));
        }
        if(fixture.old)return new Response(JSON.stringify({...base,supported:false,reason:'codex_new_session_required',actions:[],
          tool_upgrade_revision:fixture.upgrades?'a'.repeat(64):undefined}),{status:200});
        if(options.method==='POST'){
          fixture.posts.push(JSON.parse(options.body));fixture.actions[0].status=JSON.parse(options.body).decision==='deny'?'denied':'approved';fixture.actions[0].revision++;
          if(fixture.fail)throw Error('synthetic response lost');
        }
        if(options.method==='PUT'){fixture.puts.push(JSON.parse(options.body));fixture.revision++;fixture.selected=JSON.parse(options.body).plugin_ids;}
        if(url.includes('/actions')){fixture.reads++;return new Response(JSON.stringify({...base,actions:fixture.actions}),{status:200});}
        return new Response(JSON.stringify({...base,revision:fixture.revision,config_revision:1,plugin_ids:fixture.selected,stale:false,plugins:[{id:'reader',name:'阅读插件',url:'https://example.com/mcp'}]}),{status:200});
      }};
      window.mcpUpdate=()=>GuitingMcpChat.update({sid:fixture.sid,provider:fixture.sid==='codex'?'codex':'api',online:true,generationActive:true});
      mcpUpdate();
    });
    await chooseChatTool(page,'#mcp-chat-button');await page.getByText('选择从下一条消息生效，每次调用都需要单独确认。',{exact:true}).waitFor();
    assert.ok(await page.locator('#mcp-listening').isHidden());
    await page.locator('#mcp-chat-dialog details').first().locator('summary').click();
    await page.locator('#mcp-chat-plugins input').check();await page.locator('#mcp-chat-save').click();
    await page.getByText('已保存，从下一条消息生效。',{exact:true}).waitFor();
    assert.deepEqual(await page.evaluate(()=>fixture.puts[0]),{revision:0,config_revision:1,plugin_ids:['reader']});
    await page.locator('#mcp-chat-close').click();
    await page.evaluate(()=>{
      fixture.actions=[{id:'action1',action:'delete',revision:0,status:'pending',message_id:42,generation_id:'api-gen-42',plugin_name:'阅读插件',url:'https://example.com/mcp',tool_name:'lookup',arguments:{query:'合成参数 <img src=x onerror=alert(1)>'},result:null}];
      window.mcpTicker=setInterval(mcpUpdate,100);
    });
    await page.locator('#mcp-chat-notice').waitFor({state:'visible'});await page.evaluate(()=>clearInterval(mcpTicker));await page.locator('#mcp-chat-notice').click();
    await page.locator('[data-action-id="action1"] [data-decision="approve"]').waitFor();assert.equal(await page.locator('#mcp-chat-actions img').count(),0);
    assert.equal(await page.locator('.mcp-action-kind').textContent(),'删除');
    assert.match(await page.locator('#mcp-chat-actions').textContent(),/无法恢复/);
    assert.match(await page.locator('#mcp-chat-actions pre').textContent(),/合成参数/);
    assert.doesNotMatch(await page.locator('#mcp-chat-actions').textContent(),/example.com\/mcp/);
    for(const width of [320,390,1440]){await page.setViewportSize({width,height:844});assert.ok(await page.locator('#mcp-chat-dialog').evaluate(el=>el.scrollWidth<=el.clientWidth+1));}
    await page.setViewportSize({width:390,height:844});fs.mkdirSync(path.join(__dirname,'../test-artifacts'),{recursive:true});
    await page.screenshot({path:path.join(__dirname,'../test-artifacts/home-mcp-chat-'+engine.name()+'.png')});
    await page.locator('[data-decision="deny"]').click();await page.getByText('已取消本次调用。',{exact:true}).waitFor();assert.equal(await page.evaluate(()=>fixture.posts.length),1);
    await page.evaluate(()=>{fixture.actions[0].id='action2';fixture.actions[0].revision=0;fixture.actions[0].status='pending';});
    await page.locator('#mcp-chat-refresh').click();await page.locator('[data-decision="approve"]').waitFor();
    await page.evaluate(()=>fixture.fail=true);await page.locator('[data-decision="approve"]').click();
    await page.getByText('暂时无法确认结果，请刷新核对。 不会自动重发调用。',{exact:true}).waitFor();
    assert.equal(await page.locator('[data-decision="approve"]').isDisabled(),true);assert.equal(await page.evaluate(()=>fixture.posts.length),2);
    await page.evaluate(()=>fixture.fail=false);await page.locator('#mcp-chat-refresh').click();await page.getByText('已确认，准备执行',{exact:true}).waitFor();assert.equal(await page.locator('[data-decision="approve"]').count(),0);
    await page.evaluate(()=>{fixture.actions[0].status='completed';fixture.actions[0].revision++;fixture.actions[0].result='<script>synthetic</script>';});
    await page.locator('#mcp-chat-refresh').click();await page.getByText('已完成',{exact:true}).waitFor();assert.equal(await page.locator('#mcp-chat-actions script').count(),0);
    assert.doesNotMatch(await page.locator('#mcp-chat-actions').textContent(),/合成参数|synthetic|example.com/);
    assert.equal(await page.locator('#mcp-chat-actions pre').count(),0);
    await page.locator('#mcp-chat-close').click();await chooseChatTool(page,'#mcp-chat-button');await page.getByText('已完成',{exact:true}).waitFor();assert.equal(await page.evaluate(()=>fixture.posts.length),2);
    await page.evaluate(()=>{fixture.sid='codex';mcpUpdate();});assert.equal(await page.locator('#mcp-chat-dialog').evaluate(el=>el.open),false);
    await page.evaluate(()=>{fixture.actions[0].id='native-action';fixture.actions[0].generation_id='codex-gen-1';fixture.actions[0].status='pending';fixture.actions[0].revision=0;});
    await chooseChatTool(page,'#mcp-chat-button');await page.getByText('外部插件从下一条消息生效，每次调用需要单独确认。',{exact:true}).waitFor();
    const music=page.locator('#mcp-listening'),toggle=page.locator('#mcp-listening-toggle');
    await toggle.getByText('同步并允许点歌').waitFor();
    assert.equal(await page.evaluate(()=>fixture.music.length),0);
    await toggle.click();
    await page.locator('#mcp-listening-state').filter({hasText:'本窗已开启'}).waitFor();
    assert.deepEqual(await page.evaluate(()=>fixture.music),[{op:'codex',session:'codex',rev:'r0'}]);
    assert.equal(await page.evaluate(()=>fixture.puts.length),1);
    assert.equal(await toggle.getAttribute('aria-pressed'),'true');
    if(process.env.PLUGIN_SHOTS)await page.screenshot({path:process.env.PLUGIN_SHOTS+'/'+engine.name()+'-active.png'});
    await toggle.click();
    await toggle.getByText('允许点歌').waitFor();
    assert.equal(await page.evaluate(()=>fixture.room.session),'codex');
    assert.deepEqual(await page.evaluate(()=>fixture.music[1]),{op:'codex',session:'',rev:'r1'});
    await page.evaluate(()=>{fixture.room.rev='changed';});
    await toggle.click();
    await music.getByText('请刷新',{exact:true}).waitFor();
    assert.equal(await page.evaluate(()=>fixture.music.length),3);
    await page.locator('#mcp-chat-refresh').click();await toggle.waitFor();
    await page.locator('[data-action-id="native-action"] [data-decision="approve"]').click();await page.getByText('已确认，等待执行结果。',{exact:true}).waitFor();assert.equal(await page.evaluate(()=>fixture.posts.length),3);
    await page.locator('#mcp-chat-close').click();
    await page.evaluate(()=>GuitingMcpChat.update({sid:'codex',provider:'codex',online:true,generationActive:false}));
    await chooseChatTool(page,'#mcp-chat-button');
    await page.getByText('已确认，准备执行',{exact:true}).waitFor();
    await page.evaluate(()=>{fixture.actions[0].status='completed';fixture.actions[0].revision++;});
    await page.getByText('已完成',{exact:true}).waitFor({timeout:8000});
    await page.locator('#mcp-chat-close').click();await page.evaluate(()=>{fixture.old=true;fixture.sid='old-codex';mcpUpdate();});
    await chooseChatTool(page,'#mcp-chat-button');await page.getByText('此旧 Codex 会话尚未注册插件工具，请新建 Codex 会话后选择插件。',{exact:true}).waitFor();assert.equal(await page.locator('#mcp-chat-save').isDisabled(),true);
    const enable=page.locator('#mcp-chat-enable');
    assert.equal(await enable.isVisible(),false);
    await page.locator('#mcp-chat-close').click();
    await page.evaluate(()=>{fixture.sid='codex';fixture.upgrades=[];mcpUpdate();});
    await chooseChatTool(page,'#mcp-chat-button');
    await enable.waitFor({state:'visible'});
    assert.ok(await enable.isDisabled());
    await page.evaluate(()=>GuitingMcpChat.update({sid:'codex',provider:'codex',online:true,generationActive:false}));
    page.once('dialog',prompt=>prompt.dismiss());
    await enable.click();
    assert.deepEqual(await page.evaluate(()=>fixture.upgrades),[]);
    page.once('dialog',prompt=>prompt.accept());
    await enable.click();
    await page.getByText('已启用本窗工具。下一条消息起可使用一起听和备注工具，原有授权保持不变。',{exact:true}).waitFor();
    assert.deepEqual(await page.evaluate(()=>fixture.upgrades),[{sid:'codex',body:{enable_tools:'a'.repeat(64)}}]);
    assert.equal(await enable.isVisible(),false);
    await page.evaluate(()=>{fixture.room.phase='idle';fixture.room.session='';fixture.room.rev='idle';});
    await page.locator('#mcp-chat-refresh').click();await toggle.waitFor();
    await toggle.click();await music.getByText('本窗可搜歌').waitFor();
    await page.locator('#mcp-listening-open').click();await page.locator('#ls-browse').waitFor();
    assert.ok(await page.locator('#ls-share').isChecked());
    await page.locator('#listen-close').click();
    await chooseChatTool(page,'#mcp-chat-button');await music.waitFor();
    await page.evaluate(()=>{fixture.auth=false;window.dispatchEvent(new Event('guiting:auth-change'));});assert.equal(await page.locator('#mcp-chat-dialog').evaluate(el=>el.open),false);
    assert.equal(await page.locator('#mcp-chat-actions').textContent(),'');assert.equal(await page.locator('#mcp-chat-button').isDisabled(),true);assert.deepEqual(errors,[]);
    await context.close();
  }finally{await browser?.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
});
