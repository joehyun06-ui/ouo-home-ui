const {chooseChatTool,chooseMessageAction} = require('./chat-controls.browser.cjs');
const {test}=require('node:test');
const assert=require('node:assert/strict');
const http=require('node:http');
const path=require('node:path');
const {spawn}=require('node:child_process');
const {once}=require('node:events');
const readline=require('node:readline');
const {chromium,webkit}=require('playwright');
const {createPreview}=require('../scripts/provider-settings-preview.cjs');

for (const engine of [webkit,chromium])test(engine.name()+' edit a real branch, lose version receipt and read the new Chinese trace',{timeout:90000},async()=>{
  const backendRoot=process.env.GUITING_BACKEND_ROOT;assert.ok(backendRoot,'set GUITING_BACKEND_ROOT');
  const calls=[],frames=[],errors=[];
  const upstream=http.createServer(async(req,res)=>{
    if(req.url==='/v1/models'){res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify({data:[{id:'integration-model-a'}]}));return;}
    if(req.url!=='/v1/chat/completions'){res.writeHead(404).end();return;}
    const chunks=[];for await(const chunk of req)chunks.push(chunk);calls.push(JSON.parse(Buffer.concat(chunks).toString()));
    const call=calls.at(-1),question=call.messages.at(-1).content;
    if(!call.stream) {
      const content=call.messages[0].content.includes('标注最后一句')?JSON.stringify({extra:[],why:{}}):JSON.stringify({voice:'灯下的纸月亮。',response_mode:'share'});
      if(content.includes('纸月亮'))await new Promise(resolve=>setTimeout(resolve,2200));
      res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify({choices:[{message:{role:'assistant',content},finish_reason:'stop'}]}));return;
    }
    res.writeHead(200,{'Content-Type':'text/event-stream'});
    for(const content of [`新回答 · ${question}`]){res.write('data: '+JSON.stringify({choices:[{index:0,delta:{content},finish_reason:null}]})+'\n\n');await new Promise(resolve=>setTimeout(resolve,40));}
    res.end('data: {"choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}\n\ndata: {"choices":[],"usage":{"prompt_tokens":12,"completion_tokens":6,"total_tokens":18}}\n\ndata: [DONE]\n\n');
  });
  const staticServer=createPreview({fixture:false});let backendUrl='',loseVersion=true;const proxyRequests=[];
  // Same-origin deployment transport, with a synthetic protection cookie. The
  // upstream is still the real P3 service, including its SSE and SQLite store.
  const server=http.createServer((req,res)=>{
    if(!req.url.startsWith('/design-preview/relay/')){staticServer.emit('request',req,res);return;}
    if(!req.headers.cookie?.includes('preview_test_session=yes')){res.writeHead(401).end();return;}
    const target=new URL(req.url.slice('/design-preview/relay'.length),backendUrl);
    proxyRequests.push({method:req.method,path:target.pathname});
    const upstreamRequest=http.request(target,{method:req.method,headers:{...req.headers,host:target.host}},response=>{
      if(loseVersion&&target.pathname.endsWith('/versions')&&response.statusCode===200){
        loseVersion=false;response.resume();res.writeHead(502).end('gateway');return;
      }
      res.writeHead(response.statusCode,{...response.headers,'Cache-Control':'private, no-store, no-transform'});response.pipe(res);
    });
    upstreamRequest.on('error',()=>{if(!res.headersSent)res.writeHead(502);res.end();});res.on('close',()=>upstreamRequest.destroy());req.pipe(upstreamRequest);
  });let browser,python,lines,stderr='';
  try {
    await new Promise(resolve=>upstream.listen(0,'127.0.0.1',resolve));await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    const origin=`http://127.0.0.1:${server.address().port}`;
    python=spawn(process.env.TEST_PYTHON||'python3',[path.join(__dirname,'../tests/real-backend-preview.py'),backendRoot,origin,`http://127.0.0.1:${upstream.address().port}/v1`,'--seed-codex-delete','--trace-state'],{stdio:['ignore','pipe','pipe']});
    python.stderr.on('data',chunk=>{stderr=(stderr+chunk).slice(-14000);});lines=readline.createInterface({input:python.stdout});
    const ready=await Promise.race([once(lines,'line').then(([line])=>JSON.parse(line)),once(python,'exit').then(([code])=>{throw Error(`backend exited ${code}: ${stderr}`);}),once(python,'error').then(([error])=>{throw error;})]);
    backendUrl=ready.relay;
    browser=await engine.launch({headless:true,...(process.env.TEST_CHROME?{executablePath:process.env.TEST_CHROME}:{}),args:[]});
    const context=await browser.newContext({hasTouch:true,isMobile:true,viewport:{width:390,height:844},serviceWorkers:'block'});
    await context.route('**/*',route=>[origin,ready.relay].includes(new URL(route.request().url()).origin)?route.continue():route.abort());
    await context.addCookies([{name:'preview_test_session',value:'yes',url:origin}]);
    await context.addInitScript(config=>{window.GUITING_CONFIG=config;},{apiBase:ready.relay,previewApiBase:origin+'/design-preview/relay'});
    const page=await context.newPage();page.on('pageerror',error=>errors.push(error.message));
    if(engine===chromium){const cdp=await context.newCDPSession(page);await cdp.send('Network.enable');cdp.on('Network.eventSourceMessageReceived',event=>{try{frames.push(JSON.parse(event.data));}catch{}});}
    await page.goto(origin+'/design-preview/index.html?page=chat');await chooseChatTool(page,'#model-button');
    await page.locator('#relay-secret').fill('integration-relay-secret');await page.locator('#live-connect').click();
    await page.waitForFunction(()=>!document.querySelector('#connection-dialog').open && document.querySelector('#live-toolbar').dataset.status==='online');
    await page.locator('#chat-back').click();await page.locator('#page-list [data-new-chat]').click();
    await page.waitForFunction(()=>document.querySelector('#chat-name').textContent==='新的日常');
    const send=async msg=>{
      await page.locator('#message-input').fill(msg);await page.waitForFunction(()=>!document.querySelector('#send-button').disabled);await page.locator('#send-button').click();
    };
    const prefix='现在几点',oldText='今天几号',edit='好想你啊',second='我想吃草莓冰淇淋';
    const main=page.locator('#messages');
    const question=main.locator('.human').last();
    const submit=async value=>{
      await page.waitForFunction(()=>document.querySelector('#live-toolbar').dataset.idle==='true'&&document.querySelector('#send-button').dataset.action==='send');
      await chooseMessageAction(question,'编辑');
      if(value===edit){
        await page.locator('#message-action-confirm').tap();
        assert.match(await page.locator('#message-action-feedback').textContent(),/没有变化/);
        await page.locator('#message-action-text').dispatchEvent('compositionstart');
        await page.locator('#message-action-confirm').tap();
        assert.match(await page.locator('#message-action-feedback').textContent(),/输入法/);
        await page.locator('#message-action-text').dispatchEvent('compositionend');
        assert.equal(proxyRequests.filter(r=>r.path.endsWith('/versions')).length,0);
      }
      await page.locator('#message-action-text').fill(value);
      await page.locator('#message-action-confirm').tap();
      await page.waitForFunction(()=>!document.querySelector('#message-action-dialog').open||document.querySelector('#message-action-feedback').textContent);
      assert.equal(await page.locator('#message-action-feedback').innerText(),'');
      await main.getByText('新回答 · '+value,{exact:true}).waitFor({timeout:8000});
      // A complete text delta can precede the canonical row and its trace handle.
      await page.waitForFunction(()=>Number([...document.querySelectorAll('#messages .message.ai')].at(-1)?.dataset.messageId)>0&&
        document.querySelector('#live-toolbar').dataset.idle==='true');
      await main.locator('.inner-trace summary').waitFor({timeout:4000});
      assert.equal(await main.locator('.inner-trace').evaluate(el=>el.open),false);
      assert.equal(await question.locator('.message-content').textContent(),value);
      assert.equal(await main.getByText(oldText,{exact:true}).count(),0);
      assert.equal(calls.at(-1).messages.at(-1).content,value);
      assert.ok(!JSON.stringify(calls.at(-1)).includes(oldText));
      assert.equal(await main.getByText(prefix,{exact:true}).count(),1);
      assert.ok(JSON.stringify(calls.at(-1)).includes(prefix));
    };
    await send(prefix);await main.getByText('新回答 · '+prefix,{exact:true}).waitFor();
    await page.waitForFunction(()=>document.querySelector('#live-toolbar').dataset.idle==='true');
    await send(oldText);await main.getByText('新回答 · '+oldText,{exact:true}).waitFor();
    await page.waitForFunction(()=>document.querySelector('#live-toolbar').dataset.idle==='true');
    assert.equal(await main.locator('.inner-trace').count(),0);
    await page.locator('#message-input').fill('原分支的草稿');
    await submit(edit);
    const trace=main.locator('.inner-trace summary');
    assert.equal(await trace.count(),1);
    // This short thought is its own preview. Waiting for the text alone
    // can reload the page before the explicit full read has even returned.
    const short=main.locator('.inner-trace');
    await short.locator('.trace-preview').getByText('灯下的纸月亮。').waitFor();
    assert.equal(await short.locator('.trace-sheet').getAttribute('lang'),null);
    await trace.tap();
    await short.locator('.trace-sheet[lang="zh-CN"]').waitFor({state:'attached'});
    assert.equal(await short.evaluate(el=>el.open),true);
    assert.equal(await short.locator('.trace-preview').innerText(),'灯下的纸月亮。');
    assert.equal(await short.locator('.trace-original').textContent(),'');
    await page.reload();
    await main.getByText('新回答 · '+edit,{exact:true}).waitFor();
    await submit(second);
    assert.equal(await trace.count(),1);
    await short.locator('.trace-preview').getByText('灯下的纸月亮。').waitFor();
    await page.reload();
    await main.getByText('新回答 · '+second,{exact:true}).waitFor();
    const switchVersion=async (dir,value)=>{
      await question.getByRole('button',{name:dir+'一个版本'}).tap();
      await main.getByText('新回答 · '+value,{exact:true}).waitFor();
    };
    await switchVersion('上',edit);await switchVersion('上',oldText);
    assert.equal(await page.locator('#message-input').inputValue(),'原分支的草稿');
    await switchVersion('下',edit);await switchVersion('下',second);
    assert.equal(proxyRequests.filter(r=>r.path.endsWith('/versions')).length,2);
    assert.equal(proxyRequests.filter(r=>r.path==='/app/send').length,4);
    assert.equal(calls.filter(x=>x.stream).length,4);
    assert.ok(!JSON.stringify(frames).includes('灯下的纸月亮。'));
    assert.deepEqual(errors,[]);await context.close();
  } catch(err){console.log(calls.map(c=>[c.stream,c.messages.length]),proxyRequests.slice(-8),errors);throw err;}
  finally {await browser?.close();if(python&&python.exitCode===null){python.kill('SIGTERM');await once(python,'exit');}lines?.close();await new Promise(resolve=>server.close(resolve));await new Promise(resolve=>upstream.close(resolve));}
});
