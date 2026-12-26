const {chooseChatTool, chooseMessageAction} = require('./chat-controls.browser.cjs');
const {test}=require('node:test');
const assert=require('node:assert/strict');
const http=require('node:http');
const {createHash}=require('node:crypto');
const {chromium,webkit}=require('playwright');
const {createPreview}=require('../scripts/provider-settings-preview.cjs');

for(const provider of ['api','codex'])test(`Markdown and reply versions with ${provider}: real SSE, source copy and mobile layout`,{timeout:120000},async()=>{
  const streams=new Set(),requests=[],writes=[],errors=[],rewriteCalls=[];
  const generatedReplacement='修订版\r\n第二行\r末行';
  let version=null,versionRows=[],selected='a',dropFirstSave=true;
  const recorded=provider==='codex',voicePosts=[];
  const recording={name:'原提问.wav',kind:'audio',mime:'audio/wav',url:'/relay/uploads/voice-abcdefghijklmn.wav',size:3244};
  const saveErrors=recorded?['codex_fork_history_unavailable','rewrite_voice_transcript_unavailable','rewrite_voice_recording_unavailable']:['fork_history_attachment_unavailable'];
  const code='const letter = "'+ 'small-home-'.repeat(90)+'";\nconsole.log("<script>not HTML</script>");\n';
  const table='| 一 | 二 | 三 | 四 | 五 |\n| :-- | --: | :-: | -- | -- |\n| 内容一 | 内容二 | 内容三 | 内容四 | 内容五 |';
  const source=['# 小小的说明','','**粗体**、*斜体*、~~删除~~和 `inline()`。','第二行','','3. 列表第一项','4. 列表第二项','','- 无序列表','','> 一句引用','','---','',table,'','```js',code.trimEnd(),'```','','[官网](https://example.com/docs?q=1#part)','[危险](javascript:alert(1)) [凭证](https://name:password@example.com/) [相对](/relay/private)','![一张图](https://images.invalid/tracker.png)','','<img src=x onerror=alert(1)><script>alert(1)</script>'].join('\n');
  const row=(id,text,from='ai',kind='reply',meta={})=>({id,text,from,kind,ts:'2026-10-04T12:00:00Z',meta:{api_session:'a',...meta}});
  const originalQuestion=row(1,'**保留用户原文**','human',recorded?'voice':'user',recorded?{attachments:[recording]}:{});
  const messages=[originalQuestion,row(2,source)];
  let streamOpened;const ready=new Promise(resolve=>{streamOpened=resolve;});
  const staticServer=createPreview({fixture:false,transform:(pathname,content)=>pathname==='/runtime-config.js'?"globalThis.GUITING_CONFIG={apiBase:location.origin+'/relay',previewApiBase:''};\n"+content:content});
  const server=http.createServer(async(req,res)=>{
    const url=new URL(req.url,'http://test');requests.push(url.pathname);
    const json=(data,status=200)=>res.writeHead(status,{'Content-Type':'application/json'}).end(JSON.stringify(data));
    if(url.pathname.startsWith('/relay/')){
      if(req.method!=='GET')writes.push(url.pathname);
      if((req.headers.authorization||`Bearer ${url.searchParams.get('token')}`)!=='Bearer markdown-fixture-secret'){res.writeHead(401).end();return;}
      const path=url.pathname.slice(6);
      if(path==='/app/provider/capabilities'){json({contract_version:1,web_sessions:{provider_immutable:true,providers:{api:{create:true,message_versions:true,message_rewrite:true},codex:{create:false,message_versions:true,message_rewrite:true,recorded_questions:true}}}});return;}
      if(path==='/app/sessions'){
        const sessions=[{id:'a',title:'Markdown 检查',provider,delete_allowed:true}];
        if(version)sessions.push({id:version.version_id,title:'新回答',provider,delete_allowed:!recorded});
        json({sessions,active_session:'a',legacy_available:false,legacy_delete_allowed:false});return;
      }
      if(path==='/app/conversation-versions'){
        json({ok:true,versions:version?[version]:[],selections:[{root_id:'a',version_id:selected}]});return;
      }
      if(path.endsWith('/voice')){
        const chunks=[];for await(const chunk of req)chunks.push(chunk);
        const form=await new Response(Buffer.concat(chunks),{headers:{'Content-Type':req.headers['content-type']}}).formData();
        const audio=Buffer.from(await form.get('audio').arrayBuffer());
        voicePosts.push({path,id:form.get('request_id'),text:form.get('transcript'),audio});
        if(!form.get('transcript'))return json({detail:'voice_transcript_required'},422);
        if(voicePosts.length===2)return json({ok:false},502);
        return json({ok:true,id:41,generation_id:'codex-gen-41',api_session:version.version_id});
      }
      if(path==='/app/history'){
        const rows=url.searchParams.get('session_id')==='a'?messages:versionRows;
        json({messages:rows.filter(m=>m.id>Number(url.searchParams.get('since')))});return;
      }
      if(path.startsWith('/app/sessions/a/rewrite/')||path==='/app/sessions/a/version-selection'){
        let raw='';for await(const chunk of req)raw+=chunk;
        const body=JSON.parse(raw);
        if(path.endsWith('/version-selection')){selected=body.version_id;json({ok:true,root_id:'a',version_id:selected});return;}
        rewriteCalls.push({path,body});
        if(path.endsWith('/preview')){json({ok:true,request_id:body.request_id,replacement:generatedReplacement});return;}
        if(saveErrors.length){json({detail:JSON.stringify({ok:false,error:saveErrors.shift()})},409);return;}
        const id=provider+'-fork-'+body.request_id.replaceAll('-',''),original=messages.find(m=>m.id===body.message_id).text;
        version={version_id:id,parent_id:'a',root_id:'a',message_id:body.message_id,point_key:body.message_id,prompt_key:1,mode:'regenerate'};
        const text=original.slice(0,body.start)+body.replacement+original.slice(body.end);
        versionRows=[row(11,originalQuestion.text,'human',originalQuestion.kind,{...originalQuestion.meta,api_session:id,version_copy:true,version_key:1}),
          row(12,text,'ai','reply',{api_session:id,version_usage:null,version_key:body.message_id})];
        if(dropFirstSave){dropFirstSave=false;json({ok:false,error:'rewrite_save_unconfirmed'});return;}
        json({ok:true,created:{id,provider},version,duplicate:true});return;
      }
      if(path==='/app/stream'){res.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-store'});res.write(': ready\n\n');streams.add(res);req.on('close',()=>streams.delete(res));streamOpened();return;}
      json({});return;
    }
    staticServer.emit('request',req,res);
  });
  const emit=value=>{for(const stream of streams)stream.write(`data: ${JSON.stringify(value)}\n\n`);};
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const origin=`http://127.0.0.1:${server.address().port}`;
  let browser;
  try{
    browser=await chromium.launch({headless:true,...(process.env.TEST_CHROME?{executablePath:process.env.TEST_CHROME}:{}),args:['--no-sandbox','--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream']});
    const context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'}),external=[];
    await context.route('**/*',route=>{if(new URL(route.request().url()).origin===origin)return route.continue();external.push(route.request().url());return route.abort();});
    if(recorded)await context.addInitScript(()=>{
      const original=navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
      navigator.mediaDevices.getUserMedia=async options=>{
        const stream=await original(options);window.lastAudioTrack=stream.getAudioTracks()[0];return stream;
      };
    });
    await context.addInitScript(()=>Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async text=>{window.__copied=text;}}}));
    const page=await context.newPage();page.on('pageerror',error=>errors.push(error.message));
    page.on('console',message=>{
      if(message.type()!=='error')return;
      const expected=message.location().url===origin+'/relay/app/sessions/a/rewrite/versions'&&message.text().includes('409 (Conflict)');
      if(!expected&&!message.location().url.endsWith('/voice'))errors.push(message.text());
    });
    await page.goto(origin+'/design-preview/?page=chat');await chooseChatTool(page,'#model-button');await page.locator('#relay-secret').fill('markdown-fixture-secret');await page.locator('#live-connect').click();
    await page.waitForFunction(()=>document.querySelector('#live-toolbar').dataset.status==='online'&&!document.querySelector('#connection-dialog').open);await ready;
    const reply=page.locator('[data-message-id="2"]');
    await reply.getByRole('heading',{name:'小小的说明',level:1}).waitFor();
    assert.equal(await reply.locator('[data-segment]').count(),0);
    assert.equal(await reply.locator('strong').textContent(),'粗体');assert.equal(await reply.locator('em').textContent(),'斜体');assert.equal(await reply.locator('s').textContent(),'删除');
    assert.equal(await reply.locator('ol').getAttribute('start'),'3');assert.equal(await reply.locator('blockquote').textContent(),'一句引用');
    assert.equal(await reply.locator('td.md-align-right').textContent(),'内容二');assert.equal(await reply.locator('pre code').textContent(),code);
    assert.equal(await page.locator('[data-message-id="1"] .live-message-text').textContent(),'**保留用户原文**');assert.equal(await page.locator('[data-message-id="1"] strong').count(),0);
    assert.equal(await reply.locator('.message-markdown img,.message-markdown script,.message-markdown iframe,.message-markdown svg,.message-markdown input').count(),0);assert.equal(await reply.locator('a').count(),2);
    assert.equal(await reply.getByRole('link',{name:'官网'}).getAttribute('rel'),'noopener noreferrer');assert.equal(await reply.getByRole('link',{name:'官网'}).getAttribute('referrerpolicy'),'no-referrer');
    assert.ok((await reply.textContent()).includes('<img src=x onerror=alert(1)>'));assert.deepEqual(external,[]);
    await chooseMessageAction(reply,'复制');assert.equal(await page.evaluate(()=>window.__copied),source);
    await chooseMessageAction(reply,'分享');assert.equal(await page.locator('#share-text').inputValue(),source);await page.getByRole('button',{name:'关闭分享',exact:true}).click();
    await reply.getByRole('button',{name:'复制代码',exact:true}).click();assert.equal(await page.evaluate(()=>window.__copied),code);
    for(const width of [320,390,1440]){
      await page.setViewportSize({width,height:900});
      const layout=await reply.evaluate(el=>{const pre=el.querySelector('pre'),table=el.querySelector('.md-table'),bubble=el.querySelector('.bubble');return {page:document.documentElement.scrollWidth<=innerWidth+1,bubble:bubble.scrollWidth<=bubble.clientWidth+1,pre:pre.scrollWidth>pre.clientWidth,table:table.getBoundingClientRect().right<=bubble.getBoundingClientRect().right+1};});
      assert.deepEqual(layout,{page:true,bubble:true,pre:true,table:true},`layout at ${width}px`);
    }
    await page.setViewportSize({width:320,height:900});
    const start=table+'\n\n```js\n'+code,delta='console.log("more");\n',ending='```\n\n**完成**';
    emit({type:'reply_delta',api_session:'a',stream_id:'markdown-stream',text:start});
    const streaming=page.locator('[data-message-id="stream:markdown-stream:reply"]');await streaming.locator('pre').waitFor();
    await streaming.evaluate(el=>{window.__pre=el.querySelector('pre');window.__table=el.querySelector('.md-table');window.__copy=el.querySelector('.md-copy-code');window.__copy.focus({preventScroll:true});window.__pre.scrollLeft=70;window.__table.scrollLeft=30;});
    emit({type:'reply_delta',api_session:'a',stream_id:'markdown-stream',text:delta});
    await page.waitForFunction(()=>window.__pre.textContent.includes('console.log("more");'));
    assert.deepEqual(await streaming.evaluate(el=>({pre:window.__pre===el.querySelector('pre'),table:window.__table===el.querySelector('.md-table'),focus:document.activeElement===window.__copy,x:window.__pre.scrollLeft,tableX:window.__table.scrollLeft})),{pre:true,table:true,focus:true,x:70,tableX:30});
    emit({type:'reply_delta',api_session:'a',stream_id:'markdown-stream',text:ending});await streaming.locator('strong').waitFor();
    const final=row(3,start+delta+ending,'ai','reply',{stream_id:'markdown-stream'});messages.push(final);emit(final);
    await page.locator('[data-message-id="3"] strong').waitFor();assert.equal(await streaming.count(),0);
    await page.locator('[data-message-id="3"]').getByRole('button',{name:'复制代码',exact:true}).click();assert.equal(await page.evaluate(()=>window.__copied),code+delta);
    emit({type:'thinking_delta',api_session:'a',stream_id:'thought',text:'PRIVATE_UNCLASSIFIED'});
    emit(row(904,'PRIVATE_UNCLASSIFIED','ai','thinking',{stream_id:'private'}));
    emit({type:'thinking_delta',public_summary:true,api_session:'a',stream_id:'thought',text:'**过程**\n\n第一段'});
    const thinking=page.locator('[data-message-id="stream:thought:thinking"]');await thinking.locator('summary').click();
    emit({type:'thinking_delta',public_summary:true,api_session:'a',stream_id:'thought',text:'\n\n第二段'});await thinking.getByText('第二段',{exact:true}).waitFor();assert.equal(await thinking.locator('details').evaluate(el=>el.open),true);
    assert.equal(await thinking.locator('[data-segment]').count(),0);
    // Clipboard denial gives the user the code itself to select manually.
    await page.evaluate(()=>{navigator.clipboard.writeText=async()=>{throw new Error('denied');};});await reply.getByRole('button',{name:'复制代码',exact:true}).click();assert.equal(await page.locator('#share-text').inputValue(),code);await page.getByRole('button',{name:'关闭分享',exact:true}).click();
    // Long input and a missing parser preserve all source without HTML fallback.
    assert.equal(await page.evaluate(()=>{const el=document.createElement('div'),source='**'+ '文'.repeat(100001)+'**';window.GuitingMarkdown.render(el,source);return el.dataset.format==='plain'&&el.textContent===source&&el.children.length===0;}),true);
    await page.addScriptTag({url:origin+'/design-preview/message-markdown.js'});
    assert.equal(await page.evaluate(()=>{const saved=window.markdownit;window.markdownit=undefined;try{const el=document.createElement('div'),source='<img src=x onerror=alert(1)> **原文**';window.GuitingMarkdown.render(el,source);return el.dataset.format==='plain'&&el.textContent===source&&el.children.length===0;}finally{window.markdownit=saved;}}),true);
    // Split a CRLF boundary across SSE events. The saved row must still
    // expose the exact Markdown source to copy, share and partial rewrite.
    const first='**同一段**\r\n保留这一行 🙂',second='**同一段**\r\n末行';
    const rewriteSource=first+'\r\n\r\n'+second;
    const append=text=>emit({type:'reply_delta',api_session:'a',stream_id:'talk',text});
    const talk=page.locator('[data-message-id="stream:talk:reply"]');
    append(first+'\r\n');
    await talk.locator('p[data-segment="streaming"]').waitFor();
    assert.equal(await talk.getAttribute('data-ink'),'writing');
    await talk.evaluate(el=>{window.firstParagraph=el.querySelector('p');});
    append('\r\n');
    await talk.locator('p[data-segment="complete"]').waitFor();
    assert.equal(await talk.locator('p').count(),1);
    append(second);
    await talk.locator('p[data-segment="streaming"]').getByText('同一段').waitFor();
    assert.equal(await talk.evaluate(el=>el.querySelector('p')===window.firstParagraph),true);
    for(const selector of ['.bubble','.message-avatar','.message-timestamp','.live-message-state'])assert.equal(await talk.locator(selector).count(),1);
    const rewriteRow=row(4,rewriteSource,'ai','reply',{stream_id:'talk'});messages.push(rewriteRow);emit(rewriteRow);
    await talk.waitFor({state:'detached'});
    const complete=page.locator('[data-message-id="4"]');
    assert.ok(await complete.evaluate(el=>el.querySelector('p')===window.firstParagraph),'finalization preserves the streamed paragraph');
    assert.equal(await complete.locator('p[data-segment="complete"]').count(),2);
    await chooseMessageAction(complete,'分享');assert.equal(await page.locator('#share-text').inputValue(),rewriteSource.replaceAll('\r\n','\n'));
    await page.getByRole('button',{name:'关闭分享',exact:true}).click();
    const openRewrite=()=>chooseMessageAction(page.locator('[data-message-id="4"]'),'局部改写预览');
    const rewriteDialog=page.getByRole('dialog',{name:'局部改写预览'});
    const sourceField=rewriteDialog.getByLabel('回复原文');
    const useSelection=rewriteDialog.getByRole('button',{name:'改写选中段落'});
    const replacement=rewriteDialog.getByLabel('替换文字'),preview=rewriteDialog.getByLabel('改写后的全文');
    const copyRewrite=rewriteDialog.getByRole('button',{name:'复制全文',exact:true});
    await page.locator('#message-input').fill('保留未发送草稿');
    await page.evaluate(()=>{navigator.clipboard.writeText=async text=>{window.__copied=text;};});
    const writesBefore=writes.length;
    await openRewrite();assert.equal(await useSelection.isDisabled(),true);
    assert.ok(await rewriteDialog.evaluate(el=>el.getBoundingClientRect().right<=innerWidth+1));
    await sourceField.evaluate(el=>{const start=el.value.lastIndexOf('同一段');el.setSelectionRange(start,start+3);});
    await useSelection.click();assert.equal(await replacement.inputValue(),'同一段');assert.equal(await copyRewrite.isDisabled(),true);
    const rewritten=first+'\r\n\r\n**新内容**\r\n末行';
    await replacement.fill('新内容');assert.equal(await preview.inputValue(),rewritten.replaceAll('\r\n','\n'));
    await copyRewrite.click();assert.equal(await page.evaluate(()=>window.__copied),rewritten);
    await replacement.fill('');assert.equal(await preview.inputValue(),'**同一段**\n保留这一行 🙂\n\n****\n末行');
    await rewriteDialog.getByRole('button',{name:'重选段落'}).click();
    assert.equal(await sourceField.inputValue(),rewriteSource.replaceAll('\r\n','\n'));
    await rewriteDialog.getByRole('button',{name:'关闭局部改写'}).click();
    await chooseMessageAction(page.locator('[data-message-id="4"]'),'复制');
    assert.equal(await page.evaluate(()=>window.__copied),rewriteSource);
    assert.equal(await page.locator('#message-input').inputValue(),'保留未发送草稿');
    assert.equal(writes.length,writesBefore);
    await page.setViewportSize({width:1440,height:900});await openRewrite();
    const updated=row(4,'已同步的新版本 🙂');messages[messages.findIndex(m=>m.id===4)]=updated;emit(updated);
    await page.locator('[data-message-id="4"] .live-message-text').getByText('已同步的新版本 🙂',{exact:true}).waitFor();
    assert.equal(await rewriteDialog.isVisible(),false);
    assert.equal(await page.locator('#messages').getByText('PRIVATE_UNCLASSIFIED',{exact:false}).count(),0);
    await page.evaluate(()=>{window.completions=0;window.addEventListener('guiting:reply-complete',()=>window.completions++);});
    const finishedThought=row(5,'**过程**\n\n第一段\n\n第二段','ai','thinking',{stream_id:'thought',public_summary:true});
    messages.push(finishedThought);emit(finishedThought);
    await thinking.waitFor({state:'detached'});
    const summary=page.locator('[data-message-id="5"] .live-thinking');
    assert.equal(await summary.evaluate(el=>el.open),false);
    assert.equal(await summary.locator('summary').textContent(),'公开摘要');
    assert.equal(await page.evaluate(()=>window.completions),0,'an explicit summary must not announce a completed reply');
    await openRewrite();assert.equal(await sourceField.inputValue(),updated.text);
    await sourceField.evaluate(el=>{const i=el.value.indexOf('新版本');el.setSelectionRange(i,i+3);});
    await useSelection.click();
    await rewriteDialog.getByLabel('改写要求（可选）').fill('保持语气');
    await rewriteDialog.getByRole('button',{name:'生成替换文字',exact:true}).click();
    await page.waitForFunction(()=>!document.querySelector('#message-rewrite-generate').disabled);
    assert.equal(await rewriteDialog.getByRole('status').textContent(),'已生成替换文字。核对全文后可保存为新回答。');
    const generatedFullText='已同步的'+generatedReplacement+' 🙂';
    assert.equal(await preview.inputValue(),generatedFullText.replace(/\r\n?/g,'\n'));
    await copyRewrite.click();
    assert.equal(await page.evaluate(()=>window.__copied),generatedFullText);
    assert.equal(version,null,'generation must not save a version');
    const command=rewriteCalls[0].body;
    assert.deepEqual(command,{request_id:command.request_id,message_id:4,start:4,end:7,instructions:'保持语气',
      source_sha256:createHash('sha256').update(updated.text).digest('hex')});
    const save=rewriteDialog.getByRole('button',{name:'保存为新回答',exact:true});
    const failedSaves=recorded?['这段对话缺少对应的 Codex 轮次记录。原回答已保留，可复制改写预览。',
                                '无法核对这条语音当时发送的转写。原回答已保留，可复制改写预览。',
                                '原录音暂不可读取。可复制改写预览，或在录音恢复后再次保存。']:
                               ['原图暂不可读取，已保留原回答。可复制预览全文。'];
    const recordingLink=id=>page.locator(`[data-message-id="${id}"]`).getByRole('link',{name:recording.name});
    const originalUrl=recorded?await recordingLink(1).getAttribute('href'):null;
    for(const message of failedSaves){
      await save.click();
      await rewriteDialog.getByText(message,{exact:true}).waitFor();
      await copyRewrite.click();
      assert.equal(await page.evaluate(()=>window.__copied),generatedFullText);
      assert.equal(version,null);
    }
    await save.click();
    await rewriteDialog.getByText('保存尚未确认。可保持替换文字并再次点击核对。',{exact:true}).waitFor();
    await save.click();
    await rewriteDialog.getByText('已保存新回答，关闭后可用回答版本箭头切换。',{exact:true}).waitFor();
    for(const retry of rewriteCalls.slice(2))assert.deepEqual(retry.body,rewriteCalls[1].body);
    assert.equal(rewriteCalls[1].body.replacement,generatedReplacement);
    assert.equal(selected,'a');
    await rewriteDialog.getByRole('button',{name:'关闭局部改写'}).click();
    await page.locator('[data-message-id="4"]').getByRole('button',{name:'下一个版本',exact:true}).click();
    await chooseMessageAction(page.locator('[data-message-id="12"]'),'复制');
    if(recorded)assert.equal(await recordingLink(11).getAttribute('href'),originalUrl);
    assert.equal(await page.evaluate(()=>window.__copied),generatedFullText);
    if(recorded){
      const dialog=page.getByRole('dialog',{name:'录音提问',exact:true});
      const open=async()=>{
        await page.locator('#chat-tools-button').click();
        const voiceButton=page.getByRole('button',{name:'录音提问',exact:true});
        assert.match(await voiceButton.innerText(),/录音提问/);
        await voiceButton.click();
      };
      await open();await dialog.getByRole('button',{name:'开始录音'}).click();
      await dialog.getByText('正在录音',{exact:true}).waitFor();
      await page.locator('[data-message-id="12"]').getByRole('button',{name:'上一个版本',exact:true}).evaluate(el=>el.click());
      await dialog.waitFor({state:'detached'});
      await page.waitForFunction(()=>window.lastAudioTrack.readyState==='ended');
      assert.equal(voicePosts.length,0);
      await page.locator('[data-message-id="4"]').getByRole('button',{name:'下一个版本',exact:true}).click();
      await page.locator('[data-message-id="12"]').waitFor();
      await open();await dialog.getByRole('button',{name:'开始录音'}).click();
      await dialog.getByText('正在录音',{exact:true}).waitFor();
      await page.waitForTimeout(650);
      await dialog.getByRole('button',{name:'停止录音'}).click();
      await dialog.getByText('可以试听，确认后发送。',{exact:true}).waitFor();
      const send=dialog.getByRole('button',{name:'发送到此会话'});
      await send.click();await dialog.getByText('这段录音未能自动转写。请填写转写文字后发送。').waitFor();
      await dialog.getByRole('textbox').fill('在这个回答版本里提问');
      await send.click();await dialog.getByRole('button',{name:'核对这次发送'}).click();
      await dialog.waitFor({state:'detached'});
      assert.equal(voicePosts.length,3);
      assert.ok(voicePosts.every(x=>x.path==='/app/sessions/'+version.version_id+'/voice'&&x.id===voicePosts[0].id&&x.audio.equals(voicePosts[0].audio)));
      assert.ok(voicePosts[0].audio.length>0);
      assert.equal(voicePosts[2].text,'在这个回答版本里提问');
    }
    await page.locator('[data-message-id="12"]').getByRole('button',{name:'上一个版本',exact:true}).click();
    await page.locator('[data-message-id="4"] .live-message-text').getByText(updated.text,{exact:true}).waitFor();
    assert.equal(await page.locator('#message-input').inputValue(),'保留未发送草稿');
    await openRewrite();
    await page.evaluate(()=>window.dispatchEvent(new Event('guiting:auth-change')));
    assert.equal(await rewriteDialog.isVisible(),false);
    assert.equal(await page.locator('#message-rewrite-source').inputValue(),'');
    assert.equal(requests.some(path=>path.endsWith('/x')),false);assert.deepEqual(external,[]);assert.deepEqual(errors,[]);await context.close();
  }finally{await browser?.close();for(const stream of streams)stream.end();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
});

for(const engine of [chromium,webkit])test('Reply segments, corrected snapshots and document fallback in '+engine.name(),async()=>{
  const browser=await engine.launch();
  try{
    const page=await browser.newPage({viewport:{width:320,height:700},reducedMotion:'no-preference'});
    await page.setContent('<div id="reply"></div>');
    await page.addStyleTag({path:__dirname+'/message-markdown.css'});
    await page.addScriptTag({path:__dirname+'/vendor/markdown-it-15.0.2.min.js'});
    await page.addScriptTag({path:__dirname+'/message-markdown.js'});
    const result=await page.evaluate(()=>{
      const el=document.querySelector('#reply'), entered=[];
      const animate=Element.prototype.animate;
      Element.prototype.animate=function(frames,options){
        entered.push([this.textContent,options.duration]);
        return animate.call(this,frames,options);
      };
      const show=(text,streaming=true)=>GuitingMarkdown.render(el,text,{streaming});
      show('一');const first=el.firstChild;
      show('一段\n单行换行\n \n\n二');
      const second=el.lastChild;
      show('一段\n单行换行\n \n\n二段');
      const stable=first===el.firstChild && second===el.lastChild;
      const states=[...el.children].map(p=>p.dataset.segment);
      const gap=getComputedStyle(second).marginTop;
      const breaks=first.querySelectorAll('br').length;
      show('更正后的正文');
      const corrected=el.innerText;
      show('更正后的正文',false);
      const closed=el.firstChild.dataset.segment;
      show('旧消息\n\n读历史',false);
      const documentModes=['### 标题','- 一\n\n- 二','> 一\n>\n> 二','    缩进代码','~~~js\na\n\nb',
        '| a | b |\n| --- | --- |\n| 1 | 2 |','行内 `x`','长'.repeat(1201),'[链接][ref]\n\n[ref]: https://example.org']
        .map(block=>{
          show('说明\n\n'+block);
          return el.dataset.renderMode==='document'&&!el.querySelector('[data-segment]');
        });
      return {entered,stable,states,gap,breaks,corrected,closed,documents:documentModes.every(Boolean)};
    });
    assert.deepEqual(result,{entered:[['一',180],['二',180]],stable:true,states:['complete','streaming'],
      gap:'9px',breaks:1,corrected:'更正后的正文',closed:'complete',documents:true});
    await page.emulateMedia({reducedMotion:'reduce'});
    assert.equal(await page.evaluate(()=>{
      const el=document.createElement('div');document.body.append(el);
      GuitingMarkdown.render(el,'慢慢来\n\n不着急',{streaming:true});
      return el.querySelectorAll('[data-segment]').length===2 && !el.getAnimations({subtree:true}).length;
    }),true);
  }finally{await browser.close();}
});

for(const engine of [chromium,webkit])test('Live prose ink, fast reveal, corrections and suspension in '+engine.name(),{timeout:45000},async()=>{
  const browser=await engine.launch();
  try{
    const page=await browser.newPage({viewport:{width:360,height:724},isMobile:true,hasTouch:true,reducedMotion:'no-preference'});
    const errors=[];page.on('pageerror',e=>errors.push(e.message));
    await page.setContent('<meta name="viewport" content="width=device-width"><main id="messages"></main>');
    await page.addStyleTag({path:__dirname+'/message-markdown.css'});
    await page.addScriptTag({path:__dirname+'/vendor/markdown-it-15.0.2.min.js'});
    await page.addScriptTag({path:__dirname+'/message-markdown.js'});
    await page.evaluate(()=>{
      const animate=Element.prototype.animate;
      window.details=[];
      Element.prototype.animate=function(frames,options){
        if(this.matches('.message-timestamp,.message-usage,.message-model-cost'))
          details.push([this.className,options.duration,!!this.closest('[data-ink]')]);
        return animate.call(this,frames,options);
      };
      window.fresh=()=>{
        GuitingMarkdown.settleInk();
        document.querySelector('#messages').innerHTML='<article class="message"><div class="bubble"><div class="message-content"></div></div><time class="message-timestamp">12:00</time><small class="message-usage">20 tokens</small><small class="message-model-cost">0.01</small></article>';
        window.root=document.querySelector('.message-content');
      };
      window.showInk=(s,streaming=true,ink=true)=>GuitingMarkdown.render(root,s,{streaming,ink});
      window.readInk=()=>[root.textContent,root.querySelectorAll('.reply-ink').length,
        getComputedStyle(document.querySelector('time')).visibility];
      fresh();
    });
    const long='🌤️'+'小路通往河边。'.repeat(96);
    assert.deepEqual(await page.evaluate(s=>{showInk(s);return readInk();},long),['🌤️',1,'hidden']);
    await page.locator('.bubble').tap();
    assert.deepEqual(await page.evaluate(()=>readInk()),[long,0,'visible']);
    assert.deepEqual(await page.evaluate(s=>{
      showInk(s+'下一行');showInk(s+'下一行',false);return readInk();
    },long),[long+'下一行',0,'visible']);
    assert.deepEqual(await page.evaluate(()=>details),[]);
    const before=await page.evaluate(s=>{
      fresh();showInk(s);showInk(s+'晚安。',false);return readInk();
    },long);
    assert.ok(before[0].length<long.length,'the permanent row inherits the current reveal');
    await page.waitForFunction(()=>!document.querySelector('[data-ink]'),null,{timeout:5000});
    assert.deepEqual(await page.evaluate(()=>readInk()),[long+'晚安。',0,'visible']);
    const expected=['message-timestamp','message-usage','message-model-cost'].map(cls=>[cls,180,false]);
    assert.deepEqual(await page.evaluate(()=>details),expected);
    await page.evaluate(s=>showInk(s+'晚安。',false),long);
    assert.deepEqual(await page.evaluate(()=>{
      fresh();showInk('');showInk('你');showInk('你好，很高兴见到你。');
      const short=readInk();root.click();return [short,readInk()];
    }),[['你',1,'hidden'],['你好，很高兴见到你。',0,'visible']]);
    assert.deepEqual(await page.evaluate(()=>{
      fresh();showInk('e');showInk('éclair');return readInk();
    }),['éclair',0,'visible']);
    const result=await page.evaluate(s=>{
      const cases=[];
      for(const ev of ['guiting:page-change','guiting:privacy-change','guiting:auth-change','offline','pagehide']){
        fresh();showInk(s);dispatchEvent(new Event(ev));showInk(s+'回到这里');
        cases.push(readInk());
      }
      fresh();showInk(s);showInk('修正后的回复。');cases.push(readInk());
      fresh();showInk(s);showInk(s,true,false);cases.push(readInk());
      fresh();showInk(s,false);cases.push(readInk());
      fresh();showInk('👩‍🚀看星星');cases.push(root.textContent);
      fresh();showInk('éclair');cases.push(root.textContent);
      fresh();showInk('给你一张[地图](https://example.org)');cases.push(root.querySelector('a').textContent);
      fresh();showInk('甲\n\n**乙**\n丙');root.click();
      cases.push([root.querySelectorAll('p').length,root.querySelector('strong').textContent,root.querySelectorAll('br').length]);
      return cases;
    },long);
    assert.deepEqual(result,[
      ...Array.from({length:5},()=>[long+'回到这里',0,'visible']),
      ['修正后的回复。',0,'visible'],[long,0,'visible'],[long,0,'visible'],
      '👩‍🚀','é','地图',[2,'乙',1]
    ]);
    await page.evaluate(s=>{fresh();showInk(s);},long);
    await page.emulateMedia({reducedMotion:'reduce'});
    await page.waitForFunction(()=>!document.querySelector('[data-ink]'),null,{timeout:5000});
    assert.deepEqual(await page.evaluate(s=>{fresh();showInk(s);return readInk();},long),[long,0,'visible']);
    assert.deepEqual(await page.evaluate(()=>details),expected);
    assert.deepEqual(errors,[]);
  }finally{await browser.close();}
});
