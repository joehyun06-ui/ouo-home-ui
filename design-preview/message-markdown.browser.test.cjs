const {test}=require('node:test');
const assert=require('node:assert/strict');
const http=require('node:http');
const {chromium}=require('playwright');
const {createPreview}=require('../scripts/provider-settings-preview.cjs');

test('Markdown: real SSE, safe DOM, source/code copy, stable panes and mobile layout',{timeout:120000},async()=>{
  const streams=new Set(),requests=[],writes=[],errors=[];
  const code='const letter = "'+ 'small-home-'.repeat(90)+'";\nconsole.log("<script>not HTML</script>");\n';
  const table='| 一 | 二 | 三 | 四 | 五 |\n| :-- | --: | :-: | -- | -- |\n| 内容一 | 内容二 | 内容三 | 内容四 | 内容五 |';
  const source=['# 小小的说明','','**粗体**、*斜体*、~~删除~~和 `inline()`。','第二行','','3. 列表第一项','4. 列表第二项','','- 无序列表','','> 一句引用','','---','',table,'','```js',code.trimEnd(),'```','','[官网](https://example.com/docs?q=1#part)','[危险](javascript:alert(1)) [凭证](https://name:password@example.com/) [相对](/relay/private)','![一张图](https://images.invalid/tracker.png)','','<img src=x onerror=alert(1)><script>alert(1)</script>'].join('\n');
  const row=(id,text,from='ai',kind='reply',meta={})=>({id,text,from,kind,ts:'2026-10-04T12:00:00Z',meta:{api_session:'a',...meta}});
  const messages=[row(1,'**保留用户原文**','human','user'),row(2,source)];
  let streamOpened;const ready=new Promise(resolve=>{streamOpened=resolve;});
  const staticServer=createPreview({fixture:false,transform:(pathname,content)=>pathname==='/runtime-config.js'?"globalThis.GUITING_CONFIG={apiBase:location.origin+'/relay',previewApiBase:''};\n"+content:content});
  const server=http.createServer((req,res)=>{
    const url=new URL(req.url,'http://test');requests.push(url.pathname);
    const json=data=>res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify(data));
    if(url.pathname.startsWith('/relay/')){
      if(req.method!=='GET')writes.push(url.pathname);
      if((req.headers.authorization||`Bearer ${url.searchParams.get('token')}`)!=='Bearer markdown-fixture-secret'){res.writeHead(401).end();return;}
      const path=url.pathname.slice(6);
      if(path==='/app/provider/capabilities'){json({contract_version:1,web_sessions:{provider_immutable:true,providers:{api:{create:true},codex:{create:false}}}});return;}
      if(path==='/app/sessions'){json({sessions:[{id:'a',title:'Markdown 检查',provider:'api',delete_allowed:true}],active_session:'a',legacy_available:false,legacy_delete_allowed:false});return;}
      if(path==='/app/history'){json({messages:messages.filter(m=>m.id>Number(url.searchParams.get('since')))});return;}
      if(path==='/app/stream'){res.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-store'});res.write(': ready\n\n');streams.add(res);req.on('close',()=>streams.delete(res));streamOpened();return;}
      json({});return;
    }
    staticServer.emit('request',req,res);
  });
  const emit=value=>{for(const stream of streams)stream.write(`data: ${JSON.stringify(value)}\n\n`);};
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const origin=`http://127.0.0.1:${server.address().port}`;
  let browser;
  try{
    browser=await chromium.launch({headless:true,...(process.env.TEST_CHROME?{executablePath:process.env.TEST_CHROME}:{}),args:['--no-sandbox']});
    const context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'}),external=[];
    await context.route('**/*',route=>{if(new URL(route.request().url()).origin===origin)return route.continue();external.push(route.request().url());return route.abort();});
    await context.addInitScript(()=>Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async text=>{window.__copied=text;}}}));
    const page=await context.newPage();page.on('pageerror',error=>errors.push(error.message));
    page.on('console',message=>{if(message.type()==='error')errors.push(message.text());});
    await page.goto(origin+'/design-preview/?page=chat');await page.locator('#model-button').click();await page.locator('#relay-secret').fill('markdown-fixture-secret');await page.locator('#live-connect').click();
    await page.waitForFunction(()=>document.querySelector('#live-toolbar').dataset.status==='online'&&!document.querySelector('#connection-dialog').open);await ready;
    const reply=page.locator('[data-message-id="2"]');
    await reply.getByRole('heading',{name:'小小的说明',level:1}).waitFor();
    assert.equal(await reply.locator('strong').textContent(),'粗体');assert.equal(await reply.locator('em').textContent(),'斜体');assert.equal(await reply.locator('s').textContent(),'删除');
    assert.equal(await reply.locator('ol').getAttribute('start'),'3');assert.equal(await reply.locator('blockquote').textContent(),'一句引用');
    assert.equal(await reply.locator('td.md-align-right').textContent(),'内容二');assert.equal(await reply.locator('pre code').textContent(),code);
    assert.equal(await page.locator('[data-message-id="1"] .live-message-text').textContent(),'**保留用户原文**');assert.equal(await page.locator('[data-message-id="1"] strong').count(),0);
    assert.equal(await reply.locator('.message-markdown img,.message-markdown script,.message-markdown iframe,.message-markdown svg,.message-markdown input').count(),0);assert.equal(await reply.locator('a').count(),2);
    assert.equal(await reply.getByRole('link',{name:'官网'}).getAttribute('rel'),'noopener noreferrer');assert.equal(await reply.getByRole('link',{name:'官网'}).getAttribute('referrerpolicy'),'no-referrer');
    assert.ok((await reply.textContent()).includes('<img src=x onerror=alert(1)>'));assert.deepEqual(external,[]);
    await reply.getByRole('button',{name:'复制',exact:true}).click();assert.equal(await page.evaluate(()=>window.__copied),source);
    await reply.getByRole('button',{name:'分享',exact:true}).click();assert.equal(await page.locator('#share-text').inputValue(),source);await page.getByRole('button',{name:'关闭分享',exact:true}).click();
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
    emit({type:'thinking_delta',api_session:'a',stream_id:'thought',text:'**过程**\n\n第一段'});
    const thinking=page.locator('[data-message-id="stream:thought:thinking"]');await thinking.locator('summary').click();
    emit({type:'thinking_delta',api_session:'a',stream_id:'thought',text:'\n\n第二段'});await thinking.getByText('第二段',{exact:true}).waitFor();assert.equal(await thinking.locator('details').evaluate(el=>el.open),true);
    // Clipboard denial gives the user the code itself to select manually.
    await page.evaluate(()=>{navigator.clipboard.writeText=async()=>{throw new Error('denied');};});await reply.getByRole('button',{name:'复制代码',exact:true}).click();assert.equal(await page.locator('#share-text').inputValue(),code);await page.getByRole('button',{name:'关闭分享',exact:true}).click();
    // Long input and a missing parser preserve all source without HTML fallback.
    assert.equal(await page.evaluate(()=>{const el=document.createElement('div'),source='**'+ '文'.repeat(100001)+'**';window.GuitingMarkdown.render(el,source);return el.dataset.format==='plain'&&el.textContent===source&&el.children.length===0;}),true);
    await page.addScriptTag({url:origin+'/design-preview/message-markdown.js'});
    assert.equal(await page.evaluate(()=>{const saved=window.markdownit;window.markdownit=undefined;try{const el=document.createElement('div'),source='<img src=x onerror=alert(1)> **原文**';window.GuitingMarkdown.render(el,source);return el.dataset.format==='plain'&&el.textContent===source&&el.children.length===0;}finally{window.markdownit=saved;}}),true);
    const rewriteSource='**同一段**\r\n保留这一行 🙂\r\n**同一段**\r\n末行';
    const rewriteRow=row(4,rewriteSource);messages.push(rewriteRow);emit(rewriteRow);
    const rewriteButton=page.locator('[data-message-id="4"]').getByRole('button',{name:'局部改写预览',exact:true});
    const rewriteDialog=page.getByRole('dialog',{name:'局部改写预览'});
    const sourceField=rewriteDialog.getByLabel('回复原文');
    const useSelection=rewriteDialog.getByRole('button',{name:'改写选中段落'});
    const replacement=rewriteDialog.getByLabel('替换文字'),preview=rewriteDialog.getByLabel('改写后的全文');
    const copyRewrite=rewriteDialog.getByRole('button',{name:'复制全文',exact:true});
    await page.locator('#message-input').fill('保留未发送草稿');
    await page.evaluate(()=>{navigator.clipboard.writeText=async text=>{window.__copied=text;};});
    const writesBefore=writes.length;
    await rewriteButton.click();assert.equal(await useSelection.isDisabled(),true);
    assert.ok(await rewriteDialog.evaluate(el=>el.getBoundingClientRect().right<=innerWidth+1));
    await sourceField.evaluate(el=>{const start=el.value.lastIndexOf('同一段');el.setSelectionRange(start,start+3);});
    await useSelection.click();assert.equal(await replacement.inputValue(),'同一段');assert.equal(await copyRewrite.isDisabled(),true);
    const rewritten='**同一段**\r\n保留这一行 🙂\r\n**新内容**\r\n末行';
    await replacement.fill('新内容');assert.equal(await preview.inputValue(),rewritten.replaceAll('\r\n','\n'));
    await copyRewrite.click();assert.equal(await page.evaluate(()=>window.__copied),rewritten);
    await replacement.fill('');assert.equal(await preview.inputValue(),'**同一段**\n保留这一行 🙂\n****\n末行');
    await rewriteDialog.getByRole('button',{name:'重选段落'}).click();
    assert.equal(await sourceField.inputValue(),rewriteSource.replaceAll('\r\n','\n'));
    await rewriteDialog.getByRole('button',{name:'关闭局部改写'}).click();
    await page.locator('[data-message-id="4"]').getByRole('button',{name:'复制',exact:true}).click();
    assert.equal(await page.evaluate(()=>window.__copied),rewriteSource);
    assert.equal(await page.locator('#message-input').inputValue(),'保留未发送草稿');
    assert.equal(writes.length,writesBefore);
    await page.setViewportSize({width:1440,height:900});await rewriteButton.click();
    const updated=row(4,'已同步的新版本 🙂');messages[messages.findIndex(m=>m.id===4)]=updated;emit(updated);
    await page.locator('[data-message-id="4"] .live-message-text').getByText('已同步的新版本 🙂',{exact:true}).waitFor();
    assert.equal(await rewriteDialog.isVisible(),false);
    await rewriteButton.click();assert.equal(await sourceField.inputValue(),updated.text);
    await page.evaluate(()=>window.dispatchEvent(new Event('guiting:auth-change')));
    assert.equal(await rewriteDialog.isVisible(),false);
    assert.equal(await page.locator('#message-rewrite-source').inputValue(),'');
    assert.equal(requests.some(path=>path.endsWith('/x')),false);assert.deepEqual(external,[]);assert.deepEqual(errors,[]);await context.close();
  }finally{await browser?.close();for(const stream of streams)stream.end();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
});
