const {chooseChatTool} = require('./chat-controls.browser.cjs');
const {test} = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const {chromium,webkit} = require('playwright');

// Exercise the actual isolated page, browser image/font decoders and IndexedDB.
for(const engine of [chromium,webkit])test(`appearance uploads, persistence, recovery and mobile layout in ${engine.name()}`, {timeout:120000}, async () => {
  const allowed = new Set(['memory-evidence.js','memory-confirm-review.js','mcp-chat.js','mcp-chat.css','session-context.js','session-context.css','home-data.js','home-features.js','home-features.css','login-store.js','message-markdown.js','message-markdown.css','vendor/markdown-it-15.0.2.min.js','index.html','preview.js','preview.css','appearance.js','appearance.css','live-chat.css','live-chat.js','chat-client.js','chat-store.js','workspace-settings.js','settings-data.js','usage-data.js','account-usage.js','runtime-config.js','api-client.js','provider-settings.js','pwa.js','pwa.css','manifest.webmanifest','icons/bunny-apple-20261004.png','icons/bunny-192-20261004.png','icons/bunny-512-20261004.png','icons/bunny-favicon-20261004.png']);
  allowed.add('branch-map.js');allowed.add('branch-map.css');
  allowed.add('blackbox.js');allowed.add('blackbox.css');
  allowed.add('handoff.js');allowed.add('handoff.css');
  for (const asset of ['core-settings.js','core-settings.css','skill-zip.js','listening.js','listening.css','shared-pages.js','shared-pages.css'])
    allowed.add(asset);
  allowed.add('keepsake-data.js');allowed.add('keepsakes.js');allowed.add('keepsakes.css');allowed.add('bubbles.js');allowed.add('bubbles.css');
  allowed.add('worldbook.js');allowed.add('worldbook.css');allowed.add('nest.js');allowed.add('nest.css');allowed.add('interaction-mode.js');allowed.add('interaction-mode.css');allowed.add('mirror.js');allowed.add('mirror.css');
  allowed.add('watch.js');allowed.add('watch.css');
  allowed.add('journal.js');allowed.add('journal.css');
  allowed.add('native-feel.js');allowed.add('native-feel.css');
  allowed.add('circle.js');allowed.add('circle.css');
  allowed.add('moment.js');allowed.add('moment.css');
  allowed.add('elevenlabs.js');allowed.add('voice-reply.js');allowed.add('voice-space.js');allowed.add('elevenlabs.css');
  allowed.add('voice-translate.js');allowed.add('web-call.js');allowed.add('call-scene.js');allowed.add('records.js');allowed.add('records.css');allowed.add('web-call.css');allowed.add('call-audio.js');
  allowed.add('private-room.js');allowed.add('private-room.css');
  allowed.add('portable.css');allowed.add('portable-data.js');allowed.add('portable.js');
  allowed.add('privacy.js');allowed.add('privacy-core.js');allowed.add('privacy.css');allowed.add('notification-policy.js');
  allowed.add('public-process.js');allowed.add('public-process.css');
  allowed.add('inner-trace.js');allowed.add('inner-trace.css');
  allowed.add('stickers.js');allowed.add('stickers.css');
  allowed.add('usage-ledger-data.js');allowed.add('usage-ledger.js');allowed.add('usage-ledger.css');
  allowed.add('message-rewrite.js');allowed.add('voice-question.js');
  allowed.add('continuation-editor.js');allowed.add('continuation-links.js');allowed.add('continuation-outcomes.js');allowed.add('continuation-history.js');allowed.add('continuation-search.js');allowed.add('context-copy.js');allowed.add('context-stages.js');allowed.add('continuous-chat.js');
  for (const resource of [
    'tokens.css', 'layout-shell.css', 'relic-desktop.css', 'relic-desktop.js',
    'relic-assets/01_clock_wall_round.png', 'relic-assets/02_will_clock_ivory.png', 'relic-assets/04_star_spark_ivory.png', 'relic-assets/05_intertwined_antlers_s.png',
    'relic-assets/09_raven.png', 'relic-assets/10_moth.png', 'relic-assets/11_oval_lamb_frame.png', 'relic-assets/12_oval_skull_frame.png',
    'relic-assets/13_heart_padlock.png', 'relic-assets/15_single_antler.png', 'relic-assets/18_human_tree_card.png', 'relic-assets/24_this_is_my_design_text.png',
    'relic-assets/26_satin_bow_heart.png', 'relic-assets/34_moth_eye_heart.png', 'relic-assets/35_skull_tile_fragment.png', 'relic-assets/37_bat_book_page.png',
    'relic-assets/38_glasses_ivory.png', 'relic-assets/44_butterflies_cluster.png', 'relic-assets/45_full_moon.png', 'relic-assets/dock4_antique_keyhole.png',
    'relic-assets/hero_chapel_medallion_hd.png', 'relic-assets/hero_dried_roses.png', 'relic-assets/widget_hero_study_desk.jpg', 'relic-assets/widget_music_plate.jpg',
    'relic-assets/icon_01_favorites.png', 'relic-assets/icon_02_relationship.png', 'relic-assets/icon_03_moment.png', 'relic-assets/icon_04_shared.png', 'relic-assets/icon_05_model.png', 'relic-assets/icon_06_voice.png', 'relic-assets/icon_07_memory.png', 'relic-assets/icon_08_memory_store.png', 'relic-assets/icon_09_mcp.png', 'relic-assets/icon_10_worldbook.png', 'relic-assets/icon_11_appearance.png', 'relic-assets/icon_12_privacy.png', 'relic-assets/icon_13_export.png', 'relic-assets/icon_14_install.png', 'relic-assets/private_hero_clean.jpg',
    'relic-assets/mirror_locket.png', 'relic-assets/moment_me_wings.jpg', 'relic-assets/moment_ai_statue.png', 'relic-assets/moment_xinchao_hands.jpg',
    'relic-assets/avatar_frame_angel.png', 'relic-assets/avatar_frame_bow_paw.png'
  ]) allowed.add(resource);
  const types = {'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.webmanifest':'application/manifest+json','.png':'image/png','.jpg':'image/jpeg'};
  const server = http.createServer((req,res) => {
    const name = new URL(req.url,'http://local.test').pathname.slice(1) || 'index.html';
    if (!allowed.has(name)) { res.writeHead(404); res.end(); return; }
    res.setHeader('Content-Type',types[path.extname(name)]); res.end(fs.readFileSync(path.join(__dirname,['runtime-config.js','api-client.js','provider-settings.js','voice-question.js'].includes(name)?'..':'',name)));
  });
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
  let browser;
  try {
    browser = await engine.launch({headless:true,...(engine===chromium&&process.env.TEST_CHROME ? {executablePath:process.env.TEST_CHROME} : {}),...(engine===chromium?{args:['--no-sandbox']}:{})});
    const context = await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'});
    const page = await context.newPage(), errors = [], requests = [];
    page.on('pageerror',error => errors.push(error.message));
    page.on('console',message => { if (message.type() === 'error') errors.push(message.text()); });
    page.on('request',request => requests.push(request.url()));
    const base = `http://127.0.0.1:${server.address().port}`;
    await page.goto(base+'?page=chat');
    await page.evaluate(() => window.GuitingAppearance.ready);
    assert.equal(await page.locator('#messages .message').count(),7);
    await page.evaluate(() => localStorage.setItem('guiting_design_preview_v2',JSON.stringify({palette:'milk',material:'glass',pattern:'plain',fontSize:18,avatars:false})));
    await page.reload(); await page.evaluate(() => window.GuitingAppearance.ready);
    assert.equal(await page.locator('html').getAttribute('data-palette'),'milk','legacy choices migrate');
    assert.equal(await page.locator('#text-size').inputValue(),'18');
    await chooseChatTool(page,'[data-open-appearance]');
    async function tab(name) { await page.getByRole('tab',{name,exact:true}).click(); }
    async function settled() { await page.waitForFunction(() => !document.querySelector('#appearance-controls').disabled && !['正在保存…','正在处理，请稍候…'].includes(document.querySelector('#appearance-feedback').textContent)); }
    async function upload(key,name,mimeType,buffer) { await page.locator(`#${key}-upload`).setInputFiles({name,mimeType,buffer}); await settled(); }
    async function stored() {
      return page.evaluate(() => new Promise((resolve,reject) => {
        const request=indexedDB.open('guiting_design_appearance',1);
        request.onsuccess=() => { const db=request.result,read=db.transaction('settings').objectStore('settings').get('appearance'); read.onsuccess=() => { const record=read.result; db.close(); resolve({prefs:record.prefs,assets:Object.fromEntries(Object.entries(record.assets).map(([key,value]) => [key,value ? {name:value.name,size:value.blob?.size??value.bytes.byteLength,type:value.blob?.type??value.type}:null]))}); }; read.onerror=reject; };
        request.onerror=reject;
      }));
    }
    // PNGs are browser-generated test fixtures, never shipped as product assets.
    async function png(width,height,color) {
      const data=await page.evaluate(({width,height,color}) => { const canvas=document.createElement('canvas');canvas.width=width;canvas.height=height;const ctx=canvas.getContext('2d');ctx.fillStyle=color;ctx.fillRect(0,0,width,height);return canvas.toDataURL('image/png').split(',')[1]; },{width,height,color});
      return Buffer.from(data,'base64');
    }
    const human=await png(400,800,'#ebc6d7'), ai=await png(900,450,'#d5deee'), wall=await png(2300,1600,'#eadce4');
    const checkAvatars=async(mine,theirs)=>{
      for(const [role,on] of [['human',mine],['ai',theirs]]){
        const button=page.locator('#'+role+'-avatar-switch');
        assert.equal(await button.getAttribute('aria-checked'),String(on));
        assert.equal(await button.textContent(),on?'聊天中已显示':'聊天中已隐藏');
        assert.equal(await page.locator('#appearance-preview [data-avatar-role="'+role+'"]').isVisible(),on);
        assert.equal(await page.locator('.message.'+role+' .message-avatar').first().evaluate(el=>getComputedStyle(el).display!=='none'),on);
      }
      assert.equal(await page.locator('#avatar-switch').getAttribute('aria-checked'),String(mine||theirs));
      assert.equal(await page.locator('#avatar-switch').textContent(),mine!==theirs?'部分显示':mine?'均已显示':'均已隐藏');
    };
    await page.locator('[data-appearance-theme=clean]').click();
    assert.equal(await page.locator('#rd-theme-toggle').textContent(),'Clean');
    assert.equal(await page.locator('[data-appearance-theme=clean]').getAttribute('aria-pressed'),'true');
    assert.equal(await page.locator('html').getAttribute('data-relic-theme'),'clean');
    assert.equal(await page.locator('#appearance-preview .sample-bubble').first().evaluate(el=>getComputedStyle(el).fontSize),'18px');
    const buttonStyle=el=>{
      const s=getComputedStyle(el);
      return [s.backgroundColor,s.color,s.borderRadius,s.borderWidth,s.fontSize,s.height,s.boxShadow];
    };
    const plainStyle=await page.locator('button[data-pattern="plain"][aria-pressed="true"]').evaluate(buttonStyle);
    await tab('头像');
    const frameButtons=page.locator('.avatar-frame-picker button');
    const setFrame=async(target,role,frame)=>{
      await target.locator(`button[data-avatar-frame-role="${role}"][data-avatar-frame="${frame}"]`).click();
      await target.waitForFunction(()=>document.querySelector('#appearance-feedback').textContent==='已保存在当前设备');
    };
    const checkFrames=async(mine,theirs)=>{
      assert.deepEqual(await page.locator('.avatar-frame-picker [aria-pressed="true"]').evaluateAll(
        rows=>rows.map(el=>el.dataset.avatarFrame)),[mine,theirs]);
      for(const [role,expected] of [['human',mine],['ai',theirs]]){
        const av=page.locator(`[data-avatar-role="${role}"]`);
        assert.ok(await av.count()>=5);
        assert.ok(await av.evaluateAll((rows,frame)=>rows.every(el=>el.dataset.avatarFrame===frame),expected));
      }
    };
    await checkFrames('none','none');
    assert.equal(await frameButtons.count(),6);
    for(const name of ['我的头像框','晏川的头像框']){
      const group=page.getByRole('group',{name,exact:true});
      assert.deepEqual(await group.getByRole('button').allTextContents(),['无框','银翼','爪印']);
    }
    await frameButtons.locator('img').evaluateAll(rows=>Promise.all(rows.map(el=>el.decode())));
    await setFrame(page,'human','angel');
    await setFrame(page,'ai','bow-paw');
    await checkAvatars(false,false);
    await upload('human','my-avatar.png','image/png',human);
    await checkAvatars(true,false);
    await upload('ai','ouo-avatar.png','image/png',ai);
    await checkAvatars(true,true);
    await checkFrames('angel','bow-paw');
    for(const [role,asset,ratio] of [['human','angel',1.5],['ai','bow_paw',1.4]]){
      for(const surface of ['.message-avatar','.custom-avatar-preview','.sample-avatar',...(role==='human'?['.profile-avatar']:[])]){
        const avatar=page.locator(surface+'[data-avatar-role="'+role+'"]').first();
        const frame=await avatar.evaluate(el=>{
          const css=getComputedStyle(el,'::after');
          return [css.backgroundImage,css.pointerEvents,getComputedStyle(el).overflow,parseFloat(css.width)/el.clientWidth];
        });
        assert.ok(frame[0].includes('avatar_frame_'+asset+'.png'));
        assert.deepEqual(frame.slice(1,3),['none','visible']);
        if(Number.isFinite(frame[3]))assert.ok(Math.abs(frame[3]-ratio)<0.01);
      }
    }
    const avatarButtons=page.locator('#appearance-avatars button[role="switch"]');
    assert.equal(await avatarButtons.count(),3);
    for(const button of await avatarButtons.all())assert.deepEqual(await button.evaluate(buttonStyle),plainStyle);
    await page.locator('#human-avatar-switch').click();await settled();
    await checkAvatars(false,true);
    assert.equal(await page.locator('#avatar-summary').textContent(),'只显示晏川的头像');
    assert.equal(await page.locator('#appearance-preview .sample-avatar .custom-avatar').count(),2);
    assert.equal(await page.locator('.profile-avatar').first().evaluate(el=>el.hidden),false);
    await page.locator('#avatar-switch').click();await settled();await checkAvatars(false,false);
    await page.locator('#avatar-switch').click();await settled();await checkAvatars(true,true);
    assert.equal(await page.locator('.message.human .custom-avatar').count(),3,await page.locator('#appearance-feedback').textContent());
    assert.equal(await page.locator('.message.ai .custom-avatar').count(),4);
    assert.equal(await page.locator('.profile-avatar .custom-avatar').count(),1);
    assert.equal(await page.locator('html').getAttribute('data-avatars'),'on');
    const dimensions=await page.locator('.message.human .custom-avatar').first().evaluate(async image => { await image.decode();return [image.naturalWidth,image.naturalHeight]; });
    assert.deepEqual(dimensions,[512,512]);
    // Retain one real legacy Blob record while editing different appearance fields.
    if(engine===chromium)await page.evaluate(()=>new Promise((resolve,reject)=>{
      const open=indexedDB.open('guiting_design_appearance',1);open.onerror=reject;open.onsuccess=()=>{
        const db=open.result,tx=db.transaction('settings','readwrite'),store=tx.objectStore('settings'),read=store.get('appearance');
        read.onsuccess=()=>{const record=read.result,a=record.assets.human;record.assets.human={name:a.name,blob:new Blob([a.bytes],{type:a.type})};store.put(record,'appearance');};
        tx.oncomplete=()=>{db.close();resolve();};tx.onabort=reject;
      };
    }));
    const avatarUrls=await page.locator('.message .custom-avatar').evaluateAll(images=>images.map(image=>image.src));
    const assertAvatars=async()=>{
      assert.deepEqual(await page.locator('.message .custom-avatar').evaluateAll(images=>images.map(image=>image.src)),avatarUrls,'wallpaper changes must not revoke or replace avatar URLs');
      await page.locator('.message .custom-avatar').evaluateAll(images=>Promise.all(images.map(image=>image.decode())));
    };
    await tab('壁纸'); await upload('wallpaper','my-wallpaper.png','image/png',wall);await assertAvatars();
    await upload('wallpaper','replacement-wallpaper.png','image/png',human);await assertAvatars();
    await page.locator('[data-remove="wallpaper"]').click();await settled();await assertAvatars();
    await upload('wallpaper','my-wallpaper.png','image/png',wall);await assertAvatars();
    fs.mkdirSync(path.join(__dirname,'../test-artifacts'),{recursive:true});
    await page.getByRole('button',{name:'关闭外观设置'}).click();
    await page.screenshot({path:path.join(__dirname,`../test-artifacts/home-appearance-independent-${engine.name()}.png`)});
    await chooseChatTool(page,'[data-open-appearance]');await tab('壁纸');
    const wallpaperUrl=await page.locator('html').evaluate(element=>element.style.getPropertyValue('--custom-wallpaper'));
    await tab('头像');await upload('human','my-avatar.png','image/png',human);
    assert.equal(await page.locator('html').evaluate(element=>element.style.getPropertyValue('--custom-wallpaper')),wallpaperUrl,'avatar changes must not replace or revoke the wallpaper URL');
    await tab('壁纸');
    await page.locator('#wallpaper-fit').selectOption('contain');await settled();
    for (let i=0;i<3;i++) await page.locator('#wallpaper-opacity').press('ArrowRight');await settled();
    for (let i=0;i<5;i++) await page.locator('#wallpaper-blur').press('ArrowRight');await settled();
    assert.equal(await page.locator('html').getAttribute('data-wallpaper'),'custom');
    assert.equal(await page.locator('#wallpaper-layer').evaluate(element => getComputedStyle(element).filter),'blur(5px)');
    assert.equal(await page.locator('#appearance-preview .wallpaper-layer').evaluate(el=>getComputedStyle(el).filter),'blur(5px)');
    await tab('字体');
    await page.getByRole('tab',{name:'字体',exact:true}).press('ArrowRight');
    assert.equal(await page.getByRole('tab',{name:'头像',exact:true}).getAttribute('aria-selected'),'true');
    await tab('字体');
    const fontPath=process.env.TEST_FONT || '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf';
    assert.ok(fs.existsSync(fontPath),'browser test requires a real TrueType fixture');
    await upload('font','my-font.ttf','font/ttf',fs.readFileSync(fontPath));
    await page.locator('#text-size').press('ArrowRight');await settled();
    assert.equal(await page.locator('#font-family').inputValue(),'custom');
    assert.equal(await page.evaluate(() => document.fonts.check('16px GuitingUploaded','Always')),true);
    const expected=await stored();
    if(engine===chromium)assert.equal(expected.assets.human.type,'image/webp');else assert.ok(['image/webp','image/png'].includes(expected.assets.human.type));
    await upload('font','broken.woff2','font/woff2',Buffer.from('not a font'));
    assert.match(await page.locator('#appearance-feedback').innerText(),/不是有效/);
    assert.deepEqual(await stored(),expected,'invalid font preserves all saved assets');
    await tab('头像');await upload('human','broken.png','image/png',Buffer.from('not an image'));
    assert.match(await page.locator('#appearance-feedback').innerText(),/有效/);
    assert.deepEqual(await stored(),expected,'invalid image preserves previous avatar');
    await upload('ai','large.png','image/png',Buffer.alloc(12*1024*1024+1));
    assert.match(await page.locator('#appearance-feedback').innerText(),/12 MB/);
    assert.deepEqual(await stored(),expected,'oversized upload never replaces the original');
    // Simulate unavailable storage; show an actionable error without applying the new asset.
    await page.evaluate(() => { window.originalTransaction=IDBDatabase.prototype.transaction; IDBDatabase.prototype.transaction=function(...args){if(args[1]==='readwrite')throw new DOMException('quota','QuotaExceededError');return window.originalTransaction.apply(this,args);}; });
    await upload('human','replacement.png','image/png',ai);
    assert.match(await page.locator('#appearance-feedback').innerText(),/保存失败/);
    await page.evaluate(() => { IDBDatabase.prototype.transaction=window.originalTransaction;delete window.originalTransaction; });
    assert.deepEqual(await stored(),expected,'failed save keeps previous record');
    await page.reload(); await page.evaluate(() => window.GuitingAppearance.ready);
    assert.deepEqual(await stored(),expected);
    assert.equal(await page.locator('#font-family').inputValue(),'custom');
    assert.equal(await page.locator('#text-size').inputValue(),'19');
    assert.equal(await page.locator('.message.human .custom-avatar').count(),3);
    assert.equal(await page.locator('html').getAttribute('data-wallpaper'),'custom');
    assert.equal(await page.evaluate(() => document.fonts.check('16px GuitingUploaded','Always')),true);
    // Settings apply to dynamically created rows and preserve the chat's current draft.
    await page.locator('#message-input').fill('保留这一封草稿');
    await chooseChatTool(page,'[data-open-appearance]');await tab('字体');
    await page.locator('#font-family').selectOption('serif');await settled();
    await page.getByRole('button',{name:'关闭外观设置'}).click();
    assert.equal(await page.locator('#message-input').inputValue(),'保留这一封草稿');
    await page.locator('#message-input').fill('<img src=x onerror=alert(1)>');
    await page.getByRole('button',{name:'发送示例消息'}).click();
    assert.equal(await page.locator('.message.human .custom-avatar').count(),4);
    await checkFrames('angel','bow-paw');
    assert.equal(await page.locator('.message .bubble img').count(),0);
    const other=await context.newPage();await other.goto(base+'?page=profile');await other.evaluate(() => window.GuitingAppearance.ready);
    await chooseChatTool(page,'[data-open-appearance]');await tab('风格');
    assert.equal(await other.locator('html').getAttribute('data-relic-theme'),'clean');
    await page.locator('[data-appearance-theme=hannibal]').click();
    await other.waitForFunction(()=>document.documentElement.dataset.relicTheme==='hannibal');
    await other.locator('#rd-theme-toggle').evaluate(el=>el.click());
    await page.waitForFunction(()=>document.querySelector('[data-appearance-theme=clean]').getAttribute('aria-pressed')==='true');
    await page.locator('[data-palette="pink"]').click();await settled();
    await other.waitForFunction(() => document.documentElement.dataset.palette==='pink');
    assert.equal(await other.locator('.profile-avatar .custom-avatar').count(),1);
    const profileImages=()=>other.evaluate(async()=>{
      const images=Array.from(document.querySelectorAll('img.custom-avatar'));
      await Promise.all(images.map(image=>image.decode()));
      return [document.documentElement.style.getPropertyValue('--custom-wallpaper'),...images.map(image=>image.src)];
    });
    const originalImages=await profileImages();
    assert.ok(originalImages[0].includes('blob:') && originalImages.length>2);
    await tab('头像');
    await setFrame(page,'human','none');
    await other.waitForFunction(()=>document.querySelector('.profile-avatar').dataset.avatarFrame==='none');
    assert.equal(await other.locator('.profile-avatar').evaluate(el=>getComputedStyle(el,'::after').backgroundImage),'none');
    assert.deepEqual(await profileImages(),originalImages,'syncing frames must not recreate or revoke either avatar or wallpaper');
    await checkFrames('none','bow-paw');
    // Keep the second editor open so it deliberately holds a stale asset snapshot.
    await other.locator('#page-profile [data-open-appearance]').click();await other.getByRole('tab',{name:'壁纸',exact:true}).click();
    await tab('头像');await upload('human','newer-avatar.png','image/png',ai);
    await other.locator('#wallpaper-upload').setInputFiles({name:'other-wallpaper.png',mimeType:'image/png',buffer:wall});
    await other.waitForFunction(()=>!document.querySelector('#appearance-controls').disabled);
    assert.equal((await stored()).assets.human.name,'newer-avatar.png','a stale wallpaper editor must not erase the newer avatar');
    await tab('头像');await upload('ai','newer-ai-avatar.png','image/png',human);
    await other.locator('#wallpaper-opacity').press('ArrowRight');
    await other.waitForFunction(()=>!['正在保存…','正在处理，请稍候…'].includes(document.querySelector('#appearance-feedback').textContent));
    assert.equal((await stored()).assets.ai.name,'newer-ai-avatar.png','wallpaper preferences must not overwrite newer assets');
    await other.getByRole('tab',{name:'头像',exact:true}).click();
    // Stale editors own different frame keys. Neither may undo the other's changes.
    await setFrame(page,'human','bow-paw');
    await setFrame(other,'ai','angel');
    await page.locator('#human-avatar-switch').click();await settled();
    await other.locator('#ai-avatar-switch').click();
    await other.waitForFunction(()=>document.querySelector('#appearance-feedback').textContent==='已保存在当前设备');
    const {humanAvatar,aiAvatar,avatars}=(await stored()).prefs;
    const frames=(await stored()).prefs;
    assert.deepEqual([frames.humanFrame,frames.aiFrame],['bow-paw','angel']);
    assert.deepEqual([humanAvatar,aiAvatar,avatars],[false,false,false],'concurrent role edits merge even in a stale dialog');
    await other.close();
    await page.getByRole('button',{name:'关闭外观设置'}).click();
    await page.waitForFunction(()=>!document.querySelector('#appearance-controls').disabled &&
      document.documentElement.dataset.aiFrame==='angel' &&
      document.querySelector('#wallpaper-file-name').textContent==='other-wallpaper.png');
    await page.locator('img.custom-avatar').evaluateAll(images=>Promise.all(images.map(image=>image.decode())));
    await page.reload();await page.evaluate(()=>window.GuitingAppearance.ready);
    assert.equal((await stored()).assets.human.name,'newer-avatar.png');assert.equal((await stored()).assets.ai.name,'newer-ai-avatar.png');
    assert.equal((await stored()).assets.wallpaper.name,'other-wallpaper.png');
    await page.locator('.message .custom-avatar').evaluateAll(images=>Promise.all(images.map(image=>image.decode())));
    await chooseChatTool(page,'[data-open-appearance]');
    await checkAvatars(false,false);
    await checkFrames('bow-paw','angel');
    for (const width of [320,390,1440]) {
      await page.setViewportSize({width,height:width===320?568:960});
      for (const name of ['风格','字体','头像','壁纸']) {
        await tab(name);
        if(name==='头像'){
          assert.ok(await frameButtons.evaluateAll(rows=>rows.every(b=>{
            const r=b.getBoundingClientRect(),style=getComputedStyle(b);
            return r.width>=44 && r.height>=44 && parseFloat(style.fontSize)>=12 &&
              style.borderWidth==='0px' && b.scrollWidth<=b.clientWidth+1;
          })),`${width}px frame choices remain readable and tappable`);
          assert.equal(await avatarButtons.evaluateAll(buttons=>buttons.every(b=>{
            const {width,height}=b.getBoundingClientRect();
            return height>=40 && width>=2*height && b.scrollWidth<=b.clientWidth+1;
          })),true,`${width}px avatar status buttons fit their text`);
        }
        assert.equal(await page.locator('#appearance-dialog').evaluate(element => element.scrollWidth<=element.clientWidth+1),true,`${width}px ${name} has no horizontal overflow`);
        assert.equal(await page.locator('#appearance-dialog').evaluate(element => { const rect=element.getBoundingClientRect();return rect.top>=0&&rect.bottom<=innerHeight+1; }),true,`${width}px dialog fits viewport`);
      }
    }
    await tab('头像');await page.locator('[data-remove="human"]').click();await settled();
    assert.equal(await page.locator('.message.human .custom-avatar').count(),0);
    assert.equal(await page.locator('.message.ai .custom-avatar').count(),4,'restoring one avatar preserves the other');
    await tab('字体');await page.locator('[data-remove="font"]').click();await settled();
    await tab('壁纸');await page.locator('[data-remove="wallpaper"]').click();await settled();
    assert.equal(await page.locator('html').getAttribute('data-wallpaper'),'paper');
    await tab('风格');
    page.once('dialog',dialog => dialog.accept());await page.locator('#reset-appearance').click();await settled();
    await page.reload();await page.evaluate(() => window.GuitingAppearance.ready);
    const reset=await stored();
    assert.equal(await page.locator('html').getAttribute('data-relic-theme'),'clean','chat reset keeps the interface theme');
    assert.ok(reset.prefs.humanAvatar && reset.prefs.aiAvatar);
    assert.deepEqual([reset.prefs.humanFrame,reset.prefs.aiFrame],['none','none']);
    await checkFrames('none','none');
    assert.deepEqual(reset.assets,{font:null,human:null,ai:null,wallpaper:null});
    assert.equal(reset.prefs.fontSize,15);assert.equal(reset.prefs.font,'system');assert.equal(reset.prefs.palette,'pink');
    assert.ok(requests.every(url => url.startsWith(base)||url.startsWith('blob:')||url.startsWith('data:')),'appearance performs no external requests');
    assert.deepEqual(errors,[]);
    await context.close();
  } finally { await browser?.close(); await new Promise(resolve => server.close(resolve)); }
});


