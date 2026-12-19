const {chooseChatTool, chooseMessageAction} = require('./chat-controls.browser.cjs');
const {test}=require('node:test');
const assert=require('node:assert/strict');
const http=require('node:http');
const fs=require('node:fs');
const path=require('node:path');
const {chromium,webkit}=require('playwright');
const root=path.resolve(__dirname,'..');

async function checkImageActions(page,openSaved,origin){
  const prompt=page.locator('[data-message-id="201"]'),dialog=page.locator('#share-dialog');
  await page.setViewportSize({width:320,height:640});
  await page.evaluate(()=>{
    window.exportsSeen=[];
    Object.defineProperty(navigator,'canShare',{configurable:true,value:data=>data.files?.length===1});
    Object.defineProperty(navigator,'share',{configurable:true,value:async data=>{
      const [file]=data.files;
      const bytes=new Uint8Array(await file.arrayBuffer());
      window.exportsSeen.push([Object.keys(data),data.files.length,file.name,file.type,bytes[19]]);
    }});
  });
  await chooseMessageAction(prompt,'分享');
  const ready=width=>page.waitForFunction(n=>document.querySelector('#share-image').naturalWidth===n&&!document.querySelector('#share-download').disabled,width);
  await ready(1);
  assert.equal(await page.locator('#share-text').isVisible(),false);
  await dialog.getByRole('button',{name:'图片 2'}).click();
  await page.locator('#share-retry').waitFor();
  assert.equal(await page.locator('#share-download').isDisabled(),true);
  assert.equal(await page.locator('#share-system').isVisible(),false);
  assert.equal(await page.locator('#share-image').getAttribute('src'),null);
  await page.locator('#share-retry').click();await ready(2);
  await dialog.getByRole('button',{name:'图片 4'}).click();await ready(4);
  assert.equal(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth+1),true);
  await page.screenshot({path:path.join(root,'test-artifacts/home-'+page.context().browser().browserType().name()+'-image-preview.png')});
  assert.deepEqual(await page.evaluate(()=>window.exportsSeen),[]);
  await page.locator('#share-system').click();
  await page.waitForFunction(()=>window.exportsSeen.length===1);
  assert.deepEqual(await page.evaluate(()=>window.exportsSeen),[[['files'],1,'归汀-图片.png','image/png',4]]);
  await page.getByRole('button',{name:'关闭分享'}).click();
  await page.waitForFunction(()=>!document.querySelector('#share-image').hasAttribute('src'));
  await chooseMessageAction(prompt,'复制');await ready(1);
  await page.evaluate(()=>window.dispatchEvent(new Event('guiting:auth-change')));
  assert.equal(await dialog.isVisible(),false);
  assert.equal(await page.locator('#share-image').getAttribute('src'),null);
  await chooseMessageAction(prompt,'收藏消息');
  assert.equal(await page.locator('#favorite-snippet').isVisible(),false);
  await page.locator('#favorite-whole').click();await prompt.getByRole('button',{name:'消息操作，已收藏',exact:true}).waitFor();
  const rows=await page.evaluate(async base=>(await window.GuitingChatStore(base,'home-fixture-secret')).loadFavorites(),origin+'/relay');
  assert.equal(rows.length,1);assert.doesNotMatch(JSON.stringify(rows),/uploads|\.png|home-fixture-secret/);
  await page.locator('[data-message-id="202"] [aria-label="上一个版本"]').click();
  await page.locator('[data-message-id="130"]').waitFor();
  await page.evaluate(()=>window.GuitingLive.prepareUpdate());await page.reload();
  await page.locator('[data-message-id="130"]').waitFor();
  await openSaved();await page.locator('#saved-search').fill('图片');
  const card=page.locator('.real-favorite');await card.getByText('4 张图片').waitFor();
  assert.equal(await card.locator('img').count(),0);
  assert.equal(await card.getByRole('button',{name:'复制'}).count(),0);
  await card.getByRole('button',{name:'回到原文'}).click();await page.locator('[data-message-id="201"].favorite-target').waitFor();
  assert.equal(await prompt.locator('.live-attachment img').count(),4);
  await chooseMessageAction(prompt,'查看收藏选项');await page.locator('#favorite-remove').click();
  await prompt.getByRole('button',{name:'消息操作',exact:true}).waitFor();
  await page.locator('#saved-search').evaluate(el=>{el.value='';});
  await page.setViewportSize({width:390,height:844});
}

for(const engine of [chromium,webkit])test(`home features in ${engine.name()}: favorites, latest navigation, offline, scope isolation and quiet mode`,{timeout:120000},async()=>{
  const streams=new Set(),writes=[],errors=[];
  let holdNetwork=false,networkGate=Promise.resolve(),releaseNetwork=()=>{},markSelectionHeld;
  const selectionHeld=new Promise(resolve=>{markSelectionHeld=resolve;});
  let sessions=[{id:'a',title:'我们的日常与所有想慢慢记住的小事',provider:'api',delete_allowed:true},{id:'v',title:'回答版本',provider:'api',delete_allowed:true},{id:'b',title:'另一本日常',provider:'api',delete_allowed:true}];
  let versions=[{root_id:'a',version_id:'v',parent_id:'a',mode:'regenerate',point_key:2,prompt_key:1,message_id:2}],selected='v';
  const source='这是旧版本的原文。🙂\r\n把这段话单独收藏。\r\n<img src=x onerror=alert(1)> '+('长文也保留。'.repeat(70));
  const row=(id,text,sid,ts,from='ai')=>({id,from,kind:from==='ai'?'reply':'user',text,ts,meta:{api_session:sid}});
  const messages=[row(1,'昨天的问题','a','2026-10-05T17:00:00Z','human'),row(2,source,'a','2026-10-05T17:35:00Z'),
    ...Array.from({length:128},(_,i)=>row(i+3,'今天第 '+(i+1)+' 条日常','a',new Date(Date.parse('2026-10-06T17:00:00Z')+i*60000).toISOString())),
    row(600,'从未打开过的聊天：初夏散步的时候想说的话','b','2026-06-06T17:00:00Z','human'),row(601,'这条最新消息不含关键词','b','2026-06-06T17:01:00Z'),
    row(201,'','v','2026-10-06T17:00:00Z','human'),row(202,'这是版本二的回答。'+('长文要完整收藏。'.repeat(65)),'v','2026-10-06T17:35:00Z')];
  const images=new Map();let missing=true;
  const server=http.createServer(async(req,res)=>{
    const url=new URL(req.url,'http://fixture');
    const json=(body,status=200)=>{res.writeHead(status,{'Content-Type':'application/json'}).end(JSON.stringify(body));};
    if(url.pathname.startsWith('/relay/')){
      if((req.headers.authorization||'Bearer '+url.searchParams.get('token'))!=='Bearer home-fixture-secret'){json({error:'unauthorized'},401);return;}
      const endpoint=url.pathname.slice(6);let body={};
      if(images.has(endpoint)){
        if(req.headers.authorization&&endpoint.endsWith('2.png')&&missing){missing=false;json({error:'missing'},404);return;}
        res.writeHead(200,{'Content-Type':'image/png'}).end(images.get(endpoint));return;
      }
      if(req.method!=='GET'){const chunks=[];for await(const chunk of req)chunks.push(chunk);body=chunks.length?JSON.parse(Buffer.concat(chunks)):{};writes.push({endpoint,method:req.method,body});}
      if(holdNetwork&&(['/app/history','/app/sessions','/app/conversation-versions'].includes(endpoint)||endpoint.endsWith('/version-selection'))){
        if(endpoint==='/app/sessions/a/version-selection'&&body.version_id==='v')markSelectionHeld();
        await networkGate;
      }
      if(endpoint==='/app/stream'){res.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-cache'}).write(': connected\n\n');streams.add(res);req.on('close',()=>streams.delete(res));return;}
      if(endpoint==='/app/provider/capabilities'){json({contract_version:1,web_sessions:{provider_immutable:true,providers:{api:{create:true,message_versions:true},codex:{create:false}}}});return;}
      if(endpoint==='/app/sessions'){json({sessions,active_session:'a',legacy_available:false,legacy_delete_allowed:false});return;}
      if(endpoint==='/app/conversation-versions'){json({ok:true,versions,selections:versions.length?[{root_id:'a',version_id:selected}]:[]});return;}
      if(endpoint==='/app/sessions/a/version-selection'){selected=body.version_id;json({ok:true,root_id:'a',version_id:selected});return;}
      if(endpoint==='/app/history'){const sid=url.searchParams.get('session_id'),since=Number(url.searchParams.get('since'));json({messages:sessions.some(s=>s.id===sid)?messages.filter(m=>m.meta.api_session===sid&&m.id>since).slice(0,500):[]});return;}
      if(endpoint==='/app/conversations/a'&&req.method==='DELETE'){
        sessions=sessions.filter(s=>s.id==='b');versions=[];
        json({sessions,active_session:'b',legacy_available:false,legacy_delete_allowed:false,deleted_ids:['a','v'],deleted:{id:'a',scope:'session',provider:'api',content_deleted:true,memory_deleted:false}});return;
      }
      if(endpoint==='/provider/status'){json({connected:false,login_status:'idle',rate_limits:[]});return;}
      if(endpoint==='/app/provider/api/config'){json({url:'https://fixture.invalid/v1',model:'fixture',has_key:true});return;}
      json({error:'not_found'},404);return;
    }
    const target=path.resolve(root,'.'+(url.pathname.endsWith('/')?url.pathname+'index.html':url.pathname));
    if(!target.startsWith(root+path.sep)){res.writeHead(403).end();return;}
    try{res.writeHead(200,{'Content-Type':{'.html':'text/html','.js':'text/javascript','.css':'text/css','.png':'image/png','.webmanifest':'application/manifest+json'}[path.extname(target)]||'application/octet-stream'}).end(fs.readFileSync(target));}catch{res.writeHead(404).end();}
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const origin=`http://127.0.0.1:${server.address().port}`;
  let browser;
  try{
    browser=await engine.launch({headless:true,...(engine===chromium?{args:['--no-sandbox'],executablePath:process.env.TEST_CHROME}:{} )});
    const context=await browser.newContext({viewport:{width:390,height:844},timezoneId:'America/Los_Angeles',serviceWorkers:'block'});
    await context.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
    await context.addInitScript(base=>{window.GUITING_CONFIG={apiBase:base};},origin+'/relay');
    const page=await context.newPage();page.on('pageerror',error=>errors.push(error.message));await page.clock.setFixedTime(new Date('2026-10-06T20:00:00Z'));
    const pngs=await page.evaluate(()=>[1,2,3,4].map(n=>{
      const canvas=document.createElement('canvas');canvas.width=n;canvas.height=2;
      canvas.getContext('2d').fillRect(0,0,n,2);return canvas.toDataURL().split(',')[1];
    }));
    messages.find(m=>m.id===201).meta.attachments=pngs.map((base64,i)=>{
      const key='/uploads/att-home'+(i+1)+'.png',bytes=Buffer.from(base64,'base64');images.set(key,bytes);
      return {kind:'image',url:'/relay'+key,name:'original.png',mime:'image/png',size:bytes.length};
    });
    const openDesktop=async()=>{
      if(await page.locator('#page-desktop').isVisible())return;
      if(await page.locator('#page-chat').isVisible())await page.locator('#chat-back').click();
      await page.locator('.workspace-page:visible .workspace-back').click();
    };
    const openSaved=async()=>{await openDesktop();await page.locator('[data-relic-action="saved"]').click();};
    await page.goto(origin+'/design-preview/?page=chat');await chooseChatTool(page,'#model-button');await page.locator('#relay-secret').fill('home-fixture-secret');await page.locator('#live-connect').click();
    await checkImageActions(page,openSaved,origin);
    await chooseMessageAction(page.locator('[data-message-id="202"]'),'收藏消息');
    // A failed IndexedDB write must not claim success or destroy the source.
    await page.evaluate(()=>{window.oldFavoritePut=IDBObjectStore.prototype.put;IDBObjectStore.prototype.put=function(...args){if(this.name==='favorites')throw new DOMException('quota','QuotaExceededError');return window.oldFavoritePut.apply(this,args);};});
    await page.locator('#favorite-whole').click();await page.locator('#favorite-feedback').getByText('收藏未能确认保存，请重试；不会影响聊天记录。',{exact:true}).waitFor();
    await page.evaluate(()=>{IDBObjectStore.prototype.put=window.oldFavoritePut;delete window.oldFavoritePut;});
    await page.locator('#favorite-whole').click();await page.waitForFunction(()=>!document.querySelector('#favorite-dialog').open);
    await chooseMessageAction(page.locator('[data-message-id="202"]'),'查看收藏选项');assert.equal(await page.locator('#favorite-whole').isDisabled(),true);
    await page.locator('#favorite-snippet summary').click();
    await page.evaluate(()=>{const field=document.querySelector('#favorite-text');field.focus();field.setSelectionRange(0,8);field.dispatchEvent(new Event('select'));});
    await page.locator('#favorite-selection').click();await page.waitForFunction(()=>!document.querySelector('#favorite-dialog').open);
    await chooseMessageAction(page.locator('[data-message-id="202"]'),'查看收藏选项');assert.equal(await page.locator('#favorite-remove').textContent(),'删除收藏（2）');
    // A failure partway through deleting full + fragment copies must roll back both.
    await page.evaluate(()=>{window.oldFavoriteDelete=IDBObjectStore.prototype.delete;let count=0;IDBObjectStore.prototype.delete=function(...args){if(this.name==='favorites'&&++count===2)throw new DOMException('blocked','UnknownError');return window.oldFavoriteDelete.apply(this,args);};});
    await page.locator('#favorite-remove').click();await page.locator('#favorite-feedback').getByText('未能删除收藏，请重试。',{exact:true}).waitFor();
    assert.equal(await page.evaluate(async(base)=>(await (await window.GuitingChatStore(base,'home-fixture-secret')).loadFavorites()).length,origin+'/relay'),2);
    await page.evaluate(()=>{IDBObjectStore.prototype.delete=window.oldFavoriteDelete;delete window.oldFavoriteDelete;});
    await page.locator('#favorite-remove').click();await page.waitForFunction(()=>!document.querySelector('#favorite-dialog').open);
    await page.locator('[data-message-id="202"] .message-more').click();
    await page.locator('#message-options-list .favorite-action[data-saved="false"]').waitFor();
    assert.equal(await page.locator('#message-options-list .favorite-action').getAttribute('data-saved'),'false');
    await page.locator('#message-options-list .favorite-action').click();await page.locator('#favorite-whole').click();await page.waitForFunction(()=>!document.querySelector('#favorite-dialog').open);
    await page.locator('[data-message-id="202"] [aria-label="上一个版本"]').click();
    await page.locator('#load-earlier').click();await chooseMessageAction(page.locator('[data-message-id="2"]'),'收藏消息');
    await page.locator('#favorite-snippet summary').click();
    await page.evaluate(()=>{const field=document.querySelector('#favorite-text'),start=field.value.indexOf('把这段话');field.focus();field.setSelectionRange(start,start+'把这段话单独收藏。'.length);field.dispatchEvent(new Event('select'));});
    await page.locator('#favorite-selection').click();await page.waitForFunction(()=>!document.querySelector('#favorite-dialog').open);
    assert.equal(await page.locator('.message-time-divider').count(),0);
    assert.equal(await page.locator('[data-message-id="2"] .message-timestamp').textContent(),'10月5日 10:35');
    assert.equal(await page.locator('#message-input').getAttribute('placeholder'),'写给晏川');assert.equal(await page.locator('#emoji-toggle').count(),0);
    assert.equal(await page.locator('[data-message-id="2"] .bubble').evaluate(el=>getComputedStyle(el).borderTopLeftRadius),'18px');
    await page.locator('#message-input').fill('回到这里还要继续写的草稿');
    await page.locator('#chat-back').click();assert.equal(await page.locator('#conversation-search').getAttribute('placeholder'),'搜索对话');
    await page.locator('#conversation-search').fill('初夏散步');await page.locator('[data-search-message-id="600"]').waitFor();
    await page.waitForFunction(()=>!document.querySelector('#search-status').textContent.includes('正在'));
    fs.mkdirSync(path.join(root,'test-artifacts'),{recursive:true});
    await page.screenshot({path:path.join(root,`test-artifacts/home-${engine.name()}-search.png`)});
    await page.locator('[data-search-message-id="600"]').click();await page.locator('[data-message-id="600"].favorite-target').waitFor();assert.equal(await page.locator('#conversation-search').inputValue(),'');
    await page.locator('#chat-back').click();await page.locator('#conversation-search').fill('旧版本的原文');await page.locator('[data-search-message-id="2"]').click();await page.locator('[data-message-id="2"].favorite-target').waitFor();
    assert.equal(await page.locator('#message-input').inputValue(),'回到这里还要继续写的草稿');
    await page.waitForFunction(()=>{const a=document.querySelector('[data-message-id="2"] .message-timestamp').getBoundingClientRect(),b=document.querySelector('#message-scroll').getBoundingClientRect();return a.top>=b.top&&a.bottom<=b.bottom;});
    await page.screenshot({path:path.join(root,`test-artifacts/home-${engine.name()}-chat.png`)});
    await page.locator('#chat-back').click();await page.locator('#conversation-search').fill('no-matching-history');await page.locator('#search-return').click();assert.equal(await page.locator('#page-chat').isVisible(),true);assert.equal(await page.locator('#conversation-search').inputValue(),'');
    await page.locator('#chat-back').click();await page.locator('#conversation-search').fill('初夏散步');await page.locator('#search-cancel').click();assert.equal(await page.locator('#conversation-search').inputValue(),'');assert.equal(await page.locator('#search-navigation').isVisible(),false);
    await page.locator('#conversation-list [data-session-id="a"]').click();await openSaved();
    await page.waitForFunction(()=>document.querySelectorAll('.real-favorite').length===2);
    const snippet=page.locator('.real-favorite').filter({hasText:'片段'}).locator('.favorite-copy');
    assert.equal(await snippet.textContent(),'把这段话单独收藏。');
    for(const kind of ['snippet','long','images','all']){
      await page.locator('#saved-filters [data-kind="'+kind+'"]').click();
      assert.equal(await page.locator('.real-favorite').count(),kind==='all'?2:kind==='images'?0:1);
    }
    assert.equal(await page.locator('#saved-items img').count(),0);
    fs.mkdirSync(path.join(root,'test-artifacts'),{recursive:true});
    await page.screenshot({path:path.join(root,`test-artifacts/home-${engine.name()}-mobile.png`)});
    if(engine===chromium){await page.setViewportSize({width:1280,height:900});await page.screenshot({path:path.join(root,'test-artifacts/home-chromium-desktop.png')});await page.setViewportSize({width:390,height:844});}
    await page.locator('#saved-search').fill('版本二');assert.equal(await page.locator('.real-favorite').count(),1);
    await page.locator('.real-favorite').getByRole('button',{name:'展开全文'}).click();assert.ok((await page.locator('.favorite-copy').textContent()).length>500);
    networkGate=new Promise(resolve=>{releaseNetwork=resolve;});holdNetwork=true;
    await page.locator('.real-favorite').getByRole('button',{name:'回到原文'}).click();await page.locator('[data-message-id="202"].favorite-target').waitFor({timeout:2000});
    // A cached paint can precede the request reaching Node, especially in WebKit.
    // Keep responses blocked until both the target and its exact write are observed.
    let deadline;
    try{
      await Promise.race([selectionHeld,new Promise((_,reject)=>{
        deadline=setTimeout(()=>reject(Error('version selection did not reach the held server')),5000);
      })]);
      assert.equal(selected,'a','cached navigation must complete before the server commits the selection');
      assert.equal(await page.locator('[data-message-id="202"].favorite-target').isVisible(),true);
    }finally{clearTimeout(deadline);holdNetwork=false;releaseNetwork();}
    await page.evaluate(()=>window.GuitingLive.prepareUpdate());assert.equal(selected,'v');await page.reload();await page.locator('[data-message-id="202"]').waitFor();
    await openSaved();await page.waitForFunction(()=>document.querySelectorAll('.real-favorite').length===2);
    await page.locator('#saved-search').fill('把这段话');await page.locator('.real-favorite').getByRole('button',{name:'回到原文'}).click();
    await page.locator('[data-message-id="2"].favorite-target').waitFor();assert.equal(await page.locator('#message-input').inputValue(),'回到这里还要继续写的草稿');
    assert.equal(await page.evaluate(()=>document.querySelector('.saved-excerpt mark')?.textContent||
      Array.from(CSS.highlights.get('guiting-saved'))[0].toString()),'把这段话单独收藏。');
    assert.ok(await page.locator('#messages .message').count()<=100,'jump should render only the source neighborhood');assert.equal(await page.locator('#load-later').isVisible(),true);
    const scroll=await page.locator('[data-message-id="2"]').evaluate(el=>{const b=el.getBoundingClientRect(),r=document.querySelector('#message-scroll').getBoundingClientRect();return b.top<r.bottom&&b.bottom>r.top;});assert.equal(scroll,true);
    const jump=page.getByRole('button',{name:'回到会话内最新消息'});
    const checkLatestControl=async()=>{
      await jump.waitFor();
      assert.equal(await jump.evaluate(el=>{
        const b=el.getBoundingClientRect(),area=document.querySelector('#message-scroll').getBoundingClientRect(),header=el.closest('.chat-header')?.getBoundingClientRect(),title=document.querySelector('.chat-identity').getBoundingClientRect(),more=document.querySelector('#chat-more').getBoundingClientRect();
        return !!header&&b.top>=header.top&&b.bottom<=area.top&&b.left>=title.right&&b.right<=more.left&&more.right<=header.right;
      }),true,'latest control must fit in the header, outside the message area');
    };
    const checkAtLatest=async()=>{
      await page.waitForFunction(()=>{const area=document.querySelector('#message-scroll');return area.scrollHeight-area.scrollTop-area.clientHeight<2&&document.querySelector('#jump-latest').hidden;});
      assert.equal(await page.locator('#load-later').isVisible(),false);
      assert.equal(await page.locator('#message-input').inputValue(),'回到这里还要继续写的草稿');
    };
    const captureReading=()=>page.evaluate(()=>{
      const area=document.querySelector('#message-scroll').getBoundingClientRect();
      const node=[...document.querySelectorAll('#messages .message')].find(el=>{const rect=el.getBoundingClientRect();return rect.bottom>area.top&&rect.top<area.bottom;});
      return node?{id:node.dataset.messageId,offset:node.getBoundingClientRect().top-area.top}:null;
    });
    const checkReading=async anchor=>{
      assert.ok(anchor,'a message must be visible before new content arrives');
      const delta=await page.evaluate(anchor=>{
        const node=[...document.querySelectorAll('#messages .message')].find(el=>el.dataset.messageId===anchor.id);
        return node?node.getBoundingClientRect().top-document.querySelector('#message-scroll').getBoundingClientRect().top-anchor.offset:null;
      },anchor);
      assert.ok(delta!==null&&Math.abs(delta)<2,`reading message ${anchor.id} shifted by ${delta}px`);
    };
    // A source-centered history window must jump to the real newest message,
    // rather than merely its own bottom. Keep the draft and composer untouched.
    await checkLatestControl();
    await page.screenshot({path:path.join(root,`test-artifacts/home-${engine.name()}-latest-button.png`)});
    await jump.click();await checkAtLatest();
    assert.equal(await page.locator('#messages .message').last().getAttribute('data-message-id'),'130');
    // The old control never appeared when the reader manually scrolled upward.
    await page.locator('#message-scroll').evaluate(el=>{el.scrollTop=Math.max(0,el.scrollHeight-el.clientHeight-500);});await checkLatestControl();
    await page.setViewportSize({width:320,height:844});await checkLatestControl();
    await page.screenshot({path:path.join(root,`test-artifacts/home-${engine.name()}-latest-narrow.png`)});
    await page.setViewportSize({width:390,height:844});
    const beforeStream=await captureReading();
    const emit=data=>{for(const stream of streams)stream.write(`data: ${JSON.stringify(data)}\n\n`);};
    const delta={type:'reply_delta',stream_id:'latest-fixture',api_session:'a',ts:'2026-10-06T20:00:00Z',text:'正在读旧消息时，新回复仍继续到达。'};
    assert.ok(streams.size>0);emit(delta);
    await page.locator('[data-message-id="stream:latest-fixture:reply"]').waitFor();await checkLatestControl();
    await checkReading(beforeStream);
    await jump.click();await checkAtLatest();
    emit({...delta,text:'继续流式输出。'.repeat(45)});
    await page.waitForFunction(()=>document.querySelector('[data-message-id="stream:latest-fixture:reply"] .message-content')?.textContent.length>250);await checkAtLatest();
    const tail='长回复完成前继续阅读。'.repeat(140);emit({...delta,text:tail});
    await page.waitForFunction(()=>document.querySelector('[data-message-id="stream:latest-fixture:reply"] .message-content')?.textContent.length>1000);await checkAtLatest();
    await page.locator('[data-message-id="stream:latest-fixture:reply"]').evaluate(el=>{const area=document.querySelector('#message-scroll');area.scrollTop+=el.getBoundingClientRect().top-area.getBoundingClientRect().top+24;});await checkLatestControl();
    const streamingAnchor=await captureReading();assert.equal(streamingAnchor.id,'stream:latest-fixture:reply');
    const completed={...row(131,delta.text+'继续流式输出。'.repeat(45)+tail,'a',delta.ts),meta:{api_session:'a',stream_id:delta.stream_id}};messages.push(completed);emit(completed);
    await page.locator('[data-message-id="131"]').waitFor();await checkReading({...streamingAnchor,id:'131'});await checkLatestControl();await jump.click();await checkAtLatest();
    // More than one window of arriving messages cannot evict the oldest visible
    // message. Check the message's position, not just the scrollbar's number.
    await page.locator('#messages .message').first().evaluate(el=>el.scrollIntoView({block:'start',behavior:'instant'}));await checkLatestControl();
    const oldest=await captureReading();assert.equal(oldest.id,'32');
    const burst=Array.from({length:106},(_,i)=>row(132+i,`阅读位置回归：补回第 ${i+1} 条`,'a',new Date(Date.parse(delta.ts)+(i+1)*60000).toISOString()));
    messages.push(...burst);burst.forEach(emit);
    await page.waitForFunction(()=>document.querySelector('#conversation-list [data-session-id="a"] small')?.textContent==='阅读位置回归：补回第 106 条');
    await checkReading(oldest);assert.ok(await page.locator('#messages .message').count()<=100);assert.equal(await page.locator('#load-later').isVisible(),true);
    await page.screenshot({path:path.join(root,`test-artifacts/home-${engine.name()}-reading-position.png`)});
    await jump.click();await checkAtLatest();assert.equal(await page.locator('#messages .message').last().getAttribute('data-message-id'),'237');
    await openSaved();await page.locator('#saved-search').fill('把这段话');await page.locator('.real-favorite').getByRole('button',{name:'回到原文'}).click();await page.locator('[data-message-id="2"].favorite-target').waitFor();
    // Reopening the same session must discard a reference-centered slice.
    await page.locator('#chat-back').click();await page.locator('#conversation-list [data-session-id="a"]').click();
    await checkAtLatest();assert.equal(await page.locator('#messages .message').last().getAttribute('data-message-id'),'237');
    assert.equal(await page.locator('#messages .favorite-target').count(),0);
    await page.locator('#chat-back').click();await page.locator('#conversation-search').fill('阅读位置回归：补回第 106 条');await page.locator('[data-search-message-id="237"]').click();await page.locator('[data-message-id="237"].favorite-target').waitFor();
    assert.equal(await page.locator('#load-later').isVisible(),false);
    await openDesktop();await page.locator('#rd-dock [data-relic-action="settings"]').click();
    assert.equal(await page.locator('#home-mode').getAttribute('aria-checked'),'true');
    await page.locator('#home-mode').click();
    assert.equal(await page.locator('.quota-card').isVisible(),true);
    await page.locator('#home-mode').click();
    assert.equal(await page.locator('.quota-card').isVisible(),false);assert.equal(await page.locator('#home-mode').getAttribute('aria-checked'),'true');
    await openDesktop();await page.locator('.rd-brand-mark').click();await page.locator('#conversation-list [data-session-id="a"]').click();
    assert.equal(await page.locator('.message-usage').first().isVisible(),false);
    await page.waitForFunction(()=>document.querySelector('#live-toolbar').dataset.idle==='true');assert.equal(await page.locator('#live-toolbar').isVisible(),false);
    await page.locator('#message-scroll').evaluate(el=>{el.scrollTop=0;});await checkLatestControl();await jump.click();await checkAtLatest();
    await context.setOffline(true);await page.waitForFunction(()=>document.querySelector('#live-toolbar').dataset.status==='offline');assert.equal(await page.locator('#live-toolbar').isVisible(),true);
    await openSaved();await page.locator('#saved-search').fill('版本二');await page.locator('.real-favorite').getByRole('button',{name:'回到原文'}).click();await page.locator('[data-message-id="202"].favorite-target').waitFor();
    await context.setOffline(false);await page.waitForFunction(()=>document.querySelector('#live-toolbar').dataset.status==='online');
    // Multiple independent records merge safely across two tabs.
    const tab=await context.newPage();await tab.goto(origin+'/design-preview/?page=saved');await tab.waitForFunction(()=>document.querySelectorAll('.real-favorite').length===2);
    await page.evaluate(async(base)=>{const store=await window.GuitingChatStore(base,'home-fixture-secret');const [item]=await store.loadFavorites();await store.putFavorite(item);},origin+'/relay');
    await page.locator('#chat-back').click();await page.locator('#conversation-list [data-delete-session="a"]').click();await page.locator('#delete-confirm').click();
    await page.waitForFunction(()=>!document.querySelector('#delete-dialog').open);await openSaved();await page.locator('#saved-search').fill('');
    await page.locator('.favorite-source-state').getByText('原会话已删除，收藏文字仍保留。',{exact:true}).first().waitFor();assert.equal(await page.locator('.real-favorite').count(),2);
    await page.locator('.real-favorite').first().getByRole('button',{name:'取消收藏'}).click();await page.locator('#delete-confirm').click();await page.waitForFunction(()=>document.querySelectorAll('.real-favorite').length===1);
    await tab.waitForFunction(()=>document.querySelectorAll('.real-favorite').length===1);
    const overflow=await page.evaluate(()=>[...document.querySelectorAll('.real-favorite,.favorite-actions')].some(el=>el.scrollWidth>el.clientWidth+1));assert.equal(overflow,false);
    await tab.close();
    await page.evaluate(async(base)=>{const own=await window.GuitingChatStore(base,'home-fixture-secret'),other=await window.GuitingChatStore(base,'other-fixture-secret');await other.putFavorite((await own.loadFavorites())[0]);},origin+'/relay');
    await openDesktop();await page.locator('#rd-dock [data-relic-action="settings"]').click();await page.locator('#page-profile [data-open-connection]').click();
    page.once('dialog',dialog=>dialog.accept());await Promise.all([page.waitForEvent('load'),page.locator('#live-logout').click()]);assert.equal(await page.evaluate(()=>localStorage.getItem('guiting_preview_device_login_v1')),null);
    const counts=await page.evaluate(async(base)=>{const a=await window.GuitingChatStore(base,'home-fixture-secret'),b=await window.GuitingChatStore(base,'other-fixture-secret');return [(await a.loadFavorites()).length,(await b.loadFavorites()).length];},origin+'/relay');
    assert.deepEqual(counts,[0,1]);assert.equal(await page.locator('html').getAttribute('data-home-mode'),'cozy');
    assert.equal(writes.filter(w=>w.endpoint==='/app/send').length,0);assert.deepEqual(errors,[]);
    await context.close();
  }finally{holdNetwork=false;releaseNetwork();await browser?.close();for(const stream of streams)stream.end();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
});

for(const engine of [chromium,webkit])test(`opening API and Codex chats resets the history window in ${engine.name()}`,{timeout:90000},async()=>{
  const server=require('../scripts/provider-settings-preview.cjs').createPreview({fixture:false});
  const serve=server.listeners('request')[0],streams=new Set(),writes=[],errors=[];
  const sessions=['api','codex'].map(provider=>({id:provider,title:provider+' 对话',provider}));
  const counts={api:145,codex:145};
  server.removeAllListeners('request');
  server.on('request',(req,res)=>{
    const url=new URL(req.url,'http://fixture');
    if(!url.pathname.startsWith('/relay/'))return serve(req,res);
    if(req.method!=='GET')writes.push(url.pathname);
    const json=v=>res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store'}).end(JSON.stringify(v));
    const endpoint=url.pathname.slice(6);
    if(endpoint==='/app/provider/capabilities')return json({contract_version:1,web_sessions:{provider_immutable:true,providers:{api:{create:true},codex:{create:true}}}});
    if(endpoint==='/app/sessions')return json({sessions,active_session:'api',legacy_available:false});
    if(endpoint==='/app/stream'){
      res.writeHead(200,{'Content-Type':'text/event-stream'});res.write(': ready\n\n');streams.add(res);req.on('close',()=>streams.delete(res));return;
    }
    if(endpoint==='/app/history'){
      const sid=url.searchParams.get('session_id'),since=Number(url.searchParams.get('since'));
      const messages=Array.from({length:counts[sid]},(_,i)=>({id:i+1,from:'ai',kind:'reply',text:sid+' 消息 '+(i+1),
        ts:new Date(Date.UTC(2026,11,1,0,i)).toISOString(),meta:{api_session:sid}}));
      return json({messages:messages.slice(since,since+Number(url.searchParams.get('limit')))});
    }
    return json({});
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const origin='http://127.0.0.1:'+server.address().port;
  let browser;
  try{
    browser=await engine.launch({headless:true});
    const context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'});
    await context.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
    await context.addInitScript(base=>{
      window.GUITING_CONFIG={apiBase:base};
      sessionStorage.setItem('guiting_preview_login_v1',JSON.stringify({base,token:'synthetic-reopen'}));
    },origin+'/relay');
    const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));
    await page.goto(origin+'/design-preview/');
    await page.waitForFunction(()=>document.querySelector('#live-toolbar').dataset.status==='online');
    const area=page.locator('#message-scroll'),draft=page.locator('#message-input');
    const readOlder=async()=>{
      await area.evaluate(el=>el.scrollTop=0);
      await page.locator('#jump-latest').waitFor();
    };
    const check=async sid=>{
      await page.waitForFunction(t=>{
        const area=document.querySelector('#message-scroll'),messages=document.querySelectorAll('#messages .message');
        return area.clientHeight>0 && messages.length===100 && messages[99].querySelector('.message-content')?.textContent===t &&
          area.scrollHeight-area.clientHeight-area.scrollTop<2 && document.querySelector('#load-later').hidden && document.querySelector('#jump-latest').hidden;
      },sid+' 消息 '+counts[sid],{timeout:8000});
    };
    for(const sid of ['api','codex']){
      await page.setViewportSize({width:390,height:844});
      if(sid==='api')await page.locator('#rd-dock [data-relic-action="chat"]').click();
      else{
        await page.locator('#chat-back').click();
        await page.locator('#conversation-list [data-session-id="codex"]').click();
      }
      await check(sid);await draft.fill(sid+' 草稿');
      await readOlder();await page.locator('#load-earlier').click();
      assert.equal(await page.locator('#messages .message').count(),145);
      await page.locator('#chat-back').click();
      counts[sid]++;
      await page.locator('#conversation-list [data-session-id="'+sid+'"]').click();
      await check(sid);
      await readOlder();await page.locator('#chat-back').click();await page.locator('#page-list .workspace-back').click();
      await page.locator('#rd-dock [data-relic-action="chat"]').click();await check(sid);
      // Simulate a delayed attachment changing the last bubble's height.
      const grow=()=>page.locator('#messages .message').last().evaluate(el=>{
        el.style.paddingBottom=(parseInt(el.style.paddingBottom||'0')+220)+'px';
      });
      await grow();await check(sid);
      await readOlder();await grow();
      await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));
      assert.equal(await area.evaluate(el=>el.scrollTop),0);
      await page.setViewportSize({width:1280,height:850});await readOlder();
      await page.locator('#sidebar-conversations [data-session-id="'+sid+'"]').click();await check(sid);
      // A background sync is not an entry. Keep the visible row anchored
      // while the bounded window advances to include one more reply.
      await page.setViewportSize({width:390,height:844});
      const row=page.locator('#messages [data-message-id="85"]');
      await row.evaluate(el=>el.scrollIntoView({block:'start',behavior:'instant'}));
      await page.locator('#jump-latest').waitFor();
      const offset=()=>row.evaluate(el=>el.getBoundingClientRect().top-document.querySelector('#message-scroll').getBoundingClientRect().top);
      const before=await offset();
      const visibility=hidden=>page.evaluate(hidden=>{
        Object.defineProperty(document,'hidden',{configurable:true,value:hidden});
        Object.defineProperty(document,'visibilityState',{configurable:true,value:hidden?'hidden':'visible'});
        document.dispatchEvent(new Event('visibilitychange'));
      },hidden);
      await visibility(true);await page.locator('#live-toolbar[data-status="offline"]').waitFor({state:'attached'});
      counts[sid]++;
      await visibility(false);await page.locator('#live-toolbar[data-status="online"]').waitFor({state:'attached'});
      await page.locator('#messages [data-message-id="'+counts[sid]+'"]').waitFor();
      assert.ok(Math.abs(await offset()-before)<2,'resume should keep the reading position');
      await page.locator('#chat-back').click();
      await page.locator('#conversation-list [data-session-id="'+sid+'"]').click();await check(sid);
      assert.equal(await draft.inputValue(),sid+' 草稿');
    }
    assert.deepEqual(writes,[]);assert.deepEqual(errors,[]);
  }finally{
    await browser?.close();for(const res of streams)res.end();server.closeAllConnections();await new Promise(r=>server.close(r));
  }
});
