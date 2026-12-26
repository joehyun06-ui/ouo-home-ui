/* Two isolated mobile engines. Real offline decoder, bundled measurement data,
 * worker, stereo encoder and controls. No API credentials, TTS or microphone. */
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {chromium,webkit}=require('playwright');
const {createPreview}=require('../scripts/provider-settings-preview.cjs');
const template=html=>{
  const toggle=html.match(/<button [^>]*id="el-immersive"[^>]*>[^<]+<\/button>/)[0];
  return `<!doctype html><html lang="zh" data-relic-theme="clean"><meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <link rel="stylesheet" href="elevenlabs.css"><style>
      body{margin:0;padding:12px;background:#f4f3ef;color:#282522;--gt-card:#fff;--gt-secondary:#555;--gt-link:#442e22;--gt-warning:#8b634a;--gt-font-sans:sans-serif}
      #message-scroll{height:400px;overflow:auto}article{margin-block:18px}#controls{padding-block:20px}
    </style><div id="controls">${toggle}<p id="el-immersive-hint"></p></div>
    <div id="app-shell" data-page="chat"><div id="message-scroll"><div id="messages"></div></div></div>
    ${['voice-translate.js','voice-space.js','voice-reply.js','call-audio.js'].map(name=>'<script src="'+name+'" defer></script>').join('')}</html>`;
};
for(const engine of [chromium,webkit])test('Private headphone notes, local A/B, continuity and cleanup / '+engine.name(),{timeout:60000},async t=>{
  const server=createPreview({fixture:false,transform:(p,b)=>p==='/design-preview/'?template(b.toString()):b});
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const origin='http://127.0.0.1:'+server.address().port;
  const browser=await engine.launch();
  t.after(async()=>{await browser.close();server.closeAllConnections();server.close();});
  const page=await browser.newPage({viewport:{width:320,height:688},isMobile:true,hasTouch:true,serviceWorkers:'block'});
  const errors=[],outside=[];
  page.setDefaultTimeout(9500);
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',r=>{
    if(new URL(r.request().url()).origin===origin)return r.continue();
    outside.push(r.request().url());return r.abort();
  });
  await page.goto(origin+'/design-preview/');
  const toggle=page.locator('#el-immersive');
  assert.equal(await toggle.getAttribute('aria-checked'),'false');
  await toggle.tap();await page.reload();
  assert.equal(await toggle.getAttribute('aria-checked'),'true');
  await page.evaluate(async()=>{
    const sample=GuitingCallAudio.wave([Float32Array.from({length:24000},(_,i)=>Math.sin(i*.19)*.08+Math.sin(i*.43)*.03)],16000);
    const encoded=await sample.arrayBuffer();
    window.calls=[];window.plans=[];window.streams=new Map();window.actions=[];window.jobs=0;
    window.GuiTingProviderHost={
      authenticated:()=>true,sessionId:()=>'s1',
      request:async(endpoint,{body})=>{
        const input=JSON.parse(body);
        if(endpoint!=='/app/elevenlabs/voice'||!['status','play'].includes(input.action))throw Error('Unexpected request');
        calls.push(input.action);
        const scene=input.message_id===1?{kind:'sleep',side:'left'}:input.message_id===2?{kind:'close',side:'auto'}:null;
        if(input.action==='status')return Response.json({ok:true,status:'ready',seconds:2,scene});
        return new Response(encoded,{headers:{'Content-Type':'audio/mpeg'}});
      }
    };
    const base=URL.createObjectURL.bind(URL),clear=URL.revokeObjectURL.bind(URL);
    URL.createObjectURL=b=>{const u=base(b);streams.set(u,b);return u;};
    URL.revokeObjectURL=u=>{streams.delete(u);clear(u);};
    const WorkerClass=Worker;
    window.Worker=class extends WorkerClass{
      constructor(...args){super(...args);jobs++;}
      postMessage(m,transfer){
        if(!m.samples||Object.keys(m).sort().join()!=='plan,samples')throw Error('Invalid worker input');
        plans.push(m.plan);
        if(!window.deferWorker)super.postMessage(m,transfer);
      }
      terminate(){jobs--;super.terminate();}
    };
    window.Audio=class{
      paused=true;ended=false;currentTime=0;duration=1.5;
      constructor(){window.live=this;}
      set src(v){this.url=v;queueMicrotask(()=>this.onloadedmetadata?.());}
      get src(){return this.url;}
      async play(){this.paused=false;actions.push(streams.get(this.url).type);this.onplaying?.();}
      pause(){this.paused=true;this.onpause?.();}
      removeAttribute(){this.url='';}
      load(){}
    };
    for(const id of [1,2,3]){
      const el=document.createElement('article'),text=document.createElement('div');
      const msg={id,text:id===1?'Sleep well.':'Please stay a while.',meta:{voice_reply:42}};
      text.textContent=msg.text;
      el.id='row'+id;
      el.append(GuitingVoiceReply.mount(el,msg,text,'s1'),text);
      document.getElementById('messages').append(el);
    }
    GuitingVoiceReply.update();
  });
  const row=id=>page.locator('#row'+id+' .vr-note');
  const btn=id=>row(id).locator('.vr-play'),mode=id=>row(id).locator('.vr-space');
  const state=(id,s)=>page.locator('#row'+id+' [data-state="'+s+'"]').waitFor();
  await state(1,'ready');await state(3,'ready');
  assert.equal(await mode(1).textContent(),'双耳');
  assert.equal(await mode(3).textContent(),'原声');
  assert.ok(await row(1).evaluate(el=>el.scrollWidth<=el.clientWidth+1&&el.querySelector('.vt-toggle').offsetTop===el.querySelector('.vr-play').offsetTop));
  await btn(1).tap();await state(1,'playing');
  const stereo=await page.evaluate(async()=>{
    live.currentTime=.51;
    const b=streams.get(live.src);
    const a=await new OfflineAudioContext(2,1,48000).decodeAudioData(await b.arrayBuffer());
    return [b.type,a.numberOfChannels,...[0,1].map(i=>a.getChannelData(i).reduce((s,x)=>s+x*x,0))];
  });
  assert.deepEqual(stereo.slice(0,2),['audio/wav',2]);
  assert.ok(stereo[2]>stereo[3]);
  await mode(1).tap();await page.waitForFunction(()=>actions.length===2);
  assert.deepEqual(await page.evaluate(()=>[live.currentTime,actions[1],streams.size]),[.51,'audio/mpeg',1]);
  await btn(1).tap();await state(1,'paused');await mode(1).tap();
  assert.deepEqual(await page.evaluate(()=>[live.paused,live.currentTime,actions.length]),[true,.51,2]);
  await btn(1).tap();await state(1,'playing');
  await page.evaluate(()=>{live.paused=live.ended=true;live.onended();});
  await state(1,'replay');await btn(2).tap();await state(2,'playing');
  assert.ok(await page.evaluate(()=>plans[1].side==='left'&&plans[1].previous.az>0));
  assert.deepEqual(await page.evaluate(()=>[calls.filter(x=>x==='play').length,jobs]),[2,0]);
  // Skipping a long render plays the original without a network retry.
  await page.evaluate(()=>{window.deferWorker=true;});
  await mode(3).tap();await btn(3).tap();await page.waitForFunction(()=>jobs===1);
  assert.equal(await mode(3).textContent(),'用原声');
  await mode(3).tap();await state(3,'playing');
  assert.equal(await row(3).locator('.vr-space-alt').isVisible(),false);
  assert.deepEqual(await page.evaluate(()=>[jobs,actions.at(-1),calls.filter(x=>x==='play').length]),[0,'audio/mpeg',3]);
  // A privacy lock while rendering instead cancels the entire play.
  await mode(3).tap();await page.waitForFunction(()=>jobs===1);
  await page.evaluate(()=>window.dispatchEvent(new Event('guiting:privacy-change')));
  assert.deepEqual(await page.evaluate(()=>[jobs,streams.size,actions.length]),[0,0,5]);
  await state(1,'ready');
  // A missing worker or rejected decode must fall back to the same bytes.
  await page.evaluate(()=>{window.Worker=class{constructor(){throw Error('no worker');}};});
  await btn(1).tap();await state(1,'playing');
  assert.equal(await mode(1).textContent(),'原声');
  assert.equal(await row(1).locator('.vr-space-alt').isVisible(),true);
  assert.equal(await page.evaluate(()=>calls.filter(x=>x==='play').length),4);
  await toggle.tap();
  assert.equal(await mode(1).isVisible(),false);
  assert.deepEqual(await page.evaluate(()=>[jobs,streams.size,Object.keys(localStorage)]),[0,0,['guiting.voice.headphones.v1']]);
  assert.deepEqual(errors,[]);assert.deepEqual(outside,[]);
});
