const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {chromium,webkit}=require('playwright');
const {createPreview}=require('../scripts/provider-settings-preview.cjs');

for(const engine of [chromium,webkit])test(`pending continuation has an explicit recovery action and clears on identity change in ${engine.name()}`,{timeout:60000},async()=>{
  const server=createPreview({fixture:false});let browser;
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const origin=`http://127.0.0.1:${server.address().port}`;
  try{
    browser=await engine.launch({headless:true});const context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'});
    await context.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
    const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));await page.goto(origin+'/design-preview/?page=chat');
    await page.evaluate(()=>{
      window.recoveryCalls={create:0,reconcile:0,reads:0};window.recoveryHold=false;
      const saved={request_id:'11111111-1111-4111-8111-111111111111',source_version_id:'source',text:'已核对、尚未发送的合成续窗包',provider:'api'};
      window.openRecovery=()=>GuitingContext.openContinuation({id:'source',title:'合成恢复状态',isCurrent:()=>true,pendingContinuation:()=>saved,
        request:async()=>{recoveryCalls.reads++;throw Error('must not replace saved request');},continueDraft:async()=>{recoveryCalls.create++;},
        reconcileDraft:async()=>{recoveryCalls.reconcile++;if(recoveryHold)return new Promise(resolve=>window.releaseRecovery=resolve);throw Error('unknown');}});
      openRecovery();
    });
    await page.locator('#continuation-reconcile').waitFor({state:'visible'});
    assert.equal(await page.locator('#continuation-create').isDisabled(),true);assert.equal(await page.locator('#continuation-text').isEditable(),false);assert.equal(await page.locator('#continuation-copy').isDisabled(),false);
    await page.locator('#continuation-reconcile').click();await page.getByText('仍未确认创建结果，续窗包继续保留。请稍后核对，或复制后查看会话列表；不会重复建窗。',{exact:true}).waitFor();
    assert.equal(await page.locator('#continuation-text').inputValue(),'已核对、尚未发送的合成续窗包');assert.deepEqual(await page.evaluate(()=>recoveryCalls),{create:0,reconcile:1,reads:0});
    await page.evaluate(()=>recoveryHold=true);await page.locator('#continuation-reconcile').click();await page.waitForFunction(()=>!!window.releaseRecovery);
    await page.evaluate(()=>window.dispatchEvent(new Event('guiting:auth-change')));assert.equal(await page.locator('#continuation-dialog').isVisible(),false);assert.equal(await page.locator('#continuation-text').inputValue(),'');
    await page.evaluate(()=>releaseRecovery());assert.equal(await page.locator('#continuation-dialog').isVisible(),false);assert.deepEqual(errors,[]);
  }finally{await browser?.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
});

for(const engine of [chromium,webkit])test(`manual compaction confirmation and editable continuation in ${engine.name()}`,{timeout:60000},async()=>{
  const server=createPreview({fixture:false});let browser;
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const origin=`http://127.0.0.1:${server.address().port}`;
  try{
    browser=await engine.launch({headless:true});const context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'});
    await context.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
    const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));await page.goto(origin+'/design-preview/?page=chat');
    await page.evaluate(()=>{
      window.actions={posts:[],drafts:[],fail:false,operation:null,canStart:true};
      window.actionsTarget={id:'actions-a',title:'我们的日常',isCurrent:()=>true,continueDraft:async text=>{actions.drafts.push(text);if(actions.fail)throw Error('offline');},request:async(path,options)=>{
        if(path.endsWith('/continuation'))return {ok:true,contract_version:1,api_session:'actions-a',text:'合成聊天摘录\n关键决定：',sources:[{message_id:1}],partial:true};
        if(path.endsWith('/context-budget'))return {ok:true,contract_version:1,api_session:'actions-a',provider:'codex',usage:{},context_window:null};
        if(options?.method==='POST'){
          actions.posts.push({path,body:JSON.parse(options.body)});actions.canStart=false;
          actions.operation={request_id:JSON.parse(options.body).request_id,status:path.endsWith('/reconcile')?'reconcile_queued':'queued'};
          if(actions.fail)throw Error('offline');
        }
        return {ok:true,contract_version:1,api_session:'actions-a',supported:true,can_start:actions.canStart,operation:actions.operation};
      }};
      GuitingContext.openBudget(actionsTarget);
    });
    await page.waitForFunction(()=>!document.querySelector('#compact-start').disabled);
    await page.locator('#compact-start').click();await page.locator('#compact-cancel').click();assert.equal(await page.evaluate(()=>actions.posts.length),0);
    await page.locator('#compact-start').click();await page.locator('#compact-submit').click();await page.getByText('压缩已排队',{exact:true}).waitFor();
    assert.equal(await page.evaluate(()=>actions.posts.length),1);assert.equal(await page.locator('#compact-start').isDisabled(),true);
    await page.locator('#budget-close').click();await page.evaluate(()=>{actions.operation.status='unknown';GuitingContext.openBudget(actionsTarget);});
    await page.locator('#compact-reconcile').waitFor();assert.equal(await page.evaluate(()=>actions.posts.length),1);
    await page.locator('#compact-reconcile').click();await page.getByText('已排队核对结果',{exact:true}).waitFor();
    assert.deepEqual(await page.evaluate(()=>actions.posts.map(p=>p.body.request_id)),await page.evaluate(()=>[actions.operation.request_id,actions.operation.request_id]));
    await page.locator('#budget-close').click();await page.evaluate(()=>{actions.operation.status='completed';actions.canStart=true;GuitingContext.openBudget(actionsTarget);});
    await page.waitForFunction(()=>!document.querySelector('#compact-start').disabled);await page.evaluate(()=>actions.fail=true);
    await page.locator('#compact-start').click();await page.locator('#compact-submit').click();await page.getByText('提交结果尚未确认，请刷新核对。不会自动重试压缩。',{exact:true}).waitFor();
    await page.locator('#budget-refresh').click();await page.getByText('压缩已排队',{exact:true}).waitFor();assert.equal(await page.evaluate(()=>actions.posts.length),3);
    await page.locator('#budget-close').click();await page.evaluate(()=>{actions.fail=false;GuitingContext.openContinuation(actionsTarget);});
    await page.waitForFunction(()=>!document.querySelector('#continuation-create').disabled);
    await page.locator('#continuation-text').fill('我核对后的背景\n下一步：继续做归汀。');
    for(const width of [320,390,1440]){await page.setViewportSize({width,height:844});assert.ok(await page.locator('#continuation-dialog').evaluate(el=>el.scrollWidth<=el.clientWidth+1));}
    await page.setViewportSize({width:390,height:844});fs.mkdirSync(path.join(__dirname,'../test-artifacts'),{recursive:true});
    await page.screenshot({path:path.join(__dirname,`../test-artifacts/home-continuation-${engine.name()}.png`)});
    await page.locator('#continuation-create').click();await page.waitForFunction(()=>!document.querySelector('#continuation-dialog').open);
    assert.deepEqual(await page.evaluate(()=>actions.drafts),['我核对后的背景\n下一步：继续做归汀。']);
    await page.evaluate(()=>{actions.fail=true;GuitingContext.openContinuation(actionsTarget);});await page.waitForFunction(()=>!document.querySelector('#continuation-create').disabled);
    await page.locator('#continuation-text').fill('失败后保留的编辑');await page.locator('#continuation-create').click();await page.getByText('新窗创建结果尚未确认，请先查看会话列表。续窗包仍在这里，可以复制保存。',{exact:true}).waitFor();
    assert.equal(await page.locator('#continuation-text').inputValue(),'失败后保留的编辑');assert.equal(await page.locator('#continuation-create').isDisabled(),true);assert.equal(await page.locator('#continuation-copy').isDisabled(),false);
    await page.locator('#continuation-close').click();assert.deepEqual(errors,[]);await context.close();
  }finally{await browser?.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
});

for(const engine of [chromium,webkit])test(`context budget sources, unknowns and lifecycle in ${engine.name()}`,{timeout:60000},async()=>{
  const server=createPreview({fixture:false});let browser;
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const origin=`http://127.0.0.1:${server.address().port}`;
  try{
    browser=await engine.launch({headless:true});const context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'});
    await context.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
    const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));await page.goto(origin+'/design-preview/?page=chat');
    await page.evaluate(()=>{
      window.budgetFixture={ok:true,contract_version:1,api_session:'budget-a',provider:'codex',model:'fixture-model',usage:{input_tokens:1200,output_tokens:300,total_tokens:1500},context_tokens:1500,context_window:10000,observed_at:'2026-10-12T00:01:00Z',stale:false,compaction:null};
      window.budgetReads=0;window.budgetFail=false;window.stageCreated=0;
      window.openBudgetFixture=()=>GuitingContext.openBudget({id:'budget-a',title:'我们的日常',isCurrent:()=>true,continueDraft:async()=>stageCreated++,request:async path=>{budgetReads++;if(budgetFail)throw Error('offline');if(path.endsWith('/continuation'))return {ok:true,contract_version:1,api_session:'budget-a',text:'合成接续材料 · 尚未创建',partial:false,sources:[],created_at:new Date().toISOString()};return {...budgetFixture};}});
      openBudgetFixture();
    });
    await page.getByText('约 15.0% 已用',{exact:true}).waitFor();assert.equal(await page.locator('#budget-remaining').textContent(),'8,500');
    for(const width of [320,390,1440]){await page.setViewportSize({width,height:844});assert.ok(await page.locator('#budget-dialog').evaluate(el=>el.scrollWidth<=el.clientWidth+1));}
    await page.setViewportSize({width:390,height:844});fs.mkdirSync(path.join(__dirname,'../test-artifacts'),{recursive:true});await page.screenshot({path:path.join(__dirname,`../test-artifacts/home-budget-${engine.name()}.png`)});
    await page.evaluate(()=>Object.assign(budgetFixture,{context_tokens:500000,context_window:1000000,observed_at:new Date().toISOString(),stale:false}));await page.locator('#budget-refresh').click();await page.getByText('已到 500K 准备线，可先整理并核对接续材料。',{exact:true}).waitFor();assert.match(await page.locator('#budget-stage-distance').textContent(),/100,000/);
    await page.locator('#budget-stage-prepare').click();await page.locator('#continuation-dialog').waitFor({state:'visible'});await page.waitForFunction(()=>document.querySelector('#continuation-text').value==='合成接续材料 · 尚未创建');assert.equal(await page.evaluate(()=>stageCreated),0);await page.locator('#continuation-close').click();await page.evaluate(()=>openBudgetFixture());await page.getByText('已到 500K 准备线，可先整理并核对接续材料。',{exact:true}).waitFor();
    for(const [used,expected] of [[600000,'已到 600K 默认换窗线，建议换窗。'],[700000,'已超过 700K 日常兜底线，应优先换窗。'],[800000,'已到 800K 特殊应急线，不作为日常目标。']]){await page.evaluate(used=>budgetFixture.context_tokens=used,used);await page.locator('#budget-refresh').click();await page.getByText(expected,{exact:true}).waitFor();}
    await page.screenshot({path:path.join(__dirname,`../test-artifacts/home-context-stages-emergency-${engine.name()}.png`)});
    await page.evaluate(()=>budgetFixture.stale=true);await page.locator('#budget-refresh').click();await page.getByText('历史或未确认观测，换窗阶段不可用。',{exact:true}).waitFor();assert.equal(await page.locator('#budget-stage-distance').textContent(),'距离换窗线：不可用');await page.screenshot({path:path.join(__dirname,`../test-artifacts/home-context-stages-unavailable-${engine.name()}.png`)});
    await page.evaluate(()=>{budgetFixture.compaction={status:'compacting'};budgetFixture.context_tokens=null;budgetFixture.context_window=null;});
    await page.locator('#budget-refresh').click();await page.getByText('Codex 正在压缩上下文',{exact:true}).waitFor();assert.equal(await page.locator('#budget-meter').isVisible(),false);assert.equal(await page.locator('#budget-remaining').textContent(),'无法计算');
    await page.evaluate(()=>{budgetFixture.provider='api';budgetFixture.usage={input_tokens:0,output_tokens:0};budgetFixture.compaction=null;});
    await page.locator('#budget-refresh').click();await page.getByText('API 回复用量',{exact:true}).waitFor();assert.equal(await page.locator('#budget-input').textContent(),'0');assert.equal(await page.locator('#budget-total').textContent(),'尚未提供');assert.equal(await page.locator('#budget-meter').isVisible(),false);
    await page.evaluate(()=>budgetFail=true);await page.locator('#budget-refresh').click();await page.getByText('暂时无法读取上下文用量，请联网后刷新。',{exact:true}).waitFor();assert.equal(await page.locator('#budget-details').isVisible(),false);
    await page.locator('#budget-close').click();await page.evaluate(()=>{budgetFail=false;openBudgetFixture();});await page.getByText('API 回复用量',{exact:true}).waitFor();
    // Close/reopen before the first delayed response: the old owner cannot paint.
    await page.locator('#budget-close').click();
    await page.evaluate(()=>{
      GuitingContext.openBudget({id:'old',title:'old',isCurrent:()=>true,request:()=>new Promise(resolve=>window.resolveOldBudget=resolve)});
      document.querySelector('#budget-dialog').close();openBudgetFixture();
    });
    await page.getByText('API 回复用量',{exact:true}).waitFor();
    await page.evaluate(()=>resolveOldBudget({...budgetFixture,api_session:'old',model:'WRONG SESSION'}));
    assert.notEqual(await page.locator('#budget-model').textContent(),'WRONG SESSION');
    await page.evaluate(()=>window.dispatchEvent(new Event('guiting:auth-change')));await page.locator('#budget-dialog').waitFor({state:'hidden'});assert.equal(await page.locator('#budget-stage-status').textContent(),'');assert.equal(await page.locator('#budget-stage').getAttribute('data-stage'),null);assert.deepEqual(errors,[]);await context.close();
  }finally{await browser?.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
});

for(const engine of [chromium,webkit])test(`session context save, conflict and mobile layout in ${engine.name()}`,{timeout:60000},async()=>{
  const server=createPreview({fixture:false});let browser;
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const origin=`http://127.0.0.1:${server.address().port}`;
  try{
    browser=await engine.launch({headless:true});const context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'});
    await context.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
    const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));await page.goto(origin+'/design-preview/?page=chat');
    await page.evaluate(()=>{
      const config={user_name:'',assistant_name:'',relationship:'',tone:'',avoid:'',mode:'',recent:'',project:'',agreements:'',timezone:'',state_enabled:true,relationship_enabled:true,time_enabled:true};
      window.contextFixture={revision:0,config,current:true,fail:false,reads:0,writes:0};
      window.openContextFixture=()=>window.GuitingContext.open({id:'fixture-session',title:'我们的日常',isCurrent:()=>contextFixture.current,request:async(path,options)=>{
        const f=contextFixture;if(f.fail)throw Error('offline');if(options?.method==='PATCH'){
          f.writes++;const body=JSON.parse(options.body);if(body.revision!==f.revision)throw Error('409');f.revision++;f.config=body.config;
        }else f.reads++;
        return {ok:true,contract_version:1,root_id:'fixture-session',revision:f.revision,config:{...f.config},updated_at:f.revision?'2026-10-11T12:00:00Z':null};
      }});window.openContextFixture();
    });
    await page.waitForFunction(()=>!document.querySelector('#context-save').disabled);
    await page.locator('[name="user_name"]').fill('汀汀');await page.locator('[name="assistant_name"]').fill('阿晏');
    await page.locator('[name="project"]').fill('一起把归汀慢慢做好');await page.locator('[name="tone"]').fill('自然一点，直接一点');
    await page.locator('[name="mode"]').fill('安静陪着');
    for(const width of [320,390,1440]){await page.setViewportSize({width,height:844});assert.ok(await page.locator('#context-dialog').evaluate(el=>el.scrollWidth<=el.clientWidth+1));}
    await page.setViewportSize({width:390,height:844});await page.locator('#context-save').click();await page.getByText('已保存，从下一条消息生效。',{exact:true}).waitFor();
    fs.mkdirSync(path.join(__dirname,'../test-artifacts'),{recursive:true});await page.locator('#context-dialog').evaluate(el=>el.scrollTop=0);await page.screenshot({path:path.join(__dirname,`../test-artifacts/home-context-${engine.name()}.png`)});
    await page.locator('#context-close').click();await page.evaluate(()=>openContextFixture());await page.waitForFunction(()=>!document.querySelector('#context-save').disabled);
    assert.equal(await page.locator('[name="project"]').inputValue(),'一起把归汀慢慢做好');
    // An older form must not overwrite a newer device's save.
    await page.evaluate(()=>{contextFixture.revision++;contextFixture.config.tone='另一设备的新语气';});
    await page.locator('[name="tone"]').fill('旧页面');await page.locator('#context-save').click();await page.getByText('设置已在其他页面修改；请刷新后再编辑，避免覆盖。',{exact:true}).waitFor();
    assert.equal(await page.locator('[name="tone"]').inputValue(),'旧页面');assert.equal(await page.evaluate(()=>contextFixture.config.tone),'另一设备的新语气');assert.equal(await page.locator('#context-save').isDisabled(),true);
    await page.locator('#context-refresh').click();await page.waitForFunction(()=>!document.querySelector('#context-save').disabled);assert.equal(await page.locator('[name="tone"]').inputValue(),'另一设备的新语气');
    await page.locator('[name="state_enabled"]').uncheck();await page.locator('[name="relationship_enabled"]').uncheck();await page.locator('[name="time_enabled"]').uncheck();await page.locator('#context-save').click();await page.getByText('已保存，从下一条消息生效。',{exact:true}).waitFor();
    assert.equal(await page.evaluate(()=>contextFixture.config.relationship_enabled),false);assert.equal(await page.evaluate(()=>contextFixture.config.user_name),'汀汀');
    await page.locator('#context-reset').click();assert.equal(await page.locator('[name="user_name"]').inputValue(),'');assert.equal(await page.evaluate(()=>contextFixture.config.user_name),'汀汀','reset needs an explicit save');
    await page.evaluate(()=>contextFixture.fail=true);await page.locator('#context-refresh').click();await page.getByText('暂时无法读取设置，请联网后刷新。',{exact:true}).waitFor();assert.equal(await page.locator('#context-save').isDisabled(),true);
    await page.locator('#context-close').click();assert.deepEqual(errors,[]);await context.close();
  }finally{await browser?.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
});

for(const engine of [chromium,webkit])test('state capsule review, explicit identity transfer and expiry in '+engine.name(),{timeout:60000},async()=>{
  const server=createPreview({fixture:false});let browser;
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const origin='http://127.0.0.1:'+server.address().port;
  try{
    browser=await engine.launch({headless:true});
    const context=await browser.newContext({viewport:{width:390,height:844},timezoneId:'Asia/Singapore',serviceWorkers:'block'});
    await context.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
    const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
    await page.goto(origin+'/design-preview/?page=chat');
    await page.evaluate(()=>{
      window.capsuleFixture={revision:1,writes:0,reads:0,current:true,messages:[{id:12,text:'附录里的日期还没核对'}],
        config:{user_name:'',assistant_name:'',relationship:'',tone:'原本的语气',avoid:'',mode:'',recent:'昨天读完第三章',
          project:'整理读书笔记',agreements:'',timezone:'',state_enabled:true,relationship_enabled:true,time_enabled:true}};
      window.openCapsule=()=>window.GuitingContext.open({id:'api-version',root:'api-root',title:'读书的下午',provider:'api',
        isCurrent:()=>capsuleFixture.current,recentMessages:()=>capsuleFixture.messages,
        identitySources:()=>[{id:'native',title:'夜航',provider:'codex'},{id:'second',title:'其他对话',provider:'api'}],
        request:async(path,options)=>{
          const f=capsuleFixture;
          if(path==='/app/sessions/native/context/identity'){
            f.reads++;if(f.hold)await new Promise(r=>window.releaseIdentity=r);
            return {ok:true,contract_version:1,root_id:'native',revision:7,identity:{identity:'一起读书的搭档',tone:'自然、简短',assistant_name:'小灯'}};
          }
          if(path!=='/app/sessions/api-version/context')throw Error('Unexpected transport');
          if(options?.method==='PATCH'){
            const body=JSON.parse(options.body);
            if(body.revision!==f.revision)throw Error('409');
            ++f.writes;++f.revision;f.config=body.config;
          }
          return {ok:true,contract_version:1,capsule_version:1,root_id:'api-root',revision:f.revision,config:{...f.config},updated_at:'2026-12-13'};
        }});
      return openCapsule();
    });
    const loc=s=>page.locator(s),input=k=>loc('[name="'+k+'"]');
    await loc('#capsule-card').waitFor({state:'visible'});
    await loc('#capsule-preview summary').click();
    assert.match(await loc('#capsule-value').textContent(),/昨天读完第三章/);
    await loc('#capsule-recent summary').click();await loc('#capsule-destination').selectOption('unresolved');
    // The details toggle is asynchronous. Simulate deletion only once the
    // original message is offered, then try that same rendered choice.
    const offered=loc('#capsule-excerpts').getByRole('button',{name:'附录里的日期还没核对',exact:true});
    await offered.waitFor({state:'visible'});
    await page.evaluate(()=>capsuleFixture.messages=[]);await offered.click();
    assert.equal(await loc('#capsule-excerpt-note').textContent(),'原消息已变化，请重新展开。');
    assert.equal(await loc('#capsule-excerpts button').count(),0);
    assert.equal(await input('unresolved').inputValue(),'');
    await page.evaluate(()=>capsuleFixture.messages=[{id:14,text:'第一版的插画在哪一页？'}]);
    await loc('#capsule-recent summary').click();await loc('#capsule-recent summary').click();
    await loc('#capsule-excerpts').getByRole('button',{name:'第一版的插画在哪一页？',exact:true}).click();
    assert.equal(await input('unresolved').inputValue(),'第一版的插画在哪一页？');
    await input('short_term').fill('在地铁上，回复短一些');
    await input('short_term_until').fill('2001-01-01T08:00');
    assert.match(await loc('#capsule-status').textContent(),/到期/);
    assert.doesNotMatch(await loc('#capsule-value').textContent(),/地铁/);
    await input('short_term_until').fill('2099-01-01T08:00');
    await loc('#capsule-import summary').click();await loc('#capsule-source').selectOption('native');
    assert.equal(await page.evaluate(()=>capsuleFixture.reads),0);
    await loc('#capsule-review').click();await loc('#capsule-apply').waitFor({state:'visible'});
    assert.equal(await input('tone').inputValue(),'原本的语气');
    await loc('#capsule-apply').click();assert.equal(await input('tone').inputValue(),'自然、简短');
    assert.equal(await input('project').inputValue(),'整理读书笔记');
    assert.equal(await page.evaluate(()=>capsuleFixture.writes),0);
    for(const width of [320,390,1440]){
      await page.setViewportSize({width,height:844});
      assert.ok(await loc('#context-dialog').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    }
    await page.setViewportSize({width:390,height:844});await loc('#context-save').click();
    await page.getByText('已保存，从下一条消息生效。',{exact:true}).waitFor();
    assert.equal(await page.evaluate(()=>capsuleFixture.config.short_term_until),'2099-01-01T00:00:00.000Z');
    await loc('#context-dialog').evaluate(el=>el.scrollTop=0);
    fs.mkdirSync(path.join(__dirname,'../test-artifacts'),{recursive:true});
    await page.screenshot({path:path.join(__dirname,'../test-artifacts/home-capsule-'+engine.name()+'.png')});
    await input('capsule_enabled').uncheck();
    assert.doesNotMatch(await loc('#capsule-value').textContent(),/小灯|地铁|第三章|插画/);
    await loc('#context-save').click();await page.waitForFunction(()=>capsuleFixture.writes===2);
    await loc('#context-close').click();await page.evaluate(()=>openCapsule());
    assert.equal(await input('capsule_enabled').isChecked(),false);
    assert.equal(await input('identity').inputValue(),'一起读书的搭档');
    assert.equal(await input('short_term_until').inputValue(),'2099-01-01T08:00');
    await input('capsule_enabled').check();
    assert.match(await loc('#capsule-value').textContent(),/地铁/);
    await page.evaluate(()=>capsuleFixture.hold=true);await loc('#capsule-import summary').click();
    await loc('#capsule-source').selectOption('native');await loc('#capsule-review').click();
    await page.waitForFunction(()=>!!window.releaseIdentity);
    await page.evaluate(()=>{window.dispatchEvent(new Event('guiting:auth-change'));releaseIdentity();});
    await loc('#context-dialog').waitFor({state:'hidden'});
    assert.equal(await input('identity').inputValue(),'');
    assert.equal(await loc('#capsule-import-value').textContent(),'');
    assert.equal(await loc('#capsule-value').textContent(),'');
    assert.equal(await page.evaluate(()=>capsuleFixture.writes),2);assert.deepEqual(errors,[]);
  }finally{await browser?.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
});

for(const engine of [chromium,webkit])test('time preview follows the selected version and guards pending reads in '+engine.name(),{timeout:60000},async()=>{
  const server=createPreview({fixture:false});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const origin='http://127.0.0.1:'+server.address().port;
  let browser;
  try{
    browser=await engine.launch({headless:true});
    const context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block',timezoneId:'Asia/Singapore'});
    const errors=[];
    await context.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():(errors.push('external'),r.abort()));
    const page=await context.newPage(),loc=s=>page.locator(s);
    page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(8000);
    await page.goto(origin+'/design-preview/?page=chat');
    await page.evaluate(async()=>{
      const config={user_name:'',assistant_name:'',relationship:'',tone:'',avoid:'',mode:'',recent:'',project:'',agreements:'',
        timezone:'',state_enabled:true,relationship_enabled:true,time_enabled:true};
      const f=window.turnFixture={selected:'alt',revision:3,config,reads:[],writes:[],sleep_enabled:true,scenario:'ok'};
      window.openTime=()=>GuitingContext.open({id:'room',root:'room',title:'雨天的阅读计划',provider:'api',
        isCurrent:()=>true,clockVersion:()=>f.selected,request:async(path,opts={})=>{
          if(path.includes('/clock?')){
            f.reads.push(path);
            const val={ok:true,contract_version:1,root_id:'room',revision:f.revision,api_session:f.scenario==='foreign'?'wrong':f.selected,
              time:{local_time:'2026-12-14T00:05:00+08:00',weekday:'周一',timezone:'Asia/Singapore',
                previous_user_time:'2026-12-13T23:55:00+08:00',previous_role:'assistant',gap_seconds:30,user_gap_seconds:600,
                ...(f.sleep_enabled?{rest:'soon'}:{})}};
            if(f.scenario==='hold')await new Promise(r=>window.finishClock=r);
            if(f.scenario==='bad')val.time.user_gap_seconds=-1;
            if(f.scenario==='mismatch')val.time.user_gap_seconds=900;
            if(f.scenario==='incomplete')delete val.time.gap_seconds;
            if(f.scenario==='stale')val.revision--;
            return val;
          }
          if(path!=='/app/sessions/room/context')throw Error('unexpected');
          if(opts.method==='PATCH'){
            const b=JSON.parse(opts.body);f.writes.push(b);
            if(b.revision!==f.revision)throw Error('409');
            ++f.revision;f.config=b.config;f.sleep_enabled=b.sleep_enabled;
          }
          return {ok:true,contract_version:1,capsule_version:1,root_id:'room',revision:f.revision,config:f.config,
            ...(f.scenario==='legacy'?{}:{sleep_enabled:f.sleep_enabled})};
        }});
      await window.openTime();
    });
    const jump=loc('#clock-jump'),fetchTime=loc('#clock-refresh'),sample=loc('#clock-sample');
    const pref=loc('[name=sleep_enabled]'),time=loc('[name=time_enabled]');
    await jump.click();
    assert.equal(await pref.isChecked(),true);
    assert.deepEqual(await page.evaluate(()=>turnFixture.reads),[]);
    await fetchTime.click();
    await sample.getByText(/距你上次发言/).waitFor();
    assert.match(await sample.innerText(),/23:55/);
    assert.match(await sample.innerText(),/10 分钟/);
    assert.match(await sample.innerText(),/30 秒/);
    assert.match(await sample.innerText(),/刚说过晚安/);
    assert.deepEqual(await page.evaluate(()=>turnFixture.reads),['/app/sessions/alt/context/clock?timezone=Asia%2FSingapore']);
    for(const width of [320,390,1280]){
      await page.setViewportSize({width,height:800});
      assert.ok(await loc('#context-dialog').evaluate(d=>d.scrollWidth<=d.clientWidth+1));
      const heights=await loc('#clock-jump,#clock-card .context-toggle,#clock-refresh').evaluateAll(
        buttons=>buttons.map(el=>el.getBoundingClientRect().height));
      assert.equal(heights.length,4);
      assert.ok(heights.every(h=>h>=44));
    }
    await page.setViewportSize({width:390,height:844});
    await pref.uncheck();assert.ok(await fetchTime.isDisabled());assert.equal(await sample.textContent(),'');
    await loc('#context-save').click();await page.getByText('已保存，从下一条消息生效。',{exact:true}).waitFor();
    assert.ok(await time.isChecked());
    await fetchTime.click();await sample.getByText(/距你上次发言/).waitFor();assert.doesNotMatch(await sample.innerText(),/晚安/);
    const writes=await page.evaluate(()=>turnFixture.writes);
    assert.equal(writes.length,1);assert.equal(writes[0].sleep_enabled,false);assert.equal(writes[0].config.time_enabled,true);
    await time.uncheck();assert.ok(await fetchTime.isDisabled());assert.ok(await pref.isDisabled());await time.check();
    await loc('[name=capsule_enabled]').uncheck();assert.ok(await fetchTime.isDisabled());await loc('[name=capsule_enabled]').check();
    for(const scenario of ['foreign','stale','bad','mismatch','incomplete']){
      await page.evaluate(s=>turnFixture.scenario=s,scenario);await fetchTime.click();
      await sample.filter({hasText:/请刷新|无法核对/}).waitFor();
      assert.doesNotMatch(await sample.textContent(),/23:55/);
    }
    await page.evaluate(()=>turnFixture.scenario='hold');
    await fetchTime.click();await page.waitForFunction(()=>!!window.finishClock);
    await page.evaluate(()=>{turnFixture.selected='new';finishClock();delete window.finishClock;});
    await sample.filter({hasText:/版本或设置已变化/}).waitFor();
    await fetchTime.click();await page.waitForFunction(()=>!!window.finishClock);
    await page.evaluate(()=>{window.dispatchEvent(new Event('guiting:auth-change'));finishClock();});
    await loc('#context-dialog').waitFor({state:'hidden'});assert.equal(await sample.textContent(),'');
    await page.evaluate(async()=>{turnFixture.scenario='legacy';await window.openTime();});
    assert.ok(await jump.isHidden());assert.ok(await pref.isHidden());assert.deepEqual(errors,[]);
  }finally{await browser?.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
});

for(const engine of [chromium,webkit])test('model selection stays scoped to one chat in '+engine.name(),{timeout:75000},async()=>{
  const server=createPreview({fixture:false}),serve=server.listeners('request')[0],streams=new Set();
  const errors=[],writes=[],catalog=[],blocked=[];
  const path='/app/sessions/room/model-routing',basis='c'.repeat(64);
  let settings={ok:true,contract_version:1,api_session:'room',root_id:'room',provider:'api',revision:0,
    default_model:'base',stale:false,basis,policy:{mode:'default',locked:'',once:'',rules:{}}};
  server.removeAllListeners('request');
  server.on('request',async(req,res)=>{
    const u=new URL(req.url,'http://fixture.invalid'),p=u.pathname.slice(6);
    if(!u.pathname.startsWith('/relay/'))return serve(req,res);
    const json=(data,status=200)=>res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'private, no-store'}).end(JSON.stringify(data));
    if(req.headers.authorization!=='Bearer synthetic-routing'&&u.searchParams.get('token')!=='synthetic-routing')return json({},401);
    if(req.method!=='GET'){
      let raw='';for await(const chunk of req)raw+=chunk;
      const body=JSON.parse(raw||'{}');writes.push([p,req.method,body]);
      if(req.method!=='PATCH'||p!==path)return json({},400);
      if(body.revision!==settings.revision)return json({detail:'model_route_changed'},409);
      settings={...settings,policy:body.policy,revision:settings.revision+1};return json(settings);
    }
    if(p===path)return json(settings);
    if(p==='/app/provider/capabilities')return json({contract_version:1,model_routing:1,web_sessions:{provider_immutable:true,providers:{api:{create:true},codex:{create:false}}}});
    if(p==='/app/sessions')return json({active_session:'room',legacy_available:false,sessions:[{id:'room',provider:'api',title:'读书会'}]});
    if(p==='/app/history')return json({messages:Number(u.searchParams.get('since'))>0?[]:[
      {id:1,from:'human',kind:'user',text:'时间？',ts:'2026-12-12T01:00:00Z',meta:{api_session:'room'}},
      {id:2,from:'ai',kind:'reply',text:'周六。',ts:'2026-12-12T01:00:05Z',meta:{api_session:'room',provider:'api',api:{model:'base',usage:{total_tokens:20},reply_cost:{
        basis:'estimated_price_snapshot',scope:'reply_tokens',requests:1,priced:1,amounts:[{currency:'USD',amount:'0.002'}]}}}}]});
    if(p==='/app/stream'){res.writeHead(200,{'Content-Type':'text/event-stream'});res.write(': ready\n\n');streams.add(res);req.on('close',()=>streams.delete(res));return;}
    if(p==='/app/provider/api/models'){catalog.push(p);return json({models:['base','dev','quick']});}
    if(p==='/app/provider/api/config')return json({model:'base',url:'https://fixture.invalid',has_key:true});
    if(p==='/provider/status')return json({connected:false});
    if(p==='/app/brain')return json({target:'loop'});
    return json({},404);
  });
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const origin='http://127.0.0.1:'+server.address().port;
  let browser;
  try{
    browser=await engine.launch({headless:true});
    const ctx=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'});
    await ctx.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():(blocked.push(r.request().url()),r.abort()));
    await ctx.addInitScript(apiBase=>window.GUITING_CONFIG={apiBase},origin+'/relay');
    const page=await ctx.newPage(),$=selector=>page.locator(selector);
    page.setDefaultTimeout(9000);page.on('pageerror',e=>errors.push(e.message));
    await page.goto(origin+'/design-preview/?page=chat');
    await page.evaluate(base=>GuitingLogin.remember(base,'synthetic-routing'),origin+'/relay');
    await page.reload();
    const label=async value=>page.waitForFunction(v=>document.querySelector('#chat-route span')?.textContent===v,value);
    const open=async()=>{await $('#chat-route').click();await page.waitForFunction(()=>!document.querySelector('#route-save').disabled);};
    await label('base');
    await $('.message-model-cost').waitFor({state:'attached'});
    assert.equal(await $('.message-model-cost').isVisible(),false);
    await $('.message-more').last().click();
    assert.match(await $('#message-details-content').textContent(),/预估 USD 0\.002/);
    await page.evaluate(()=>document.querySelector('#message-details').closest('dialog').close());
    await open();assert.deepEqual(catalog,[]);
    await $('#route-catalog').click();await page.waitForFunction(()=>document.querySelector('#route-models').options.length===3);
    await $('[data-route-mode=auto]').click();await $('#route-save').click();
    assert.match(await $('#route-feedback').textContent(),/至少/);
    await $('#route-code').fill('dev');await $('#route-once').fill('quick');
    assert.equal(await $('#route-feedback').getAttribute('data-error'),'false');
    assert.deepEqual(writes,[]);
    await $('#route-save').click();await label('仅下一条 · quick');
    assert.deepEqual(writes,[[path,'PATCH',{revision:0,root_id:'room',basis,policy:{mode:'auto',rules:{code:'dev'},once:'quick',locked:''}}]]);
    settings={...settings,revision:2,policy:{...settings.policy,once:''}};
    await page.reload();await label('自动 · base');await $('#message-input').fill('写一段代码');await label('编程 · dev');
    await open();await $('[data-route-mode=locked]').click();await $('#route-locked').fill('dev');
    settings={...settings,revision:3};await $('#route-save').click();
    await page.waitForFunction(()=>document.querySelector('#route-feedback').textContent.includes('已变化'));
    assert.equal(await $('#route-save').isDisabled(),true);
    await $('#route-reload').click();await page.waitForFunction(()=>!document.querySelector('#route-save').disabled);
    await $('#route-clear').click();await $('#route-save').click();await label('base');
    assert.equal(await $('#message-input').inputValue(),'写一段代码');
    await open();await page.evaluate(()=>window.dispatchEvent(new Event('guiting:auth-change')));
    assert.equal(await $('#route-dialog').isVisible(),false);
    assert.equal(await $('#route-default').textContent(),'');
    assert.equal(writes.length,3);assert.deepEqual(errors,[]);assert.deepEqual(blocked,[]);
  }finally{
    for(const res of streams)res.end();
    await browser?.close();server.closeAllConnections();await new Promise(r=>server.close(r));
  }
});
