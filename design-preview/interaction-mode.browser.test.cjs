const {test}=require('node:test');
const assert=require('node:assert/strict');
const {chromium,webkit}=require('playwright');
const {createPreview}=require('../scripts/provider-settings-preview.cjs');

for(const engine of [chromium,webkit])test('Conversation mood: presets, private text, revision and scope in '+engine.name(),{timeout:60000},async()=>{
  const server=createPreview({fixture:false});
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const origin='http://127.0.0.1:'+server.address().port;
  let browser;
  try{
    browser=await engine.launch({headless:true});
    const ctx=await browser.newContext({viewport:{width:320,height:640},serviceWorkers:'block'});
    const errors=[];
    await ctx.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
    const page=await ctx.newPage(),loc=s=>page.locator(s),btn=loc('#chat-mode'),dlg=loc('#mode-dialog');
    page.setDefaultTimeout(6000);
    page.on('pageerror',e=>errors.push(e.message));
    await page.goto(origin+'/design-preview/?page=chat');
    assert.equal(await btn.isVisible(),false);
    const modes={comfort:'安慰',talk:'正经讨论',work:'技术工作',play:'玩闹',quiet:'安静陪伴',write:'写作 / AU'};
    await page.evaluate(modes=>{
      const f=window.fixture={posts:[],reads:[],target:null,record:{revision:0,mode:''}};
      const presets=Object.entries(modes).map(([id,name])=>({id,name,cue:'当前会话的互动偏好'}));
      f.target={owner:{},id:'version',root:'main',title:'仅用于测试',online:true,
        async request(path,opts){
          const {id,root}=f.target;
          if(path!=='/app/sessions/'+id+'/context/mode'||opts.cache!=='no-store')throw Error('path');
          if(opts.method==='PATCH'){
            const body=JSON.parse(opts.body);
            f.posts.push(body);
            if(f.conflict)return new Response('{}',{status:409});
            if(!f.unconfirmed)f.record={mode:body.mode,revision:body.revision+1};
          }
          if(!opts.method)f.reads.push(id);
          const result={ok:true,contract_version:1,api_session:id,root_id:root,
            state_enabled:!f.paused,capsule_enabled:true,...f.record,selected:f.record.mode,presets};
          if(f.late)await new Promise(r=>{f.done=r;});
          return new Response(JSON.stringify(result));
        }};
      f.controller=GuitingMood.create(()=>f.target);
      const real=f.target;
      f.target={...real,id:'brief',root:'brief'};
      f.controller.sync();
      f.target=real;f.controller.sync();f.controller.sync(true);
    },modes);
    const label=name=>page.waitForFunction(x=>document.querySelector('#chat-mode span').textContent===x,name);
    async function open(){
      await btn.click();
      await loc('#mode-options button').first().waitFor();
    }
    async function choose(key,name){
      await loc('#mode-options [data-mode="'+key+'"]').click();
      await dlg.waitFor({state:'hidden'});await label(name);
    }
    await label('自然聊天');
    assert.deepEqual(await page.evaluate(()=>fixture.reads),['version']);
    for(const [key,name] of Object.entries(modes)){
      await open();
      assert.equal(await loc('#mode-options [aria-pressed=true]').count(),1);
      assert.equal(await page.evaluate(()=>[...document.querySelectorAll('.chat-header,.mode-title-line,#mode-scroll,#mode-options,button[data-mode]')].every(e=>e.scrollWidth<=e.clientWidth+1)),true);
      await choose(key,name);
    }
    assert.deepEqual(await page.evaluate(()=>fixture.posts),Object.values(modes).map((mode,revision)=>({mode,revision,root_id:'main'})));
    await open();
    await loc('#mode-other summary').click();
    const field=loc('#mode-text'),save=loc('#mode-save');
    await field.fill('好'.repeat(81));assert.equal(await save.isDisabled(),true);
    await field.fill('只在这里显示的句子');
    assert.equal(await page.evaluate(()=>{try{fixture.controller.prepareUpdate();return false;}catch{return true;}}),true);
    await page.evaluate(()=>fixture.conflict=true);
    await save.click();await loc('#mode-refresh').waitFor();
    assert.match(await loc('#mode-alert').textContent(),/别处更新/);
    await page.evaluate(()=>{fixture.conflict=false;fixture.record.revision++;});
    await loc('#mode-refresh').click();await loc('#mode-options button').first().waitFor();
    assert.equal(await field.inputValue(),'只在这里显示的句子');
    await save.click();await label('自定义');
    assert.doesNotMatch(await loc('.chat-header').innerHTML(),/只在这里/);
    assert.equal(await page.evaluate(()=>fixture.posts.at(-1).revision),7);
    await open();assert.equal(await field.inputValue(),'只在这里显示的句子');
    await choose('natural','自然聊天');
    await page.evaluate(()=>fixture.unconfirmed=true);await open();
    await loc('[data-mode=work]').click();await loc('#mode-refresh').waitFor();
    assert.match(await loc('#mode-alert').textContent(),/不能确认/);
    await loc('#mode-close').click();
    await page.evaluate(()=>{fixture.target={...fixture.target,online:false};fixture.controller.sync();});
    await btn.click();await loc('#mode-refresh').waitFor();
    assert.match(await loc('#mode-alert').textContent(),/离线/);
    await loc('#mode-close').click();
    await page.evaluate(()=>{const f=fixture;f.target={...f.target,online:true};f.late=true;f.controller.sync();});
    await page.waitForFunction(()=>!!fixture.done);
    await page.evaluate(()=>{
      const f=fixture;
      f.late=false;f.target={...f.target,id:'branch',root:'branch'};f.record={mode:'安慰',revision:5};
      f.paused=true;f.controller.sync();
    });
    await label('已暂停');
    await page.evaluate(()=>fixture.done());
    await open();await loc('#mode-paused').waitFor();
    assert.equal(await loc('[data-mode=comfort]').getAttribute('aria-pressed'),'true');
    await page.evaluate(()=>{fixture.target=null;fixture.controller.sync();});
    assert.equal(await dlg.isVisible(),false);assert.equal(await btn.isVisible(),false);
    assert.equal(await field.inputValue(),'');
    assert.equal(await page.evaluate(()=>fixture.posts.length),10);
    assert.deepEqual(errors,[]);
  }finally{await browser?.close();await new Promise(r=>server.close(r));}
});

for(const engine of [chromium,webkit])test('Passive mode and relationship reads stop before navigation and during updates in '+engine.name(),{timeout:45000},async()=>{
  const server=createPreview({fixture:false});
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const origin='http://127.0.0.1:'+server.address().port;
  let browser;
  try{
    browser=await engine.launch({headless:true});
    const ctx=await browser.newContext({serviceWorkers:'block'});
    await ctx.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
    const page=await ctx.newPage(),errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    // Hold activation open until the test explicitly rejects it. The real
    // service-worker install and successful reload are covered in test:pwa.
    await page.addInitScript(()=>{
      const active=Object.assign(new EventTarget(),{state:'activated',
        postMessage(_,ports){ports[0].postMessage({ready:true});}});
      const waiting=Object.assign(new EventTarget(),{state:'installed',
        postMessage(m){if(m.type==='GUITING_APPLY_UPDATE')window.requested=true;}});
      const reg=Object.assign(new EventTarget(),{scope:new URL('./',location.href).href,active,waiting,async update(){}});
      const service=Object.assign(new EventTarget(),{controller:active,async getRegistration(){return reg;}});
      Object.defineProperty(navigator,'serviceWorker',{value:service,configurable:true});
      window.rejectUpdate=()=>{waiting.state='redundant';waiting.dispatchEvent(new Event('statechange'));};
    });
    await page.goto(origin+'/design-preview/?page=chat');
    await page.locator('#pwa-apply').waitFor({timeout:6000});
    await page.evaluate(()=>{
      const calls=window.calls=[];
      const target={owner:{},online:true,active:false,id:'v',sid:'v',root:'a',title:'一',
        request(path,options){
          calls.push({path,signal:options.signal});
          return new Promise((_,reject)=>options.signal.addEventListener('abort',()=>reject(new Error('aborted')),{once:true}));
        }};
      const mood=GuitingMood.create(()=>target);
      window.refreshReads=()=>{mood.sync(true);dispatchEvent(new Event('guiting:reply-complete'));};
      GuitingMirror.sync(target);
      refreshReads();
      // WebKit can run tasks for the outgoing page before it receives pagehide.
      dispatchEvent(new Event('beforeunload',{cancelable:true}));
      refreshReads();
    });
    const settle=()=>page.evaluate(()=>new Promise(resolve=>setTimeout(()=>resolve(calls.length),350)));
    assert.equal(await settle(),0);
    await page.evaluate(()=>dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true})));
    await page.waitForFunction(()=>calls.length===2);
    assert.deepEqual(await page.evaluate(()=>calls.map(c=>c.path).sort()),['/app/relationship','/app/sessions/v/context/mode']);
    await page.locator('#pwa-apply').click();
    await page.waitForFunction(()=>window.requested);
    assert.equal(await page.evaluate(()=>calls.every(c=>c.signal.aborted)),true);
    await page.evaluate(()=>refreshReads());
    assert.equal(await settle(),2);
    await page.evaluate(()=>rejectUpdate());
    await page.waitForFunction(()=>!document.body.inert&&calls.length===4);
    assert.deepEqual(await page.evaluate(()=>calls.slice(2).map(c=>c.path).sort()),['/app/relationship','/app/sessions/v/context/mode']);
    assert.deepEqual(errors,[]);
  }finally{await browser?.close();await new Promise(r=>server.close(r));}
});
