/* A temporary P3 relay on loopback. No live service, credentials or conversations. */
const {test}=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path'),http=require('node:http'),readline=require('node:readline');
const {spawn}=require('node:child_process'),{once}=require('node:events');
const {chromium,webkit}=require('playwright');
const {createPreview}=require('../scripts/provider-settings-preview.cjs');

for(const engine of [chromium,webkit])test('Two-person feed and private media / '+engine.name(),{timeout:90000},async t=>{
  const root=process.env.GUITING_BACKEND_ROOT;assert.ok(root);
  const server=createPreview({fixture:false});
  const upstream=http.createServer((req,res)=>res.writeHead(404).end());
  for(const s of [server,upstream])await new Promise(r=>s.listen(0,'127.0.0.1',r));
  const origin='http://127.0.0.1:'+server.address().port;
  const child=spawn(process.env.TEST_PYTHON||'python3',[path.join(__dirname,'../tests/real-backend-preview.py'),
    root,origin,'http://127.0.0.1:'+upstream.address().port+'/v1'],{stdio:['ignore','pipe','pipe']});
  const lines=readline.createInterface({input:child.stdout});
  let err='',browser;
  child.stderr.on('data',data=>{err=(err+data).slice(-1200);});
  t.after(async()=>{
    await browser?.close();
    if(child.exitCode===null){child.kill('SIGTERM');await once(child,'exit');}
    lines.close();for(const s of [server,upstream]){s.closeAllConnections();s.close();}
  });
  const {relay}=await Promise.race([once(lines,'line').then(([s])=>JSON.parse(s)),
    once(child,'exit').then(()=>{throw Error(err);})]);
  browser=await engine.launch();
  const ctx=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,serviceWorkers:'block'});
  const errors=[],calls=[],traffic=[];
  await ctx.route('**/*',route=>{
    const req=route.request(),url=new URL(req.url());
    if(url.pathname==='/app/circle')calls.push([req.method(),url.search,!!req.headers().authorization]);
    if(url.origin!==origin&&url.origin!==relay){traffic.push(url.origin);return route.abort();}
    return route.continue();
  });
  await ctx.addInitScript(apiBase=>{window.GUITING_CONFIG={apiBase};},relay);
  const page=await ctx.newPage(),q=s=>page.locator(s),button=name=>page.getByRole('button',{name,exact:true});
  const shot=async name=>{
    assert.ok(await q('#shared-content').evaluate(n=>n.scrollWidth<=n.clientWidth+1));
    if(process.env.CIRCLE_SHOTS)await page.screenshot({path:path.join(process.env.CIRCLE_SHOTS,engine.name()+'-'+name+'.png')});
  };
  page.setDefaultTimeout(12000);
  page.on('pageerror',e=>errors.push(e.message));page.on('dialog',d=>d.accept());
  const open=async()=>{
    await q('#live-toolbar[data-status=online]').waitFor({state:'attached'});
    await page.evaluate(()=>{GuitingPreview.showPage('desktop');document.documentElement.dataset.relicTheme='clean';});
    await q('[data-shared-page][data-relic-action=us]').tap();
    await q('.sp-circle-link').waitFor();await shot('us');
    await q('.sp-circle-link').tap();
    await q('#shared-pages[data-page=circle]').waitFor();
  };
  await page.goto(origin+'/design-preview/');
  await page.evaluate(base=>GuitingLogin.remember(base,'integration-relay-secret'),relay);
  await page.reload();await open();
  await button('写下第一条').waitFor();await shot('empty');
  await button('发动态').tap();
  const note='今天的光刚好落在书页上。';
  await q('.ci-input').fill(note);
  await q('#shared-content input[type=file]').setInputFiles(['widget_hero_study_desk','moment_me_wings']
    .map(n=>path.join(__dirname,'relic-assets',n+'.jpg')));
  await q('.ci-tile').nth(1).waitFor();await shot('edit');
  await button('发布').tap();await q('.ci-thumb img').nth(1).waitFor();
  await button('赞').tap();await button('取消赞').waitFor();
  await button('评论').tap();await q('.ci-input').fill('留在这里。');await q('#shared-extra button').tap();
  await q('.ci-reply').first().tap();await q('.ci-input').fill('晚点再看。');await q('#shared-extra button').tap();
  await q('.ci-reply').nth(1).waitFor();await q('.ci-thumb img').nth(1).waitFor();
  await shot('timeline');
  assert.equal(await page.getByText(note,{exact:true}).count(),1);
  assert.ok(await q('.ci-thumb img').evaluateAll(imgs=>imgs.length===2&&imgs.every(i=>i.src.startsWith('blob:'))));
  await button('打开配图 1').tap();await q('.ci-large img').waitFor();
  await button('下一张').tap();await q('.ci-large img[alt="配图 2"]').waitFor();
  await button('完成').tap();
  await page.reload();await open();await q('.ci-reply').nth(1).waitFor();
  await page.setViewportSize({width:320,height:650});
  await page.evaluate(()=>document.documentElement.dataset.relicTheme='hannibal');
  await q('.ci-thumb img').nth(1).waitFor();await shot('dark');
  await button('取消赞').tap();await button('赞').waitFor();
  await button('删除评论').first().tap();await q('.ci-reply').nth(1).waitFor({state:'detached'});
  await button('删除动态').tap();await button('写下第一条').waitFor();
  assert.doesNotMatch(await q('#shared-pages').innerText(),/好友|邀请|公开|分享链接/);
  await page.evaluate(()=>window.dispatchEvent(new Event('guiting:privacy-change')));
  assert.equal(await q('#shared-pages').isVisible(),false);
  assert.equal(await q('#shared-content').textContent(),'');
  assert.ok(calls.length>=10&&calls.every(([method,search,auth])=>method==='POST'&&!search&&auth));
  assert.deepEqual(traffic,[]);assert.deepEqual(errors,[]);
});
