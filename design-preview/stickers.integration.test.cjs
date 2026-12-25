/* Real local P3 relay + isolated model responses. Never touches a live account. */
const {chooseChatTool}=require('./chat-controls.browser.cjs');
const {test}=require('node:test');
const assert=require('node:assert/strict');
const http=require('node:http');
const path=require('node:path');
const {spawn}=require('node:child_process');
const {once}=require('node:events');
const readline=require('node:readline');
const {chromium}=require('playwright');
const {createPreview}=require('../scripts/provider-settings-preview.cjs');
const gif=Buffer.from('R0lGODlhEAAQAIEAAPGTigAAAAAAAAAAACH/C05FVFNDQVBFMi4wAwEAAAAh+QQAMgAAACwAAAAAEAAQAAAIHQABCBxIsKDBgwgTKlzIsKHDhxAjSpxIsaLFgQEBACH5BAEyAAEALAAAAAAQABAAgXdyqgAAAAAAAAAAAAgdAAEIHEiwoMGDCBMqXMiwocOHECNKnEixosWBAQEAOw==','base64');
test('Sticker drawer · two devices, real relay, permission changes and GIF messages',{timeout:90000},async()=>{
  const root=process.env.GUITING_BACKEND_ROOT;assert.ok(root,'set GUITING_BACKEND_ROOT');
  let browser,python,lines,stderr='',stickerId;
  const calls=[],errors=[],vision=[],recognizeRequests=[];
  const upstream=http.createServer(async(req,res)=>{
    if(req.url==='/v1/models'){res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify({data:[{id:'integration-model-a'}]}));return;}
    if(req.url!=='/v1/chat/completions'){res.writeHead(404).end();return;}
    const chunks=[];for await(const chunk of req)chunks.push(chunk);
    const call=JSON.parse(Buffer.concat(chunks));
    if(!call.stream){
      let content=JSON.stringify({extra:[],why:{}});
      if(JSON.stringify(call.messages).includes('data:image/')){
        vision.push(call);
        content=['贴贴','摸摸头'][vision.length-1]||'NO_IMAGE';
      }
      res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify({choices:[{message:{role:'assistant',content},finish_reason:'stop'}]}));return;
    }
    calls.push(call);res.writeHead(200,{'Content-Type':'text/event-stream'});
    for(const content of ['收到啦。','\n[sticker:',stickerId+']'])res.write('data: '+JSON.stringify({choices:[{index:0,delta:{content},finish_reason:null}]})+'\n\n');
    res.end('data: {"choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n');
  });
  const server=createPreview({fixture:false});
  try{
    for(const s of [server,upstream])await new Promise(r=>s.listen(0,'127.0.0.1',r));
    const origin='http://127.0.0.1:'+server.address().port;
    python=spawn(process.env.TEST_PYTHON||'python3',[path.join(__dirname,'../tests/real-backend-preview.py'),root,origin,'http://127.0.0.1:'+upstream.address().port+'/v1','--seed-codex-delete'],{stdio:['ignore','pipe','pipe']});
    python.stderr.on('data',chunk=>{stderr=(stderr+chunk).slice(-3000);});lines=readline.createInterface({input:python.stdout});
    const {relay}=await Promise.race([once(lines,'line').then(([line])=>JSON.parse(line)),once(python,'exit').then(()=>{throw Error(stderr);})]);
    browser=await chromium.launch({headless:true});
    const picture=img=>img.evaluate(n=>n.decode().then(()=>[n.naturalWidth,n.src.startsWith('blob:')]));
    async function login(width){
      const ctx=await browser.newContext({viewport:{width,height:812},isMobile:true,hasTouch:true,serviceWorkers:'block'});
      await ctx.route('**/*',r=>[origin,relay].includes(new URL(r.request().url()).origin)?r.continue():r.abort());
      await ctx.addInitScript(apiBase=>{window.GUITING_CONFIG={apiBase};},relay);
      const page=await ctx.newPage();page.setDefaultTimeout(9000);
      page.on('pageerror',err=>errors.push(err.message));
      page.on('request',req=>{if(req.url().endsWith('/app/stickers/recognize')&&req.method()==='POST')recognizeRequests.push(req.method());});
      page.on('request',req=>{if(req.url().includes('/app/stickers')&&req.url().includes('?'))errors.push('unexpected query');});
      await page.goto(origin+'/design-preview/?page=chat');await chooseChatTool(page,'#model-button');
      await page.locator('#relay-secret').fill('integration-relay-secret');await page.locator('#live-connect').click();
      await page.waitForFunction(()=>!document.querySelector('#connection-dialog').open&&document.querySelector('#live-toolbar').dataset.status==='online');
      return page;
    }
    const page=await login(390);
    await page.locator('#chat-back').click();await page.locator('#page-list [data-new-chat]').click();
    await page.waitForFunction(()=>document.querySelector('#chat-name').textContent==='新的日常');
    const shelf=page.locator('#sticker-shelf');
    const button=(name)=>shelf.getByRole('button',{name,exact:true});
    const snap=async name=>{if(process.env.GUITING_STICKER_QA)await page.screenshot({path:path.join(process.env.GUITING_STICKER_QA,name+'.png')});};
    await page.locator('#sticker-open').tap();
    await button('添加表情').waitFor();
    await snap('empty');
    await page.locator('#sticker-files').setInputFiles(['private.gif','other.gif'].map(name=>({name,mimeType:'image/gif',buffer:gif})));
    await button('自动识别').first().waitFor();
    assert.equal(recognizeRequests.length,0);
    await snap('vision-upload');
    await button('自动识别').first().tap();
    await button('已识别').waitFor();
    assert.equal(await shelf.getByLabel('表情名称').first().inputValue(),'贴贴');
    assert.equal(await shelf.getByLabel('表情名称').last().inputValue(),'');
    assert.equal(vision.length,1);
    assert.equal(recognizeRequests.length,1);
    assert.equal(vision[0].messages.length,2);
    const parts=vision[0].messages.at(-1).content;
    assert.equal(parts.filter(p=>p.type==='image_url').length,1);
    assert.ok(parts.find(p=>p.type==='image_url').image_url.url.startsWith('data:image/jpeg;base64,'));
    assert.ok(!JSON.stringify(vision[0]).includes('private.gif'));
    assert.equal(calls.length,0);
    await button('移除').last().tap();
    await button('保存到抽屉').tap();
    await button('预览贴贴').waitFor();
    stickerId=await shelf.locator('.ss-cell img').getAttribute('data-sticker');
    await shelf.locator('.ss-cell img[src]').waitFor();
    await snap('drawer');
    await button('管理').tap();await button('管理贴贴').tap();
    const toggle=shelf.getByRole('switch',{name:'晏川可用'});
    assert.equal(await toggle.getAttribute('aria-checked'),'false');
    assert.equal(recognizeRequests.length,1);
    await button('自动识别').tap();
    await button('采用').waitFor();
    assert.equal(await shelf.getByLabel('表情名称').inputValue(),'贴贴');
    assert.equal(await toggle.getAttribute('aria-checked'),'false');
    await snap('vision-edit');
    await button('返回').tap();await button('管理贴贴').tap();
    assert.equal(await button('已识别').isDisabled(),true);
    assert.equal(recognizeRequests.length,2);
    await button('采用').tap();
    assert.equal(await shelf.getByLabel('表情名称').inputValue(),'摸摸头');
    await toggle.tap();
    await snap('manage');await button('保存').tap();
    await button('管理摸摸头').waitFor();
    await button('完成').tap();await button('关闭表情包').tap();
    await page.locator('#message-input').fill('今天也想跟你打个招呼');
    await page.locator('#sticker-open').tap();await button('预览摸摸头').tap();
    await shelf.locator('.ss-preview[src]').waitFor();
    assert.deepEqual(await picture(shelf.locator('.ss-preview')),[16,true]);
    await snap('preview');await button('一起发送').tap();
    await page.locator('#messages .ai img.gt-sticker[src]').waitFor();
    for(const role of ['human','ai'])assert.deepEqual(await picture(page.locator('#messages .'+role+' img.gt-sticker')),[16,true]);
    assert.equal(await page.locator('#message-input').inputValue(),'');
    assert.ok(!(await page.locator('#messages').innerText()).includes('[sticker:'));
    const prompt=JSON.stringify(calls[0].messages);
    assert.ok(prompt.includes('【表情包：摸摸头】')&&prompt.includes(stickerId)&&!prompt.includes('data:image')&&!prompt.includes('private.gif'));
    await snap('chat');
    const second=await login(320);
    await chooseChatTool(second,'#sticker-tool');
    const other=second.locator('#sticker-shelf');
    await other.getByRole('button',{name:'预览摸摸头'}).waitFor();
    assert.equal(await other.evaluate(n=>n.scrollWidth<=n.clientWidth+1&&n.getBoundingClientRect().right<=innerWidth),true);
    await other.getByRole('button',{name:'预览摸摸头'}).tap();
    await other.getByText('管理这张表情').tap();
    assert.equal(await other.getByRole('button',{name:'自动识别',exact:true}).isVisible(),true);
    assert.equal(await other.evaluate(n=>n.scrollWidth<=n.clientWidth+1),true);
    await other.getByRole('switch').tap();
    await other.getByText('保存',{exact:true}).tap();
    await other.getByText('已保存。').waitFor();
    await page.locator('#sticker-open').tap();await button('晏川可用').tap();
    await shelf.getByText(/在管理中打开/).waitFor();
    await button('仅我').tap();await button('预览摸摸头').tap();await button('发送表情').tap();
    await page.waitForFunction(()=>document.querySelectorAll('#messages article.ai .message-content').length===2&&
      !document.querySelector('#messages article.ai:last-of-type .live-message-state'));
    assert.equal(await page.locator('#messages .ai img.gt-sticker').count(),1);
    assert.equal(await page.locator('#messages .human img.gt-sticker').count(),2);
    assert.equal(await page.locator('#messages .human .gt-sticker-only img.gt-sticker').count(),1);
    assert.ok(!(await page.locator('#conversation-list').textContent()).includes('[sticker:'));
    assert.equal(calls.length,2);
    assert.ok(!JSON.stringify(calls[1].messages).includes(stickerId));
    await page.reload();await page.locator('#messages .human img.gt-sticker[src]').last().waitFor();
    await page.locator('#sticker-open').tap();await button('管理').tap();await button('管理摸摸头').tap();
    assert.equal(recognizeRequests.length,2);
    await button('自动识别').tap();
    await shelf.getByText(/没能识别这张图/).waitFor();
    assert.equal(await shelf.getByLabel('表情名称').inputValue(),'摸摸头');
    assert.equal(await toggle.getAttribute('aria-checked'),'false');
    page.once('dialog',d=>d.accept());await button('删除').tap();await shelf.getByText('已移除表情。').waitFor();
    assert.equal(await page.locator('#messages img.gt-sticker[src]').count(),0);
    await button('关闭表情包').tap();await page.reload();
    await page.locator('#messages img[data-failed]').first().waitFor({state:'attached'});
    assert.equal(vision.length,3);
    assert.equal(recognizeRequests.length,3);
    assert.deepEqual(errors,[]);
  }catch(e){
    for(const c of browser?.contexts()||[])for(const p of c.pages())console.log((await p.locator('body').innerText()).slice(-520));
    console.log(errors);throw e;
  }finally{
    await browser?.close();if(python&&python.exitCode===null){python.kill('SIGTERM');await once(python,'exit');}
    lines?.close();for(const s of [server,upstream])await new Promise(r=>s.close(r));
  }
});
