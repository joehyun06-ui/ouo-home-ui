const {test} = require('node:test');
const assert = require('node:assert/strict');
const {chromium,webkit} = require('playwright');
const {createPreview} = require('../scripts/provider-settings-preview.cjs');
const {chooseMessageAction} = require('./chat-controls.browser.cjs');
const book = {id:'a'.repeat(32),n:1,title:'远岸',versions:[{n:1,title:'第一章'}],text:'海水慢慢漫过石阶。'};

async function fixture(engine, run) {
  const server = createPreview({fixture:false});
  const serve = server.listeners('request')[0], streams = new Set(), writes = [], errors = [];
  server.removeAllListeners('request');
  server.on('request',(req,res) => {
    const url = new URL(req.url,'http://fixture');
    if (!url.pathname.startsWith('/relay/')) return serve(req,res);
    if (req.method !== 'GET') writes.push(url.pathname);
    const json = v => res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store'}).end(JSON.stringify(v));
    switch (url.pathname.slice(6)) {
      case '/app/au/'+book.id:
        return json({ok:true,contract_version:1,...book,n:Number(url.searchParams.get('n'))});
      case '/app/provider/capabilities':
        return json({contract_version:1,web_sessions:{provider_immutable:true,providers:{api:{create:true}}}});
      case '/app/sessions':
        return json({sessions:[{id:'s1',title:'初雪',provider:'api'}],active_session:'s1',legacy_available:false});
      case '/app/history':
        return json({messages:Number(url.searchParams.get('since')) ? [] :
          [{id:1,from:'ai',kind:'reply',text:'昨夜有雪。那棵树还在。',ts:'2026-12-04T10:00:00Z',meta:{api_session:'s1'}}]});
      case '/app/sessions/s1/memory/evidence':
        return json({schema:'guitting-memory-retrieval-ui-v1',mode:'server_readonly',ready_for_live_frontend:true,api_session:'s1',
          views:[{case:'snapshot',as_of:'2026-12-01',retrieval_status:'found',answer:'长街尽头有一盏灯',source_ids:['m-one','m-two']},
            {case:'conflict',as_of:'2026-12-01',retrieval_status:'conflict_abstain',answer:'hidden',source_ids:['m-three']}]});
      case '/app/stream':
        res.writeHead(200,{'Content-Type':'text/event-stream'}); res.write(': ready\n\n');
        streams.add(res); req.on('close',() => streams.delete(res)); return;
      default:return json({});
    }
  });
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  let browser;
  try {
    browser = await engine.launch({headless:true,...(engine === chromium && process.env.TEST_CHROME ? {executablePath:process.env.TEST_CHROME} : {})});
    const ctx = await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'});
    await ctx.route('**/*',route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    await ctx.addInitScript(base => {
      window.GUITING_CONFIG={apiBase:base};
      sessionStorage.setItem('guiting_preview_login_v1',JSON.stringify({base,token:'keepsake-fixture'}));
      window.addEventListener('guiting:auth-change',e => window.bound = !!e.detail?.connected);
      window.store = () => window.GuitingChatStore(base,'keepsake-fixture');
    },origin+'/relay');
    const p = await ctx.newPage();
    p.on('pageerror',e => errors.push(e.message));
    p.setDefaultTimeout(8500);
    const enter = async () => {
      await p.goto(origin+'/design-preview/');
      await p.waitForFunction(() => window.bound);
      await p.locator('.rd-page-dot').last().click();
    };
    const panel = p.locator('#keepsake-dialog');
    const btn = name => panel.getByRole('button',{name,exact:true});
    const click = name => btn(name).click();
    const show = action => p.locator('[data-relic-action="'+action+'"]').click();
    const read = () => p.evaluate(async () => (await window.store()).loadKeepsakes());
    const back = () => p.locator('#keep-back').click();
    const fit = async name => {
      assert.equal(await panel.evaluate(d => [d,d.querySelector('#keep-page'),...d.querySelectorAll('.keep-actions')].every(el =>
        el.scrollWidth <= el.clientWidth+1 && el.getBoundingClientRect().right <= innerWidth + 1)),true,name);
    };
    await enter();
    await run({p,ctx,enter,panel,btn,click,show,read,back,fit});
    assert.deepEqual(writes,[]);
    assert.deepEqual(errors,[]);
  } finally {
    for (const s of streams) s.end();
    await browser?.close(); server.closeAllConnections(); server.close();
  }
}

for (const engine of [chromium,webkit]) {
  test('recover from a failed read and reopen a pinned edition without its ordinary bookmark in '+engine.name(),{timeout:60000},() =>
    fixture(engine,async ({p,panel,show,click,back,read,fit}) => {
      await p.evaluate(async book => {
        const store=await window.store();
        await store.putFavorite(await GuitingHomeData.bookmark(book));
        const getAll=IDBObjectStore.prototype.getAll;
        IDBObjectStore.prototype.getAll=function(range) {
          if(String(range?.lower).startsWith('keepsake:')){
            IDBObjectStore.prototype.getAll=getAll;
            throw Error('unavailable');
          }
          return getAll.apply(this,arguments);
        };
      },book);
      await show('deep_keepsakes');
      await click('重新读取');
      await click('从收藏选取');
      await panel.locator('.keep-list button').click();
      await click('确认加入');
      await panel.locator('.keep-source summary').click();
      await fit('source');
      const [item]=await read();
      assert.doesNotMatch(JSON.stringify(item),/海水慢慢/);
      await p.evaluate(async id=>(await window.store()).removeFavorite(id),item.source.reference.id);
      await click('打开原版');
      await p.locator('#au-dialog .au-manuscript').getByText(book.text).waitFor();
      await p.locator('#au-dialog').getByRole('button',{name:'返回收藏'}).click();
      await back();await back();
      await p.evaluate(()=>window.GuitingHome.clear());
      await show('deep_keepsakes');
      await panel.getByText('连接归汀后再来这里').waitFor();
      assert.doesNotMatch(await panel.textContent(),/第一章|远岸/);
      await click('去连接');
      await p.locator('#connection-dialog').waitFor();
    }));

  test('manual keepsakes, independent placements, protection and recovery in '+engine.name(),{timeout:90000},() =>
    fixture(engine,async ({p,panel,btn,click,show,read,back,fit,enter}) => {
      assert.deepEqual(await p.locator('#rd-dock button').allTextContents().then(a=>a.map(v=>v.trim())),['聊天','记忆','我们','设置']);
      await show('deep_keepsakes');
      await btn('亲手写下').waitFor();
      await fit('deep-empty');
      await click('亲手写下');
      await click('确认加入');
      await panel.getByText('请先写下正文。').waitFor();
      await p.locator('[name=title]').fill('灯还亮着');
      const body = '经过那扇窗时，请抬头看一眼。\n<img src=x onerror=alert(1)>';
      await panel.locator('[name=text]').fill(body);
      await panel.locator('[name=note]').fill('十一月的第一场雨。');
      await p.evaluate(() => {
        window.oldPut = IDBObjectStore.prototype.put;
        IDBObjectStore.prototype.put = function(value,key) {
          if (String(key).startsWith('keepsake:')) throw Error('quota');
          return window.oldPut.apply(this,arguments);
        };
      });
      await click('确认加入');
      await panel.getByText(/本机未能保存/).waitFor();
      assert.equal(await panel.locator('[name=text]').inputValue(),body);
      assert.equal((await read()).length,0);
      await p.evaluate(() => { IDBObjectStore.prototype.put = window.oldPut; });
      await click('确认加入');
      await btn('编辑').waitFor();
      assert.equal(await panel.locator('.keep-text').textContent(),body);
      assert.equal(await panel.locator('img').count(),0);
      const [deep] = await read();
      await back(); await fit('deep-list');
      await panel.getByRole('searchbox').fill('其他');
      await panel.getByText('没有找到匹配的内容。').waitFor();
      await panel.getByRole('searchbox').fill('十一月');
      await panel.locator('.keep-list button').click();
      await click('编辑');
      await panel.locator('[name=text]').fill('经过那扇窗时，请抬头看一眼。');
      await click('保存修改');
      await click('加入礼拜堂');
      await click('守护');
      await fit('chapel-editor');
      await click('确认加入');
      await btn('编辑附注').waitFor();
      const pair = await read(), chapel = pair.find(i=>i.space==='chapel');
      assert.equal(pair.length,2);
      assert.equal(chapel.source_id,deep.source_id);
      assert.notEqual(chapel.id,deep.id);
      assert.equal(chapel.note,'');
      assert.equal(await btn('移出礼拜堂').count(),0);
      await click('编辑附注');
      assert.equal(await panel.locator('[name=title],[name=text]').count(),0);
      await panel.locator('[name=note]').fill('不要忘记。');
      await click('保存修改');
      await btn('封存').waitFor();
      await fit('chapel-entry');
      await click('封存');
      await click('确认封存');
      await btn('查看封存').waitFor();
      assert.doesNotMatch(await panel.textContent(),/灯还亮着|抬头|不要忘记/);
      await fit('sealed');
      await enter();
      await show('chapel');
      await click('查看封存');
      await panel.getByText('不要忘记。').waitFor();
      assert.equal(await btn('编辑附注').count(),0);
      await click('解封'); await click('确认解封');
      await click('解除守护'); await click('确认解除守护');
      await click('编辑');
      await panel.locator('[name=title]').fill('窗上的雨');
      await click('保存修改');
      await panel.getByText('窗上的雨').waitFor();
      assert.equal((await read()).find(x=>x.space==='chapel').id,chapel.id);
      await back();
      await fit('chapel');
      await p.setViewportSize({width:320,height:610});
      await p.evaluate(() => {document.documentElement.dataset.relicTheme='clean';});
      await fit('clean');
      await p.locator('#keep-add').click();
      await click('亲手写下');
      await panel.locator('[name=text]').fill('第二件');
      await click('确认加入');
      await btn('移出礼拜堂').waitFor(); await back();
      await click('下一件');
      await panel.getByText('窗上的雨').waitFor();
      await panel.getByRole('button',{name:/目录/}).click();
      await panel.locator('.keep-list button').filter({hasText:'第二件'}).click();
      await click('展开阅读'); await click('移出礼拜堂'); await click('取消');
      assert.equal((await read()).length,3);
      await click('移出礼拜堂'); await click('确认移出礼拜堂');
      await click('展开阅读'); await click('移出礼拜堂'); await click('确认移出礼拜堂');
      await btn('写下第一句约定').waitFor(); await fit('chapel-empty');
      assert.equal((await read()).length,1);
      await back(); await show('deep_keepsakes');
      await panel.locator('.keep-list button').click();
      await click('移出深度收藏'); await click('确认移出深度收藏');
      await btn('亲手写下').waitFor();
      assert.equal((await read()).length,0);
    }));

  test('chat / memory references, deduplication, privacy and logout in '+engine.name(),{timeout:70000},() =>
    fixture(engine,async ({p,panel,btn,click,show,read,back}) => {
      await show('chat');
      await chooseMessageAction(p.locator('[data-message-id="1"]'),'收藏消息');
      await p.locator('#favorite-whole').click();
      await p.locator('#favorite-dialog').waitFor({state:'hidden'});
      await p.locator('#chat-back').click(); await p.locator('#page-list .workspace-back').click();
      await p.locator(".rd-page-dot").first().click();
      await show('saved');
      await p.locator('.keep-from-saved').click();
      await click('确认加入'); await btn('回到原文').waitFor();
      const [message] = await read();
      assert.equal(message.source_id,message.source.reference.id);
      await back(); await back();
      await p.locator('.keep-from-saved').click();
      await panel.getByText(/这一件已经/).waitFor();
      assert.equal((await read()).length,1);
      await click('回到原文');
      await p.locator('.message.favorite-target').waitFor();
      await p.locator('#chat-back').click(); await p.locator('#page-list .workspace-back').click();
      await show('memory');
      const choice = p.locator('.keep-from-memory');
      await choice.waitFor(); assert.equal(await choice.count(),1);
      await choice.click(); await click('确认加入'); await btn('加入礼拜堂').waitFor();
      await panel.locator('summary').click();
      await panel.getByText('m-two',{exact:true}).waitFor();
      await back(); await back();
      await p.locator('#memory-evidence-close').click();
      await p.locator('.rd-page-dot').last().click(); await show('chapel');
      await click('从已有内容选取'); await click('深度收藏');
      await panel.locator('.keep-list button').filter({hasText:'长街'}).click();
      await click('确认加入'); await btn('设为守护').waitFor();
      const items = await read();
      assert.equal(items.length,3);
      for (const item of items.filter(i=>i.source.kind==='memory')) assert.deepEqual(item.source_ids,['m-one','m-two']);
      await back(); await p.locator('#keep-add').click();
      await panel.locator('.keep-list button').filter({hasText:'昨夜'}).click();
      await click('确认加入'); await btn('回到原文').waitFor();
      assert.equal((await read()).length,4);
      await p.evaluate(async () => {
        const s = await window.store(), key = 'guiting_device_privacy_v1';
        localStorage.setItem(key,JSON.stringify({version:1,app:false,pin:{hash:'dummy',salt:'dummy'},private:{[s.privacyScope]:['s1']}}));
        window.dispatchEvent(new StorageEvent('storage',{key}));
      });
      await panel.waitFor({state:'hidden'});
      await show('chapel'); await btn('写下第一句约定').waitFor();
      assert.doesNotMatch(await panel.textContent(),/长街|昨夜/);
      await p.evaluate(() => window.dispatchEvent(new Event('guiting:auth-change')));
      assert.equal(await panel.isVisible(),false);
      assert.deepEqual(await p.evaluate(async () => (await window.GuitingChatStore(window.GUITING_CONFIG.apiBase,'another')).loadKeepsakes()),[]);
      await p.evaluate(async () => (await window.store()).clear());
      assert.deepEqual(await read(),[]);
    }));
}
