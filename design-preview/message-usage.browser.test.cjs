const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {chromium,webkit}=require('playwright');
const {createPreview}=require('../scripts/provider-settings-preview.cjs');

for(const engine of [chromium,webkit])test(`message usage stays source-bound and withdraws contradictory counts in ${engine.name()}`,{timeout:60000},async()=>{
 const server=createPreview({fixture:false}),serve=server.listeners('request')[0];server.removeAllListeners('request');
 const streams=new Set(),requests=[],unexpected=[],errors=[];
 const api={usage:{prompt_tokens:100,completion_tokens:40,total_tokens:140}};
 const row=(id,text,meta)=>({id,from:'ai',kind:'reply',text,ts:'2026-11-11T01:00:00Z',meta:{api_session:'usage-a',...meta}});
 const messages=[row(1,'正常用量',{api}),row(2,'此版本用量未知',{api:{usage:{total_tokens:999}},version_usage:null}),
  row(3,'矛盾字段待核对',{api:{usage:{prompt_tokens:100,completion_tokens:40,total_tokens:999,prompt_tokens_details:{cached_tokens:101},completion_tokens_details:{reasoning_tokens:41}}}}),
  row(4,'此版本真实零',{version_usage:{inputTokens:0,outputTokens:0,totalTokens:0}})];
 server.on('request',(req,res)=>{
  const url=new URL(req.url,'http://local.invalid');if(!url.pathname.startsWith('/relay/'))return serve(req,res);
  requests.push({path:url.pathname,method:req.method});
  const json=(data,status=200)=>{res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'private, no-store'});res.end(JSON.stringify(data));};
  if(req.headers.authorization!=='Bearer synthetic-message-usage-key'&&url.searchParams.get('token')!=='synthetic-message-usage-key')return json({error:'unauthorized'},401);
  const p=url.pathname.slice(6);
  if(p==='/app/provider/capabilities')return json({ok:true,contract_version:1,web_sessions:{provider_immutable:true,providers:{api:{create:true},codex:{create:true,text_only:true}}}});
  if(p==='/app/sessions')return json({sessions:[{id:'usage-a',title:'合成用量核对',provider:'api',delete_allowed:true}],active_session:'usage-a',legacy_available:false,legacy_delete_allowed:false});
  if(p==='/app/conversation-versions')return json({ok:true,versions:[],selections:[]});
  if(p==='/app/history')return json({messages:messages.filter(m=>m.id>Number(url.searchParams.get('since')||0))});
  if(p==='/app/stream'){res.writeHead(200,{'Content-Type':'text/event-stream'});res.write('retry: 3000\n: ready\n\n');streams.add(res);req.on('close',()=>streams.delete(res));return;}
  if(p==='/provider/status')return json({connected:false});
  if(p==='/provider/models')return json({models:[]});
  if(p==='/app/provider/api/config')return json({url:'https://synthetic.invalid/v1',model:'synthetic-model',has_key:true});
  if(p==='/app/brain')return json({target:'loop'});
  return json({error:'not_supported'},404);
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const origin=`http://127.0.0.1:${server.address().port}`;
 let browser;
 try{
  browser=await engine.launch({headless:true});const context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'});
  await context.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():(unexpected.push(route.request().url()),route.abort()));
  await context.addInitScript(apiBase=>window.GUITING_CONFIG={apiBase},origin+'/relay');
  const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));
  await page.goto(origin+'/design-preview/?page=chat');
  await page.evaluate(base=>GuitingLogin.remember(base,'synthetic-message-usage-key'),origin+'/relay');await page.reload();
  await page.waitForFunction(()=>document.querySelector('#live-toolbar').dataset.status==='online');
  const usage=id=>page.locator(`[data-message-id="${id}"] .message-usage`);
  await usage(4).waitFor({state:'attached'});
  assert.equal(await usage(4).isVisible(),false,'cozy mode hides technical usage by default');
  await page.locator('#chat-more').click();await page.locator('#session-settings').click();
  await page.locator('#home-mode').click();
  assert.equal(await page.locator('#home-mode').getAttribute('aria-checked'),'false');
  await page.goto(origin+'/design-preview/?page=chat');
  await page.waitForFunction(()=>document.querySelector('#live-toolbar').dataset.status==='online');
  await usage(4).waitFor();assert.equal(await usage(1).innerText(),'140 Token · 输入 100 · 输出 40');
  assert.match(await usage(1).getAttribute('title'),/来源：此消息保存的 API 用量，可包含多次上游请求/);
  assert.equal(await usage(2).innerText(),'Token · 服务未提供');assert.match(await usage(2).getAttribute('aria-label'),/消息版本/);
  assert.match(await usage(3).innerText(),/输入 100 · 输出 40.*待核对/);assert.doesNotMatch(await usage(3).innerText(),/999|101|41/);
  assert.equal(await usage(4).innerText(),'0 Token · 输入 0 · 输出 0');
  await page.locator('#message-input').fill('保留未发送草稿');
  const update=meta=>{messages[0]=row(1,'正常用量',meta);for(const stream of streams)stream.write(`data: ${JSON.stringify(messages[0])}\n\n`);};
  // No text, time, id or old API metadata changes: presence of explicit null
  // must still invalidate the existing message DOM's render signature.
  update({api,version_usage:null});
  await page.waitForFunction(()=>document.querySelector('[data-message-id="1"] .message-usage')?.textContent==='Token · 服务未提供');
  assert.match(await usage(1).getAttribute('title'),/消息版本/);
  const version_usage={inputTokens:0,outputTokens:0,totalTokens:0};update({api,version_usage});
  await page.waitForFunction(()=>document.querySelector('[data-message-id="1"] .message-usage')?.textContent==='0 Token · 输入 0 · 输出 0');
  update({api,version_usage,version_usage_complete:false});
  await page.waitForFunction(()=>document.querySelector('[data-message-id="1"] .message-usage')?.textContent.includes('用量未完整返回'));
  assert.equal(await page.locator('#message-input').inputValue(),'保留未发送草稿');
  assert.equal(requests.some(r=>r.method!=='GET'),false,'reading and updating usage never sends or creates anything');
  assert.deepEqual(unexpected,[]);assert.deepEqual(errors,[]);
  fs.mkdirSync(path.resolve(__dirname,'../test-artifacts'),{recursive:true});
  await page.screenshot({path:path.resolve(__dirname,`../test-artifacts/home-message-usage-${engine.name()}.png`),fullPage:true});
 }finally{await browser?.close();for(const stream of streams)stream.destroy();await new Promise(resolve=>server.close(resolve));server.closeAllConnections?.();}
});
