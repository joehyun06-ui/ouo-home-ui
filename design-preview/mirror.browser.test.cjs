const {test}=require('node:test');
const assert=require('node:assert/strict');
const {chromium,webkit}=require('playwright');
const {createPreview}=require('../scripts/provider-settings-preview.cjs');

for(const engine of [chromium,webkit])test('Mirror: receipt, conflict, consent, scope and sign-out in '+engine.name(),{timeout:60000},async()=>{
  const server=createPreview({fixture:false});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const origin='http://127.0.0.1:'+server.address().port;
  let browser;
  try{
    browser=await engine.launch({headless:true});
    const ctx=await browser.newContext({viewport:{width:320,height:640},serviceWorkers:'block'});
    await ctx.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
    const p=await ctx.newPage(),el=id=>p.locator('#mirror-'+id),errors=[];
    p.setDefaultTimeout(7000);
    p.on('pageerror',e=>errors.push(e.message));
    await p.goto(origin+'/design-preview/?page=chat');
    assert.equal(await el('open').isVisible(),false);
    await p.evaluate(()=>{
      const base={ok:true,contract_version:1,revision:0};
      const f=window.fixture={writes:[],bad:[],missing:true,reads:0,state:{...base,relationship_id:'a'.repeat(32),
        user_remark_for_ai:'',ai_remark_for_user:'',allow_ai_change_user_remark:false,pending:null}};
      const respond=v=>new Response(JSON.stringify(v));
      f.host={owner:{},sid:'first',root:'first',title:'第一窗',online:true,active:false,
        async request(url,options){
          if(options.cache!=='no-store'||options.redirect!=='error')f.bad.push(url);
          const body=options.body&&JSON.parse(options.body);
          if(body)f.writes.push([options.method,url,body]);
          if(url==='/app/relationship'){
            if(!body)++f.reads;
            if(f.missing)return new Response('',{status:404});
            if(f.hold&&!body)return new Promise(resolve=>{f.release=()=>resolve(respond(f.state));});
            if(body){
              if(body.revision!==f.state.revision)return new Response('',{status:409});
              if(!Object.hasOwn(body,'user_remark_for_ai'))return new Response('',{status:403});
              f.state.user_remark_for_ai=body.user_remark_for_ai??'';
              ++f.state.revision;
            }
            return respond(f.state);
          }
          if(url==='/app/relationship/decision'){
            if(body.request_id!==f.state.pending.request_id)return new Response('',{status:409});
            if(body.allow){f.state.ai_remark_for_user=f.state.pending.remark;++f.state.revision;}
            f.state.pending=null;
            return respond(f.state);
          }
          if(url==='/app/sessions/'+f.host.sid+'/context/relationship'){
            const fields={user_name:'一\n二',assistant_name:'',relationship:'',tone:f.host.sid,avoid:'',agreements:''};
            return respond({...base,api_session:f.host.sid,root_id:f.host.root,fields,relationship_enabled:true,state_enabled:false});
          }
          f.bad.push(url);
          return new Response('',{status:404});
        }};
      f.suggest=(id,remark)=>{
        f.state.pending={request_id:id.repeat(32),remark};
        window.dispatchEvent(new Event('guiting:reply-complete'));
      };
      GuitingMirror.sync(f.host);
      document.getElementById('nest-dialog').showModal();
    });
    await p.waitForFunction(()=>fixture.reads===1);
    await p.evaluate(()=>window.dispatchEvent(new Event('guiting:reply-complete')));
    await p.waitForTimeout(400);
    assert.equal(await p.evaluate(()=>fixture.reads),1);
    await p.evaluate(()=>{fixture.missing=false;});
    await el('open').click();
    await el('edit').waitFor();
    assert.equal(await el('edit').getAttribute('aria-label'),'编辑你给晏川的备注');
    assert.match(await el('allow').textContent(),/允许晏川偷偷改我的备注/);
    await el('edit').click();
    for(const invalid of ['\u200b','<span>','👋'.repeat(33),'假\u202E名','  ']){
      await el('input').fill(invalid);
      assert.equal(await el('save').isDisabled(),true);
    }
    await el('input').fill('微光');
    assert.equal(await p.evaluate(()=>{try{GuitingMirror.prepareUpdate();return false;}catch{return true;}}),true);
    await p.evaluate(()=>{fixture.state.user_remark_for_ai='新月';fixture.state.revision++;});
    await el('save').click();
    await el('retry').waitFor();
    await p.waitForFunction(()=>document.getElementById('mirror-ai').textContent==='新月');
    assert.equal(await el('input').inputValue(),'微光');
    assert.equal(await el('save').isDisabled(),true);
    await el('retry').click();
    await p.waitForFunction(()=>!document.getElementById('mirror-save').disabled);
    await el('save').click();
    await el('edit-form').waitFor({state:'hidden'});
    assert.equal(await el('ai').textContent(),'微光');
    assert.match(await el('allow').textContent(),/允许微光偷偷改我的备注/);
    await p.evaluate(()=>fixture.suggest('b','海风'));
    await el('request').waitFor();
    assert.match(await el('request').textContent(),/微光想把你的备注改成「海风」/);
    await el('request').locator('[data-allow=false]').click();
    await el('request').waitFor({state:'hidden'});
    assert.equal(await el('user').textContent(),'还没有备注');
    await p.evaluate(()=>fixture.suggest('c','春分'));
    await el('request').locator('[data-allow=true]').click();
    await el('request').waitFor({state:'hidden'});
    assert.equal(await el('user').textContent(),'春分');
    assert.equal(await el('allow').getAttribute('aria-checked'),'false');
    const writes=await p.evaluate(()=>fixture.writes);
    assert.deepEqual(writes.map(w=>w[0]),['PATCH','PATCH','POST','POST']);
    assert.deepEqual(writes.slice(2).map(w=>w[2]),[false,true].map(allow=>({relationship_id:'a'.repeat(32),
      revision:2,request_id:(allow?'c':'b').repeat(32),allow})));
    assert.equal(await el('scroll').evaluate(n=>n.scrollWidth<=n.clientWidth+1),true);
    await el('prefs-open').click();
    assert.equal(await el('prefs').locator('[name=user_name]').inputValue(),'一\n二');
    assert.equal(await el('prefs-save').isDisabled(),true);
    await p.evaluate(()=>{fixture.host={...fixture.host,sid:'other',root:'second',title:'第二窗'};GuitingMirror.sync(fixture.host);});
    await p.waitForFunction(()=>document.getElementById('mirror-facts').textContent.includes('other'));
    assert.equal(await el('user').textContent(),'春分');
    assert.match(await el('scope').textContent(),/第二窗.*临时约定已暂停/);
    await el('close').click();
    await p.locator('#nest-dialog').evaluate(d=>d.close());
    await p.evaluate(()=>GuitingPreview.showPage('profile'));
    assert.doesNotMatch(await p.locator('#page-profile').textContent(),/春分|微光|第二窗/);
    await p.locator('#profile-mirror').click();
    await el('facts').getByText('other',{exact:false}).first().waitFor();
    assert.equal(await el('user').textContent(),'春分');
    assert.match(await el('scope').textContent(),/第二窗/);
    assert.deepEqual(await p.evaluate(()=>fixture.writes),writes);
    await p.evaluate(()=>{fixture.hold=true;window.dispatchEvent(new Event('guiting:reply-complete'));});
    await p.waitForFunction(()=>typeof fixture.release==='function');
    await p.evaluate(()=>{window.dispatchEvent(new Event('guiting:auth-change'));fixture.release();});
    await el('dialog').waitFor({state:'hidden'});
    assert.equal(await el('open').isVisible(),false);
    assert.doesNotMatch(await el('dialog').textContent(),/春分|微光|第二窗/);
    assert.deepEqual(await p.evaluate(()=>fixture.bad),[]);
    assert.deepEqual(errors,[]);
  }finally{
    await browser?.close();
    server.closeAllConnections?.();
    await new Promise(resolve=>server.close(resolve));
  }
});
