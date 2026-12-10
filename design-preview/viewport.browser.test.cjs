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
      // Reading history must not jump to the latest message on keyboard open.
      await page.evaluate(() => { document.querySelector('#message-scroll').scrollTop = 120; });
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
      await page.getByRole('button', {name:'调整聊天外观'}).click();
      await page.getByRole('button', {name:'关闭外观设置'}).click();
      await page.locator('#chat-back').click();
      await page.locator('#conversation-list .conversation-item').first().click();
      fits(await geometry(), 844);
      assert.equal(await page.locator('#message-input').inputValue(), '键盘切换时保留的草稿');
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
