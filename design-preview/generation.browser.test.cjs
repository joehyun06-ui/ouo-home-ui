const {chooseChatTool} = require('./chat-controls.browser.cjs');
const {test}=require('node:test');
const assert=require('node:assert/strict');
const http=require('node:http');
const fs=require('node:fs');
const path=require('node:path');
const {chromium,webkit}=require('playwright');
const {createPreview}=require('../scripts/provider-settings-preview.cjs');
const fixtureImage=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAMAAAACACAIAAADS5vE8AAAB6klEQVR4nO3SMRHDQADEQPMHFLep0oWCsZjBt6diZ8RAez33T4c+/68OXfND8eaH4gEEEEAAAZRtfigeQAABBBBA2eaH4gEEEEAAAZRtfigeQAABBBBA2eaH4gEEEEAAAZRtfigeQAABBBBA2eaH4gEEEEAAAZRtfigeQAABBBBA2eaH4gEEEEAAAZRtfigeQAABBBBA2eaH4gEEEEAAAZRtfigeQAABBBBA2eaH4gEEEEAAAZRtfigeQAABBBBA2eaH4gEEEEAAAZRtfigeQAABBBBA2eaH4gEEEEAAAZRtfigeQAABBBBA2eaH4gEEEEAAAZRtfigeQAABBBBA2eaH4gEEEEAAAZRtfigeQAABBBBA2eaH4gEEEEAAAZRtfigeQAABBBBA2eaH4gEEEEAAAZRtfigeQAABBBBA2eaH4gEEEEAAAZRtfigeQAABBBBA2eaH4gEEEEAAAZRtfigeQAABBBBA2eaH4gEEEEAAAZRtfigeQAABBBBA2eaH4gEEEEAAAZRtfigeQAABBBBA2eaH4gEEEEAAAZRtfigeQAABBBBA2eaH4gEEEEAAAZRtfigeQAABBBBA2eaH4gEEEEAAAZRtfigeQAABBBBA2eaH4gEEEEAAAZRtfigeQAABBBBA2eaH4r2Ji6z0Q5a3RAAAAABJRU5ErkJggg==','base64');

for(const provider of ['codex','api'])for(const engine of [chromium,webkit])test(`${provider} streaming, reload and exact stop in ${engine.name()}`,{timeout:90000},async()=>{
  const staticServer=createPreview({fixture:false}),streams=new Set(),messages=[],posts=[],stops=[],steers=[],errors=[],uploads=[];
  let generation=null,progress=null,next=0,releaseStop,holdImage=false;
  const signals=[],cadenceWrites=[];
  let cadence={mode:'natural',revision:0};
  const tid='a'.repeat(32), chineseId='b'.repeat(32), translations=[], reads=[];
  const deepId='c'.repeat(32), deepText='我想留住这一瞬。'.repeat(124)+'窗外一片月光。🌙';
  const emit=value=>{for(const stream of streams)stream.write(`data: ${JSON.stringify(value)}\n\n`);};
  const save=value=>{messages.push(value);emit(value);};
  const envelope=()=>({ok:true,contract_version:1,api_session:'codex-chat',generation,snapshot:progress});
  function snapshot(text,revision){progress={type:'reply_snapshot',provider,api_session:'codex-chat',generation_id:generation.id,canonical_message_id:generation.canonical_message_id,stream_id:generation.id,epoch:'browser-fixture',revision,text,ts:'2026-10-07T00:00:00Z'};emit(progress);}
  const server=http.createServer(async(req,res)=>{
    const url=new URL(req.url,'http://fixture');if(!url.pathname.startsWith('/relay/')){staticServer.emit('request',req,res);return;}
    const json=(value,status=200)=>res.writeHead(status,{'Content-Type':'application/json'}).end(JSON.stringify(value));
    if((req.headers.authorization||`Bearer ${url.searchParams.get('token')}`)!=='Bearer generation-fixture'){json({error:'unauthorized'},401);return;}
    const endpoint=url.pathname.slice(6);
    if(endpoint==='/api/thoughts/settings/mode'){
      if(req.method==='POST'){
        const chunks=[];for await(const chunk of req)chunks.push(chunk);
        const value=JSON.parse(Buffer.concat(chunks));cadenceWrites.push(value);
        if(value.revision!==cadence.revision){json({},409);return;}
        cadence={mode:value.mode,revision:value.revision+1};
      }
      json(cadence);return;
    }
    if(endpoint==='/api/thoughts/'+deepId){
      if(url.searchParams.get('preview')==='1'){json({thought_id:deepId,message_id:9,summary:'想留住这一刻。'});return;}
      reads.push([req.method,url.searchParams.get('session_id')]);
      json({thought_id:deepId,message_id:9,summary:'想留住这一刻。',source_language:'zh-CN',content:deepText});return;
    }
    if(endpoint==='/api/thoughts/'+chineseId){
      if(url.searchParams.get('preview')==='1'){json({thought_id:chineseId,message_id:4,summary:'我记得短暂的停顿。'});return;}
      reads.push([req.method,url.searchParams.get('session_id')]);
      json({thought_id:chineseId,message_id:4,summary:'我记得短暂的停顿。',source_language:'zh-CN',content:'那一小段停顿，我还记得。'});return;
    }
    if(endpoint==='/api/thoughts/'+tid){
      if(url.searchParams.get('preview')==='1'){json({thought_id:tid,message_id:6,summary:'A small pause.'});return;}
      reads.push([req.method,url.searchParams.get('session_id')]);
      json({thought_id:tid,message_id:6,summary:'A small pause.',content:'A <b>pause</b>.'});return;
    }
    if(endpoint==='/api/thoughts/'+tid+'/translate'){
      const body=[];for await(const chunk of req)body.push(chunk);
      translations.push([req.method,url.searchParams.get('session_id'),JSON.parse(Buffer.concat(body))]);
      if(translations.length===1){json({error:'unavailable'},503);return;}
      json({thought_id:tid,target_language:'zh-CN',translation:'停了一下。'});return;
    }
    if(endpoint==='/api/thoughts/activity'){
      const raw=[];for await(const chunk of req)raw.push(chunk);
      signals.push(JSON.parse(Buffer.concat(raw)));json({ok:true});return;
    }
    if(endpoint==='/app/stream'){res.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-cache'});res.write(': connected\n\n');streams.add(res);req.on('close',()=>streams.delete(res));return;}
    if(endpoint==='/app/provider/capabilities'){json({contract_version:1,trace_activity:true,web_sessions:{provider_immutable:true,providers:{api:{create:true,generation_controls:true,steer:true},codex:{create:true,text_only:false,image_input:true,generation_controls:true,steer:true}}}});return;}
    if(endpoint==='/app/upload'){
      const chunks=[];for await(const chunk of req)chunks.push(chunk);uploads.push(Buffer.concat(chunks));
      assert.equal(req.headers['content-type'],'image/png');json({url:'/relay/uploads/att-abcdefghijklmn.png',kind:'image',mime:'image/png',name:'test.png',size:fixtureImage.length});return;
    }
    if(endpoint==='/uploads/att-abcdefghijklmn.png'){res.writeHead(200,{'Content-Type':'image/png'}).end(fixtureImage);return;}
    if(endpoint==='/app/sessions'){json({sessions:[{id:'codex-chat',title:'阿晏',provider}],active_session:'codex-chat',legacy_available:false});return;}
    if(endpoint==='/app/history'){json({messages:messages.filter(m=>m.id>Number(url.searchParams.get('since')))});return;}
    if(endpoint.endsWith('/generation')){json(holdImage?{...envelope(),generation:null,snapshot:null}:envelope());return;}
    if(endpoint.endsWith('/generation/steer')){
      const chunks=[];for await(const chunk of req)chunks.push(chunk);
      const body=JSON.parse(Buffer.concat(chunks));steers.push(body);
      assert.equal(body.generation_id,generation.id);
      if(steers.length===1){json({error:'generation_steer_uncertain'},409);return;}
      json({ok:true,api_session:'codex-chat',generation_id:generation.id,request_id:body.request_id,state:'acknowledged',revision:body.revision});return;
    }
    if(endpoint.endsWith('/generation/stop')){
      const chunks=[];for await(const chunk of req)chunks.push(chunk);const body=JSON.parse(Buffer.concat(chunks));stops.push(body);
      if(body.generation_id!==generation.id){json({error:'generation_not_found'},404);return;}
      await new Promise(resolve=>{releaseStop=resolve;});
      generation={...generation,status:'stopping',can_stop:false};json(envelope());return;
    }
    if(endpoint==='/app/send'){
      const chunks=[];for await(const chunk of req)chunks.push(chunk);const body=JSON.parse(Buffer.concat(chunks));posts.push(body);
      const id=++next;save({id,from:'human',kind:'user',text:body.text,ts:new Date().toISOString(),meta:{api_session:'codex-chat',attachments:body.attachments||[]}});
      generation={id:`${provider}-gen-${id}`,canonical_message_id:id,status:'running',terminal:false,can_stop:true,assistant_message_id:null,...(provider==='api'?{can_steer:true,steer_revision:0}:{})};
      generation.elapsed_ms=3150;generation.model='turn-fixture';
      generation.public_process={provider,version:1,question_id:id,images:body.attachments?.length||0,
        tools:['completed','pending'],context_tokens:400,context_window:5000};
      progress=null;
      json({id});return;
    }
    if(endpoint==='/provider/status'){json({connected:true,login_status:'succeeded',rate_limits:[]});return;}
    if(endpoint==='/provider/usage'){json({});return;}
    json({error:'not_found'},404);
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const origin=`http://127.0.0.1:${server.address().port}`;let browser;
  try{
    browser=await engine.launch({headless:true});const context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'});
    await context.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
    await context.addInitScript(apiBase=>{window.GUITING_CONFIG={apiBase};},origin+'/relay');
    const page=await context.newPage();page.on('pageerror',error=>errors.push(error.message));
    await page.goto(origin+'/design-preview/?page=chat');await chooseChatTool(page,'#model-button');await page.locator('#relay-secret').fill('generation-fixture');await page.locator('#live-connect').click();
    await page.waitForFunction(()=>document.querySelector('#connection-feedback').dataset.error==='true'||
      (!document.querySelector('#connection-dialog').open&&document.querySelector('#live-toolbar').dataset.status==='online'));
    assert.equal(await page.locator('#connection-feedback').getAttribute('data-error'),'false',await page.locator('#connection-feedback').textContent());
    assert.equal(await page.locator('#live-toolbar #live-steer, #messages .message-steer-actions').count(),0);
    assert.equal(await page.locator('#live-steer').isHidden(),true);
    await page.locator('#chat-back').click();await page.locator('#page-list .workspace-back').click();
    await page.locator('[data-relic-action="settings"]').click();
    assert.equal(await page.locator('#home-mode').getAttribute('aria-checked'),'true');
    await page.locator('#home-mode').click();
    assert.equal(await page.locator('#process-mode').inputValue(),'light');
    assert.equal(await page.locator('#process-tone').count(),0);
    const select=page.locator('#trace-cadence');
    const waitMode=value=>page.waitForFunction(v=>{
      const field=document.getElementById('trace-cadence');return !field.disabled&&field.value===v;
    },value);
    await waitMode('natural');
    await select.selectOption('companion');await waitMode('companion');
    assert.deepEqual(cadenceWrites,[{mode:'companion',revision:0}]);
    cadence={mode:'natural',revision:2}; // Another device wrote first.
    await select.selectOption('natural');
    await page.locator('#trace-cadence-retry').waitFor({state:'visible'});
    assert.equal(await select.isDisabled(),true);
    await page.locator('#trace-cadence-retry').click();await waitMode('natural');
    assert.equal(cadenceWrites.length,2); // Lost or conflicting writes are never replayed.
    await select.selectOption('companion');await waitMode('companion');
    await page.locator('#process-mode').selectOption('technical');
    await page.setViewportSize({width:320,height:844});
    const settings=page.locator('#page-profile .process-settings');
    await settings.scrollIntoViewIfNeeded();
    assert.ok(await settings.evaluate(el=>el.scrollWidth<=el.clientWidth+1&&el.getBoundingClientRect().right<=innerWidth));
    await page.setViewportSize({width:390,height:844});
    await page.locator('#page-profile .workspace-back').click();
    await page.locator('[data-relic-action="chat"]').click();
    await page.locator('#chat-back').click();
    await page.locator('#conversation-list [data-session-id="codex-chat"]').click();
    await page.locator('#message-input').fill('好');await page.getByRole('button',{name:'发送消息',exact:true}).click();
    await page.waitForFunction(()=>document.querySelector('#send-button').dataset.action==='stop'&&!document.querySelector('#send-button').disabled);
    const report=page.locator('#live-process .reply-process');
    const waiting=report.locator(':scope > summary');
    await waiting.waitFor({state:'visible'});
    assert.match(await waiting.innerText(),/^i see you · turn-fixture · 3\.1 秒$/);
    assert.equal(await page.locator('#live-process .process-caption').count(),0);
    assert.equal(await page.locator('.inner-trace').count(),0);
    assert.deepEqual(reads,[]);
    await report.locator(':scope > summary').click();
    await report.locator('dl').waitFor();
    assert.match(await report.innerText(),/turn-fixture/);
    assert.match(await report.innerText(),/1 · 已完成 → 2 · 等待确认/);
    assert.equal((await report.innerText()).match(/i see you/g).length,1);
    assert.doesNotMatch(await report.innerText(),/角色字幕|正在生成/);
    await report.locator(':scope > summary').click();
    assert.equal(await page.locator('#live-steer').isHidden(),true);
    snapshot('哈哈',2);
    const steer=page.getByRole('button',{name:'纠偏',exact:true});
    await steer.focus();
    snapshot('哈哈，慢慢说给你听。',7);emit({...progress,revision:3,text:'旧片段'});
    await page.locator('#messages').getByText('哈哈，慢慢说给你听。',{exact:true}).waitFor();
    assert.equal(await page.locator('#messages .ai').count(),1);
    assert.equal(await page.locator('#messages .ai .message-more').count(),0,'streaming replies have no premature actions');
    assert.equal(await steer.evaluate(button=>document.activeElement===button),true);
    assert.equal(await page.locator('#messages .message-steer-actions').count(),1);
    assert.equal(await steer.evaluate(button=>!!button.closest('#messages [data-message-id^="stream:"] .message-steer-actions')),true);
    assert.equal(await page.locator('#live-toolbar #live-steer').count(),0);
    await page.locator('#message-input').fill('下一条草稿');await page.locator('#message-input').press('Enter');
    assert.equal(stops.length,0);assert.equal(posts.length,1);
    await steer.click();
    await page.getByLabel('补充指令').fill('先说结论');
    assert.equal(await page.getByText('会停止接收当前回答，并用原问题和补充指令发起新请求。原请求仍可能计费。',{exact:true}).isVisible(),provider==='api');
    await page.getByRole('button',{name:provider==='api'?'按补充指令重答':'发送给当前回复',exact:true}).click();
    await page.getByText('送达待确认。再次点击会核对同一条指令。',{exact:true}).waitFor();
    await page.getByRole('button',{name:'核对送达',exact:true}).click();
    await page.getByText(provider==='api'?'已接收补充指令。':'Codex 已收到指令。',{exact:true}).waitFor();
    assert.equal(steers.length,2);
    assert.deepEqual(steers[1],provider==='api'?{...steers[0],check_only:true}:steers[0]);
    assert.equal(steers[0].text,'先说结论');
    assert.equal(steers[0].revision,provider==='api'?0:undefined);
    assert.equal(posts.length,1);
    await page.getByRole('button',{name:'关闭纠偏'}).click();
    assert.equal(await page.locator('#message-input').inputValue(),'下一条草稿');
    await page.reload();await page.locator('#messages').getByText('哈哈，慢慢说给你听。',{exact:true}).waitFor();
    assert.equal(await page.locator('#message-input').inputValue(),'下一条草稿');
    fs.mkdirSync(path.join(__dirname,'../test-artifacts'),{recursive:true});
    assert.equal(await page.locator('#process-mode').inputValue(),'technical');
    assert.match(await waiting.innerText(),/^i see you · /);
    await report.locator(':scope > summary').click();
    await report.locator('dl').waitFor();
    await page.screenshot({path:path.join(__dirname,`../test-artifacts/home-streaming-active-${provider}-${engine.name()}.png`)});
    await page.getByRole('button',{name:'停止生成',exact:true}).click();
    await page.waitForFunction(()=>document.querySelector('#live-status').textContent.includes('等待确认'));
    await page.locator('.live-message-state').filter({hasText:'正在停止…'}).first().waitFor();
    assert.match(await waiting.innerText(),/^正在停止/);
    for(let i=0;!releaseStop&&i<80;i++)await new Promise(resolve=>setTimeout(resolve,25));
    assert.deepEqual(stops,[{generation_id:generation.id}]);assert.equal(await page.locator('#send-button').isDisabled(),true);
    const acknowledgement=page.waitForResponse(r=>r.url().endsWith('/generation/stop'));
    releaseStop();
    await acknowledgement;
    const stopped={id:++next,from:'ai',kind:'reply',text:progress.text,ts:new Date().toISOString(),meta:{provider,api_session:'codex-chat',generation_id:generation.id,stream_id:generation.id,finish_reason:'interrupted',usage:{input_tokens:8,output_tokens:6}}};
    Object.assign(stopped.meta,{source:provider+'_generation',reply_to:String(generation.canonical_message_id),
      public_process:{...generation.public_process,model:'turn-fixture',elapsed_ms:3750,tools:['completed','cancelled']},
      ...(provider==='api'?{api:{model:'turn-fixture',usage:stopped.meta.usage},generation:{elapsed_ms:3750}}:{})});
    generation={...generation,status:'interrupted',terminal:true,can_stop:false,assistant_message_id:stopped.id};progress=null;save(stopped);
    await page.locator('#messages').getByText(provider==='api'?'已停止接收':'已停止生成',{exact:true}).waitFor();
    await page.waitForFunction(()=>document.querySelector('#send-button').dataset.action==='send'&&document.querySelector('#live-steer').hidden);
    assert.equal(await page.locator('#messages .message-steer-actions').count(),0);
    assert.equal(await page.locator('#messages .ai').count(),1);assert.equal(await page.locator('#messages [data-message-id^="stream:"]').count(),0);
    assert.equal(await page.locator('#messages .ai .message-more').count(),1);
    assert.equal(await page.locator('#message-input').inputValue(),'下一条草稿');assert.equal(posts.length,1);
    assert.equal(await page.locator('#live-process > *').count(),0);
    const saved=page.locator('#messages .ai .reply-process').first();
    assert.equal(await saved.evaluate(el=>el.open),false);
    await saved.locator(':scope > summary').click();
    await saved.locator('dl').waitFor();
    assert.match(await saved.innerText(),/1 · 已完成 → 2 · 已取消/);
    assert.match(await saved.innerText(),/已中断/);
    // Only the usage source changes. Null must retract the previous value in
    // both the bubble and the open technical view without collapsing either.
    assert.match(await saved.innerText(),/输入 8 · 输出 6/);
    stopped.meta.version_usage=null;emit(stopped);
    await saved.locator('dd').getByText('Token · 服务未提供',{exact:true}).waitFor();
    const bubbleUsage=page.locator('#messages .ai .message-usage').first();
    assert.equal(await bubbleUsage.textContent(),'Token · 服务未提供');
    assert.match(await bubbleUsage.getAttribute('aria-label'),/此消息版本/);
    stopped.meta.version_usage={total_tokens:0};emit(stopped);
    await saved.locator('dd').getByText('0 Token',{exact:true}).waitFor();
    assert.equal(await bubbleUsage.textContent(),'0 Token');
    assert.equal(await page.locator('#message-input').inputValue(),'下一条草稿');
    await page.setViewportSize({width:320,height:844});
    assert.equal(await saved.evaluate(el=>el.scrollWidth<=el.clientWidth+1&&el.getBoundingClientRect().right<=innerWidth),true);
    await page.setViewportSize({width:390,height:844});
    await saved.locator(':scope > summary').click();
    // V89 keeps the message menu next to the time and the process collapsed.
    const answer=page.locator('#messages .ai').first();
    for(const width of [320,390,1280]){
      await page.setViewportSize({width,height:844});
      const row=await answer.evaluate(article=>{
        const stamp=article.querySelector('.message-timestamp').getBoundingClientRect();
        const more=article.querySelector('.message-more').getBoundingClientRect();
        const panel=article.querySelector('.reply-process').getBoundingClientRect();
        return {sameRow:stamp.top<more.bottom&&stamp.bottom>more.top,
          fits:panel.left>=0&&panel.right<=innerWidth+1,models:article.innerText.split('turn-fixture').length-1};
      });
      assert.deepEqual(row,{sameRow:true,fits:true,models:1},provider+' '+width);
    }
    await page.setViewportSize({width:390,height:844});
    await answer.locator('.message-more').click();
    await page.locator('#message-details summary').click();
    assert.match(await page.locator('#message-details').innerText(),/turn-fixture/);
    assert.match(await page.locator('#message-details').innerText(),/0 Token/);
    await page.getByRole('button',{name:'关闭消息操作'}).click();
    assert.equal(await saved.evaluate(el=>el.open),false);
    const overlap=await page.evaluate(()=>{const message=document.querySelector('#message-scroll').getBoundingClientRect(),button=document.querySelector('#send-button').getBoundingClientRect();return button.top<message.bottom;});assert.equal(overlap,false);
    fs.mkdirSync(path.join(__dirname,'../test-artifacts'),{recursive:true});await page.screenshot({path:path.join(__dirname,`../test-artifacts/home-streaming-${provider}-${engine.name()}.png`)});
    await page.reload();await page.locator('#messages').getByText(provider==='api'?'已停止接收':'已停止生成',{exact:true}).waitFor();assert.equal(stops.length,1);assert.equal(posts.length,1);assert.deepEqual(errors,[]);
    assert.equal(await saved.evaluate(el=>el.open),false);
    // The timestamp and action row may be wider; neither stretches the bubble.
    const shortBubble=async()=>page.locator('#messages .human').first().evaluate(article=>{
      const bubble=article.querySelector('.bubble'),range=document.createRange();range.selectNodeContents(bubble.querySelector('.message-content'));
      const style=getComputedStyle(bubble),box=bubble.getBoundingClientRect(),body=article.querySelector('.message-body').getBoundingClientRect();
      return {width:box.width,text:range.getBoundingClientRect().width,padding:parseFloat(style.paddingLeft)+parseFloat(style.paddingRight),right:Math.abs(box.right-body.right)};
    });
    for(const width of [320,390,1280]){await page.setViewportSize({width,height:844});const size=await shortBubble();assert.ok(size.width<=size.text+size.padding+3,JSON.stringify(size));assert.ok(size.right<2);}
    await page.setViewportSize({width:390,height:844});
    const longAnswer='在这一页的末尾，还留着一点阳光。'.repeat(52);
    for(const caption of ['', '看看这张图']){
      assert.equal(await page.locator('#add-image').isDisabled(),false);
      await page.locator('#message-input').fill(caption);await page.locator('#image-input').setInputFiles({name:'test.png',mimeType:'image/png',buffer:fixtureImage});
      await page.locator('#attachment-preview img').waitFor();await page.getByRole('button',{name:'发送消息',exact:true}).click();
      try{await page.waitForFunction(()=>document.querySelector('#send-button').dataset.action==='stop');}
      catch(error){error.message+=' '+JSON.stringify({provider,engine:engine.name(),posts:posts.length,uploads:uploads.length,ui:await page.evaluate(()=>({status:document.querySelector('#live-status').textContent,recovery:document.querySelector('#send-recovery-text').textContent,disabled:document.querySelector('#send-button').disabled}))});throw error;}
      assert.equal(posts.at(-1).text,caption);assert.equal(posts.at(-1).attachments[0].kind,'image');assert.deepEqual(uploads.at(-1),fixtureImage);
      const reply={id:++next,from:'ai',kind:'reply',text:caption?longAnswer:'图片已收到',ts:new Date().toISOString(),meta:{provider,api_session:'codex-chat',generation_id:generation.id,stream_id:generation.id}};
      Object.assign(reply.meta,{thought_id:caption?tid:chineseId,finish_reason:'completed',source:provider+'_generation'});
      generation={...generation,status:'completed',terminal:true,can_stop:false,assistant_message_id:reply.id};progress=null;save(reply);
      await page.waitForFunction(()=>document.querySelector('#send-button').dataset.action==='send');
    }
    const visibleAtEnd=async()=>page.waitForFunction(()=>{
      const area=document.querySelector('#message-scroll').getBoundingClientRect();
      const last=document.querySelector('[data-message-id="6"]');
      const title=last?.querySelector('.trace-title')?.getBoundingClientRect();
      const bubble=last?.querySelector('.bubble')?.getBoundingClientRect();
      return title && bubble.height>area.height && title.bottom<=bubble.top+1;
    });
    await visibleAtEnd();
    await page.reload();await page.waitForFunction(()=>[...document.querySelectorAll('#messages .human .live-attachment img')].filter(img=>img.complete&&img.naturalWidth===192).length===2);
    await visibleAtEnd();
    const chinese=page.locator('[data-message-id="4"] .inner-trace');
    const card=page.locator('[data-message-id="6"] .inner-trace');
    await card.waitFor();assert.equal(await page.locator('.inner-trace').count(),2);
    assert.equal(await card.evaluate(el=>el.open),false);
    assert.deepEqual(reads,[]);assert.deepEqual(translations,[]);
    await chinese.locator('summary').scrollIntoViewIfNeeded();
    await chinese.locator('.trace-preview').getByText('我记得短暂的停顿。').waitFor();
    assert.deepEqual(reads,[]);
    const separateRow=async(open)=>{
      const geometry=await chinese.evaluate((card,open)=>{
        const article=card.closest('article'),body=article.querySelector('.message-body');
        const prose=card.querySelector(open?'.trace-original':'.trace-preview');
        const text=prose.getBoundingClientRect(),reply=body.querySelector('.bubble').getBoundingClientRect();
        const avatar=article.querySelector('.message-avatar').getBoundingClientRect();
        const summary=card.querySelector('summary').getBoundingClientRect();
        const heading=card.querySelector('summary > .trace-heading');
        const title=heading.getBoundingClientRect();
        const preview=card.querySelector('.trace-preview').getBoundingClientRect();
        const spoken=body.querySelector('.message-content').getBoundingClientRect();
        const style=getComputedStyle(prose),size=parseFloat(style.fontSize);
        const inkStart=text.left+parseFloat(style.borderLeftWidth)+parseFloat(style.paddingLeft);
        return {
          titled:heading.textContent==='❥心迹：'&&card.querySelectorAll('.trace-heading').length===1&&
            getComputedStyle(heading,'::after').content!=='none'&&title.height>0&&
            Math.abs(title.bottom-text.top)<1&&text.height>0&&(open?preview.height===0:preview.height>0),
          separate:card.parentElement===article&&!body.contains(card)&&text.bottom+16<=reply.top&&
            !card.querySelector('.bubble,.message-avatar,.message-body,.reply-process,.message-timestamp'),
          aligned:Math.abs(avatar.top-text.top)<2&&Math.abs(title.left-text.left)<1&&
            Math.abs(text.left-reply.left)<1&&Math.abs(inkStart-spoken.left)<1,
          clear:[card,heading,prose,card.querySelector('.trace-sheet'),card.querySelector('summary')].every(node=>{
            const style=getComputedStyle(node);
            return style.backgroundColor==='rgba(0, 0, 0, 0)'&&style.boxShadow==='none'&&style.borderTopWidth==='0px'&&
              style.borderTopLeftRadius==='0px'&&(style.backdropFilter||style.webkitBackdropFilter||'none')==='none';
          }),
          readable:text.right<=innerWidth&&summary.width>=44&&summary.height>=44&&
            style.borderLeftWidth==='2px'&&style.fontStyle==='italic'&&size===12&&
            parseFloat(style.lineHeight)/size>=1.65&&getComputedStyle(body.querySelector('.bubble')).fontSize==='15px',
          plain:!body.innerText.includes('❥心迹')&&!body.innerText.includes('停顿')&&
            body.querySelector('.message-timestamp').getBoundingClientRect().top>=reply.bottom
        };
      },open);
      assert.deepEqual(geometry,{titled:true,separate:true,aligned:true,clear:true,readable:true,plain:true});
    };
    await separateRow(false);
    await chinese.locator('.trace-preview').click();
    await chinese.locator('.trace-original').getByText('那一小段停顿，我还记得。').waitFor();
    await separateRow(true);
    assert.equal(await chinese.locator('.trace-preview').textContent(),'我记得短暂的停顿。');
    assert.equal(await chinese.locator('.trace-preview').isVisible(),false);
    assert.equal(await chinese.locator('summary').getAttribute('aria-label'),'收起心迹');
    assert.equal(await chinese.locator('button').count(),0);
    assert.equal(await chinese.locator('.trace-translation').isVisible(),false);
    await chinese.locator('.trace-heading').click();
    await chinese.locator('.trace-preview').getByText('我记得短暂的停顿。').waitFor();
    await separateRow(false);
    // The full text takes the synopsis's place without shifting the first line.
    assert.equal(await chinese.evaluate(card=>{
      const y=card.querySelector('.trace-preview').getBoundingClientRect().top;
      card.querySelector('.trace-heading').click();
      return card.open && card.querySelector('.trace-original').getBoundingClientRect().top===y;
    }),true);
    await chinese.locator('.trace-original').waitFor();
    assert.deepEqual(reads,[['GET','codex-chat']]);assert.deepEqual(translations,[]);
    await card.locator('summary').scrollIntoViewIfNeeded();
    await card.locator('.trace-preview').getByText('A small pause.').waitFor();
    await card.locator('.trace-preview').click();
    await card.getByText('A <b>pause</b>.',{exact:true}).waitFor();
    assert.deepEqual(reads,Array(2).fill(['GET','codex-chat']));assert.deepEqual(translations,[]);
    assert.equal(await card.locator('b').count(),0);
    await card.getByText('翻译',{exact:true}).click();
    await card.getByText('翻译失败，重试').click();
    await card.getByText('停了一下。').waitFor();
    assert.equal(await card.locator('.trace-original').isVisible(),true);
    assert.equal(await card.locator('.trace-value').evaluate(node=>{
      const style=getComputedStyle(node);
      return style.fontStyle==='italic'&&style.fontSize==='12px'&&style.borderLeftWidth==='2px';
    }),true);
    await card.getByText('收起译文').click();
    assert.equal(await card.locator('.trace-value').isVisible(),false);
    await card.getByText('展开译文').click();
    assert.deepEqual(translations,Array(2).fill(['POST','codex-chat',{target_language:'zh-CN'}]));
    assert.equal(await page.locator('[data-message-id="6"] .message-content').innerText(),longAnswer);
    assert.equal(await page.locator('#messages article').count(),6);
    assert.equal(uploads.length,2);assert.equal(posts.length,3);assert.deepEqual(errors,[]);
    // No signals for ordinary replies, typing, or a normal send.
    assert.deepEqual(signals,[]);
    save({id:++next,from:'ai',kind:'reply',text:'主动问候',ts:new Date().toISOString(),
      meta:{api_session:'codex-chat',autonomous:true,source:'autonomous_wake'}});
    const seen=page.locator('[data-message-id="7"]');
    await seen.waitFor();await seen.scrollIntoViewIfNeeded();
    const composer=page.locator('#message-input');
    await composer.fill('local-only-no-transfer');
    await composer.selectText();await composer.press('Backspace');
    await page.waitForTimeout(3000);
    assert.deepEqual(signals,[{event:'read',session_id:'codex-chat',message_id:7},
                             {event:'withdraw',session_id:'codex-chat',message_id:7}]);
    assert.deepEqual(errors,[]);
    await page.screenshot({path:path.join(__dirname,`../test-artifacts/home-images-layout-${provider}-${engine.name()}.png`)});
    // The server limits Unicode code points, not UTF-16 units. Reading a
    // full-length piece starts at the top, even when following the chat tail.
    assert.equal(Array.from(deepText).length,1000);
    await page.setViewportSize({width:320,height:568});
    await page.locator('#message-scroll').evaluate(el=>{el.scrollTop=el.scrollHeight;});
    save({id:++next,from:'human',kind:'user',text:'我还记得。',ts:new Date().toISOString(),meta:{api_session:'codex-chat'}});
    save({id:++next,from:'ai',kind:'reply',text:longAnswer,ts:new Date().toISOString(),
      meta:{provider,api_session:'codex-chat',thought_id:deepId,source:provider+'_generation',
        generation_id:provider+'-gen-8',reply_to:'8',finish_reason:'completed'}});
    const deep=page.locator('[data-message-id="9"] .inner-trace');
    await deep.locator('summary').waitFor();
    assert.equal(reads.length,2);
    for(let open=0;open<2;open++){
      await deep.locator('summary').click();
      await deep.locator('.trace-original').waitFor();
      await page.waitForFunction(()=>{
        const area=document.querySelector('#message-scroll').getBoundingClientRect();
        const text=document.querySelector('[data-message-id="9"] .trace-original').getBoundingClientRect();
        return text.height>area.height && text.top>=area.top && text.top<area.bottom-32;
      });
      assert.equal(await deep.locator('.trace-original').textContent(),deepText);
      await deep.locator('summary').click();
    }
    assert.equal(reads.length,3);
    if(provider==='codex'){
      // Relay-only acceptance: the real poll returns no new job. The tap
      // must stay scoped to the saved image and never stop the prior turn.
      holdImage=true;
      const count=posts.length;
      await page.locator('#image-input').setInputFiles({name:'test.png',mimeType:'image/png',buffer:fixtureImage});
      await page.locator('#attachment-preview img').waitFor();
      await page.getByRole('button',{name:'发送消息',exact:true}).click();
      await page.waitForFunction(()=>document.querySelector('#send-button').dataset.action==='stop');
      assert.equal(posts.at(-1).text,'');
      await page.getByRole('button',{name:'停止生成',exact:true}).click();
      await page.waitForFunction(()=>document.querySelector('#live-status').textContent.includes('核对图片任务'));
      assert.match(await waiting.innerText(),/^正在停止/);
      assert.equal(stops.length,1);
      await composer.fill('等确认的下一条');
      await page.reload();
      await page.waitForFunction(()=>document.querySelector('#live-status').textContent.includes('核对图片任务'));
      assert.equal(stops.length,1);
      generation={...generation,status:'failed',terminal:true,can_stop:false,error:'codex_image_not_queued'};
      holdImage=false;
      await page.waitForFunction(()=>document.querySelector('#live-status').textContent.includes('图片已保存'));
      assert.equal(await composer.inputValue(),'等确认的下一条');
      assert.equal(await page.getByRole('button',{name:'发送消息',exact:true}).isEnabled(),true);
      await page.reload();
      await page.waitForFunction(()=>document.querySelector('#live-status').textContent.includes('图片已保存'));
      assert.equal(await composer.inputValue(),'等确认的下一条');
      assert.equal(posts.length,count+1);
      assert.equal(stops.length,1);
      // This time a matching worker arrives only after the page reloads.
      holdImage=true;releaseStop=null;
      await page.locator('#image-input').setInputFiles({name:'test.png',mimeType:'image/png',buffer:fixtureImage});
      await page.locator('#attachment-preview img').waitFor();
      await page.getByRole('button',{name:'发送消息',exact:true}).click();
      await page.getByRole('button',{name:'停止生成',exact:true}).click();
      await page.reload();
      await page.waitForFunction(()=>document.querySelector('#live-status').textContent.includes('核对图片任务'));
      assert.equal(stops.length,1);
      const stoppedAfterReload=page.waitForResponse(r=>r.url().endsWith('/generation/stop'));
      holdImage=false;
      for(let n=0;!releaseStop&&n<200;n++)await new Promise(resolve=>setTimeout(resolve,40));
      assert.deepEqual(stops.slice(1),[{generation_id:generation.id}]);
      releaseStop();await stoppedAfterReload;
      await page.reload();
      await page.waitForFunction(()=>document.querySelector('#live-status').textContent.includes('等待确认'));
      assert.equal(posts.length,count+2);
      assert.equal(stops.length,2);
    }
    assert.deepEqual(errors,[]);
  }finally{releaseStop?.();await browser?.close();for(const stream of streams)stream.destroy();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
});

for(const engine of [chromium,webkit])test('one requested voice note, transcript and teardown in '+engine.name(),{timeout:60000},async()=>{
  const provider=engine===chromium?'api':'codex',sid=provider+'-voice';
  const server=createPreview({fixture:false}),serve=server.listeners('request')[0],streams=new Set(),calls=[],errors=[];
  let browser,held=null,late=false,polls=0;
  const emit=value=>{for(const stream of streams)stream.write('data: '+JSON.stringify(value)+'\n\n');};
  const item=(id,from,text,meta)=>({id,from,text,kind:from==='human'?'user':'reply',ts:new Date().toISOString(),meta:{api_session:sid,channel:'web',provider,...meta}});
  const human=item(1,'human','我想听语音',{source:'relay',web_context_v1:{voice_request:3}});
  const answer=item(2,'ai','我在。 Take a deep breath.',{source:provider+'_generation',generation_id:provider+'-gen-1',finish_reason:'completed',reply_to:'1',voice_reply:Math.floor(Date.now()/1000)});
  const regular=item(4,'ai','这一条只用文字。',{finish_reason:'completed',reply_to:'3'});
  const messages=[human];
  server.removeAllListeners('request');
  server.on('request',async(req,res)=>{
    const url=new URL(req.url,'http://local');
    if(!url.pathname.startsWith('/relay/'))return serve(req,res);
    const json=(v,status=200)=>res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store'}).end(JSON.stringify(v));
    if((req.headers.authorization||'Bearer '+url.searchParams.get('token'))!=='Bearer voice-fixture')return json({},401);
    const endpoint=url.pathname.slice(6);
    if(endpoint==='/app/stream'){res.writeHead(200,{'Content-Type':'text/event-stream'});res.write(': connected\n\n');streams.add(res);req.on('close',()=>streams.delete(res));return;}
    if(endpoint==='/app/provider/capabilities')return json({contract_version:1,web_sessions:{provider_immutable:true,providers:{api:{create:true,generation_controls:true},codex:{create:true,generation_controls:true}}}});
    if(endpoint==='/app/sessions')return json({sessions:[{id:sid,title:'归汀',provider}],active_session:sid,legacy_available:false});
    if(endpoint==='/app/history')return json({messages:messages.filter(m=>m.id>Number(url.searchParams.get('since')))});
    if(endpoint.endsWith('/generation'))return json({ok:true,contract_version:1,api_session:sid,generation:null,snapshot:null});
    if(endpoint==='/app/elevenlabs/voice'){
      const chunks=[];for await(const x of req)chunks.push(x);
      const input=JSON.parse(Buffer.concat(chunks));calls.push(input);
      if(input.action==='status'){
        if(input.message_id===6)return json({ok:true,status:'failed',seconds:null});
        return ++polls===1?json({ok:true,status:'pending',seconds:null}):json({ok:true,status:'ready',seconds:3});
      }
      const sound=()=>res.writeHead(200,{'Content-Type':'audio/mpeg','Cache-Control':'no-store'}).end(fs.readFileSync(path.join(__dirname,'../send.mp3')));
      if(late){held=sound;return;}return sound();
    }
    json({},404);
  });
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const origin='http://127.0.0.1:'+server.address().port;
  try{
    browser=await engine.launch();
    const page=await browser.newPage({viewport:{width:engine===webkit?375:320,height:812},isMobile:true,hasTouch:true,serviceWorkers:'block'});
    page.setDefaultTimeout(12000);
    page.on('pageerror',e=>errors.push(e.message));
    await page.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
    await page.addInitScript(apiBase=>{
      window.GUITING_CONFIG={apiBase};
      window.playCount=0;window.stopCount=0;
      Object.defineProperty(navigator,'audioSession',{value:{type:'auto'},configurable:true});
      window.Audio=class{
        paused=true;ended=false;
        get currentTime(){return playCount===1?0:performance.now()/1000;}
        async play(){this.paused=false;playCount++;this.onplaying?.();}
        pause(){this.paused=true;stopCount++;this.onpause?.();}
        removeAttribute(){this.src='';}
        load(){}
      };
    },origin+'/relay');
    await page.goto(origin+'/design-preview/?page=chat');
    await chooseChatTool(page,'#model-button');await page.locator('#relay-secret').fill('voice-fixture');
    await page.locator('#live-connect').click();
    await page.waitForFunction(()=>document.querySelector('#live-toolbar').dataset.status==='online');
    await page.locator('#messages .human').getByText(human.text,{exact:true}).waitFor();
    const gid=provider+'-gen-1';
    emit({type:'reply_snapshot',provider,api_session:sid,generation_id:gid,stream_id:gid,canonical_message_id:1,epoch:'web-voice',revision:1,text:'内容还没有完成'});
    await page.getByText('正在准备语音…',{exact:true}).waitFor();
    assert.equal(await page.getByText('内容还没有完成').first().isVisible(),false);
    messages.push(answer);emit(answer);
    const note=page.locator('[data-message-id="2"] .vr-note'),player=note.locator('.vr-play'),toggle=note.locator('.vr-text');
    await note.locator('.vr-length').getByText('3″',{exact:true}).waitFor();
    assert.equal(await page.evaluate(()=>playCount),0);
    assert.equal(calls.some(c=>c.action==='play'),false);
    const body=page.locator('[data-message-id="2"] .message-content');
    assert.equal(await body.isVisible(),false);
    await toggle.tap();assert.equal(await body.innerText(),answer.text);
    await toggle.tap();assert.equal(await body.isVisible(),false);
    assert.ok(await note.evaluate(el=>el.scrollWidth<=el.clientWidth+1&&el.getBoundingClientRect().right<=innerWidth+1));
    await player.tap();await note.locator('[aria-label^="暂停语音"]').waitFor();
    const translate=note.locator('.vt-toggle');
    await translate.tap();
    await note.getByRole('button',{name:'下载并翻译'}).waitFor();
    assert.equal(await body.isVisible(),false);
    assert.equal(await note.getAttribute('data-state'),'playing');
    assert.equal(await page.evaluate(()=>playCount),1);
    assert.equal(calls.filter(c=>c.action==='play').length,1);
    assert.ok(await note.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    await translate.tap();
    assert.equal(await note.locator('.vt-panel').isVisible(),false);
    // The first play event fires, but the simulated playback clock is frozen.
    await note.locator('[aria-label^="点击播放语音"]').waitFor();
    assert.equal(await page.evaluate(()=>navigator.audioSession.type),'auto');
    await player.tap();await note.locator('[aria-label^="暂停语音"]').waitFor();
    assert.equal(await page.evaluate(()=>navigator.audioSession.type),'playback');
    await player.tap();await note.locator('[aria-label^="继续播放"]').waitFor();
    await player.tap();await note.locator('[aria-label^="暂停语音"]').waitFor();
    assert.equal(calls.filter(c=>c.action==='play').length,1);
    emit(item(3,'human','好呀',{}));emit(regular);
    await page.locator('#messages').getByText(regular.text,{exact:true}).waitFor();
    assert.equal(await page.locator('.vr-note').count(),1);
    await translate.tap();await note.locator('.vt-confirm').waitFor();
    await page.evaluate(()=>window.dispatchEvent(new Event('guiting:privacy-change')));
    await page.waitForFunction(()=>stopCount>=3);
    assert.equal(await page.evaluate(()=>navigator.audioSession.type),'auto');
    assert.equal(await note.locator('.vt-panel').textContent(),'');
    await note.locator('[aria-label^="播放语音"]').waitFor();
    emit({...answer,id:6,text:'语音没有生成时仍能看到文字',meta:{...answer.meta,reply_to:'5',generation_id:provider+'-gen-5'}});
    await page.locator('#messages').getByText('语音没有生成时仍能看到文字',{exact:true}).waitFor();
    late=true;await player.tap();
    await page.waitForFunction(()=>document.querySelector('[data-message-id="2"] .vr-note').dataset.state==='loading');
    for(let i=0;!held&&i<60;i++)await new Promise(r=>setTimeout(r,25));
    assert.ok(held);
    await page.locator('#chat-back').tap();held();held=null;
    await page.locator('#page-list').waitFor();
    assert.equal(await page.evaluate(()=>playCount),3);
    assert.deepEqual(errors,[]);
    assert.ok(calls.every(c=>Object.keys(c).sort().join(',')==='action,message_id,session_id'&&c.session_id===sid&&[2,6].includes(c.message_id)));
  }finally{held?.();await browser?.close();for(const stream of streams)stream.end();server.closeAllConnections();server.close();}
});
