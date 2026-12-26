const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const {chromium,webkit}=require('playwright');
const {createPreview}=require('../scripts/provider-settings-preview.cjs');

async function run(engine,callback){
  const server=createPreview({fixture:false}),serve=server.listeners('request')[0];
  const requests=[],streams=new Set(),errors=[];
  const routes={pending:false,unavailable:false};
  server.removeAllListeners('request');
  server.on('request',(req,res)=>{
    const u=new URL(req.url,'http://fixture');
    if(!u.pathname.startsWith('/relay/'))return serve(req,res);
    const path=u.pathname.slice(6);
    requests.push([req.method,path]);
    const json=(data,code=200)=>res.writeHead(code,{'Content-Type':'application/json','Cache-Control':'no-store'}).end(JSON.stringify(data));
    if(path==='/app/stream'){res.writeHead(200,{'Content-Type':'text/event-stream'});res.write(': connected\n\n');streams.add(res);req.on('close',()=>streams.delete(res));return;}
    if(path==='/app/provider/capabilities')return json({contract_version:1,web_sessions:{provider_immutable:true,providers:{api:{create:true,message_versions:true}}}});
    if(path==='/app/sessions')return json({sessions:[{id:'a',title:'晚风来信',provider:'api'},{id:'b',title:'周末计划',provider:'api'}],active_session:'a',legacy_available:false});
    if(path==='/app/conversation-versions')return json({ok:true,versions:[],selections:[]});
    if(path==='/app/history'){
      const sid=u.searchParams.get('session_id');
      return json({messages:Number(u.searchParams.get('since'))?[]:[{id:1,kind:'reply',from:'ai',text:sid==='a'?'窗边的桂花开了':'去看一场画展',
        ts:'2026-12-14T01:00:00Z',meta:{api_session:sid,internal:'private-fixture-string'}}]});
    }
    if(path.endsWith('/branch-map')){
      const sid=path.split('/')[3];
      return json({api_session:sid,provider:'api',partial:false,nodes:[{id:sid,root_id:sid,kind:'main',parent_id:null,title:'标题'}]});
    }
    if(path==='/app/portability/memories'){
      if(routes.pending)return;
      if(routes.unavailable)return json({detail:'private-fixture-string'},503);
      return json({contract_version:1,next:0,through:1,items:[{scope_type:'global_user',content:'喜欢听雨',source_sessions:['b']}]});
    }
    if(path==='/app/au'&&routes.book)return json({ok:true,contract_version:1,active:u.searchParams.get('sid')==='a'?routes.book.id:null,books:[routes.book]});
    if(routes.book&&path==='/app/au/'+routes.book.id){
      routes.reads.push([req.method,u.searchParams.get('n')]);
      return json({ok:true,contract_version:1,...(u.searchParams.get('n')==='1'?routes.edition:routes.book)});
    }
    if(path==='/app/au')return json({ok:true,books:[]});
    if(path==='/app/nest')return json({ok:true,contract_version:1,items:[],next:''});
    return json({});
  });
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const origin='http://localhost:'+server.address().port;
  const browser=await engine.launch({headless:true});
  try{
    const ctx=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block',acceptDownloads:true});
    await ctx.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
    await ctx.addInitScript(base=>{
      window.GUITING_CONFIG={apiBase:base};
      sessionStorage.setItem('guiting_preview_login_v1',JSON.stringify({base,token:'private-fixture-string'}));
    },origin+'/relay');
    const page=await ctx.newPage();page.on('pageerror',e=>errors.push(e.message));
    page.setDefaultTimeout(16000);
    await page.goto(origin+'/design-preview/?page=profile');
    await page.waitForFunction(()=>document.querySelector('#live-toolbar').dataset.status==='online');
    await page.waitForFunction(()=>window.GuitingLive.active&&document.getElementById('live-login').hidden);
    await callback(page,routes);
    assert.deepEqual(errors,[]);
    assert.ok(requests.every(([method,path])=>method==='GET'||!path.startsWith('/app/portability/')));
    assert.ok(!requests.some(([,path])=>path==='/app/send'));
  }finally{await browser.close();for(const stream of streams)stream.end();server.closeAllConnections();await new Promise(r=>server.close(r));}
}

for(const engine of [chromium,webkit])test('portable files, gated private content and cleanup in '+engine.name(),{timeout:90000},()=>run(engine,async(p,routes)=>{
  const click=id=>p.locator('#'+id).click();
  const pin=()=>p.locator('#privacy-code').fill('162538');
  const idle=()=>p.waitForFunction(()=>!document.querySelector('#privacy-gate').open);
  const download=async()=>{
    const [dl]=await Promise.all([p.waitForEvent('download'),click('portable-save')]);
    return fs.readFile(await dl.path());
  };
  await click('portable-open');
  for(const width of [320,390,1366]){
    await p.setViewportSize({width,height:844});
    assert.ok(await p.locator('#portable-body').evaluate(s=>s.scrollWidth<=s.clientWidth+1));
  }
  await p.setViewportSize({width:390,height:844});
  assert.equal(await p.locator('#portable-choices input:checked').count(),9);
  await click('portable-generate');await p.locator('#portable-save').waitFor();
  assert.equal(await p.locator('#portable-issues li').count(),0);
  const zip=await download();
  assert.equal(zip.readUInt32LE(0),0x04034b50);assert.ok(zip.includes(Buffer.from('窗边的桂花开了')));
  assert.ok(zip.includes(Buffer.from('喜欢听雨')));assert.ok(!zip.includes(Buffer.from('private-fixture-string')));
  await click('portable-close');assert.equal(await p.locator('#portable-save').getAttribute('href'),null);
  await click('privacy-open');await click('privacy-pin');await pin();await p.getByText('再输入一次',{exact:true}).waitFor();await pin();await idle();await click('privacy-close');
  await p.locator('#page-profile .workspace-back').click();await p.locator('.rd-brand-mark').click();
  await p.locator('#conversation-list [data-session-id="a"]').click();
  await click('chat-more');await click('session-privacy');
  await p.locator('#conversation-list').getByText('敏感会话',{exact:true}).waitFor();
  await p.evaluate(()=>GuitingPreview.showPage('profile'));
  await click('portable-open');await p.locator('[data-format=json]').click();
  assert.equal(await p.locator('#portable-private').isChecked(),false);
  await click('portable-generate');await p.locator('#privacy-heading').getByText('确认导出').waitFor();
  await click('privacy-back');await p.locator('#portable-generate').waitFor();
  assert.equal(await p.locator('#portable-save').getAttribute('href'),null);
  await click('portable-generate');await pin();await idle();await p.locator('#portable-save').waitFor();
  const safe=JSON.parse((await download()).toString());assert.deepEqual(safe.data.chats.map(x=>x.id),['b']);
  assert.doesNotMatch(JSON.stringify(safe),/窗边的桂花|晚风来信|private-fixture/);
  await click('portable-again');await click('portable-private');await p.locator('[data-format=md]').click();
  await click('portable-generate');await pin();await idle();await p.locator('#portable-save').waitFor();
  assert.match((await download()).toString(),/窗边的桂花/);
  await p.evaluate(()=>window.dispatchEvent(new Event('pagehide')));
  assert.equal(await p.locator('#portable-save').getAttribute('href'),null);
  assert.equal(await p.locator('#portable-panel').isVisible(),false);
  await pin();await idle();
  routes.unavailable=true;
  await click('portable-open');await click('portable-generate');await pin();await idle();
  await p.locator('#portable-issues').getByText(/长期记忆/).waitFor();
  assert.match(await p.locator('#portable-save').getAttribute('download'),/-partial\.zip$/);
  await click('portable-again');routes.pending=true;
  await click('portable-generate');await pin();await idle();await p.locator('#portable-status').getByText(/长期记忆/).waitFor();
  await click('portable-cancel');
  assert.equal(await p.locator('#portable-save').getAttribute('href'),null);
}));

for(const engine of [chromium,webkit])test('AU favorite opens only its saved edition across reload, export and removal in '+engine.name(),{timeout:90000},()=>run(engine,async(p,routes)=>{
  const fields=Object.fromEntries('setting first second bond powers events places timeline items rules threads'.split(' ').map(k=>[k,k==='setting'?'深夜的海港':'']));
  const first={id:'a'.repeat(32),title:'夜航',cover:'tide',rev:1,n:1,total:1,fields,
    versions:[{n:1,title:'潮声',size:10,kind:'new',parent:0}],text:'第一版的灯塔还没有熄灭。'};
  routes.book=routes.edition=first;routes.reads=[];
  const au=p.locator('#au-dialog'),press=name=>au.getByRole('button',{name,exact:true}).click();
  await p.locator('#page-profile [data-open-worlds]').click();
  await press('翻开书页');await press('长文');await press('收藏此版');
  await au.locator('.au-bookmark[aria-pressed=true]').waitFor();
  await press('关闭别处的我们');
  routes.book={...first,n:2,total:2,text:'后续的正文不应替代收藏版本',versions:[...first.versions,{n:2,title:'新篇',size:20,kind:'append',parent:1}]};
  await p.reload();
  await p.waitForFunction(()=>window.GuitingLive.active&&document.getElementById('live-login').hidden);
  await p.locator('#page-profile .workspace-back').click();await p.locator('[data-relic-action=saved]').click();
  await p.locator('#saved-filters [data-kind=long]').click();
  const card=p.locator('.real-favorite');
  await card.getByText('潮声 · V1').waitFor();
  assert.equal(await card.count(),1);
  await p.locator('#saved-search').fill('潮声');
  await p.setViewportSize({width:320,height:650});
  assert.equal(await p.locator('#saved-real').evaluate(e=>e.scrollWidth<=e.clientWidth+1),true);
  const open=()=>card.getByText('打开原版',{exact:true}).click();
  await open();await au.getByText(first.text,{exact:true}).waitFor();
  await press('返回收藏');
  routes.edition={...first,text:'错误的替代版本'};
  await open();await au.getByText(/未能核对收藏的版本/).waitFor();
  assert.equal(await au.locator('.au-manuscript').count(),0);
  await press('返回收藏');
  assert.deepEqual(routes.reads,[['GET',null],['GET','1'],['GET','1']]);
  await p.evaluate(()=>GuitingPreview.showPage('profile'));
  await p.locator('#portable-open').click();await p.locator('#portable-select').click();
  await p.locator('#portable-choices input[value=favorites]').click();await p.locator('[data-format=json]').click();
  await p.locator('#portable-generate').click();
  const [download]=await Promise.all([p.waitForEvent('download'),p.locator('#portable-save').click()]);
  const result=JSON.parse(await fs.readFile(await download.path(),'utf8'));
  assert.equal(result.data.favorites[0].source.n,1);
  assert.equal(result.data.favorites[0].source.sessionId,'a');
  assert.equal(result.data.favorites[0].text,undefined);
  await p.locator('#portable-close').click();
  const click=id=>p.locator('#'+id).click(),pin=()=>p.locator('#privacy-code').fill('162538');
  const idle=()=>p.waitForFunction(()=>!document.querySelector('#privacy-gate').open);
  await click('privacy-open');await click('privacy-pin');await pin();
  await p.getByText('再输入一次',{exact:true}).waitFor();await pin();await idle();await click('privacy-close');
  await p.evaluate(()=>GuitingPreview.showPage('chat'));
  await click('chat-more');await click('session-privacy');
  const row=p.locator('#conversation-list [data-session-id="a"]');
  await row.getByText('敏感会话',{exact:true}).waitFor();
  await p.evaluate(()=>GuitingPreview.showPage('saved'));
  await card.waitFor({state:'detached'});
  await p.evaluate(()=>GuitingPreview.showPage('list'));await row.click();
  await p.locator('#privacy-heading').getByText('敏感会话').waitFor();await pin();await idle();
  await click('chat-more');await click('session-privacy');await p.locator('#privacy-code').waitFor();
  await pin();await idle();
  await p.evaluate(()=>GuitingPreview.showPage('saved'));
  await card.getByText('取消收藏',{exact:true}).click();await p.locator('#delete-confirm').click();
  await card.waitFor({state:'detached'});
  assert.equal(routes.reads.length,3);
}));
