const {chooseChatTool, chooseMessageAction} = require('./chat-controls.browser.cjs');
const {test}=require('node:test');
const assert=require('node:assert/strict');
const http=require('node:http');
const fs=require('node:fs');
const path=require('node:path');
const {chromium}=require('playwright');
const root=path.resolve(__dirname,'..');

test('live shell: login, real SSE frames, API/Codex, drafts, offline backfill and uncertain sends',{timeout:120000},async()=>{
  const streams=new Set(),requests=[],posts=[],errors=[],uploads=[],forks=[],versions=[],selections={};
  const retainedVoicePosts=[],editAttempts=[];
  const wav=Buffer.alloc(3244);
  wav.write('RIFF');wav.writeUInt32LE(wav.length-8,4);wav.write('WAVEfmt ',8);wav.writeUInt32LE(16,16);
  wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);wav.writeUInt32LE(8000,24);wav.writeUInt32LE(16000,28);
  wav.writeUInt16LE(2,32);wav.writeUInt16LE(16,34);wav.write('data',36);wav.writeUInt32LE(wav.length-44,40);
  let recordingMissing=false;
  const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9ZV1kAAAAASUVORK5CYII=','base64');
  let next=10, loseResponse=false, rejectAuth=false, deletionBusy=false,weeklyUsed=61,quotaFailure=false,codexImages=false,originalImageUnavailable=false;const deletions=[],retirements=[];
  const sessions=[{id:'a',title:'日常 A',provider:'api',delete_allowed:true},{id:'b',title:'Codex B',provider:'codex',delete_allowed:false}];
  const messages=[{id:1,from:'ai',kind:'reply',text:'来自服务器的日常',ts:new Date().toISOString(),meta:{api_session:'a'}}];
  const row=(text,sid='a',from='ai',meta={})=>({id:++next,from,kind:from==='ai'?'reply':'user',text,ts:new Date().toISOString(),meta:{api_session:sid,...meta}});
  function emit(data){for(const stream of streams)stream.write(`data: ${JSON.stringify(data)}\n\n`);}
  function save(data){messages.push(data);emit(data);}
  const server=http.createServer(async(req,res)=>{
    const url=new URL(req.url,'http://localhost');requests.push(url.pathname);
    const json=(data,status=200)=>{res.writeHead(status,{'Content-Type':'application/json'});res.end(JSON.stringify(data));};
    if(url.pathname.startsWith('/relay/')) {
      const token=req.headers.authorization || `Bearer ${url.searchParams.get('token')}`;
      if(token!=='Bearer browser-fixture-secret' || rejectAuth){json({error:'unauthorized'},401);return;}
      const endpoint=url.pathname.slice(6);
      if(endpoint==='/app/stream'){res.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-cache'});res.write('retry: 3000\n: connected\n\n');streams.add(res);req.on('close',()=>streams.delete(res));return;}
      if(endpoint.endsWith('/memory/evidence')&&req.method==='GET'){
        const sid=decodeURIComponent(endpoint.split('/')[3]);
        if(sid!=='a'){json({error:'not_found'},404);return;}
        json({schema:'guitting-memory-retrieval-ui-v1',mode:'server_readonly',
          ready_for_live_frontend:true,api_session:sid,
          views:[{case:'m'.repeat(32),retrieval_status:'found',
            answer:'<img src=x onerror=alert(1)>',as_of:'2026-10-24',
            source_ids:['memory-source-1']}]});return;
      }
      if(endpoint==='/app/provider/capabilities'){json({contract_version:1,web_sessions:{provider_immutable:true,providers:{api:{create:true,message_fork:true,message_versions:true},codex:{create:true,text_only:!codexImages,image_input:codexImages,image_branch_draft:codexImages,message_image_versions:codexImages,message_voice_versions:true,message_fork:true,message_versions:true}}}});return;}
      if(endpoint==='/app/conversation-versions'){json({ok:true,versions,selections:Object.entries(selections).map(([root_id,version_id])=>({root_id,version_id}))});return;}
      if(endpoint.endsWith('/version-selection')){const chunks=[];for await(const chunk of req)chunks.push(chunk);const {version_id}=JSON.parse(Buffer.concat(chunks).toString()),root_id=decodeURIComponent(endpoint.split('/')[3]);selections[root_id]=version_id;json({ok:true,root_id,version_id});return;}
      if((endpoint.endsWith('/fork')||endpoint.endsWith('/versions'))&&req.method==='POST'){
        const chunks=[];for await(const chunk of req)chunks.push(chunk);const body=JSON.parse(Buffer.concat(chunks).toString());const sid=decodeURIComponent(endpoint.split('/')[3]),source=sessions.find(s=>s.id===sid);
        if(source.provider==='codex'&&body.mode==='edit'&&editAttempts.length<3){
          editAttempts.push(body.request_id);
          if(editAttempts.length===1){json({detail:JSON.stringify({error:'codex_generation_busy'})},409);return;}
          if(editAttempts.length===2){json({detail:JSON.stringify({error:'codex_fork_unavailable'})},503);return;}
        }
        forks.push({sid,...body});
        if(sid==='codex-images'&&originalImageUnavailable){json({detail:JSON.stringify({error:'fork_history_attachment_unavailable'})},409);return;}
        if(sid==='codex-voice'&&recordingMissing){json({detail:JSON.stringify({error:'rewrite_voice_recording_unavailable'})},409);return;}
        const prefix=messages.filter(m=>m.meta.api_session===sid&&m.id<=body.message_id),selected=prefix.at(-1),prompt=body.mode==='regenerate'?prefix.findLast(m=>m.from==='human'):selected;
        const questionBranch=body.mode==='branch'&&selected.from==='human',kept=body.mode==='branch'&&!questionBranch?prefix:prefix.filter(m=>m.id<prompt.id);
        const created={id:source.provider+'-fork-'+body.request_id.replaceAll('-',''),title:'新的版本',provider:source.provider};sessions.push(created);
        const version=endpoint.endsWith('/versions'),root=versions.find(e=>e.version_id===sid)?.root_id || sid;
        for(const old of kept)messages.push(row(old.text,created.id,old.from,{branch_origin:{session_id:sid,message_id:old.id},...(version?{version_copy:true,version_key:old.meta.version_key || old.id}:{})}));
        const edge={version_id:created.id,root_id:root,parent_id:sid,mode:body.mode,message_id:body.message_id,point_key:selected.id,prompt_key:prompt.id};
        if(version){versions.push(edge);selections[root]=created.id;}
        json({ok:true,created,...(version?{version:edge}:{}),...(body.image_draft||body.voice_draft?{draft_attachments:prompt.meta.attachments}:questionBranch?{draft:prompt.text}:{})});return;
      }
      if(endpoint==='/app/sessions' && req.method==='GET'){json({sessions,active_session:sessions[0]?.id || '',legacy_available:false,legacy_delete_allowed:false});return;}
      if(endpoint.endsWith('/retire')){const id=decodeURIComponent(endpoint.split('/')[3]);retirements.push(id);if(deletionBusy){json({error:'web_session_delete_job_active'},409);return;}const item=sessions.find(s=>s.id===id);item.delete_allowed=true;json({ok:true,retired:{...item,status:'retired'}});return;}
      if(endpoint.startsWith('/app/sessions/') && req.method==='DELETE'){
        const id=decodeURIComponent(endpoint.split('/')[3]),index=sessions.findIndex(s=>s.id===id),item=sessions[index];deletions.push(id);sessions.splice(index,1);
        for(let i=messages.length-1;i>=0;i--)if(messages[i].meta.api_session===id)messages.splice(i,1);
        if(!sessions.length)sessions.push({id:'survivor',title:'新的对话',provider:'api',delete_allowed:true});
        json({sessions,active_session:sessions[0].id,legacy_available:false,legacy_delete_allowed:false,deleted:{id,scope:'session',provider:item.provider,content_deleted:true,memory_deleted:false}});return;
      }
      if(endpoint==='/app/history'){const sid=url.searchParams.get('session_id'),since=Number(url.searchParams.get('since'));json({messages:messages.filter(m=>m.meta.api_session===sid && m.id>since).slice(0,500)});return;}
      if(endpoint==='/app/provider/api/config'){json({url:'https://fixture.invalid/v1',model:'fixture-model',has_key:true});return;}
      if(endpoint==='/provider/status'){if(quotaFailure){json({error:'unavailable'},503);return;}json({connected:true,login_status:'succeeded',plan_type:'fixture',rate_limits:[{limit_id:'codex',windows:[{window:'primary',used_percent:12,window_duration_mins:300,resets_at:1900000000},{window:'secondary',used_percent:weeklyUsed,window_duration_mins:10080,resets_at:1900001000}]}]});return;}
      if(endpoint==='/provider/usage'){json({lifetime_tokens:2048,peak_daily_tokens:512,current_streak_days:3});return;}
      if(endpoint==='/provider/models'){json({models:[{model:'fixture-codex',display_name:'Fixture Codex',is_default:true,reasoning_efforts:['low','high'],default_reasoning_effort:'low'}]});return;}
      if(endpoint==='/app/upload'){const chunks=[];for await(const chunk of req)chunks.push(chunk);uploads.push({type:req.headers['content-type'],size:Buffer.concat(chunks).length});json({url:'/relay/uploads/image.png',kind:'image',mime:'image/png',name:'image.png'});return;}
      if(/^\/uploads\/image[1-4]?\.png$/.test(endpoint)){res.writeHead(200,{'Content-Type':'image/png'}).end(png);return;}
      if(endpoint==='/uploads/voice-abcdefghijklmn.wav'){res.writeHead(200,{'Content-Type':'audio/wav'}).end(wav);return;}
      if(endpoint.endsWith('/voice/reuse')){
        const chunks=[];for await(const chunk of req)chunks.push(chunk);
        const body=JSON.parse(Buffer.concat(chunks).toString()),sid=decodeURIComponent(endpoint.split('/')[3]);
        retainedVoicePosts.push({sid,...body});
        if(recordingMissing){json({detail:JSON.stringify({error:'rewrite_voice_recording_unavailable'})},409);return;}
        const sent=row(body.text,sid,'human',{attachments:[body.attachment],client_request_id:body.request_id});
        save(sent);json({ok:true,queued:true,id:sent.id,api_session:sid,generation_id:'codex-gen-'+sent.id});
        setTimeout(()=>save(row('语音答复 '+body.text,sid)),60);return;
      }
      if(endpoint.endsWith('/model')){json({session_id:decodeURIComponent(endpoint.split('/')[3]),model:'fixture-codex',reasoning_effort:'low'});return;}
      if(endpoint==='/app/send') {
        const chunks=[];for await(const chunk of req)chunks.push(chunk);const body=JSON.parse(Buffer.concat(chunks).toString());posts.push(body);
        const sent=row(body.text,body.session_id,'human',{attachments:body.attachments || [],
          ...(body.text==='晚安'?{client_request_id:body.client_request_id,channel:'web',source:'relay'}:{})});save(sent);
        if(body.text==='晚安'&&sent.meta.client_request_id===editAttempts[0]){
          json({error:'dispatch_uncertain'},504);
          setTimeout(()=>save(row('哈哈，完整回复：'+body.text,body.session_id)),150);return;
        }
        // The relay accepted the write but its gateway timed out. A bare TCP
        // reset can be retried by Chromium's network stack before fetch sees it,
        // so use a definitive uncertain HTTP response for this UI assertion.
        if(loseResponse){loseResponse=false;json({error:'dispatch_uncertain'},504);return;}
        json(sessions.find(s=>s.id===body.session_id)?.provider==='codex'?{queued:true,provider:'codex',status:'queued',canonical_message_id:sent.id}:{id:sent.id});
        const stream='reply-'+sent.id;
        if(body.session_id==='a'){
          emit({type:'reply_delta',text:'哈',stream_id:stream,api_session:'a'});
          emit({type:'reply_delta',text:'哈',stream_id:stream,api_session:'a'});
        }
        setTimeout(()=>save(row('哈哈，完整回复：'+body.text,body.session_id,'ai',{stream_id:stream})),150);return;
      }
      if(endpoint==='/app/sessions' && req.method==='POST'){
        const chunks=[];for await(const chunk of req)chunks.push(chunk);const body=JSON.parse(Buffer.concat(chunks).toString());const created={id:'new-'+(++next),title:body.title,provider:body.provider};sessions.push(created);json({created,sessions});return;
      }
      json({error:'not_found'},404);return;
    }
    const pathname=url.pathname.endsWith('/')?url.pathname+'index.html':url.pathname;
    const target=path.resolve(root,'.'+pathname);
    if(!target.startsWith(root+path.sep)){res.writeHead(403).end();return;}
    try{const body=fs.readFileSync(target);res.writeHead(200,{'Content-Type':{'.html':'text/html','.js':'text/javascript','.css':'text/css'}[path.extname(target)]||'application/octet-stream'});res.end(body);}catch{res.writeHead(404).end();}
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const origin=`http://127.0.0.1:${server.address().port}`;
  let browser;
  try {
    browser=await chromium.launch({headless:true,...(process.env.TEST_CHROME?{executablePath:process.env.TEST_CHROME}:{}),args:['--no-sandbox']});
    const context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'});
    await context.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
    await context.addInitScript(apiBase=>{window.GUITING_CONFIG={apiBase};},origin+'/relay');
    const page=await context.newPage();page.on('pageerror',error=>errors.push(error.message));
    await page.goto(origin+'/design-preview/?page=chat');await page.evaluate(()=>window.GuitingAppearance.ready);
    assert.equal(await page.locator('#messages .message').count(),7);assert.equal(requests.filter(p=>p.startsWith('/relay')).length,0);
    await chooseChatTool(page,'#model-button');await page.locator('#relay-secret').fill('wrong');await page.locator('#live-connect').click();
    await page.waitForFunction(()=>document.querySelector('#connection-feedback').textContent.includes('密钥无效'));assert.equal(await page.evaluate(()=>localStorage.getItem('guiting_preview_device_login_v1')),null);
    await page.locator('#relay-secret').fill('browser-fixture-secret');await page.locator('#live-connect').click();
    await page.locator('#messages').getByText('来自服务器的日常',{exact:true}).waitFor();
    await page.waitForFunction(()=>!document.querySelector('#connection-dialog').open&&document.querySelector('#live-toolbar').dataset.status==='online');
    // Dock memory reads only the selected session and never activates another chat.
    await page.evaluate(()=>window.GuitingPreview.showPage('desktop'));
    const dockMemory=page.locator('[data-relic-action="memory"]');
    assert.equal(requests.some(p=>p.endsWith('/memory/evidence')),false);
    await dockMemory.click();
    await page.locator('#memory-evidence-list summary').waitFor({timeout:5000});
    assert.equal(await page.locator('#memory-evidence-title').innerText(),'记忆');
    assert.equal(await page.locator('#memory-evidence-list img').count(),0);
    assert.equal(await page.locator('.memory-evidence-sources').isVisible(),false);
    await page.locator('#memory-evidence-list summary').click();
    assert.match(await page.locator('#memory-evidence-list').innerText(),/memory-source-1/);
    await page.locator('#memory-space-session').selectOption({label:'Codex B'});
    await page.waitForFunction(()=>document.querySelector('#memory-evidence-feedback').textContent.includes('尚未提供'));
    assert.equal(await page.locator('#memory-evidence-list').textContent(),'');
    assert.deepEqual(requests.filter(p=>p.endsWith('/memory/evidence')),
      ['/relay/app/sessions/a/memory/evidence','/relay/app/sessions/b/memory/evidence']);
    await page.locator('#memory-evidence-close').click();
    assert.ok(await dockMemory.evaluate(el=>el===document.activeElement));
    assert.equal(await page.evaluate(()=>window.GuiTingProviderHost.sessionId()),'a');
    await page.evaluate(()=>window.GuitingPreview.showPage('chat'));
    // Real logged-in session actions use the same authenticated relay transport.
    await page.evaluate(()=>window.GuitingLive.sessionActions());
    await page.locator('#session-memory').click();
    await page.locator('#memory-evidence-list li').waitFor();
    assert.equal(await page.locator('#memory-evidence-list img').count(),0,'evidence never executes HTML');
    assert.match(await page.locator('#memory-evidence-list').innerText(),/memory-source-1/);
    assert.ok(requests.includes('/relay/app/sessions/a/memory/evidence'),'source request bound to current session');
    await page.locator('#memory-evidence-close').click();

    // Actual signed-in session options: local review is OFF by default.
    await page.evaluate(()=>window.GuitingLive.sessionActions());
    assert.equal(await page.locator('#session-memory-review').isHidden(),true);
    await page.locator('#session-actions-dialog [data-close-dialog]').click();
    // Opt-in is permitted only for localhost, and never grants a real write.
    await page.evaluate(()=>history.replaceState(null,'',location.pathname+'?page=chat&memory_confirm_review=1'));
    await page.evaluate(()=>window.GuitingLive.sessionActions());
    assert.equal(await page.locator('#session-memory-review').isVisible(),true);
    await page.locator('#session-memory-review').click();
    assert.equal(await page.locator('#memory-confirm-review-dialog').evaluate(el=>el.open),true);
    await page.locator('#memory-confirm-review-content').fill('Synthetic offline session confirmation');
    await page.locator('#memory-confirm-review-next').click();
    await page.locator('#memory-confirm-review-understood').check();
    await page.locator('#memory-confirm-review-phrase').fill('确认演练');
    await page.locator('#memory-confirm-review-submit').click();
    assert.match(await page.locator('#memory-confirm-review-feedback').innerText(),/没有向服务器发送请求/);
    assert.equal(requests.filter(uri=>/memory\/session-write|session\/memory\/remember/.test(uri)).length,0);
    await page.locator('#memory-confirm-review-close').click();
    assert.equal(await page.locator('#memory-confirm-review-content').inputValue(),'');
    await page.evaluate(()=>history.replaceState(null,'',location.pathname+'?page=chat'));

    await page.locator('#chat-more').click();await page.locator('#session-settings').click();
    assert.equal(await page.locator('#home-mode').getAttribute('aria-checked'),'true');
    await page.locator('#profile-memory').click();
    await page.locator('#memory-evidence-list summary').waitFor({timeout:5000});
    await page.locator('#memory-evidence-close').click();
    assert.equal(await page.evaluate(()=>GuiTingProviderHost.sessionId()),'a');
    const quotaRequests=()=>requests.filter(path=>path==='/relay/provider/usage').length;
    const beforePeek=quotaRequests();
    await page.locator('#quota-reveal').click();
    await page.locator('#quota-tokens').getByText('2,048',{exact:true}).waitFor({timeout:5000});
    assert.equal(quotaRequests(),beforePeek+1);
    await page.locator('#quota-reveal').click();
    assert.equal(await page.locator('#quota-card').isVisible(),false);
    assert.doesNotMatch(await page.locator('#quota-tokens').textContent(),/2,048/);
    assert.equal(await page.locator('#home-mode').getAttribute('aria-checked'),'true');
    await page.locator('#home-mode').click();
    assert.equal(await page.locator('#home-mode').getAttribute('aria-checked'),'false');
    await page.locator('#quota-windows').getByText('每周额度 · codex',{exact:true}).waitFor();await page.locator('#quota-tokens').getByText('2,048',{exact:true}).waitFor();
    assert.equal(await page.locator('#quota-weekly').isHidden(),true);weeklyUsed=75;await page.locator('#quota-refresh').click();await page.locator('#quota-windows').getByText('已用 75% · 剩余 25%',{exact:true}).waitFor();
    quotaFailure=true;await page.locator('#quota-refresh').click();await page.waitForFunction(()=>document.querySelector('#quota-status').textContent.includes('上次结果'));assert.equal(await page.locator('#quota-windows').getByText('已用 75% · 剩余 25%',{exact:true}).count(),1);quotaFailure=false;
    await page.locator('#page-profile .workspace-back').click();await page.locator('.rd-brand-mark').click();await page.locator('#conversation-list [data-session-id="a"]').click();
    await page.locator('#message-input').fill('<img src=x onerror=alert(1)>');await page.locator('#send-button').click();
    await page.locator('#messages').getByText('哈哈，完整回复：<img src=x onerror=alert(1)>',{exact:true}).waitFor();
    assert.equal(await page.locator('#messages img').count(),0);
    assert.equal(await page.locator('#messages .human').count(),1);assert.equal(await page.locator('#messages [data-message-id^="stream:"]').count(),0);
    await page.locator('#image-input').setInputFiles({name:'image.png',mimeType:'image/png',buffer:png});await page.locator('#message-input').fill('带上图片');await page.locator('#send-button').click();
    await page.locator('#messages').getByText('哈哈，完整回复：带上图片',{exact:true}).waitFor();assert.deepEqual(uploads,[{type:'image/png',size:png.length}]);assert.equal(await page.locator('#messages .human .live-attachment img').count(),1);
    await page.locator('#message-input').fill('A 的草稿');await page.locator('#chat-back').click();
    await page.locator('#conversation-list [data-session-id="b"]').click();assert.equal(await page.locator('#message-input').inputValue(),'');
    await page.locator('#message-input').fill('Codex 的消息');await page.waitForFunction(()=>!document.querySelector('#send-button').disabled);await page.locator('#send-button').click();
    await page.locator('#messages').getByText('哈哈，完整回复：Codex 的消息',{exact:true}).waitFor();assert.equal(posts.at(-1).session_id,'b');assert.equal(await page.locator('#add-image').isDisabled(),true);
    await chooseChatTool(page,'#model-button');await page.waitForFunction(()=>document.querySelector('#providerAccountStatus').textContent.includes('已登录'));
    await page.waitForFunction(()=>document.querySelector('#providerCodexModel').value==='fixture-codex' && !document.querySelector('#providerCodexModel').disabled);
    assert.equal(await page.locator('#providerCodexModel').inputValue(),'fixture-codex');
    await page.locator('#providerApiTab').click();await page.locator('#providerUseApi').click();await page.waitForFunction(()=>document.querySelector('#chat-name').textContent==='日常 A');
    await page.getByRole('button',{name:'关闭模型与连接'}).click();assert.equal(await page.locator('#message-input').inputValue(),'A 的草稿');
    await page.setViewportSize({width:1440,height:960});await page.locator('#sidebar-conversations [data-session-id="b"]').click();assert.equal(await page.locator('#message-input').inputValue(),'');
    await page.locator('#sidebar-conversations [data-session-id="a"]').click();assert.equal(await page.locator('#message-input').inputValue(),'A 的草稿');await page.setViewportSize({width:390,height:844});
    await context.setOffline(true);await page.waitForFunction(()=>document.querySelector('#live-toolbar').dataset.status==='offline');
    await page.locator('#message-input').fill('离线时写的草稿');assert.equal(await page.locator('#send-button').isDisabled(),true);
    save(row('离线期间完成的回复'));await context.setOffline(false);
    await page.locator('#messages').getByText('离线期间完成的回复',{exact:true}).waitFor();assert.equal(await page.locator('#message-input').inputValue(),'离线时写的草稿');
    await page.reload();await page.locator('#messages').getByText('离线期间完成的回复',{exact:true}).waitFor();assert.equal(await page.locator('#message-input').inputValue(),'离线时写的草稿');
    // Remembering this device deliberately persists its verified credential,
    // only in the dedicated login record; drafts and settings must not copy it.
    const storedLogin=await page.evaluate(()=>({login:JSON.parse(localStorage.getItem('guiting_preview_device_login_v1')),other:Object.entries(localStorage).filter(([key])=>key!=='guiting_preview_device_login_v1')}));
    assert.equal(storedLogin.login.token,'browser-fixture-secret');assert.equal(storedLogin.login.base,origin+'/relay');assert.equal(JSON.stringify(storedLogin.other).includes('browser-fixture-secret'),false);
    loseResponse=true;await page.locator('#message-input').fill('这条不要自动重发');await page.waitForFunction(()=>!document.querySelector('#send-button').disabled);await page.locator('#send-button').click();
    await page.locator('#send-recovery').waitFor({state:'visible'});const postCount=posts.length;
    await page.locator('#recovery-check').click();await page.reload();await page.locator('#send-recovery').waitFor({state:'visible'});
    // Local recovery is rendered before the remembered login finishes. Wait
    // for that login's auth-change (which closes open sheets) before clicking.
    await page.waitForFunction(()=>document.querySelector('#connection-feedback').textContent.includes('已连接归汀'));
    assert.equal(posts.length,postCount);assert.equal(await page.locator('#message-input').inputValue(),'这条不要自动重发');
    page.once('dialog',dialog=>dialog.accept());await page.locator('#recovery-dismiss').click();await page.locator('#send-recovery').waitFor({state:'hidden'});
    await chooseChatTool(page,'#model-button');
    for(const width of [320,390,1440]){await page.setViewportSize({width,height:width===320?568:960});assert.equal(await page.locator('#connection-dialog').evaluate(el=>el.scrollWidth<=el.clientWidth+1),true,`${width}px connection dialog fits`);}
    await page.getByRole('button',{name:'关闭模型与连接'}).click();
    const removeB=page.locator('#sidebar-conversations [data-delete-session="b"]');await removeB.click();
    assert.equal(await page.locator('#delete-cancel').evaluate(el=>el===document.activeElement),true);await page.locator('#delete-cancel').click();assert.deepEqual(retirements,[]);assert.deepEqual(deletions,[]);
    deletionBusy=true;await removeB.click();await page.locator('#delete-confirm').click();await page.waitForFunction(()=>document.querySelector('#delete-feedback').textContent.includes('任务运行'));
    assert.equal(await removeB.count(),1);assert.deepEqual(deletions,[]);await page.locator('#delete-cancel').click();deletionBusy=false;
    await removeB.click();await page.locator('#delete-confirm').click();await page.waitForFunction(()=>!document.querySelector('#delete-dialog').open);assert.deepEqual(deletions,['b']);assert.equal(await removeB.count(),0);
    await page.locator('#message-input').fill('随会话删除的草稿');await page.locator('#sidebar-conversations [data-delete-session="a"]').click();await page.locator('#delete-confirm').click();await page.waitForFunction(()=>!document.querySelector('#delete-dialog').open);
    assert.deepEqual(deletions,['b','a']);assert.equal(await page.locator('#chat-name').textContent(),'新的对话');assert.equal(await page.locator('#message-input').inputValue(),'');
    await page.reload();await page.waitForFunction(()=>document.querySelector('#live-toolbar').dataset.status==='online');assert.equal(await page.locator('[data-delete-session="a"]').count(),0);
    // All Codex message controls exercise the same public HTTP boundary as API.
    sessions.push({id:'codex-actions',provider:'codex',title:'Codex 操作验收'});
    messages.push(row('分支前的问题','codex-actions','human'),row('分支前的回答','codex-actions'));
    await chooseChatTool(page,'#chat-tools-refresh');await page.locator('#sidebar-conversations [data-session-id="codex-actions"]').click();
    const beforeForkPosts=posts.length;
    await chooseMessageAction(page.locator('#messages .ai').last(),'创建分支');await page.locator('#message-action-confirm').click();await page.waitForFunction(()=>!document.querySelector('#message-action-dialog').open);
    assert.equal(posts.length,beforeForkPosts);assert.equal(await page.locator('#add-image').isDisabled(),true);
    await chooseMessageAction(page.locator('#messages .human').last(),'编辑');await page.locator('#message-action-text').fill('晚安呀');
    for(const hint of ['上一轮','准备新版本']){
      await page.locator('#message-action-confirm').click();
      await page.waitForFunction(text=>document.querySelector('#message-action-feedback').textContent.includes(text),hint);
      assert.equal(await page.locator('#message-action-confirm').isDisabled(),false);
      assert.equal(await page.locator('#message-action-text').inputValue(),'晚安呀');
      assert.equal(posts.length,beforeForkPosts);
    }
    await page.locator('#message-action-text').fill('晚安');await page.locator('#message-action-confirm').click();await page.waitForFunction(()=>!document.querySelector('#message-action-dialog').open);
    await page.locator('#messages').getByText('哈哈，完整回复：晚安',{exact:true}).waitFor();assert.equal(posts.at(-1).text,'晚安');assert.equal(sessions.find(s=>s.id===posts.at(-1).session_id).provider,'codex');
    assert.equal(editAttempts.length,3);assert.equal(new Set(editAttempts).size,1);
    assert.equal(posts.at(-1).client_request_id,editAttempts[0]);assert.equal(posts.length,beforeForkPosts+1);
    const visibleCount=await page.locator('#sidebar-conversations [data-session-id]').count(),oldReply=await page.locator('#messages .ai').last().getAttribute('data-message-id');
    await chooseMessageAction(page.locator('#messages .ai').last(),'重新生成');
    await page.waitForFunction(old=>[...document.querySelectorAll('#messages .ai')].some(el=>Number(el.dataset.messageId)>Number(old)),oldReply);assert.equal(posts.length,beforeForkPosts+2);
    assert.equal(await page.locator('#sidebar-conversations [data-session-id]').count(),visibleCount);assert.equal(await page.locator('#messages .ai .message-version-nav>span').last().textContent(),'2 / 2');
    await chooseMessageAction(page.locator('#messages .human').last(),'创建分支');assert.match(await page.locator('#message-action-description').textContent(),/草稿/);await page.locator('#message-action-confirm').click();await page.waitForFunction(()=>!document.querySelector('#message-action-dialog').open);
    assert.equal(await page.locator('#message-input').inputValue(),'晚安');assert.equal(posts.length,beforeForkPosts+2);assert.deepEqual(forks.map(f=>f.mode),['branch','edit','regenerate','branch']);
    assert.equal(messages.filter(m=>m.meta.api_session==='codex-actions').length,2);

    codexImages=true;originalImageUnavailable=true;
    sessions.push({id:'codex-images',provider:'codex',title:'Codex 图片版本'});
    const attachments=[1,2,3,4].map(n=>({url:`/relay/uploads/image${n}.png`,name:`原图 ${n}`,kind:'image',mime:'image/png',size:png.length}));
    const imagePrompt=row('','codex-images','human',{attachments}),imageReply=row('原图的回答','codex-images');
    messages.push(imagePrompt,imageReply);
    await chooseChatTool(page,'#chat-tools-refresh');await page.locator('#sidebar-conversations [data-session-id="codex-images"]').click();
    const originalPrompt=page.locator(`[data-message-id="${imagePrompt.id}"]`);
    const beforeBranchPosts=posts.length,beforeBranchUploads=uploads.length;
    await chooseMessageAction(originalPrompt,'创建分支');
    assert.match(await page.locator('#message-action-description').textContent(),/4 张原图放入分支草稿/);
    await page.locator('#message-action-confirm').click();
    await page.locator('#message-action-feedback').getByText('原图暂不可读取，原消息已保留。').waitFor();
    originalImageUnavailable=false;
    await page.locator('#message-action-confirm').click();
    await page.locator('#attachment-preview').getByText('已保留 4 张原图').waitFor();
    await page.waitForFunction(()=>document.querySelector('#attachment-preview img[alt="原图 4"]')?.naturalWidth>0);
    assert.equal(forks.at(-1).request_id,forks.at(-2).request_id);
    assert.deepEqual(forks.at(-1).image_draft.attachments,attachments);
    assert.equal(await page.locator('#message-input').inputValue(),'');
    assert.equal(await page.locator('#messages .message').count(),0);
    const previousViewport=page.viewportSize();
    await page.setViewportSize({width:320,height:750});
    await page.reload();await page.waitForFunction(()=>document.querySelector('#live-toolbar').dataset.status==='online');
    await page.locator('#attachment-preview').getByText('已保留 4 张原图').waitFor();
    await page.waitForFunction(()=>document.querySelector('#attachment-preview img[alt="原图 4"]')?.naturalWidth>0);
    const preview=page.locator('#attachment-preview');
    assert.deepEqual(await preview.locator('img').evaluateAll(imgs=>imgs.map(img=>new URL(img.src).pathname)),attachments.map(a=>a.url));
    assert.ok(await preview.evaluate(el=>el.scrollWidth<=el.clientWidth));
    await page.setViewportSize(previousViewport);
    assert.equal(posts.length,beforeBranchPosts);
    await page.locator('#send-button').click();
    await page.waitForFunction(()=>document.querySelectorAll('#messages .ai').length>0);
    assert.equal(posts.length,beforeBranchPosts+1);assert.equal(posts.at(-1).text,'');
    assert.deepEqual(posts.at(-1).attachments,attachments);assert.equal(uploads.length,beforeBranchUploads);
    await page.locator('#sidebar-conversations [data-session-id="codex-images"]').click();
    await originalPrompt.waitFor();originalImageUnavailable=true;
    const beforeImagePosts=posts.length,beforeImageUploads=uploads.length;
    await chooseMessageAction(originalPrompt,'编辑');
    assert.match(await page.locator('#message-action-description').textContent(),/保留 4 张原图/);
    await page.locator('#message-action-text').fill('补上说明');await page.locator('#message-action-confirm').click();
    await page.locator('#message-action-feedback').getByText('原图暂不可读取，原消息已保留。').waitFor();
    assert.equal(posts.length,beforeImagePosts);
    assert.equal(await page.locator('#message-action-text').inputValue(),'补上说明');
    originalImageUnavailable=false;
    await page.locator('#message-action-confirm').click();
    await page.locator('#messages').getByText('哈哈，完整回复：补上说明',{exact:true}).waitFor();
    assert.equal(forks.at(-1).request_id,forks.at(-2).request_id);
    assert.equal(posts.at(-1).text,'补上说明');assert.deepEqual(posts.at(-1).attachments,attachments);
    await page.locator('#messages .human').last().getByRole('button',{name:'上一个版本',exact:true}).click();
    await originalPrompt.waitFor();
    const originalReply=page.locator(`[data-message-id="${imageReply.id}"]`);
    originalImageUnavailable=true;
    await chooseMessageAction(originalReply,'重新生成');
    await page.getByText('原图暂不可读取，原消息已保留。',{exact:true}).filter({visible:true}).waitFor();
    assert.equal(posts.length,beforeImagePosts+1);
    assert.equal(await originalReply.isVisible(),true);
    originalImageUnavailable=false;
    await chooseMessageAction(originalReply,'重新生成');
    await page.locator('#messages .ai .message-version-nav').getByText('2 / 2',{exact:true}).waitFor();
    assert.equal(posts.at(-1).text,'');assert.deepEqual(posts.at(-1).attachments,attachments);
    assert.equal(posts.length,beforeImagePosts+2);assert.equal(uploads.length,beforeImageUploads);

    const audio={url:'/relay/uploads/voice-abcdefghijklmn.wav',name:'录音.wav',kind:'audio',mime:'audio/wav',size:wav.length};
    const voice=row('原始转写','codex-voice','human',{attachments:[audio],voice:true,transcribed:true});
    const answer=row('原始回答','codex-voice');
    sessions.push({id:'codex-voice',provider:'codex',title:'录音版本'});
    messages.push(voice,answer,row('原对话的后文','codex-voice','human'));
    await chooseChatTool(page,'#chat-tools-refresh');
    await page.locator('#sidebar-conversations [data-session-id="codex-voice"]').click();
    const spoken=page.locator(`[data-message-id="${voice.id}"]`),reply=page.locator(`[data-message-id="${answer.id}"]`);
    await chooseMessageAction(spoken,'编辑');
    assert.equal(await page.getByLabel('转写文字',{exact:true}).inputValue(),'原始转写');
    const confirmVoice=page.locator('#message-action-confirm');
    await page.locator('#message-action-text').fill('  ');await confirmVoice.click();
    await page.locator('#message-action-feedback').getByText('请填写录音的转写文字。').waitFor();
    recordingMissing=true;
    await page.locator('#message-action-text').fill('核对后的文字');await confirmVoice.click();
    await page.locator('#message-action-feedback').getByText('原录音暂不可读取，原消息已保留。').waitFor();
    assert.equal(await page.locator('#message-action-text').inputValue(),'核对后的文字');
    recordingMissing=false;
    await confirmVoice.click();await page.locator('#messages').getByText('语音答复 核对后的文字').waitFor();
    assert.equal(retainedVoicePosts[0].text,'核对后的文字');
    assert.equal(retainedVoicePosts[0].sid,versions.at(-1).version_id);
    await page.locator('#messages .human').last().getByRole('button',{name:'上一个版本',exact:true}).click();
    await page.locator('#messages').getByText('原对话的后文').waitFor();
    await chooseMessageAction(reply,'重新生成');
    await page.locator('#messages').getByText('语音答复 原始转写').waitFor();
    assert.equal(retainedVoicePosts[1].text,'原始转写');
    await page.locator('#messages .ai').last().getByRole('button',{name:'上一个版本',exact:true}).click();
    await chooseMessageAction(spoken,'创建分支');await confirmVoice.click();
    await preview.getByText('已保留原录音').waitFor();
    const branchId='codex-fork-'+forks.at(-1).request_id.replaceAll('-','');
    assert.deepEqual(forks.at(-1).voice_draft.attachments,[audio]);
    await page.setViewportSize({width:320,height:750});
    await page.reload();await page.waitForFunction(()=>document.querySelector('#live-toolbar').dataset.status==='online');
    await preview.getByText('已保留原录音').waitFor();
    await preview.locator('audio').evaluate(el=>el.play());
    await page.waitForFunction(()=>document.querySelector('#attachment-preview audio')?.currentTime>0);
    assert.ok(await preview.evaluate(el=>el.scrollWidth<=el.clientWidth));
    assert.equal(await page.locator('#message-input').inputValue(),'原始转写');
    assert.equal(retainedVoicePosts.length,2);
    await page.locator('#message-input').fill('分支新问题');
    recordingMissing=true;
    await page.locator('#send-button').click();
    await page.getByText('原录音暂不可读取，草稿已保留。',{exact:true}).filter({visible:true}).waitFor();
    assert.equal(await page.locator('#message-input').inputValue(),'分支新问题');
    recordingMissing=false;
    await page.locator('#send-button').click();
    await page.locator('#messages').getByText('语音答复 分支新问题').waitFor();
    assert.equal(retainedVoicePosts.at(-1).sid,branchId);
    assert.equal(retainedVoicePosts.length,4);
    for(const post of retainedVoicePosts)assert.deepEqual(post.attachment,audio);
    assert.equal(uploads.length,beforeImageUploads);assert.equal(posts.length,beforeImagePosts+2);
    await page.setViewportSize(previousViewport);

    rejectAuth=true;await chooseChatTool(page,'#chat-tools-refresh');await page.waitForFunction(()=>document.querySelector('#connection-feedback').textContent.includes('密钥无效'));
    assert.equal(await page.locator('#chat-tools-refresh').evaluate(el=>el.hidden),true);
    assert.equal(await page.locator('#model-label').textContent(),'未连接');
    assert.match(await page.locator('#chat-tools-note').textContent(),/重新连接/);
    assert.equal(await page.locator('#messages .message').count(),0);assert.equal(await page.evaluate(()=>sessionStorage.getItem('guiting_preview_login_v1')),null);assert.equal(await page.evaluate(()=>localStorage.getItem('guiting_preview_device_login_v1')),null);
    assert.deepEqual(errors,[]);
    await context.close();
  } finally {await browser?.close();for(const stream of streams)stream.end();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
});
