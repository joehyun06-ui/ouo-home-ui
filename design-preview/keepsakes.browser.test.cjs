const {test} = require('node:test');
const assert = require('node:assert/strict');
const {chromium,webkit} = require('playwright');
const {createPreview} = require('../scripts/provider-settings-preview.cjs');
const {chooseMessageAction} = require('./chat-controls.browser.cjs');
const book = {id:'a'.repeat(32),n:1,title:'远岸',versions:[{n:1,title:'第一章'}],text:'海水慢慢漫过石阶。'};

async function fixture(engine, run, history) {
  const relay = require('./keepsake-relay.fixture.cjs')('keepsake-fixture');
  const server = createPreview({fixture:false});
  const serve = server.listeners('request')[0], streams = new Set(), writes = [], errors = [];
  server.removeAllListeners('request');
  server.on('request',(req,res) => {
    const url = new URL(req.url,'http://fixture');
    if (!url.pathname.startsWith('/relay/')) return serve(req,res);
    if (url.pathname === '/relay/app/keepsakes') return relay(req,res);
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
        if(history)return json({messages:history.filter(m=>m.id>Number(url.searchParams.get('since')))});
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
    // Initial shell loads many local assets. Keep the shorter interaction deadline.
    p.setDefaultNavigationTimeout(30000);
    const enter = async () => {
      await p.goto(origin+'/design-preview/');
      await p.waitForFunction(() => window.bound);
      await p.locator('.rd-page-dot').last().click();
    };
    const panel = p.locator('#keepsake-dialog');
    const btn = name => panel.getByRole('button',{name,exact:true});
    const click = name => btn(name).click();
    const show = action => p.locator('[data-relic-action="'+action+'"]').click();
    const read = () => p.evaluate(async () => (await (await window.store()).keepsakeSnapshot())?.items || []);
    const back = () => p.locator('#keep-back').click();
    const fit = async name => {
      assert.equal(await panel.evaluate(d => [d,d.querySelector('#keep-page'),...d.querySelectorAll('.keep-actions')].every(el =>
        el.scrollWidth <= el.clientWidth+1 && el.getBoundingClientRect().right <= innerWidth + 1)),true,name);
    };
    await enter();
    await run({p,ctx,origin,browser,enter,panel,btn,click,show,read,back,fit});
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
      },book);
      await p.route('**/app/keepsakes',r => r.fulfill({status:503,json:{ok:false}}),{times:1});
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
      assert.equal(await panel.locator('img').count(),0);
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
      assert.equal(await panel.locator('img').count(),0);
      assert.deepEqual(await panel.evaluate(d => [d,d.querySelector('.keep-cover')].map(el =>
        getComputedStyle(el).backgroundImage)),['none','none']);
      await click('亲手写下');
      await click('确认加入');
      await panel.getByText('请先写下正文。').waitFor();
      await p.locator('[name=title]').fill('灯还亮着');
      const body = '经过那扇窗时，请抬头看一眼。\n<img src=x onerror=alert(1)>';
      await panel.locator('[name=text]').fill(body);
      await panel.locator('[name=note]').fill('十一月的第一场雨。');
      await p.route('**/app/keepsakes',r => r.abort(),{times:1});
      await click('确认加入');
      await panel.getByText(/没收到服务端的保存确认/).waitFor();
      assert.equal(await panel.locator('[name=text]').inputValue(),body);
      assert.equal((await read()).length,0);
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
      assert.equal(await panel.locator('.keep-emblem').getAttribute('src'),'relic-assets/hero_chapel_medallion_hd.png');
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
      assert.ok(await p.evaluate(async () => (await (await window.store()).keepsakeSnapshot()) === undefined));
    }));

  test('old sealed originals require confirmation and survive a lost receipt, logout and second device in '+engine.name(),{timeout:65000},() =>
    fixture(engine,async ({p,panel,show,click,back,read,browser,origin}) => {
      const original = await p.evaluate(async () => {
        const data = GuitingKeepsakeData;
        const row = data.create('chapel',data.written(),{title:'钟声',text:'晚风里的约定',note:'初夏'},'sealed');
        await (await window.store()).commitKeepsake(data.address('chapel',row),null,row,()=>true);
        return row;
      });
      const old = () => p.evaluate(async () => (await window.store()).loadKeepsakes());
      await show('chapel');
      await click('查看本机旧记录 · 1');
      assert.doesNotMatch(await panel.textContent(),/钟声|晚风|初夏/);
      assert.deepEqual(await read(),[]);
      await panel.getByRole("button",{name:/查看封存/}).click();
      await p.route('**/app/keepsakes',async route => {
        const response = await route.fetch();
        assert.equal(response.status(),200);
        await route.abort();
      },{times:1});
      await click('确认迁移到服务端');
      await panel.getByText(/迁移未完成/).waitFor();
      assert.deepEqual(await old(),[original]);
      await click('确认迁移到服务端');
      await panel.getByText('已保存到服务端。').waitFor();
      assert.deepEqual(await old(),[]);
      assert.deepEqual(await read(),[original]);
      await back();
      p.once('dialog',d => d.accept());
      await Promise.all([p.waitForEvent('load'),p.locator('#live-logout').evaluate(b => b.click())]);
      assert.deepEqual(await read(),[]);
      await p.evaluate(() => {
        document.getElementById('relay-secret').value = 'keepsake-fixture';
        document.getElementById('live-login').requestSubmit();
      });
      await p.waitForFunction(() => window.bound);
      await p.locator('.rd-page-dot').last().click();
      await show('chapel');
      await click('查看封存');
      assert.deepEqual(await read(),[original]);
      await click('解封');
      const tablet = await browser.newContext({viewport:{width:430,height:920},serviceWorkers:'block'});
      try {
        await tablet.route('**/*',r => new URL(r.request().url()).origin === origin ? r.continue() : r.abort());
        await tablet.addInitScript(base => {
          window.GUITING_CONFIG = {apiBase:base};
          sessionStorage.setItem('guiting_preview_login_v1',JSON.stringify({base,token:'keepsake-fixture'}));
          window.addEventListener('guiting:auth-change',e => window.bound = !!e.detail?.connected);
        },origin+'/relay');
        const q = await tablet.newPage();
        q.setDefaultTimeout(8000);
        await q.goto(origin+'/design-preview/');
        await q.waitForFunction(() => window.bound);
        await q.locator('.rd-page-dot').last().click();
        await q.locator('[data-relic-action=chapel]').click();
        const d = q.locator('#keepsake-dialog');
        const tap = name => d.getByRole('button',{name,exact:true}).click();
        await tap('查看封存');
        assert.equal(await d.locator('.keep-text').textContent(),original.text);
        assert.equal(await d.locator('.keep-note').textContent(),original.note);
        await tap('解封'); await tap('确认解封');
        await d.getByRole('button',{name:'编辑附注'}).waitFor();
        await click('确认解封');
        await panel.getByText(/其他设备或页面已修改/).waitFor();
      } finally { await tablet.close(); }
    }));
}

for(const engine of [chromium,webkit]){
  test('private bubbles stay outside the saved list, chapel and browser snapshot in '+engine.name(),
    {timeout:90000},()=>fixture(engine,async({p,panel,btn,click,show,read,fit,back})=>{
      const now=Date.now(),requests=[];
      const lines=[{id:1,role:'user',text:'蓝色的小纸船',hash:'a'.repeat(64)},
        {id:2,role:'ai',text:'沿着溪水出发了',hash:'b'.repeat(64)}];
      let item;
      await p.route('**/app/bubbles',async route=>{
        const request=route.request(),q=request.postDataJSON();
        assert.equal(request.method(),'POST');
        assert.equal(request.headers().authorization,'Bearer keepsake-fixture');
        assert.equal(new URL(request.url()).search,'');
        requests.push(q);
        const send=payload=>route.fulfill({json:{ok:true,...payload},headers:{'Cache-Control':'private, no-store'}});
        if(q.op==='mode')return send({enabled:false,rev:0});
        if(q.op==='list')return send({now,cursor:'',items:item?[{...item,lines:2,photos:0,comments:1,excerpt:lines[0].text}]:[]});
        if(q.op==='choose')return send({lines});
        if(q.op==='create'){
          assert.deepEqual(q.picks.map(x=>x.id),[1,2]);
          assert.equal(q.ask,false);
          item={id:q.id,sid:q.sid,title:q.title,rev:1,touched:now,created:now,author:'user',ask:false,
            lines,photos:[],comments:[],mine:q.mine,theirs:'',category:q.category,my_reason:q.my_reason};
          return send({item});
        }
        if(q.op==='comment'){
          assert.equal(q.share,false);
          item.comments.push({id:'c'.repeat(32),text:q.text,parent:'',author:'user',at:now,pending:false,shared:false});
          item.rev++;return send({item});
        }
        if(q.op==='open')return send({item});
        return route.abort();
      });
      await show('memory');await p.locator('#memory-open-deep').click();
      await click('泡泡');await click('存第一颗泡泡');
      for(const i of [0,1])await panel.locator('.bb-choice').nth(i).click();
      await panel.getByLabel('题名').fill('那条小溪');
      await click('日常');
      await panel.getByLabel('我的珍藏理由').fill('折纸船的那双手');
      await click('珍藏 2 句');await fit('two lines');
      await panel.getByText('折纸船的那双手').waitFor();
      await panel.getByLabel('留一句话').fill('留在这里的留言');
      await click('留言');await panel.getByText('留在这里的留言').waitFor();
      await back();await click('秘密抽屉');await click('日常 · 1');
      await click('晏川存的');await panel.getByText('没有找到匹配的泡泡。').waitFor();
      await click('我存的');await panel.locator('.keep-list button').click();
      await panel.getByText('折纸船的那双手').waitFor();await back();await fit('drawer');
      await back();await panel.locator('.bb-orb').click();
      await panel.getByText('留在这里的留言').waitFor();
      await back();await click('列表');
      await btn('亲手写下').waitFor();
      assert.deepEqual(await read(),[]);
      await back();await p.locator('#memory-evidence-close').click();
      const count=requests.length;
      await show('chapel');await btn('写下第一句约定').waitFor();
      assert.equal(await panel.locator('.bb-tabs').count(),0);
      assert.equal(requests.length,count);
      assert.doesNotMatch(await p.evaluate(()=>JSON.stringify([localStorage,sessionStorage])),/留在这里的留言|折纸船的那双手/);
      await back();
      await show('chat');
      // A textarea normalizes CRLF to LF. Only the selected emoji and word
      // should survive when the original source is sliced on the server.
      lines[0].text='河边\r\n🌙月亮';
      await p.evaluate(text=>window.GuitingHome.buttonFor({id:1,kind:'user',from:'human',text,meta:{}}).click(),lines[0].text);
      await p.locator('#favorite-snippet summary').click();
      await p.locator('#favorite-text').evaluate(t=>t.setSelectionRange(3,7));
      await p.locator('#favorite-bubble').click();
      await btn('珍藏 1 句').waitFor();
      assert.equal(await panel.locator('.bb-choice[aria-pressed=true] span').textContent(),'🌙月亮');
    }));
}

for(const engine of [chromium,webkit]){
  test('scent index, optional lines and sealed heart in '+engine.name(),
    {timeout:75000},async()=>{
      const tid='d'.repeat(32),sealed='e'.repeat(32),id='c'.repeat(32),now=Date.now();
      const scent='冬天的橘子皮',content='我想把果香留在书页里。';
      const facets={want:'再坐一会儿',held:'没翻到下一页'};
      const item={id,sid:'s1',title:'午后的书房',rev:1,touched:now,created:now,author:'user',
        lines:[{id:1,role:'ai',text:'今天读到这里。'}],photos:[],comments:[]};
      let mode={writing:false,recall:false,rev:0},reads=0,previews=0;
      const messages=[tid,sealed].map((thought_id,i)=>({
        id:i+1,from:'ai',kind:'reply',ts:new Date(now+i).toISOString(),text:i?'明天见。':item.lines[0].text,
        meta:{provider:'api',api_session:'s1',finish_reason:'completed',source:'api_generation',thought_id}
      }));
      await fixture(engine,async({p,panel,click,show,back,fit})=>{
        await p.route('**/api/thoughts/**',route=>{
          const url=new URL(route.request().url()),preview=url.searchParams.has('preview');
          const locked=url.pathname.endsWith(sealed);
          if(locked){
            assert.ok(preview);previews++;
            return route.fulfill({json:{message_id:2,thought_id:sealed,locked:true}});
          }
          const data={message_id:1,thought_id:tid,scent,summary:scent,source_language:'zh-CN'};
          return route.fulfill({json:preview?data:{...data,content,facets}});
        });
        await p.route('**/app/bubbles',route=>{
          const q=route.request().postDataJSON();
          const send=payload=>route.fulfill({json:{ok:true,...payload}});
          if(q.op==='mode')return send({enabled:false,rev:0});
          if(q.op==='list')return send({now,cursor:'',items:[{...item,lines:1,photos:0,comments:0,excerpt:item.title}]});
          if(q.op==='open'){assert.equal(q.id,id);return send({item});}
          assert.equal(q.sid,'s1');
          if(q.op==='scent_list'){
            const cards=scent.includes(q.query)?[{tid,scent,words:[scent,'橘子'],created:now,saved:true}]:[];
            return send({mode,cards,cursor:0});
          }
          if(q.op==='scent_set'){
            assert.equal(q.rev,mode.rev);
            mode={...mode,[q.key]:q.value,rev:q.rev+1};
            return send({mode});
          }
          assert.equal(q.op,'scent_read');assert.equal(q.tid,tid);reads++;
          return send({card:{tid,scent,content,facets,links:[id]}});
        });
        await p.setViewportSize({width:320,height:780});
        await p.evaluate(()=>document.documentElement.dataset.relicTheme='clean');
        await show('memory');await p.locator('#memory-open-deep').click();
        await click('泡泡');await click('气味词典');
        const setting=name=>panel.getByRole('switch',{name,exact:true});
        await setting('气味心迹').waitFor();
        assert.equal(await setting('气味心迹').getAttribute('aria-checked'),'false');
        await setting('气味心迹').click();
        await panel.locator('[aria-label="气味心迹"][aria-checked=true]').waitFor();
        assert.equal(await setting('气味召回').getAttribute('aria-checked'),'false');
        await setting('气味召回').click();
        await panel.locator('[aria-label="气味召回"][aria-checked=true]').waitFor();
        assert.equal(mode.writing&&mode.recall,true);
        await panel.getByLabel('查找气味名').fill('茉莉');await click('查找');
        await panel.getByText('没有找到这个气味名。').waitFor();await click('查看全部气味');
        assert.equal(reads,0);
        await panel.getByText(scent,{exact:true}).click();
        await panel.getByText(content).waitFor();
        assert.equal(reads,1);
        assert.deepEqual(await panel.locator('dt').allTextContents(),['想要','忍住']);
        await fit('narrow scent dictionary');
        assert.equal(await panel.locator('.bb-scent-setting strong').first().evaluate(n=>
          n.clientWidth>=n.scrollWidth&&n.offsetHeight<40),true);
        await click('打开泡泡');await panel.getByText(item.title,{exact:true}).waitFor();await back();
        await panel.getByText(scent,{exact:true}).waitFor();await back();
        await panel.locator('.bb-orb').waitFor();await fit('gallery tools');
        await click('列表');await back();await p.locator('#memory-evidence-close').click();
        await show('chat');
        const trace=p.locator('#messages .trace-scent');
        await trace.getByText(scent).waitFor();
        const lock=p.locator('#messages .trace-locked');
        await lock.waitFor();assert.equal(previews,1);
        assert.equal(await lock.locator('button,summary,.trace-sheet').count(),0);
        await trace.locator('summary').click();
        await trace.getByText(content).waitFor();
        assert.deepEqual(await trace.locator('dd').allTextContents(),[facets.want,facets.held]);
        assert.equal(await trace.getByText(scent).isVisible(),true);
        assert.doesNotMatch(await p.evaluate(()=>JSON.stringify([localStorage,sessionStorage])),/橘子皮|没翻到下一页/);
      },messages);
    });
}
