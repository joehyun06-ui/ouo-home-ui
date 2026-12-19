const {test}=require('node:test');
const assert=require('node:assert/strict');
const {chromium,webkit}=require('playwright');
const {createPreview}=require('../scripts/provider-settings-preview.cjs');

for(const engine of [chromium,webkit])test('此刻 · two cards, privacy, curves and sign-out in '+engine.name(),{timeout:60000},async()=>{
  const server=createPreview({fixture:false});
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  let browser;
  try{
    const origin='http://127.0.0.1:'+server.address().port;
    browser=await engine.launch();
    const ctx=await browser.newContext({viewport:{width:320,height:568},serviceWorkers:'block'});
    await ctx.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
    const p=await ctx.newPage(),el=id=>p.locator('#moment-'+id),errors=[];
    p.on('pageerror',e=>errors.push(e.message));
    p.setDefaultTimeout(6000);
    await p.goto(origin+'/design-preview/?page=chat');
    assert.equal(await el('open').isVisible(),false);
    await p.evaluate(()=>{
      const at=Date.now(),point=(t,v)=>[at-3600000*t,v],ai={value:7,visibility:'shared',at};
      const f=window.fixture={invalid:[],writes:[],state:{contract_version:1,ok:true,relationship_id:'b'.repeat(32),now:at,
        cards:{user:{revision:0,updated_by:null,updated_at:null,fields:{}},ai:{updated_by:'ai',updated_at:at,
          fields:{desire:ai,thought:{...ai,value:'<b>纯文本</b>'}}}},xinchao:'ready',
        series:{user:{},ai:{desire:[point(26,3),point(2,7)]},xinchao:{desire:[point(2,4)]}}}};
      f.host={owner:{},online:true,async request(url,options){
        if(options.cache!=='no-store'||options.redirect!=='error')f.invalid.push(url);
        const payload=options.body&&JSON.parse(options.body);
        if(payload)f.writes.push(payload);
        if(url==='/app/moment/xinchao')f.state.xinchao='unavailable';
        else if(url!=='/app/moment')f.invalid.push(url);
        else if(payload){
          const card=f.state.cards.user;
          if(f.conflict||payload.revision!==card.revision)return new Response('',{status:409});
          card.revision++;card.updated_at=at;card.updated_by='user';
          for(const x of payload.changes){
            card.fields[x.field]={value:x.value,visibility:x.visibility,at};
            if(x.field==='desire')f.state.series.user.desire=[point(1,4),[at,x.value]];
          }
        }
        return new Response(JSON.stringify(f.state));
      }};
      document.getElementById('nest-dialog').showModal();
      document.getElementById('mirror-open').hidden=false;
      GuitingMoment.sync(f.host);
    });
    assert.ok(await p.locator('.nest-head').evaluate(e=>e.scrollWidth<=e.clientWidth));
    await el('open').click();await el('edit').waitFor();
    const peer=el('body').locator('section[data-side=ai]');
    assert.equal(await peer.locator('h3').textContent(),'晏川');
    assert.match(await peer.locator('small').first().textContent(),/^自报 · /);
    assert.equal(await peer.locator('button').count(),0);
    assert.match(await el('body').innerText(),/<b>纯文本<\/b>/);
    await el('edit').click();
    assert.equal(await el('body').locator('[aria-pressed=false]').count(),6);
    assert.deepEqual(await el('masturbation').locator('option').evaluateAll(x=>x.map(e=>e.value)),['','none','thinking','wanting','active','finished']);
    await el('desire').focus();await p.keyboard.press('ArrowRight');await p.keyboard.press('ArrowLeft');
    await el('masturbation').selectOption('none');
    await el('thought').fill('一。二。三。');
    await el('save').click();
    assert.match(await el('status').innerText(),/一两句/);
    await el('thought').fill('只给自己。');await el('thought-privacy').click();
    assert.equal(await p.evaluate(()=>{try{GuitingMoment.prepareUpdate();return false;}catch{return true;}}),true);
    await el('save').click();await el('edit').waitFor();
    const payload=await p.evaluate(()=>fixture.writes[0]);
    assert.deepEqual(Object.keys(payload).sort(),['changes','relationship_id','revision']);
    assert.deepEqual(payload.changes.map(f=>[f.field,f.value,f.visibility]),
      [['desire',0,'shared'],['thought','只给自己。','private'],['masturbation','none','shared']]);
    assert.equal(await el('body').locator('.mo-lock').count(),1);
    await el('sample').click();await p.getByText(/暂时读不到心潮/).waitFor();
    assert.match(await el('body').innerText(),/只给自己/);
    await el('history').click();
    assert.equal(await el('body').locator('.mo-plot circle').count(),4);
    assert.ok(await el('actions').isHidden());
    const strokes=await el('body').locator('.mo-plot circle').evaluateAll(nodes=>nodes.map(n=>getComputedStyle(n).fill));
    assert.ok(!strokes.includes('none')&&new Set(strokes).size===3);
    await p.getByText('7 天',{exact:true}).click();
    assert.equal(await el('body').locator('.mo-plot circle').count(),5);
    await el('body').locator('select').selectOption('arousal');
    assert.equal(await el('body').locator('.mo-plot circle').count(),0);
    await el('back').click();await el('back').click();
    await p.locator('#nest-dialog').evaluate(d=>d.close());
    await p.evaluate(()=>GuitingPreview.showPage('profile'));
    assert.doesNotMatch(await p.locator('#page-profile').textContent(),/只给自己|纯文本/);
    const beforePeek=await p.evaluate(()=>fixture.writes.length);
    await p.locator('#profile-moment').click();
    await el('edit').waitFor();
    assert.match(await el('body').innerText(),/只给自己/);
    assert.equal(await p.evaluate(()=>fixture.writes.length),beforePeek);
    await el('edit').click();
    await el('repeat').check();assert.ok(await el('save').isEnabled());
    await el('repeat').uncheck();assert.ok(await el('save').isDisabled());
    await p.evaluate(()=>fixture.conflict=true);
    await el('arousal-privacy').click();await el('save').click();
    await el('reload').waitFor();assert.ok(await el('save').isDisabled());
    await p.evaluate(()=>window.dispatchEvent(new Event('guiting:auth-change')));
    assert.equal(await el('dialog').isVisible(),false);
    assert.equal(await el('body').textContent(),'');
    assert.equal(await p.evaluate(()=>JSON.stringify(localStorage).includes('只给自己')),false);
    assert.deepEqual(await p.evaluate(()=>fixture.invalid),[]);
    assert.deepEqual(errors,[]);
  }finally{
    await browser?.close();server.close();
  }
});
