const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {chromium,webkit}=require('playwright');
const {createPreview}=require('../scripts/provider-settings-preview.cjs');

for(const engine of [chromium,webkit])test(`session context save, conflict and mobile layout in ${engine.name()}`,{timeout:60000},async()=>{
  const server=createPreview({fixture:false});let browser;
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const origin=`http://127.0.0.1:${server.address().port}`;
  try{
    browser=await engine.launch({headless:true});const context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'});
    await context.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
    const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));await page.goto(origin+'/design-preview/');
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
