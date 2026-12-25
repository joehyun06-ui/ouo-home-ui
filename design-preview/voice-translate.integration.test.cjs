// Run node scripts/prepare-voice-translation.mjs before this suite.
// Exercise the actual first-party binaries with external requests blocked.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {chromium,webkit}=require('playwright');
const {createPreview}=require('../scripts/provider-settings-preview.cjs');
const files=require('./voice-translate-assets.js');

for(const engine of [chromium,webkit])test('On-device English, word lookup and warm restart / '+engine.name(),{timeout:60000},async t=>{
  const server=createPreview({fixture:false}),requests=[];
  server.prependListener('request',req=>{
    if(req.url.includes('/vendor/en-zh/'))requests.push([req.method,req.url,req.headers.authorization,req.headers.cookie]);
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const origin='http://127.0.0.1:'+server.address().port;
  const browser=await engine.launch();
  t.after(async()=>{await browser.close();server.closeAllConnections();server.close();});
  const page=await browser.newPage({viewport:{width:375,height:812},isMobile:true,hasTouch:true,serviceWorkers:'block'});
  await page.context().route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
  const mount=async()=>{
    await page.goto(origin+'/design-preview/?page=chat');
    await page.evaluate(()=>{
      const panel=document.createElement('dialog'),source=document.createElement('span');
      source.textContent='我在。 I was worried you might feel overwhelmed.';
      panel.id='translate-test';panel.append(source);document.body.append(panel);panel.showModal();
      GuitingVoiceTranslate.attach(panel,source,()=>panel.open);
    });
  };
  const panel=page.locator('#translate-test');
  await mount();
  await panel.locator('.vt-toggle').tap();
  await panel.locator('.vt-confirm').waitFor();
  assert.deepEqual(requests,[]);
  await panel.locator('.vt-confirm').tap();
  const chinese=panel.locator('.vt-zh');
  assert.match(await chinese.innerText(),/^我在。.*担心/u);
  assert.equal(requests.length,5);
  assert.deepEqual(requests.map(r=>r[1]).sort(),Object.values(files).map(([,,sha])=>'/design-preview/vendor/en-zh/'+sha+'.bin').sort());
  assert.ok(requests.every(([method,,auth,cookie])=>method==='GET'&&!auth&&!cookie));
  const point=await panel.locator('span').first().evaluate(source=>{
    const text=source.firstChild,start=text.data.indexOf('overwhelmed');
    const range=document.createRange();range.setStart(text,start);range.setEnd(text,start+11);
    const box=range.getClientRects()[0];return [box.x+box.width/2,box.y+box.height/2];
  });
  await page.touchscreen.tap(...point);
  assert.match(await panel.locator('.vt-word').innerText(),/^overwhelmed.*[\u3400-\u9fff]/u);
  await mount();
  await panel.locator('.vt-toggle').tap();
  assert.match(await chinese.innerText(),/^我在。.*担心/u);
  assert.equal(requests.length,5);
});
