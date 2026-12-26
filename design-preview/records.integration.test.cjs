/* Real isolated P3, ordinary chat transport and model routing. No microphone or external API. */
const {test}=require('node:test');
const assert=require('node:assert/strict');
const http=require('node:http'),path=require('node:path');
const {spawn}=require('node:child_process');
const {once}=require('node:events');
const readline=require('node:readline');
const {chromium,webkit}=require('playwright');
const {createPreview}=require('../scripts/provider-settings-preview.cjs');
const {chooseChatTool}=require('./chat-controls.browser.cjs');
for(const engine of [chromium,webkit])test('Song gifts · private messages, opt-in and shared playlists · '+engine.name(),{timeout:210000},async()=>{
  const root=process.env.GUITING_BACKEND_ROOT;assert.ok(root,'set GUITING_BACKEND_ROOT');
  let browser,python,lines,stderr='',page;
  const errors=[],traffic=[],models=[];
  const songTitle='Letters from the Quiet Harbor',artist='测试乐团';
  const upstream=http.createServer(async(req,res)=>{
    if(req.url==='/v1/models'){res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify({data:[{id:'integration-model-a'}]}));return;}
    if(req.url!=='/v1/chat/completions'){res.writeHead(404).end();return;}
    const chunks=[];for await(const chunk of req)chunks.push(chunk);
    const body=JSON.parse(Buffer.concat(chunks));
    if(!body.stream){
      res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify({choices:[{message:{role:'assistant',content:'{"extra":[],"why":{}}'},finish_reason:'stop'}]}));return;
    }
    models.push(body);res.writeHead(200,{'Content-Type':'text/event-stream'});
    const token=JSON.stringify(body.messages).replaceAll(String.fromCharCode(92),'').match(/"gt_song":"([0-9a-f]+)"/)?.[1];
    const extra=token?['\n<gt-s','ong>'+JSON.stringify({gt_song:token,title:songTitle,artist,note:'听着这首慢慢走，路灯刚刚亮起来。'})+'</gt-song>']:[];
    const reply=token?['我给你选了一首歌，留给你慢慢走回家的这段路。','路灯亮起来的时候，可以一起听。']:['我在，','你接着说。'];
    if(token&&models.length===3)reply.splice(1,0,'|||');
    for(const content of [...reply,...extra])res.write('data: '+JSON.stringify({choices:[{index:0,delta:{content},finish_reason:null}]})+'\n\n');
    res.end('data: {"choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n');
  });
  const server=createPreview({fixture:false});
  try{
    for(const s of [server,upstream])await new Promise(r=>s.listen(0,'127.0.0.1',r));
    const origin='http://127.0.0.1:'+server.address().port;
    python=spawn(process.env.TEST_PYTHON||'python3',[path.join(__dirname,'../tests/real-backend-preview.py'),root,origin,'http://127.0.0.1:'+upstream.address().port+'/v1','--seed-codex-delete'],{stdio:['ignore','pipe','pipe']});
    python.stderr.on('data',chunk=>{stderr=(stderr+chunk).slice(-3000);});lines=readline.createInterface({input:python.stdout});
    const {relay,codexSession}=await Promise.race([once(lines,'line').then(([line])=>JSON.parse(line)),once(python,'exit').then(()=>{throw Error(stderr);})]);
    browser=await engine.launch({headless:true});
    const ctx=await browser.newContext({viewport:{width:390,height:812},isMobile:true,hasTouch:true,serviceWorkers:'block'});
    await ctx.route('**/*',r=>[origin,relay].includes(new URL(r.request().url()).origin)?r.continue():r.abort());
    await ctx.addInitScript(apiBase=>{
      window.GUITING_CONFIG={apiBase};
    },relay);
    page=await ctx.newPage();page.setDefaultTimeout(24000);page.setDefaultNavigationTimeout(48000);
    page.on('pageerror',err=>errors.push(err.message));
    page.on('response',r=>{if(r.url().includes('/app/records')&&r.status()>=400)errors.push(r.status());});
    page.on('request',r=>{if(r.method()==='POST'&&/\/app\/(records|send)(\/.*)?$/.test(r.url()))traffic.push(r.postDataJSON());});
    const $=s=>page.locator(s);
    const snap=async name=>{
      if(!['cards','playing','narrow'].includes(name)){
        assert.ok(await $('#record-book').evaluate(d=>{
          const rect=d.getBoundingClientRect(),body=d.querySelector('#rec-content');
          return Math.abs(rect.left)<1&&Math.abs(rect.right-innerWidth)<1&&rect.bottom<=innerHeight+1&&body.scrollWidth<=body.clientWidth+1;
        }),name+' fits the mobile viewport');
      }
      if(process.env.GUITING_SONG_QA)await page.screenshot({path:path.join(process.env.GUITING_SONG_QA,engine.name()+'-'+name+'.png')});
    };
    await page.goto(origin+'/design-preview/?page=chat');await chooseChatTool(page,'#model-button');
    await $('#relay-secret').fill('integration-relay-secret');await $('#live-connect').click();
    await page.waitForFunction(()=>!document.querySelector('#connection-dialog').open&&document.querySelector('#live-toolbar').dataset.status==='online');
    await $('#chat-back').click();await $('#page-list [data-new-chat]').click();
    await page.waitForFunction(()=>document.querySelector('#chat-name').textContent==='新的日常');
    await $('#message-input').fill('原来的文字草稿');
    const button=name=>$('#record-book').getByRole('button',{name,exact:true});
    const open=async()=>{await chooseChatTool(page,'#record-tool');await $('#record-book .rec-switch').waitFor();};
    const sw=$('#record-book .rec-switch');
    await open();
    assert.equal(await sw.getAttribute('aria-checked'),'false');
    if(engine===webkit)await page.evaluate(()=>document.documentElement.dataset.relicTheme='clean');
    await snap('empty');
    await button('送一首歌').click();
    await $('#record-book input').nth(0).fill('晚风经过');
    await $('#record-book input').nth(1).fill('试音乐团');
    await $('#record-book textarea').fill('这首歌的名字让我想起昨天的黄昏。');
    await snap('compose');
    await button('送给晏川').click();
    await $('#messages .human .rec-card').waitFor();
    await $('#messages .ai .message-content').getByText('我在，你接着说。').waitFor();
    assert.equal(await $('#message-input').inputValue(),'原来的文字草稿');
    assert.doesNotMatch(JSON.stringify(models[0]),/gt_song/);
    assert.match(JSON.stringify(models[0]),/晚风经过/);
    await open();await button('请晏川选一首').click();
    await $('#messages .ai .rec-card').waitFor();
    assert.match(await $('#messages .ai .rec-card').innerText(),/Letters from the Quiet Harbor/);
    assert.doesNotMatch(await $('#messages').innerText(),/gt[_-]song/);
    assert.equal(await $('#message-input').inputValue(),'原来的文字草稿');
    const card=$('#messages .ai .rec-card');
    const fit=async width=>{
      await page.setViewportSize({width,height:812});
      await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
      const metrics=await card.evaluate(n=>{
        const b=n.closest('.message-body'),box=q=>b.querySelector(q).getBoundingClientRect();
        const rect=n.getBoundingClientRect(),t=box('time'),p=box('.reply-process summary'),a=box('.message-actions');
        const bubble=[...b.querySelectorAll('.bubble')].at(-1).getBoundingClientRect();
        return {gap:rect.top-bubble.bottom,offset:rect.left-bubble.left,
          below:Math.min(t.top,p.top,a.top)-rect.bottom,
          row:Math.abs(t.top+t.height/2-p.top-p.height/2),overflow:rect.right-innerWidth,
          ratio:rect.width/rect.height};
      });
      assert.ok(metrics.gap>=0&&Math.abs(metrics.offset)<2&&metrics.below>=-1&&metrics.overflow<1&&metrics.ratio>2,
        width+' '+JSON.stringify(metrics));
      assert.ok(metrics.row<3,width+' '+JSON.stringify(metrics));
      if(width===320){
        const inline=await $('#messages .ai .message-body').evaluateAll(rows=>rows.length>=2&&rows.every(b=>{
          const summary=b.querySelector('.reply-process summary');
          const prev=summary.textContent,time=b.querySelector('time').getBoundingClientRect();
          summary.textContent='回复过程 · 888 毫秒';
          const rect=summary.getBoundingClientRect();
          summary.textContent=prev;
          return Math.abs(time.top+time.height/2-rect.top-rect.height/2)<3;
        }));
        assert.ok(inline,'the millisecond label stays next to the timestamp');
      }
      assert.ok(await $('#messages .human .rec-card').evaluate(n=>{
        const b=n.closest('.message-body');
        return b.querySelector('time').getBoundingClientRect().top>=n.getBoundingClientRect().bottom-1;
      }));
    };
    await fit(440);await snap('cards');await fit(320);await fit(820);await fit(390);
    assert.equal(await card.getAttribute('data-playback'),'idle');
    assert.match(await card.locator('a').getAttribute('href'),/^https:\/\/music\.163\.com\//);
    const controls=[];
    const playing={song_id:'321',title:songTitle,artist,status:'PLAY',frame:'frame-1',
      duration:180000,ms:60000,lyric:{},can_next:true,ordered:true};
    const room={ok:true,version:1,rev:'room',account:{id:'9',name:'fixture'},phase:'live',issue:'',
      session:traffic.find(t=>t.op==='library').sid,playing};
    const listen=async route=>{
      const req=route.request();
      if(req.method()==='OPTIONS')return route.continue();
      if(req.method()==='POST'){
        const body=req.postDataJSON();controls.push(body);
        playing.status=body.op==='pause'?'PAUSE':'PLAY';
      }
      return route.fulfill({headers:{'Access-Control-Allow-Origin':origin},json:room});
    };
    await page.route('**/app/listening',listen);
    await chooseChatTool(page,'#listen-tool');
    await $('#ls-player').waitFor();await $('#listen-close').click();
    await $('#ls-bar').waitFor();
    await $('#messages .rec-card[data-playback="playing"]').waitFor();
    await page.waitForFunction(()=>parseFloat(document.querySelector('.ai .rec-progress>span').style.width)>32);
    assert.equal(await $('#messages .human .rec-card').getAttribute('data-playback'),'idle');
    assert.ok(await $('#ls-bar').evaluate(e=>e.getBoundingClientRect().bottom<=document.querySelector('.composer-area').getBoundingClientRect().top+1&&
      e.getBoundingClientRect().top>=document.querySelector('#message-scroll').getBoundingClientRect().bottom-1));
    assert.equal(await $('#ls-bar-name').textContent(),songTitle);
    assert.deepEqual(controls,[]);
    await fit(320);await snap('narrow');
    await fit(440);await snap('playing');
    await card.locator('.rec-toggle').click();
    await $('#messages .rec-card[data-playback="paused"]').waitFor();
    await $('#ls-quick[aria-label="继续一起听"]').click();
    await $('#messages .rec-card[data-playback="playing"]').waitFor();
    assert.deepEqual(controls,['pause','resume'].map(op=>({op,rev:'room',frame:'frame-1'})));
    playing.artist='另一位';playing.frame='frame-2';
    await $('#ls-current').click();
    await $('#ls-artist').filter({hasText:'另一位'}).waitFor();
    assert.equal(await card.getAttribute('data-playback'),'idle');
    assert.equal(await card.locator('.rec-progress>span').evaluate(n=>parseFloat(n.style.width)),0);
    Object.assign(room,{phase:'idle',session:'',playing:null});
    await $('#listen-refresh').click();await $('#ls-bar').waitFor({state:'hidden'});
    await $('#listen-close').click();await page.unroute('**/app/listening',listen);
    await fit(390);
    await card.click();
    await button('加入歌单').waitFor();await snap('detail');
    assert.match(await $('#record-book blockquote').innerText(),/路灯刚刚亮起来/);
    const url=new URL(await $('#record-book a').getAttribute('href'));
    assert.equal(url.hostname,'music.163.com');
    assert.doesNotMatch(decodeURIComponent(url.href),/路灯/);
    await button('加入歌单').click();await button('＋ 新建歌单').click();
    await $('#record-book input').fill('回家路上');
    await button('新建并加入').click();await button('编辑').waitFor();
    await button('＋ 从唱片柜添加').click();await $('#record-book .rec-row').filter({hasText:'晚风经过'}).click();
    await button('上移《晚风经过》').click();
    await page.waitForFunction(()=>document.querySelector('#record-book .rec-row')?.textContent.includes('晚风经过')&&document.querySelector('#rec-title').textContent==='专属歌单');
    await snap('playlist');
    await $('#rec-back').click();
    assert.equal(await sw.getAttribute('aria-checked'),'false');
    await sw.click();await $('#record-book .rec-switch[aria-checked=true]').waitFor();
    await snap('shelf');
    await $('#rec-close').click();
    const split=await page.evaluate(async()=>{
      const host=window.GuiTingProviderHost;
      const res=await host.request('/app/nest/chat-choices',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({op:'split',sid:host.sessionId(),rev:0,value:true})});
      return res.ok;
    });
    assert.ok(split);
    await $('#message-input').fill('今天很好。');await $('#send-button').click();
    await page.waitForFunction(()=>document.querySelectorAll('#messages .ai .rec-card').length===2);
    assert.match(JSON.stringify(models.at(-1)),/gt_song/);
    assert.ok(await card.last().evaluate(n=>{
      const body=n.closest('.message-body'),stack=body.querySelector(':scope > .rhythm-stack');
      return stack?.querySelectorAll('.bubble').length===2&&stack.nextElementSibling===n.parentElement&&
        stack.getBoundingClientRect().bottom<=n.getBoundingClientRect().top&&
        n.getBoundingClientRect().bottom<=body.querySelector('time').getBoundingClientRect().top;
    }),'card belongs after every part of a split reply');
    await open();await sw.click();await $('#record-book .rec-switch[aria-checked=false]').waitFor();
    await $('#rec-close').click();
    await page.evaluate(()=>window.GuitingPreview.showPage('desktop'));
    await $('[data-shared-page][data-relic-action="us"]').click();
    await $('#us-records').click();
    await $('#record-book .rec-covers').getByText('回家路上').waitFor();
    assert.equal(await sw.getAttribute('aria-checked'),'false');
    await button('送一首歌').click();
    const lookups=[];
    await page.route('**/app/listening',route=>{
      const req=route.request();
      if(req.method()==='OPTIONS')return route.continue();
      const result={ok:true,rev:'stub',account:{name:'fixture'}};
      if(req.method()==='POST'){
        lookups.push(req.postDataJSON());
        result.results=[{id:'778899',title:'溪边',artist:'试音乐团',album:'散步集'}];
      }
      return route.fulfill({headers:{'Access-Control-Allow-Origin':origin},json:result});
    });
    await $('#record-book input').nth(0).fill('溪边');
    await $('#record-book textarea').fill('给你的那段话。');
    await button('搜网易云').click();
    await $('#record-book .rec-results .rec-row').waitFor();await snap('search');
    await $('#record-book .rec-results .rec-row').click();
    assert.deepEqual(lookups,[{op:'search',rev:'stub',keywords:'溪边'}]);
    await button('送给晏川').click();
    await $('#messages .human .rec-card').filter({hasText:'溪边'}).click();
    await button('加入歌单').waitFor();
    assert.equal(await $('#record-book a').getAttribute('href'),'https://music.163.com/song?id=778899');
    await $('#rec-close').click();
    await $('#chat-back').click();
    await $('#conversation-list [data-session-id="'+codexSession+'"]').click();
    await open();
    assert.equal(await sw.getAttribute('aria-checked'),'false');
    assert.doesNotMatch(await $('#rec-content').innerText(),/晚风经过|Quiet Harbor|回家路上/);
    await page.evaluate(()=>window.dispatchEvent(new Event('guiting:privacy-change')));
    await $('#record-book').waitFor({state:'hidden'});
    assert.equal(await $('#rec-content').innerText(),'');
    assert.equal(traffic.filter(v=>v.song_gift).length,2);
    assert.deepEqual(errors,[]);
  }catch(e){
    if(page&&!page.isClosed()){
      console.log((await page.locator('body').innerText()).slice(-360),errors,traffic.map(t=>t.op||'send').slice(-16),models.length);
      if(process.env.GUITING_SONG_QA)await page.screenshot({path:path.join(process.env.GUITING_SONG_QA,engine.name()+'-failure.png')});
    }
    throw e;
  }finally{
    await browser?.close();if(python&&python.exitCode===null){python.kill('SIGTERM');await once(python,'exit');}
    lines?.close();for(const s of [server,upstream])await new Promise(r=>s.close(r));
  }
});
