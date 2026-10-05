const {test}=require('node:test');
const assert=require('node:assert/strict');
const {chromium}=require('playwright');
const {createPreview}=require('../scripts/provider-settings-preview.cjs');

test('MCP drafts persist and edit safely; call entry is beside send; sample deletion requires confirmation',{timeout:60000},async()=>{
  const server=createPreview({fixture:false});let browser;
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const origin=`http://127.0.0.1:${server.address().port}`;
  try {
    browser=await chromium.launch({headless:true,...(process.env.TEST_CHROME?{executablePath:process.env.TEST_CHROME}:{}),args:['--no-sandbox']});
    const context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'}),external=[],errors=[];
    await context.route('**/*',route=>{if(new URL(route.request().url()).origin===origin)return route.continue();external.push(route.request().url());return route.abort();});
    await context.addInitScript(()=>{window.micRequests=0;Object.defineProperty(navigator.mediaDevices,'getUserMedia',{value:()=>{window.micRequests++;throw Error('unexpected microphone request');}});});
    const page=await context.newPage();page.on('pageerror',error=>errors.push(error.message));await page.goto(origin+'/design-preview/index.html');
    for(const width of [320,390,1440]){
      await page.setViewportSize({width,height:844});const call=await page.locator('#call-button').boundingBox(),send=await page.locator('#send-button').boundingBox();
      assert.ok(call.x>=send.x+send.width,'call is to the right of send');assert.ok(call.x+call.width<=width);
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    }
    await page.locator('#message-input').fill('保留通话前的草稿');await page.locator('#call-button').click();await page.getByText('ElevenLabs 尚未接入。接好之后，就可以从这里开始通话。').waitFor();
    await page.getByRole('button',{name:'知道了',exact:true}).click();assert.equal(await page.locator('#message-input').inputValue(),'保留通话前的草稿');assert.equal(await page.evaluate(()=>window.micRequests),0);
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
    await page.getByRole('button',{name:'关闭记忆库连接',exact:true}).click();await page.locator('.desktop-nav [data-page="list"]').click();
    const remove=page.locator('#conversation-list').getByRole('button',{name:'删除示例会话：欧欧',exact:true});await remove.click();await page.locator('#delete-cancel').click();assert.equal(await remove.count(),1);
    await remove.click();await page.locator('#delete-confirm').click();await page.waitForFunction(()=>!document.querySelector('#delete-dialog').open);assert.equal(await remove.count(),0);
    assert.deepEqual(external,[]);assert.deepEqual(errors,[]);await context.close();
  }finally{await browser?.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
});
