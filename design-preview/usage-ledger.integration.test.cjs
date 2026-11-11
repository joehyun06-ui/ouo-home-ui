const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),{spawn,execFileSync}=require('node:child_process');
const {chromium,webkit}=require('playwright');
const {createPreview}=require('../scripts/provider-settings-preview.cjs');

for(const engine of [chromium,webkit])test(`offline ledger, actual SQLite routes and session menu in ${engine.name()}`,{timeout:60000},async()=>{
  const root=process.env.GUITING_BACKEND_ROOT;assert.ok(root,'set GUITING_BACKEND_ROOT to the reviewed backend checkout');
  const server=createPreview({fixture:false});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const origin=`http://127.0.0.1:${server.address().port}`,python=process.env.TEST_PYTHON||'python';
  let browser,child;
  try{
    const env={PATH:process.env.PATH,LANG:'C.UTF-8',PYTHONUNBUFFERED:'1'};
    // Keep CI's selected interpreter usable without inheriting any API secrets.
    if(process.platform==='linux')env.LD_LIBRARY_PATH=path.join(execFileSync(python,['-c','import sys; print(sys.base_prefix)'],{encoding:'utf8'}).trim(),'lib');
    child=spawn(python,[path.join(__dirname,'../tests/usage-ledger-preview.py'),root,origin],{env,stdio:['ignore','pipe','pipe']});
    const ready=await new Promise((resolve,reject)=>{let text='';const timer=setTimeout(()=>reject(Error('offline fixture startup timeout')),15000);child.once('exit',code=>{clearTimeout(timer);reject(Error('offline fixture exited '+code));});child.stdout.on('data',chunk=>{text+=chunk;const line=text.split('\n').find(l=>l.startsWith('{'));if(line){clearTimeout(timer);resolve(JSON.parse(line));}});child.stderr.on('data',()=>{});});
    const backend=`http://127.0.0.1:${ready.port}`;
    browser=await engine.launch({headless:true});const context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'});
    const unexpected=[];await context.route('**/*',route=>{if([origin,backend].includes(new URL(route.request().url()).origin))return route.continue();unexpected.push(route.request().url());return route.abort();});
    const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));await page.goto(origin+'/design-preview/?page=chat');
    await page.evaluate(({backend})=>{
      window.ledgerCurrent=true;window.ledgerBackend=backend;
      window.ledgerRequest=async(p,options={},format='json')=>{const r=await fetch(backend+p,{...options,headers:{Authorization:'Bearer ledger-offline-fixture',...options.headers},credentials:'omit',cache:'no-store'});if(!r.ok)throw Error(String(r.status));return format==='text'?await r.text():await r.json();};
      window.GuitingDialogs.sessionActions({ledger:()=>window.GuitingLedger.open({id:'mock-session',title:'离线 Mock 演示 · 全部数值为合成数据',provider:'api',isCurrent:()=>ledgerCurrent,
        request:ledgerRequest})});
    },{backend});
    await page.getByRole('button',{name:'使用量',exact:true}).click();await page.locator('#ledger-body').waitFor({state:'visible'});
    assert.equal(await page.locator('#session-actions-dialog').isVisible(),false);assert.equal(await page.locator('#ledger-context-percent').textContent(),'49.0%');assert.match(await page.locator('#ledger-threshold').textContent(),/31,900/);
    assert.equal(await page.locator('#ledger-title').textContent(),'归汀 · 使用量');
    assert.equal(await page.locator('#ledger-rollover-stage').textContent(),'不可用');assert.match(await page.locator('#ledger-rollover-distance').textContent(),/小于 1,000K/);
    assert.match(await page.locator('#ledger-cards').textContent(),/95.6%/);assert.match(await page.locator('#ledger-events').textContent(),/重要记忆：不可用/);
    const card=label=>page.locator('#ledger-cards .ledger-stat').filter({has:page.getByText(label,{exact:true})});
    assert.equal(await card('总轮数').locator('dd').textContent(),'3');assert.equal(await card('总消息数').locator('dd').textContent(),'6');
    assert.equal(await card('可见消息').locator('dd').textContent(),'6');assert.equal(await card('已折叠消息').locator('dd').textContent(),'不可用');assert.equal(await card('已归档消息').locator('dd').textContent(),'不可用');
    assert.match(await card('总消息数').textContent(),/含 2 条历史副本/);
    assert.match(await page.locator('#ledger-events').textContent(),/新窗已创建，尚未确认发送/);assert.match(await page.locator('#ledger-events').textContent(),/首条回复已完成，续窗成功/);
    for(const width of [320,390,1440]){await page.setViewportSize({width,height:844});assert.ok(await page.locator('#ledger-dialog').evaluate(el=>el.scrollWidth<=el.clientWidth+1));}
    await page.setViewportSize({width:390,height:844});await page.locator('#ledger-dialog').evaluate(el=>el.scrollTop=0);
    fs.mkdirSync(path.join(__dirname,'../test-artifacts'),{recursive:true});await page.screenshot({path:path.join(__dirname,`../test-artifacts/home-usage-ledger-${engine.name()}.png`)});
    await card('总轮数').scrollIntoViewIfNeeded();await page.screenshot({path:path.join(__dirname,`../test-artifacts/home-usage-ledger-counts-${engine.name()}.png`)});
    await page.locator('#ledger-events').scrollIntoViewIfNeeded();await page.screenshot({path:path.join(__dirname,`../test-artifacts/home-usage-ledger-continuation-${engine.name()}.png`)});
    const rawPanel=page.locator('#ledger-raw-dialog');
    await page.locator('#ledger-record-list').getByRole('button',{name:'查看原始用量',exact:true}).click();
    const preview=JSON.parse(await page.locator('#ledger-raw-json').inputValue());
    assert.match(await page.locator('#ledger-raw-source').textContent(),/API · 单次请求.*mock-a/);
    await rawPanel.getByRole('button',{name:'关闭原始用量'}).click();
    // The preview and export use the same retained SQLite record.
    const jsonDownload=page.waitForEvent('download');await page.locator('#ledger-export-json').click();const download=await jsonDownload;
    const saved=await download.path(),json=JSON.parse(fs.readFileSync(saved,'utf8'));assert.equal(json.records.length,1);assert.equal(json.records[0].raw_usage.input_tokens_details.cached_tokens,6692);assert.equal(json.records[0].mode,'api');
    assert.deepEqual(preview,json.records[0].raw_usage);
    const csvDownload=page.waitForEvent('download');await page.locator('#ledger-export-csv').click();assert.match((await csvDownload).suggestedFilename(),/\.csv$/);
    await page.locator('#ledger-scope').selectOption('all');await page.locator('#ledger-body').waitFor({state:'visible'});assert.match(await page.locator('#ledger-coverage').textContent(),/2 次/);assert.equal(await page.locator('#ledger-context-percent').textContent(),'不可用');
    assert.equal(await card('总消息数').locator('dd').textContent(),'不可用');
    await page.locator('#ledger-model').selectOption('mock-a');await page.locator('#ledger-body').waitFor({state:'visible'});assert.match(await page.locator('#ledger-coverage').textContent(),/1 次/);
    await page.locator('#ledger-mode').selectOption('codex');await page.locator('#ledger-body').waitFor({state:'visible'});assert.match(await page.locator('#ledger-cost-note').textContent(),/Codex/);assert.match(await page.locator('#ledger-cards').textContent(),/不适用/);assert.doesNotMatch(await page.locator('#ledger-cards').textContent(),/USD/);
    assert.match(await page.locator('#ledger-coverage').textContent(),/2 轮/);assert.match(await page.locator('#ledger-cost-note').textContent(),/线程累计差值/);
    const inputCard=page.locator('#ledger-cards .ledger-stat').filter({has:page.locator('dt',{hasText:'上一轮输入'})});assert.equal(await inputCard.locator('dd').textContent(),'5,000');
    assert.match(await page.locator('#ledger-context-count').textContent(),/不可用/);
    await page.locator('#ledger-scope').selectOption('session');await page.locator('#ledger-body').waitFor({state:'visible'});
    assert.equal(await card('总消息数').locator('dd').textContent(),'不可用');
    assert.match(await page.locator('#ledger-context-count').textContent(),/6,200/);
    assert.match(await page.locator('#ledger-data-health').textContent(),/1 条采集异常无法归属会话/);
    assert.match(await page.locator('#ledger-data-health').textContent(),/此模式存在采集缺口/);
    await page.locator('#ledger-dialog').evaluate(el=>el.scrollTop=0);await page.screenshot({path:path.join(__dirname,`../test-artifacts/home-usage-ledger-codex-${engine.name()}.png`)});
    const codexDownload=page.waitForEvent('download');await page.locator('#ledger-export-json').click();const codex=JSON.parse(fs.readFileSync(await (await codexDownload).path(),'utf8'));
    assert.equal(codex.records.length,2);assert.equal(codex.records[0].normalized.metrics.input,null);assert.equal(codex.records[1].normalized.metrics.input,5000);
    assert.equal(codex.records[1].raw_usage.total.inputTokens,6000);assert.equal(codex.records[1].usage_baseline.inputTokens,1000);assert.equal(codex.records[1].accounting_basis,'thread_counter_delta');
    await page.locator('#ledger-mode').selectOption('api');await page.locator('#ledger-scope').selectOption('session');await page.locator('#ledger-body').waitFor({state:'visible'});
    await page.locator('#ledger-policy-form').evaluate(el=>el.closest('details').open=true);await page.locator('#ledger-policy-threshold').fill('120000');await page.locator('#ledger-policy-save').click();await page.getByText('阈值与预算已保存。',{exact:true}).waitFor();assert.match(await page.locator('#ledger-threshold').textContent(),/21,900/);
    await page.locator('#ledger-period').selectOption('hour');assert.match(await page.locator('#ledger-trends').textContent(),/10:00/);
    await page.evaluate(()=>window.dispatchEvent(new Event('guiting:auth-change')));assert.equal(await page.locator('#ledger-dialog').isVisible(),false);assert.equal(await page.locator('#ledger-cards').textContent(),'');
    assert.equal(await page.locator('#ledger-rollover-source').textContent(),'');
    await page.evaluate(()=>GuitingLedger.open({id:'mock-rollover',provider:'api',title:'离线 Mock · 换窗参考阶段',isCurrent:()=>ledgerCurrent,request:ledgerRequest}));
    await page.waitForFunction(()=>document.querySelector('#ledger-rollover-stage').dataset.stage==='switch');
    assert.match(await page.locator('#ledger-rollover-stage').textContent(),/已达到建议换窗线/);
    assert.match(await page.locator('#ledger-rollover-source').textContent(),/offline_mock/);
    assert.doesNotMatch(await page.locator('#ledger-rollover-stage').textContent(),/已完成/);
    await page.locator('#ledger-rollover-title').scrollIntoViewIfNeeded();await page.screenshot({path:path.join(__dirname,`../test-artifacts/home-usage-rollover-real-${engine.name()}.png`)});
    await page.locator('#ledger-scope').selectOption('all');await page.waitForFunction(()=>document.querySelector('#ledger-rollover-distance').textContent.includes('请选择单个会话'));
    assert.match(await page.locator('#ledger-rollover-distance').textContent(),/单个会话/);
    await page.evaluate(()=>window.dispatchEvent(new Event('guiting:auth-change')));
    assert.deepEqual(errors,[]);assert.deepEqual(unexpected,[]);
  }finally{await browser?.close();if(child&&!child.killed){child.kill('SIGTERM');await new Promise(resolve=>{child.once('exit',resolve);setTimeout(()=>{child.kill('SIGKILL');resolve();},2000).unref();});}await new Promise(resolve=>server.close(resolve));}
});
