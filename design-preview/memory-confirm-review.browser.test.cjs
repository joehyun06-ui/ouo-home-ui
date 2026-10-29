const test=require('node:test');
const assert=require('node:assert/strict');
const http=require('node:http');
const path=require('node:path');
const {chromium}=require('playwright');
const fs=require('node:fs');

const fixture=`<!doctype html><html lang="zh-CN"><body>
<dialog id="memory-confirm-review-dialog">
  <button id="memory-confirm-review-close">关闭</button>
  <p id="memory-confirm-review-session"></p>
  <section id="memory-confirm-review-compose">
    <textarea id="memory-confirm-review-content" maxlength="1000"></textarea>
    <button id="memory-confirm-review-next">预览</button>
  </section>
  <section id="memory-confirm-review-confirm" hidden>
    <p id="memory-confirm-review-preview"></p>
    <input type="checkbox" id="memory-confirm-review-understood">
    <input type="text" id="memory-confirm-review-phrase">
    <button id="memory-confirm-review-back">返回编辑</button>
    <button id="memory-confirm-review-submit" disabled>完成（不保存）</button>
  </section>
  <p id="memory-confirm-review-feedback"></p>
</dialog></body></html>`;

async function pageFixture(query='?memory_confirm_review=1'){
  const visited=[],errors=[];
  const server=http.createServer((req,res)=>{
    visited.push({method:req.method,url:req.url});
    res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'}).end(fixture);
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  let browser;
  try{
    browser=await chromium.launch({headless:true,args:['--no-sandbox']});
    const context=await browser.newContext({serviceWorkers:'block'});
    const origin=`http://127.0.0.1:${server.address().port}`;
    await context.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
    const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));
    await page.goto(origin+'/'+query+(query.includes('?')?'&':'?')+'page=chat');
    await page.addStyleTag({content:'[hidden]{display:none!important}'});
    await page.addScriptTag({path:path.join(__dirname,'memory-confirm-review.js')});
    return {page,browser,server,visited,errors};
  }catch(e){await browser?.close();await new Promise(resolve=>server.close(resolve));throw e;}
}
async function cleanup(c){await c.browser.close();await new Promise(resolve=>c.server.close(resolve));}
async function open(c,{current=true}={}){
  await c.page.evaluate(state=>{
    window._testSessionCurrent=state;
    window.GuitingMemoryConfirmReview.open({
      id:'s1',title:'Synthetic Session',isCurrent:()=>window._testSessionCurrent,
    });
  },current);
}
test('local explicit opt-in can preview but never send/commit/store content',async()=>{
  const c=await pageFixture();
  try{
    await open(c);
    const field=c.page.locator('#memory-confirm-review-content');
    await field.fill('Synthetic private proof string');
    await c.page.locator('#memory-confirm-review-next').click();
    assert.equal(await c.page.locator('#memory-confirm-review-preview').innerText(),'Synthetic private proof string');
    assert.equal(await c.page.locator('#memory-confirm-review-submit').isDisabled(),true);
    await c.page.locator('#memory-confirm-review-understood').check();
    await c.page.locator('#memory-confirm-review-phrase').fill('确认演练');
    assert.equal(await c.page.locator('#memory-confirm-review-submit').isEnabled(),true);
    await c.page.locator('#memory-confirm-review-submit').click();
    assert.match(await c.page.locator('#memory-confirm-review-feedback').innerText(),/没有向服务器发送请求/);
    assert.equal(await c.page.locator('#memory-confirm-review-preview').innerText(),'');
    assert.equal(await c.page.locator('#memory-confirm-review-content').inputValue(),'');
    assert.deepEqual(c.visited.map(x=>x.method),['GET']);
    assert.equal(c.errors.length,0);
    assert.equal(await c.page.evaluate(()=>Object.keys(localStorage).length),0);
    await c.page.locator('#memory-confirm-review-close').click();
    assert.equal(await c.page.locator('#memory-confirm-review-dialog').evaluate(x=>x.open),false);
  }finally{await cleanup(c);}
});
test('remote/no-flag lookalikes cannot open even if someone calls open',async()=>{
  const c=await pageFixture('?other=1');
  try{
    await open(c);
    assert.equal(await c.page.locator('#memory-confirm-review-dialog').evaluate(el=>el.open),false);
    assert.equal(await c.page.evaluate(()=>window.GuitingMemoryConfirmReview.isEnabled({
      hostname:'localhost.evil.test',search:'?memory_confirm_review=1'
    })),false);
    assert.equal(c.visited.length,1);
  }finally{await cleanup(c);}
});
test('no trusted session means no preview, and session change blocks confirmation',async()=>{
  const c=await pageFixture();
  try{
    await open(c,{current:false});
    assert.equal(await c.page.locator('#memory-confirm-review-dialog').evaluate(el=>el.open),false);
    await open(c,{current:true});
    await c.page.locator('#memory-confirm-review-content').fill('Synthetic session fact');
    await c.page.locator('#memory-confirm-review-next').click();
    await c.page.locator('#memory-confirm-review-understood').check();
    await c.page.locator('#memory-confirm-review-phrase').fill('确认演练');
    await c.page.evaluate(()=>window._testSessionCurrent=false);
    await c.page.locator('#memory-confirm-review-submit').evaluate(el=>el.dispatchEvent(new MouseEvent('click',{bubbles:true})));
    assert.match(await c.page.locator('#memory-confirm-review-feedback').innerText(),/确认条件不满足/);
    assert.equal(c.visited.length,1);
  }finally{await cleanup(c);}
});
test('untrusted markup stays text, wrong phrase and cancel discard pending confirmation',async()=>{
  const c=await pageFixture();
  try{
    await open(c);
    await c.page.locator('#memory-confirm-review-content').fill('<img src=x onerror=alert(1)>');
    await c.page.locator('#memory-confirm-review-next').click();
    assert.equal(await c.page.locator('#memory-confirm-review-preview img').count(),0);
    await c.page.locator('#memory-confirm-review-understood').check();
    await c.page.locator('#memory-confirm-review-phrase').fill('确认保存');
    assert.equal(await c.page.locator('#memory-confirm-review-submit').isDisabled(),true);
    await c.page.locator('#memory-confirm-review-back').click();
    assert.equal(await c.page.locator('#memory-confirm-review-preview').innerText(),'');
    await c.page.locator('#memory-confirm-review-close').click();
    await open(c);
    assert.equal(await c.page.locator('#memory-confirm-review-content').inputValue(),'');
    assert.equal(c.visited.length,1);
    assert.equal(c.errors.length,0);
  }finally{await cleanup(c);}
});

test('expired preview and hidden-content mutation cannot complete confirmation',async()=>{
  const c=await pageFixture();
  try{
    await open(c);
    await c.page.locator('#memory-confirm-review-content').fill('Original synthetic preview');
    await c.page.locator('#memory-confirm-review-next').click();
    await c.page.locator('#memory-confirm-review-understood').check();
    await c.page.locator('#memory-confirm-review-phrase').fill('确认演练');
    assert.equal(await c.page.locator('#memory-confirm-review-submit').isEnabled(),true);
    await c.page.locator('#memory-confirm-review-content').evaluate(el=>{el.value='Tampered synthetic content';});
    await c.page.locator('#memory-confirm-review-submit').evaluate(el=>el.dispatchEvent(new MouseEvent('click',{bubbles:true})));
    assert.match(await c.page.locator('#memory-confirm-review-feedback').innerText(),/确认条件不满足/);
    await c.page.locator('#memory-confirm-review-back').click();
    await c.page.locator('#memory-confirm-review-content').fill('Second synthetic preview');
    await c.page.locator('#memory-confirm-review-next').click();
    await c.page.locator('#memory-confirm-review-understood').check();
    await c.page.locator('#memory-confirm-review-phrase').fill('确认演练');
    await c.page.evaluate(()=>{const now=Date.now();Date.now=()=>now+121000;});
    await c.page.locator('#memory-confirm-review-submit').evaluate(el=>el.dispatchEvent(new MouseEvent('click',{bubbles:true})));
    assert.match(await c.page.locator('#memory-confirm-review-feedback').innerText(),/超过两分钟/);
    assert.equal(c.visited.length,1,'review must not issue a network request');
  }finally{await cleanup(c);}
});
