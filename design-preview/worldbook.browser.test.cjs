const {test}=require('node:test');
const assert=require('node:assert/strict');
const {chromium,webkit}=require('playwright');
const {createPreview}=require('../scripts/provider-settings-preview.cjs');
const {chooseChatTool}=require('./chat-controls.browser.cjs');

for(const engine of [chromium,webkit])test('AU world, immutable range, receipts and account boundary in '+engine.name(),{timeout:90000},async()=>{
  const server=createPreview({fixture:false});
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const origin='http://127.0.0.1:'+server.address().port;
  let browser;
  try {
    browser=await engine.launch({headless:true});
    const context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'});
    await context.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
    const page=await context.newPage(),errors=[];
    page.setDefaultTimeout(7500);
    page.on('pageerror',e=>errors.push(e.message));
    await page.goto(origin+'/design-preview/?page=chat');
    const dialog=page.locator('#au-dialog');
    const press=name=>dialog.getByRole('button',{name,exact:true}).click();
    const enter=()=>chooseChatTool(page,'[data-open-worlds]');
    await enter();
    await dialog.getByText(/请先在设置中连接归汀/).waitFor();
    await press('关闭别处的我们');
    await page.evaluate(()=>{
      const id='a'.repeat(32), name='雾港', text='🌙潮起。\n<svg onload=alert(1)>';
      const fields=Object.fromEntries('setting first second bond powers events places timeline items rules threads'.split(' ').map(k=>[k,k==='setting'?'一座小岛':'']));
      const book={id,title:name,fields,cover:'tide',rev:1,n:1,text,total:1,exports:[],
        versions:[{n:1,title:'初稿',parent:0,kind:'new',size:[...text].length,book_rev:1}]};
      window.fixture={sid:'main',writes:[],moves:[],delayed:false};
      window.GuitingWorldHost={
        authenticated:()=>true,sessionId:()=>fixture.sid,provider:()=>'api',
        select:async(to,from)=>{fixture.moves.push([from,to]);fixture.sid=to;},
        request:async(path,opt)=>{
          if(opt.cache!=='no-store')throw Error('cache');
          const json=(obj,status=200)=>new Response(JSON.stringify({ok:status===200,contract_version:1,...obj}),{status});
          if(opt.body){
            const body=JSON.parse(opt.body);
            fixture.writes.push(body);
            if(path.endsWith('/draft')){
              return json({draft:{title:'夜航',cover:'tide',fields:{...fields,first:'领航员',second:'报务员'},
                profile:{opening:'我试了试电台。',meeting:'值夜班',mode:'none'}}});
            }
            if(path.endsWith('/open'))return json({sid:'au-'+id,id,provider:'api'});
            if(path.endsWith('/archive'))return json({...book,exports:[
              {status:'unknown',page:'',rev:1,n:1},
              {status:'saved',page:'https://example.invalid/forbidden',rev:0,n:1},
              {status:'saved',page:'https://www.notion.so/'+'c'.repeat(32),rev:0,n:0}
            ]});
            return json({error:'changed'},409);
          }
          if(fixture.delayed)await new Promise(res=>{fixture.done=res;});
          if(path.includes('/scenes?'))return json({rev:1,sid:'au-'+id,state:{place:'灯塔'},points:[
            {id:7,ts:'2030-08-03',summary:'第二幕',question:'起航',answer:'升帆'},
            {id:5,ts:'2030-08-02',summary:'第一幕',question:'靠岸',answer:'风平'}
          ]});
          if(path.includes('?sid='))return json({active:path.endsWith('main')?null:id,books:[book]});
          return json(book);
        }
      };
    });
    await enter();await dialog.locator('.au-begin').click();
    await page.locator('#au-idea').fill('夜里航行');
    await press('帮我起草');
    await dialog.locator('#au-opening').waitFor();
    assert.equal(await dialog.locator('#au-opening').inputValue(),'我试了试电台。');
    assert.equal(await dialog.locator('.au-mode[aria-pressed=true]').innerText(),'都不记得');
    await press('只有晏川记得');
    await dialog.locator('#au-recall').fill('合成记忆');
    await press('只有我记得');
    assert.equal(await dialog.locator('#au-recall').isVisible(),false);
    await press('关闭别处的我们');await press('放弃修改');
    assert.deepEqual(await page.evaluate(()=>fixture.writes.map(b=>[b.idea,b.provider])),[['夜里航行','api']]);
    await page.evaluate(()=>fixture.writes=[]);
    await enter();await press('进入对话 ↗');
    await dialog.waitFor({state:'hidden'});
    await enter();await press('回到主线');
    await dialog.waitFor({state:'hidden'});
    const sid='au-'+'a'.repeat(32);
    assert.deepEqual(await page.evaluate(()=>fixture.moves),[['main',sid],[sid,'main']]);
    await enter();await press('翻开书页');await press('时光带');
    await dialog.locator('.au-board').getByText('灯塔').waitFor();
    await dialog.locator('.au-pick').first().click();
    await dialog.locator('.au-pick').nth(1).click();
    await press('整理成篇 · 2');
    assert.match(await dialog.locator('#au-text').inputValue(),/靠岸[\s\S]+风平[\s\S]+起航[\s\S]+升帆/);
    await press('上一步');await press('放弃修改');
    await dialog.locator('summary').first().click();await press('写进共同的过去');
    assert.match(await dialog.locator('#au-events').inputValue(),/第二幕/);
    await press('上一步');await press('放弃修改');
    await press('长文');
    assert.equal(await dialog.locator('svg').count(),0);
    await press('局部改写');
    await dialog.locator('#au-source').evaluate(e=>{e.focus();e.setSelectionRange(2,4);});
    await press('改写选中内容');
    const text=dialog.locator('#au-text');
    assert.equal(await text.inputValue(),'潮起');
    await text.fill('退潮');await press('保存新版本');
    await dialog.getByText(/另一处已更新/).waitFor();
    assert.equal(await text.inputValue(),'退潮');
    assert.deepEqual(await page.evaluate(()=>fixture.writes.at(-1)),
      {kind:'rewrite',parent:1,tip:1,rev:1,title:'初稿',text:'退潮',start:1,end:3});
    await press('关闭别处的我们');await press('继续编辑');
    assert.equal(await text.inputValue(),'退潮');
    await press('上一步');await press('放弃修改');await press('上一步');
    await press('归档');await press('存入 Notion');await press('取消');
    assert.equal(await page.evaluate(()=>fixture.writes.length),2);
    await press('存入 Notion');await press('确认归档');
    await dialog.locator('.au-result').waitFor();
    assert.equal(await dialog.locator('a').count(),1);
    assert.equal(await dialog.locator('a').getAttribute('href'),'https://www.notion.so/'+'c'.repeat(32));
    assert.equal(await dialog.getByRole('button',{name:'存入 Notion'}).count(),0);
    assert.deepEqual(await page.evaluate(()=>fixture.writes.at(-1)),{destination:'notion',rev:1,n:1});
    for (const width of [320,390,1280]){
      await page.setViewportSize({width,height:844});
      assert.ok(await dialog.evaluate(d=>[d,...d.querySelectorAll('.au-body,.au-actions')].every(e=>e.scrollWidth<=e.clientWidth+1)));
    }
    await page.evaluate(()=>{fixture.delayed=true;});
    await press('上一步');
    await page.waitForFunction(()=>Boolean(fixture.done));
    await page.evaluate(()=>{window.dispatchEvent(new Event('guiting:auth-change'));fixture.done();});
    await dialog.waitFor({state:'hidden'});
    assert.equal(await dialog.textContent(),'');
    assert.deepEqual(errors,[]);
  } finally {
    await browser?.close();
    server.closeAllConnections();
    await new Promise(r=>server.close(r));
  }
});
