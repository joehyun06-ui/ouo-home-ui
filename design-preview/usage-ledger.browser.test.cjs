const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {chromium,webkit}=require('playwright');
const {createPreview}=require('../scripts/provider-settings-preview.cjs');
const {samples}=require('../tests/rollover-preview-fixtures.json');

async function fixture(page){
  await page.evaluate(()=>{
    const metrics=Object.fromEntries(['input','output','reasoning','total','cache_read','cache_write','cache_miss'].map(k=>[k,{value:null,reported_requests:0,requests:1,complete:false}]));
    const summary={requests:1,observed_turns:1,metrics,costs:[],cache_hit_rate:null,cache_rate_complete:false,latency_ms:null,latency_requests:0,status_requests:1,error_rate:0,timeouts:0,rate_limited:0,retries:0};
    window.ledgerMock={reads:0,recordReads:0,puts:[],requests:[],pending:[],holdNext:false,fail:null,corrupt:false,budgets:[],current:'session-a',tokens:50000,
      settings:{revision:1,policy:{threshold_tokens:130000,warning_margin_tokens:32000,timezone:'Asia/Shanghai',budgets:[]}}};
    const report=(id,q)=>{
      const mode=q.get('mode'),scope=q.get('scope'),tokens=mode==='codex'?1000:ledgerMock.tokens,threshold=ledgerMock.settings.policy.threshold_tokens;
      return structuredClone({ok:true,contract_version:1,session_id:id,mode,scope,timezone:'Asia/Shanghai',summary,daily:summary,monthly:summary,last_round:summary,
        context:{tokens,limit:200000,remaining:200000-tokens,used_percent:tokens/2000,distance_to_threshold:Math.max(0,threshold-tokens),warning:threshold-tokens<=32000,stale:false,source:'offline_mock',...ledgerMock.context},
        collection_health:{unconfirmed:0,issues:{},retention:ledgerMock.retention||{}},message_counts:{total:null,visible:null,turns:null,folded:null,archived:null},
        settings:ledgerMock.settings,models:['mock-model'],events:[],configuration_changes:[],cache_diagnostics:[],trends:[],budgets:ledgerMock.budgets,
        ...(ledgerMock.preview===undefined?{}:{rollover_preview:ledgerMock.preview})});
    };
    window.ledgerOpen=(id='session-a',provider='api')=>{
      ledgerMock.current=id;
      GuitingLedger.open({id,provider,title:'合成数据 · 自动更新验收',isCurrent:()=>ledgerMock.current===id,
        request:async(p,options={})=>{
          ledgerMock.requests.push({path:p,method:options.method||'GET'});
          const q=new URL('https://synthetic.invalid'+p).searchParams;
          if(options.method==='PUT'){
            const body=JSON.parse(options.body);ledgerMock.puts.push(body);
            if(body.revision!==ledgerMock.settings.revision)throw Error('409');
            ledgerMock.settings={revision:body.revision+1,policy:body.policy};return structuredClone(ledgerMock.settings);
          }
          if(p.includes('/records?')){
            ledgerMock.recordReads++;const second=q.has('cursor'),mode=q.get('mode'),scope=q.get('scope');
            return {ok:true,mode,scope,session_id:scope==='session'?id:null,model:q.get('model')||null,next_cursor:second?null:'synthetic-page-2',
              records:Array.from({length:second?2:25},(_,n)=>({mode,session_id:id,at:'2026-10-26T02:00:00Z',model:q.get('model')||'mock-model',status:'completed',normalized:{metrics:{input:n+1,output:1}},cost:{amount:null},...ledgerMock.rawRows?.[mode]?.[second?1:0]?.[n]}))};
          }
          ledgerMock.reads++;
          if(ledgerMock.fail)throw Error(ledgerMock.fail);
          const data=report(id,q);
          if(ledgerMock.corrupt){data.context.tokens=180000;data.context.used_percent=90;data.budgets=[null];}
          if(ledgerMock.holdNext){ledgerMock.holdNext=false;return new Promise(resolve=>ledgerMock.pending.push(()=>resolve(data)));}
          return data;
        }});
    };
    ledgerOpen();
  });
  await page.waitForFunction(()=>document.querySelector('#ledger-record-status').textContent.includes('第 1 页')||document.querySelector('#ledger-feedback').dataset.error==='true');
  assert.match(await page.locator('#ledger-record-status').textContent(),/第 1 页/,await page.locator('#ledger-feedback').textContent());
}

async function run(engine,body){
  const server=createPreview({fixture:false});let browser;
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const origin=`http://127.0.0.1:${server.address().port}`;
  try{
    browser=await engine.launch({headless:true});const context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'});
    const unexpected=[];await context.route('**/*',route=>{if(new URL(route.request().url()).origin===origin)return route.continue();unexpected.push(route.request().url());return route.abort();});
    const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
    await page.clock.install({time:new Date('2026-10-26T08:00:00Z')});await page.goto(origin+'/design-preview/?page=chat');
    await page.clock.pauseAt(new Date('2026-10-26T10:00:00Z'));await fixture(page);
    await body(page);
    assert.deepEqual(errors,[]);assert.deepEqual(unexpected,[]);
  }finally{await browser?.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
}

for(const engine of [chromium,webkit]){
  test(`ledger previews and copies only the selected retained raw usage in ${engine.name()}`,{timeout:60000},async()=>run(engine,async page=>{
    const raw={prompt_tokens:4725,completion_tokens:38,prompt_tokens_details:{cached_tokens:4224},cache_creation_input_tokens:0,extra:[null,{'vendor_count':1}]};
    await page.evaluate(raw=>{
      ledgerMock.rawRows={api:[[
        {raw_usage:raw,usage_complete:false},
        {raw_usage:null},
        {raw_usage:{prompt_tokens:999},_retention:{raw_removed:true}},
        {raw_usage:{prompt_tokens:9007199254740992}}
      ],[{raw_usage:{prompt_tokens:8}}]],codex:[[{raw_usage:{total:{inputTokens:9000}},usage_complete:true}]]};
      Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async value=>{
        if(ledgerMock.rejectCopy)throw Error('clipboard blocked');ledgerMock.copied=value;
      }}});
    },raw);
    await page.locator('#ledger-refresh').click();
    const rows=page.locator('#ledger-record-list .ledger-record');
    const preview=index=>rows.nth(index).getByRole('button',{name:'查看原始用量',exact:true});
    const panel=page.locator('#ledger-raw-dialog'),field=page.locator('#ledger-raw-json');
    await preview(0).waitFor();
    assert.match(await rows.nth(1).textContent(),/原始用量不可用/);
    assert.match(await rows.nth(2).textContent(),/原始用量已清理/);
    assert.equal(await preview(1).count()+await preview(2).count(),0);
    await preview(3).click();assert.match(await rows.nth(3).textContent(),/可导出 JSON 核对/);
    const reads=await page.evaluate(()=>ledgerMock.requests.length);
    await preview(0).click();assert.equal(await panel.isVisible(),true);
    assert.match(await page.locator('#ledger-raw-source').textContent(),/API · 单次请求.*mock-model/);
    assert.match(await page.locator('#ledger-raw-note').textContent(),/历史记录 · 上报不完整/);
    assert.deepEqual(JSON.parse(await field.inputValue()),raw);
    await page.locator('#ledger-raw-copy').click();
    assert.deepEqual(JSON.parse(await page.evaluate(()=>ledgerMock.copied)),raw);
    assert.equal(await page.evaluate(()=>ledgerMock.requests.length),reads);
    await page.evaluate(()=>ledgerMock.rejectCopy=true);await page.locator('#ledger-raw-copy').click();
    assert.match(await page.locator('#ledger-raw-feedback').textContent(),/手动选择 JSON/);
    await panel.getByRole('button',{name:'关闭原始用量'}).click();
    await page.waitForFunction(()=>document.querySelector('#ledger-raw-json').value==='');
    await page.locator('#ledger-record-next').click();await page.waitForFunction(()=>document.querySelector('#ledger-record-status').textContent.includes('第 2 页'));
    await preview(0).click();assert.deepEqual(JSON.parse(await field.inputValue()),{prompt_tokens:8});
    await page.evaluate(()=>{
      ledgerMock.retention={raw_before:'2026-10-26T03:00:00Z'};
      ledgerMock.rawRows.api=[[{raw_usage:null,_retention:{raw_removed:true}}]];
    });
    await page.clock.runFor(15000);
    await page.waitForFunction(()=>!document.querySelector('#ledger-raw-dialog').open&&document.querySelector('#ledger-record-status').textContent.includes('第 1 页'));
    assert.equal(await field.inputValue(),'');assert.equal(await preview(0).count(),0);
    await page.locator('#ledger-mode').selectOption('codex');await preview(0).click();
    assert.match(await page.locator('#ledger-raw-note').textContent(),/线程累计值/);
    assert.deepEqual(JSON.parse(await field.inputValue()),{total:{inputTokens:9000}});
    await page.evaluate(()=>window.dispatchEvent(new Event('guiting:auth-change')));
    assert.equal(await panel.isVisible(),false);assert.equal(await field.inputValue(),'');
    assert.equal(await page.evaluate(()=>ledgerMock.requests.every(r=>r.method==='GET')),true);
  }));

  test(`usage displays observed rollover stages without actions and withdraws failed snapshots in ${engine.name()}`,{timeout:60000},async()=>run(engine,async page=>{
    assert.equal(await page.locator('#ledger-title').textContent(),'归汀 · 使用量');
    assert.equal(await page.locator('#ledger-rollover-stage').textContent(),'不可用');
    assert.match(await page.locator('#ledger-rollover-distance').textContent(),/尚未提供/);
    const apply=async key=>{await page.evaluate(s=>{ledgerMock.context=s.context;ledgerMock.preview=s.rollover_preview;ledgerMock.settings.policy.threshold_tokens=650000;},samples[key]);await page.clock.runFor(15000);};
    for(const stage of ['normal','prepare','switch','priority','emergency','capacity_reached']){
      await apply(stage);await page.waitForFunction(s=>document.querySelector('#ledger-rollover-stage').dataset.stage===s,stage);
    }
    for(const key of ['stale','small','missing']){await apply(key);await page.waitForFunction(()=>document.querySelector('#ledger-rollover-stage').dataset.stage==='unavailable');assert.equal(await page.locator('#ledger-rollover-source').textContent(),'');}
    await page.evaluate(()=>ledgerMock.preview.reason='toString');await page.clock.runFor(15000);
    await page.waitForFunction(()=>document.querySelector('#ledger-rollover-distance').textContent==='缺少可核对的当前阶段观测。');
    await apply('emergency');await page.waitForFunction(()=>document.querySelector('#ledger-rollover-stage').dataset.stage==='emergency');
    for(const width of [320,390,1440]){await page.setViewportSize({width,height:844});assert.ok(await page.locator('#ledger-dialog').evaluate(el=>el.scrollWidth<=el.clientWidth+1));}
    await page.setViewportSize({width:390,height:844});await page.locator('#ledger-rollover-title').scrollIntoViewIfNeeded();
    fs.mkdirSync(path.join(__dirname,'../test-artifacts'),{recursive:true});await page.screenshot({path:path.join(__dirname,`../test-artifacts/home-usage-rollover-${engine.name()}.png`)});
    const cards=await page.locator('#ledger-cards').textContent(),context=await page.locator('#ledger-context-count').textContent();
    await page.evaluate(()=>{ledgerMock.preview.stage='normal';ledgerMock.context.tokens=900000;});
    await page.clock.runFor(15000);await page.waitForFunction(()=>document.querySelector('#ledger-live-status').dataset.stale==='true');
    assert.equal(await page.locator('#ledger-cards').textContent(),cards);assert.equal(await page.locator('#ledger-context-count').textContent(),context);
    assert.equal(await page.locator('#ledger-rollover-stage').textContent(),'不可用');assert.equal(await page.locator('#ledger-rollover-source').textContent(),'');
    await apply('switch');await page.waitForFunction(()=>document.querySelector('#ledger-rollover-stage').dataset.stage==='switch');
    await page.evaluate(()=>ledgerMock.fail='503');await page.clock.runFor(15000);
    await page.waitForFunction(()=>document.querySelector('#ledger-rollover-stage').dataset.stage==='unavailable');
    assert.match(await page.locator('#ledger-rollover-distance').textContent(),/更新未确认/);
    assert.deepEqual(await page.evaluate(()=>ledgerMock.puts),[]);
    assert.equal(await page.evaluate(()=>ledgerMock.requests.every(r=>r.method==='GET')),true);
  }));

  test(`usage rejects late rollover results after mode, session and authentication changes in ${engine.name()}`,{timeout:60000},async()=>run(engine,async page=>{
    const observe=async()=>{await page.evaluate(s=>{ledgerMock.context=s.context;ledgerMock.preview=s.rollover_preview;ledgerMock.settings.policy.threshold_tokens=650000;},samples.switch);await page.clock.runFor(15000);await page.waitForFunction(()=>document.querySelector('#ledger-rollover-stage').dataset.stage==='switch');};
    await observe();
    const hold=async()=>{await page.evaluate(()=>ledgerMock.holdNext=true);await page.clock.runFor(15000);await page.waitForFunction(()=>ledgerMock.pending.length===1);};
    const release=()=>page.evaluate(()=>ledgerMock.pending.shift()());
    await hold();await page.evaluate(()=>{delete ledgerMock.preview;delete ledgerMock.context;});
    await page.locator('#ledger-mode').selectOption('codex');await page.waitForFunction(()=>document.querySelector('#ledger-context-percent').textContent==='0.5%');await release();
    assert.equal(await page.locator('#ledger-rollover-stage').textContent(),'不可用');
    await observe();await hold();await page.locator('#ledger-close').click();await page.evaluate(()=>{delete ledgerMock.preview;delete ledgerMock.context;ledgerOpen('session-b');});await release();
    await page.waitForFunction(()=>document.querySelector('#ledger-record-status').textContent.includes('第 1 页'));
    assert.equal(await page.locator('#ledger-rollover-stage').textContent(),'不可用');
    await observe();await hold();await page.evaluate(()=>window.dispatchEvent(new Event('guiting:auth-change')));await release();
    assert.equal(await page.locator('#ledger-dialog').isVisible(),false);assert.equal(await page.locator('#ledger-rollover-source').textContent(),'');
    assert.deepEqual(await page.evaluate(()=>ledgerMock.puts),[]);
    assert.equal(await page.evaluate(()=>ledgerMock.requests.every(r=>r.method==='GET')),true);
  }));

  test(`ledger rejects mixed snapshots and separates subscription budgets in ${engine.name()}`,{timeout:60000},async()=>run(engine,async page=>{
    const cards=await page.locator('#ledger-cards').textContent();
    await page.evaluate(()=>ledgerMock.corrupt=true);await page.clock.runFor(15000);
    await page.waitForFunction(()=>document.querySelector('#ledger-live-status').dataset.stale==='true');
    assert.equal(await page.locator('#ledger-context-percent').textContent(),'25.0%');
    assert.equal(await page.locator('#ledger-context-count').textContent(),'50,000 / 200,000 Token · 剩余 150,000');
    assert.equal(await page.locator('#ledger-cards').textContent(),cards);
    await page.evaluate(()=>{ledgerMock.corrupt=false;ledgerMock.tokens=70000;
      ledgerMock.budgets=[{period:'day',currency:'USD',limit:'5',known_spend:'6',remaining:null,complete:false,exceeded:true}];
      ledgerMock.settings.policy.budgets=[{period:'day',currency:'USD',limit:'5'}];});
    await page.clock.runFor(15000);await page.waitForFunction(()=>document.querySelector('#ledger-context-percent').textContent==='35.0%');
    assert.match(await page.locator('#ledger-budgets').textContent(),/剩余 不可用/);
    assert.match(await page.locator('#ledger-budgets').textContent(),/已知支出已达到预算/);
    assert.match(await page.locator('#ledger-live-status').textContent(),/10\/26|10月26/);
    await page.locator('#ledger-mode').selectOption('codex');await page.waitForFunction(()=>document.querySelector('#ledger-context-percent').textContent==='0.5%');
    assert.match(await page.locator('#ledger-budgets').textContent(),/不适用.*Codex 订阅/);
    assert.doesNotMatch(await page.locator('#ledger-budgets').textContent(),/预算 5/);
    await page.locator('#ledger-policy-form').evaluate(el=>el.closest('details').open=true);
    for(const id of ['currency','day','month'])assert.equal(await page.locator('#ledger-policy-'+id).isDisabled(),true);
    assert.equal(await page.locator('#ledger-policy-threshold').isDisabled(),false);
    await page.locator('#ledger-policy-threshold').fill('140000');await page.locator('#ledger-policy-save').click();
    await page.getByText('阈值与预算已保存。',{exact:true}).waitFor();
    assert.deepEqual(await page.evaluate(()=>ledgerMock.puts.at(-1).policy.budgets),[{period:'day',currency:'USD',limit:'5'}]);
    await page.locator('#ledger-mode').selectOption('api');await page.waitForFunction(()=>!document.querySelector('#ledger-policy-currency').disabled);
    assert.equal(await page.locator('#ledger-policy-day').inputValue(),'5');
    await page.locator('#ledger-dialog').evaluate(el=>el.scrollTop=0);
    fs.mkdirSync(path.join(__dirname,'../test-artifacts'),{recursive:true});await page.screenshot({path:path.join(__dirname,`../test-artifacts/home-ledger-snapshot-${engine.name()}.png`)});
  }));

  test(`ledger live refresh preserves edits, paging, CAS and pauses in ${engine.name()}`,{timeout:60000},async()=>run(engine,async page=>{
    assert.equal(await page.locator('#ledger-context-percent').textContent(),'25.0%');
    await page.locator('#ledger-record-next').click();await page.waitForFunction(()=>document.querySelector('#ledger-record-status').textContent.includes('第 2 页'));
    const entries=await page.locator('#ledger-record-list').textContent();
    await page.locator('#ledger-policy-form').evaluate(el=>el.closest('details').open=true);
    await page.locator('#ledger-policy-threshold').fill('140000');await page.locator('#ledger-policy-threshold').focus();
    await page.evaluate(()=>{ledgerMock.tokens=129000;ledgerMock.settings.revision=2;ledgerMock.settings.policy.threshold_tokens=150000;});
    await page.clock.runFor(15000);await page.waitForFunction(()=>document.querySelector('#ledger-context-percent').textContent==='64.5%');
    assert.equal(await page.locator('#ledger-threshold').getAttribute('data-warning'),'true');
    assert.equal(await page.locator('#ledger-policy-threshold').inputValue(),'140000');
    assert.equal(await page.evaluate(()=>document.activeElement.id),'ledger-policy-threshold');
    assert.match(await page.locator('#ledger-policy-changed').textContent(),/其他页面已更新/);
    assert.match(await page.locator('#ledger-record-status').textContent(),/第 2 页/);
    assert.equal(await page.locator('#ledger-record-list').textContent(),entries);assert.equal(await page.evaluate(()=>ledgerMock.recordReads),2);
    await page.locator('#ledger-policy-save').click();await page.getByText('设置已在其他页面修改，请刷新后再保存。',{exact:true}).waitFor();
    assert.equal(await page.evaluate(()=>ledgerMock.puts[0].revision),1);
    await page.clock.runFor(15000);assert.equal(await page.locator('#ledger-policy-save').isDisabled(),true);
    assert.equal(await page.locator('#ledger-policy-threshold').inputValue(),'140000');
    await page.locator('#ledger-refresh').click();await page.waitForFunction(()=>!document.querySelector('#ledger-policy-save').disabled);
    assert.equal(await page.locator('#ledger-policy-threshold').inputValue(),'150000');
    for(const width of [320,390,1440]){await page.setViewportSize({width,height:844});assert.ok(await page.locator('#ledger-dialog').evaluate(el=>el.scrollWidth<=el.clientWidth+1));}
    await page.setViewportSize({width:390,height:844});await page.locator('#ledger-dialog').evaluate(el=>el.scrollTop=0);
    fs.mkdirSync(path.join(__dirname,'../test-artifacts'),{recursive:true});await page.screenshot({path:path.join(__dirname,`../test-artifacts/home-ledger-live-${engine.name()}.png`)});
    await page.locator('#ledger-auto-refresh').uncheck();let reads=await page.evaluate(()=>ledgerMock.reads);
    await page.clock.runFor(60000);assert.equal(await page.evaluate(()=>ledgerMock.reads),reads);
    await page.locator('#ledger-auto-refresh').check();await page.waitForFunction(n=>ledgerMock.reads>n,reads);
    await page.evaluate(()=>{Object.defineProperty(document,'visibilityState',{configurable:true,get:()=> 'hidden'});document.dispatchEvent(new Event('visibilitychange'));});
    reads=await page.evaluate(()=>ledgerMock.reads);await page.clock.runFor(60000);assert.equal(await page.evaluate(()=>ledgerMock.reads),reads);
    await page.evaluate(()=>{Object.defineProperty(document,'visibilityState',{configurable:true,get:()=> 'visible'});document.dispatchEvent(new Event('visibilitychange'));});
    await page.waitForFunction(n=>ledgerMock.reads>n,reads);
    await page.evaluate(()=>window.dispatchEvent(new Event('pagehide')));reads=await page.evaluate(()=>ledgerMock.reads);
    await page.clock.runFor(60000);assert.equal(await page.evaluate(()=>ledgerMock.reads),reads);
    await page.evaluate(()=>window.dispatchEvent(new Event('pageshow')));await page.waitForFunction(n=>ledgerMock.reads>n,reads);
    await page.evaluate(()=>ledgerMock.fail='503');await page.clock.runFor(15000);
    await page.waitForFunction(()=>document.querySelector('#ledger-live-status').dataset.stale==='true');
    assert.equal(await page.locator('#ledger-threshold').getAttribute('data-warning'),'false');assert.match(await page.locator('#ledger-threshold').textContent(),/不可用/);
    assert.equal(await page.locator('#ledger-context-percent').textContent(),'64.5%');
    await page.evaluate(()=>ledgerMock.fail=null);await page.clock.runFor(15000);
    await page.waitForFunction(()=>document.querySelector('#ledger-live-status').dataset.stale==='false');
    await page.evaluate(()=>ledgerMock.fail='404');await page.clock.runFor(15000);
    await page.getByText(/此后端暂不支持自动更新/).waitFor();reads=await page.evaluate(()=>ledgerMock.reads);
    await page.clock.runFor(60000);assert.equal(await page.evaluate(()=>ledgerMock.reads),reads);
    await page.evaluate(()=>window.dispatchEvent(new Event('guiting:auth-change')));
    assert.equal(await page.locator('#ledger-dialog').isVisible(),false);assert.equal(await page.locator('#ledger-cards').textContent(),'');
  }));

  test(`ledger live refresh rejects stale mode, session, save and auth results in ${engine.name()}`,{timeout:60000},async()=>run(engine,async page=>{
    const hold=async()=>{await page.evaluate(()=>ledgerMock.holdNext=true);await page.clock.runFor(15000);await page.waitForFunction(()=>ledgerMock.pending.length===1);};
    const release=()=>page.evaluate(()=>ledgerMock.pending.shift()());
    await hold();await page.locator('#ledger-mode').selectOption('codex');
    await page.waitForFunction(()=>document.querySelector('#ledger-context-percent').textContent==='0.5%');await release();
    assert.equal(await page.locator('#ledger-mode').inputValue(),'codex');assert.equal(await page.locator('#ledger-context-percent').textContent(),'0.5%');
    await hold();await page.locator('#ledger-close').click();await page.evaluate(()=>ledgerOpen('session-b'));await release();
    await page.waitForFunction(()=>document.querySelector('#ledger-context-percent').textContent==='25.0%');
    await hold();await page.locator('#ledger-policy-form').evaluate(el=>el.closest('details').open=true);
    await page.locator('#ledger-policy-threshold').fill('141000');await page.evaluate(()=>ledgerMock.tokens=70000);
    await page.locator('#ledger-policy-save').click();await page.getByText('阈值与预算已保存。',{exact:true}).waitFor();await release();
    assert.equal(await page.locator('#ledger-context-percent').textContent(),'35.0%');assert.equal(await page.locator('#ledger-policy-threshold').inputValue(),'141000');
    await hold();await page.evaluate(()=>window.dispatchEvent(new Event('guiting:auth-change')));await release();
    assert.equal(await page.locator('#ledger-dialog').isVisible(),false);assert.equal(await page.locator('#ledger-cards').textContent(),'');
    let reads=await page.evaluate(()=>ledgerMock.reads);await page.clock.runFor(60000);assert.equal(await page.evaluate(()=>ledgerMock.reads),reads);
    await page.evaluate(()=>ledgerOpen('session-c'));await page.waitForFunction(()=>document.querySelector('#ledger-body').hidden===false);
    await hold();await page.evaluate(()=>ledgerMock.current='different-session');await release();
    await page.waitForFunction(()=>!document.querySelector('#ledger-dialog').open);assert.equal(await page.locator('#ledger-cards').textContent(),'');
    reads=await page.evaluate(()=>ledgerMock.reads);await page.clock.runFor(60000);assert.equal(await page.evaluate(()=>ledgerMock.reads),reads);
  }));
}
