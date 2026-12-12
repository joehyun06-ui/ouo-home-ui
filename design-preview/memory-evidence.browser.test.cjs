const {test}=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path');
const {chromium}=require('playwright');

const html=`
<!doctype html><html><body>
<dialog id="memory-evidence-dialog">
  <h2 id="memory-evidence-title">会话记忆证据</h2>
  <button id="memory-evidence-close">关闭</button>
  <label id="memory-space-picker" hidden>查看对话<select id="memory-space-session"></select></label>
  <p id="memory-evidence-session"></p>
  <p id="memory-evidence-feedback"></p>
  <ul id="memory-evidence-list"></ul>
  <button id="memory-evidence-refresh">刷新</button>
</dialog>
</body></html>`;
const payload={schema:'guitting-memory-retrieval-ui-v1',mode:'server_readonly',
  ready_for_live_frontend:true,api_session:'s1',
  views:[{case:'source',retrieval_status:'found',as_of:'2026-10-24',answer:'<img src=x onerror=alert(1)>',
    source_ids:['memory-source-1']}]};
async function createPage(){
  const browser=await chromium.launch({headless:true,args:['--no-sandbox']});
  const page=await browser.newPage();
  await page.setContent(html);
  await page.addScriptTag({path:path.join(__dirname,'memory-evidence.js')});
  return {browser,page};
}
test('browser renders evidence as text and not HTML',async()=>{
  const {browser,page}=await createPage();
  try{
    await page.evaluate(data=>window.GuitingMemoryEvidence.open({
      id:'s1',title:'test',isCurrent:()=>true,request:async()=>data,
    }),payload);
    await page.locator('#memory-evidence-list li').waitFor();
    assert.equal(await page.locator('#memory-evidence-list img').count(),0);
    assert.match(await page.locator('#memory-evidence-list').innerText(),/memory-source-1/);
    assert.match(await page.locator('#memory-evidence-list').innerText(),/img src=x/);
  }finally{await browser.close();}
});
test('browser hides unverified payload and reports unimplemented backend',async()=>{
  const {browser,page}=await createPage();
  try{
    await page.evaluate(()=>window.GuitingMemoryEvidence.open({
      id:'s1',title:'test',isCurrent:()=>true,
      request:async()=>{throw Error('404');},
    }));
    await page.waitForFunction(()=>document.querySelector('#memory-evidence-feedback').textContent.includes('尚未提供'));
    assert.equal(await page.locator('#memory-evidence-list li').count(),0);
  }finally{await browser.close();}
});
test('browser never renders late result after closing dialog',async()=>{
  const {browser,page}=await createPage();
  try{
    await page.evaluate(()=>{
      window._resolveEvidence=null;
      window.GuitingMemoryEvidence.open({
        id:'s1',title:'test',isCurrent:()=>true,
        request:()=>new Promise(resolve=>{window._resolveEvidence=resolve;}),
      });
    });
    await page.locator('#memory-evidence-close').click();
    await page.evaluate(data=>window._resolveEvidence(data),payload);
    await page.waitForTimeout(100);
    assert.equal(await page.locator('#memory-evidence-dialog').evaluate(el=>el.open),false);
    assert.equal(await page.locator('#memory-evidence-list li').count(),0);
  }finally{await browser.close();}
});
test('memory space isolates slow reads, abstains on conflicts and clears on sign-out',async()=>{
  const {browser,page}=await createPage();
  try{
    await page.evaluate(data=>{
      const found=data.views[0];
      const first={id:'s1',title:'第一段',isCurrent:()=>true,request:()=>new Promise(resolve=>{window.finish=()=>resolve(data);})};
      const second={id:'s2',title:'第二段',isCurrent:()=>true,request:async()=>({...data,api_session:'s2',views:[
        {...found,answer:'早些时候'}, {...found,as_of:'2026-12-01',answer:'后来'},
        {...found,retrieval_status:'conflict_abstain',answer:'不可显示'}
      ]})};
      window.GuitingMemoryEvidence.open(first,[first,second]);
    },payload);
    await page.selectOption('#memory-space-session','1');
    await page.locator('.memory-evidence-answer').first().waitFor();
    await page.evaluate(()=>window.finish());
    assert.deepEqual(await page.locator('.memory-evidence-answer').allTextContents(),['后来','早些时候']);
    assert.doesNotMatch(await page.locator('#memory-evidence-list').textContent(),/不可显示|img src/);
    await page.selectOption('#memory-space-session','0');
    assert.equal(await page.locator('#memory-evidence-list').textContent(),'');
    await page.evaluate(()=>{window.dispatchEvent(new Event('guiting:auth-change'));window.finish();});
    assert.equal(await page.locator('dialog').isVisible(),false);
    assert.equal(await page.locator('#memory-space-session option').count(),0);
    assert.equal(await page.locator('#memory-evidence-list').textContent(),'');
  }finally{await browser.close();}
});
test('a restricted active chat waits for an explicit choice and clears removed sessions',async()=>{
  const {browser,page}=await createPage();
  try{
    await page.evaluate(data=>{
      window.reads=[];
      const choice={id:'s1',title:'可查看',isCurrent:()=>true,request:async path=>{window.reads.push(path);return data;}};
      window.GuitingMemoryEvidence.open(undefined,[choice]);
    },payload);
    assert.equal(await page.inputValue('#memory-space-session'),'');
    assert.deepEqual(await page.evaluate(()=>window.reads),[]);
    await page.selectOption('#memory-space-session','0');
    await page.locator('.memory-evidence-answer').waitFor({timeout:5000});
    assert.deepEqual(await page.evaluate(()=>window.reads),['/app/sessions/s1/memory/evidence']);
    await page.evaluate(()=>window.GuitingMemoryEvidence.reconcile([]));
    assert.equal(await page.locator('dialog').isVisible(),false);
    assert.equal(await page.locator('#memory-evidence-list').textContent(),'');
  }finally{await browser.close();}
});
