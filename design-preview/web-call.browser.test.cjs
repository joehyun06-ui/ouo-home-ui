/* Replace only the call adapter, speech service and mic. Real dialog, audio graph and buttons. */
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {chromium,webkit}=require('playwright');
const {createPreview}=require('../scripts/provider-settings-preview.cjs');
const {chooseChatTool}=require('./chat-controls.browser.cjs');
const path=require('node:path');

async function callPage(t,variant='browser',engine=chromium){
  const server=createPreview({fixture:false,transform:(p,html)=>['/design-preview/','/design-preview/index.html'].includes(p)?
    html.toString().replace('<script src="web-call.js" defer></script>',''):html});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const origin='http://127.0.0.1:'+server.address().port;
  const browser=await engine.launch({headless:true});
  t.after(async()=>{await browser.close();server.closeAllConnections();server.close();});
  const context=await browser.newContext({viewport:{width:390,height:812},deviceScaleFactor:2,hasTouch:true,isMobile:true,serviceWorkers:'block'});
  await context.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
  const page=await context.newPage();page.setDefaultTimeout(variant==='scene'?10000:5000);
  page.setDefaultNavigationTimeout(35000);
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.goto(origin+'/design-preview/?page=chat');
  await page.addScriptTag({url:origin+'/design-preview/web-call.js'});
  await page.evaluate(variant=>{
    window.mics=0;
    window.SpeechRecognition=class{
      start(){window.mics++;window.fakeMic=this;}
      abort(){window.mics--;window.fakeMic=null;}
    };
    window.say=text=>{
      const row=[{transcript:text}];row.isFinal=true;
      fakeMic.results??=[];
      fakeMic.results.push(row);
      fakeMic.onspeechstart?.();fakeMic.onresult?.({resultIndex:fakeMic.results.length-1,results:fakeMic.results});
    };
    let sid='test',next=5,entries=variant==='mail'?[
      {mid:2,stamp:Math.floor(Date.now()/1000)-480,left:0,text:'只是有点想你了。忙完再回我。',attempted:false,saved:false},
      {mid:1,stamp:Math.floor(Date.now()/1000)-3660,left:0,text:'下雨了，出门记得带伞。',attempted:true,saved:false}
    ]:[],channels={};
    const sent=[],actions=[],history=[];
    const view=()=>({loaded:true,canSend:true,messages:history});
    const owner={state:{status:'online'},view,send:async({question,call})=>{
      sent.push({question,cut:call.cut,cue:call.cue,...(call.scene?{scene:call.scene}:{})});
      const id=next++;
      history.push({id:next++,from:'ai',kind:'reply',text:variant==='english'?'Please take your time.':question.includes('写作业')?'好，你安心写。我就在这儿。':question.includes('一遍')?'好，再说给你听。慢慢来，我在呢。':'慢慢来，我在这儿听着。',meta:{
        api_session:sid,source:'codex_generation',provider:'codex',reply_to:String(id),finish_reason:'completed'}});
      return {id};
    }};
    const transport={request:async(p,req)=>{
      if(p.endsWith('/transcribe')){
        const blob=req.body.get('audio');
        actions.push({action:'transcribe',sid:req.body.get('session_id'),size:blob.size,type:blob.type});
        return new Response(JSON.stringify({ok:true,text:'转写完成，请帮我确认。'}));
      }
      const b=JSON.parse(req.body);actions.push(b);
      if(b.action==='sound'){
        if(window.holdDecision)await new Promise(resolve=>window.releaseDecision=resolve);
        return Response.json({ok:true,session_id:sid,pending:false,command:window.proposal||null});
      }
      if(b.action==='end')window.hangupKeepalive=req.keepalive;
      if(variant==='orphan'&&b.action==='start'&&actions.filter(x=>x.action==='start').length===1)
        return Response.json({error:'busy'},{status:409});
      if(variant==='orphan'&&b.action==='info'&&actions.some(x=>x.action==='start')&&!actions.some(x=>x.action==='release'))
        return Response.json({ok:true,session_id:sid,voice:true,entries:[],ongoing:{ticket:'a'.repeat(64),same_session:true,remaining:81}});
      if(variant==='countdown'&&b.action==='info'&&actions.length===1)
        return Response.json({ok:true,session_id:sid,voice:true,entries:[],ongoing:{ticket:'b'.repeat(64),same_session:false,remaining:1}});
      if(variant==='expired'&&b.action==='ping')return Response.json({error:'expired'},{status:409});
      if(b.action==='speak'||b.action==='voicemail'){
        if(variant.startsWith('lookahead')&&b.part===1){
          if(variant==='lookahead-slow'){
            req.signal.addEventListener('abort',()=>{window.requestCancelled=true;});
            // Even a non-cooperative transport can deliver a reply after teardown.
            await new Promise(resolve=>{window.finishNext=resolve;});
          }
          window.nextReady=true;
        }
        if(variant==='fail')return new Response('{}',{status:502});
        if(variant==='denied')return Response.json({error:'tts_denied'},{status:403});
        if(b.action==='voicemail')entries[0].saved=entries[0].attempted=true;
        if(window.testMP3)return new Response(window.testMP3,{headers:{
          'Content-Type':'audio/mpeg','X-GT-Remaining':(variant==='segments'||variant.startsWith('lookahead'))&&b.part<2?'1':'0'}});
        const seconds=variant.startsWith('lookahead')?8:['segments','mail'].includes(variant)?.23:4;
        const clip=GuitingCallAudio.wave([new Float32Array(16000*seconds)],16000);
        return new Response(await clip.arrayBuffer(),{headers:{'Content-Type':'audio/mpeg','X-GT-Remaining':(variant==='segments'||variant.startsWith('lookahead'))&&b.part<2?'1':'0'}});
      }
      return new Response(JSON.stringify({ok:true,voice:variant!=='silent'||b.action!=='info',session_id:sid,entries,incoming:entries.length>0}));
    }};
    const controller=GuitingWebCall.install({connection:()=>({sid,provider:'codex',owner,transport})});
    window.fixture={sent,actions,controller,view,history,channels,
      switch(){sid='other';controller.sync(view());},
      incoming(){
        const msg={id:3,kind:'reply',from:'ai',text:'忙完了吗？想听听你的声音。',meta:{source:'autonomous_wake',autonomous:true}};
        entries=[{mid:3,text:msg.text,left:42}];history.push(msg);controller.sync(view());
      }};
    document.documentElement.dataset.relicTheme='clean';
  },variant);
  const snap=async name=>{if(process.env.GUITING_CALL_QA)await page.screenshot({path:path.join(process.env.GUITING_CALL_QA,'wc-'+name+'.png')});};
  const $=s=>page.locator(s);
  const go=async()=>{
    await chooseChatTool(page,'#web-call-tool');await $('#wc-dial:enabled').waitFor();
    await $('#wc-dial').tap();await $('#wc-hang').waitFor();
  };
  const type=async s=>{await $('#wc-input').fill(s);await $('#wc-send').tap();};
  const say=s=>page.evaluate(x=>window.say(x),s);
  return {page,$,snap,go,type,say,errors};
}
test('A dropped hangup never triggers an automatic redial or a second microphone',async t=>{
  const {page,$,errors}=await callPage(t,'orphan');
  await chooseChatTool(page,'#web-call-tool');await $('#wc-dial:enabled').tap();
  await $('#wc-release:enabled').waitFor();
  assert.equal(await $('#wc-dial').isEnabled(),false);
  assert.match(await $('#wc-remaining').innerText(),/秒后自动结束/);
  assert.equal(await page.evaluate(()=>mics),0);
  await $('#wc-release').tap();await $('#wc-dial:enabled').waitFor();
  assert.equal(await page.evaluate(()=>mics),0);
  assert.deepEqual(await page.evaluate(()=>fixture.actions.map(a=>a.action)),['info','start','info','release']);
  await $('#wc-dial').tap();await $('#wc-hang').waitFor();
  assert.equal(await page.evaluate(()=>mics),1);
  await page.evaluate(()=>window.dispatchEvent(new Event('pagehide')));
  assert.equal(await page.evaluate(()=>hangupKeepalive),true);
  assert.equal(await page.evaluate(()=>mics),0);
  assert.deepEqual(await page.evaluate(()=>fixture.sent),[]);
  assert.deepEqual(errors,[]);
});
test('An abandoned call expires on the open dial sheet without any mutating request',async t=>{
  const {page,$,errors}=await callPage(t,'countdown');
  await chooseChatTool(page,'#web-call-tool');await $('#wc-release').waitFor();
  assert.match(await $('#wc-occupied').innerText(),/另一个对话/);
  await $('#wc-dial:enabled').waitFor();
  assert.equal(await $('#wc-release').isVisible(),false);
  assert.deepEqual(await page.evaluate(()=>fixture.actions.map(a=>a.action)),['info','info']);
  assert.equal(await page.evaluate(()=>mics),0);assert.deepEqual(errors,[]);
});
test('Returning to an expired call goes back to setup without turning on the mic',async t=>{
  const {page,$,go,errors}=await callPage(t,'expired');
  await go();
  await page.evaluate(()=>window.dispatchEvent(new Event('offline')));
  await $('#wc-resume').tap();await page.getByRole('button',{name:'返回拨号'}).tap();
  await $('#wc-dial:enabled').waitFor();
  assert.equal(await page.evaluate(()=>mics),0);
  assert.equal(await page.evaluate(()=>fixture.actions.filter(a=>a.action==='start').length),1);
  assert.deepEqual(errors,[]);
});
test('Incoming opt-in · no mic or TTS before answer; a declined call stays silent',async t=>{
  const {page,$,snap,errors}=await callPage(t);
  await page.evaluate(()=>fixture.incoming());
  await $('#wc-decline').waitFor();await snap('ring');
  assert.equal(await $('#wc-wave i').count(),23);
  await page.setViewportSize({width:320,height:568});
  for(const button of ['#wc-dial','#wc-decline']){
    const box=await $(button).boundingBox();
    assert.ok(box.y+box.height<=568,JSON.stringify(box));
  }
  assert.equal(await page.evaluate(()=>mics),0);
  await $('#wc-decline').tap();
  await $('#call-dialog').waitFor({state:'hidden'});
  assert.deepEqual(await page.evaluate(()=>fixture.actions.map(d=>d.action)),['info','decline']);
  assert.deepEqual(errors,[]);
});
test('Accept · short acknowledgment resumes sound, stop interrupts, cleanup on switch',async t=>{
  const {page,$,snap,say,errors}=await callPage(t);
  await page.evaluate(()=>fixture.incoming());await $('#wc-dial:enabled').tap();
  await page.getByText('晏川在说话',{exact:true}).waitFor();
  await say('嗯嗯');await $('#wc-stop').waitFor();
  assert.equal(await page.evaluate(()=>fixture.sent.length),0);
  await say('停一下');await $('#wc-stop').waitFor({state:'hidden'});
  await say('刚刚那句，我还想再听一遍。');
  await snap('correction');
  await page.waitForFunction(()=>fixture.sent.length===1);
  assert.equal(await page.evaluate(()=>fixture.sent[0].cut),true);
  await page.getByText('晏川在说话',{exact:true}).waitFor();
  await snap('conversation');
  await page.evaluate(()=>document.documentElement.dataset.relicTheme='hannibal');await snap('night');
  await page.evaluate(()=>fixture.switch());await $('#call-dialog').waitFor({state:'hidden'});
  assert.equal(await page.evaluate(()=>mics),0);
  assert.equal(await page.evaluate(()=>fixture.actions.filter(a=>a.action==='end').length),1);
  assert.deepEqual(errors,[]);
});
test('Playback uses canonical reply IDs, orders segments once, handles quiet and mute',async t=>{
  const {page,$,go,type,snap,errors}=await callPage(t,'segments');
  await go();await type('一会儿陪我写作业，好吗？');
  await page.waitForFunction(()=>fixture.actions.filter(a=>a.action==='speak').length===3);
  await $('#wc-stop').waitFor({state:'hidden'});
  const actions=await page.evaluate(()=>fixture.actions.filter(a=>a.action==='speak'));
  assert.deepEqual(actions.map(a=>[a.mid,a.part]),[[6,0],[6,1],[6,2]]);
  assert.ok(actions.every(a=>!('text' in a)));
  await $('#wc-mute').click();assert.equal(await page.evaluate(()=>mics),0);
  await $('#wc-mute').click();await $('#wc-quiet').click();await snap('study');
  assert.equal(await page.evaluate(()=>mics),0);
  await $('#wc-quiet').click();assert.equal(await page.evaluate(()=>mics),1);
  await $('#wc-hang').click();assert.equal(await page.evaluate(()=>mics),0);
  assert.deepEqual(errors,[]);
});
test('Failed synthesis leaves captions and does not retry or switch voices',async t=>{
  const {page,$,go,type,errors}=await callPage(t,'fail');
  await go();await type('在吗');
  await page.getByText('语音未能播放，已保留字幕。不会自动重试。',{exact:true}).waitFor();
  await page.evaluate(()=>{for(let i=0;i<6;i++)fixture.controller.sync(fixture.view());});
  assert.equal(await page.evaluate(()=>fixture.actions.filter(a=>a.action==='speak').length),1);
  assert.match(await $('#wc-captions').innerText(),/慢慢来/);
  assert.equal(await $('#wc-captions .vt-toggle').count(),0);
  await $('#wc-hang').tap();assert.deepEqual(errors,[]);
});
async function useMP3(page){
  const clip=require('node:fs').readFileSync(path.join(__dirname,'../send.mp3'));
  await page.evaluate(bytes=>{
    window.testMP3=Uint8Array.from(atob(bytes),c=>c.charCodeAt(0));
    window.mediaStarts=0;
    const Context=window.AudioContext,AudioElement=window.Audio;
    window.AudioContext=class extends Context{
      constructor(){super();window.outputContext=this;}
    };
    window.Audio=function(){
      const el=window.localPlayer=new AudioElement();
      el.addEventListener('playing',()=>window.mediaStarts++);
      return el;
    };
  },clip.toString('base64'));
}
test('An interrupted reply can play the received MP3 without another request',async t=>{
  const {page,$,go,type,errors}=await callPage(t,'english');
  await useMP3(page);
  await go();await type('Hello');
  await page.getByText('晏川在说话',{exact:true}).waitFor();
  await page.evaluate(()=>outputContext.suspend());
  await $('#wc-play:visible').waitFor();
  assert.match(await $('#wc-state').innerText(),/暂停/);
  await $('#wc-captions .vt-toggle').tap();
  await $('#wc-captions .vt-confirm').waitFor();
  await $('#wc-play').tap();
  await page.waitForFunction(()=>window.localPlayer?.currentTime>0);
  await page.getByRole('button',{name:'重听原声'}).waitFor();
  await $('#wc-play').tap();
  await page.waitForFunction(()=>mediaStarts===2);
  await $('#wc-hang').tap();
  assert.equal(await page.evaluate(()=>fixture.actions.filter(x=>x.action==='speak').length),1);
  assert.ok(await page.evaluate(()=>localPlayer.paused&&!localPlayer.hasAttribute('src')));
  assert.deepEqual(errors,[]);
});
test('Replay of a multipart reply stays local and is cleared on privacy changes',async t=>{
  const {page,$,go,type,errors}=await callPage(t,'segments');
  await useMP3(page);
  await go();await type('Hello');
  await page.getByRole('button',{name:'重听原声'}).tap({timeout:10000});
  await page.waitForFunction(()=>mediaStarts===3,undefined,{timeout:10000});
  await page.evaluate(()=>window.dispatchEvent(new Event('guiting:privacy-change')));
  await $('#call-dialog').waitFor({state:'hidden'});
  assert.deepEqual(await page.evaluate(()=>fixture.actions.filter(x=>x.action==='speak').map(x=>x.part)),[0,1,2]);
  assert.ok(await page.evaluate(()=>localPlayer.paused&&!localPlayer.hasAttribute('src')));
  assert.deepEqual(errors,[]);
});
test('A denied request keeps captions and shows no replay or automatic retry',async t=>{
  const {page,$,go,type,errors}=await callPage(t,'denied');
  await go();await type('Hello');
  await page.getByText(/语音服务拒绝了合成/).waitFor();
  assert.equal(await $('#wc-play').isVisible(),false);
  assert.equal(await page.evaluate(()=>fixture.actions.filter(a=>a.action==='speak').length),1);
  assert.match(await $('#wc-captions').innerText(),/慢慢来/);
  await $('#wc-hang').tap();assert.deepEqual(errors,[]);
});
test('Caption translation asks before download and rejects broken assets without replaying',async t=>{
  const {page,$,go,type,errors}=await callPage(t,'english');
  const downloads=[];
  await page.route('**/vendor/en-zh/**',route=>{
    const req=route.request();
    downloads.push([req.method(),new URL(req.url()).pathname,req.postData()]);
    return route.fulfill({status:200,body:'truncated'});
  });
  await go();await type('Hello');
  const reply=$('#wc-captions p[data-side="ai"]'),toggle=reply.locator('.vt-toggle');
  await toggle.waitFor();
  assert.equal(await $('#wc-captions .vt-toggle').count(),1);
  await toggle.tap();
  await reply.getByRole('button',{name:'下载并翻译'}).waitFor();
  assert.deepEqual(downloads,[]);
  await toggle.tap();
  assert.equal(await reply.locator('.vt-panel').isVisible(),false);
  await toggle.tap();await reply.getByRole('button',{name:'下载并翻译'}).tap();
  await reply.getByText(/校验失败/).waitFor();
  assert.equal(downloads.length,1);
  assert.equal(downloads[0][0],'GET');
  assert.match(downloads[0][1],/^\/design-preview\/vendor\/en-zh\/[a-f0-9]{64}\.bin$/);
  assert.equal(downloads[0][2],null);
  assert.match(await reply.innerText(),/Please take your time/);
  assert.equal(await page.evaluate(()=>fixture.actions.filter(a=>a.action==='speak').length),1);
  assert.equal(await page.evaluate(()=>fixture.sent.length),1);
  await $('#wc-hang').tap();assert.equal(await $('#wc-captions').textContent(),'');
  assert.deepEqual(errors,[]);
});
test('No clipping at compact, standard and wide widths; app never opens the mic on preview',async t=>{
  const {page,$,snap,errors}=await callPage(t);
  await chooseChatTool(page,'#web-call-tool');await $('#wc-dial:enabled').waitFor();
  await snap('entry');
  for(const [width,height] of [[320,568],[430,932],[1200,820]]){
    await page.setViewportSize({width,height});
    assert.equal(await $('#call-dialog').evaluate(e=>e.scrollWidth<=e.clientWidth+1),true);
    await $('#wc-dial').scrollIntoViewIfNeeded();
    assert.equal(await page.evaluate(()=>mics),0);
  }
  await $('#wc-close').click();
  assert.deepEqual(errors,[]);
});
test('Microphone graph · optional Scribe only, one bounded mono clip, mic released on hangup',async t=>{
  const {page,$,errors}=await callPage(t);
  await page.evaluate(()=>{
    window.streamRequests=0;
    navigator.mediaDevices.getUserMedia=async()=>{
      window.streamRequests++;
      const ctx=window.fakeContext=new AudioContext(),dest=window.fakeDest=ctx.createMediaStreamDestination();
      await ctx.resume();
      return dest.stream;
    };
    const RealNode=window.AudioWorkletNode;
    window.AudioWorkletNode=class extends RealNode {
      constructor(...args){super(...args);window.processorStarted=args[1];}
    };
  });
  await chooseChatTool(page,'#web-call-tool');await $('#wc-dial:enabled').waitFor();
  await $('#wc-source').selectOption('scribe');
  assert.equal(await page.evaluate(()=>window.streamRequests),0);
  await $('#wc-dial').tap();await $('#wc-hang').waitFor();
  await page.waitForFunction(()=>window.processorStarted==='gt-call-pcm');
  assert.equal(await page.evaluate(()=>mics),0);
  await page.evaluate(()=>{
    const osc=fakeContext.createOscillator();
    osc.frequency.value=240;
    osc.connect(fakeDest);osc.start();osc.stop(fakeContext.currentTime+.45);
  });
  await page.waitForFunction(()=>document.querySelector('#wc-input').value.includes('转写完成'));
  await $('#wc-input').tap();
  const actions=await page.evaluate(()=>fixture.actions);
  assert.equal(actions.find(a=>a.action==='start').scribe,true);
  const clips=actions.filter(a=>a.action==='transcribe');
  assert.equal(clips.length,1);assert.equal(clips[0].sid,'test');assert.equal(clips[0].type,'audio/wav');
  assert.ok(clips[0].size>4000&&clips[0].size<960045);
  await $('#wc-hang').tap();
  assert.equal(await page.evaluate(()=>fakeDest.stream.getAudioTracks()[0].readyState),'ended');
  assert.equal(await page.evaluate(()=>fixture.sent.length),0);
  await page.evaluate(()=>fakeContext.close());
  assert.deepEqual(errors,[]);
});
test('Voice was off before dialing · no unexpected synthesis even if enabled elsewhere',async t=>{
  const {page,$,go,type,errors}=await callPage(t,'silent');
  await go();await type('在吗');
  await $('#wc-captions p[data-side="ai"]').waitFor();
  assert.equal(await page.evaluate(()=>fixture.actions.some(a=>a.action==='speak')),false);
  await $('#wc-hang').tap();assert.deepEqual(errors,[]);
});
test('Voicemail · no automatic charge, text fallback after a failure and replay of the saved clip',async t=>{
  const {page,$,snap,errors}=await callPage(t,'mail');
  await chooseChatTool(page,'#web-call-tool');await $('#wc-dial:enabled').waitFor();
  assert.equal(await $('#wc-missed button').count(),1);
  assert.equal(await page.evaluate(()=>fixture.actions.length),1);
  await $('#wc-missed button').tap();
  await page.getByText('重听留言',{exact:true}).waitFor();
  await $('#wc-dial').scrollIntoViewIfNeeded();await snap('mail');
  assert.equal(await page.evaluate(()=>fixture.actions.filter(a=>a.action==='voicemail').length),1);
  assert.equal(await page.evaluate(()=>mics),0);
  await $('#wc-close').tap();assert.deepEqual(errors,[]);
});
test('Whisper · applies to next turn only while selected, never regenerates audio on toggle',async t=>{
  const {page,$,go,type,errors}=await callPage(t);
  await go();
  await $('#wc-whisper').tap();
  assert.equal(await $('#wc-whisper').getAttribute('aria-pressed'),'true');
  await type('我在图书馆。');
  await page.getByText('晏川在说话',{exact:true}).waitFor();
  await $('#wc-whisper').tap();
  assert.equal(await page.evaluate(()=>fixture.actions.filter(a=>a.action==='speak').length),1);
  await $('#wc-stop').tap();await type('现在到家了。');
  await page.getByText('晏川在说话',{exact:true}).waitFor();
  assert.deepEqual(await page.evaluate(()=>fixture.sent.map(s=>s.cue)),['whisper','typed']);
  await $('#wc-hang').tap();await go();
  assert.equal(await $('#wc-whisper').getAttribute('aria-pressed'),'false');
  await $('#wc-hang').tap();assert.deepEqual(errors,[]);
});

for(const [action,variant] of [['stop','lookahead-slow'],['hang','lookahead-slow'],['stop','lookahead-ready']]){
  test('One clip ahead during speech, no late audio after '+action+' / '+variant,async t=>{
    const {page,$,go,type,errors}=await callPage(t,variant);
    await go();
    await page.evaluate(()=>{
      const start=AudioBufferSourceNode.prototype.start;
      window.starts=0;
      AudioBufferSourceNode.prototype.start=function(...args){window.starts++;return start.apply(this,args);};
    });
    await type('请继续说。');
    await page.waitForFunction(()=>window.finishNext||window.nextReady);
    await page.waitForTimeout(160);
    const parts=()=>page.evaluate(()=>fixture.actions.filter(x=>x.action==='speak').map(x=>x.part));
    assert.equal(await $('#wc-state').textContent(),'晏川在说话');
    assert.deepEqual(await parts(),[0,1]);
    await $('#wc-'+action).click();
    if(variant==='lookahead-slow'){
      assert.equal(await page.evaluate(()=>window.requestCancelled),true);
      await page.evaluate(()=>window.finishNext());
      await page.waitForFunction(()=>window.nextReady);
    }
    await page.waitForTimeout(200);
    assert.deepEqual(await parts(),[0,1]);
    assert.equal(await page.evaluate(()=>window.starts),1);
    if(action==='stop')await $('#wc-hang').tap();
    assert.deepEqual(errors,[]);
  });
}

for(const engine of [chromium,webkit])test('Soundscape · manual mix, quiet, timer and hangup · '+engine.name(),async t=>{
  const {page,$,go,snap,errors}=await callPage(t,'scene',engine);
  await go();await $('#wc-scene').tap();
  assert.equal(await $('#ws-auto').isChecked(),false);
  await $('#ws-main').tap();
  await $('#ws-beds [value=rain]').tap();
  await snap('opening-'+engine.name());
  await page.waitForFunction(()=>document.querySelector('#ws-now').textContent==='窗边微光  /  窗雨');
  await $('#ws-timer').selectOption('20');
  await snap('scene-'+engine.name());
  for(const [width,height] of [[320,568],[390,812]]){
    await page.setViewportSize({width,height});
    assert.ok(await $('#wc-landscape').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    assert.ok(await $('#wc-hang').evaluate(el=>el.getBoundingClientRect().bottom<=innerHeight+1));
  }
  await $('#ws-back').tap();await $('#wc-quiet').tap();
  await snap('strip-'+engine.name());
  assert.equal(await page.evaluate(()=>mics),0);
  assert.match(await $('#ws-info').textContent(),/^窗边微光 +\/ +窗雨$/);
  await $('#ws-toggle').tap();assert.equal(await $('#ws-toggle').textContent(),'继续');
  await $('#ws-toggle').tap();await $('#ws-info').tap();
  await page.waitForFunction(()=>document.querySelector('#ws-now').textContent==='窗边微光  /  窗雨');
  await $('#ws-auto').check();
  await $('#ws-timer').selectOption('1');
  await page.evaluate(()=>{
    const now=performance.now.bind(performance);
    Object.defineProperty(performance,'now',{value:()=>now()+60500});
  });
  await page.waitForFunction(()=>document.querySelector('#ws-timer').value==='0');
  assert.equal(await $('#ws-main').textContent(),'播放');
  assert.equal(await $('#ws-bed').isDisabled(),true);
  assert.equal(await $('#ws-auto').isChecked(),false);
  await $('#wc-hang').tap();
  assert.equal(await page.evaluate(()=>fixture.actions.some(a=>a.action==='sound')),false);
  assert.deepEqual(errors,[]);
});

test('Soundscape · opt in, duck for both speakers, interrupt only speech and keep manual priority',async t=>{
  const {page,$,go,type,say,errors}=await callPage(t,'scene');
  await go();
  await page.evaluate(()=>{
    window.proposal={main:['piano'],bed:'rain',minutes:15};
    window.ramps=[];
    const proto=AudioParam.prototype,start=proto.setTargetAtTime;
    proto.setTargetAtTime=function(...args){ramps.push(Math.round(args[0]*1000));return start.apply(this,args);};
  });
  await type('说句话。');
  await page.getByText('晏川在说话',{exact:true}).waitFor();
  assert.equal(await page.evaluate(()=>fixture.sent[0].scene),undefined);
  assert.equal(await page.evaluate(()=>fixture.actions.some(a=>a.action==='sound')),false);
  await say('停一下');
  await $('#wc-scene').tap();await $('#ws-auto').check();await $('#ws-back').tap();
  await type('帮我挑个音景。');
  await page.waitForFunction(()=>ramps.includes(135)&&ramps.includes(210));
  assert.equal(await page.evaluate(()=>fixture.sent[1].scene.main.state),'stopped');
  assert.equal(await page.evaluate(()=>fixture.actions.find(a=>a.action==='sound').mid),8);
  await say('停一下');
  await page.waitForFunction(()=>ramps.includes(90)&&ramps.includes(450)&&ramps.includes(350));
  assert.match(await $('#ws-info').textContent(),/窗边微光.*窗雨/);
  await say('停雨声');assert.equal(await $('#ws-info').textContent(),'窗边微光');
  await page.evaluate(()=>{window.holdDecision=true;window.proposal={bed:'wind'};});
  await type('好。');await page.waitForFunction(()=>window.releaseDecision);
  const report=await page.evaluate(()=>fixture.sent[2].scene);
  assert.equal(report.main.state,'playing');assert.equal(report.bed.state,'stopped');
  assert.ok(report.remaining>840&&report.remaining<=900);
  await $('#ws-stop').tap();await page.evaluate(()=>window.releaseDecision());
  await page.waitForTimeout(250);
  assert.equal(await $('#ws-strip').isVisible(),false);
  await $('#wc-hang').tap();await go();await $('#wc-scene').tap();
  assert.equal(await $('#ws-auto').isChecked(),false);
  assert.equal(await $('#ws-main').textContent(),'播放');
  await $('#wc-hang').tap();assert.deepEqual(errors,[]);
});

test('Soundscape · local playlist stays on the phone, disconnect requires a gesture',async t=>{
  const {page,$,go,type,errors}=await callPage(t,'scene');
  await go();await $('#wc-scene').tap();
  const buffer=require('node:fs').readFileSync(path.join(__dirname,'window-light.mp3'));
  await $('#ws-files').setInputFiles(['local-hidden-one','local-hidden-two'].map(s=>({name:s+'.mp3',mimeType:'audio/mpeg',buffer})));
  assert.equal(await $('#ws-track option').count(),3);
  await $('#ws-main').tap();
  await page.waitForFunction(()=>document.querySelector('#ws-now').textContent==='local-hidden-one');
  await $('#ws-main').tap();assert.match(await $('#ws-now').textContent(),/已暂停/);
  await $('#ws-main').tap();await $('#ws-next').tap();
  await page.waitForFunction(()=>document.querySelector('#ws-now').textContent==='local-hidden-two');
  await $('#ws-auto').check();await $('#ws-back').tap();
  await type('喜欢这首吗？');await page.waitForFunction(()=>fixture.actions.some(a=>a.action==='sound'));
  const data=await page.evaluate(()=>({sent:fixture.sent,actions:fixture.actions}));
  assert.doesNotMatch(JSON.stringify(data),/local-hidden|blob:|\.mp3/);
  assert.deepEqual(data.sent[0].scene.main,{id:'2',state:'playing'});
  assert.equal(data.sent[0].scene.count,2);
  await page.evaluate(()=>window.dispatchEvent(new Event('offline')));
  await $('#wc-resume').waitFor();assert.equal(await $('#ws-strip').isVisible(),false);
  await $('#wc-resume').tap();await $('#wc-scene:enabled').tap();
  assert.equal(await $('#ws-auto').isChecked(),false);
  assert.match(await $('#ws-now').textContent(),/已暂停/);
  await $('#ws-main').tap();
  await page.waitForFunction(()=>document.querySelector('#ws-now').textContent==='local-hidden-two');
  await page.evaluate(()=>{
    Object.defineProperty(document,'hidden',{configurable:true,value:true});
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await $('#wc-resume').waitFor();
  await $('#ws-files').setInputFiles({name:'local-hidden-return.mp3',mimeType:'audio/mpeg',buffer});
  await page.evaluate(()=>{
    delete document.hidden;
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await $('#wc-resume').tap();await $('#wc-scene:enabled').tap();
  assert.equal(await $('#ws-main').textContent(),'播放');
  assert.match(await $('#ws-track').textContent(),/local-hidden-return/);
  await page.evaluate(()=>window.dispatchEvent(new Event('guiting:privacy-change')));
  await $('#call-dialog').waitFor({state:'hidden'});
  assert.equal(await $('#ws-track option').count(),0);
  assert.doesNotMatch(await $('#wc-landscape').textContent(),/local-hidden/);
  assert.deepEqual(errors,[]);
});
