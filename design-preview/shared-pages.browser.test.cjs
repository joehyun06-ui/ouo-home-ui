const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {chromium,webkit}=require('playwright');
const {createPreview}=require('../scripts/provider-settings-preview.cjs');

// Only the loopback relay and repository stills are used, including on mobile.
function fixture(){
  const server=createPreview({fixture:false}),serve=server.listeners('request')[0];
  const f={server,album:new Map(),albumRequests:[],errors:[],posts:[],images:[],late:false,fail:false,empty:false};
  const photos=['widget_hero_study_desk','moment_xinchao_hands','widget_music_plate','moment_me_wings','private_hero_clean'];
  const images=photos.map(name=>fs.readFileSync(path.join(__dirname,'relic-assets',name+'.jpg')));
  const attachment=i=>({kind:'image',mime:'image/jpeg',url:(i===1?'/relay':'')+'/uploads/'+i+'.jpg',size:images[i]?.length});
  const m=(id,from,text,attachments=[],extra={})=>({id,from,kind:from==='ai'?'reply':'user',text,
    ts:'2026-12-'+(id>5?'23':'18')+'T11:2'+(id%10)+':00Z',meta:{api_session:'a',attachments,...extra}});
  const messages=[
    m(1,'human','这张留在相册里。',[attachment(3)]),
    m(2,'human','这是那天下午的光。',[attachment(4)]),
    m(3,'human','无效的图片',[{...attachment(1),url:'https://invalid.test/uploads/external.jpg'}]),
    m(4,'human','隐藏的耳语',[attachment(10)],{whisper:true}),
    m(5,'human','私密内容',[attachment(11)],{private:true}),
    m(6,'human','窗外天刚黑。',[attachment(2)]),
    m(7,'human','这两张也给你。',[attachment(0),attachment(1)]),
    m(8,'human','那盏灯还亮着吗？'),
    m(9,'ai','亮着。你上次把书倒扣在桌上，我没动。等你回来，我们就从那一页接着读。')
  ];
  const notes=[{id:'paper',kind:'note',tag:'想说的话',text:'回家的时候，记得抬头看一眼月亮。',day:'2026-12-23',pinned:true}];
  const events=['一起读完了冬天的第一本书','把窗边的桌子挪了一点','留下一张傍晚的照片'].map((title,i)=>({
    id:'evt'+i,title,kind:'timeline',tag:'日常',day:'2026-12-'+(22-i*3),text:'在时间线上翻到这一天。'}));
  server.removeAllListeners('request');
  server.on('request',async(req,res)=>{
    const url=new URL(req.url,'http://localhost');
    if(!url.pathname.startsWith('/relay/'))return serve(req,res);
    const p=url.pathname.slice(6),json=(v,status=200)=>res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store'}).end(JSON.stringify(v));
    if(req.headers.authorization!=='Bearer shared-fixture'&&url.searchParams.get('token')!=='shared-fixture')return json({},401);
    if(req.method!=='GET')f.posts.push(p);
    if(p==='/app/album'){
      const chunks=[];
      for await(const b of req)chunks.push(b);
      const change=JSON.parse(Buffer.concat(chunks));f.albumRequests.push(change);
      if(f.failAlbum)return json({ok:false},503);
      const ok=value=>json({ok:true,contract_version:1,...value});
      if(change.op==='lookup')return ok({items:change.ids.map(id=>f.album.get(id)).filter(Boolean)});
      const prior=f.album.get(change.id);
      if(f.conflict||(prior?.rev||0)!==change.rev)return json({ok:false,error:'conflict'},409);
      const item={id:change.id,rev:change.rev+1,removed:change.op==='remove',title:change.title||'',note:change.note||''};
      f.album.set(item.id,item);return ok({item});
    }
    if(p==='/app/provider/capabilities')return json({contract_version:1,web_sessions:{provider_immutable:true,providers:{api:{},codex:{}}}});
    if(p==='/app/sessions')return json({sessions:[{id:'a',provider:'api',title:'灯下读书'},{id:'b',provider:'codex',title:'海边散步'}],active_session:'a',legacy_available:false});
    if(p==='/app/stream'){res.writeHead(200,{'Content-Type':'text/event-stream'});res.write(': ready\n\n');return;}
    if(p==='/app/history'){
      const other=f.otherReady?[m(12,'ai','旧日潮声',[],{api_session:'b'})]:[];
      return json({messages:(url.searchParams.get('session_id')==='a'?messages:other).filter(r=>r.id>Number(url.searchParams.get('since')))});
    }
    if(p.startsWith('/uploads/')){
      const i=Number(path.basename(p,'.jpg'));
      if(req.headers.authorization)f.images.push(i);
      if(!images[i]||f.broken&&i===1)return json({},404);
      return res.writeHead(200,{'Content-Type':'image/jpeg','Cache-Control':'no-store'}).end(images[i]);
    }
    if(p==='/app/nest'){
      const tab=url.searchParams.get('tab');
      if(tab==='timeline'&&f.fail)return json({},503);
      const items=f.empty?[]:tab==='timeline'?[{...events[0],creator:'ai',proactive:true,viewed:false,text:'未拆开',title:'未拆开'},...events]:
        ['home','note'].includes(tab)?notes:[];
      const out=()=>json({ok:true,contract_version:1,items,next:''});
      if(tab==='timeline'&&f.late){f.unblock=out;return;}
      return out();
    }
    if(p==='/app/brain')return json({target:'loop'});
    if(p==='/provider/status')return json({connected:false});
    if(p==='/provider/models')return json({models:[]});
    return json({error:'unsupported'},404);
  });
  return f;
}

for(const engine of [chromium,webkit])test('Shared desktop pages · '+engine.name(),{timeout:300000},async()=>{
  const f=fixture();
  await new Promise(r=>f.server.listen(0,'127.0.0.1',r));
  const origin='http://127.0.0.1:'+f.server.address().port;
  let browser,page;
  try{
    browser=await engine.launch({headless:true});
    const ctx=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,reducedMotion:'reduce',serviceWorkers:'block',timezoneId:'Asia/Shanghai'});
    await ctx.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
    await ctx.addInitScript(apiBase=>window.GUITING_CONFIG={apiBase},origin+'/relay');
    page=await ctx.newPage();page.setDefaultNavigationTimeout(45000);page.setDefaultTimeout(30000);
    page.on('pageerror',e=>f.errors.push(e.message));
    const loc=q=>page.locator(q),panel=loc('#shared-pages'),back=()=>loc('#shared-back').click();
    const home=()=>page.evaluate(()=>GuitingPreview.showPage('desktop'));
    const open=async key=>{
      if(key!=='us')await loc('.rd-page-dot')[key==='echo'?'last':'first']().click();
      await loc('[data-shared-page][data-relic-action="'+key+'"]').click();
      await loc('#shared-pages[open][data-page="'+key+'"]').waitFor();
    };
    const snap=async label=>{
      await page.waitForTimeout(160);
      assert.ok(await panel.evaluate(d=>[d,d.querySelector('#shared-content')].every(n=>n.scrollWidth<=n.clientWidth+1&&n.getBoundingClientRect().right<=innerWidth+1)),label);
      if(process.env.SHARED_SHOTS)await page.screenshot({path:path.join(process.env.SHARED_SHOTS,engine.name()+'-'+label+'.png')});
    };
    await page.goto(origin+'/design-preview/');
    await loc('[data-shared-page][data-relic-action=album]').click();
    await loc('#relic-space-dialog[open]').waitFor();
    assert.match(await loc('#relic-space-dialog').textContent(),/登录归汀/);
    await page.evaluate(base=>{
      localStorage.setItem('guiting_relic_desktop_theme','clean');
      GuitingLogin.remember(base,'shared-fixture');
    },origin+'/relay');
    await page.reload();
    await loc('#live-toolbar[data-status=online]').waitFor({state:'attached'});
    await page.waitForFunction(()=>window.GuiTingProviderHost.authenticated());
    await home();
    await open('album');
    await loc('.sp-thumb img').nth(4).waitFor();
    assert.equal(await loc('.sp-thumb').count(),5);
    assert.ok(f.images.every(i=>i>=0&&i<5));
    assert.ok(await loc('.sp-thumb img').evaluateAll(items=>items.every(img=>img.src.startsWith('blob:'))));
    await snap('album');await loc('.sp-thumb').first().click();
    await loc('.sp-photo img').waitFor();await snap('viewer');
    // Labels and removal belong to the album, never to the source message.
    await loc('.sp-edit').click();
    const name=loc('.sp-editor input'),note=loc('.sp-editor textarea');
    await name.fill('冬夜的灯');await note.fill('书签还夹在这里。');
    await page.keyboard.press('ArrowLeft');
    assert.equal(await name.inputValue(),'冬夜的灯');
    await snap('edit');
    await loc('.sp-editor button[type=submit]').click();
    await loc('.sp-caption strong').filter({hasText:'冬夜的灯'}).waitFor();
    await snap('edited');await back();await back();
    await open('album');await loc('.sp-photo-title').filter({hasText:'冬夜的灯'}).waitFor();
    await loc('.sp-thumb').first().click();
    assert.equal(await loc('.sp-caption .sp-note').textContent(),'书签还夹在这里。');
    await loc('.sp-delete').click();await snap('remove');
    assert.match(await loc('.sp-confirm').textContent(),/原聊天消息、原图/);
    await loc('.sp-cancel').click();
    assert.equal(f.albumRequests.filter(x=>x.op==='remove').length,0);
    await loc('.sp-delete').click();await loc('.sp-danger').click();
    await loc('.sp-undo').waitFor();assert.equal(await loc('.sp-thumb').count(),4);
    await snap('removed');await loc('.sp-sync').click();
    await loc('#shared-status').filter({hasText:'已同步'}).waitFor();
    assert.equal(await loc('.sp-thumb').count(),4);
    await loc('.sp-undo').click();
    await loc('.sp-photo-title').waitFor();assert.equal(await loc('.sp-thumb').count(),5);
    await loc('.sp-thumb').first().click();
    assert.equal(await loc('.sp-caption strong').textContent(),'冬夜的灯');
    await loc('.sp-delete').click();await loc('.sp-danger').click();await loc('.sp-undo').waitFor();
    await back();await open('album');await loc('.sp-sync').click();
    await loc('#shared-status').filter({hasText:'已同步'}).waitFor();
    assert.equal(await loc('.sp-thumb').count(),4);
    const removed=f.albumRequests.filter(x=>x.op==='remove');
    assert.equal(removed.length,2);
    assert.deepEqual(Object.keys(removed[0]).sort(),['id','op','rev']);
    assert.match(removed[0].id,/^[a-f0-9]{64}$/);
    assert.equal(f.albumRequests.some(x=>JSON.stringify(x).includes('/uploads/')),false);
    // The other image in the very same message must still locate both originals.
    await loc('.sp-thumb').first().click();await loc('.sp-primary').click();
    await loc('#page-chat .favorite-target').waitFor();
    assert.equal(await loc('.favorite-target img').count()>=2,true);
    assert.match(await loc('.favorite-target').textContent(),/这两张/);
    assert.doesNotMatch(await loc('.favorite-target').textContent(),/冬夜的灯|书签还夹/);
    assert.deepEqual(f.posts.filter(p=>p!=='/app/album'),[]);
    await home();f.failAlbum=true;await open('album');
    await loc('.sp-retry').waitFor();assert.equal(await loc('.sp-thumb').count(),0);
    f.failAlbum=false;await loc('.sp-retry').click();await loc('.sp-thumb').first().click();
    f.conflict=true;await loc('.sp-edit').click();await name.fill('不应覆盖');
    await loc('.sp-editor button[type=submit]').click();await loc('.sp-reload').waitFor();
    assert.equal(await name.inputValue(),'不应覆盖');f.conflict=false;
    await loc('.sp-reload').click();await loc('.sp-thumb').first().waitFor();
    assert.equal(await loc('.sp-thumb').count(),4);
    await loc('.sp-thumb').first().click();
    await page.keyboard.press('ArrowRight');
    assert.equal(await loc('#shared-title').textContent(),'2 / 4');
    await back();await loc('.sp-thumb').first().click();
    await loc('.sp-primary').click();await loc('#page-chat .favorite-target').waitFor();
    assert.match(await loc('.favorite-target').textContent(),/这两张/);
    await home();await open('album');await loc('#shared-extra button').click();
    await loc('#nest-body[data-shelf=media]').waitFor();await loc('#nest-close').click();
    await open('echo');await loc('.sp-roles [data-role=ai]').click();
    assert.match(await loc('.sp-quote').textContent(),/倒扣/);
    await snap('echo');await loc('.sp-roles [data-role=""]').click();
    const old=await loc('.sp-quote').textContent();
    await loc('.sp-shuffle').click();
    assert.notEqual(await loc('.sp-quote').textContent(),old);
    await loc('.sp-search input').fill('耳语');await loc('.sp-empty').waitFor();
    f.otherReady=true;await loc('.sp-search input').fill('潮声');await loc('.sp-sync').click();
    await loc('.sp-quote').filter({hasText:'旧日潮声'}).waitFor();
    await loc('.sp-primary').click();await loc('#page-chat .favorite-target').waitFor();
    assert.match(await loc('.favorite-target').textContent(),/旧日潮声/);
    await home();await open('us');await loc('.sp-timeline .sp-item').nth(2).waitFor();
    assert.doesNotMatch(await panel.textContent(),/未拆开/);
    await snap('us');await loc('.sp-timeline .sp-item').first().click();
    await loc('#nest-body[data-shelf=timeline]').waitFor();await loc('#nest-close').click();
    await loc('.rd-brand-mark').click();await loc('#page-list').waitFor();
    await home();await page.setViewportSize({width:320,height:667});
    await page.evaluate(()=>document.documentElement.dataset.relicTheme='hannibal');
    await open('us');await loc('.sp-paper .sp-item').waitFor();await snap('us-dark');await back();
    await open('echo');await snap('echo-dark');await back();
    f.broken=true;await open('album');await loc('.sp-thumb').filter({hasText:'图片暂不可用'}).first().waitFor();
    await snap('album-dark');await back();
    f.empty=true;await open('us');await loc('.sp-paper .sp-empty-link').waitFor();await back();
    f.empty=false;f.fail=true;await open('us');await loc('.sp-timeline .sp-empty-link').waitFor();f.fail=false;
    await loc('.sp-timeline .sp-empty-link').click();await loc('.sp-timeline .sp-item').first().waitFor();
    await page.evaluate(()=>dispatchEvent(new Event('guiting:privacy-change')));
    assert.equal(await panel.isVisible(),false);
    f.late=true;await open('us');
    for(let i=0;i<100&&!f.unblock;i++)await page.waitForTimeout(30);
    assert.ok(f.unblock);await page.evaluate(()=>dispatchEvent(new Event('guiting:auth-change')));
    f.unblock();await page.waitForTimeout(100);
    assert.equal(await loc('#shared-content').innerText(),'');assert.equal(await panel.isVisible(),false);
    assert.deepEqual(f.posts.filter(p=>p.startsWith('/app/nest')||p.startsWith('/uploads')),[]);
    assert.deepEqual(f.errors,[]);
  }catch(error){
    if(page&&process.env.SHARED_SHOTS)await page.screenshot({path:path.join(process.env.SHARED_SHOTS,engine.name()+'-failure.png')}).catch(()=>{});
    console.error('Page errors',f.errors);throw error;
  }finally{await browser?.close();f.server.closeAllConnections();f.server.close();}
});
