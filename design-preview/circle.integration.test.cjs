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

for(const engine of [chromium,webkit])test('Feed refresh, independent likes and rollback / '+engine.name(),{timeout:35000},async t=>{
  const browser=await engine.launch();
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
  page.setDefaultTimeout(5000);
  await page.setContent('<meta name="viewport" content="width=device-width"><style>svg{width:20px;height:20px}.ci-post{min-height:220px}.ci-thumb{width:74px;height:60px}img{width:100%}</style><main style="height:320px;overflow:auto"></main><output></output>');
  await page.addScriptTag({path:path.join(__dirname,'circle.js')});
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.evaluate(()=>{
    const body=document.querySelector('main'),status=document.querySelector('output');
    const el=()=>document.createElement('div');
    window.GuitingMirror={names:()=>({human:'我',ai:'对方'})};
    window.GuitingPreview={icon:el};
    window.GuitingAppearance={attachAvatar(){}};
    const life=new AbortController(),requests=[];
    const row=id=>({id,at:1000+id,text:'动态 '+id,author:'ai',photos:id===2?1:0,likes:['ai'],comments:[]});
    const reply=(data,code=200)=>new Response(JSON.stringify({contract_version:1,ok:true,...data}),{status:code});
    const f=window.feedTest={life,requests,row,body,photos:0,revoked:[],reply};
    const revoke=URL.revokeObjectURL.bind(URL);
    URL.revokeObjectURL=url=>{f.revoked.push(url);revoke(url);};
    const owner={request:async(_url,init)=>{
      const data=JSON.parse(init.body);
      if(init.cache!=='no-store')throw Error('cache');
      if(data.op==='photo'){
        f.photos++;
        const image=await new Promise(r=>document.createElement('canvas').toBlob(r,'image/jpeg'));
        return new Response(image);
      }
      if(data.op==='feed'&&!f.started){f.started=true;return reply({posts:[row(2),row(1)],before:0});}
      return new Promise(resolve=>requests.push({data,resolve}));
    }};
    f.panel=GuitingCircle.mount({body,extra:el(),title:el(),status,owner,signal:life.signal,
      active:()=>!life.signal.aborted,leave:()=>{life.abort();body.replaceChildren();}});
    f.respond=(op,data,code=200)=>{
      const i=requests.findIndex(r=>r.data.op===op);
      if(i<0)throw Error('unexpected operation: '+op);
      requests.splice(i,1)[0].resolve(reply(data,code));
    };
    f.tap=id=>body.querySelector('[data-post="'+id+'"] .ci-like').click();
    f.pressed=id=>body.querySelector('[data-post="'+id+'"] .ci-like').getAttribute('aria-pressed');
    f.refresh=()=>body.querySelector('.ci-refresh').click();
  });
  await page.locator('.ci-thumb img').waitFor();
  assert.deepEqual(await page.evaluate(()=>{
    const f=feedTest;
    f.img=document.querySelector('.ci-thumb img');f.refresh();f.tap(2);f.tap(1);
    return [f.pressed(2),f.pressed(1),f.body.inert,f.panel.busy(),f.img.isConnected,
      f.requests.map(r=>r.data.op)];
  }),['true','true',false,true,true,['feed','like','like']]);
  await page.evaluate(()=>{
    feedTest.respond('like',{liked:true});
    feedTest.respond('like',{ok:false},503);
  });
  await page.waitForFunction(()=>!feedTest.panel.busy());
  assert.deepEqual(await page.evaluate(()=>[feedTest.pressed(2),feedTest.pressed(1)]),['true','false']);
  await page.evaluate(()=>{
    const f=feedTest,p=f.row(2);
    p.comments=[{id:3,author:'ai',at:2000,text:'一条评论',parent:null}];
    f.respond('feed',{posts:[f.row(3),p,f.row(1)],before:0});
  });
  await page.locator('.ci-thread').waitFor();
  assert.deepEqual(await page.evaluate(()=>{
    const f=feedTest;
    return [f.pressed(2),f.pressed(1),f.img===document.querySelector('.ci-thumb img'),f.photos];
  }),['true','false',true,1]);
  assert.deepEqual(await page.evaluate(()=>{
    const f=feedTest;f.tap(2);f.tap(2);
    return [f.pressed(2),f.requests.map(r=>r.data.liked)];
  }),['true',[false]]);
  await page.evaluate(()=>feedTest.respond('like',{liked:false}));
  await page.waitForFunction(()=>feedTest.requests[0]?.data.liked===true);
  await page.evaluate(()=>feedTest.respond('like',{liked:true}));
  await page.waitForFunction(()=>!feedTest.panel.busy());
  await page.evaluate(()=>{
    const f=feedTest;
    f.body.scrollTop=70;f.y=f.body.scrollTop;f.refresh();f.respond('feed',{ok:false},502);
  });
  await page.locator('output').filter({hasText:'已保留'}).waitFor();
  assert.deepEqual(await page.evaluate(()=>{
    const f=feedTest;
    return [f.pressed(2),f.img.isConnected,f.photos,f.y>0&&f.body.scrollTop===f.y];
  }),['true',true,1,true]);
  await page.evaluate(()=>{
    const f=feedTest;f.refresh();f.respond('feed',{posts:[f.row(1)],before:0});
  });
  await page.locator('.ci-thumb').waitFor({state:'detached'});
  assert.equal(await page.evaluate(()=>feedTest.revoked.includes(feedTest.img.src)),true);
  page.on('dialog',d=>d.accept());
  const remove=page.locator('[aria-label="删除动态"]');
  await remove.click();
  assert.equal(await page.locator('.ci-post').count(),1);
  await page.evaluate(()=>feedTest.respond('remove',{ok:false},503));
  await page.waitForFunction(()=>!feedTest.panel.busy());
  assert.equal(await page.locator('.ci-post').count(),1);
  await remove.click();
  assert.equal(await page.locator('.ci-post').count(),1);
  await page.evaluate(()=>feedTest.respond('remove',{}));
  await page.locator('.ci-empty').waitFor();
  await page.evaluate(()=>{
    const f=feedTest;f.refresh();f.respond('feed',{posts:[f.row(5)],before:5});
  });
  await page.locator('.ci-more').click();
  await page.evaluate(()=>{
    const f=feedTest;f.respond('feed',{posts:[f.row(4)],before:0});
  });
  await page.locator('[data-post="4"]').waitFor();
  await page.evaluate(()=>{
    const f=feedTest;f.refresh();f.respond('feed',{posts:[f.row(6)],before:6});
  });
  await page.waitForFunction(()=>feedTest.requests[0]?.data.before===6);
  assert.equal(await page.locator('[data-post="5"]').count(),1);
  await page.evaluate(()=>feedTest.respond('feed',{ok:false},503));
  await page.locator('output').filter({hasText:'已保留'}).waitFor();
  assert.deepEqual(await page.locator('.ci-post').evaluateAll(els=>els.map(n=>n.dataset.post)),['5','4']);
  await page.evaluate(()=>{
    const f=feedTest;f.refresh();f.respond('feed',{ok:false},401);
  });
  await page.waitForFunction(()=>feedTest.life.signal.aborted);
  assert.equal(await page.locator('.ci-post').count(),0);
  assert.deepEqual(errors,[]);
});
