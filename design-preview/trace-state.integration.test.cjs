const {chooseChatTool} = require('./chat-controls.browser.cjs');
const {test}=require('node:test');
const assert=require('node:assert/strict');
const http=require('node:http');
const path=require('node:path');
const {spawn}=require('node:child_process');
const {once}=require('node:events');
const readline=require('node:readline');
const {chromium}=require('playwright');
const {createPreview}=require('../scripts/provider-settings-preview.cjs');

test('Natural and companion cards with an isolated API and real SQLite',{timeout:90000},async()=>{
  const backendRoot=process.env.GUITING_BACKEND_ROOT;assert.ok(backendRoot,'set GUITING_BACKEND_ROOT');
  const calls=[],frames=[],errors=[];
  const upstream=http.createServer(async(req,res)=>{
    if(req.url==='/v1/models'){res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify({data:[{id:'integration-model-a'}]}));return;}
    if(req.url!=='/v1/chat/completions'){res.writeHead(404).end();return;}
    const chunks=[];for await(const chunk of req)chunks.push(chunk);calls.push(JSON.parse(Buffer.concat(chunks).toString()));
    if(!calls.at(-1).stream) {
      const content=calls.at(-1).messages[0].content.includes('标注最后一句')?JSON.stringify({extra:[],why:{}}):JSON.stringify({voice:'灯下的纸月亮。那一刻，忽然想多留一会儿。',summary:'想留下灯下的片刻。',response_mode:'listen'});
      res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify({choices:[{message:{role:'assistant',content},finish_reason:'stop'}]}));return;
    }
    res.writeHead(200,{'Content-Type':'text/event-stream'});
    // Companion mode delivers this public character prose in the same
    // stream as the reply. Neither the header nor its fragments reach chat.
    const inline=calls.at(-1).messages.some(message=>String(message.content).includes('<gt-heart>'));
    const parts=inline?['<gt-he','art>{"voice":"我听见了那声嗯。喉咙跟着松了松。","summary":"听见那声嗯，喉咙松了松。"}</gt-heart>\n']:[];
    for(const content of [...parts,`第 ${calls.length} 次回答。`]){res.write('data: '+JSON.stringify({choices:[{index:0,delta:{content},finish_reason:null}]})+'\n\n');await new Promise(resolve=>setTimeout(resolve,40));}
    res.end('data: {"choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}\n\ndata: {"choices":[],"usage":{"prompt_tokens":12,"completion_tokens":6,"total_tokens":18}}\n\ndata: [DONE]\n\n');
  });
  const staticServer=createPreview({fixture:false});let backendUrl='',loseSendResponse=false;const proxyRequests=[];
  // Same-origin deployment transport, with a synthetic protection cookie. The
  // upstream is still the real P3 service, including its SSE and SQLite store.
  const server=http.createServer((req,res)=>{
    if(!req.url.startsWith('/design-preview/relay/')){staticServer.emit('request',req,res);return;}
    if(!req.headers.cookie?.includes('preview_test_session=yes')){res.writeHead(401).end();return;}
    const target=new URL(req.url.slice('/design-preview/relay'.length),backendUrl);
    proxyRequests.push({method:req.method,path:target.pathname});
    const upstreamRequest=http.request(target,{method:req.method,headers:{...req.headers,host:target.host}},response=>{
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
    browser=await chromium.launch({headless:true,...(process.env.TEST_CHROME?{executablePath:process.env.TEST_CHROME}:{}),args:['--no-sandbox']});
    const context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'});
    await context.route('**/*',route=>[origin,ready.relay].includes(new URL(route.request().url()).origin)?route.continue():route.abort());
    await context.addCookies([{name:'preview_test_session',value:'yes',url:origin}]);
    await context.addInitScript(config=>{window.GUITING_CONFIG=config;},{apiBase:ready.relay,previewApiBase:origin+'/design-preview/relay'});
    const page=await context.newPage();page.on('pageerror',error=>errors.push(error.message));
    const cdp=await context.newCDPSession(page);await cdp.send('Network.enable');cdp.on('Network.eventSourceMessageReceived',event=>{try{frames.push(JSON.parse(event.data));}catch{}});
    await page.goto(origin+'/design-preview/index.html?page=chat');await chooseChatTool(page,'#model-button');
    await page.locator('#relay-secret').fill('integration-relay-secret');await page.locator('#live-connect').click();
    await page.waitForFunction(()=>!document.querySelector('#connection-dialog').open && document.querySelector('#live-toolbar').dataset.status==='online');
    await page.locator('#chat-back').click();await page.locator('#page-list [data-new-chat]').click();
    await page.waitForFunction(()=>document.querySelector('#chat-name').textContent==='新的日常');
    const send=async msg=>{
      await page.locator('#message-input').fill(msg);await page.waitForFunction(()=>!document.querySelector('#send-button').disabled);await page.locator('#send-button').click();
    };
    await send('再次意识到孤独');
    await page.locator('#messages').getByText('第 3 次回答。',{exact:true}).waitFor();
    const title=page.locator('.inner-trace summary');
    await title.scrollIntoViewIfNeeded();
    await page.locator('.trace-preview').getByText('想留下灯下的片刻。').waitFor();
    assert.equal(await title.evaluate(el=>el.closest('details').open),false);
    assert.equal(await page.locator('.trace-original').textContent(),'');
    assert.equal(await title.evaluate(el=>el.getBoundingClientRect().bottom<=el.closest('article').querySelector('.bubble').getBoundingClientRect().top+1),true);
    await title.click();await page.locator('.trace-original').getByText('灯下的纸月亮。').waitFor();
    assert.equal(await page.locator('.inner-trace button').count(),0);
    assert.ok(calls[1].messages[0].content.includes('直接用自然的简体中文'));
    assert.ok(!JSON.stringify(calls[2]).includes('心迹写作规则'));
    await send('我想吃草莓冰淇淋。');
    await page.locator('#messages').getByText('第 5 次回答。',{exact:true}).waitFor();
    assert.equal(calls.length,5);
    assert.ok(!JSON.stringify(calls).includes('灯下的纸月亮。'));
    assert.ok(!JSON.stringify(frames).includes('灯下的纸月亮。'));
    await page.reload();await title.click();await page.locator('.trace-original').getByText('灯下的纸月亮。').waitFor();
    assert.equal(await title.count(),1);
    assert.equal(await page.locator('.inner-trace button').count(),0);
    assert.equal(proxyRequests.filter(r=>r.path.endsWith('/translate')).length,0);assert.deepEqual(errors,[]);
    const switchMode=async (from,to)=>{
      await page.locator('#chat-back').click();
      await page.locator('#page-list .workspace-back').click();
      await page.locator('[data-relic-action="settings"]').click();
      const waitMode=value=>page.waitForFunction(v=>{
        const field=document.getElementById('trace-cadence');return !field.disabled&&field.value===v;
      },value);
      await waitMode(from);
      await page.locator('#trace-cadence').selectOption(to);
      await waitMode(to);
      await page.locator('#page-profile .workspace-back').click();
      await page.locator('[data-relic-action="chat"]').click();
    };
    await switchMode('natural','companion');
    await send('嗯');
    await page.locator('#messages').getByText('第 6 次回答。',{exact:true}).waitFor();
    assert.equal(calls.length,6);
    assert.ok(calls[5].stream&&calls[5].messages.some(m=>String(m.content).includes('<gt-heart>')));
    const second=page.locator('.inner-trace').nth(1);
    await second.locator('.trace-preview').getByText('听见那声嗯，喉咙松了松。').waitFor();
    assert.equal(await second.locator('.trace-original').textContent(),'');
    await title.nth(1).click();
    await second.locator('.trace-original').getByText('我听见了那声嗯。').waitFor();
    assert.equal(await second.locator('..').locator('.bubble').innerText(),'第 6 次回答。');
    await page.reload();
    await title.nth(1).waitFor();
    const readMode=async (mode,turn)=>{
      // Text may appear before the stream has committed this reply. Only the
      // completed message for this turn owns the corresponding process panel.
      const report=page.locator('#messages article.ai').filter({hasText:turn}).locator('.reply-process');
      await report.locator(':scope > summary').click();
      const tech=report.locator('.process-tech');
      await tech.waitFor();
      if(!await tech.evaluate(el=>el.open)) await tech.locator('summary').click();
      await tech.locator('dl').waitFor();
      assert.ok((await tech.innerText()).includes(mode+' · '));
      await report.locator(':scope > summary').click();
    };
    await readMode('常伴','第 6 次回答。');
    await switchMode('companion','natural');
    await send('嗯');
    await page.locator('#messages').getByText('第 7 次回答。',{exact:true}).waitFor();
    assert.equal(await title.count(),2);
    assert.equal(calls.length,7);
    assert.ok(calls[6].stream);
    await readMode('自然','第 7 次回答。');
    assert.ok(!JSON.stringify([calls,frames]).includes('灯下的纸月亮。'));
    assert.ok(!JSON.stringify([calls,frames]).includes('想留下灯下的片刻。'));
    assert.doesNotMatch(JSON.stringify([calls,frames]),/我听见了那声嗯。|听见那声嗯，喉咙松了松。/);
    assert.doesNotMatch(JSON.stringify(frames),/<gt-heart>/);
    assert.deepEqual(errors,[]);
    await context.close();
  } catch(err){console.log(calls.map(c=>[c.stream,c.messages.length]),proxyRequests.slice(-8),errors);throw err;}
  finally {await browser?.close();if(python&&python.exitCode===null){python.kill('SIGTERM');await once(python,'exit');}lines?.close();await new Promise(resolve=>server.close(resolve));await new Promise(resolve=>upstream.close(resolve));}
});