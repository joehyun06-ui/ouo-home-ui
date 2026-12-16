const {chooseChatTool, chooseMessageAction} = require('./chat-controls.browser.cjs');
const fs=require('node:fs');
const {test}=require('node:test');
const assert=require('node:assert/strict');
const http=require('node:http');
const path=require('node:path');
const {spawn}=require('node:child_process');
const {once}=require('node:events');
const readline=require('node:readline');
const {chromium}=require('playwright');
const {createPreview}=require('../scripts/provider-settings-preview.cjs');

test('new shell uses real P3 sessions, SQLite, authenticated SSE and resume',{timeout:90000},async()=>{
  const backendRoot=process.env.GUITING_BACKEND_ROOT;assert.ok(backendRoot,'set GUITING_BACKEND_ROOT');
  const calls=[],frames=[],errors=[];let cancelledConnection=false,waitForStop=false,loseVersionResponse=false,loseConfirmation=false;
  const upstream=http.createServer(async(req,res)=>{
    if(req.url==='/v1/models'){res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify({data:[{id:'integration-model-a'}]}));return;}
    if(req.url!=='/v1/chat/completions'){res.writeHead(404).end();return;}
    const chunks=[];for await(const chunk of req)chunks.push(chunk);calls.push(JSON.parse(Buffer.concat(chunks).toString()));
    res.writeHead(200,{'Content-Type':'text/event-stream'});
    if(waitForStop){
      waitForStop=false;
      res.write(': connected\n\n');
      return;
    }
    if(calls.at(-1).messages.at(-1).content==='停止验收'){
      res.on('close',()=>{cancelledConnection=true;});
      res.write('data: '+JSON.stringify({choices:[{index:0,delta:{content:'已经收到的半段回复'},finish_reason:null}]})+'\n\n');
      return; // Stay open until the real API runtime closes its provider request.
    }
    for(const content of (calls.length===1?['哈','哈','，新界面真实联调完成。']:[`第 ${calls.length} 次回答。`])){res.write('data: '+JSON.stringify({choices:[{index:0,delta:{content},finish_reason:null}]})+'\n\n');await new Promise(resolve=>setTimeout(resolve,40));}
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
    if(loseConfirmation&&req.method==='GET'&&target.pathname==='/app/sessions'){
      loseConfirmation=false;res.writeHead(504).end();return;
    }
    const upstreamRequest=http.request(target,{method:req.method,headers:{...req.headers,host:target.host}},response=>{
      if(loseVersionResponse&&req.method==='POST'&&target.pathname.endsWith('/versions')&&response.statusCode===200){
        loseVersionResponse=false;loseConfirmation=true;response.resume();response.on('end',()=>res.writeHead(504).end());return;
      }
      if(loseSendResponse&&req.method==='POST'&&target.pathname==='/app/send'){
        loseSendResponse=false;response.resume();response.on('end',()=>res.writeHead(504,{'Content-Type':'application/json'}).end('{"error":"synthetic_lost_send_ack"}'));return;
      }
      res.writeHead(response.statusCode,{...response.headers,'Cache-Control':'private, no-store, no-transform'});response.pipe(res);
    });
    upstreamRequest.on('error',()=>{if(!res.headersSent)res.writeHead(502);res.end();});res.on('close',()=>upstreamRequest.destroy());req.pipe(upstreamRequest);
  });let browser,python,lines,stderr='';
  try {
    await new Promise(resolve=>upstream.listen(0,'127.0.0.1',resolve));await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    const origin=`http://127.0.0.1:${server.address().port}`;
    python=spawn(process.env.TEST_PYTHON||'python3',[path.join(__dirname,'../tests/real-backend-preview.py'),backendRoot,origin,`http://127.0.0.1:${upstream.address().port}/v1`,'--seed-codex-delete'],{stdio:['ignore','pipe','pipe']});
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
    // Server-backed settings must reach actual upstream input, not just the form.
    await page.locator('#chat-more').click();await page.locator('#session-context').click();
    await page.waitForFunction(()=>!document.querySelector('#context-save').disabled);
    await page.locator('[name="user_name"]').fill('测试小名');await page.locator('[name="project"]').fill('上下文联调');
    await page.locator('[name="tone"]').fill('自然、直接');await page.locator('[name="timezone"]').fill('Asia/Shanghai');
    await page.locator('#context-save').click();await page.getByText('已保存，从下一条消息生效。',{exact:true}).waitFor();
    fs.mkdirSync(path.join(__dirname,'../test-artifacts'),{recursive:true});await page.locator('#context-dialog').evaluate(el=>el.scrollTop=0);
    await page.screenshot({path:path.join(__dirname,'../test-artifacts/home-context-real.png')});await page.locator('#context-close').click();
    await page.locator('#message-input').fill('只在隔离后端验证新界面');await page.waitForFunction(()=>!document.querySelector('#send-button').disabled);await page.locator('#send-button').click();
    await page.locator('#messages').getByText('哈哈，新界面真实联调完成。',{exact:true}).waitFor();
    // The last text delta already contains the complete sentence. Wait for the
    // persisted numeric-ID message before asserting delivery, not just its text.
    await page.waitForFunction(()=>[...document.querySelectorAll('#messages .message.ai')].some(el=>Number(el.dataset.messageId)>0 && el.querySelector('.live-message-text')?.textContent==='哈哈，新界面真实联调完成。'));
    assert.equal(calls.length,1);assert.equal(calls[0].model,'integration-model-a');assert.equal(calls[0].stream,true);assert.deepEqual(calls[0].stream_options,{include_usage:true});
    assert.equal(await page.locator('#messages .ai .message-usage').last().isVisible(),false);
    await page.locator('#messages .ai .message-more').last().click();
    await page.locator('#message-details summary').click();
    await page.locator('#message-details').getByText('18 Token · 输入 12 · 输出 6',{exact:true}).waitFor();
    await page.getByRole('button',{name:'关闭消息操作'}).click();
    const processPanel=page.locator('#messages .ai .reply-process').first();
    assert.equal(await processPanel.evaluate(el=>el.open),false);
    await processPanel.locator(':scope > summary').click();
    assert.equal(await processPanel.locator('.process-tech').evaluate(el=>el.open),false);
    assert.match(await processPanel.locator('ol').textContent(),/请求带入 0 条历史消息/);
    await processPanel.locator('.process-tech > summary').click();
    const facts=await processPanel.locator('dl').innerText();
    assert.match(facts,/integration-model-a/);assert.match(facts,/18 Token/);
    assert.match(facts,/API 回复记录/);assert.match(facts,/时间信息/);
    assert.doesNotMatch(facts,/测试小名|上下文联调|Asia\/Shanghai/);
    await processPanel.locator(':scope > summary').click();
    assert.ok(frames.some(frame=>frame.type==='reply_delta'));assert.ok(frames.some(frame=>frame.from==='ai'&&frame.text==='哈哈，新界面真实联调完成。'));
    assert.equal(await page.locator('#messages .human').count(),1);assert.equal(await page.locator('#messages [data-message-id^="stream:"]').count(),0);
    const session=frames.find(frame=>frame.from==='human').meta.api_session;
    const contextAuth={Authorization:'Bearer integration-relay-secret','Content-Type':'application/json'};
    const contextUrl=ready.relay+`/app/sessions/${session}/context`;
    const budgetUrl=ready.relay+`/app/sessions/${session}/context-budget`;
    const budgetResponse=await fetch(budgetUrl,{headers:contextAuth});assert.equal(budgetResponse.status,200);assert.match(budgetResponse.headers.get('cache-control'),/no-store/);
    const budget=await budgetResponse.json();assert.deepEqual(budget.usage,{input_tokens:12,output_tokens:6,total_tokens:18});assert.equal(budget.context_window,null);assert.equal(budget.used_percent_estimate,null);assert.equal(budget.stale,false);
    assert.equal((await fetch(budgetUrl)).status,401);
    assert.equal((await fetch(ready.relay+'/app/sessions/does-not-exist/context-budget',{headers:contextAuth})).status,404);
    await page.locator('#chat-more').click();await page.locator('#session-budget').click();await page.getByText('API 回复用量',{exact:true}).waitFor();assert.equal(await page.locator('#budget-input').textContent(),'12');assert.equal(await page.locator('#budget-meter').isVisible(),false);
    await page.screenshot({path:path.join(__dirname,'../test-artifacts/home-budget-real.png')});await page.locator('#budget-close').click();assert.equal(calls.length,1,'budget reads must never trigger inference');
    const settingsResponse=await fetch(contextUrl,{headers:contextAuth});assert.match(settingsResponse.headers.get('cache-control'),/no-store/);
    const settings=await settingsResponse.json();assert.equal(settings.config.user_name,'测试小名');assert.equal(settings.revision,1);
    assert.equal((await fetch(contextUrl)).status,401);
    assert.equal((await fetch(contextUrl,{method:'PATCH',headers:contextAuth,body:JSON.stringify({revision:0,config:settings.config})})).status,409);
    assert.equal((await fetch(ready.relay+'/app/sessions/does-not-exist/context',{headers:contextAuth})).status,404);
    assert.ok(calls[0].messages.some(m=>m.role==='user'&&m.content.includes('上下文联调')&&m.content.includes('Asia/Shanghai')));
    assert.equal(frames.find(frame=>frame.from==='human').text,'只在隔离后端验证新界面');

    await page.locator('#message-input').fill('刷新后还在的草稿');await page.reload();await page.locator('#messages').getByText('哈哈，新界面真实联调完成。',{exact:true}).waitFor();
    assert.equal(await page.locator('#message-input').inputValue(),'刷新后还在的草稿');
    await context.setOffline(true);await page.waitForFunction(()=>document.querySelector('#live-toolbar').dataset.status==='offline');
    const final=await fetch(ready.relay+'/channel/out',{method:'POST',headers:{Authorization:'Bearer integration-relay-secret','Content-Type':'application/json'},body:JSON.stringify({type:'reply',text:'离线期间服务端保存的消息',api_session:session})});assert.equal(final.status,200);
    await context.setOffline(false);await page.locator('#messages').getByText('离线期间服务端保存的消息',{exact:true}).waitFor();
    assert.equal(await page.locator('#message-input').inputValue(),'刷新后还在的草稿');
    await chooseChatTool(page,'#chat-tools-refresh');assert.equal(await page.locator('#messages').getByText('离线期间服务端保存的消息',{exact:true}).count(),1);
    const history=await fetch(ready.relay+`/app/history?since=0&session_id=${encodeURIComponent(session)}`,{headers:{Authorization:'Bearer integration-relay-secret'}}).then(r=>r.json());
    assert.ok(history.messages.some(m=>m.text==='哈哈，新界面真实联调完成。'));assert.equal(calls.length,1,'resume never repeats inference');
    assert.ok(proxyRequests.some(r=>r.path==='/app/send'&&r.method==='POST'));assert.ok(proxyRequests.some(r=>r.path==='/app/stream'));
    // Real title PATCH persists, while the draft remains attached to its source.
    await page.locator('#chat-more').click();await page.locator('#session-rename').click();await page.locator('#rename-input').fill('可手动更改的日常');await page.locator('#rename-save').click();await page.waitForFunction(()=>!document.querySelector('#rename-dialog').open);assert.equal(await page.locator('#chat-name').textContent(),'可手动更改的日常');assert.equal(await page.locator('#message-input').inputValue(),'刷新后还在的草稿');
    await page.reload();await page.waitForFunction(()=>document.querySelector('#live-toolbar').dataset.status==='online');assert.equal(await page.locator('#chat-name').textContent(),'可手动更改的日常');
    // Share previews only the selected text, with no credential or other messages.
    await chooseMessageAction(page.locator('#messages .human').first(),'分享');assert.equal(await page.locator('#share-text').inputValue(),'只在隔离后端验证新界面');await page.getByRole('button',{name:'关闭分享',exact:true}).click();
    const originalRows=await page.locator('#sidebar-conversations [data-session-id]').count();
    // Editing and regeneration create message alternatives under this same row.
    await chooseMessageAction(page.locator('#messages .human').first(),'编辑');await page.locator('#message-action-text').fill('改好了错别字');await page.locator('#message-action-confirm').click();await page.waitForFunction(()=>!document.querySelector('#message-action-dialog').open);await page.waitForFunction(()=>[...document.querySelectorAll('#messages .message.ai')].some(el=>Number(el.dataset.messageId)>0));
    assert.equal(calls.length,2);assert.equal(calls[1].messages.at(-1).content,'改好了错别字');assert.equal(calls[1].messages.some(m=>m.content==='只在隔离后端验证新界面'),false);
    assert.equal(await page.locator('#chat-name').textContent(),'可手动更改的日常');assert.equal(await page.locator('#sidebar-conversations [data-session-id]').count(),originalRows);
    assert.equal(await page.locator('#messages .human .message-version-nav>span').textContent(),'2 / 2');
    const oldAnswer=await page.locator('#messages .ai').last().getAttribute('data-message-id');
    await chooseMessageAction(page.locator('#messages .ai').last(),'重新生成');
    await page.waitForFunction(old=>[...document.querySelectorAll('#messages .ai')].some(el=>Number(el.dataset.messageId)>Number(old)),oldAnswer);
    assert.ok(calls[2].messages.some(m=>typeof m.content==='string'&&m.content.includes('上下文联调')),'regeneration inherits shared settings');
    assert.equal(calls.length,3);assert.equal(calls[2].messages.at(-1).content,'改好了错别字');assert.equal(calls[2].messages.filter(m=>m.role==='assistant').length,0);
    assert.equal(await page.locator('#message-action-dialog').evaluate(el=>el.open),false);assert.equal(await page.locator('#sidebar-conversations [data-session-id]').count(),originalRows);
    assert.equal(await page.locator('#messages .ai .message-version-nav>span').textContent(),'2 / 2');
    await page.locator('#messages .ai').getByRole('button',{name:'上一个版本',exact:true}).click();await page.locator('#messages').getByText('第 2 次回答。',{exact:true}).waitFor();
    await page.locator('#message-input').fill('沿用旧回答继续');await page.locator('#send-button').click();await page.locator('#messages').getByText('第 4 次回答。',{exact:true}).waitFor();
    await page.waitForFunction(()=>[...document.querySelectorAll('#messages .ai')].filter(el=>Number(el.dataset.messageId)>0).length===2);
    assert.equal(calls.length,4);assert.ok(calls[3].messages.some(m=>m.role==='assistant'&&m.content==='第 2 次回答。'));assert.equal(calls[3].messages.some(m=>m.content==='第 3 次回答。'),false);
    await page.locator('#messages .human').first().getByRole('button',{name:'上一个版本',exact:true}).click();await page.locator('#messages').getByText('离线期间服务端保存的消息',{exact:true}).waitFor();assert.equal(await page.locator('#message-input').inputValue(),'刷新后还在的草稿');
    await page.reload();await page.waitForFunction(()=>document.querySelector('#live-toolbar').dataset.status==='online');await page.locator('#messages').getByText('只在隔离后端验证新界面',{exact:true}).waitFor();
    await page.locator('#messages .human').first().getByRole('button',{name:'下一个版本',exact:true}).click();await page.locator('#messages').getByText('沿用旧回答继续',{exact:true}).waitFor();
    await page.locator('#messages .ai').first().getByRole('button',{name:'下一个版本',exact:true}).click();await page.locator('#messages').getByText('第 3 次回答。',{exact:true}).waitFor();assert.equal(await page.locator('#messages').getByText('沿用旧回答继续',{exact:true}).count(),0);
    await page.reload();await page.waitForFunction(()=>document.querySelector('#live-toolbar').dataset.status==='online');await page.locator('#messages').getByText('第 3 次回答。',{exact:true}).waitFor();assert.equal(await page.locator('#messages .ai .message-version-nav>span').textContent(),'2 / 2');
    const versionState=await fetch(ready.relay+'/app/conversation-versions',{headers:{Authorization:'Bearer integration-relay-secret'}}).then(r=>r.json());const versionIds=versionState.versions.filter(e=>e.root_id===session).map(e=>e.version_id);assert.equal(versionIds.length,2);
    await chooseMessageAction(page.locator('#messages .ai').last(),'创建分支');await page.locator('#message-action-confirm').click();await page.waitForFunction(()=>!document.querySelector('#message-action-dialog').open);assert.equal(calls.length,4);assert.equal(await page.locator('#sidebar-conversations [data-session-id]').count(),originalRows+1);assert.equal(await page.locator('#messages .message-usage').getByText('历史副本 · 未产生新用量',{exact:true}).count(),2);
    await page.locator('#chat-more').click();await page.locator('#session-context').click();await page.waitForFunction(()=>!document.querySelector('#context-save').disabled);
    assert.equal(await page.locator('[name="project"]').inputValue(),'上下文联调');
    await page.locator('[name="project"]').fill('独立分支');await page.locator('#context-save').click();await page.getByText('已保存，从下一条消息生效。',{exact:true}).waitFor();await page.locator('#context-close').click();
    assert.equal((await fetch(contextUrl,{headers:contextAuth}).then(r=>r.json())).config.project,'上下文联调');
    const original=await fetch(ready.relay+`/app/history?since=0&session_id=${encodeURIComponent(session)}`,{headers:{Authorization:'Bearer integration-relay-secret'}}).then(r=>r.json());assert.ok(original.messages.some(m=>m.text==='只在隔离后端验证新界面'));assert.equal(original.messages.some(m=>m.text==='改好了错别字'),false);
    await page.locator('#chat-back').click();await page.locator(`#conversation-list [data-session-id="${session}"]`).click();await page.locator('#messages .human').first().getByRole('button',{name:'上一个版本',exact:true}).click();await page.locator('#messages').getByText('只在隔离后端验证新界面',{exact:true}).waitFor();assert.equal(await page.locator('#message-input').inputValue(),'刷新后还在的草稿');
    // Confirm/cancel against the actual public DELETE route and durable store.
    await page.locator('#chat-back').click();const remove=page.locator('#conversation-list').locator(`[data-delete-session="${session}"]`);await remove.click();await page.locator('#delete-cancel').click();
    let state=await fetch(ready.relay+'/app/sessions',{headers:{Authorization:'Bearer integration-relay-secret'}}).then(r=>r.json());assert.ok(state.sessions.some(s=>s.id===session));
    await remove.click();await page.locator('#delete-confirm').click();await page.waitForFunction(()=>!document.querySelector('#delete-dialog').open);
    state=await fetch(ready.relay+'/app/sessions',{headers:{Authorization:'Bearer integration-relay-secret'}}).then(r=>r.json());assert.ok(!state.sessions.some(s=>s.id===session||versionIds.includes(s.id)));assert.equal(await remove.count(),0);
    const purged=await fetch(ready.relay+`/app/history?since=0&session_id=${encodeURIComponent(session)}`,{headers:{Authorization:'Bearer integration-relay-secret'}});assert.ok(purged.ok || purged.status===409 || purged.status===410);
    if(purged.ok)assert.deepEqual((await purged.json()).messages,[]);
    assert.equal((await fetch(contextUrl,{headers:contextAuth})).status,404,'deleted conversation settings are unavailable');
    assert.equal((await fetch(budgetUrl,{headers:contextAuth})).status,404,'deleted conversation budget is unavailable');
    // The fixture has an idle Codex store row, never a real account or turn.
    const codexId=ready.codexSession;assert.ok(codexId);assert.ok(state.sessions.some(s=>s.id===codexId && s.provider==='codex' && s.delete_allowed===false));
    const nativeMcp=await fetch(ready.relay+`/app/sessions/${codexId}/mcp`,{headers:{Authorization:'Bearer integration-relay-secret'}});
    assert.equal(nativeMcp.status,200);assert.match(nativeMcp.headers.get('cache-control'),/no-store/);
    const nativeSelection=await nativeMcp.json();assert.equal(nativeSelection.supported,true);assert.deepEqual(nativeSelection.plugin_ids,[]);
    assert.equal((await fetch(ready.relay+`/app/sessions/${codexId}/mcp/actions`)).status,401);
    // Real upload, canonical image-only /app/send and durable Codex admission.
    // The fixture's deliberately mismatched persona hash fails before any RPC.
    const imageBytes=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEklEQVR4nGO4t/3YtrMHGCAUAEEWCT3AjKoyAAAAAElFTkSuQmCC','base64');
    await page.locator('#conversation-list').locator(`[data-session-id="${codexId}"]`).click();
    await page.waitForFunction(()=>!document.querySelector('#add-image').disabled);
    await page.locator('#message-input').fill('');await page.locator('#image-input').setInputFiles({name:'fixture.png',mimeType:'image/png',buffer:imageBytes});
    await page.getByRole('button',{name:'发送消息',exact:true}).click();
    await page.waitForFunction(()=>[...document.querySelectorAll('#messages .human .live-attachment img')].some(img=>img.complete&&img.naturalWidth===2));
    let imageGeneration=null;
    for(let attempt=0;attempt<40;attempt++){
      imageGeneration=await fetch(ready.relay+`/app/sessions/${codexId}/generation`,{headers:{Authorization:'Bearer integration-relay-secret'}}).then(r=>r.json());
      if(imageGeneration.generation?.terminal)break;await new Promise(resolve=>setTimeout(resolve,100));
    }
    assert.equal(imageGeneration.generation?.status,'failed','canonical image reached the isolated worker');
    const imageHistory=await fetch(ready.relay+`/app/history?since=0&session_id=${codexId}`,{headers:{Authorization:'Bearer integration-relay-secret'}}).then(r=>r.json());
    assert.ok(imageHistory.messages.some(m=>m.from==='human'&&m.text===''&&m.meta.attachments?.[0]?.kind==='image'));
    assert.equal(calls.length,4,'Codex image never falls back to the API model');
    // Copy the decoded image, never an empty string or a signed relay link.
    await context.grantPermissions(['clipboard-read','clipboard-write'],{origin});
    const writeCount=()=>proxyRequests.filter(r=>r.method==='POST'&&['/app/send','/app/upload'].includes(r.path)).length;
    const beforeCopy=writeCount();
    await chooseMessageAction(page.locator('#messages .human').last(),'复制');
    await page.locator('#share-copy').click();
    await page.locator('#share-feedback').getByText('已复制图片',{exact:true}).waitFor();
    const clipboard=await page.evaluate(async()=>{
      const [item]=await navigator.clipboard.read(),image=await createImageBitmap(await item.getType('image/png'));
      const result=[item.types,image.width,image.height];image.close();return result;
    });
    assert.deepEqual(clipboard,[['image/png'],2,2]);
    assert.equal(writeCount(),beforeCopy);
    await page.getByRole('button',{name:'关闭分享'}).click();
    await page.reload();await page.waitForFunction(()=>document.querySelector('#live-toolbar').dataset.status==='online');await page.locator('#chat-back').click();
    await page.locator('#conversation-list').locator(`[data-delete-session="${codexId}"]`).click();await page.locator('#delete-confirm').click();await page.waitForFunction(()=>!document.querySelector('#delete-dialog').open);
    state=await fetch(ready.relay+'/app/sessions',{headers:{Authorization:'Bearer integration-relay-secret'}}).then(r=>r.json());assert.ok(!state.sessions.some(s=>s.id===codexId));assert.equal(calls.length,4);
    // Real API request: refresh repairs the snapshot, stop closes the HTTP stream,
    // and the partial reply persists once through the production relay and SQLite.
    await page.locator('#page-list [data-new-chat]').click();await page.waitForFunction(()=>document.querySelector('#chat-name').textContent==='新的日常');
    await page.locator('#message-input').fill('停止验收');await page.waitForFunction(()=>!document.querySelector('#send-button').disabled);await page.locator('#send-button').click();
    await page.locator('#messages').getByText('已经收到的半段回复',{exact:true}).waitFor();
    const apiSession=frames.filter(frame=>frame.from==='human').at(-1).meta.api_session;
    const auth={Authorization:'Bearer integration-relay-secret','Content-Type':'application/json'};
    const liveTurn=await fetch(ready.relay+`/app/sessions/${apiSession}/generation`,{headers:auth}).then(r=>r.json());
    assert.equal(liveTurn.generation.public_process.question_id,liveTurn.generation.canonical_message_id);
    assert.equal(liveTurn.generation.public_process.provider,'api');
    const busy=await fetch(ready.relay+'/app/send',{method:'POST',headers:auth,body:JSON.stringify({session_id:apiSession,text:'并发重复'})});assert.equal(busy.status,409);
    const unauth=await fetch(ready.relay+`/app/sessions/${apiSession}/generation/stop`,{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'});assert.equal(unauth.status,401);
    await page.locator('#message-input').fill('草稿仍在');await page.reload();await page.locator('#messages').getByText('已经收到的半段回复',{exact:true}).waitFor();
    assert.equal(await page.locator('#message-input').inputValue(),'草稿仍在');
    await page.waitForFunction(()=>document.querySelector('#send-button').dataset.action==='stop'&&!document.querySelector('#send-button').disabled);
    await page.getByRole('button',{name:'停止生成',exact:true}).click();
    await page.locator('#messages').getByText('已停止接收',{exact:true}).waitFor();
    assert.equal(cancelledConnection,true);assert.equal(calls.length,5);
    const apiStatus=await fetch(ready.relay+`/app/sessions/${apiSession}/generation`,{headers:auth}).then(r=>r.json());
    assert.equal(apiStatus.generation.status,'interrupted');assert.equal(apiStatus.generation.cancel_scope,'local_request');
    assert.equal(apiStatus.generation.model,'integration-model-a');assert.equal(apiStatus.generation.upstream_result_unknown,true);
    assert.equal(await page.locator('#live-process details').count(),0);
    await processPanel.locator(':scope > summary').click();
    assert.match(await processPanel.locator('dl').textContent(),/上游执行及计费待确认/);
    await processPanel.locator(':scope > summary').click();
    const afterStop=await fetch(ready.relay+`/app/history?since=0&session_id=${apiSession}`,{headers:auth}).then(r=>r.json());
    assert.equal(afterStop.messages.filter(m=>m.from==='ai').length,1);assert.equal(afterStop.messages.filter(m=>m.from==='human').length,1);
    await page.reload();await page.locator('#messages').getByText('已停止接收',{exact:true}).waitFor();
    assert.equal(await page.locator('#message-input').inputValue(),'草稿仍在');assert.equal(calls.length,5);
    const apiContextUrl=ready.relay+`/app/sessions/${apiSession}/context`;
    const apiContext=await fetch(apiContextUrl,{headers:auth}).then(r=>r.json());
    const off=await fetch(apiContextUrl,{method:'PATCH',headers:auth,body:JSON.stringify({revision:apiContext.revision,config:{...apiContext.config,state_enabled:false,relationship_enabled:false,time_enabled:false,user_name:'不可发送的停用称呼'}})});assert.equal(off.status,200);
    await page.locator('#message-input').fill('看看这张图');await page.locator('#image-input').setInputFiles({name:'fixture.png',mimeType:'image/png',buffer:imageBytes});
    await page.getByRole('button',{name:'发送消息',exact:true}).click();await waitForSavedReply(page, '第 6 次回答。');
    assert.equal(JSON.stringify(calls.at(-1)).includes('不可发送的停用称呼'),false);
    // CI still pairs this UI with the v1 backend. The live compact snapshot
    // revokes the clock in its turn-local tail instead of serializing null.
    const offPrompt=calls.at(-1).messages.filter(m=>typeof m.content==='string').map(m=>m.content).join('\n');
    assert.match(offPrompt,/"time":null|时间关闭。/);
    assert.doesNotMatch(offPrompt,/"(?:local_time|gap_seconds|timezone)"\s*:/);
    const imageParts=calls.at(-1).messages.at(-1).content;
    assert.equal(imageParts[0].text,'看看这张图');assert.equal(imageParts[1].type,'image_url');
    assert.deepEqual(Buffer.from(imageParts[1].image_url.url.split(',')[1],'base64'),imageBytes);
    assert.equal(JSON.stringify(calls.at(-1)).includes('integration-relay-secret'),false);
    const beforeShare=writeCount();
    await chooseMessageAction(page.locator('#messages .human').last(),'分享');
    assert.equal(await page.locator('#share-text').inputValue(),'看看这张图');
    assert.equal(await page.locator('#share-image').getAttribute('src'),null);
    await page.locator('#share-choices').getByText('图片 1',{exact:true}).click();
    await page.waitForFunction(()=>document.querySelector('#share-image').naturalWidth===2&&!document.querySelector('#share-download').disabled);
    const [savedImage]=await Promise.all([page.waitForEvent('download'),page.locator('#share-download').click()]);
    assert.equal(savedImage.suggestedFilename(),'归汀-图片.png');
    const png=fs.readFileSync(await savedImage.path());
    assert.equal(png.toString('ascii',1,4),'PNG');assert.equal(png.readUInt32BE(16),2);
    assert.doesNotMatch(png.toString(),/fixture|integration-relay-secret|看看这张图|uploads/);
    await page.locator('#share-choices').getByText('文字',{exact:true}).click();
    assert.equal(await page.locator('#share-image').getAttribute('src'),null);
    await page.getByRole('button',{name:'关闭分享'}).click();
    assert.equal(writeCount(),beforeShare);assert.equal(calls.length,6);
    const continuationUrl=ready.relay+`/app/sessions/${apiSession}/continuation`,compactUrl=ready.relay+`/app/sessions/${apiSession}/compact`;
    const extractResponse=await fetch(continuationUrl,{headers:auth});assert.equal(extractResponse.status,200);assert.match(extractResponse.headers.get('cache-control'),/no-store/);
    const extract=await extractResponse.json();assert.ok(extract.sources.length>0);assert.ok(extract.text.includes('看看这张图'));assert.ok(extract.text.includes('附件未带入'));assert.equal(extract.text.includes('不可发送的停用称呼'),false);
    assert.equal((await fetch(continuationUrl)).status,401);assert.equal((await fetch(ready.relay+'/app/sessions/does-not-exist/continuation',{headers:auth})).status,404);
    assert.equal((await fetch(compactUrl,{headers:auth}).then(r=>r.json())).supported,false);
    assert.equal((await fetch(compactUrl,{method:'POST',headers:auth,body:JSON.stringify({request_id:'a1770f71-d65b-4bc5-8af6-789b84718d40'})})).status,409);
    assert.equal((await fetch(compactUrl,{method:'POST',headers:auth,body:'{}'})).status,400);
    await page.locator('#message-input').fill('原窗草稿保留');
    await page.locator('#chat-more').click();await page.locator('#session-continuation').click();await page.waitForFunction(()=>!document.querySelector('#continuation-create').disabled);
    await page.locator('#continuation-text').fill('核对后的续窗背景，尚未发送。');await page.locator('#continuation-create').click();await page.waitForFunction(()=>!document.querySelector('#continuation-dialog').open);
    assert.equal(await page.locator('#message-input').inputValue(),'核对后的续窗背景，尚未发送。');assert.equal(calls.length,6,'creating continuation draft must never run inference');
    const continued=await fetch(ready.relay+'/app/sessions',{headers:auth}).then(r=>r.json());assert.ok(continued.sessions.some(s=>s.id===apiSession));
    const newSession=continued.sessions.find(s=>s.title.endsWith(' · 续窗'));assert.ok(newSession);assert.notEqual(newSession.id,apiSession);
    assert.equal(await page.locator('#chat-name').textContent(),newSession.title);
    const oldHistory=await fetch(ready.relay+`/app/history?since=0&session_id=${apiSession}`,{headers:auth}).then(r=>r.json());assert.equal(oldHistory.messages.some(m=>m.text==='核对后的续窗背景，尚未发送。'),false);
    await page.reload();await page.waitForFunction(()=>document.querySelector('#live-toolbar').dataset.status==='online'&&document.querySelector('#chat-name').textContent.endsWith(' · 续窗'));
    assert.equal(await page.locator('#message-input').inputValue(),'核对后的续窗背景，尚未发送。');assert.equal(calls.length,6);
    await page.screenshot({path:path.join(__dirname,'../test-artifacts/home-continuation-real.png')});
    const mcpUrl=ready.relay+'/app/mcp/settings';
    assert.equal((await fetch(mcpUrl)).status,401);assert.equal((await fetch(mcpUrl,{method:'PUT',headers:{'Content-Type':'application/json'},body:'{}'})).status,401);
    const mcpPreflight=await fetch(mcpUrl,{method:'OPTIONS',headers:{Origin:origin,'Access-Control-Request-Method':'PUT','Access-Control-Request-Headers':'authorization,content-type'}});assert.equal(mcpPreflight.status,200);
    const inventoryResponse=await fetch(mcpUrl,{headers:auth});assert.match(inventoryResponse.headers.get('cache-control'),/no-store/);const inventory=await inventoryResponse.json();assert.equal(inventory.revision,0);
    const plugin={id:'integration-reader',name:'联调阅读',serverId:'reader',transport:'streamable-http',enabled:true,url:'https://example.com/mcp',options:{bearer_token_env_var:'READER_KEY'}};
    assert.equal((await fetch(mcpUrl,{method:'PUT',headers:auth,body:JSON.stringify({revision:0,plugins:[plugin]})})).status,200);
    assert.equal((await fetch(mcpUrl,{method:'PUT',headers:auth,body:JSON.stringify({revision:0,plugins:[]})})).status,409);
    assert.equal((await fetch(mcpUrl,{method:'PUT',headers:auth,body:JSON.stringify({revision:1,plugins:[{...plugin,options:{http_headers:{Authorization:'forbidden'}}}]})})).status,400);
    await page.locator('#chat-more').click();await page.locator('#session-settings').click();await page.locator('[data-open-mcp]').click();await page.getByRole('button',{name:'编辑 联调阅读',exact:true}).click();await page.locator('#mcp-name').fill('多设备保存');await page.locator('#mcp-save').click();await page.getByText('配置已保存在服务器；插件尚未连接。',{exact:true}).waitFor();
    const savedMcp=await fetch(mcpUrl,{headers:auth}).then(r=>r.json());assert.equal(savedMcp.plugins[0].name,'多设备保存');assert.equal(savedMcp.execution_enabled,false);assert.equal(savedMcp.revision,2);assert.equal(calls.length,6);
    const inspectUrl=ready.relay+'/app/mcp/plugins/integration-reader/inspect';
    assert.equal((await fetch(inspectUrl,{method:'POST',body:'{}'})).status,401);
    assert.equal((await fetch(inspectUrl,{method:'POST',headers:auth,body:JSON.stringify({revision:1})})).status,409);
    assert.equal((await fetch(inspectUrl,{method:'POST',headers:auth,body:JSON.stringify({revision:2,method:'tools/call'})})).status,400);
    await page.getByRole('button',{name:'检测 多设备保存',exact:true}).click();await page.waitForFunction(()=>document.querySelector('.mcp-status').textContent.includes('凭据尚未接入'));
    assert.equal(calls.length,6,'inspection never invokes a model');
    const credentialUrl=ready.relay+'/app/mcp/plugins/integration-reader/credentials';
    for(const method of ['GET','PUT','DELETE'])assert.equal((await fetch(credentialUrl,{method})).status,401);
    const credentialBefore=await fetch(credentialUrl,{headers:auth}).then(r=>r.json());assert.equal(credentialBefore.configured,false);
    await page.getByRole('button',{name:'管理密钥 多设备保存',exact:true}).click();await page.getByText('尚未配置密钥',{exact:true}).waitFor();await page.locator('#mcp-credentials-token').fill('synthetic-integration-key-12345');await page.locator('#mcp-credentials-save').click();await page.getByText('密钥已保存，可返回检测连接。',{exact:true}).waitFor();
    const credentialResponse=await fetch(credentialUrl,{headers:auth}),credentialText=await credentialResponse.text();assert.match(credentialResponse.headers.get('cache-control'),/no-store/);assert.equal(credentialText.includes('synthetic-integration-key-12345'),false);const credentialSaved=JSON.parse(credentialText);assert.equal(credentialSaved.configured,true);assert.equal(credentialSaved.execution_enabled,false);
    await page.locator('#mcp-credentials-header-name').fill('X-Api-Key');await page.locator('#mcp-credentials-header-value').fill('synthetic-integration-header-67890');await page.locator('#mcp-credentials-save').click();await page.getByText('x-api-key · 已配置',{exact:true}).waitFor();
    const withHeader=await fetch(credentialUrl,{headers:auth}).then(r=>r.json());assert.equal(withHeader.bearer_configured,true);assert.deepEqual(withHeader.header_names,['x-api-key']);assert.equal(withHeader.credential_revision,2);assert.equal(JSON.stringify(withHeader).includes('synthetic-integration-header-67890'),false);
    assert.equal((await fetch(credentialUrl,{method:'PUT',headers:auth,body:JSON.stringify({revision:2,credential_revision:2,http_headers:{Host:'forbidden'}})})).status,400);
    assert.equal(await page.locator('#mcp-credentials-header-value').inputValue(),'');assert.equal(await page.evaluate(()=>JSON.stringify({...localStorage}).includes('synthetic-integration-header-67890')),false);
    await page.locator('#mcp-credentials-refresh').click();await page.waitForFunction(()=>!document.querySelector('#mcp-credentials-save').disabled);await page.getByText('x-api-key · 已配置',{exact:true}).waitFor();
    await page.getByRole('button',{name:'移除认证 Bearer token',exact:true}).click();await page.locator('#delete-confirm').click();await page.waitForFunction(()=>!document.querySelector('#delete-dialog').open);
    const headerOnly=await fetch(credentialUrl,{headers:auth}).then(r=>r.json());assert.equal(headerOnly.bearer_configured,false);assert.equal(headerOnly.configured,true);assert.deepEqual(headerOnly.header_names,['x-api-key']);
    assert.equal((await fetch(credentialUrl,{method:'PUT',headers:auth,body:JSON.stringify({revision:2,credential_revision:0,bearer_token:'stale'})})).status,409);
    await page.locator('#mcp-credentials-remove').click();await page.locator('#delete-confirm').click();await page.waitForFunction(()=>!document.querySelector('#delete-dialog').open);await page.getByText('尚未配置密钥',{exact:true}).waitFor();await page.getByRole('button',{name:'关闭插件密钥',exact:true}).click();assert.equal(calls.length,6);
    assert.deepEqual((await fetch(credentialUrl,{headers:auth}).then(r=>r.json())).header_names,[]);
    await page.screenshot({path:path.join(__dirname,'../test-artifacts/home-mcp-server-real.png')});await page.getByRole('button',{name:'关闭 MCP 插件设置',exact:true}).click();
    const chatMcp=ready.relay+`/app/sessions/${newSession.id}/mcp`;
    for(const [url,method] of [[chatMcp,'GET'],[chatMcp,'PUT'],[chatMcp+'/actions','GET'],[chatMcp+'/actions/fake','POST']])assert.equal((await fetch(url,{method})).status,401);
    const selectedResponse=await fetch(chatMcp,{headers:auth});assert.match(selectedResponse.headers.get('cache-control'),/no-store/);const selected=await selectedResponse.json();assert.deepEqual(selected.plugin_ids,[]);assert.equal(selected.supported,true);
    await page.evaluate(()=>GuitingPreview.showPage('chat'));await chooseChatTool(page,'#mcp-chat-button');await page.getByText('选择从下一条消息生效，每次调用都需要单独确认。',{exact:true}).waitFor();
    await page.locator('#mcp-chat-dialog details').first().locator('summary').click();await page.locator('#mcp-chat-plugins input').check();await page.locator('#mcp-chat-save').click();await page.getByText('已保存，从下一条消息生效。',{exact:true}).waitFor();
    const chosen=await fetch(chatMcp,{headers:auth}).then(r=>r.json());assert.deepEqual(chosen.plugin_ids,['integration-reader']);assert.equal(chosen.revision,1);assert.equal(calls.length,6,'selecting tools must never run inference or tools');
    assert.equal((await fetch(chatMcp,{method:'PUT',headers:auth,body:JSON.stringify({revision:0,config_revision:2,plugin_ids:[]})})).status,409);
    assert.deepEqual((await fetch(chatMcp+'/actions',{headers:auth}).then(r=>r.json())).actions,[]);
    await page.locator('#mcp-chat-close').click();await page.reload();await page.waitForFunction(()=>document.querySelector('#live-toolbar').dataset.status==='online');await chooseChatTool(page,'#mcp-chat-button');await page.waitForFunction(()=>!document.querySelector('#mcp-chat-save').disabled);assert.equal(await page.locator('#mcp-chat-plugins input').isChecked(),true);assert.equal(calls.length,6);
    await page.screenshot({path:path.join(__dirname,'../test-artifacts/home-mcp-chat-real.png')});await page.locator('#mcp-chat-close').click();
    await page.screenshot({path:path.join(__dirname,'../test-artifacts/home-api-stop-real.png')});
    // A real canonical SQLite admission succeeds, but this test gateway loses
    // its ACK. Recovery may GET history only; it cannot repeat the model call.
    await page.locator('#chat-back').click();await page.locator('#page-list [data-new-chat]').click();await page.waitForFunction(()=>!document.querySelector('#send-button').disabled||document.querySelector('#chat-name').textContent==='新的日常');
    const callsBeforeReceipt=calls.length,postsBeforeReceipt=proxyRequests.filter(r=>r.path==='/app/send'&&r.method==='POST').length;
    loseSendResponse=true;await page.locator('#message-input').fill('合成送达结果核对');await page.waitForFunction(()=>!document.querySelector('#send-button').disabled);await page.locator('#send-button').click();
    await page.locator('#send-recovery').waitFor({state:'visible'});await page.reload();await page.locator('#send-recovery').waitFor({state:'visible'});await page.waitForFunction(()=>document.querySelector('#live-toolbar').dataset.status==='online');
    await page.locator('#message-input').fill('核对期间的新草稿');await page.locator('#recovery-check').click();await page.locator('#send-recovery').waitFor({state:'hidden'});
    await waitForSavedReply(page, `第 ${callsBeforeReceipt+1} 次回答。`);
    assert.equal(await page.locator('#message-input').inputValue(),'核对期间的新草稿');assert.equal(calls.length,callsBeforeReceipt+1);
    assert.equal(proxyRequests.filter(r=>r.path==='/app/send'&&r.method==='POST').length,postsBeforeReceipt+1);
    assert.equal(await page.locator('#messages .human').count(),1);await page.screenshot({path:path.join(__dirname,'../test-artifacts/home-send-receipt-real.png')});
    const rootBranch=frames.filter(frame=>frame.from==='human').at(-1).meta.api_session;
    const tailDelete=()=>chooseMessageAction(page.locator('#messages .ai').last(),'删除消息');
    await tailDelete();await page.locator('#delete-dialog').waitFor({state:'visible'});
    assert.equal(await page.locator('#delete-description').textContent(),'确定删除这条消息？');
    await page.locator('#delete-cancel').click();
    assert.equal(proxyRequests.filter(r=>r.path.endsWith('/delete')&&r.method==='POST').length,0);
    await tailDelete();await page.locator('#delete-confirm').click();
    await page.locator('#delete-dialog').waitFor({state:'hidden'});
    assert.equal(await page.locator('#messages .ai').count(),0);
    assert.ok(frames.some(m=>m.type==='message_deleted'&&m.api_session===rootBranch));
    assert.equal(await page.locator('#message-input').inputValue(),'核对期间的新草稿');
    await chooseMessageAction(page.locator('#messages .human'),'重新生成');
    await page.locator('#messages').getByText(`第 ${callsBeforeReceipt+2} 次回答。`,{exact:true}).waitFor();
    await page.locator('#message-input').fill('当前分支后续问题');
    await page.waitForFunction(()=>!document.querySelector('#send-button').disabled&&document.querySelector('#send-button').dataset.action!=='stop');
    await page.getByRole('button',{name:'发送消息',exact:true}).click();
    await waitForSavedReply(page, `第 ${callsBeforeReceipt+3} 次回答。`);
    // The last token can arrive before the generation and SSE stream settle.
    // Opening the menu early captures actions that are unavailable during a reply.
    await page.locator('#message-branch-picker select:enabled').waitFor({state:'attached'});
    const firstQuestion=page.locator('#messages .human').first();
    await chooseMessageAction(firstQuestion,'删除消息');await page.locator('#delete-dialog').waitFor({state:'visible'});
    assert.equal(await page.locator('#delete-description').textContent(),'删除这条消息会同时删除当前分支之后的 3 条消息。');
    await page.locator('#delete-confirm').click();await page.locator('#delete-dialog').waitFor({state:'hidden'});
    assert.equal(await page.locator('#messages .message').count(),0);
    await page.getByLabel('会话分支',{exact:true}).selectOption(rootBranch);
    await page.locator('#messages').getByText('合成送达结果核对',{exact:true}).waitFor();
    assert.equal(await page.locator('#messages .ai').count(),0);
    assert.ok(proxyRequests.some(r=>r.method==='DELETE'));assert.ok(proxyRequests.some(r=>r.path.endsWith('/retire')));
    await checkAnswerDeletion({page,frames,auth,calls,ready,tailDelete});
    // Follow a pure image into an independent branch, interrupt the first
    // follow-up before any answer and explicitly retry it after reloading.
    await page.locator('#chat-back').click();await page.locator('#page-list [data-new-chat]').click();
    const sendInput=async text=>{
      await page.locator('#message-input').fill(text);
      await page.waitForFunction(()=>!document.querySelector('#send-button').disabled&&document.querySelector('#send-button').dataset.action!=='stop');
      await page.locator('#send-button').click();
    };
    const start=calls.length;
    await page.waitForFunction(()=>!document.querySelector('#messages .message')&&document.querySelector('#chat-name').textContent==='新的日常'&&!document.querySelector('#add-image').disabled);
    await page.locator('#message-input').fill('');
    await page.locator('#image-input').setInputFiles({name:'only.png',mimeType:'image/png',buffer:imageBytes});
    await page.getByRole('button',{name:'发送消息',exact:true}).click();
    await waitForSavedReply(page, `第 ${start+1} 次回答。`);
    const imagePrompt=page.locator('#messages .human').first();
    await chooseMessageAction(imagePrompt,'创建分支');
    await page.locator('#message-action-confirm').click();await page.locator('#message-action-dialog').waitFor({state:'hidden'});
    await page.waitForFunction(()=>document.querySelector('#messages .live-attachment img')?.naturalWidth===2);
    const question='看分支起点的图片。';
    waitForStop=true;
    await sendInput(question);
    await page.waitForFunction(()=>document.querySelector('#send-button').dataset.action==='stop'&&!document.querySelector('#send-button').disabled);
    for(let i=0;i<100&&waitForStop;i++)await new Promise(resolve=>setTimeout(resolve,50));
    assert.equal(waitForStop,false);
    await page.getByRole('button',{name:'停止生成',exact:true}).click();
    const checkAction=async(article,name)=>{
      await article.locator('.message-more').click();
      await page.locator('#message-options-list').getByRole('button',{name,exact:true}).waitFor();
      await page.getByRole('button',{name:'关闭消息操作'}).click();
    };
    const retryQuestion=page.locator('#messages .human').last();
    const checkRetry=async()=>{
      // The saved notice can render before the session is reconnected.
      // Wait for this prompt's menu to advertise an actionable retry.
      await retryQuestion.locator('.message-more[aria-description*="重新生成"]').waitFor();
      await checkAction(retryQuestion,'重新生成');
    };
    await checkRetry();
    await page.reload();
    await checkRetry();
    const noAnswer=page.locator('#live-process .reply-process');
    await noAnswer.locator(':scope > summary').waitFor();
    assert.equal(await noAnswer.evaluate(el=>el.open),false);
    await noAnswer.locator(':scope > summary').click();
    await noAnswer.locator('.process-tech > summary').click();
    const stoppedFacts=await noAnswer.innerText();
    assert.match(stoppedFacts,/已关联本轮提问/);
    assert.match(stoppedFacts,/已中断/);assert.match(stoppedFacts,/上游执行及计费待确认/);
    assert.doesNotMatch(stoppedFacts,/已完成|等待确认|完成后更新/);
    await noAnswer.locator(':scope > summary').click();
    assert.equal(calls.length,start+2);
    await chooseMessageAction(retryQuestion,'重新生成');
    await waitForSavedReply(page, `第 ${start+3} 次回答。`);
    await noAnswer.waitFor({state:'detached'});
    for(const call of calls.slice(start+1)){
      const prompts=call.messages.filter(m=>m.role==='user');
      assert.deepEqual(prompts.filter(m=>Array.isArray(m.content)).map(m=>m.content),[calls[start].messages.at(-1).content]);
      assert.equal(prompts.filter(m=>m.content===question).length,1);
    }
    await page.locator('#messages .ai [aria-label="上一个版本"]').click();
    await checkRetry();
    await page.locator('#messages .human [aria-label="下一个版本"]').click();
    await checkAction(page.locator('#messages .ai').last(),'删除消息');
    // Lose both the receipt and the read-only confirmation. The edit must stay unsent.
    await page.locator('#message-input').fill('原分支草稿');
    await chooseMessageAction(imagePrompt,'编辑');
    await page.locator('#message-action-text').fill('掉线前改过的提问');
    loseVersionResponse=true;await page.locator('#message-action-confirm').click();
    await page.waitForFunction(()=>document.querySelector('#message-action-feedback').textContent.length>0);
    assert.equal(loseVersionResponse,false);assert.equal(loseConfirmation,false);
    await page.reload();
    await page.waitForFunction(()=>document.querySelector('#message-input').value==='掉线前改过的提问'&&
      document.querySelector('#attachment-preview img')?.naturalWidth===2);
    await page.locator('#message-version-recovery [aria-label="上一个版本"]').click();
    await page.waitForFunction(()=>document.querySelector('#message-input').value==='原分支草稿');
    assert.equal(calls.length,start+3);
    assert.deepEqual(errors,[]);await context.close();
  } finally {await browser?.close();if(python&&python.exitCode===null){python.kill('SIGTERM');await once(python,'exit');}lines?.close();await new Promise(resolve=>server.close(resolve));await new Promise(resolve=>upstream.close(resolve));}
});

// A final streaming delta can contain the full answer before the saved
// message arrives. Its replacement invalidates the transient action sheet.
async function waitForSavedReply(page, expected) {
  await page.waitForFunction(text =>
    document.querySelector('#send-button')?.dataset.action === 'send' &&
    [...document.querySelectorAll('#messages .message.ai')].some(el =>
      Number(el.dataset.messageId) > 0 &&
      el.querySelector('.live-message-text')?.textContent === text &&
      el.querySelector('.message-more')), expected);
}

async function checkAnswerDeletion({page,frames,auth,calls,ready,tailDelete}){
  // Three answers end at the same question. A second client can continue
  // one while confirmation is open, changing both the scope and its digest.
  const start=calls.length,question='核对回答版本的删除范围';
  await page.locator('#chat-back').click();await page.locator('#page-list [data-new-chat]').click();
  await page.waitForFunction(()=>!document.querySelector('#messages .message')&&document.querySelector('#chat-name').textContent==='新的日常');
  await page.locator('#message-input').fill(question);await page.locator('#send-button').click();
  const branches=[];
  for(let n=1;n<=3;n++){
    if(n>1)await chooseMessageAction(page.locator('#messages .ai'),'重新生成');
    await waitForSavedReply(page, `第 ${start+n} 次回答。`);
    branches.push(frames.filter(m=>m.from==='human'&&m.text===question).at(-1).meta.api_session);
  }
  assert.equal(new Set(branches).size,3);
  const readBranch=async id=>(await fetch(ready.relay+'/app/history?since=0&session_id='+encodeURIComponent(id),{headers:auth})
    .then(r=>r.json())).messages.filter(m=>['user','reply'].includes(m.kind)).map(m=>m.text);
  await page.setViewportSize({width:320,height:640});
  await tailDelete();await page.locator('#delete-dialog').waitFor({state:'visible'});
  assert.match(await page.locator('#delete-description').textContent(),/当前回答和另外 2 个回答版本/);
  await page.locator('#delete-cancel').click();
  for(const id of branches)assert.equal((await readBranch(id)).length,2);
  await tailDelete();await page.locator('#delete-dialog').waitFor({state:'visible'});
  const followUp='另一个设备在原回答下继续';
  const continued=await fetch(ready.relay+'/app/send',{method:'POST',headers:auth,body:JSON.stringify({
    session_id:branches[0],text:followUp,client_request_id:crypto.randomUUID()})});
  assert.equal(continued.status,200);
  for(let i=0;i<80&&(await readBranch(branches[0])).length<4;i++)await new Promise(r=>setTimeout(r,100));
  const kept=await readBranch(branches[0]);assert.deepEqual(kept,[question,`第 ${start+1} 次回答。`,followUp,`第 ${start+4} 次回答。`]);
  await page.locator('#delete-confirm').click();
  await page.locator('#delete-feedback').getByText('聊天已更新，请重新查看删除范围。',{exact:true}).waitFor();
  assert.ok(await page.locator('#delete-confirm').isDisabled());
  for(const id of branches.slice(1))assert.equal((await readBranch(id)).length,2);
  await page.locator('#delete-cancel').click();
  await tailDelete();await page.locator('#delete-dialog').waitFor({state:'visible'});
  assert.equal(await page.locator('#delete-description').textContent(),'将删除当前回答和另外 1 个回答版本。原提问和已有后续对话的分支会保留。');
  await page.locator('#delete-confirm').click();await page.locator('#delete-dialog').waitFor({state:'hidden'});
  assert.deepEqual(await readBranch(branches[0]),kept);
  for(const id of branches.slice(1))assert.deepEqual(await readBranch(id),[question]);
  assert.equal(calls.length,start+4);
}
