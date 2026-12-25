/* Real isolated P3, ordinary chat transport and model routing. No microphone or external API. */
const {test}=require('node:test');
const assert=require('node:assert/strict');
const http=require('node:http'),path=require('node:path');
const {spawn}=require('node:child_process');
const {once}=require('node:events');
const readline=require('node:readline');
const {chromium}=require('playwright');
const {createPreview}=require('../scripts/provider-settings-preview.cjs');
const {chooseChatTool}=require('./chat-controls.browser.cjs');
test('Web call · mobile shell, current API session, dictation, interruption, text continuity and lifecycle',{timeout:75000},async()=>{
  const root=process.env.GUITING_BACKEND_ROOT;assert.ok(root,'set GUITING_BACKEND_ROOT');
  let browser,python,lines,stderr='',page;
  const errors=[],traffic=[],models=[];
  const upstream=http.createServer(async(req,res)=>{
    if(req.url==='/v1/models'){res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify({data:[{id:'integration-model-a'}]}));return;}
    if(req.url!=='/v1/chat/completions'){res.writeHead(404).end();return;}
    const chunks=[];for await(const chunk of req)chunks.push(chunk);
    const body=JSON.parse(Buffer.concat(chunks));
    if(!body.stream){
      res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify({choices:[{message:{role:'assistant',content:'{"extra":[],"why":{}}'},finish_reason:'stop'}]}));return;
    }
    models.push(body);res.writeHead(200,{'Content-Type':'text/event-stream'});
    for(const content of ['我在，','你接着说。'])res.write('data: '+JSON.stringify({choices:[{index:0,delta:{content},finish_reason:null}]})+'\n\n');
    res.end('data: {"choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n');
  });
  const server=createPreview({fixture:false});
  try{
    for(const s of [server,upstream])await new Promise(r=>s.listen(0,'127.0.0.1',r));
    const origin='http://127.0.0.1:'+server.address().port;
    python=spawn(process.env.TEST_PYTHON||'python3',[path.join(__dirname,'../tests/real-backend-preview.py'),root,origin,'http://127.0.0.1:'+upstream.address().port+'/v1','--seed-codex-delete'],{stdio:['ignore','pipe','pipe']});
    python.stderr.on('data',chunk=>{stderr=(stderr+chunk).slice(-3000);});lines=readline.createInterface({input:python.stdout});
    const {relay,codexSession}=await Promise.race([once(lines,'line').then(([line])=>JSON.parse(line)),once(python,'exit').then(()=>{throw Error(stderr);})]);
    browser=await chromium.launch({headless:true});
    const ctx=await browser.newContext({viewport:{width:390,height:812},isMobile:true,hasTouch:true,serviceWorkers:'block'});
    await ctx.route('**/*',r=>[origin,relay].includes(new URL(r.request().url()).origin)?r.continue():r.abort());
    await ctx.addInitScript(apiBase=>{
      window.GUITING_CONFIG={apiBase};
      window.mics=0;
      window.SpeechRecognition=class{
        start(){window.mics++;window.activeMic=this;}
        abort(){window.mics--;if(window.activeMic===this)window.activeMic=null;}
      };
      window.dictate=text=>{
        const r=window.activeMic;if(!r)throw Error('not listening');
        const row=[{transcript:text}];row.isFinal=true;
        r.onspeechstart?.();r.onresult?.({results:[row],resultIndex:0});
      };
    },relay);
    page=await ctx.newPage();page.setDefaultTimeout(8000);
    page.on('pageerror',err=>errors.push(err.message));
    page.on('response',r=>{if(r.url().includes('/app/calls')&&r.status()>=400)errors.push(r.status());});
    page.on('request',r=>{if(r.method()==='POST'&&/\/app\/(calls|send|elevenlabs)(\/.*)?$/.test(r.url()))traffic.push(r.postDataJSON());});
    const $=s=>page.locator(s);
    const snap=async name=>{if(process.env.GUITING_CALL_QA)await page.screenshot({path:path.join(process.env.GUITING_CALL_QA,'wc-'+name+'.png')});};
    await page.goto(origin+'/design-preview/?page=chat');await chooseChatTool(page,'#model-button');
    await $('#relay-secret').fill('integration-relay-secret');await $('#live-connect').click();
    await page.waitForFunction(()=>!document.querySelector('#connection-dialog').open&&document.querySelector('#live-toolbar').dataset.status==='online');
    await $('#chat-back').click();await $('#page-list [data-new-chat]').click();
    await page.waitForFunction(()=>document.querySelector('#chat-name').textContent==='新的日常');
    await $('#message-input').fill('原来的文字草稿');
    await chooseChatTool(page,'#web-call-tool');
    await $('#wc-dial:enabled').waitFor();
    assert.equal(await page.evaluate(()=>window.mics),0);
    assert.equal(await $('#wc-incoming').isChecked(),false);
    await snap('setup');await $('#wc-incoming').check();await $('#wc-incoming:enabled').waitFor();
    assert.equal(await $('#wc-incoming').isChecked(),true);
    await $('#wc-dial').tap();await $('#wc-hang').waitFor();
    const dictate=t=>page.evaluate(x=>window.dictate(x),t);
    await dictate('这是听错的一句');
    await $('#wc-input').tap();await $('#wc-input').fill('这是修正的那句');
    await $('#wc-send').tap();
    await $('#wc-captions p[data-side=ai]').getByText('我在，你接着说。').waitFor();
    await $('#wc-stop').waitFor({state:'hidden'});
    assert.equal(models.length,1);
    assert.match(JSON.stringify(models[0]),/归汀网页电话/);
    assert.doesNotMatch(JSON.stringify(models[0]),/听错的一句/);
    assert.equal(await $('#message-input').inputValue(),'原来的文字草稿');
    assert.equal(await $('#call-dialog').evaluate(e=>e.getBoundingClientRect().x),0);
    await snap('talk');
    await page.evaluate(()=>document.documentElement.dataset.relicTheme='clean');
    await snap('clean');
    await $('#wc-quiet').tap();assert.equal(await page.evaluate(()=>window.mics),0);
    await snap('quiet');
    await $('#wc-quiet').tap();assert.equal(await page.evaluate(()=>window.mics),1);
    await dictate('今天的天气真好');
    await page.waitForFunction(()=>document.querySelectorAll('#wc-captions p[data-side=ai]').length===2);
    assert.equal(models.length,2);
    await page.evaluate(()=>window.dispatchEvent(new Event('offline')));
    await $('#wc-resume').waitFor();assert.equal(await page.evaluate(()=>window.mics),0);
    await page.evaluate(()=>window.dispatchEvent(new Event('online')));
    await page.waitForFunction(()=>document.querySelector('#live-toolbar').dataset.status==='online');
    await $('#wc-resume').tap();await $('#wc-resume').waitFor({state:'hidden'});
    assert.equal(await page.evaluate(()=>window.mics),1);
    await dictate('这一句不要发送');
    await $('#wc-hang').tap();await $('#call-dialog').waitFor({state:'hidden'});
    assert.equal(await page.evaluate(()=>window.mics),0);
    assert.equal(await $('#message-input').inputValue(),'原来的文字草稿');
    await $('#message-input').fill('挂断以后继续聊');
    await $('#send-button').click();
    await page.waitForFunction(()=>document.querySelector('#messages').innerText.includes('挂断以后继续聊'));
    await page.waitForFunction(()=>document.querySelectorAll('#messages .message.ai').length>=3);
    assert.equal(models.length,3);
    const ordinary=JSON.stringify(models[2]);
    assert.match(ordinary,/今天的天气真好/);assert.doesNotMatch(ordinary,/归汀网页电话/);
    assert.equal(traffic.filter(a=>a.call).length,2);
    assert.equal(traffic.filter(a=>a.action==='speak').length,0);
    assert.equal(traffic.filter(a=>a.action==='end').length,1);
    assert.equal(traffic.filter(a=>a.action==='start').length,1);
    // Simulate an iOS process killed after start: no pagehide and no end.
    const abandoned={...traffic.find(a=>a.action==='start'),key:require('node:crypto').randomUUID()};
    const orphan=await ctx.request.post(relay+'/app/calls',{data:abandoned,headers:{Authorization:'Bearer integration-relay-secret'}});
    assert.equal(orphan.status(),200);
    await chooseChatTool(page,'#web-call-tool');await $('#wc-release:enabled').waitFor();
    assert.equal(await $('#wc-dial').isEnabled(),false);
    assert.equal(await page.evaluate(()=>window.mics),0);
    await $('#wc-release').tap();await $('#wc-dial:enabled').waitFor();
    assert.equal(traffic.filter(a=>a.action==='release').length,1);
    assert.equal(traffic.filter(a=>a.action==='start').length,1);
    assert.equal(models.length,3);
    assert.equal(await page.evaluate(()=>window.mics),0);
    await $('#wc-source').selectOption('type');await $('#wc-dial').tap();await $('#wc-hang').waitFor();
    assert.equal(await page.evaluate(()=>window.mics),0);
    await page.evaluate(()=>window.dispatchEvent(new Event('guiting:privacy-change')));
    await $('#call-dialog').waitFor({state:'hidden'});
    // The same toolbar still opens the old recording dialog in a capable Codex session.
    assert.equal(await $('#call-button').evaluate(e=>e.hidden),true);
    await $('#chat-back').click();
    await $('#conversation-list [data-session-id="'+codexSession+'"]').click();
    await page.waitForFunction(()=>!document.querySelector('#call-button').hidden);
    await chooseChatTool(page,'#call-button');
    await $('.voice-question[open] .voice-record').waitFor();
    assert.equal(await $('#call-dialog').isVisible(),false);
    await $('.voice-question .voice-close').click();
    await chooseChatTool(page,'#web-call-tool');await $('#wc-dial:enabled').waitFor();
    assert.match(await $('#wc-route').innerText(),/Codex/);
    await $('#wc-source').selectOption('type');
    await $('#wc-dial').tap();await $('#wc-hang').waitFor();
    assert.equal(await $('.voice-question[open]').count(),0);
    assert.equal(await page.evaluate(()=>window.mics),0);
    await $('#wc-hang').tap();
    assert.deepEqual(errors,[]);
  }catch(e){
    if(page){console.log((await page.locator('body').innerText()).slice(-430),errors,traffic.map(t=>t.action||'send'),models.length);try{await page.screenshot({path:'test-artifacts/wc-debug.png'});}catch{}}
    throw e;
  }finally{
    await browser?.close();if(python&&python.exitCode===null){python.kill('SIGTERM');await once(python,'exit');}
    lines?.close();for(const s of [server,upstream])await new Promise(r=>s.close(r));
  }
});
