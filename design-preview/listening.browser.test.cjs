const {test}=require('node:test');
const assert=require('node:assert/strict');
const {chromium,webkit}=require('playwright');
const {createPreview}=require('../scripts/provider-settings-preview.cjs');
const {chooseChatTool}=require('./chat-controls.browser.cjs');

function fake(posts) {
  const account={id:'202',name:'模拟听友'};
  const state={ok:true,version:1,rev:'0',account:null,phase:'idle',session:'',playing:null,peer:'',issue:''};
  let checks=0;
  return async route=>{
    const req=route.request(), out=(extra={})=>route.fulfill({json:{...state,...extra}});
    if (req.method()==='GET') {
      if(state.phase==='waiting') {
        state.phase='live';
        state.playing={title:'测试曲',artist:'乐团',duration:210000,ms:11500,frame:'first',can_next:true,status:'PLAY',
          lyric:{at:10000,prev:'前一句',line:'当前句',translation:'Translation',next:'下一句'}};
      }
      return out();
    }
    const body=req.postDataJSON();
    posts.push(body);
    assert.equal(body.rev,state.rev);
    switch(body.op) {
      case 'qr':return out({flow:'once',image:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='});
      case 'check':return out(++checks<2?{scanned:true}:{candidate:account});
      case 'bind':state.account=account;break;
      case 'follows':return out({follows:[{id:'301',name:'测试主号'}]});
      case 'wait':Object.assign(state,{phase:'waiting',session:body.session,peer:body.peer,remaining:600});break;
      case 'session':state.session=body.session;break;
      case 'pause':case 'resume':
        state.playing.status=body.op==='pause'?'PAUSE':'PLAY';break;
      case 'next':Object.assign(state.playing,{title:'另一首',lyric:{},ms:0,frame:'second'});break;
      case 'end':Object.assign(state,{phase:'idle',playing:null,session:''});break;
      case 'unlink':state.account=null;break;
      default:throw Error(body.op);
    }
    state.rev=String(Number(state.rev)+1);
    return out();
  };
}

for (const engine of [chromium,webkit]) test('Listening on desktop, in chat, and after logout · '+engine.name(),{timeout:120000},async()=>{
  const server=createPreview({fixture:false}), posts=[], errors=[];
  await new Promise(ok=>server.listen(0,'127.0.0.1',ok));
  const origin='http://127.0.0.1:'+server.address().port;
  let browser;
  try {
    browser=await engine.launch({headless:true});
    const ctx=await browser.newContext({hasTouch:true,viewport:{width:390,height:844},serviceWorkers:'block'});
    await ctx.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
    await ctx.route('**/app/listening',fake(posts));
    const p=await ctx.newPage();
    p.setDefaultTimeout(11000);
    p.on('pageerror',e=>errors.push(e.message));
    const $=id=>p.locator('#'+id), click=id=>$(id).click();
    const fit=async name=>{
      await p.waitForTimeout(300);
      assert.ok(await $('listen-dialog').evaluate(d=>[d,d.querySelector('#listen-scroll')].every(n=>
        n.scrollWidth<=n.clientWidth+1 && n.getBoundingClientRect().right<=innerWidth+1)),name);
      if (process.env.LISTEN_SHOTS)
        await p.screenshot({path:process.env.LISTEN_SHOTS+'/'+engine.name()+'-'+name+'.png'});
    };
    await p.goto(origin+'/design-preview/',{timeout:30000});
    await p.evaluate(()=>{
      window.GuiTingProviderHost={authenticated:()=>true,sessionId:()=> 'fixture',
        request:(path,options)=>fetch(path,options)};
      document.documentElement.dataset.relicTheme='clean';
    });
    await p.locator('.rd-page-dot').last().click();
    await p.locator('[data-relic-action="listening"]').click();
    await $('ls-login').waitFor();
    assert.equal(posts.length,0);
    await fit('connect');
    await click('ls-login');
    await $('ls-qr').waitFor();
    await fit('qr');
    await $('ls-bind').waitFor();
    assert.equal(await $('ls-candidate').textContent(),'模拟听友');
    assert.equal(await $('ls-qr').getAttribute('src'),null);
    await click('ls-bind');
    await click('ls-follows');
    await p.getByRole('button',{name:/测试主号/}).click();
    assert.equal(await $('ls-peer').inputValue(),'301');
    await fit('paired');
    await click('ls-browse');
    await $('ls-help').filter({hasText:'加入房间后'}).waitFor();
    assert.ok(await $('ls-list-tab').isDisabled());
    await click('ls-back');
    await $('ls-peer').fill('https://example.invalid/user/home?id=301');
    await click('ls-wait');
    assert.match(await $('listen-note').textContent(),/UID/);
    await $('ls-peer').fill('分享 https://music.163.com/#/user/home?id=301&x=1');
    await click('ls-wait');
    await $('ls-artist').filter({hasText:/主号/}).waitFor();
    await fit('waiting');
    assert.equal(posts.find(e=>e.op==='wait').session,'');
    await $('ls-player').waitFor();
    assert.equal(await $('ls-line').textContent(),'当前句');
    assert.ok(await $('ls-quote').isDisabled());
    await fit('desktop');
    await click('listen-close');
    await $('ls-widget').waitFor();
    await p.evaluate(()=>window.GuitingPreview.showPage('chat'));
    await chooseChatTool(p,'#listen-tool');
    await click('ls-switch');
    await $('ls-sharing').filter({hasText:'发消息时'}).waitFor();
    await click('ls-toggle');
    await p.getByLabel('继续播放',{exact:true}).waitFor();
    await fit('paused');
    await click('ls-toggle');
    await p.getByLabel('暂停',{exact:true}).waitFor();
    await p.setViewportSize({width:320,height:667});
    await p.evaluate(()=>{document.documentElement.dataset.relicTheme='hannibal';});
    await fit('small');
    await click('listen-close');
    await $('ls-bar').waitFor();
    await $('message-input').fill('我的草稿');
    await click('ls-bar');
    await click('ls-quote');
    assert.match(await $('message-input').inputValue(),/^我的草稿\n《测试曲》 0:10「当前句」/);
    await click('ls-bar');
    await click('ls-next');
    await $('ls-song').filter({hasText:'另一首'}).waitFor();
    assert.equal(await $('ls-line').textContent(),'此刻没有同步歌词');
    assert.ok(await $('ls-quote').isDisabled());
    p.once('dialog',d=>d.accept());
    await click('ls-stop');
    await $('ls-wait').waitFor();
    assert.ok(await $('ls-bar').isHidden());
    assert.ok(await $('ls-widget').isHidden());
    p.once('dialog',d=>d.accept());
    await click('ls-unlink');
    await $('ls-login').waitFor();
    await p.evaluate(()=>window.dispatchEvent(new Event('guiting:auth-change')));
    await $('listen-dialog').waitFor({state:'hidden'});
    assert.doesNotMatch(await $('listen-dialog').textContent(),/模拟听友|测试曲|另一首|当前句/);
    assert.ok(posts.every(x=>!x.cookie&&!x.key));
    assert.deepEqual(errors,[]);
  } finally {
    await browser?.close();
    await new Promise(ok=>server.close(ok));
  }
});

for (const engine of [chromium,webkit]) test('No passive music request, expired QR, cancellation, late replies · '+engine.name(),{timeout:60000},async()=>{
  const server=createPreview({fixture:false});
  await new Promise(ok=>server.listen(0,'127.0.0.1',ok));
  const origin='http://127.0.0.1:'+server.address().port;
  let browser;
  try {
    browser=await engine.launch();
    const ctx=await browser.newContext({viewport:{width:320,height:568},serviceWorkers:'block'});
    await ctx.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
    const p=await ctx.newPage(), errors=[];
    p.on('pageerror',e=>errors.push(e.message));
    p.setDefaultTimeout(6000);
    await p.goto(origin+'/design-preview/',{timeout:30000});
    await p.evaluate(()=>{
      const f=window.qrTest={calls:[],count:0};
      const basic={ok:true,version:1,rev:'fixture',account:null,phase:'idle',session:'',playing:null,peer:'',issue:''};
      const out=(extra={})=>new Response(JSON.stringify({...basic,...extra}));
      window.GuiTingProviderHost={authenticated:()=>true,sessionId:()=> 'chat',request:async(path,opts)=>{
        const body=opts.body?JSON.parse(opts.body):{op:'read'};
        f.calls.push(body);
        if(body.op==='qr') return out({flow:String(++f.count),image:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='});
        if(body.op==='check') {
          if(body.flow==='1')return new Response(JSON.stringify({ok:false,error:'qr_expired'}),{status:409});
          await new Promise(r=>f.release=r);
          return out({candidate:{id:'123',name:'过时的扫码结果'}});
        }
        return out();
      }};
      window.dispatchEvent(new CustomEvent('guiting:auth-change',{detail:{connected:true}}));
      window.dispatchEvent(new Event('guiting:privacy-change'));
      document.dispatchEvent(new Event('visibilitychange'));
    });
    const $=id=>p.locator('#'+id),click=id=>$(id).click();
    const check=()=>p.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
    assert.deepEqual(await p.evaluate(()=>qrTest.calls),[]);
    await p.evaluate(()=>GuitingListening.open());
    await click('ls-login');await $('ls-qr').waitFor();await check();
    await $('ls-new-qr').waitFor();
    assert.match(await $('listen-note').textContent(),/已过期/);
    await click('ls-new-qr');await $('ls-qr').waitFor();await check();
    await p.waitForFunction(()=>!!qrTest.release);
    await click('ls-cancel');
    await $('ls-login').waitFor();
    await p.evaluate(()=>qrTest.release());
    assert.equal(await $('ls-qr').getAttribute('src'),null);
    assert.equal(await $('ls-candidate').textContent(),'');
    await click('ls-login');await $('ls-qr').waitFor();
    await click('listen-close');
    await p.waitForFunction(()=>qrTest.calls.some(c=>c.op==='cancel'&&c.flow==='3'));
    assert.equal(await $('ls-qr').getAttribute('src'),null);
    assert.deepEqual(await p.evaluate(()=>qrTest.calls.filter(x=>x.op==='cancel').map(x=>x.flow)),['1','2','3']);
    assert.equal(await p.evaluate(()=>qrTest.calls.some(x=>x.op==='bind')),false);
    assert.deepEqual(errors,[]);
  } finally {
    await browser?.close();
    server.closeAllConnections();server.close();
  }
});

function roomFixture(posts,simulation={}) {
  const ids=simulation.ids || ['345','346'];
  const state={ok:true,version:1,rev:'room',account:{id:'202',name:'模拟听友'},
    phase:'live',session:'',peer:'301',issue:''};
  const song=state.playing={song_id:'345',frame:'0',status:'PLAY',duration:90000,ms:0,lyric:{},
    title:'模拟曲 345',artist:'测试乐团',queue_revision:'a',queue_size:ids.length,can_previous:true,can_next:true,ordered:true,can_add:true};
  const row=id=>({id,title:'模拟曲 '+id,artist:'测试乐团',album:'样例专辑',duration:90000});
  simulation.update=(status,present)=>{
    if(present && !ids.includes('347'))ids.push('347');
    if(!present && ids.at(-1)==='347')ids.pop();
    song.queue_size=ids.length;
    song.queue_revision=song.frame=String(+song.frame+1);
    state.last_enqueue={song:'347',title:'模拟曲 347',artist:'测试乐团',by:'codex',state:status,
      present,confirmed:status==='confirmed',position:present?ids.length:null,page:present?2:null};
  };
  return async route=>{
    const req=route.request(),out=extra=>route.fulfill({json:{...state,...extra}});
    if(req.method()==='GET')return out();
    const body=req.postDataJSON();
    posts.push(body);
    assert.equal(body.rev,state.rev);
    if(body.op==='search')return out({results:[row('347'),{...row('346'),queued:true}]});
    assert.equal(body.frame,song.frame);
    if(body.op==='queue'){
      const start=body.offset==='current'?0:Number(body.offset);
      return out({queue:{offset:start,total:ids.length,items:ids.slice(start,start+20).map(row),frame:song.frame}});
    }
    song.frame=String(+song.frame+1);
    if(body.op==='enqueue'){
      assert.ok(!ids.includes(body.song));
      song.queue_size=ids.push(body.song);song.queue_revision='b';
      return out({added:body.song});
    }
    const offset={previous:-1,next:1}[body.op];
    const selected=body.op==='jump'?body.song:ids[(ids.indexOf(song.song_id)+offset+ids.length)%ids.length];
    assert.ok(ids.includes(selected));
    Object.assign(song,{song_id:selected,...row(selected)});
    return out();
  };
}

for(const engine of [chromium,webkit]) test('Queue search, append, pick and skip · '+engine.name(),{timeout:120000},async()=>{
  const server=createPreview({fixture:false}),posts=[],errors=[];
  await new Promise(ok=>server.listen(0,'127.0.0.1',ok));
  const origin='http://127.0.0.1:'+server.address().port;
  let browser;
  try {
    browser=await engine.launch({headless:true});
    const ctx=await browser.newContext({hasTouch:true,viewport:{width:390,height:844},serviceWorkers:'block'});
    await ctx.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
    await ctx.route('**/app/listening',roomFixture(posts));
    const p=await ctx.newPage();
    p.setDefaultTimeout(18000);
    p.on('pageerror',e=>errors.push(e.message));
    const $=id=>p.locator('#ls-'+id),click=id=>$(id).click();
    const current=n=>$('results').locator('li').filter({hasText:'模拟曲 '+n}).locator('[aria-current=true]').waitFor();
    const fit=async name=>{
      await p.waitForTimeout(250);
      assert.ok(await $('shelf').evaluate(n=>n.scrollWidth<=n.clientWidth+1 &&
        n.getBoundingClientRect().right<=innerWidth+1 && n.clientHeight>180),name);
      if(process.env.LISTEN_SHOTS)
        await p.screenshot({path:process.env.LISTEN_SHOTS+'/'+engine.name()+'-'+name+'.png'});
    };
    await p.goto(origin+'/design-preview/',{timeout:30000});
    await p.evaluate(()=>{
      window.GuiTingProviderHost={authenticated:()=>true,sessionId:()=> 'fixture',
        request:(path,options)=>fetch(path,options)};
      document.documentElement.dataset.relicTheme='clean';
      window.GuitingListening.open();
    });
    await click('search');
    await $('keywords').fill('  测试三  ');
    assert.equal(posts.length,0);
    await $('keywords').press('Enter');
    const hit=$('results').locator('li').first();
    await hit.getByText('加入队列').waitFor();
    assert.match(await hit.innerText(),/测试乐团.*样例专辑.*1:30/);
    assert.equal(posts[0].keywords,'测试三');
    await fit('search');
    await hit.getByText('加入队列').click();
    await hit.getByText('切到这首').waitFor();
    assert.deepEqual(posts.map(q=>q.op),['search','enqueue']);
    await click('list-tab');
    await current(345);
    assert.equal(await $('results').locator('li').count(),3);
    await p.setViewportSize({width:320,height:667});
    await p.evaluate(()=>{document.documentElement.dataset.relicTheme='hannibal';});
    await fit('queue');
    await $('results').locator('li').last().getByText('切到这首').click();
    await $('player').waitFor();
    assert.equal(await $('keywords').inputValue(),'');
    await click('previous');
    await click('queue');
    await current(346);
    await click('back');
    await click('next');
    await click('queue');
    await current(347);
    assert.deepEqual(posts.map(q=>q.op),['search','enqueue','queue','jump','previous','queue','next','queue']);
    assert.equal(posts.find(q=>q.op==='jump').song,'347');
    await p.evaluate(()=>window.dispatchEvent(new CustomEvent('guiting:auth-change',{detail:{connected:false}})));
    await p.locator('#listen-dialog').waitFor({state:'hidden'});
    assert.equal(await $('results').textContent(),'');
    assert.deepEqual(errors,[]);
  } finally {
    await browser?.close();
    server.closeAllConnections();
    server.close();
  }
});

for(const engine of [chromium,webkit]) test('Queue receipt, locate without playing and subsequent removal · '+engine.name(),{timeout:110000},async()=>{
  const server=createPreview({fixture:false}),posts=[],errors=[];
  await new Promise(ok=>server.listen(0,'127.0.0.1',ok));
  const origin='http://127.0.0.1:'+server.address().port;
  const simulation={ids:Array.from({length:32},(_,i)=>String(400+i))};
  simulation.ids.splice(10,2,'345','346');
  let browser;
  try {
    browser=await engine.launch({headless:true});
    const ctx=await browser.newContext({hasTouch:true,viewport:{width:375,height:812},serviceWorkers:'block'});
    await ctx.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
    await ctx.route('**/app/listening',roomFixture(posts,simulation));
    const p=await ctx.newPage();
    p.setDefaultTimeout(18000);
    p.on('pageerror',e=>errors.push(e.message));
    const $=id=>p.locator('#ls-'+id);
    await p.goto(origin+'/design-preview/',{timeout:30000});
    await p.evaluate(()=>{
      window.GuiTingProviderHost={authenticated:()=>true,sessionId:()=> 'fixture',request:(path,opts)=>fetch(path,opts)};
      document.documentElement.dataset.relicTheme='clean';
      window.GuitingListening.open();
    });
    await $('queue').click();
    await $('help').filter({hasText:'共 32 首'}).waitFor();
    assert.ok(await $('recent').isHidden());
    assert.equal(await $('results').locator('li').count(),20);
    simulation.update('confirmed',true);
    await $('help').filter({hasText:'共 33 首'}).waitFor();
    await $('recent').filter({hasText:'晏川已添加'}).waitFor();
    assert.match(await $('recent').innerText(),/第 33 首 · 第 2 页/);
    assert.equal(await $('count').innerText(),'1 / 2');
    if(process.env.LISTEN_SHOTS)
      await p.screenshot({path:process.env.LISTEN_SHOTS+'/'+engine.name()+'-receipt.png'});
    await $('locate').click();
    const row=$('results').locator('li[data-recent]');
    await row.waitFor();
    assert.equal(await $('results').locator('li').count(),13);
    assert.match(await row.innerText(),/模拟曲 347/);
    assert.equal(await $('count').innerText(),'2 / 2');
    assert.ok(await row.evaluate(n=>n.getBoundingClientRect().bottom<=innerHeight+1));
    assert.equal(await $('song').textContent(),'模拟曲 345');
    simulation.update('missing',false);
    await $('help').filter({hasText:'共 32 首'}).waitFor();
    await $('recent').filter({hasText:'当前队列里没有这首歌'}).waitFor();
    assert.equal(await $('results').locator('li').count(),12);
    assert.ok(await $('locate').isHidden());
    assert.equal(await row.count(),0);
    await $('back').click();
    simulation.update('unconfirmed',false);
    await $('recent').filter({hasText:'加歌未确认'}).waitFor();
    assert.ok(await $('locate').isHidden());
    assert.ok(posts.every(q=>q.op==='queue'));
    await p.evaluate(()=>window.dispatchEvent(new CustomEvent('guiting:auth-change',{detail:{connected:false}})));
    await p.locator('#listen-dialog').waitFor({state:'hidden'});
    assert.equal(await $('recent-title').textContent(),'');
    assert.deepEqual(errors,[]);
  } finally {
    await browser?.close();
    server.closeAllConnections();
    server.close();
  }
});

for(const engine of [chromium,webkit]) test('Codex switch keeps the listening bar through verification without stale lyrics · '+engine.name(),{timeout:90000},async()=>{
  const server=createPreview({fixture:false}),errors=[],posts=[];
  await new Promise(ok=>server.listen(0,'127.0.0.1',ok));
  const origin='http://127.0.0.1:'+server.address().port;
  const song={song_id:'345',title:'模拟曲 345',frame:'a',status:'PLAY',duration:90000,
    ms:8000,artist:'测试乐团',lyric:{line:'旧句'},can_next:true};
  const state={ok:true,version:1,rev:'room',account:{id:'202',name:'模拟听友'},phase:'live',
    session:'fixture',codex_session:'fixture',issue:'',playing:song};
  let browser;
  try {
    browser=await engine.launch({headless:true});
    const ctx=await browser.newContext({hasTouch:true,viewport:{width:375,height:812},serviceWorkers:'block'});
    await ctx.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
    await ctx.route('**/app/listening',route=>{
      if(route.request().method()!=='GET')posts.push(route.request().postDataJSON());
      return route.fulfill({json:state});
    });
    const p=await ctx.newPage();
    p.setDefaultTimeout(18000);
    p.on('pageerror',e=>errors.push(e.message));
    const $=id=>p.locator('#ls-'+id);
    await p.goto(origin+'/design-preview/?page=chat',{timeout:30000});
    await p.evaluate(()=>{
      window.GuiTingProviderHost={authenticated:()=>true,sessionId:()=> 'fixture',request:(path,opts)=>fetch(path,opts)};
      document.documentElement.dataset.relicTheme='clean';
      window.GuitingListening.open();
    });
    await $('line').filter({hasText:'旧句'}).waitFor();
    await p.locator('#listen-close').click();
    await $('bar').filter({hasText:'模拟曲 345'}).waitFor();
    Object.assign(state,{playing:null,issue:'sync',switching:true});
    await $('bar').filter({hasText:'正在切歌'}).waitFor();
    await p.waitForTimeout(650);
    assert.ok(await $('bar').isVisible());
    assert.doesNotMatch(await $('bar').textContent(),/345|0:08/);
    await $('bar').click();
    await $('song').filter({hasText:'正在切歌'}).waitFor();
    assert.equal(await $('line').textContent(),'');
    assert.ok(await $('quote').isDisabled() && await $('queue').isDisabled());
    assert.match(await $('sharing').textContent(),/暂不附带歌曲和歌词/);
    assert.ok(await $('unlink').isHidden());
    assert.ok(await $('player').isHidden());
    if(process.env.LISTEN_SHOTS)
      await p.screenshot({path:process.env.LISTEN_SHOTS+'/'+engine.name()+'-switch.png'});
    Object.assign(state,{switching:false,checking_room:true});
    await $('song').filter({hasText:'正在核对房间'}).waitFor();
    Object.assign(state,{checking_room:false,issue:'',playing:{...song,frame:'b',song_id:'346',title:'模拟曲 346',lyric:{},ms:1000}});
    await $('song').filter({hasText:'模拟曲 346'}).waitFor();
    assert.ok(await $('player').isVisible());
    assert.match(await $('sharing').innerText(),/已允许晏川点歌/);
    assert.doesNotMatch(await $('line').textContent(),/旧句/);
    await p.locator('#listen-close').click();
    await $('bar').filter({hasText:'模拟曲 346'}).waitFor();
    Object.assign(state,{phase:'idle',session:'',codex_session:'',rev:'end',playing:null,issue:'ended'});
    await $('bar').waitFor({state:'hidden'});
    assert.ok(await $('widget').isHidden());
    assert.deepEqual(posts,[]);
    assert.deepEqual(errors,[]);
  } finally {
    await browser?.close();
    server.closeAllConnections();
    server.close();
  }
});
