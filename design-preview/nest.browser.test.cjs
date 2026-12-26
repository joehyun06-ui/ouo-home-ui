const {test}=require('node:test');
const assert=require('node:assert/strict');
const {chromium,webkit}=require('playwright');
const {createPreview}=require('../scripts/provider-settings-preview.cjs');

const swipe=(page,from,to)=>page.evaluate(([from,to])=>{
  const target=document.querySelector('.nest-entries'),box=document.querySelector('#nest-dialog').getBoundingClientRect();
  for(const [name,x] of [['touchstart',from],['touchmove',to],['touchend',to]]){
    const point={identifier:7,clientX:box.left+x,clientY:box.top+280};
    const event=new Event(name,{bubbles:true,cancelable:true});
    Object.assign(event,{touches:name==='touchend'?[]:[point],changedTouches:[point]});
    target.dispatchEvent(event);
  }
},[from,to]);

for (const engine of [chromium,webkit]) test('Nest paper, archive, exact sources and isolation in '+engine.name(),{timeout:70000},async()=>{
  const server=createPreview({fixture:false});
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const origin='http://127.0.0.1:'+server.address().port;
  let browser;
  try{
    browser=await engine.launch({headless:true});
    const ctx=await browser.newContext({viewport:{width:360,height:770},serviceWorkers:'block'});
    const errors=[];
    await ctx.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
    const page=await ctx.newPage(),loc=s=>page.locator(s),dlg=loc('#nest-dialog');
    page.setDefaultTimeout(6000);
    page.on('pageerror',e=>errors.push(e.message));
    await page.goto(origin+'/design-preview/?page=chat');
    assert.equal(await loc('#nest-home').isVisible(),false);
    await page.evaluate(()=>{
      const values=[],message={id:201,text:'下次读到 <img src=x onerror=alert(1)> 这一页',kind:'reply',from:'ai'};
      const f=window.fixture={values,message,posts:[],jumps:[]};
      f.client={state:{active:'ver-2',sessions:[{id:'main',title:'读书笔记'}]},conversationOf:()=>'main'};
      f.account={client:f.client,openReference:async({source},guard)=>{
        if(!guard()||source.sessionId!=='ver-2'||source.conversationId!=='main'||source.messageId!==201||
           !await GuitingHomeData.matchesFavorite(source,message))throw Error('reference_changed');
        f.jumps.push(source.sessionId);
      },request:async(path,opt)=>{
        if(opt.cache!=='no-store'||!path.startsWith('/app/nest'))throw Error('unexpected_request');
        const response=(fields,status=200)=>new Response(JSON.stringify({ok:status===200,contract_version:1,...fields}),{status});
        if(opt.method==='POST'){
          const b=JSON.parse(opt.body);
          f.posts.push(b);
          if(f.fail)throw Error('offline');
          if(f.conflict)return response({error:'changed'},409);
          let item=values.find(x=>x.id===b.id);
          if(b.op==='create'){
            item={...b,pinned:b.kind==='note',starred:false,on_line:b.kind==='timeline',rev:1};
            if(b.file){item.size=atob(b.file.data).length;item.filename=b.file.name;}
            values.unshift(item);
          }else if(b.op==='delete'){
            values.splice(values.indexOf(item),1);return response({deleted:b.id});
          }else if(b.op==='edit')Object.assign(item,b,{rev:b.rev+1});
          else{item[{star:'starred',timeline:'on_line',pin:'pinned'}[b.op]]=b.value;item.rev++;}
          return response({item});
        }
        if(path.endsWith('/file'))return response({data:values.find(item=>path.includes(item.id)).file.data});
        const key=new URL(path,location.href).searchParams.get('tab');
        if(key==='home'&&f.delay)await new Promise(done=>{f.finish=done;});
        const items=values.filter(x=>key==='star'?x.starred:key==='timeline'?x.on_line:key==='home'?x.pinned:x.kind===key);
        // A backdated pin is outside the first page. Loading older entries must not repeat it.
        if(key==='note'&&f.backdated&&!path.includes('before='))return response({
          items:[{...items[0],pinned:false,id:'b'.repeat(32),text:'更新的纸条'}],next:'2026-01-01:4'
        });
        return response({items,next:''});
      }};
      GuitingNest.bind(f.account);
    });
    const collect=()=>page.evaluate(()=>GuitingNest.collect(fixture.client,'ver-2',fixture.message));
    const press=name=>dlg.getByRole('button',{name,exact:true}).first().click();
    const save=async()=>{await loc('#nest-save').click();await loc('#nest-save').waitFor({state:'detached'});};
    const close=()=>loc('#nest-close').click();
    await collect();
    assert.equal(await loc('#nest-kind').inputValue(),'note');
    await page.evaluate(()=>fixture.fail=true);
    await loc('#nest-save').click();
    await loc('#nest-status').getByText(/不能确认/).waitFor();
    assert.match(await loc('#nest-text').inputValue(),/下次读到/);
    await page.evaluate(()=>fixture.fail=false);await save();
    assert.equal(await page.evaluate(()=>fixture.posts[0].id===fixture.posts[1].id),true);
    await loc('.nest-card').waitFor();
    assert.equal(await dlg.locator('img').count(),0);
    await loc('#nest-switch').click();
    assert.equal(await loc('html').getAttribute('data-nest'),'on');
    await close();
    await page.evaluate(()=>GuitingPreview.showPage('profile'));
    for(const sel of ['#profile-memory','#quota-reveal','#quota-card','[data-open-usage]','[data-open-mcp]','[data-open-connection]']){
      assert.equal(await loc('#page-profile '+sel).isVisible(),false,sel);
    }
    for(const sel of ['#profile-shared','#profile-saved','[data-open-worlds]','[data-open-appearance]']){
      assert.equal(await loc('#page-profile '+sel).isVisible(),true,sel);
    }
    await loc('#profile-shared').click();
    await dlg.locator('.nest-card').waitFor();
    await press('翻阅');
    assert.equal(await loc('.nest-card:visible').count(),1);
    assert.equal(await loc('.nest-count').innerText(),'1 / 1');
    await swipe(page,12,215);await dlg.getByRole('button',{name:'翻阅',exact:true}).waitFor();
    assert.equal(await dlg.isVisible(),true);
    await press('翻阅');await press('返回列表');
    const posts=await page.evaluate(()=>{
      for(let i=0;i<6;i++)fixture.values.push({kind:'diary',tag:'日记',id:String(i+1).repeat(32),title:'手记 '+i,text:'读到这里。'.repeat(48),day:'2026-01-10',rev:1});
      return fixture.posts.length;
    });
    for(const [label,key] of [['时间线','timeline'],['媒体柜','media'],['素材库','material'],['日记','diary']]){
      await press(label);assert.equal(await loc('#nest-body').getAttribute('data-shelf'),key);
    }
    await loc('.nest-card').nth(1).waitFor();
    const top=await loc('#nest-body').evaluate(body=>{
      body.scrollTop=180;
      const y=body.scrollTop;
      body.querySelector('.nest-reader').click();
      return y;
    });
    assert.equal(await loc('.nest-card:visible h4').innerText(),'手记 0');
    assert.ok(await loc('.nest-card:visible .nest-copy').evaluate(n=>n.scrollHeight<=n.clientHeight+1));
    await press('下一篇');
    assert.equal(await loc('.nest-card:visible h4').innerText(),'手记 1');
    await press('上一篇');await swipe(page,265,90);
    await loc('.nest-card:visible h4').getByText('手记 1').waitFor();
    await swipe(page,12,215);await dlg.getByRole('button',{name:'翻阅',exact:true}).waitFor();
    assert.equal(await loc('.nest-card:visible').count(),6);
    assert.ok(top>0);
    assert.ok(Math.abs(await loc('#nest-body').evaluate(n=>n.scrollTop)-top)<2);
    assert.equal(await page.evaluate(()=>fixture.posts.length),posts);
    await page.evaluate(()=>fixture.values.splice(1));
    await swipe(page,12,215);await dlg.waitFor({state:'hidden'});
    assert.equal(await loc('#page-profile').isVisible(),true);
    await page.evaluate(()=>GuitingPreview.showPage('list'));
    const paper=loc('#nest-paper');
    await paper.getByText('收藏',{exact:true}).click();
    await paper.getByText('已收藏').waitFor();
    await paper.getByText('存入时间线').click();
    await paper.getByText('已在时间线').waitFor();
    await paper.locator('.nest-dismiss').click();
    await paper.waitFor({state:'hidden'});
    await loc('#nest-home [data-nest-open="note"]').click();
    await press('收藏的纸条');
    await loc('.nest-card').getByText('已收藏').waitFor();
    await press('时间线');
    await loc('.nest-card').getByText('已在时间线').waitFor();
    await page.evaluate(()=>fixture.message.text='已经被改过');
    await dlg.getByText(/回到原文/).click();
    await loc('#nest-status').getByText(/版本已变化/).waitFor();
    assert.deepEqual(await page.evaluate(()=>fixture.jumps),[]);
    await page.evaluate(()=>fixture.message.text=fixture.values[0].text);
    await dlg.getByText(/回到原文/).click();
    await dlg.waitFor({state:'hidden'});
    await page.evaluate(()=>GuitingPreview.showPage('chat'));
    for(const shelf of ['media','material']){
      await collect();await loc('#nest-kind').selectOption(shelf);
      await loc('#nest-url').fill('javascript:alert(1)');
      await loc('#nest-save').click();
      await loc('#nest-status').getByText(/有效/).waitFor();
      await loc('#nest-url').fill('https://example.org/');
      if(shelf==='media')await loc('#nest-file').setInputFiles({
        name:'book.dat',mimeType:'application/octet-stream',
        buffer:require('node:fs').readFileSync(require('node:path').join(__dirname,'relic-assets','37_bat_book_page.png'))
      });
      if(shelf==='material')await loc('#nest-file').setInputFiles({name:'chapter.txt',mimeType:'text/plain',buffer:Buffer.from('test')});
      await save();
      await dlg.locator('a[rel="noopener noreferrer"]').waitFor();
      if(shelf==='media'){
        await dlg.locator('.nest-file').click();
        await dlg.locator('.nest-photo').evaluate(img=>img.decode());
        assert.ok(await dlg.locator('.nest-photo').evaluate(img=>img.naturalWidth>0));
      }
      await dlg.getByText(/回到原文/).click();await dlg.waitFor({state:'hidden'});
    }
    assert.deepEqual(await page.evaluate(()=>fixture.jumps),Array(3).fill('ver-2'));
    assert.equal(await page.evaluate(()=>fixture.posts.at(-1).file.data),'dGVzdA==');
    await page.evaluate(()=>GuitingNest.open('diary'));
    await press('写日记');await loc('#nest-text').fill('一场雨');await save();
    await loc('.nest-options summary').click();await press('编辑');
    await loc('#nest-text').fill('雨停了');
    await page.evaluate(()=>fixture.conflict=true);
    await loc('#nest-save').click();await loc('#nest-status').getByText(/另一台/).waitFor();
    assert.equal(await loc('#nest-text').inputValue(),'雨停了');
    await page.evaluate(()=>fixture.conflict=false);await save();
    await dlg.getByText('雨停了').waitFor();
    await page.setViewportSize({width:320,height:568});
    assert.equal(await loc('#nest-body').evaluate(x=>x.scrollWidth<=x.clientWidth+1),true);
    await close();
    await page.evaluate(()=>{
      fixture.values.find(r=>r.kind==='note').pinned=true;fixture.backdated=true;
      GuitingNest.open('note');
    });
    await dlg.getByText('更新的纸条').waitFor();
    assert.match(await dlg.locator('.nest-copy').first().innerText(),/下次读到/);
    await press('查看更多');
    await dlg.getByText('查看更多').waitFor({state:'hidden'});
    assert.equal(await dlg.locator('.nest-card').count(),2);
    await close();
    await page.evaluate(()=>{
      fixture.delay=true;
      GuitingNest.bind(fixture.account);GuitingNest.open('media');
    });
    await page.waitForFunction(()=>!!fixture.finish);
    await dlg.getByText(/回到原文/).waitFor();
    await page.evaluate(()=>{GuitingNest.clear();fixture.finish();});
    await page.waitForTimeout(100);
    assert.equal(await dlg.isVisible(),false);
    assert.equal(await paper.textContent(),'');
    assert.equal(await loc('#nest-whisper').textContent(),'');
    assert.equal(await loc('#nest-body').textContent(),'');
    assert.equal(await page.evaluate(()=>JSON.stringify(localStorage).includes('下次读到')),false);
    assert.deepEqual(errors,[]);
  }finally{await browser?.close();server.closeAllConnections();server.close();}
});

for(const engine of [chromium,webkit])test('Profile navigation, disconnected guidance and quiet reset in '+engine.name(),async()=>{
  const server=createPreview({fixture:false});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const origin='http://127.0.0.1:'+server.address().port;
  let browser;
  try{
    browser=await engine.launch({headless:true});
    const ctx=await browser.newContext({viewport:{width:320,height:568},isMobile:true,hasTouch:true,serviceWorkers:'block'});
    const errors=[],privateCalls=[];
    await ctx.route('**/*',r=>{
      const url=new URL(r.request().url());
      if(url.origin!==origin||url.pathname.includes('/relay/')){privateCalls.push(url.pathname);return r.abort();}
      return r.continue();
    });
    const p=await ctx.newPage(),loc=s=>p.locator(s),tap=s=>loc(s).tap();
    p.setDefaultTimeout(8000);p.on('pageerror',e=>errors.push(e.message));
    await p.goto(origin+'/design-preview/');
    assert.deepEqual(await loc('#rd-dock button').evaluateAll(bs=>bs.map(b=>b.textContent.trim())),['聊天','记忆','我们','设置']);
    const settings='#rd-dock [data-relic-action="settings"]';
    await tap(settings);
    assert.equal(await loc('#profile-title').innerText(),'我的');
    for(const width of [320,390,1024]){
      await p.setViewportSize({width,height:650});
      assert.ok(await loc('#page-profile,.profile-shortcuts button').evaluateAll(els=>els.every(e=>e.scrollWidth<=e.clientWidth+1)));
    }
    await p.setViewportSize({width:320,height:568});
    for(const id of ['mirror','moment','shared','memory']){
      await tap('#profile-'+id);
      assert.ok(await loc('#profile-help').isVisible());
      assert.equal(await loc('dialog[open]').count(),0);
    }
    await tap('#profile-connect');await loc('#connection-dialog').waitFor();
    await loc('#connection-dialog').evaluate(d=>d.close());
    await tap('#profile-saved');
    assert.equal(await loc('#saved-return-label').textContent(),'我的');
    await tap('#page-saved .workspace-back');
    assert.ok(await loc('#profile-saved').evaluate(e=>e===document.activeElement));
    await tap('#quota-reveal');assert.ok(await loc('#quota-card').isVisible());
    assert.equal(await loc('html').getAttribute('data-home-mode'),'cozy');
    await tap('#page-profile .workspace-back');await tap(settings);
    assert.equal(await loc('#quota-card').isVisible(),false);
    assert.equal(await loc('#quota-reveal').getAttribute('aria-expanded'),'false');
    await tap('#page-profile .workspace-back');await tap('[data-relic-action=saved]');
    assert.equal(await loc('#saved-return-label').textContent(),'桌面');
    await tap('#page-saved .workspace-back');assert.ok(await loc('#page-desktop').isVisible());
    assert.deepEqual(errors,[]);assert.deepEqual(privateCalls,[]);
  }finally{await browser?.close();server.closeAllConnections();server.close();}
});

for(const engine of [chromium,webkit]) test('A quiet envelope is opened only on request in '+engine.name(),{timeout:45000},async()=>{
  const server=createPreview({fixture:false});
  await new Promise(done=>server.listen(0,'127.0.0.1',done));
  let browser;
  try{
    const origin='http://127.0.0.1:'+server.address().port;
    browser=await engine.launch({headless:true});
    const page=await browser.newPage({viewport:{width:390,height:844},timezoneId:'Asia/Singapore',
      hasTouch:true,isMobile:true,serviceWorkers:'block'});
    const errors=[],external=[];
    page.on('pageerror',e=>errors.push(e.message));
    page.setDefaultTimeout(7000);
    const loc=s=>page.locator(s);
    await page.route('**/*',r=>{
      const u=new URL(r.request().url());
      if(u.hostname==='example.org')external.push(u.href);
      return u.origin===origin?r.continue():r.abort();
    });
    await page.goto(origin+'/design-preview/?page=desktop');
    await page.evaluate(async()=>{
      const f=window.mail={posts:[],hits:0,enabled:false,rev:0,arrived:false};
      const msg={id:23,text:'晚一点再听吧',from:'human'};
      f.item={id:'b'.repeat(32),kind:'note',created:'2026-12-16T16:41:00Z',day:'2026-12-17',tag:'音乐',
        creator:'ai',proactive:true,origin:'wake',viewed:false,rev:1,title:'等雨停的时候',
        text:'你说过喜欢大提琴低下去的那一小段。我把它留在这儿了。',url:'https://example.org/song',
        source:{conversationId:'main',sessionId:'main-2',messageId:23,role:'human',title:'上次对话',
          textHash:await GuitingHomeData.hashText(msg.text),imageHash:'',imageCount:0}};
      f.pin={id:'c'.repeat(32),day:'2026-12-15',tag:'小记录',kind:'note',text:'记得去取洗好的照片。',pinned:true,rev:1};
      const response=(v,status=200)=>new Response(JSON.stringify({ok:status===200,contract_version:1,...v}),{status});
      const pref=()=>({enabled:f.enabled,rev:f.rev});
      GuitingNest.bind({openReference:async({source},guard)=>{
        if(guard()&&source.sessionId==='main-2'&&source.role==='human'&&source.messageId===23&&
           await GuitingHomeData.matchesFavorite(source,msg))f.hits++;
        else throw Error('reference_changed');
      },request:async(path,opt)=>{
        if(!path.startsWith('/app/nest')||opt.cache!=='no-store')throw Error('unexpected request');
        if(opt.method==='POST'){
          const b=JSON.parse(opt.body);f.posts.push(b);
          if(b.op==='giving'){
            if(b.rev!==f.rev)throw Error('conflict');
            f.enabled=b.value;f.rev++;return response({giving:pref()});
          }
          if(f.fail)throw Error('offline');
          if(b.rev!==f.item.rev||b.id!==f.item.id)throw Error('wrong item');
          if(b.op==='view')f.item.viewed=true;
          else{f.item[b.op==='star'?'starred':'on_line']=b.value;f.item.rev++;}
          return response({item:f.item});
        }
        const tab=new URL(path,location.href).searchParams.get('tab');
        const item=f.item.viewed?f.item:{...f.item,text:'',title:'',url:''};
        const left=f.enabled&&f.arrived&&!item.viewed?item:null;
        const items=tab==='home'?(f.pinned?[f.pin]:[]):tab==='note'?(f.arrived?[item]:[]):[];
        return response({items,left,giving:pref(),next:''});
      }});
      window.GuitingLive={...window.GuitingLive,active:true};
      window.GuiTingProviderHost={...window.GuiTingProviderHost,authenticated:()=>true};
      GuitingPreview.showPage('desktop');
      window.dispatchEvent(new CustomEvent('guiting:auth-change',{detail:{connected:true}}));
    });
    const widget=loc('#rd-us-widget'),close=loc('#nest-close');
    const toggle=loc('.nest-giving'),seal=loc('.nest-seal'),card=loc('.nest-letter');
    const posts=()=>page.evaluate(()=>mail.posts.map(p=>p.op));
    const refresh=changes=>page.evaluate(fields=>{Object.assign(mail,fields);window.dispatchEvent(new Event('online'));},changes);
    await widget.tap();
    await toggle.waitFor();
    assert.equal(await toggle.getAttribute('aria-checked'),'false');
    await toggle.tap();
    await loc('.nest-giving[aria-checked=true]').waitFor();
    await close.tap();
    await refresh({arrived:true});
    await loc('#rd-us-widget[data-left]').waitFor();
    assert.match(await widget.innerText(),/给你留了一首歌/);
    await refresh({pinned:true});
    await loc('#nest-whisper').getByText('记得去取洗好的照片。').waitFor();
    await widget.tap();
    await seal.waitFor();
    assert.equal(await loc('.nest-letter').count(),1);
    assert.equal(await loc('.nest-letter a').count(),0);
    assert.doesNotMatch(await card.textContent(),/等雨停|大提琴/);
    await loc('.nest-reader').tap();
    await swipe(page,12,215);
    await loc('.nest-reader[aria-pressed=false]').waitFor();
    assert.equal(await seal.isVisible(),true);
    assert.doesNotMatch(await card.textContent(),/等雨停|大提琴/);
    assert.deepEqual(await posts(),['giving']);
    await close.tap();
    await page.evaluate(()=>GuitingPreview.showPage('list'));
    await loc('.nest-invitation').tap();
    await seal.waitFor();
    await refresh({fail:true});
    await seal.tap();
    await loc('#nest-status').getByText(/暂时拆不开/).waitFor();
    assert.equal(await seal.isVisible(),true);
    await refresh({fail:false});
    await seal.tap();
    await card.getByText(/大提琴/).waitFor();
    assert.deepEqual(await posts(),['giving','view','view']);
    assert.equal(await card.getByText('编辑',{exact:true}).count(),0);
    assert.equal(await card.locator('a').getAttribute('rel'),'noopener noreferrer');
    assert.equal(await card.locator('a').getAttribute('href'),'https://example.org/song');
    await loc('#rd-us-widget[data-left]').waitFor({state:'detached'});
    assert.equal(await loc('#nest-whisper').textContent(),'记得去取洗好的照片。');
    await page.setViewportSize({width:320,height:630});
    assert.ok(await loc('#nest-body').evaluate(x=>x.scrollWidth<=x.clientWidth+1));
    await card.getByText('收藏',{exact:true}).tap();
    await card.getByText('已收藏',{exact:true}).waitFor();
    await card.getByText('存入时间线',{exact:true}).tap();
    await card.getByText('已在时间线',{exact:true}).waitFor();
    await card.getByText(/回到原文/).tap();
    await loc('#nest-dialog').waitFor({state:'hidden'});
    assert.equal(await page.evaluate(()=>mail.hits),1);
    await page.evaluate(()=>GuitingNest.open('note'));
    await toggle.tap();
    await loc('.nest-giving[aria-checked=false]').waitFor();
    await card.getByText(/大提琴/).waitFor();
    await page.evaluate(()=>{
      window.GuitingPrivacy={...window.GuitingPrivacy,sensitive:s=>s==='main'};
      window.dispatchEvent(new Event('guiting:privacy-change'));
    });
    await card.waitFor({state:'detached'});
    assert.deepEqual(await posts(),['giving','view','view','star','timeline','giving']);
    await page.evaluate(()=>GuitingNest.clear());
    assert.equal(await loc('#nest-body').textContent(),'');
    assert.deepEqual(external,[]);
    assert.deepEqual(errors,[]);
  }finally{
    await browser?.close();
    server.close();
  }
});

for(const engine of [chromium,webkit])test('Select exactly one wake target from the signed-in chat in '+engine.name(),{timeout:45000},async()=>{
  const server=createPreview({fixture:false}),serve=server.listeners('request')[0],errors=[],writes=[];
  const sessions=[{id:'native',provider:'codex',title:'夜读'},{id:'ordinary',provider:'api',title:'日常'}];
  let target={mode:'api',sid:'',rev:0},enabled=false,problem='',browser,surf=false,surf_rev=0,attention=false,attention_rev=0;
  let choiceReads=0;
  const permissions={muted:false,allow:false,follow:false,pending:false,rev:0};
  server.removeAllListeners('request');server.on('request',async(req,res)=>{
    const u=new URL(req.url,'http://localhost');
    if(!u.pathname.startsWith('/relay/'))return serve(req,res);
    const p=u.pathname.slice(6),json=(v,status=200)=>res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store'}).end(JSON.stringify(v));
    if(req.headers.authorization!=='Bearer wake-fixture'&&u.searchParams.get('token')!=='wake-fixture')return json({},401);
    if(p==='/app/provider/capabilities')return json({contract_version:1,web_sessions:{provider_immutable:true,providers:{api:{},codex:{}}}});
    if(p==='/app/sessions')return json({sessions,active_session:'native',legacy_available:false});
    if(p==='/app/conversation-versions')return json({ok:true,versions:[],selections:[]});
    if(p==='/app/stream'){res.writeHead(200,{'Content-Type':'text/event-stream'});res.write(': ready\n\n');return;}
    if(p==='/app/history')return json({messages:[]});
    if(p==='/app/nest')return json({ok:true,contract_version:1,items:[],next:''});
    if(p==='/app/nest/chat-choices'){
      if(req.method==='GET'){
        choiceReads++;
        return json({ok:true,contract_version:1,...permissions});
      }
      const bytes=[];for await(const chunk of req)bytes.push(chunk);
      const q=JSON.parse(Buffer.concat(bytes));
      if(q.op==='get')return json({},405);
      if(q.op!=='get'){
        if(q.rev!==permissions.rev)return json({ok:false,error:'changed'},409);
        permissions[q.op]=q.value;permissions.rev++;
      }
      return json({ok:true,contract_version:1,...permissions});
    }
    if(p==='/app/nest/wake'){
      if(req.method==='POST'){
        const bytes=[];for await(const chunk of req)bytes.push(chunk);
        const data=JSON.parse(Buffer.concat(bytes));writes.push(data);
        if(problem)return json({ok:false,error:problem},409);
        if('attention' in data){attention=data.attention;attention_rev++;}
        else if('surf' in data){surf=data.surf;surf_rev++;}else target={...data,rev:data.rev+1};
      }
      return json({ok:true,contract_version:1,target,enabled,surf,surf_rev,surf_ready:true,attention,attention_rev});
    }
    if(p==='/app/brain')return json({target:'loop'});
    if(p==='/provider/status')return json({connected:false});
    if(p==='/provider/models')return json({models:[]});
    return json({error:'unsupported'},404);
  });
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const origin='http://127.0.0.1:'+server.address().port;
  try{
    browser=await engine.launch({headless:true});
    const ctx=await browser.newContext({viewport:{width:320,height:640},isMobile:true,hasTouch:true,serviceWorkers:'block'});
    await ctx.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
    await ctx.addInitScript(apiBase=>window.GUITING_CONFIG={apiBase},origin+'/relay');
    const page=await ctx.newPage(),loc=s=>page.locator(s),dlg=loc('#nest-dialog'),status=loc('#nest-status');
    page.setDefaultTimeout(6500);page.on('pageerror',e=>errors.push(e.message));
    await page.goto(origin+'/design-preview/?page=chat');
    await page.evaluate(base=>GuitingLogin.remember(base,'wake-fixture'),origin+'/relay');await page.reload();
    await loc('#live-toolbar[data-status=online]').waitFor({state:'attached'});
    const open=async()=>{
      await loc('#chat-more').tap();await loc('#session-wake').tap();await loc('.nest-wake-current').waitFor();
      assert.equal(await loc('#nest-switch').isVisible(),false);
      assert.equal(await loc('.nest-wake-option[aria-pressed=true]').count(),1);
      assert.equal(await page.evaluate(()=>['#nest-body','#nest-dialog','.nest-wake-current','.nest-wake-option'].every(q=>{
        const el=document.querySelector(q);return el.scrollWidth<=el.clientWidth+1;
      })),true);
    };
    const choice=text=>loc('.nest-wake-option').filter({hasText:text});
    await open();
    assert.match(await dlg.textContent(),/服务器总开关未开启/);
    assert.equal(await choice('原有 API 会话').isDisabled(),true);
    assert.equal(writes.length,0);
    problem='wake_unavailable';await choice('当前 Codex 会话').tap();
    await status.getByText(/请先完成/).waitFor();
    assert.equal(await choice('原有 API 会话').isDisabled(),true);
    problem='';await choice('当前 Codex 会话').tap();await status.getByText(/选择已保存，服务器总开关仍未开启/).waitFor();
    assert.deepEqual(writes.at(-1),{mode:'codex',sid:'native',rev:0});
    assert.equal(await choice('当前 Codex 会话').isDisabled(),true);
    await loc('#nest-close').tap();
    enabled=true;await open();
    assert.match(await dlg.innerText(),/Codex · 夜读/);
    assert.match(await dlg.innerText(),/服务器总开关已开启/);
    assert.equal(writes.length,2);
    problem='changed';await choice('暂停自唤醒').tap();await status.getByText(/另一台设备/).waitFor();
    problem='';await choice('暂停自唤醒').tap();await status.getByText(/选择已保存/).waitFor();
    assert.deepEqual(writes.at(-1),{mode:'paused',sid:'',rev:1});
    await choice('原有 API 会话').tap();await loc('.nest-wake-current h3').getByText('原有 API 会话').waitFor();
    assert.deepEqual(writes.at(-1),{mode:'api',sid:'',rev:2});
    const cues=dlg.getByRole('switch',{name:'持续情境与字条'});
    assert.equal(await cues.getAttribute('aria-checked'),'false');
    await dlg.getByText('醒来可以做什么').tap();
    assert.equal(await loc('#nest-body').evaluate(el=>el.scrollWidth<=el.clientWidth+1),true);
    await cues.tap();await status.getByText(/已开启，随自唤醒/).waitFor();
    assert.deepEqual(writes.at(-1),{attention:true,attention_rev:0});
    assert.equal(await cues.getAttribute('aria-checked'),'true');
    page.once('dialog',d=>d.dismiss());await cues.tap();
    assert.equal(await cues.getAttribute('aria-checked'),'true');
    page.once('dialog',d=>d.accept());await cues.tap();await status.getByText(/已关闭并清空/).waitFor();
    assert.deepEqual(writes.at(-1),{attention:false,attention_rev:1});
    assert.equal(await choice('原有 API 会话').isDisabled(),true);
    const surfSwitch=dlg.getByRole('switch',{name:'主动冲浪'});
    assert.equal(await surfSwitch.getAttribute('aria-checked'),'false');
    await surfSwitch.tap();await status.getByText(/冲浪偏好已保存/).waitFor();
    assert.deepEqual(writes.at(-1),{surf:true,surf_rev:0});
    assert.equal(await surfSwitch.getAttribute('aria-checked'),'true');
    assert.equal(await choice('原有 API 会话').isDisabled(),true);
    await surfSwitch.tap();await status.getByText(/已关闭主动冲浪/).waitFor();
    assert.equal(choiceReads,0);
    await loc('#nest-close').tap();await loc('#chat-more').tap();await loc('#session-choices').tap();
    for(const name of ['续话标记','允许晏川主动开启禁言','禁言模式']){
      const sw=dlg.getByRole('switch',{name,exact:true});
      await sw.waitFor();assert.equal(await sw.getAttribute('aria-checked'),'false');
      await sw.tap();await dlg.getByRole('switch',{name,exact:true,checked:true}).waitFor();
    }
    await loc('#nest-close').tap();
    await loc('.nest-chat-mute-badge').waitFor();
    await loc('#message-input').fill('文字留在这里');
    await loc('#send-button').tap();
    assert.equal(await loc('#message-input').inputValue(),'文字留在这里');
    await loc('.nest-chat-mute-badge').tap();await loc('.nest-chat-mute-badge').waitFor({state:'hidden'});
    assert.equal(permissions.muted,false);
    await open();
    await page.evaluate(()=>window.dispatchEvent(new Event('guiting:privacy-change')));
    await dlg.waitFor({state:'hidden'});
    assert.equal(await loc('.nest-wake-option').count(),0);
    assert.equal(await loc('#nest-switch').evaluate(b=>b.hidden),false);
    assert.deepEqual(errors,[]);
  }finally{await browser?.close();server.closeAllConnections();server.close();}
});

for(const engine of [chromium,webkit])test('Unfinished thoughts are optional, private and individually managed in '+engine.name(),{timeout:50000},async()=>{
  const server=createPreview({fixture:false});
  await new Promise(done=>server.listen(0,'127.0.0.1',done));
  let browser;
  try{
    const origin='http://127.0.0.1:'+server.address().port;
    browser=await engine.launch();
    const page=await browser.newPage({viewport:{width:320,height:660},timezoneId:'Asia/Singapore',hasTouch:true,isMobile:true,serviceWorkers:'block'});
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(6500);
    await page.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
    await page.goto(origin+'/design-preview/?page=desktop');
    await page.evaluate(()=>{
      const f=window.laterFixture={posts:[],refs:[],setting:{enabled:false,rev:0}};
      const item={id:'a'.repeat(32),state:'pending',text:'想问问，那段小提琴的尾声听起来像什么。',trigger:'小提琴',
        rev:1,allowed:false,source:{sessionId:'s1',conversationId:'s',messageId:21,role:'human'},provider:'api',created:'2026-12-17T00:10:00Z'};
      const past={...item,id:'b'.repeat(32),state:'mentioned',provider:'codex',text:'这件事我想当面讲给你。',mentioned:{sessionId:'s2',messageId:27,role:'ai'}};
      const locked={...item.source,sessionId:'hidden'};
      f.items=[item,{...item,id:'c'.repeat(32),text:'想分享一张雨后的小照片。',allowed:true},past,
        {...item,text:'不显示来源上锁的内容',source:locked},{...past,text:'不显示提起时上锁的内容',mentioned:locked}];
      window.GuitingPrivacy={...window.GuitingPrivacy,sensitive:id=>id==='hidden'};
      const reply=(v,status=200)=>new Response(JSON.stringify({ok:status===200,contract_version:1,...v}),{status});
      GuitingNest.bind({request:async(path,opt)=>{
        if(opt.cache!=='no-store')throw Error('cache');
        if(!path.startsWith('/app/nest/later'))return reply({giving:{enabled:true,rev:3},items:[],next:''});
        if(opt.method==='POST'){
          const b=JSON.parse(opt.body);f.posts.push(b);
          const r=b.id?f.items.find(x=>x.id===b.id):f.setting;
          if(r.rev!==b.rev)return reply({error:'changed'},409);
          r.rev++;
          if(b.op==='enabled'){r.enabled=b.value;return reply({setting:r});}
          if(b.op==='allow')r.allowed=b.value;
          else{r.state=b.op==='resolve'?'resolved':'dismissed';r.allowed=false;}
          return reply({item:r});
        }
        const q=new URL(path,location.href).searchParams;
        const archive=q.get('view')==='archive';
        const items=f.items.filter(x=>(x.state==='pending')!==archive);
        if(f.hold)await new Promise(done=>{f.release=done;});
        if(archive&&!q.get('before'))return reply({setting:f.setting,items:items.slice(0,1),next:'2'});
        return reply({setting:f.setting,items:archive?items.slice(1):items,next:''});
      },openReference:async({source},guard)=>{if(guard())f.refs.push(source.messageId);}});
      GuitingNest.open('note');
    });
    const dialog=page.locator('#nest-dialog'),cards=dialog.locator('article'),body=page.locator('#nest-body');
    const tap=label=>dialog.getByRole('button',{name:label,exact:true}).tap();
    const fit=async()=>assert.equal(await body.evaluate(x=>x.scrollWidth<=x.clientWidth&&[...x.querySelectorAll('button:not([hidden])')].every(b=>b.scrollWidth<=b.clientWidth+1)),true);
    const master=dialog.getByRole('switch',{name:'允许晏川留下未说完的话',exact:true});
    const first=cards.first(),allow=first.getByRole('switch');
    await dialog.locator('#nest-giving-help').waitFor();await fit();await tap('未说完');
    await master.waitFor();assert.equal(await master.getAttribute('aria-checked'),'false');
    assert.equal(await cards.count(),2);assert.doesNotMatch(await body.innerText(),/不显示/);
    assert.deepEqual(await page.evaluate(()=>laterFixture.posts),[]);
    await fit();await master.tap();await master.and(dialog.locator('[aria-checked=true]')).waitFor();
    await allow.tap();await allow.and(dialog.locator('[aria-checked=true]')).waitFor();
    await page.evaluate(()=>laterFixture.items[0].rev++);await allow.tap();
    await dialog.getByText(/另一处刚更新/).waitFor();
    assert.equal(await allow.getAttribute('aria-checked'),'true');
    await first.getByText('当时的对话 ›').tap();await dialog.waitFor({state:'hidden'});
    await page.evaluate(()=>GuitingNest.open('note'));await tap('未说完');
    await master.tap();await master.and(dialog.locator('[aria-checked=false]')).waitFor();
    assert.equal(await cards.count(),2);
    const cancel=page.waitForEvent('dialog').then(d=>d.dismiss());
    await Promise.all([cancel,first.getByText('不再提').tap()]);assert.equal(await cards.count(),2);
    page.on('dialog',d=>d.accept());await first.getByText('不再提').tap();
    await dialog.getByText('已设为不再提。').waitFor();assert.equal(await cards.count(),1);
    await first.getByText('聊完了').tap();await dialog.getByText('这件事已聊完。').waitFor();
    assert.equal(await cards.count(),0);await tap('已提过与已关闭');await tap('查看更多');
    await dialog.getByText('提起的那一刻 ›').waitFor();
    assert.equal(await cards.count(),3);assert.doesNotMatch(await body.innerText(),/不显示/);await fit();
    await dialog.getByText('提起的那一刻 ›').tap();await dialog.waitFor({state:'hidden'});
    assert.deepEqual(await page.evaluate(()=>laterFixture.refs),[21,27]);
    assert.deepEqual(await page.evaluate(()=>laterFixture.posts.map(b=>b.op)),['enabled','allow','allow','enabled','dismiss','resolve']);
    await page.evaluate(()=>GuitingNest.open('note'));
    await dialog.locator('[aria-label="允许晏川主动留东西"][aria-checked=true]').waitFor();
    await tap('未说完');await tap('已提过与已关闭');await cards.first().waitFor();
    await page.evaluate(()=>window.dispatchEvent(new Event('guiting:privacy-change')));
    assert.equal(await body.textContent(),'');await dialog.waitFor({state:'hidden'});
    await page.evaluate(()=>{laterFixture.hold=true;GuitingNest.open('note');});await tap('未说完');
    await page.waitForFunction(()=>!!laterFixture.release);
    await page.evaluate(()=>{GuitingNest.clear();laterFixture.release();});
    await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
    assert.equal(await body.textContent(),'');
    assert.equal(await page.evaluate(()=>JSON.stringify(localStorage).includes('小提琴')),false);
    assert.deepEqual(errors,[]);
  }finally{await browser?.close();server.closeAllConnections();server.close();}
});

for(const engine of [chromium,webkit])test('Independent inbox, timeline, favorite and letter memo in '+engine.name(),{timeout:160000},async()=>{
  const server=createPreview({fixture:false});
  await new Promise(done=>server.listen(0,'127.0.0.1',done));
  const origin='http://127.0.0.1:'+server.address().port;
  let browser;
  try{
    browser=await engine.launch({headless:true});
    const page=await browser.newPage({viewport:{width:390,height:844},hasTouch:true,isMobile:true,
      timezoneId:'Asia/Singapore',serviceWorkers:'block',reducedMotion:'reduce'});
    page.setDefaultTimeout(22000);
    const a='a'.repeat(32),b='b'.repeat(32),errors=[],posts=[],decisions=[],questions=[];
    const paper={id:a,kind:'note',day:'2026-12-24',text:'灯下的那一页。',title:'',tag:'小记录',url:'',
      pinned:true,starred:true,on_line:true,rev:3};
    const letter={id:b,kind:'note',day:'2026-12-23',tag:'纸条',created:'2026-12-23T13:20:00Z',
      creator:'ai',proactive:true,origin:'wake',viewed:false,title:'',url:'',text:'',rev:1};
    const versions={home:{...paper},star:{...paper},timeline:{...paper},note:{...paper}};
    const mock=(tab,payload)=>{
      if(!payload){
        const items=versions[tab].removed?[]:[versions[tab]];
        if(tab==='note')items.push(letter);
        return {items,next:'',pinned_note:tab==='note'&&!versions.note.removed?versions.note:null};
      }
      if(payload.op==='view')return {item:Object.assign(letter,{text:'钥匙放在窗边。',viewed:true})};
      if(payload.op==='memo')return {item:Object.assign(letter,{memo:payload.memo,rev:++letter.rev})};
      const item=versions[payload.shelf];
      assert.equal(item.rev,payload.rev);
      for(const copy of Object.values(versions))copy.rev++;
      if(payload.op==='edit')item.text=payload.text;
      else if(payload.op==='delete'){
        item.removed=true;
        return {deleted:a,shelf:payload.shelf,rev:item.rev};
      }else if(payload.op==='restore')item.removed=false;
      return {item};
    };
    page.on('pageerror',e=>errors.push(e.message));
    page.on('dialog',async d=>{questions.push(d.message());if(decisions.shift())await d.accept();else await d.dismiss();});
    await page.route('**/*',async route=>{
      const req=route.request(),u=new URL(req.url());
      if(u.origin!==origin)return route.abort();
      if(u.pathname!=='/relay/app/nest')return route.continue();
      const payload=req.postDataJSON();
      if(payload)posts.push(payload);
      const result=mock(u.searchParams.get('tab'),payload);
      await route.fulfill({json:{ok:true,contract_version:1,...result}});
    });
    await page.goto(origin+'/design-preview/');
    await page.evaluate(()=>{
      GuitingNest.bind({request(path,opt){
        if(!/^\/app\/nest(\?|$)/.test(path)||opt.cache!=='no-store')throw Error('Unexpected write');
        return fetch('/relay'+path,opt);
      }});
      GuitingNest.open('note');
    });
    const find=s=>page.locator(s),box=find('#nest-dialog');
    const card=id=>find('[data-entry="'+id+'"]');
    const act=(within,name)=>within.getByRole('button',{name,exact:true}).tap();
    const open=(id,name)=>card(id).locator('summary').tap().then(()=>act(card(id),name));
    const verify=async(label)=>{
      assert.ok(await find('#nest-body').evaluate(el=>el.scrollWidth<=el.clientWidth+1),label);
      if(process.env.MAIL_SHOTS)await page.screenshot({path:require('node:path').join(process.env.MAIL_SHOTS,engine.name()+'-'+label+'.png')});
    };
    const text=(id,s)=>card(id).locator('.nest-copy').filter({hasText:s}).waitFor();
    const edit=async next=>{
      await open(a,'编辑');await find('#nest-text').fill(next);await find('#nest-save').tap();await text(a,next);
    };
    await text(a,paper.text);assert.doesNotMatch(await card(b).textContent(),/钥匙|备注/);
    await edit('只在信箱。');
    await act(box,'时间线');await text(a,paper.text);await edit('只在时间线。');
    await act(box,'纸条');await text(a,'只在信箱。');
    await act(box,'收藏的纸条');await text(a,paper.text);
    await act(box,'所有纸条');await text(a,'只在信箱。');
    decisions.push(false,true);
    await open(a,'删除');assert.equal(posts.filter(p=>p.op==='delete').length,0);
    await act(card(a),'删除');await find('.nest-undo').waitFor();
    await card(b).waitFor();assert.equal(await card(a).count(),0);await verify('removed');
    assert.match(questions.at(-1),/仅从信箱/);
    await act(box,'撤销');await text(a,'只在信箱。');
    await act(box,'时间线');await text(a,'只在时间线。');
    decisions.push(true);await open(a,'删除');await find('.nest-empty').waitFor();
    assert.match(questions.at(-1),/仅从时间线/);await act(box,'撤销');await text(a,'只在时间线。');
    await act(box,'纸条');await text(a,'只在信箱。');
    await find('.nest-seal').tap();await text(b,'钥匙放在窗边。');
    await open(b,'添加备注');
    const memo=find('#nest-memo-text');await memo.fill('下次记得带上它。');
    await verify('editor');
    await find('#nest-save').tap();
    await card(b).locator('.nest-memo p').filter({hasText:'下次记得带上它。'}).waitFor();
    await page.setViewportSize({width:320,height:640});
    await page.evaluate(()=>document.documentElement.dataset.relicTheme='hannibal');
    await card(b).scrollIntoViewIfNeeded();await verify('memo');
    await open(b,'编辑备注');await memo.fill('');await find('#nest-save').tap();
    await text(b,'钥匙放在窗边。');assert.equal(await card(b).locator('.nest-memo').count(),0);
    decisions.push(true);await open(a,'删除');await find('.nest-undo').waitFor();await card(b).waitFor();
    await find('#nest-close').tap();await page.evaluate(()=>GuitingNest.open('note'));
    await text(b,'钥匙放在窗边。');assert.equal(await card(a).count(),0);assert.equal(await find('.nest-undo').count(),0);
    await act(box,'收藏的纸条');await text(a,paper.text);
    await act(box,'时间线');await text(a,'只在时间线。');
    assert.equal(await find('#nest-paper .nest-hand').textContent(),paper.text);
    assert.deepEqual(posts.filter(p=>p.op==='edit').map(p=>p.shelf),['note','timeline']);
    assert.ok(posts.filter(p=>p.op==='memo').every(p=>!('text' in p)&&p.id===b&&p.shelf==='note'));
    assert.deepEqual(posts.filter(p=>p.op==='delete').map(p=>p.shelf),['note','timeline','note']);
    assert.equal(await page.evaluate(()=>JSON.stringify(localStorage).includes('下次记得带上它')),false);
    assert.deepEqual(errors,[]);
  }finally{await browser?.close();server.closeAllConnections();server.close();}
});

for(const engine of [chromium,webkit])test('Chat rhythm on mobile, private signals and single-receipt bursts in '+engine.name(),{timeout:120000},async()=>{
  const server=createPreview({fixture:false}),serve=server.listeners('request')[0],errors=[],signals=[],sent=[];
  const pace={rev:0,split:false,burst:false,hesitation:false};
  const sid='chat-rhythm',opts={rev:0,muted:false,allow:false,pending:false,follow:false,rhythm:pace};
  let browser;
  const at='2026-01-02T01:02:03Z';
  const messages=[{id:1,kind:'reply',from:'ai',ts:at,text:'这里|||原样',meta:{api_session:sid}}];
  server.removeAllListeners('request');server.on('request',async(req,res)=>{
    const url=new URL(req.url,'http://local');
    if(!url.pathname.startsWith('/relay/'))return serve(req,res);
    const path=url.pathname.slice(6),json=(v,status=200)=>res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store'}).end(JSON.stringify(v));
    if(req.headers.authorization!=='Bearer fixture'&&url.searchParams.get('token')!=='fixture')return json({},401);
    if(path==='/app/provider/capabilities')return json({contract_version:1,web_sessions:{provider_immutable:true,providers:{api:{},codex:{}}}});
    if(path==='/app/sessions')return json({sessions:[{id:sid,title:'日常',provider:engine===webkit?'codex':'api'}],active_session:sid,legacy_available:false});
    if(path==='/app/conversation-versions')return json({ok:true,versions:[],selections:[]});
    if(path==='/app/stream'){res.writeHead(200,{'Content-Type':'text/event-stream'});res.write(': ready\n\n');return;}
    if(path==='/app/history')return json({messages:messages.filter(m=>m.id>Number(url.searchParams.get('since'))),chat_rhythm:pace});
    if(path==='/app/nest')return json({ok:true,contract_version:1,items:[],next:''});
    if(path==='/app/brain')return json({target:'loop'});
    if(path==='/provider/status')return json({connected:false});
    if(path==='/provider/models')return json({models:[]});
    const bytes=[];for await(const b of req)bytes.push(b);
    if(Buffer.concat(bytes).toString().includes('DRAFT'))errors.push('draft leaked');
    if(path==='/app/nest/chat-choices'){
      if(req.method==='POST'){
        const v=JSON.parse(Buffer.concat(bytes));
        if(v.op==='input'){signals.push(v);return json({ok:true});}
        if(v.rev!==pace.rev||!Object.hasOwn(pace,v.op))return json({},409);
        pace[v.op]=v.value;pace.rev++;
      }
      return json({ok:true,contract_version:1,...opts});
    }
    if(path==='/app/send'){
      const data=JSON.parse(Buffer.concat(bytes));sent.push(data);
      const id=messages.length+1;
      messages.push({id,from:'human',kind:'user',ts:at,text:data.text,
        meta:{api_session:sid,client_request_id:data.client_request_id,chat_batch:data.chat_batch}});
      messages.push({id:id+1,from:'ai',kind:'reply',ts:at,text:'慢慢说\n\n🌕',
        meta:{api_session:sid,chat_parts:[3,1],finish_reason:'completed'}});
      return json({ok:true,id});
    }
    return json({},404);
  });
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const origin='http://127.0.0.1:'+server.address().port;
  const wait=async fn=>{for(let i=0;i<100;i++){if(fn())return;await new Promise(r=>setTimeout(r,60));}assert.fail('missing '+fn);};
  try{
    browser=await engine.launch({headless:true});
    const ctx=await browser.newContext({viewport:{width:360,height:780},isMobile:true,hasTouch:true,serviceWorkers:'block'});
    await ctx.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
    await ctx.addInitScript(apiBase=>window.GUITING_CONFIG={apiBase},origin+'/relay');
    const page=await ctx.newPage(),loc=s=>page.locator(s),input=loc('#message-input');
    page.setDefaultTimeout(16000);page.setDefaultNavigationTimeout(35000);page.on('pageerror',e=>errors.push(e.message));
    await page.goto(origin+'/design-preview/?page=chat');
    await page.evaluate(base=>GuitingLogin.remember(base,'fixture'),origin+'/relay');await page.reload();
    const connected=()=>loc('#live-toolbar[data-status=online]').waitFor({state:'attached'});
    await connected();await loc('#messages [data-message-id="1"]').waitFor();
    await input.fill('DRAFT');await input.fill('');assert.equal(signals.length,0);
    await loc('#chat-more').tap();await loc('#session-choices').tap();
    for(const name of ['分段气泡','等你说完','欲言又止']){
      const sw=loc('#nest-dialog').getByRole('switch',{name,exact:true});
      await sw.waitFor();assert.equal(await sw.getAttribute('aria-checked'),'false');
      await sw.tap();await loc('#nest-dialog').getByRole('switch',{name,exact:true,checked:true}).waitFor();
      assert.equal(await sw.evaluate(n=>n.scrollWidth<=n.clientWidth+1&&n.querySelector('span').clientWidth>120),true);
    }
    await loc('#nest-close').tap();
    await input.fill('DRAFT');await wait(()=>signals.some(e=>e.kind==='typing'));
    await input.fill('');await input.fill('DRAFT');await page.waitForTimeout(3250);
    assert.equal(signals.some(e=>e.kind==='clear'),false);
    await input.fill('');await wait(()=>signals.some(e=>e.kind==='clear'));
    assert.equal(signals.find(e=>e.kind==='clear').size,'一小句');
    // Trigger exactly the 90-second inactivity callback, without advancing network timeouts.
    await page.evaluate(()=>{
      const schedule=window.setTimeout;
      window.setTimeout=(fn,ms,...args)=>{
        if(ms===90000)window.pendingIdle=fn;
        return schedule(fn,ms,...args);
      };
    });
    await input.fill('DRAFT');
    await page.evaluate(()=>window.pendingIdle());
    await wait(()=>signals.some(e=>e.kind==='idle'));
    for(const s of ['小路','落叶']){
      await input.fill(s);await loc('#send-button').tap();
    }
    await loc('#rhythm-preview .bubble').nth(1).waitFor();
    assert.equal(await loc('#rhythm-preview .bubble').evaluateAll(([a,b])=>
      b.getBoundingClientRect().top>a.getBoundingClientRect().bottom),true);
    await input.fill('DRAFT');await page.waitForTimeout(2700);
    assert.equal(sent.length,0);
    await input.fill('');await wait(()=>sent.length===1);
    assert.equal(sent[0].text,'小路|||落叶');assert.equal(sent[0].chat_batch,true);
    await loc('#messages [data-message-id="3"] .bubble').nth(1).waitFor();
    await page.reload();await connected();
    await loc('#messages [data-message-id="3"] .bubble').nth(1).waitFor();
    assert.equal(await loc('#messages [data-message-id="1"] .bubble').count(),1);
    assert.equal(await loc('#messages [data-message-id="2"] .bubble').count(),2);
    assert.equal(await loc('#messages .message.human').count(),1);
    assert.equal(await loc('#rhythm-preview').count(),0);
    for(const id of [2,3]){
      const boxes=loc('#messages [data-message-id="'+id+'"] .bubble');
      assert.equal(await boxes.evaluateAll(nodes=>{
        const [first,next]=nodes.map(n=>n.getBoundingClientRect());
        return next.top>first.bottom&&next.right<=innerWidth&&next.left>=0;
      }),true);
    }
    await input.fill('再见');await loc('#send-button').tap();
    await input.fill('DRAFT');
    await page.evaluate(()=>{
      Object.defineProperty(document,'hidden',{value:true,configurable:true});
      document.dispatchEvent(new Event('visibilitychange'));window.dispatchEvent(new Event('pagehide'));
    });
    await wait(()=>sent.length===2&&signals.some(e=>e.kind==='leave'));
    assert.equal(sent[1].text,'再见');assert.equal(await input.inputValue(),'DRAFT');
    for(const e of signals)assert.deepEqual(Object.keys(e).sort(),['anchor','kind','op','rev','sid','size','stamp']);
    assert.deepEqual(errors,[]);
  }finally{await browser?.close();server.closeAllConnections();server.close();}
});
