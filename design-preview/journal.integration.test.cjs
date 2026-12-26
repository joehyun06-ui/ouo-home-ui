// Real temporary relay, isolated browser and a synthetic API model. No remote origins.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path'),http=require('node:http'),readline=require('node:readline');
const {spawn}=require('node:child_process'),{once}=require('node:events');
const {chromium,webkit}=require('playwright');
const {createPreview}=require('../scripts/provider-settings-preview.cjs');
for(const engine of [chromium,webkit])
test('Private journal with the real relay / '+engine.name(),{timeout:100000},async t=>{
  const root=process.env.GUITING_BACKEND_ROOT;assert.ok(root);
  const calls=[],errors=[],blocked=[];
  const server=createPreview({fixture:false});
  const upstream=http.createServer(async(req,res)=>{
    if(req.url==='/v1/models')return res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify({data:[{id:'integration-model-a'}]}));
    if(req.url!=='/v1/chat/completions')return res.writeHead(404).end();
    const chunks=[];for await(const chunk of req)chunks.push(chunk);
    const call=JSON.parse(Buffer.concat(chunks));
    if(!call.stream)return res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify({choices:[{message:{role:'assistant',content:'{}'},finish_reason:'stop'}]}));
    calls.push(call);res.writeHead(200,{'Content-Type':'text/event-stream'});
    const delta=calls.length===1?{tool_calls:[{index:0,id:'turn_1',type:'function',function:{name:'guiting_journal',
      arguments:JSON.stringify({action:'note',id:0,day:tomorrow,end:'',text:'带着相机去公园',kind:'',start:900,finish:-1})}}]}:{content:'明天见。'};
    res.write('data: '+JSON.stringify({choices:[{index:0,delta,finish_reason:delta.tool_calls?'tool_calls':'stop'}]})+'\n\n');
    res.end('data: [DONE]\n\n');
  });
  for(const s of [server,upstream])await new Promise(r=>s.listen(0,'127.0.0.1',r));
  const origin='http://127.0.0.1:'+server.address().port;
  const child=spawn(process.env.TEST_PYTHON||'python3',[path.join(__dirname,'../tests/real-backend-preview.py'),root,origin,
    'http://127.0.0.1:'+upstream.address().port+'/v1','--seed-codex-delete'],{stdio:['ignore','pipe','pipe']});
  const lines=readline.createInterface({input:child.stdout});
  let err='',browser;
  child.stderr.on('data',data=>{err=(err+data).slice(-1400);});
  t.after(async()=>{
    await browser?.close();if(child.exitCode===null){child.kill('SIGTERM');await once(child,'exit');}
    lines.close();for(const s of [server,upstream]){s.closeAllConnections();s.close();}
  });
  const {relay}=await Promise.race([once(lines,'line').then(([s])=>JSON.parse(s)),once(child,'exit').then(()=>{throw Error(err);})]);
  browser=await engine.launch();
  const ctx=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,serviceWorkers:'block'});
  const tomorrow=new Date(Date.now()+32*3600000).toISOString().slice(0,10);
  await ctx.route('**/*',route=>{
    const url=new URL(route.request().url());
    if(url.origin!==origin&&url.origin!==relay){blocked.push(url.origin);return route.abort();}
    return route.continue();
  });
  await ctx.addInitScript(apiBase=>{window.GUITING_CONFIG={apiBase};},relay);
  const page=await ctx.newPage(),q=s=>page.locator(s),button=name=>q('#shared-pages').getByRole('button',{name,exact:true});
  page.setDefaultTimeout(13000);
  page.on('pageerror',e=>errors.push(e.message));page.on('dialog',d=>d.accept());
  const shot=async name=>{
    assert.ok(await q('#shared-content').evaluate(n=>n.scrollWidth<=n.clientWidth+1));
    if(process.env.JOURNAL_SHOTS)await page.screenshot({path:path.join(process.env.JOURNAL_SHOTS,engine.name()+'-'+name+'.png')});
  };
  await page.goto(origin+'/design-preview/?page=chat');
  await page.evaluate(base=>GuitingLogin.remember(base,'integration-relay-secret'),relay);

  await page.reload();await q('#live-toolbar[data-status=online]').waitFor({state:'attached'});
  await q('#chat-back').click();await q('#page-list [data-new-chat]').click();
  await page.waitForFunction(()=>document.querySelector('#chat-name').textContent==='新的日常');
  const back=()=>q('#shared-back').tap();
  const changed=[];
  page.on('response',async r=>{
    if(!r.url().endsWith('/app/journal')||r.request().method()!=='POST')return;
    if(r.status()!==200||!r.headers()['cache-control']?.includes('no-store'))errors.push('journal '+r.status());
    changed.push(r);
  });
  page.on('request',req=>{
    if(req.method()==='POST'&&req.url().endsWith('/app/journal')&&!req.headers().authorization)errors.push('missing auth');
  });
  const pieces=n=>page.waitForFunction(n=>document.querySelectorAll('.jr-sheet .jr-piece').length===n,n);
  t.after(()=>{if(errors.length)t.diagnostic(errors.join('; '));});
  await q('#message-input').fill('明天下午三点去看牙医');
  await page.waitForFunction(()=>!document.querySelector('#send-button').disabled);await q('#send-button').click();
  await q('#messages').getByText('明天见。',{exact:true}).waitFor();
  assert.equal(calls.length,2);
  assert.ok(calls[0].tools.some(t=>t.function.name==='guiting_journal'));
  assert.ok(calls[1].messages.some(m=>m.role==='tool'&&JSON.parse(m.content).status==='success'));
  await page.evaluate(()=>{GuitingPreview.showPage('desktop');document.documentElement.dataset.relicTheme='clean';});
  await q('[data-shared-page][data-relic-action=us]').tap();await q('.sp-journal-link').waitFor();await shot('us');
  await q('.sp-journal-link').tap();
  const date=q('.jr-cell[data-day="'+tomorrow+'"]');
  await q('.jr-grid').waitFor();
  if(!await date.count())await button('下个月').tap();
  await date.locator('.jr-band.jr-auto').waitFor();
  assert.equal(await date.locator('.jr-band.jr-auto').innerText(),'看牙医');
  await shot('month');await date.tap();await pieces(1);await shot('arrival');
  await q('.jr-event').tap();assert.equal(await page.getByLabel('开始时间').inputValue(),'15:00');
  await back();
  await q('.jr-new-event').tap();
  await page.getByLabel('标题',{exact:true}).fill('一起逛书店');
  await q('.jr-form select').selectOption('anniversary');
  await q('#shared-pages').getByRole('switch',{name:'每年重复'}).tap();await shot('create');
  await button('保存日程').tap();await q('.jr-event').nth(1).waitFor();
  await q('.jr-new-note').tap();await q('.jr-note').fill('留一张树叶当书签');
  await q('.jr-form select').selectOption({label:'一起逛书店'});
  await button('贴到手帐').tap();await pieces(2);
  await q('.jr-new-sticker').tap();await shot('stickers');await button('睡猫').tap();await pieces(3);
  const photo=await page.evaluate(()=>{
    const c=document.createElement('canvas');c.width=340;c.height=250;
    const g=c.getContext('2d');g.fillStyle='#adcac9';g.fillRect(0,0,340,250);g.fillStyle='#ffe0a2';
    g.beginPath();g.arc(200,110,65,0,Math.PI*2);g.fill();g.fillStyle='#618694';g.fillRect(0,129,340,121);
    return c.toDataURL('image/png').split(',')[1];
  });
  await q('.jr-actions input[type=file]').setInputFiles({name:'scene.png',mimeType:'image/png',buffer:Buffer.from(photo,'base64')});
  await pieces(4);await page.waitForFunction(()=>[...document.querySelectorAll('.jr-sheet img')].every(i=>i.complete&&i.naturalWidth));
  await shot('day');
  const sticker=button('睡猫');await sticker.tap();
  await q('.jr-stage').waitFor();await q('.jr-form input[type=range]').first().fill('128');await shot('edit');
  await button('保存修改').tap();await pieces(4);
  const target=q('.jr-piece[aria-label="照片"]');
  await target.scrollIntoViewIfNeeded();
  const rect=await target.boundingBox(),before=await target.evaluate(n=>n.style.left);
  const x=rect.x+rect.width/2,y=rect.y+rect.height/2;
  const write=page.waitForResponse(r=>r.url().endsWith('/app/journal')&&r.request().postData()?.includes('"op":"arrange"'));
  await page.mouse.move(x,y);await page.mouse.down();await page.mouse.move(x+(x<190?45:-45),y+25,{steps:6});await page.mouse.up();await write;
  await page.waitForFunction(v=>{const n=document.querySelector('.jr-piece[aria-label="照片"]');return n&&n.style.left!==v;},before);
  await button('整页').tap();await q('.jr-mini').waitFor();await shot('page');
  const current=()=>q('.jr-strip [aria-current]').getAttribute('aria-label');
  const original=await current(),nextDate=await q('.jr-strip button').nth(4).getAttribute('aria-label');
  const swipe=async(dx,expected)=>{
    await q('.jr-mini .jr-base').evaluate((node,dx)=>{
      const box=node.getBoundingClientRect();
      const start=box.x+box.width/2;
      for(const type of ['touchstart','touchmove','touchend']){
        const e=new Event(type,{cancelable:true,bubbles:true});
        const p={clientX:start+(type==='touchstart'?0:dx),clientY:box.top+60,identifier:7};
        Object.assign(e,{touches:type==='touchend'?[]:[p],changedTouches:[p]});
        node.dispatchEvent(e);
      }
    },dx);
    await page.waitForFunction(day=>document.querySelector('.jr-strip [aria-current]')?.getAttribute('aria-label')===day,expected);
    assert.equal(await q('.jr-mini').count(),1);
    assert.equal(await q('.jr-form').count(),0);
  };
  await swipe(-165,nextDate);await swipe(165,original);await pieces(4);
  await button('放大').tap();
  await q('.jr-index summary').tap();await q('.jr-item.jr-ai').tap();await q('.jr-like').tap();await pieces(4);
  await back();await date.locator('img[alt=照片]').waitFor();await shot('filled');await button('设置').tap();
  await q('#shared-pages').getByRole('switch',{name:'自动记日程'}).tap();
  await q('#shared-pages').getByRole('switch',{name:'允许看整页手帐'}).tap();
  await button('保存设置').tap();await q('.jr-grid').waitFor();
  await back();await q('.sp-journal-link').tap();await button('设置').tap();
  assert.equal(await q('.jr-switch[aria-checked=false]').count(),2);await shot('settings');
  await back();if(!await date.count())await button('下个月').tap();await date.tap();await pieces(4);
  await q('.jr-index summary').tap();await q('.jr-item').filter({hasText:'照片'}).tap();await q('.jr-delete').tap();await pieces(3);
  await page.setViewportSize({width:320,height:640});await shot('narrow');
  await back();await q('.jr-grid').waitFor();await shot('narrow-month');
  await page.evaluate(()=>window.dispatchEvent(new CustomEvent('guiting:privacy-change')));
  assert.equal(await q('#shared-pages[open],#shared-content img,#shared-content textarea').count(),0);
  assert.ok(changed.length>=15);
  assert.deepEqual(errors,[]);assert.deepEqual(blocked,[]);
});
