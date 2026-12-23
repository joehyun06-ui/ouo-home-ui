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

for (const engine of [chromium,webkit]) test('Listening on desktop, in chat, and after logout · '+engine.name(),{timeout:65000},async()=>{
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
    await p.goto(origin+'/design-preview/');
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

for (const engine of [chromium,webkit]) test('No passive music request, expired QR, cancellation, late replies · '+engine.name(),{timeout:35000},async()=>{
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
    await p.goto(origin+'/design-preview/');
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
