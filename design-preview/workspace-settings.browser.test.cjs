const {chooseChatTool} = require('./chat-controls.browser.cjs');
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {chromium,webkit}=require('playwright');
const {createPreview}=require('../scripts/provider-settings-preview.cjs');

for(const engine of [chromium,webkit])test(`MCP OAuth review, callback isolation and logout in ${engine.name()}`,{timeout:60000},async()=>{
  const server=createPreview({fixture:false});let browser;
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const origin=`http://127.0.0.1:${server.address().port}`;
  try{
    browser=await engine.launch({headless:true});const context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'});
    await context.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
    const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));await page.goto(origin+'/design-preview/?page=chat');
    const setup=async()=>page.evaluate(()=>{
      const plugin={id:'oauth-reader',name:'授权阅读',serverId:'reader',transport:'streamable-http',enabled:true,url:'https://example.com/mcp',options:{}};
      window.oauthCalls=[];window.oauthConnected=false;window.oauthRevision=0;window.oauthAuthed=true;
      const credential=()=>({ok:true,plugin_id:plugin.id,revision:1,credential_revision:oauthRevision,configured:oauthConnected,bearer_configured:oauthConnected,header_names:[],execution_enabled:false,oauth:oauthConnected?{connected:true,issuer:'https://auth.example',scopes:['read'],reauthorization_required:false}:null});
      window.GuiTingProviderHost={authenticated:()=>oauthAuthed,request:async(path,options={})=>{
        oauthCalls.push({path,body:options.body?JSON.parse(options.body):null});
        if(path.endsWith('/oauth/start'))return new Response(JSON.stringify({ok:true,state:'s'.repeat(43),expires_at:Date.now()/1000+600,issuer:'https://auth.example',scopes:['read'],authorization_url:'https://auth.example/authorize?state='+'s'.repeat(43)}));
        if(path.endsWith('/oauth/complete')){oauthConnected=true;oauthRevision++;return new Response(JSON.stringify(credential()));}
        if(path.endsWith('/oauth/logout')){oauthConnected=false;oauthRevision++;return new Response(JSON.stringify(credential()));}
        if(path.endsWith('/credentials'))return new Response(JSON.stringify(credential()));
        return new Response(JSON.stringify({ok:true,contract_version:1,storage:'server',execution_enabled:false,revision:1,plugins:[plugin]}));
      }};
      window.dispatchEvent(new Event('guiting:auth-change'));
    });
    await setup();await page.locator('#chat-more').click();await page.locator('#session-settings').click();await page.locator('[data-open-mcp]').click();await page.getByRole('button',{name:'管理密钥 授权阅读',exact:true}).click();await page.getByText('尚未配置密钥',{exact:true}).waitFor();
    await page.locator('#mcp-oauth-login').click();await page.locator('#mcp-oauth-review').waitFor({state:'visible'});
    assert.match(await page.locator('#mcp-oauth-review-text').textContent(),/https:\/\/auth.example/);assert.equal(await page.evaluate(()=>sessionStorage.getItem('guiting_mcp_oauth_pending')),null);
    for(const width of [320,390,1440]){await page.setViewportSize({width,height:844});assert.ok(await page.locator('#mcp-credentials-dialog').evaluate(el=>el.scrollWidth<=el.clientWidth+1));}
    await page.setViewportSize({width:390,height:844});require('node:fs').mkdirSync(require('node:path').join(__dirname,'../test-artifacts'),{recursive:true});
    await page.locator('#mcp-credentials-dialog').evaluate(el=>el.scrollTop=0);await page.screenshot({path:require('node:path').join(__dirname,`../test-artifacts/home-mcp-oauth-${engine.name()}.png`)});
    await page.locator('#mcp-oauth-cancel').click();assert.equal(await page.locator('#mcp-oauth-review').isVisible(),false);
    await page.locator('#mcp-oauth-issuer').evaluate(el=>el.closest('details').open=true);await page.locator('#mcp-oauth-issuer').fill('https://auth.example');await page.locator('#mcp-oauth-client-id').fill('registered-public-client');await page.locator('#mcp-oauth-login').click();await page.locator('#mcp-oauth-review').waitFor({state:'visible'});
    assert.equal(await page.evaluate(()=>oauthCalls.filter(c=>c.path.endsWith('/oauth/start')).at(-1).body.client_id),'registered-public-client');
    // Return through the real callback page; only the original session's state is accepted.
    await page.evaluate(()=>sessionStorage.setItem('guiting_mcp_oauth_pending',JSON.stringify({state:'s'.repeat(43),plugin_id:'oauth-reader',expires_at:Date.now()/1000+600})));
    await page.goto(origin+'/design-preview/mcp-oauth-callback.html?state=wrong&code=synthetic-code');
    await page.getByText('授权未能返回原来的归汀窗口，或已过期。请回到归汀重新发起登录。',{exact:true}).waitFor();assert.equal(new URL(page.url()).search,'');assert.equal(await page.evaluate(()=>sessionStorage.getItem('guiting_mcp_oauth_callback')),null);
    await page.goto(origin+'/design-preview/mcp-oauth-callback.html?state='+'s'.repeat(43)+'&code=synthetic-code&iss=https%3A%2F%2Fauth.example');
    await page.waitForURL('**/design-preview/?page=profile');await setup();
    await page.getByText('已连接 · https://auth.example · 权限：read',{exact:true}).waitFor();assert.equal(await page.evaluate(()=>oauthCalls.filter(c=>c.path.endsWith('/oauth/complete')).length),1);
    assert.equal(await page.evaluate(()=>sessionStorage.getItem('guiting_mcp_oauth_callback')),null);assert.equal(await page.evaluate(()=>JSON.stringify({...localStorage}).includes('synthetic-code')),false);
    await page.locator('#mcp-oauth-logout').click();await page.locator('#delete-cancel').click();assert.equal(await page.evaluate(()=>oauthConnected),true);
    await page.locator('#mcp-oauth-logout').click();await page.locator('#delete-confirm').click();await page.getByText('已退出授权。',{exact:true}).waitFor();assert.equal(await page.locator('#mcp-oauth-logout').isVisible(),false);
    assert.deepEqual(errors,[]);
  }finally{await browser?.close();await new Promise(resolve=>server.close(resolve));}
});

for(const engine of [chromium,webkit])test(`MCP server revision, explicit import and auth isolation in ${engine.name()}`,{timeout:60000},async()=>{
  const server=createPreview({fixture:false});let browser;
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const origin=`http://127.0.0.1:${server.address().port}`;
  try{
    browser=await engine.launch({headless:true});const context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'});
    await context.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
    const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));await page.goto(origin+'/design-preview/?page=chat');
    await page.evaluate(()=>{
      const plugin={id:'local-reader',name:'本机阅读',serverId:'reader',transport:'streamable-http',enabled:true,url:'https://example.com/mcp',options:{}};
      localStorage.setItem('guiting_mcp_drafts_v1',JSON.stringify({version:1,plugins:[plugin]}));
      window.mcpFixture={ok:true,contract_version:1,storage:'server',execution_enabled:false,connection_status:'not_connected',revision:0,plugins:[]};window.mcpPuts=0;window.mcpOffline=false;window.mcpAuthed=true;
      window.mcpChecks=0;window.mcpCheckStatus='reachable';
      window.mcpCredential={ok:true,plugin_id:'local-reader',revision:1,credential_revision:0,configured:false,bearer_configured:false,header_names:[],execution_enabled:false};
      window.mcpCredentialWrites=[];
      window.GuiTingProviderHost={authenticated:()=>mcpAuthed,request:async(path,options)=>{if(mcpOffline)throw Error('offline');
        if(path.endsWith('/credentials')){
          if(options.method==='PUT'||options.method==='DELETE'){
            const body=JSON.parse(options.body);mcpCredentialWrites.push(body);
            if(body.revision!==mcpFixture.revision||body.credential_revision!==mcpCredential.credential_revision)return new Response('{}',{status:409});
            if(options.method==='DELETE'){mcpCredential.bearer_configured=false;mcpCredential.header_names=[];}
            else{
              if(Object.hasOwn(body,'bearer_token'))mcpCredential.bearer_configured=!!body.bearer_token;
              for(const [name,value] of Object.entries(body.http_headers||{})){
                const lower=name.toLowerCase();if(value===null)mcpCredential.header_names=mcpCredential.header_names.filter(n=>n!==lower);
                else if(!mcpCredential.header_names.includes(lower))mcpCredential.header_names.push(lower);
              }
            }
            mcpCredential.credential_revision++;mcpCredential.configured=mcpCredential.bearer_configured||mcpCredential.header_names.length>0;
          }
          return new Response(JSON.stringify({...mcpCredential,revision:mcpFixture.revision}));
        }
        if(path.endsWith('/inspect')){mcpChecks++;return new Response(JSON.stringify({ok:true,plugin_id:'local-reader',revision:mcpFixture.revision,execution_enabled:false,status:mcpCheckStatus,checked_at:new Date().toISOString(),protocol_version:'2026-07-28',tools:mcpCheckStatus==='reachable'?[{name:'阅读摘录',description:'<img src=x onerror=alert(1)> 仅合成测试工具'}]:[]}));}if(options.method==='PUT'){mcpPuts++;const body=JSON.parse(options.body);if(body.revision!==mcpFixture.revision)return new Response('{}',{status:409});mcpFixture.revision++;mcpFixture.plugins=body.plugins;}return new Response(JSON.stringify(mcpFixture));}};
    });
    const open=async()=>{await page.locator('#chat-more').click();await page.locator('#session-settings').click();await page.locator('[data-open-mcp]').click();await page.waitForFunction(()=>!document.querySelector('#mcp-refresh').disabled);};
    await open();assert.equal(await page.locator('.mcp-card').count(),0);assert.equal(await page.evaluate(()=>mcpPuts),0);
    await page.locator('#mcp-import').click();await page.getByText('已导入 1 个配置，原本机草稿保留。',{exact:true}).waitFor();assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('guiting_mcp_drafts_v1')).plugins.length),1);
    await page.getByRole('button',{name:'管理密钥 本机阅读',exact:true}).click();await page.getByText('尚未配置密钥',{exact:true}).waitFor();
    await page.locator('#mcp-credentials-token').fill('synthetic-browser-secret-123');await page.locator('#mcp-credentials-save').click();await page.getByText('密钥已保存，可返回检测连接。',{exact:true}).waitFor();
    assert.equal(await page.locator('#mcp-credentials-token').inputValue(),'');assert.equal(await page.evaluate(()=>JSON.stringify({...localStorage}).includes('synthetic-browser-secret-123')),false);
    await page.locator('#mcp-credentials-header-name').fill('X-Api-Key');await page.locator('#mcp-credentials-save').click();await page.getByText('请同时填写请求头名称和密钥。',{exact:true}).waitFor();
    await page.locator('#mcp-credentials-header-value').fill('synthetic-header-secret-456');await page.locator('#mcp-credentials-save').click();await page.getByText('x-api-key · 已配置',{exact:true}).waitFor();
    assert.equal(await page.evaluate(()=>mcpCredential.bearer_configured),true);assert.equal(await page.locator('#mcp-credentials-header-value').inputValue(),'');assert.equal(await page.locator('#mcp-credentials-header-name').inputValue(),'');
    assert.equal(await page.evaluate(()=>JSON.stringify({...localStorage}).includes('synthetic-header-secret-456')),false);
    for(const width of [320,390,1440]){await page.setViewportSize({width,height:844});assert.ok(await page.locator('#mcp-credentials-dialog').evaluate(el=>el.scrollWidth<=el.clientWidth+1));}
    await page.setViewportSize({width:390,height:844});await page.locator('#mcp-credentials-dialog').evaluate(el=>el.scrollTop=0);
    require('node:fs').mkdirSync(require('node:path').join(__dirname,'../test-artifacts'),{recursive:true});await page.screenshot({path:require('node:path').join(__dirname,`../test-artifacts/home-mcp-credentials-${engine.name()}.png`)});
    await page.getByRole('button',{name:'关闭插件密钥',exact:true}).click();await page.getByRole('button',{name:'管理密钥 本机阅读',exact:true}).click();await page.getByText('已配置密钥 · 本窗插件中选择后可请求调用',{exact:true}).waitFor();assert.equal(await page.locator('#mcp-credentials-token').inputValue(),'');
    assert.equal(await page.locator('#mcp-credentials-header-value').inputValue(),'');
    await page.locator('#mcp-credentials-header-name').fill('x-API-key');await page.locator('#mcp-credentials-header-value').fill('synthetic-replacement-header');await page.locator('#mcp-credentials-save').click();await page.getByText('密钥已保存，可返回检测连接。',{exact:true}).waitFor();assert.deepEqual(await page.evaluate(()=>mcpCredential.header_names),['x-api-key']);
    await page.getByRole('button',{name:'移除认证 x-api-key',exact:true}).click();await page.locator('#delete-cancel').click();assert.deepEqual(await page.evaluate(()=>mcpCredential.header_names),['x-api-key']);
    await page.getByRole('button',{name:'移除认证 x-api-key',exact:true}).click();await page.locator('#delete-confirm').click();await page.waitForFunction(()=>!document.querySelector('#delete-dialog').open);assert.deepEqual(await page.evaluate(()=>mcpCredential.header_names),[]);assert.equal(await page.evaluate(()=>mcpCredential.bearer_configured),true);
    await page.evaluate(()=>mcpCredential.credential_revision++);await page.locator('#mcp-credentials-token').fill('synthetic-replacement');await page.locator('#mcp-credentials-save').click();await page.locator('#mcp-credentials-feedback').getByText('配置已在其他设备修改；请刷新后再编辑。',{exact:true}).waitFor();assert.equal(await page.locator('#mcp-credentials-save').isDisabled(),true);
    await page.locator('#mcp-credentials-refresh').click();await page.waitForFunction(()=>!document.querySelector('#mcp-credentials-remove').disabled);await page.locator('#mcp-credentials-remove').click();await page.locator('#delete-cancel').click();assert.equal(await page.evaluate(()=>mcpCredential.configured),true);
    await page.locator('#mcp-credentials-remove').click();await page.locator('#delete-confirm').click();await page.waitForFunction(()=>!document.querySelector('#delete-dialog').open);assert.equal(await page.evaluate(()=>mcpCredential.configured),false);await page.getByRole('button',{name:'关闭插件密钥',exact:true}).click();
    const download=page.waitForEvent('download');await page.locator('#mcp-export').click();const exported=require('node:fs').readFileSync(await (await download).path(),'utf8');assert.doesNotMatch(exported,/synthetic-header|synthetic-browser|synthetic-replacement/);
    await page.getByRole('button',{name:'编辑 本机阅读',exact:true}).click();await page.locator('#mcp-name').fill('保留冲突编辑');await page.evaluate(()=>{mcpFixture.revision++;mcpFixture.plugins[0].name='另一设备的更改';});await page.locator('#mcp-save').click();await page.getByText('配置已在其他设备修改；请刷新后再编辑。',{exact:true}).waitFor();
    assert.equal(await page.locator('#mcp-name').inputValue(),'保留冲突编辑');assert.equal(await page.locator('#mcp-save').isDisabled(),true);
    await page.locator('#mcp-refresh').click();await page.getByText('另一设备的更改',{exact:true}).waitFor();
    await page.getByRole('button',{name:'编辑 另一设备的更改',exact:true}).click();await page.locator('#mcp-enabled').uncheck();await page.locator('#mcp-save').click();await page.getByText('服务器已保存 · 未连接 · 计划停用',{exact:true}).waitFor();
    assert.equal(await page.evaluate(()=>mcpChecks),0,'saving and refreshing never connect');
    await page.getByRole('button',{name:'检测 另一设备的更改',exact:true}).click();await page.getByText('检测结束；未启用工具调用。',{exact:true}).waitFor();
    await page.locator('.mcp-tools summary').click();await page.getByText('阅读摘录',{exact:true}).waitFor();assert.equal(await page.locator('.mcp-tools img').count(),0);assert.equal(await page.evaluate(()=>mcpChecks),1);
    for(const width of [320,390,1440]){await page.setViewportSize({width,height:844});assert.ok(await page.locator('#mcp-dialog').evaluate(el=>el.scrollWidth<=el.clientWidth+1));}
    await page.setViewportSize({width:390,height:844});await page.locator('#mcp-dialog').evaluate(el=>el.scrollTop=0);require('node:fs').mkdirSync(require('node:path').join(__dirname,'../test-artifacts'),{recursive:true});await page.screenshot({path:require('node:path').join(__dirname,`../test-artifacts/home-mcp-server-${engine.name()}.png`)});
    await page.evaluate(()=>mcpCheckStatus='credentials_not_connected');await page.getByRole('button',{name:'检测 另一设备的更改',exact:true}).click();await page.waitForFunction(()=>document.querySelector('.mcp-status').textContent.includes('凭据尚未接入'));assert.equal(await page.getByText('阅读摘录',{exact:true}).count(),0);
    await page.locator('#mcp-refresh').click();await page.waitForFunction(()=>!document.querySelector('#mcp-refresh').disabled);assert.equal(await page.locator('.mcp-tools').count(),0,'refresh invalidates observations');assert.equal(await page.evaluate(()=>mcpChecks),2);
    await page.getByRole('button',{name:'移除 另一设备的更改',exact:true}).click();await page.locator('#delete-cancel').click();assert.equal(await page.locator('.mcp-card').count(),1);
    await page.getByRole('button',{name:'移除 另一设备的更改',exact:true}).click();await page.locator('#delete-confirm').click();await page.waitForFunction(()=>!document.querySelector('#delete-dialog').open);assert.equal(await page.evaluate(()=>mcpFixture.plugins.length),0);
    await page.evaluate(()=>mcpOffline=true);await page.locator('#mcp-refresh').click();await page.getByText('服务器配置读取失败，请联网后刷新；不会切回本机覆盖服务器。',{exact:true}).waitFor();assert.equal(await page.locator('#mcp-save').isDisabled(),true);assert.equal(await page.locator('.mcp-card').count(),0);
    await page.evaluate(()=>{mcpAuthed=false;dispatchEvent(new Event('guiting:auth-change'));});assert.equal(await page.locator('#mcp-dialog').isVisible(),false);assert.deepEqual(errors,[]);await context.close();
  }finally{await browser?.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
});

test('MCP drafts persist and edit safely; opening the call sheet never starts translation or recording; sample deletion requires confirmation',{timeout:60000},async()=>{
  const server=createPreview({fixture:false});let browser;
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const origin=`http://127.0.0.1:${server.address().port}`;
  try {
    browser=await chromium.launch({headless:true,...(process.env.TEST_CHROME?{executablePath:process.env.TEST_CHROME}:{}),args:['--no-sandbox']});
    const context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'}),external=[],errors=[];
    await context.route('**/*',route=>{if(new URL(route.request().url()).origin===origin)return route.continue();external.push(route.request().url());return route.abort();});
    await context.addInitScript(()=>{window.micRequests=0;Object.defineProperty(navigator.mediaDevices,'getUserMedia',{value:()=>{window.micRequests++;throw Error('unexpected microphone request');}});});
    const page=await context.newPage();page.on('pageerror',error=>errors.push(error.message));await page.goto(origin+'/design-preview/index.html?page=chat');
    const packs=[];
    page.on('request',req=>{if(req.url().includes('/vendor/en-zh/'))packs.push(req.url());});
    for(const width of [320,390,1440]){
      await page.setViewportSize({width,height:844});
      assert.equal(await page.locator('#web-call-tool').isVisible(),false);
      assert.equal(await page.locator('#composer #web-call-tool').count(),0);
      assert.equal(await page.locator('#call-button').isVisible(),false);
      assert.equal(await page.locator('#composer #call-button').count(),0);
      await page.locator('#chat-tools-button').click();
      // The separate recorded-question tool stays hidden without a connected session.
      assert.equal(await page.locator('#call-button').isVisible(),false);
      const call=await page.locator('#web-call-tool').boundingBox();
      assert.ok(call);
      assert.ok(call.x>=0 && call.x+call.width<=width && call.height>=44);
      assert.match(await page.locator('#web-call-tool').innerText(),/语音通话/);
      await page.getByRole('button',{name:'关闭聊天工具'}).click();
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    }
    await page.locator('#message-input').fill('保留通话前的草稿');
    await chooseChatTool(page,'#web-call-tool');
    await page.locator('#call-dialog[open]').waitFor();
    assert.match(await page.locator('#wc-state').innerText(),/请先打开已连接的普通对话/);
    assert.equal(await page.locator('#wc-dial').isDisabled(),true);
    assert.equal(await page.locator('#wc-captions .vt-toggle').count(),0);
    await page.locator('#wc-close').click();
    assert.deepEqual(packs,[]);
    assert.equal(await page.locator('#message-input').inputValue(),'保留通话前的草稿');assert.equal(await page.evaluate(()=>window.micRequests),0);
    await page.locator('#chat-more').click();await page.locator('#session-settings').click();await page.locator('[data-open-mcp]').click();
    await page.locator('#mcp-name').fill('阅读小窝');await page.locator('#mcp-url').fill('https://reading.example/mcp?token=do-not-save');await page.locator('#mcp-save').click();
    await page.waitForFunction(()=>document.querySelector('#mcp-feedback').textContent.includes('不能包含'));assert.equal(await page.locator('.mcp-card').count(),0);
    await page.locator('#mcp-url').fill('https://reading.example/mcp');await page.locator('#mcp-save').click();await page.getByText('配置已保存在本机，待后端接入后生效。',{exact:true}).waitFor();
    assert.equal(await page.locator('.mcp-card').count(),1);await page.reload();await page.locator('#chat-more').click();await page.locator('#session-settings').click();await page.locator('[data-open-mcp]').click();
    await page.getByRole('button',{name:'编辑 阅读小窝',exact:true}).click();await page.locator('#mcp-name').fill('共读');await page.locator('#mcp-transport').selectOption('sse');await page.locator('#mcp-enabled').uncheck();await page.locator('#mcp-save').click();
    await page.getByText('待接入 · 计划停用',{exact:true}).waitFor();assert.equal(await page.locator('.mcp-card').count(),1);
    for(const width of [320,390,1440]){await page.setViewportSize({width,height:844});assert.equal(await page.locator('#mcp-dialog').evaluate(el=>el.scrollWidth<=el.clientWidth+1),true);}
    await page.getByRole('button',{name:'移除 共读',exact:true}).click();assert.equal(await page.locator('#delete-cancel').evaluate(el=>el===document.activeElement),true);await page.locator('#delete-cancel').click();assert.equal(await page.locator('.mcp-card').count(),1);
    await page.getByRole('button',{name:'移除 共读',exact:true}).click();await page.locator('#delete-confirm').click();await page.waitForFunction(()=>!document.querySelector('#delete-dialog').open);assert.equal(await page.locator('.mcp-card').count(),0);
    await page.locator('#mcp-name').fill('服务端工具');await page.locator('#mcp-server-id').fill('reading');await page.locator('#mcp-transport').selectOption('stdio');await page.locator('#mcp-command').fill('npx');await page.locator('#mcp-args').fill('["-y","example-package"]');await page.locator('#mcp-form summary').click();await page.locator('#mcp-options').fill('{"env_vars":["READING_KEY"],"tool_timeout_sec":90}');await page.locator('#mcp-save').click();await page.getByText('配置已保存在本机，待后端接入后生效。',{exact:true}).waitFor();
    const download=page.waitForEvent('download');await page.locator('#mcp-export').click();const file=await download;assert.equal(file.suggestedFilename(),'guiting-mcp.toml');const exported=require('node:fs').readFileSync(await file.path(),'utf8');assert.match(exported,/\[mcp_servers.reading\]/);assert.match(exported,/env_vars = \["READING_KEY"\]/);
    await page.locator('#mcp-refresh').click();await page.getByRole('button',{name:'编辑 服务端工具',exact:true}).click();assert.equal(await page.locator('#mcp-command').inputValue(),'npx');await page.locator('#mcp-cancel-edit').click();
    await page.getByRole('button',{name:'关闭 MCP 插件设置',exact:true}).click();
    await page.locator('[data-open-memory]').click();await page.locator('#memory-name').fill('我们的记忆');await page.locator('#memory-url').fill('https://memory.example/recall');await page.locator('#memory-auth').fill('MEMORY_KEY');await page.locator('#memory-save').click();await page.getByText('连接配置已保存，待记忆库完成后接入。',{exact:true}).waitFor();
    await page.getByRole('button',{name:'关闭记忆库连接',exact:true}).click();await page.reload();await page.locator('#chat-more').click();await page.locator('#session-settings').click();await page.locator('[data-open-memory]').click();assert.equal(await page.locator('#memory-name').inputValue(),'我们的记忆');
    await page.locator('#memory-delete').click();await page.locator('#delete-cancel').click();assert.equal(await page.locator('#memory-name').inputValue(),'我们的记忆');await page.locator('#memory-delete').click();await page.locator('#delete-confirm').click();await page.waitForFunction(()=>!document.querySelector('#delete-dialog').open);assert.equal(await page.locator('#memory-name').inputValue(),'');
    await page.getByRole('button',{name:'关闭记忆库连接',exact:true}).click();await page.locator('#page-profile .workspace-back').click();await page.locator('.rd-brand-mark').click();
    const remove=page.locator('#conversation-list').getByRole('button',{name:'删除示例会话：晏川',exact:true});await remove.click();await page.locator('#delete-cancel').click();assert.equal(await remove.count(),1);
    await remove.click();await page.locator('#delete-confirm').click();await page.waitForFunction(()=>!document.querySelector('#delete-dialog').open);assert.equal(await remove.count(),0);
    assert.deepEqual(external,[]);assert.deepEqual(errors,[]);await context.close();
  }finally{await browser?.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
});


for(const engine of [chromium,webkit])test('Reviewed plugin permissions and changed tool definitions in '+engine.name(),{timeout:60000},async()=>{
  const server=createPreview({fixture:false});let browser;
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const origin='http://127.0.0.1:'+server.address().port;
  try{
    browser=await engine.launch({headless:true});const context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'});
    await context.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
    const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));await page.goto(origin+'/design-preview/?page=profile');
    await page.evaluate(()=>{
      window.inventory={ok:true,contract_version:1,storage:'server',execution_enabled:false,action_policy:1,revision:0,plugins:[]};
      window.authenticated=true;window.checks=0;window.changed=false;window.puts=0;
      window.GuiTingProviderHost={authenticated:()=>authenticated,request:async(path,options={})=>{
        const reply=data=>new Response(JSON.stringify(data)),p=inventory.plugins[0];
        if(path.endsWith('/inspect')){
          checks++;
          const tools=['lookup','save_note','delete_note','unknown'].map((name,i)=>({name,description:'<img src=x onerror=alert(1)>',
            suggested_action:['read','write','delete','other'][i],supported:true,digest:(changed&&!i?'9':String(i)).repeat(64)}));
          return reply({ok:true,execution_enabled:false,plugin_id:p.id,revision:inventory.revision,checked_at:new Date().toISOString(),status:'reachable',tools,truncated:false});
        }
        if(path.endsWith('/credentials'))return reply({ok:true,plugin_id:p.id,revision:inventory.revision,credential_revision:0,configured:false,bearer_configured:false,header_names:[],execution_enabled:false});
        if(options.method==='PUT'){
          const body=JSON.parse(options.body);puts++;
          if(body.revision!==inventory.revision)return new Response('{}',{status:409});
          inventory.plugins=body.plugins;inventory.revision++;
        }
        return reply(inventory);
      }};
      window.dispatchEvent(new Event('guiting:auth-change'));
    });
    const el=selector=>page.locator(selector),button=name=>page.getByRole('button',{name,exact:true});
    await el('[data-open-mcp]').click();await el('#mcp-sample').click();
    assert.equal(await el('#mcp-command').inputValue(),'guiting-text');
    await el('#mcp-startup').fill('8');await el('#mcp-timeout').fill('36');
    assert.deepEqual(JSON.parse(await el('#mcp-options').inputValue()),{startup_timeout_sec:8,tool_timeout_sec:36});
    await el('#mcp-transport').selectOption('sse');await el('#mcp-name').fill('示例插件');await el('#mcp-url').fill('https://example.org/events');
    await el('#mcp-env').fill('DEMO_KEY');await el('#mcp-save').click();await button('管理密钥 示例插件').click();
    await page.getByText('尚未配置密钥',{exact:true}).waitFor();assert.equal(await el('#mcp-oauth-section').isVisible(),false);
    await button('关闭插件密钥').click();
    assert.deepEqual(await page.evaluate(()=>[checks,inventory.plugins[0].permissions,inventory.plugins[0].options.bearer_token_env_var]),[0,{blocked:['write','delete','other'],tools:[]},'DEMO_KEY']);
    await button('工具与权限 示例插件').click();await el('#mcp-policy-check').click();await el('.mcp-rule').first().waitFor();
    assert.equal(await el('#mcp-rule-list img').count(),0);
    assert.equal(await el('.mcp-rule input:checked').count(),0);
    assert.deepEqual(await el('.mcp-rule select').nth(2).locator('option').allTextContents(),['删除']);
    await el('.mcp-rule input').first().check();await el('#mcp-operation-list input[value=write]').check();
    await el('#mcp-read-only').click();assert.equal(await el('#mcp-operation-list input:checked').count(),1);
    for(const width of [320,390,1440]){await page.setViewportSize({width,height:844});assert.ok(await el('#mcp-policy').evaluate(e=>e.scrollWidth<=e.clientWidth+1));}
    await el('#mcp-policy-save').click();await el('#mcp-policy').waitFor({state:'hidden'});
    assert.deepEqual(await page.evaluate(()=>inventory.plugins[0].permissions.tools.map(t=>t.enabled)),[true,false,false,false]);
    await button('停用 示例插件').click();await button('启用 示例插件').click();
    await button('编辑 示例插件').click();await el('#mcp-name').fill('新名称');await el('#mcp-save').click();
    await button('工具与权限 新名称').click();assert.equal(await el('.mcp-rule input:checked').count(),1);
    await page.evaluate(()=>window.changed=true);await el('#mcp-policy-check').click();
    await page.getByText('定义已变化',{exact:false}).waitFor();assert.equal(await el('.mcp-rule input:checked').count(),0);
    assert.equal(await page.evaluate(()=>checks),2);
    await page.evaluate(()=>{window.authenticated=false;window.dispatchEvent(new Event('guiting:auth-change'));});
    assert.equal(await el('#mcp-policy').isVisible(),false);assert.equal(await el('#mcp-rule-list').textContent(),'');assert.deepEqual(errors,[]);
  }finally{await browser?.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
});

for(const engine of [chromium,webkit])test('ElevenLabs · explicit opt-in, voice settings, preview and cleanup in '+engine.name(),{timeout:85000},async()=>{
  const server=createPreview({fixture:false});
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const origin='http://127.0.0.1:'+server.address().port;
  let browser;
  try{
    browser=await engine.launch();
    const p=await browser.newPage({viewport:{width:320,height:645},hasTouch:true,isMobile:true,serviceWorkers:'block'});
    const errors=[],outside=[];
    p.on('pageerror',e=>errors.push(e.message));
    await p.route('**/*',r=>{
      if(new URL(r.request().url()).origin===origin)return r.continue();
      outside.push(r.request().url());return r.abort();
    });
    p.setDefaultTimeout(8000);
    await p.goto(origin+'/design-preview/?page=desktop');
    await p.locator('#rd-dock [data-relic-action="settings"]').tap();
    const at=id=>p.locator('#el-'+id), tap=id=>at(id).tap();
    const wait=s=>at('notice').getByText(s).waitFor();
    const checked=v=>p.locator('#el-switch[aria-checked="'+v+'"]').waitFor();
    const fits=async()=>assert.equal(await at('panel').evaluate(el=>el.scrollWidth<=el.clientWidth+1),true);
    const key='offline-key-for-voice-connection',id='ExampleVoice00000001';
    await tap('open');await wait(/请先在/);await tap('close');
    const sound=require('node:fs').readFileSync(require.resolve('../send.mp3')).toString('base64');
    await p.evaluate(({sound,id,key})=>{
      const blank=()=>({voice_id:'',model_id:'eleven_multilingual_v2',speed:100,stability:50,similarity:75});
      const s=window.elFixture={calls:[],views:0,plays:0,revoked:[],status:{ok:true,contract_version:1,
        revision:0,connected:false,enabled:false,chat_enabled:false,chat_model_id:'eleven_v4',verified:0,profile:blank()}};
      const json=(data,status=200)=>new Response(JSON.stringify(data),{status});
      const revoke=URL.revokeObjectURL.bind(URL);
      URL.revokeObjectURL=url=>{s.revoked.push(url);revoke(url);};
      const audio=document.querySelector('#el-audio');
      audio.play=async()=>{s.plays++;throw new DOMException('gesture needed','NotAllowedError');};
      window.GuiTingProviderHost={authenticated:()=>true,request:async(path,opt)=>{
        if(path!=='/app/elevenlabs'||opt.cache!=='no-store'||opt.redirect!=='error')throw Error('unexpected route');
        const value=s.status;
        if(!opt.body){s.views++;return json(value);}
        const v=JSON.parse(opt.body);
        if(v.revision!==value.revision)return json({error:'changed'},409);
        if(v.action==='connect'){
          if(v.key!==key)return json({error:'access',detail:v.key},403);
          value.connected=true;value.verified=1797490000;
        }
        s.calls.push(v.action);
        if(v.action==='enable')value.enabled=v.enabled;
        if(v.action==='enable_chat')value.chat_enabled=v.enabled;
        if(v.action==='save')value.profile=v.profile;
        if(v.action==='disconnect')Object.assign(value,{connected:false,enabled:false,chat_enabled:false,verified:0,profile:blank()});
        if(v.action==='voices')return json({ok:true,voices:[{name:'归汀 · 夜',id}],cursor:''});
        if(v.action==='preview'){
          s.preview=v;
          if(s.wait)await new Promise(done=>{s.done=done;});
          return new Response(Uint8Array.from(atob(sound),a=>a.charCodeAt(0)),{headers:{'content-type':'audio/mpeg'}});
        }
        value.revision++;
        return json(value);
      }};
    },{sound,id,key});
    await tap('open');await at('key').waitFor();await fits();
    const dashboard=at('connect').locator('a');
    assert.equal(await dashboard.getAttribute('href'),'https://elevenlabs.io/app/api/api-keys');
    assert.match(await dashboard.getAttribute('rel'),/noreferrer/);
    await at('key').fill('invalid-key-not-for-display');await tap('link');await wait(/密钥和/);
    assert.equal(await at('key').inputValue(),'');assert.doesNotMatch(await at('panel').textContent(),/invalid-key/);
    await at('key').fill(key);await tap('link');await checked(false);await fits();
    assert.equal(await at('play').isDisabled(),true);
    assert.equal(await at('key').inputValue(),'');
    assert.equal(await at('chat').isDisabled(),true);
    await tap('list');await at('voices').selectOption(id);
    assert.equal(await at('id').inputValue(),id);
    await at('model').selectOption('eleven_flash_v2_5');
    await at('tune').locator('summary').tap();
    await at('speed').evaluate(el=>{el.value='92';el.dispatchEvent(new Event('input'));});
    assert.match(await at('chat-model').textContent(),/Eleven v4.*转文字只显示原文/);
    assert.equal(await at('model-label').textContent(),'试听模型');
    await at('model').selectOption('eleven_v4');await fits();
    assert.equal(await at('speed').isVisible(),false);assert.equal(await at('v4-hint').isVisible(),true);
    assert.doesNotMatch(await at('brief').textContent(),/×/);
    await tap('defaults');await at('model').selectOption('eleven_flash_v2_5');
    assert.equal(await at('speed').isVisible(),true);assert.equal(await at('speed').inputValue(),'92');
    assert.equal(await at('v4-hint').isVisible(),false);
    await fits();await tap('save');await wait(/声音已保存/);await tap('close');
    await tap('open');await checked(false);
    assert.equal(await at('speed').inputValue(),'92');assert.equal(await at('model').inputValue(),'eleven_flash_v2_5');
    assert.equal(await at('id').inputValue(),id);assert.equal(await at('play').isDisabled(),true);
    const chatCheck=v=>p.locator('#el-chat[aria-checked="'+v+'"]').waitFor();
    await chatCheck(false);await tap('chat');await chatCheck(true);await checked(false);
    await tap('close');await tap('open');await chatCheck(true);await checked(false);
    await tap('chat');await chatCheck(false);await tap('switch');await checked(true);await chatCheck(false);
    assert.deepEqual(await p.evaluate(()=>elFixture.calls),['connect','voices','save','enable_chat','enable_chat','enable']);
    await at('sample').fill('试听时才会用到的句子。');
    await tap('play');await wait(/不会重复生成/);
    const blob=await at('audio').getAttribute('src');assert.match(blob,/^blob:/);
    await tap('play');assert.equal(await p.evaluate(()=>elFixture.plays),2);
    const f=await p.evaluate(()=>({preview:elFixture.preview,calls:elFixture.calls}));
    assert.deepEqual(f.calls,['connect','voices','save','enable_chat','enable_chat','enable','preview']);
    assert.deepEqual(Object.keys(f.preview).sort(),['action','attempt','profile','revision','text']);
    assert.equal(f.preview.text,'试听时才会用到的句子。');assert.equal(f.preview.profile.speed,92);
    assert.match(f.preview.attempt,/^[a-f0-9]{32}$/);
    await tap('switch');await checked(false);
    assert.equal(await at('audio').getAttribute('src'),null);
    assert.equal(await p.evaluate(url=>elFixture.revoked.includes(url),blob),true);
    await tap('switch');await checked(true);
    await at('model').selectOption('eleven_v4');await tap('save');await wait(/声音已保存/);
    await tap('close');await tap('open');await checked(true);await chatCheck(false);
    assert.equal(await at('model').inputValue(),'eleven_v4');assert.equal(await at('speed').inputValue(),'92');
    assert.equal(await at('routing').isVisible(),false);
    await tap('close');
    await p.evaluate(()=>{
      const data=elFixture.status;
      data.language_voices=true;
      data.voice_labels={voice_en:'Demo English',voice_zh:'测试中文'};
      Object.assign(data.profile,{voice_en:'ExampleEnglish123',voice_zh:'ExampleChinese789'});
    });
    await tap('open');await at('routing').locator('summary').tap();
    assert.equal(await at('en').inputValue(),'ExampleEnglish123');
    assert.equal(await at('zh').locator('option:checked').textContent(),'测试中文');
    await fits();await tap('list');
    await at('zh').selectOption('');await tap('save');await wait(/声音已保存/);
    await tap('close');await tap('open');await at('routing').locator('summary').tap();
    assert.equal(await at('zh').inputValue(),'');assert.equal(await at('en').inputValue(),'ExampleEnglish123');
    assert.equal(await at('id').inputValue(),id);
    assert.equal(await at('switch').getAttribute('aria-checked'),'true');
    assert.equal(await at('chat').getAttribute('aria-checked'),'false');
    await at('sample').fill('Really? You’re still awake?');
    await p.evaluate(()=>{elFixture.wait=true;});
    await tap('play');await p.waitForFunction(()=>!!elFixture.done);
    assert.equal(await p.evaluate(()=>elFixture.preview.profile.model_id),'eleven_v4');
    assert.equal(await p.evaluate(()=>elFixture.preview.profile.voice_id),id);
    assert.equal(await p.evaluate(()=>'voice_zh' in elFixture.preview.profile),false);
    assert.equal(await p.evaluate(()=>elFixture.preview.text),'Really? You’re still awake?');
    await p.evaluate(()=>{window.dispatchEvent(new Event('guiting:privacy-change'));elFixture.done();});
    await at('panel').waitFor({state:'hidden'});
    assert.equal(await at('audio').getAttribute('src'),null);
    assert.equal(await at('sample').inputValue(),'');assert.equal(await at('id').inputValue(),'');
    assert.equal(await at('en').locator('option').count(),0);
    assert.equal(await at('zh').locator('option').count(),0);
    assert.doesNotMatch(await p.evaluate(()=>JSON.stringify([localStorage,sessionStorage])),/offline-key-for|试听时才会/);
    await tap('open');await checked(true);await p.evaluate(()=>elFixture.status.revision++);
    await tap('switch');await wait(/有变化/);await tap('retry');await checked(true);
    await tap('disconnect');await tap('cancel');await checked(true);
    await tap('disconnect');await tap('remove');await at('key').waitFor();
    assert.equal(await p.evaluate(()=>elFixture.status.connected),false);
    await at('key').fill(key);await p.evaluate(()=>window.dispatchEvent(new Event('guiting:auth-change')));
    await at('panel').waitFor({state:'hidden'});assert.equal(await at('key').inputValue(),'');
    assert.deepEqual(errors,[]);assert.deepEqual(outside,[]);
  }finally{await browser?.close();server.closeAllConnections();server.close();}
});
