// Run with GUITING_BACKEND_ROOT, TEST_PYTHON and ffmpeg. All remote origins are
// disabled. The real temporary P3 relay handles the chat, uploads and database.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path'),http=require('node:http'),readline=require('node:readline');
const {spawn,execFileSync}=require('node:child_process'),{once}=require('node:events');
const {chromium,webkit}=require('playwright');
const {createPreview}=require('../scripts/provider-settings-preview.cjs');
const fs=require('node:fs'),os=require('node:os');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'co-view-'));
let clip;
try{
  const filename=path.join(dir,'sample.mp4');
  execFileSync('ffmpeg',['-loglevel','error','-f','lavfi','-i','testsrc2=duration=32:size=768x432:rate=18',
  '-an','-c:v','libx264','-preset','veryfast','-crf','21','-g','18','-movflags','+faststart',filename]);
  clip=fs.readFileSync(filename);
  assert.ok(clip.length>3145728,'exercise seeking beyond the first relay piece');
}finally{fs.rmSync(dir,{recursive:true,force:true});}
for(const engine of [chromium,webkit])for(const proxy of [false,true])
test('Private co-watching / '+engine.name()+(proxy?' / relay':' / direct'),{timeout:90000},async t=>{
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
    const delta=calls.length===1?{tool_calls:[{index:0,id:'turn_1',type:'function',function:{name:'guiting_watch',
      arguments:JSON.stringify({action:'where',text:'',bv:''})}}]}:{content:'我也看到了。'};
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
  const ctx=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,serviceWorkers:proxy?'allow':'block'});
  const bv='BV1234Test88',item={bv,part:1,title:'海边的傍晚',up:'镜头笔记',duration:'0:32'};
  await ctx.route('**/*',route=>{
    const req=route.request(),url=new URL(req.url());
    const headers={'Access-Control-Allow-Origin':origin,'Cache-Control':'no-store'};
    const range=(req.headers().range||'').match(/^bytes=(\d+)-(\d*)/);
    if(url.hostname==='sample.bilivideo.com'){
      assert.ok(!req.headers().authorization&&!req.headers().cookie);
      const a=range?Number(range[1]):0,b=Math.min(clip.length-1,Number(range?.[2]||clip.length-1));
      return route.fulfill({status:range?206:200,contentType:'video/mp4',headers:{...headers,'Accept-Ranges':'bytes',
        ...(range?{'Content-Range':'bytes '+a+'-'+b+'/'+clip.length}:{})},body:clip.subarray(a,b+1)});
    }
    if(url.origin!==origin&&url.origin!==relay){blocked.push(url.origin);return route.abort();}
    return route.continue();
  });
  // Stub platform operations before the service worker takes control. All
  // owner writes still go through the authenticated temporary Python relay.
  await ctx.exposeFunction('getTestFragment',(a,b)=>clip.subarray(a,b+1).toString('base64'));
  await ctx.addInitScript(({apiBase,item,proxy,size})=>{

    window.GUITING_CONFIG={apiBase};window.ranges=0;
    let pending='',signed=false;
    const orig=window.fetch;
    window.fetch=async(input,init)=>{
      if(!String(input).endsWith('/app/watch'))return orig(input,init);
      const d=JSON.parse(init.body);
      if(!new Headers(init.headers).has('Authorization'))throw Error('missing auth');
      const ok=val=>Response.json({ok:true,contract_version:1,...val});
      if(d.op==='status')return ok({signed,pending,suffix:signed?'1234':''});
      if(d.op==='qr'){pending='x'.repeat(32);return ok({flow:pending,png:'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFAAH/VscvDQAAAABJRU5ErkJggg=='});}
      if(d.op==='poll'&&d.flow===pending)return ok({phase:'bind',suffix:'1234'});
      if(d.op==='bind'&&d.flow===pending){signed=true;pending='';return ok({signed});}
      if(d.op==='unlink'){signed=false;return ok({signed});}
      if(d.op==='catalog'){
        if(!signed)return Response.json({ok:false,error:'login'},{status:409});
        if(d.tab==='folders')return ok({folders:[{id:'7',title:'测试收藏夹'}]});
        if(d.tab==='follows')return ok({authors:['测试作者']});
        return ok({items:[item]});
      }
      if(d.op==='info'&&d.bv===item.bv)return ok({item,parts:['海风','潮声'],description:'测试片段'});
      if(d.op==='info')return Response.json({ok:false,error:'player'},{status:422});
      if(d.op==='subtitles')return ok({cues:[[25,27,'风吹过海面']]});
      if(d.op==='play')return ok({url:'https://sample.bilivideo.com/test.mp4',size,media:'a'.repeat(32)});
      if(d.op==='piece'){
        window.ranges++;if(d.end-d.start>=2097152)throw Error('oversize');
        return new Response(Uint8Array.from(atob(await window.getTestFragment(d.start,d.end)),s=>s.charCodeAt(0)),{headers:{'Content-Type':'video/mp4'}});
      }
      return orig(input,init);
    };
    if(!proxy)return;
    const src=Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype,'src');
    Object.defineProperty(HTMLMediaElement.prototype,'src',{...src,set(v){
      src.set.call(this,v==='https://sample.bilivideo.com/test.mp4'?URL.createObjectURL(new Blob([],{type:'video/mp4'})):v);
    }});
  },{apiBase:relay,item,proxy,size:clip.length});
  const page=await ctx.newPage(),q=s=>page.locator(s),button=name=>page.getByRole('button',{name,exact:true});
  page.setDefaultTimeout(13000);
  page.on('pageerror',e=>errors.push(e.message));page.on('dialog',d=>d.accept());
  const shot=async name=>{
    assert.ok(await q('#shared-content').evaluate(n=>n.scrollWidth<=n.clientWidth+1));
    if(!proxy&&process.env.WATCH_SHOTS)await page.screenshot({path:path.join(process.env.WATCH_SHOTS,engine.name()+'-'+name+'.png')});
  };
  await page.goto(origin+'/design-preview/?page=chat');
  await page.evaluate(base=>GuitingLogin.remember(base,'integration-relay-secret'),relay);
  if(proxy)await page.waitForFunction(()=>navigator.serviceWorker?.controller,{},{timeout:30000});
  await page.reload();await q('#live-toolbar[data-status=online]').waitFor({state:'attached'});
  await q('#chat-back').click();await q('#page-list [data-new-chat]').click();
  await page.waitForFunction(()=>document.querySelector('#chat-name').textContent==='新的日常');
  await q('#message-input').fill('原来没发的草稿');
  await page.evaluate(()=>{GuitingPreview.showPage('desktop');document.documentElement.dataset.relicTheme='clean';});
  await q('[data-shared-page][data-relic-action=us]').tap();await q('.sp-watch-link').waitFor();await shot('us');
  await q('.sp-watch-link').tap();await q('.bw-empty h3').waitFor();await shot('empty');
  if(proxy){
    await q('.bw-account').tap();await q('.bw-login .sp-primary').tap();
    await q('.bw-code').waitFor();await q('#shared-back').tap();await q('.bw-note').tap();
    await button('继续确认登录').tap();await button('确认绑定').tap();await button('解除连接').waitFor();
    await q('#shared-back').tap();await q('.bw-empty h3').waitFor();
    await button('关注').tap();await button('查看关注的 UP 主').tap();await button('测试作者').waitFor();
    await button('历史').tap();await q('.bw-card').waitFor();
    await button('收藏').tap();await button('测试收藏夹').tap();await q('.bw-card').waitFor();
    await q('.bw-account').tap();await button('解除连接').tap();await q('.bw-login .sp-primary').waitFor();
    await q('#shared-back').tap();await q('.bw-empty h3').waitFor();
  }
  await q('.bw-query').fill('https://www.bilibili.com/video/'+bv+'/?p=1');await q('.bw-search button').tap();
  await q('.bw-title').waitFor();
  try{
    if(proxy)await button('通过归汀播放').tap();
    await page.waitForFunction(()=>document.querySelector('.bw-surface video')?.readyState>=1);
    if(proxy)assert.ok(await page.evaluate(()=>window.ranges));
    await q('.bw-surface video').evaluate(async v=>{await v.play();v.pause();v.currentTime=26;});
    await page.waitForFunction(()=>{
      const v=document.querySelector('.bw-surface video');
      return v&&!v.seeking&&v.readyState>=2&&Math.floor(v.currentTime)===26;
    });
    await button('加载字幕').tap();await button('关闭字幕').waitFor();
    assert.equal(await q('.bw-sub').textContent(),'风吹过海面');
    await button('加入片单').tap();await button('移出片单').waitFor();
    await q('.bw-dm').fill('就记在这里');await button('只留弹幕').tap();await q('.bw-said').waitFor();
    assert.equal(calls.length,0);
    await q('.bw-dm').fill('这一秒看到了吗？');await q('.bw-attach input').check();await shot('video');
    await q('.bw-to').tap();await page.locator('.bw-said').filter({hasText:'我也看到了。'}).waitFor();
    assert.equal(calls.length,2);assert.ok(calls[0].tools.some(x=>x.function.name==='guiting_watch'));
    assert.match(JSON.stringify(calls[0].messages),/data:image\/jpeg;base64,/);
    assert.match(JSON.stringify(calls[0].messages),/风吹过海面/);
    const received=JSON.parse(calls[1].messages.at(-1).content);
    if(proxy)assert.ok(await page.evaluate(()=>window.ranges>=2));
    assert.equal(received.seconds,26);assert.equal(received.lines.length,1);
    assert.doesNotMatch(JSON.stringify(calls[1].messages),/就记在这里/);
    assert.equal(await q('#message-input').inputValue(),'原来没发的草稿');
    await shot('reply');
    await q('#shared-back').tap();await q('.bw-card').waitFor();await shot('shelf');
    await page.setViewportSize({width:320,height:650});
    await page.evaluate(()=>document.documentElement.dataset.relicTheme='hannibal');
    await q('.bw-query').fill('BV1234Fail88');await q('.bw-search button').tap();
    await q('.bw-external').waitFor();assert.equal(await q('.bw-attach input').isDisabled(),true);
    assert.equal(await q('iframe').count(),0);await shot('manual');
    await q('.bw-mark').fill('01:07');await q('.bw-dm').fill('手动标记');await button('只留弹幕').tap();
    await q('.bw-time').waitFor();assert.equal(await q('.bw-time').textContent(),'01:07');
    assert.equal(calls.length,2);
    if(proxy)assert.equal(await page.evaluate(async()=>{
      for(const name of await caches.keys())for(const req of await (await caches.open(name)).keys()){
        if(/watch-stream|app\/watch|bilivideo/.test(req.url))return true;
      }
      return false;
    }),false);
    await page.evaluate(()=>window.dispatchEvent(new Event('guiting:privacy-change')));
    assert.equal(await q('#shared-pages').isVisible(),false);assert.equal(await q('#shared-content').textContent(),'');
    assert.deepEqual(errors,[]);assert.deepEqual(blocked,[]);
  }catch(e){
    console.log(engine.name(),errors,blocked,calls.length,await q('#shared-pages').innerText());
    throw e;
  }
});
