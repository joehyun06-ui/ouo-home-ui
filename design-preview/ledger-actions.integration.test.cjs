const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),{spawn,execFileSync}=require('node:child_process');
const {chromium,webkit}=require('playwright');
const {createPreview}=require('../scripts/provider-settings-preview.cjs');

for(const engine of [chromium,webkit])test(`offline real continuation factory and manual compaction receipts in ${engine.name()}`,{timeout:60000},async()=>{
  const root=process.env.GUITING_BACKEND_ROOT;assert.ok(root);
  const server=createPreview({fixture:false});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const origin=`http://127.0.0.1:${server.address().port}`;
  let browser,child;
  try{
    const python=process.env.TEST_PYTHON||'python',env={PATH:process.env.PATH,LANG:'C.UTF-8',PYTHONUNBUFFERED:'1'};
    if(process.platform==='linux')env.LD_LIBRARY_PATH=path.join(execFileSync(python,['-c','import sys; print(sys.base_prefix)'],{encoding:'utf8'}).trim(),'lib');
    child=spawn(python,[path.join(__dirname,'../tests/ledger-actions-preview.py'),root,origin],{env,stdio:['ignore','pipe','pipe']});
    const ready=await new Promise((resolve,reject)=>{let text='';const timer=setTimeout(()=>reject(Error('offline actions startup timeout')),15000);child.once('exit',code=>{clearTimeout(timer);reject(Error('offline actions fixture exited '+code));});child.stdout.on('data',chunk=>{text+=chunk;const line=text.split('\n').find(l=>l.startsWith('{'));if(line){clearTimeout(timer);resolve(JSON.parse(line));}});child.stderr.on('data',()=>{});});
    const backend=`http://127.0.0.1:${ready.port}`;browser=await engine.launch({headless:true});const context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'});
    const unexpected=[];await context.route('**/*',route=>[origin,backend].includes(new URL(route.request().url()).origin)?route.continue():(unexpected.push(route.request().url()),route.abort()));
    const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));await page.goto(origin+'/design-preview/?page=chat');
    const bind=async()=>page.evaluate(async({backend})=>{
      window.actionCalls=[];window.actionRequest=async(p,options={},format='json')=>{actionCalls.push(p);const r=await fetch(backend+p,{...options,headers:{Authorization:'Bearer actions-offline-fixture',...options.headers},cache:'no-store',credentials:'omit'});if(!r.ok)throw Error(String(r.status));if(window.actionLose&&p.endsWith('/continuation')&&options.method==='POST'){window.actionLose=false;throw Error('synthetic lost response');}return format==='text'?await r.text():await r.json();};
      const storage=await GuitingChatStore(backend,'actions-offline-fixture');
      window.actionClient=GuitingChat.create({storage,api:{request:async(p,o)=>{const body=await actionRequest(p,o);return {ok:true,status:200,json:async()=>body};},openStream:()=>window.actionStream={close(){},addEventListener(){}}}});
      await actionClient.start();if(typeof actionStream?.onopen!=='function')throw Error('offline stream fixture not bound');actionStream.onopen();
      window.openActionContinuation=sid=>GuitingContext.openContinuation({id:sid,provider:actionClient.state.sessions.find(s=>s.id===sid)?.provider,title:'离线 Mock · 合成数据',rolloverStatus:()=>actionClient.rolloverStatus(sid),approveAutoRollover:enabled=>actionClient.approveAutoRollover(sid,enabled),isCurrent:()=>true,request:actionRequest,
        continuationDraft:()=>actionClient.continuationDraft(sid),saveContinuationDraft:(value,options)=>actionClient.saveContinuationDraft(sid,value,options),openSource:async ref=>{window.actionSourceError=null;try{window.actionOriginal=await actionClient.openReference(ref);}catch(error){window.actionSourceError=error.message;throw error;}},
        keepChat:()=>actionClient.keepChat(sid),setKeepChat:enabled=>actionClient.setKeepChat(sid,enabled),readingMode:()=>actionClient.readingMode(sid),setReadingMode:enabled=>actionClient.setReadingMode(sid,enabled),captureContext:()=>actionClient.captureContinuationContext(sid),pendingContinuation:()=>actionClient.pendingContinuation(sid),reconcileDraft:async(options)=>{window.actionCreated=await actionClient.reconcileContinuation(sid,options);},
        continueDraft:async(text,registration,contextSnapshot)=>{window.actionCreated=await actionClient.createContinuation(sid,text,registration.source_version_id,registration.request_id,{contextSnapshot});}});
    },{backend});
    await bind();await page.evaluate(()=>{actionClient.draft('保留原窗草稿');openActionContinuation('actions-api');});
    await page.waitForFunction(()=>!document.querySelector('#continuation-create').disabled);await page.locator('#continuation-text').fill('合成续窗草稿，等待本人确认发送。');
    await page.locator('#continuation-keep-reading').check();await page.waitForFunction(()=>!document.querySelector('#continuation-keep-reading').disabled);await page.locator('#continuation-inherit-context').check();await page.waitForFunction(()=>!document.querySelector('#continuation-create').disabled);assert.match(await page.locator('#continuation-context-value').textContent(),/合成继承语气/);assert.doesNotMatch(await page.locator('#continuation-context-value').textContent(),/fixture-disabled-secret/);
    await page.locator('#continuation-context-preview').scrollIntoViewIfNeeded();fs.mkdirSync(path.join(__dirname,'../test-artifacts'),{recursive:true});await page.screenshot({path:path.join(__dirname,`../test-artifacts/home-context-copy-real-${engine.name()}.png`)});
    await page.locator('#continuation-create').click();await page.waitForFunction(()=>!document.querySelector('#continuation-dialog').open);
    assert.equal(await page.evaluate(()=>actionCreated.provider),'api');assert.equal(await page.evaluate(()=>actionClient.view().draft),'合成续窗草稿，等待本人确认发送。');assert.equal(await page.evaluate(()=>actionClient.view('actions-api').draft),'保留原窗草稿');
    const copiedContext=await page.evaluate(()=>actionRequest(`/app/sessions/${actionCreated.id}/context`)),originalContext=await page.evaluate(()=>actionRequest('/app/sessions/actions-api/context'));assert.equal(copiedContext.config.tone,'合成继承语气');assert.equal(copiedContext.config.project,'');assert.equal(copiedContext.config.state_enabled,false);assert.equal(originalContext.config.project,'fixture-disabled-secret');assert.equal(copiedContext.revision,1);assert.equal(await page.evaluate(()=>actionClient.readingMode(actionCreated.id)),true);
    await page.evaluate(()=>openActionContinuation('actions-codex'));await page.waitForFunction(()=>!document.querySelector('#continuation-create').disabled);await page.locator('#continuation-text').fill('合成 Codex 草稿');await page.locator('#continuation-create').click();await page.waitForFunction(()=>!document.querySelector('#continuation-dialog').open);assert.equal(await page.evaluate(()=>actionCreated.provider),'codex');
    const stats=await page.evaluate(()=>actionRequest('/fixture/stats'));assert.equal(stats.registrations,2);assert.equal(stats.messages,1);assert.deepEqual(stats.calls,[]);
    await page.evaluate(()=>openActionContinuation('actions-codex'));await page.waitForFunction(()=>!document.querySelector('#continuation-create').disabled);
    await page.locator('#continuation-text').fill('核对原文后仍保留的编辑');await page.locator('#continuation-sources summary').click();await page.locator('#continuation-source-list button').click();
    await page.waitForFunction(()=>window.actionOriginal?.id===1||window.actionSourceError);assert.equal(await page.evaluate(()=>actionSourceError),null);assert.equal(await page.evaluate(()=>actionOriginal.text),'synthetic source message');
    const sourceReads=await page.evaluate(()=>actionCalls.filter(p=>p==='/app/sessions/actions-codex/continuation').length);
    await page.evaluate(()=>openActionContinuation('actions-codex'));await page.waitForFunction(()=>document.querySelector('#continuation-text').value==='核对原文后仍保留的编辑');
    assert.equal(await page.evaluate(()=>actionCalls.filter(p=>p==='/app/sessions/actions-codex/continuation').length),sourceReads);await page.locator('#continuation-close').click();
    // Lose a successful HTTP response, then reload from actual IndexedDB. No
    // creation/send is replayed; explicit recovery addresses the saved UUID.
    await page.evaluate(()=>{window.actionLose=true;openActionContinuation('actions-api');});
    await page.waitForFunction(()=>!document.querySelector('#continuation-create').disabled);await page.locator('#continuation-text').fill('刷新后仍保留的合成续窗包');await page.locator('#continuation-create').click();
    await page.locator('#continuation-reconcile').waitFor({state:'visible'});
    assert.doesNotMatch(await page.locator('#continuation-draft-status').textContent(),/尚未创建/);
    assert.equal(await page.locator('#continuation-create').isDisabled(),true);assert.equal(await page.locator('#continuation-text').isEditable(),false);
    const savedId=await page.evaluate(()=>actionClient.pendingContinuation('actions-api').request_id);
    await page.evaluate(()=>actionClient.close());await page.reload();await bind();
    assert.equal(await page.evaluate(()=>actionCalls.some(p=>p.endsWith('/continuation')||p.endsWith('/reconcile'))),false);
    await page.evaluate(()=>openActionContinuation('actions-api'));await page.locator('#continuation-reconcile').waitFor({state:'visible'});
    assert.equal(await page.locator('#continuation-text').inputValue(),'刷新后仍保留的合成续窗包');
    for(const width of [320,390,1440]){await page.setViewportSize({width,height:844});assert.ok(await page.locator('#continuation-dialog').evaluate(el=>el.scrollWidth<=el.clientWidth+1));}
    await page.setViewportSize({width:390,height:844});await page.locator('#continuation-reconcile').scrollIntoViewIfNeeded();fs.mkdirSync(path.join(__dirname,'../test-artifacts'),{recursive:true});await page.screenshot({path:path.join(__dirname,`../test-artifacts/home-continuation-recovery-${engine.name()}.png`)});
    await page.locator('#continuation-reconcile').click();await page.waitForFunction(()=>!document.querySelector('#continuation-dialog').open);
    assert.equal(await page.evaluate(()=>actionCreated.id),'api-continuation-'+savedId.replaceAll('-',''));
    assert.equal(await page.evaluate(()=>actionClient.view().draft),'刷新后仍保留的合成续窗包');assert.equal(await page.evaluate(()=>actionClient.pendingContinuation('actions-api')),null);
    assert.equal((await page.evaluate(()=>actionRequest('/fixture/stats'))).registrations,3);assert.equal((await page.evaluate(()=>actionRequest('/fixture/stats'))).messages,1);
    assert.equal(await page.evaluate(()=>actionCalls.filter(p=>p.endsWith('/continuation/reconcile')).length),1);assert.equal(await page.evaluate(()=>actionCalls.some(p=>p.endsWith('/continuation')||p==='/app/send')),false);
    // Actual canonical creation rows drive both directions. Reads and jumps
    // cannot create a second target, send a packet or mutate its draft.
    await page.evaluate(()=>{
      window.actionLinkTarget=actionClient.state.active;
      window.openActionLinks=sid=>GuitingContinuationLinks.open({id:sid,title:'离线 Mock · 合成续窗关系',provider:'api',isCurrent:()=>true,
        resolve:id=>actionClient.state.sessions.find(s=>s.id===id),read:()=>actionRequest(`/app/sessions/${sid}/continuation/links`),
        navigate:async(link,incoming)=>{window.actionJumpId=await actionClient.selectRelated(incoming?link.source_id:link.target_id,incoming?link.source_version_id:null,'api');}});
      openActionLinks(actionLinkTarget);
    });
    await page.getByRole('button',{name:'回到来源对话',exact:true}).click();await page.locator('#continuation-links-dialog').waitFor({state:'hidden'});
    assert.equal(await page.evaluate(()=>actionClient.state.active),'actions-api');assert.equal(await page.evaluate(()=>actionClient.view().draft),'保留原窗草稿');
    await page.evaluate(()=>openActionLinks('actions-api'));await page.waitForFunction(()=>document.querySelectorAll('#continuation-links-list button').length===2);
    await page.screenshot({path:path.join(__dirname,`../test-artifacts/home-continuation-links-real-${engine.name()}.png`)});
    const related=await page.evaluate(()=>actionLinkTarget);await page.locator(`#continuation-links-list [data-related-id="${related}"] button`).click();await page.locator('#continuation-links-dialog').waitFor({state:'hidden'});
    assert.equal(await page.evaluate(()=>actionClient.state.active),related);assert.equal(await page.evaluate(()=>actionClient.view().draft),'刷新后仍保留的合成续窗包');
    const linkedStats=await page.evaluate(()=>actionRequest('/fixture/stats'));assert.equal(linkedStats.registrations,3);assert.equal(linkedStats.messages,1);assert.deepEqual(linkedStats.calls,[]);
    for(const mode of ['api','codex']){
      await page.evaluate(async mode=>{
        const id=mode==='api'?actionLinkTarget:actionClient.state.sessions.find(s=>s.id.startsWith('codex-continuation-')).id;await actionClient.select(id);
        window.actionHistoryTarget=id;window.actionHistoryDraft=actionClient.view().draft;
        const readLinks=async()=>GuitingContinuationLinks.normalize(await actionRequest(`/app/sessions/${id}/continuation/links`),id,mode),link=(await readLinks()).relations.find(l=>l.target_id===id);
        if(!link?.source_version_id)throw Error('actual source version missing');
        GuitingContinuationHistory.open({sourceId:link.source_version_id,title:'实际临时 SQLite · '+mode+' 来源原文',isCurrent:()=>actionClient.state.active===id,
          verify:async()=>{if(!(await readLinks()).relations.some(r=>r.source_id===link.source_id&&r.source_version_id===link.source_version_id&&r.target_id===id&&r.created_at===link.created_at))throw Error('actual link changed');},
          read:(sid,since,limit)=>actionRequest('/app/history?'+new URLSearchParams({session_id:sid,since:String(since),limit:String(limit)})),jump:()=>actionClient.selectRelated(link.source_id,link.source_version_id,mode)});
      },mode);
      await page.getByText(mode==='api'?'第 1 页 · 0 条 · 已读至当前末尾':'第 1 页 · 1 条 · 已读至当前末尾',{exact:true}).waitFor();
      assert.equal(await page.evaluate(()=>actionClient.state.active===actionHistoryTarget),true);assert.equal(await page.evaluate(()=>actionClient.view().draft===actionHistoryDraft),true);
      if(mode==='codex')assert.equal(await page.locator('#continuation-history-messages .source-history-text').textContent(),'synthetic source message');
      await page.screenshot({path:path.join(__dirname,`../test-artifacts/home-continuation-history-real-${mode}-${engine.name()}.png`)});await page.locator('#continuation-history-close').click();
    }
    const historyStats=await page.evaluate(()=>actionRequest('/fixture/stats'));assert.equal(historyStats.registrations,3);assert.equal(historyStats.messages,1);assert.deepEqual(historyStats.calls,[]);
    // Set up a third window through the actual offline creation factory, then
    // traverse both confirmed SQLite edges without writing another message.
    await page.evaluate(async()=>{
      const parent=actionClient.state.sessions.find(s=>s.id.startsWith('codex-continuation-')).id;await actionClient.select(parent);
      await actionClient.setReadingMode(parent,true);const created=await actionClient.createContinuation(parent,'三级续窗合成草稿，尚未发送',parent,crypto.randomUUID());window.lineageTarget=created.id;
      window.lineageBefore=await actionRequest('/fixture/stats');if(lineageBefore.registrations!==4)throw Error('offline lineage setup missing');
      const readRelations=async id=>{await actionClient.refreshSessions();return actionRequest(`/app/sessions/${id}/continuation/links`);};
      const first=GuitingContinuationLinks.normalize(await readRelations(created.id),created.id,'codex').relations.find(r=>r.target_id===created.id);
      const descriptor=path=>{
        const edge=path.at(-1),isCurrent=()=>actionClient.state.active===created.id;
        const options=(still=()=>true)=>({targetId:created.id,provider:'codex',isCurrent:()=>isCurrent()&&still(),versionVisible:e=>[e.source_id,e.target_id,e.source_version_id].every(id=>actionClient.state.sessions.some(s=>s.id===id&&s.provider==='codex'))&&actionClient.conversationOf(e.source_version_id)===e.source_id,readRelations});
        return {sourceId:edge.source_version_id,depth:path.length,title:`第 ${path.length} 级来源 · 实际临时 SQLite`,isCurrent,verify:still=>GuitingContinuationHistory.verifyPath(path,options(still)),
          read:(sid,since,limit)=>actionRequest('/app/history?'+new URLSearchParams({session_id:sid,since:String(since),limit:String(limit)})),jump:()=>actionClient.selectRelated(edge.source_id,edge.source_version_id,'codex'),
          earlier:async still=>{const result=await GuitingContinuationHistory.extendPath(path,options(still));return result.status==='added'?{...result,owner:descriptor(result.path)}:result;},
          nearer:path.length>1?async still=>{const shorter=path.slice(0,-1);await GuitingContinuationHistory.verifyPath(shorter,options(still));return {owner:descriptor(shorter)};}:null};
      };window.lineageReadingDescriptor=descriptor([first]);GuitingContinuationHistory.open(lineageReadingDescriptor);
    });
    await page.getByText('第 1 页 · 0 条 · 已读至当前末尾',{exact:true}).waitFor();await page.locator('#continuation-history-earlier').click();await page.waitForFunction(()=>document.querySelector('#continuation-history-source').textContent.startsWith('第 2 级来源'));await page.getByText('第 1 页 · 1 条 · 已读至当前末尾',{exact:true}).waitFor();
    assert.equal(await page.locator('#continuation-history-messages .source-history-text').textContent(),'synthetic source message');
    assert.equal(await page.evaluate(()=>actionClient.state.active===lineageTarget),true);assert.equal(await page.evaluate(()=>actionClient.view().draft),'三级续窗合成草稿，尚未发送');
    await page.screenshot({path:path.join(__dirname,`../test-artifacts/home-continuation-lineage-real-${engine.name()}.png`)});
    await page.locator('#continuation-history-nearer').click();await page.waitForFunction(()=>document.querySelector('#continuation-history-source').textContent.startsWith('第 1 级来源'));await page.getByText('第 1 页 · 0 条 · 已读至当前末尾',{exact:true}).waitFor();
    await page.locator('#continuation-history-search').click();await page.locator('#continuation-search-input').fill('synthetic source');await page.locator('#continuation-search-form button').click();await page.waitForFunction(()=>!document.querySelector('#continuation-search-input').disabled);assert.equal(await page.locator('#continuation-search-results li').count(),1);assert.match(await page.locator('#continuation-search-status').textContent(),/当前可访问的末尾/);
    await page.locator('#continuation-search-results button').click();await page.waitForFunction(()=>document.querySelector('#continuation-search-body').textContent==='synthetic source message');assert.equal(await page.evaluate(()=>actionClient.state.active===lineageTarget),true);assert.equal(await page.evaluate(()=>actionClient.view().draft),'三级续窗合成草稿，尚未发送');
    await page.screenshot({path:path.join(__dirname,`../test-artifacts/home-continuation-source-search-real-${engine.name()}.png`)});await page.locator('#continuation-search-close').click();
    const lineageStats=await page.evaluate(()=>actionRequest('/fixture/stats'));assert.equal(lineageStats.registrations,4);assert.equal(lineageStats.messages,1);assert.deepEqual(lineageStats.calls,[]);await page.locator('#continuation-history-close').click();
    await page.evaluate(()=>GuitingContinuationHistory.open(lineageReadingDescriptor,{continuous:true}));await page.waitForFunction(()=>document.querySelector('#continuation-history-status').textContent.startsWith('连续阅读'));await page.locator('#continuation-history-earlier').click();await page.waitForFunction(()=>document.querySelector('#continuation-history-source').textContent.startsWith('第 2 级来源')&&document.querySelector('#continuation-history-status').textContent.startsWith('连续阅读')&&document.querySelector('#continuation-history-messages .source-history-text')?.textContent==='synthetic source message');assert.equal(await page.locator('#continuation-history-messages .source-history-text').textContent(),'synthetic source message');assert.equal(await page.evaluate(()=>actionClient.readingMode(lineageTarget)),true);
    await page.screenshot({path:path.join(__dirname,`../test-artifacts/home-continuation-reading-real-${engine.name()}.png`)});await page.locator('#continuation-history-close').click();const readingStats=await page.evaluate(()=>actionRequest('/fixture/stats'));assert.equal(readingStats.registrations,4);assert.equal(readingStats.messages,1);assert.deepEqual(readingStats.calls,[]);
    await page.evaluate(()=>GuitingContext.openBudget({id:'actions-codex',title:'离线 Mock · 手动压缩',isCurrent:()=>true,request:actionRequest}));
    await page.waitForFunction(()=>!document.querySelector('#compact-start').disabled);await page.getByText('实际容量不足 1,000K，不套用 500K～800K 换窗方案。',{exact:true}).waitFor();await page.screenshot({path:path.join(__dirname,`../test-artifacts/home-context-stages-real-${engine.name()}.png`)});await page.locator('#compact-start').click();await page.locator('#compact-cancel').click();assert.deepEqual((await page.evaluate(()=>actionRequest('/fixture/stats'))).calls,[]);
    await page.locator('#compact-start').click();await page.locator('#compact-submit').click();
    await page.waitForFunction(async()=>{const value=await actionRequest('/app/sessions/actions-codex/compact');return value.operation?.status==='completed';});await page.locator('#budget-close').click();
    await page.evaluate(()=>GuitingLedger.open({id:'actions-codex',provider:'codex',title:'离线 Mock · 合成压缩回执',isCurrent:()=>true,request:actionRequest}));await page.locator('#ledger-body').waitFor({state:'visible'});
    assert.match(await page.locator('#ledger-events').textContent(),/手动压缩/);assert.match(await page.locator('#ledger-events').textContent(),/压缩后用量已观测/);assert.match(await page.locator('#ledger-events').textContent(),/180,000/);assert.match(await page.locator('#ledger-events').textContent(),/6,000/);assert.match(await page.locator('#ledger-events').textContent(),/重要记忆：不可用/);
    for(const width of [320,390,1440]){await page.setViewportSize({width,height:844});assert.ok(await page.locator('#ledger-dialog').evaluate(el=>el.scrollWidth<=el.clientWidth+1));}
    await page.setViewportSize({width:390,height:844});await page.locator('#ledger-events').scrollIntoViewIfNeeded();fs.mkdirSync(path.join(__dirname,'../test-artifacts'),{recursive:true});await page.screenshot({path:path.join(__dirname,`../test-artifacts/home-ledger-manual-actions-${engine.name()}.png`)});
    assert.deepEqual((await page.evaluate(()=>actionRequest('/fixture/stats'))).calls,['thread/compact/start']);assert.equal(await page.evaluate(()=>actionCalls.some(p=>p==='/app/send')),false);
    await page.locator('#ledger-close').click();
    await page.evaluate(()=>GuitingLedger.open({id:'storage-api',provider:'api',title:'离线 Mock · 分页与保留策略',isCurrent:()=>true,request:actionRequest}));
    await page.waitForFunction(()=>document.querySelector('#ledger-record-status').textContent.includes('第 1 页'));
    assert.match(await page.locator('#ledger-coverage').textContent(),/27 次/);assert.match(await page.locator('#ledger-data-health').textContent(),/1 条尚未确认入账/);assert.match(await page.locator('#ledger-data-health').textContent(),/原始用量已按策略清理/);
    assert.match(await page.locator('#ledger-data-health').textContent(),/曾主动停采 1 次/);
    assert.equal(await page.locator('#ledger-record-list .ledger-record').count(),25);assert.match(await page.locator('#ledger-record-list').textContent(),/原始用量已清理，统计保留/);
    await page.locator('#ledger-record-next').click();await page.waitForFunction(()=>document.querySelector('#ledger-record-status').textContent.includes('第 2 页'));
    assert.equal(await page.locator('#ledger-record-list .ledger-record').count(),2);assert.equal(await page.locator('#ledger-record-next').isDisabled(),true);assert.match(await page.locator('#ledger-coverage').textContent(),/27 次/);
    await page.locator('#ledger-record-status').scrollIntoViewIfNeeded();await page.screenshot({path:path.join(__dirname,`../test-artifacts/home-ledger-storage-${engine.name()}.png`)});
    await page.locator('#ledger-record-prev').click();await page.waitForFunction(()=>document.querySelector('#ledger-record-status').textContent.includes('第 1 页'));assert.equal(await page.locator('#ledger-record-list .ledger-record').count(),25);
    const downloadEvent=page.waitForEvent('download');await page.locator('#ledger-export-json').click();const data=JSON.parse(fs.readFileSync(await (await downloadEvent).path(),'utf8'));
    assert.equal(data.records.length,27);assert.equal(data.records.filter(r=>r._retention?.raw_removed&&r.raw_usage===null).length,8);
    await page.evaluate(()=>actionRequest('/fixture/delete-storage',{method:'POST'}));assert.equal((await page.evaluate(()=>actionRequest('/fixture/late-storage',{method:'POST'}))).inserted,false);assert.equal((await page.evaluate(()=>actionRequest('/fixture/stats'))).storage_records,0);
    await page.locator('#ledger-refresh').click();await page.waitForFunction(()=>document.querySelector('#ledger-body').hidden);assert.equal(await page.locator('#ledger-record-list').textContent(),'');
    await page.evaluate(async()=>{await actionRequest('/fixture/prepare-eligible',{method:'POST'});const budget=await actionRequest('/app/sessions/actions-codex/context-budget');if(budget.context_tokens!==500000||budget.context_window!==1000000||budget.stale!==false)throw Error('eligible fixture observation missing: '+JSON.stringify(budget));await actionClient.select('actions-codex');await actionClient.saveContinuationDraft('actions-codex',null);actionClient.draft('自动准备保留普通草稿');await actionClient.setAutoPrepare('actions-codex',true);window.autoBefore=await actionRequest('/fixture/stats');await actionClient.prepareContinuationDraft('actions-codex');});
    const automatic=await page.evaluate(()=>({packet:actionClient.continuationDraft('actions-codex'),status:actionClient.preparationStatus('actions-codex'),draft:actionClient.view().draft}));assert.equal(automatic.packet?.auto_prepared,true,JSON.stringify(automatic));assert.ok(automatic.packet.sources.some(s=>s.message_id===1));assert.equal(automatic.draft,'自动准备保留普通草稿');assert.deepEqual(await page.evaluate(()=>actionRequest('/fixture/stats')),await page.evaluate(()=>autoBefore));
    await page.evaluate(()=>openActionContinuation('actions-codex'));await page.waitForFunction(()=>document.querySelector('#continuation-draft-status').textContent.includes('自动准备的原文材料'));await page.screenshot({path:path.join(__dirname,`../test-artifacts/home-auto-preparation-real-${engine.name()}.png`)});await page.locator('#continuation-close').click();
    await page.evaluate(async()=>{await actionClient.select('actions-codex');await actionClient.setKeepChat('actions-codex',true);window.continuousBefore=await actionRequest('/fixture/stats');const target=await actionClient.createContinuation('actions-codex','真实 SQLite 连续入口合成草稿','actions-codex',crypto.randomUUID());window.continuousTarget=target.id;});
    const identity=await page.evaluate(()=>({info:actionClient.continuityInfo(),title:actionClient.displayTitle(),draft:actionClient.view().draft,rootDraft:actionClient.view('actions-codex').draft}));assert.equal(identity.info.anchor_id,'actions-codex');assert.equal(identity.info.target_id,await page.evaluate(()=>continuousTarget));assert.equal(identity.info.windows,2);assert.equal(identity.draft,'真实 SQLite 连续入口合成草稿');assert.equal(identity.rootDraft,'自动准备保留普通草稿');const continuousAfter=await page.evaluate(()=>actionRequest('/fixture/stats')),continuousBefore=await page.evaluate(()=>continuousBefore);assert.equal(continuousAfter.messages,continuousBefore.messages);assert.equal(continuousAfter.registrations,continuousBefore.registrations+1);assert.deepEqual(continuousAfter.calls,continuousBefore.calls);await page.evaluate(()=>actionClient.flush());await page.reload();await bind();assert.equal(await page.evaluate(()=>actionClient.continuityInfo().anchor_id),'actions-codex');assert.equal(await page.evaluate(()=>actionClient.displaySessions().some(s=>s.id===actionClient.state.active)),false);await page.evaluate(()=>openActionContinuation(actionClient.state.active));await page.waitForFunction(()=>!document.querySelector('#continuation-create').disabled);await page.screenshot({path:path.join(__dirname,`../test-artifacts/home-continuous-entry-real-${engine.name()}.png`)});await page.locator('#continuation-close').click();
    await page.evaluate(async()=>{window.rollSource=actionClient.state.active;await actionRequest('/fixture/rollover-eligible?sid='+encodeURIComponent(rollSource),{method:'POST'});await actionClient.select(rollSource);actionClient.draft('');await actionClient.saveContinuationDraft(rollSource,null);openActionContinuation(rollSource);});await page.waitForFunction(()=>!document.querySelector('#continuation-create').disabled);await page.locator('#continuation-text').fill('真实 SQLite 已核对的自动建窗材料');await page.locator('#continuation-auto-rollover').check();await page.waitForFunction(()=>document.querySelector('#continuation-auto-rollover-status').textContent.includes('一次许可已保存'));await page.locator('#continuation-close').click();await page.evaluate(async()=>{window.rollBefore=await actionRequest('/fixture/stats');await actionClient.runAutoRollover(rollSource);});
    const autoTarget=await page.evaluate(()=>({id:actionClient.state.active,status:actionClient.rolloverStatus(),draft:actionClient.view().draft,pending:actionClient.pendingContinuation(rollSource)}));assert.equal(autoTarget.status.arrived,true,JSON.stringify(autoTarget));assert.equal(autoTarget.draft,'真实 SQLite 已核对的自动建窗材料');assert.equal(autoTarget.pending,null);const rollAfter=await page.evaluate(()=>actionRequest('/fixture/stats')),rollBefore=await page.evaluate(()=>rollBefore);assert.equal(rollAfter.registrations,rollBefore.registrations+1);assert.equal(rollAfter.messages,rollBefore.messages);assert.deepEqual(rollAfter.calls,rollBefore.calls);await page.evaluate(()=>openActionContinuation(actionClient.state.active));await page.waitForFunction(()=>!document.querySelector('#continuation-create').disabled);assert.equal(await page.locator('#continuation-auto-rollover').isChecked(),false);await page.screenshot({path:path.join(__dirname,`../test-artifacts/home-auto-rollover-real-${engine.name()}.png`)});await page.locator('#continuation-close').click();
    await page.evaluate(()=>actionClient.close());assert.deepEqual(errors,[]);assert.deepEqual(unexpected,[]);
  }finally{await browser?.close();if(child&&!child.killed){child.kill('SIGTERM');await new Promise(resolve=>{child.once('exit',resolve);setTimeout(()=>{child.kill('SIGKILL');resolve();},2000).unref();});}server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
});
