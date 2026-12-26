const {chooseChatTool} = require('./chat-controls.browser.cjs');
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {chromium, webkit} = require('playwright');
const {createPreview} = require('../scripts/provider-settings-preview.cjs');

// Real browser layout with deterministic OS keyboard geometry. Playwright
// cannot open an iPhone's native keyboard, so exercise its resize AND pan
// events separately; shrinking the desktop window alone misses this bug.
for (const [name, engine] of Object.entries({chromium, webkit})) {
  test(`${name}: mobile keyboard, viewport pan, resume and chat reading position`, {timeout:60000}, async () => {
    const server = createPreview({fixture:false});
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const origin = `http://127.0.0.1:${server.address().port}`;
    let browser;
    try {
      browser = await engine.launch({headless:true, ...(name === 'chromium' ? {
        args:['--no-sandbox'], ...(process.env.TEST_CHROME ? {executablePath:process.env.TEST_CHROME} : {})
      } : {})});
      const context = await browser.newContext({viewport:{width:390,height:844}, isMobile:true, hasTouch:true, serviceWorkers:'block'});
      await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
      await context.addInitScript(() => {
        const viewport = new EventTarget();
        Object.assign(viewport, {height:844, width:390, offsetTop:0, offsetLeft:0, scale:1});
        Object.defineProperty(window, 'visualViewport', {value:viewport, configurable:true});
        window.setKeyboardViewport = (values, event = 'resize') => {
          Object.assign(viewport, values);
          if (event === 'pageshow') window.dispatchEvent(new Event('pageshow'));
          else if (event) viewport.dispatchEvent(new Event(event));
          return new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        };
      });
      const page = await context.newPage(), errors = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.goto(origin + '/design-preview/?page=chat');
      await page.evaluate(() => window.GuitingAppearance.ready);
      const geometry = () => page.evaluate(() => {
        const rect = selector => {
          const r = document.querySelector(selector).getBoundingClientRect();
          return {top:r.top, bottom:r.bottom, height:r.height};
        };
        const scroll = document.querySelector('#message-scroll');
        return {shell:rect('#app-shell'), header:rect('.chat-header'), messages:rect('#message-scroll'),
          composer:rect('.composer-area'), scrollTop:scroll.scrollTop,
          latestGap:scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight,
          keyboard:document.documentElement.classList.contains('keyboard-open')};
      });
      function fits(g, height, top = 0) {
        assert.ok(Math.abs(g.shell.top - top) < 1, `shell starts at visible top: ${JSON.stringify(g)}`);
        assert.ok(Math.abs(g.shell.height - height) < 1, 'shell fills visible height');
        assert.ok(Math.abs(g.header.top - top) < 1, 'header stays on screen');
        assert.ok(g.messages.height > 80, 'message area remains visible');
        assert.ok(g.messages.top >= g.header.bottom - 1, 'header does not overlap messages');
        assert.ok(Math.abs(g.messages.bottom - g.composer.top) < 1, 'messages meet composer');
        assert.ok(Math.abs(g.composer.bottom - (top + height)) < 1, 'no gap between composer and keyboard');
      }
      fits(await geometry(), 844);
      assert.equal(await page.locator('#messages .message').count(), 7);
      assert.ok(await page.locator('#message-input').isVisible(), 'input visible before typing');
      await page.locator('#message-input').fill('键盘切换时保留的草稿');
      await page.evaluate(() => {
        const messages = document.querySelector('#messages');
        for (let i = 0; i < 30; i++) messages.append(messages.firstElementChild.cloneNode(true));
        const scroll = document.querySelector('#message-scroll');
        scroll.scrollTop = scroll.scrollHeight;
      });
      await page.evaluate(() => window.setKeyboardViewport({height:420, offsetTop:156}));
      let g = await geometry(); fits(g, 420, 156);
      assert.equal(g.keyboard, true);
      assert.ok(g.latestGap < 2, 'latest message follows keyboard opening');
      // iOS can pan after the resize without emitting another resize event.
      await page.evaluate(() => window.setKeyboardViewport({offsetTop:230}, 'scroll'));
      fits(await geometry(), 420, 230);
      // Third-party keyboards change their candidate/accessory bar height.
      await page.evaluate(() => window.setKeyboardViewport({height:364, offsetTop:100}));
      fits(await geometry(), 364, 100);
      await page.evaluate(() => window.setKeyboardViewport({height:844, offsetTop:0}));
      g = await geometry(); fits(g, 844);
      assert.equal(g.keyboard, false);
      assert.ok(g.latestGap < 2, 'latest message follows keyboard dismissal');
      // The OS may resize both viewports in a single frame.
      await page.evaluate(async () => {
        for(const height of [798,750,700,650,600,550,500]){
          Object.defineProperty(window,'innerHeight',{value:height,configurable:true});
          Object.defineProperty(document.documentElement,'clientHeight',{value:height,configurable:true});
          await window.setKeyboardViewport({height,offsetTop:0});
        }
      });
      assert.equal((await geometry()).keyboard,true);
      const field=page.locator('#message-input'),longDraft='长草稿\n'.repeat(14);
      await field.fill(longDraft);
      assert.ok(await field.evaluate(n=>n.clientHeight>85&&n.clientHeight<=126));
      assert.ok(Math.abs((await geometry()).latestGap)<2, 'growing a draft at the end keeps the last line in view');
      await page.evaluate(() => {
        delete window.innerHeight;
        delete document.documentElement.clientHeight;
        return window.setKeyboardViewport({height:844,offsetTop:0});
      });
      await field.fill('键盘切换时保留的草稿');
      assert.ok(Math.abs((await geometry()).latestGap)<2);
      // Reading history must not jump to the latest message on keyboard open.
      await page.evaluate(() => { document.querySelector('#message-scroll').scrollTop = 120; });
      await field.fill(longDraft);
      assert.ok(Math.abs((await geometry()).scrollTop-120)<2);
      await field.fill('键盘切换时保留的草稿');
      await page.evaluate(() => window.setKeyboardViewport({height:420, offsetTop:170}));
      assert.ok(Math.abs((await geometry()).scrollTop - 120) < 2, 'older reading position retained');
      // Ignore transient zero sizes during PWA suspension, then recover on
      // pageshow even when the browser supplies no viewport resize event.
      await page.evaluate(() => window.setKeyboardViewport({height:0, offsetTop:0}));
      fits(await geometry(), 420, 170);
      await page.evaluate(() => window.setKeyboardViewport({height:844, offsetTop:0}, 'pageshow'));
      fits(await geometry(), 844);
      assert.equal(await page.locator('#message-input').inputValue(), '键盘切换时保留的草稿');
      // Pinch zoom remains user controlled, with no forced shrink/reposition.
      await page.evaluate(() => window.setKeyboardViewport({height:422, offsetTop:100, scale:2}));
      fits(await geometry(), 844);
      await page.evaluate(() => window.setKeyboardViewport({height:844, offsetTop:0, scale:1}));
      // Dialogs and navigation still work after keyboard open/close cycles.
      await chooseChatTool(page,'[data-open-appearance]');
      await page.getByRole('button', {name:'关闭外观设置'}).click();
      await page.locator('#chat-back').click();
      await page.locator('#conversation-list .conversation-item').first().click();
      fits(await geometry(), 844);
      assert.equal(await page.locator('#message-input').inputValue(), '键盘切换时保留的草稿');
      // The previous screen may be exposed only as an inert preview. A
      // cancelled gesture must not navigate, lose the draft or keep it visible.
      await page.evaluate(()=>Promise.all(document.querySelector('#page-chat').getAnimations().map(a=>a.finished)));
      const edge=(distance,end='touchend')=>page.evaluate(({distance,end})=>{
        const target=document.querySelector('#message-scroll');
        function send(type,x){
          const e=new Event(type,{cancelable:true,bubbles:true});
          const p={identifier:1,clientX:x,clientY:265};
          Object.assign(e,{touches:type===end?[]:[p],changedTouches:[p]});
          target.dispatchEvent(e);
        }
        send('touchstart',12);send('touchmove',12+distance);
        const visible=document.querySelector('#page-list').matches('[data-feel-under][inert]:not([hidden])');
        send(end,12+distance);
        return visible;
      },{distance,end});
      assert.ok(await edge(210,'touchcancel'));
      assert.equal(await page.locator('[data-feel-under]').count(),0);
      assert.ok(await edge(25));
      await page.locator('[data-feel-drag]').waitFor({state:'detached'});
      assert.ok(await page.locator('#page-chat').isVisible());
      assert.ok(await edge(210));
      await page.waitForFunction(()=>document.querySelector('#app-shell').dataset.page==='list');
      assert.equal(await page.locator('[data-feel-under],#page-list[inert]').count(),0);
      await page.locator('#conversation-list .conversation-item').first().click();
      assert.equal(await field.inputValue(),'键盘切换时保留的草稿');
      await page.emulateMedia({reducedMotion:'reduce'});
      await page.waitForFunction(()=>matchMedia('(prefers-reduced-motion: reduce)').matches&&
        !document.querySelector('#page-chat').getAnimations().length);
      assert.equal(await edge(220),false);
      assert.ok(await page.locator('#page-list').isVisible());
      await page.locator('#conversation-list .conversation-item').first().click();
      await page.emulateMedia({reducedMotion:'no-preference'});
      // The desktop card must retain its normal margins and full height.
      await page.setViewportSize({width:1440,height:960});
      g = await geometry();
      assert.ok(Math.abs(g.shell.top - 26) < 1);
      assert.ok(Math.abs(g.shell.height - 908) < 1);

      // A native modal must fit the panned viewport, and long forms must scroll
      // inside the top layer so their actions remain usable above the keyboard.
      await page.setViewportSize({width:390,height:844});
      await page.goto(origin + '/design-preview/?page=profile');
      await page.locator('[data-open-mcp]').click();
      await page.locator('#mcp-name').fill('键盘区域测试');
      await page.locator('#mcp-url').fill('https://fixture.example/mcp');
      await page.evaluate(() => window.setKeyboardViewport({height:310, offsetTop:132}));
      await page.evaluate(() => window.setKeyboardViewport({offsetTop:210}, 'scroll'));
      const mcp = page.locator('#mcp-dialog');
      const bounds = await mcp.boundingBox();
      assert.ok(bounds.y >= 210 && bounds.y + bounds.height <= 520, 'modal fits above the panned keyboard');
      assert.ok(await mcp.evaluate(el => el.scrollHeight > el.clientHeight), 'the longer form scrolls inside the modal');
      const save = page.locator('#mcp-save');
      await save.scrollIntoViewIfNeeded();
      const action = await save.boundingBox();
      assert.ok(action.y >= bounds.y && action.y + action.height <= bounds.y + bounds.height, 'the full save action is reachable');
      await save.click();
      await page.getByText('配置已保存在本机，待后端接入后生效。', {exact:true}).waitFor();
      await page.keyboard.press('Escape');
      await mcp.waitFor({state:'hidden'});
      assert.deepEqual(errors, []);
      await context.close();
    } finally {
      await browser?.close();
      await new Promise(resolve => server.close(resolve));
    }
  });
}

for (const [name,engine] of Object.entries({chromium,webkit})) {
  test(`${name}: desktop icons keep their labels still and distinguish touch from keyboard return`, {timeout:30000}, async () => {
    const server = createPreview({fixture:false});
    await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
    const origin = 'http://127.0.0.1:' + server.address().port;
    let browser;
    try {
      browser = await engine.launch(engine === chromium && process.env.TEST_CHROME ? {executablePath:process.env.TEST_CHROME} : {});
      const page = await browser.newPage({viewport:{width:390,height:844}, isMobile:true, hasTouch:true, serviceWorkers:'block'});
      await page.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
      await page.goto(origin + '/design-preview/');
      await page.locator('#rd-theme-toggle').tap();
      await page.locator('[aria-label=第二页]').tap();
      const room = page.locator('#private-room');
      const launch = page.locator('[data-relic-action=airoom]');
      const icon = launch.locator('.rd-icon-well');
      const label = launch.locator('.rd-relic-label');
      await launch.tap();
      await page.locator('#pr-close').tap();
      await room.waitFor({state:'hidden'});
      assert.ok(await launch.evaluate(el => el === document.activeElement && getComputedStyle(el).outlineStyle === 'none'));
      assert.ok(await icon.evaluate(el => {
        const style = getComputedStyle(el);
        return style.outlineStyle === 'none' && style.animationName === 'rd-icon-return';
      }), 'touch return plays an icon-only spring without leaving a focus ring');
      const position = await label.boundingBox();
      await icon.evaluate(el => Promise.all(el.getAnimations().map(a => a.finished)));
      assert.deepEqual(await label.boundingBox(), position);
      await launch.press('Enter');
      await room.waitFor();
      await page.keyboard.press('Escape');
      await room.waitFor({state:'hidden'});
      assert.ok(await launch.evaluate(el => el === document.activeElement && getComputedStyle(el).outlineStyle === 'none'));
      assert.ok(await icon.evaluate(el => getComputedStyle(el).outlineStyle === 'solid' && parseFloat(getComputedStyle(el).borderRadius) > 0));
      await launch.hover();
      await page.mouse.down();
      await page.waitForFunction(() => {
        const well = document.querySelector('[data-relic-action=airoom] .rd-icon-well');
        return well.getBoundingClientRect().width < well.offsetWidth * 0.97;
      });
      assert.deepEqual(await label.boundingBox(), position);
      await page.mouse.up();
      await room.waitFor();
      await page.emulateMedia({reducedMotion:'reduce'});
      await page.locator('#pr-close').tap();
      await room.waitFor({state:'hidden'});
      assert.ok(await icon.evaluate(el => getComputedStyle(el).animationName === 'none' && getComputedStyle(el).transform === 'none'));
    } finally {
      await browser?.close();
      await new Promise(resolve => server.close(resolve));
    }
  });

  test(`${name}: compact chat actions, keyboard focus and existing mode preference`, {timeout:60000}, async () => {
    const server = createPreview({fixture:false});
    await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
    const origin = 'http://127.0.0.1:' + server.address().port;
    let browser;
    try {
      browser = await engine.launch({headless:true, ...(engine === chromium ? {
        args:['--no-sandbox'], ...(process.env.TEST_CHROME ? {executablePath:process.env.TEST_CHROME} : {})
      } : {})});
      const context = await browser.newContext({viewport:{width:320,height:520}, isMobile:true, hasTouch:true, serviceWorkers:'block'});
      await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
      const page = await context.newPage(), errors = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.goto(origin + '/design-preview/?page=chat');
      await page.evaluate(() => window.GuitingAppearance.ready);
      const more = page.locator('#messages .message-more').last();
      const menu = page.locator('#message-options-dialog'), tools = page.locator('#chat-tools-dialog');
      const input = page.locator('#message-input');
      const mode = () => page.locator('html').getAttribute('data-home-mode');
      assert.equal(await mode(),'cozy');
      assert.equal(await page.locator('#messages .message-usage:visible').count(),0);
      assert.equal(await page.locator('#messages .message-actions button').count(),7);
      assert.equal(await page.locator('.composer-line button:visible').count(),3);
      await input.fill('保留这条草稿');
      async function checkPanel(panel) {
        assert.ok(await panel.evaluate(el => {
          const r=el.getBoundingClientRect();
          return el.scrollWidth<=el.clientWidth+1 && r.x>=-1 && r.right<=innerWidth+1 && r.top>=-1 && r.bottom<=innerHeight+1;
        }), 'panel stays within the viewport without horizontal scrolling');
        assert.ok(await panel.locator('button:visible,summary:visible').evaluateAll(buttons => buttons.every(button => {
          const r=button.getBoundingClientRect();
          return r.height>=44 && r.width>=44;
        })), 'dialog touch targets');
      }
      for (const width of [320,350,390,1440]) {
        await page.setViewportSize({width,height:width===320?520:844});
        assert.ok(await page.locator('#message-scroll').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
        assert.ok(await page.locator('.message-more,.composer-line button:visible').evaluateAll(buttons=>buttons.every(button=>{
          const r=button.getBoundingClientRect();
          return r.height>=44 && r.width>=44;
        })));
        await more.click();
        assert.equal(await page.locator('#message-details').evaluate(el=>el.open),false);
        await page.locator('#message-details summary').click();
        await page.locator('#message-details-content').scrollIntoViewIfNeeded();
        assert.match(await page.locator('#message-details-content').innerText(),/示例 · 未调用模型/);
        await checkPanel(menu);
        await page.keyboard.press('Escape');
        await menu.waitFor({state:'hidden'});
        assert.ok(await more.evaluate(el=>el===document.activeElement));
        await page.locator('#chat-tools-button').click();
        await checkPanel(tools);
        assert.ok(await page.locator('#mcp-chat-button').isDisabled());
        assert.ok(await page.locator('#chat-tools-refresh').isHidden());
        await page.mouse.click(2,2);
        await tools.waitFor({state:'hidden'});
        assert.ok(await page.locator('#chat-tools-button').evaluate(el=>el===document.activeElement));
        assert.equal(await input.inputValue(),'保留这条草稿');
      }
      // A nested edit returns directly to the selected message, even in WebKit.
      const edit = page.locator('#messages .human .message-more').last();
      await edit.focus(); await page.keyboard.press('Enter');
      await menu.getByRole('button',{name:'编辑'}).click();
      assert.equal(await page.locator('dialog[open]').count(),1);
      await page.locator('#message-action-cancel').click();
      assert.ok(await edit.evaluate(el=>el===document.activeElement));
      assert.equal(await input.inputValue(),'保留这条草稿');
      for (const [value,expected] of [['{"version":1,"cozy":false}','technical'],['bad json','cozy']]) {
        await page.evaluate(pref=>localStorage.setItem('guiting_home_preferences_v1',pref),value);
        await page.reload();
        assert.equal(await mode(),expected);
        assert.equal(await page.locator('#messages .message-usage').first().isVisible(),expected==='technical');
        assert.equal(await page.evaluate(()=>localStorage.getItem('guiting_home_preferences_v1')),value);
      }
      // A tap on the close button can cause WebKit to restore :focus-visible.
      // The visible keyboard cue must survive on the same touchscreen device.
      await page.setViewportSize({width:390,height:844});
      await page.evaluate(() => {
        localStorage.setItem('guiting_relic_desktop_theme','clean');
        localStorage.setItem('guiting_design_preview_v2',JSON.stringify({material:'glass'}));
      });
      await page.reload();
      await page.evaluate(() => window.GuitingAppearance.ready);
      assert.equal(await page.locator('html').getAttribute('data-material'),'glass');
      const ink = await page.locator('#messages .bubble').first().evaluate(el=>getComputedStyle(el).color);
      for (const selector of ['.message-timestamp','.message-more svg']) {
        assert.ok(await page.locator('#messages '+selector).evaluateAll((items,ink)=>
          items.length>0 && items.every(el=>getComputedStyle(el).color===ink),ink),
          'Clean uses the message text color for '+selector);
      }
      const send = page.locator('#send-button');
      for (const draft of ['测试草稿','']) {
        await input.fill(draft);
        assert.equal(await send.isDisabled(),!draft);
        assert.ok(await send.evaluate((button,ink)=>{
          const arrow = button.querySelector('svg'), plus = document.querySelector('#add-image svg');
          const a = arrow.getBoundingClientRect(), b = plus.getBoundingClientRect();
          const style = getComputedStyle(arrow);
          return style.stroke===ink && style.strokeWidth===getComputedStyle(plus).strokeWidth &&
            a.width===b.width && a.height===b.height && a.top===b.top &&
            Number(getComputedStyle(button).opacity)>=.7;
        },ink),'glass send arrow matches the plus icon and stays legible with or without a draft');
      }
      const glass = page.locator('#page-chat :is(.bubble,.input-shell,.glass-control,.send-button)');
      assert.ok(await glass.evaluateAll(nodes => nodes.length >= 12 && nodes.every(el => {
        const style = getComputedStyle(el);
        return style.borderTopColor === 'rgba(0, 0, 0, 0)' && style.borderTopWidth === '1px';
      })), 'glass keeps its geometry without a dark stroke');
      for (const [button, sheet] of [[more,menu],[page.locator('#chat-tools-button'),tools]]) {
        await button.tap();
        await sheet.locator('[data-close-dialog]').tap();
        await sheet.waitFor({state:'hidden'});
        assert.ok(await button.evaluate(el => {
          const style = getComputedStyle(el);
          return el === document.activeElement && style.outlineStyle === 'none' &&
            style.backgroundColor === 'rgba(0, 0, 0, 0)' && style.backgroundImage === 'none';
        }), 'touch return keeps focus without a box');
        await button.press('Enter');
        await sheet.waitFor({state:'visible'});
        await page.keyboard.press('Escape');
        await sheet.waitFor({state:'hidden'});
        assert.ok(await button.evaluate(el => el === document.activeElement &&
          getComputedStyle(el).backgroundImage.includes('radial-gradient')), 'keyboard focus cue restored');
      }
      assert.deepEqual(errors,[]);
      await context.close();
    } finally {
      await browser?.close();
      await new Promise(resolve => server.close(resolve));
    }
  });
}

for(const engine of [chromium,webkit])test('Committed search survives IME composition / '+engine.name(),{timeout:30000},async t=>{
  const server=createPreview({fixture:false});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  let browser;
  t.after(async()=>{await browser?.close();server.closeAllConnections();server.close();});
  const origin='http://127.0.0.1:'+server.address().port;
  browser=await engine.launch();
  const page=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true,serviceWorkers:'block'});
  await page.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
  await page.goto(origin+'/design-preview/?page=list');
  const values=await page.evaluate(()=>{
    const field=document.querySelector('#conversation-search'),list=document.querySelector('#conversation-list');
    const input=(value,isComposing=false)=>{
      field.value=value;
      field.dispatchEvent(new InputEvent('input',{bubbles:true,isComposing}));
    };
    const titles=()=>[...list.querySelectorAll('.conversation-item strong')].map(n=>n.textContent);
    const results=[];
    input('周末');results.push(titles());
    const row=list.firstElementChild;
    field.dispatchEvent(new CompositionEvent('compositionstart'));
    input('hua',true);input('huad');
    results.push([field.value,GuitingFeel.searchValue(field),row===list.firstElementChild]);
    input('花店',true);field.dispatchEvent(new CompositionEvent('compositionend',{data:'花店'}));
    results.push(titles());
    const committed=list.firstElementChild;
    input('花店');results.push(committed===list.firstElementChild);
    field.dispatchEvent(new CompositionEvent('compositionstart'));
    input('kou',true);input('花店',true);field.dispatchEvent(new CompositionEvent('compositionend'));
    results.push(committed===list.firstElementChild);
    // Some keyboards provide only the InputEvent flag, without compositionstart.
    input('kou',true);results.push(committed===list.firstElementChild);
    input('口袋');results.push(titles());
    field.dispatchEvent(new CompositionEvent('compositionstart'));input('zhou',true);
    document.querySelector('#search-cancel').click();
    results.push([GuitingFeel.searchValue(field),titles().length>1]);
    input('周末');results.push(titles());
    return results;
  });
  assert.deepEqual(values,[['周末的小计划'],['huad','周末',true],['写给彼此的小事'],true,true,true,
    ['口袋里的小确幸'],['',true],['周末的小计划']]);
});
