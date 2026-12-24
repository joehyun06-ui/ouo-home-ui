const {test} = require('node:test');
const assert = require('node:assert/strict');
const {chromium, webkit} = require('playwright');
const {createPreview} = require('../scripts/provider-settings-preview.cjs');
const {chooseChatTool} = require('./chat-controls.browser.cjs');

function documents() {
  const files = new Map();
  let revision = 0;
  return async route => {
    const req = route.request();
    const done = (data,status=200) => route.fulfill({status,json:{ok:status===200,version:1,...data}});
    const detail = req.url().split('/app/core-settings/')[1];
    if (detail) return done({file:files.get(detail)});
    if (req.method() === 'GET')
      return done({files:[...files.values()].map(({body,triggers,...f})=>f)});
    const {op,id,rev,...values} = req.postDataJSON();
    if (op === 'preview') {
      const preview = [...files.values()].filter(f=>f.enabled)
        .map(({title,kind,bytes,on_demand,triggers,turns,skill_mode})=>{
          const selected = kind==='skill' && values.text.split(' ')[0]==='/'+title;
          const included = selected || (!['manual','model'].includes(skill_mode) && (!on_demand || triggers.some(t=>values.text.includes(t))));
          return {title,kind,bytes,on_demand,turns,skill_mode,selected,included,position:included ? 1 : 0};
        }).filter(f=>f.included || f.skill_mode!=='manual');
      return done({preview});
    }
    if ((files.get(id)?.rev || 0) !== rev) return done({error:'changed'},409);
    if (op === 'delete') { files.delete(id); return done({deleted:id}); }
    const file = {...files.get(id),...values,id,rev:++revision,updated:new Date().toISOString()};
    file.on_demand = file.skill_mode==='model' || !!file.triggers?.length;
    file.bytes = Buffer.byteLength(file.body);
    files.set(id,file);
    const {body,triggers,...meta} = file;
    return done({file:meta});
  };
}

for (const engine of [chromium,webkit]) test('Markdown settings across devices, drafts and one-turn skill in '+engine.name(),
  {timeout:90000},async()=>{
  const server = createPreview({fixture:false});
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const origin = 'http://127.0.0.1:'+server.address().port;
  const respond = documents(), errors = [];
  let browser;
  try {
    browser = await engine.launch({headless:true});
    async function device(width,height) {
      const ctx = await browser.newContext({viewport:{width,height},serviceWorkers:'block',hasTouch:true});
      await ctx.route('**/*',r=>new URL(r.request().url()).origin===origin ? r.continue() : r.abort());
      await ctx.route('**/app/core-settings**',respond);
      const page = await ctx.newPage();
      page.setDefaultTimeout(6500);
      page.on('pageerror',e=>errors.push(e.message));
      return page;
    }
    const a = await device(390,844), b = await device(340,700);
    const connect = p=>p.evaluate(()=>{
      window.GuiTingProviderHost={authenticated:()=>true,sessionId:()=> 'fixture',
        request:(path,options)=>fetch(path,options)};
    });
    const press = (p,name)=>p.locator('#core-dialog').getByRole('button',{name,exact:true}).click();
    const notice = (p,s)=>p.locator('#core-notice').filter({hasText:s}).waitFor();
    const save = async p=>{ await press(p,'保存到服务器'); await notice(p,'已保存到服务器'); };
    const upload = async (name,buffer)=>{
      const picker = a.waitForEvent('filechooser');
      await press(a,'上传 .md');
      await (await picker).setFiles({name,mimeType:'text/markdown',buffer});
    };
    await a.goto(origin+'/design-preview/?page=desktop');
    await a.locator('#rd-dock [data-relic-action="settings"]').click();
    await a.locator('#core-open').click();
    await notice(a,'登录归汀');
    await press(a,'关闭核心设定');
    await connect(a);
    await a.locator('#core-open').click();
    await a.getByText('还没有全局提示词').waitFor();
    await upload('test.exe',Buffer.from('x'));
    await notice(a,'请选择');
    await upload('huge.md',Buffer.alloc(65537));
    await notice(a,'最多');
    await upload('broken.md',Buffer.from([255,255]));
    await notice(a,'UTF-8');
    await upload('风格.MD',Buffer.from('\ufeff# 语气\r\n柔和\r\n<img src=x onerror=alert(1)>'));
    assert.equal(await a.locator('.core-name').inputValue(),'风格');
    assert.equal(await a.locator('.core-switch').getAttribute('aria-checked'),'false');
    await press(a,'预览');
    await a.locator('.core-preview h1').waitFor();
    assert.equal(await a.locator('.core-preview img').count(),0);
    await press(a,'继续编辑');
    await a.locator('.core-body').fill('初稿，柔和。');
    const download = a.waitForEvent('download');
    await press(a,'下载');
    const received = await download;
    assert.equal(received.suggestedFilename(),'风格.md');
    assert.equal(await require('node:fs/promises').readFile(await received.path(),'utf8'),'初稿，柔和。');
    await save(a);
    await a.locator('.core-switch').click();
    await notice(a,'已启用');
    await a.locator('.core-entry').click();
    await a.locator('.core-body').fill('本机手稿。');
    await b.goto(origin+'/design-preview/?page=profile');
    await connect(b);
    await b.evaluate(()=>{ document.documentElement.dataset.relicTheme = 'clean'; });
    await b.locator('#core-open').click();
    await b.locator('.core-entry').click();
    assert.equal(await b.locator('.core-body').inputValue(),'初稿，柔和。');
    assert.equal(await b.locator('.core-switch').getAttribute('aria-checked'),'true');
    await b.locator('.core-body').fill('来自第二台设备。');
    await save(b);
    await press(a,'保存到服务器');
    await notice(a,'改稿还在');
    assert.equal(await a.locator('.core-body').inputValue(),'本机手稿。');
    await press(a,'另存副本');
    assert.equal(await a.locator('.core-switch').getAttribute('aria-checked'),'false');
    await save(a);
    await press(a,'刷新设定');
    await a.locator('.core-entry').filter({hasText:'副本'}).click();
    a.once('dialog',d=>d.accept());
    await press(a,'删除');
    await notice(a,'已删除');
    await a.locator('.core-entry').click();
    assert.equal(await a.locator('.core-body').inputValue(),'来自第二台设备。');
    await press(a,'返回');
    await press(a,'Profile');
    await press(a,'新建文件');
    await a.locator('.core-name').fill('关于我');
    await a.locator('.core-body').fill('偏好内容。');
    a.once('dialog',d=>d.dismiss());
    await press(a,'返回');
    assert.equal(await a.locator('.core-body').inputValue(),'偏好内容。');
    await save(a);
    await press(a,'Skills');
    await upload('SKILL.md',Buffer.from('---\nname: 读书 笔记\n---\n# 章节\n分段摘录。'));
    assert.equal(await a.locator('.core-name').inputValue(),'读书 笔记');
    await a.locator('.core-switch').click();
    await save(a);
    await press(a,'关闭核心设定');
    assert.equal(await a.locator('#core-dialog .core-body').count(),0);
    await a.goto(origin+'/design-preview/?page=chat');
    await connect(a);
    await a.locator('#message-input').fill('这一章');
    await chooseChatTool(a,'#core-skills');
    await a.locator('.core-entry').click();
    assert.equal(await a.locator('#message-input').inputValue(),'/[读书 笔记] 这一章');
    await chooseChatTool(a,'#core-skills');
    await press(a,'管理技能');
    await a.locator('.core-entry').click();
    await a.locator('.core-body').waitFor();
    assert.equal(await a.locator('#core-main').evaluate(x=>x.scrollWidth<=x.clientWidth+1),true);
    await a.evaluate(()=>window.dispatchEvent(new Event('guiting:auth-change')));
    assert.equal(await a.locator('#core-dialog[open],#core-dialog .core-body').count(),0);
    assert.deepEqual(errors,[]);
  } finally {
    await browser?.close();
    server.closeAllConnections();
    server.close();
  }
});

for (const engine of [chromium,webkit]) test('ZIP chooser, local review, server save and use in '+engine.name(),
  {timeout:90000},async()=>{
  const {bundle} = require('./skill-zip.fixture.cjs');
  const server = createPreview({fixture:false});
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const origin = 'http://127.0.0.1:'+server.address().port;
  const respond = documents(), posts = [], errors = [];
  let browser;
  try {
    browser = await engine.launch({headless:true});
    const ctx = await browser.newContext({viewport:{width:340,height:680},hasTouch:true,serviceWorkers:'block'});
    await ctx.route('**/*',r=>new URL(r.request().url()).origin===origin ? r.continue() : r.abort());
    await ctx.route('**/app/core-settings**',r=>{
      if (r.request().method()==='POST') posts.push(r.request().postDataJSON());
      return respond(r);
    });
    const page = await ctx.newPage();
    page.setDefaultTimeout(8000);
    page.on('pageerror',e=>errors.push(e.message));
    async function enter(where) {
      await page.goto(origin+'/design-preview/?page='+where);
      await page.evaluate(()=>{
        document.documentElement.dataset.relicTheme='clean';
        window.GuiTingProviderHost={authenticated:()=>true,sessionId:()=> 'room',
          request:(path,options)=>fetch(path,options)};
      });
    }
    const d = page.locator('#core-dialog');
    const press = name=>d.getByRole('button',{name,exact:true}).click();
    const notice = s=>d.locator('#core-notice').filter({hasText:s}).waitFor();
    const put = async buffer=>{
      const picker = page.waitForEvent('filechooser');
      await press('导入 ZIP');
      const chooser = await picker;
      assert.match(await chooser.element().getAttribute('accept'),/\.zip/);
      await chooser.setFiles({name:'资料.ZIP',mimeType:'application/zip',buffer});
    };
    await enter('profile');
    await page.locator('#core-open').tap();
    await d.getByText('全局提示词',{exact:true}).waitFor();
    assert.equal(await d.getByText('导入 ZIP').count(),0);
    await press('Profile');
    assert.equal(await d.getByText('导入 ZIP').count(),0);
    await press('Skills');
    await put(Buffer.from('damaged'));
    await notice('校验失败');
    await put(bundle([['README.md','only']]));
    await notice('没有找到 SKILL.md');
    await put(bundle([['large/SKILL.md','正文'],['large/references/topic.md','X'.repeat(65536)]]));
    await notice('超过 64 KiB');
    assert.ok(await d.getByRole('button',{name:'继续编辑'}).isDisabled());
    await d.getByRole('checkbox').uncheck();
    assert.ok(await d.getByRole('button',{name:'继续编辑'}).isEnabled());
    await press('取消');
    const records = [['读书/SKILL.md','---\nname: 章节笔记\n---\n# 阅读\n每一章的摘要。',{descriptor:true}],
      ['读书/references/写法.md','用两段文字。'],['读书/README.md','示例说明'],
      ['读书/run.js','do not send'],['读书/icon.png','do not send']];
    await put(bundle([...records,['other/SKILL.md','another']]));
    await press('读书/SKILL.md');
    await d.getByText('章节笔记',{exact:true}).waitFor();
    await press('返回');
    await press('other/SKILL.md');
    await d.getByText('other',{exact:true}).waitFor();
    assert.equal(await d.getByRole('checkbox').count(),0);
    await press('取消');
    await put(bundle(records));
    const ref = d.getByRole('checkbox',{name:/写法.md/});
    assert.ok(await ref.isChecked());
    assert.equal(await d.getByRole('checkbox',{name:/README/}).isChecked(),false);
    assert.ok(await d.locator('#core-main').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    await press('继续编辑');
    assert.equal(await d.locator('.core-name').inputValue(),'章节笔记');
    assert.equal(await d.getByRole('switch').getAttribute('aria-checked'),'false');
    const body = await d.locator('.core-body').inputValue();
    assert.match(body,/每一章的摘要。[\s\S]*references\/写法\.md[\s\S]*用两段文字。/);
    assert.doesNotMatch(body,/do not send|示例说明|another/);
    await press('预览');
    await d.locator('.core-preview').getByText('用两段文字。').waitFor();
    await press('继续编辑');
    await d.locator('.core-body').fill(body+'\n加上小标题。');
    await d.getByRole('switch').click();
    assert.equal(posts.length,0);
    await press('保存到服务器');
    await notice('已保存到服务器');
    assert.equal(posts.length,1);
    assert.equal(posts[0].kind,'skill');
    assert.equal(posts[0].skill_mode,'manual');
    assert.equal(posts[0].body,body+'\n加上小标题。');
    assert.equal(posts[0].enabled,true);
    await press('关闭核心设定');
    await enter('chat');
    await page.locator('#message-input').fill('第一章');
    await chooseChatTool(page,'#core-skills');
    await d.locator('.core-entry').click();
    assert.equal(await page.locator('#message-input').inputValue(),'/[章节笔记] 第一章');
    await chooseChatTool(page,'#core-skills');
    await press('管理技能');
    await put(bundle(records));
    await ref.waitFor();
    await page.evaluate(()=>window.dispatchEvent(new Event('guiting:auth-change')));
    assert.equal(await d.locator('.core-zip-file').count(),0);
    assert.equal(await d.locator('#core-import').inputValue(),'');
    assert.equal(posts.length,1);
    assert.deepEqual(errors,[]);
  } finally {
    await browser?.close();
    server.closeAllConnections();
    server.close();
  }
});

for (const engine of [chromium,webkit]) test('Resident and conditional documents with per-turn preview in '+engine.name(),
  {timeout:90000},async()=>{
  const server = createPreview({fixture:false});
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const origin = 'http://127.0.0.1:'+server.address().port;
  const respond = documents(), errors = [], posts = [];
  let browser;
  try {
    browser = await engine.launch({headless:true});
    async function device(width,height) {
      const ctx = await browser.newContext({viewport:{width,height},hasTouch:true,serviceWorkers:'block'});
      await ctx.route('**/*',r=>new URL(r.request().url()).origin===origin ? r.continue() : r.abort());
      await ctx.route('**/app/core-settings**',r=>{
        if (r.request().method()==='POST') posts.push(r.request().postDataJSON());
        return respond(r);
      });
      const page = await ctx.newPage();
      page.setDefaultTimeout(6500);
      page.on('pageerror',e=>errors.push(e.message));
      await page.goto(origin+'/design-preview/?page=profile');
      await page.evaluate(()=>{
        document.documentElement.dataset.relicTheme='clean';
        window.GuiTingProviderHost={authenticated:()=>true, sessionId:()=> 'isolated',
          request:(path,options)=>fetch(path,options)};
      });
      await page.locator('#core-open').click();
      return page;
    }
    const press = (page,name)=>page.locator('#core-dialog').getByRole('button',{name,exact:true}).click();
    const notice = (page,text)=>page.locator('#core-notice').filter({hasText:text}).waitFor();
    const a = await device(390,844);
    async function create(title,body) {
      await press(a,'新建文件');
      await a.locator('.core-name').fill(title);
      await a.locator('.core-body').fill(body);
      await a.locator('.core-switch').click();
      assert.equal(await a.getByRole('button',{name:'常驻',exact:true}).getAttribute('aria-pressed'),'true');
    }
    await create('日常语气','自然回答。');
    await press(a,'保存到服务器');
    await notice(a,'已保存到服务器');
    assert.deepEqual(posts[0].triggers,[]);
    assert.equal(posts[0].turns,1);
    await press(a,'Profile');
    await create('阅读偏好','每次共读，先挑一段喜欢的句子。');
    await press(a,'按需');
    const duration = page => page.getByRole('group',{name:'持续轮数'});
    assert.equal(await duration(a).locator('[aria-pressed=true]').innerText(),'仅当前轮');
    for (const n of [3,10,5]) {
      await press(a,'共 '+n+' 轮');
      assert.equal(await duration(a).locator('[aria-pressed=true]').innerText(),'共 '+n+' 轮');
    }
    await press(a,'常驻');
    assert.ok(await a.locator('.core-duration').isHidden());
    await press(a,'按需');
    assert.equal(await duration(a).locator('[aria-pressed=true]').innerText(),'共 5 轮');
    await press(a,'保存到服务器');
    await notice(a,'请填写');
    assert.equal(posts.length,1);
    await a.locator('.core-terms').fill('共读，书单\n看书');
    await press(a,'保存到服务器');
    await notice(a,'已保存到服务器');
    assert.deepEqual(posts[1].triggers,['共读','书单','看书']);
    assert.equal(posts[1].turns,5);
    assert.match(await a.locator('.core-entry').innerText(),/按需 5 轮/);
    await press(a,'预览本轮用量');
    await press(a,'查看匹配');
    await a.locator('.core-match').filter({hasText:'跳过'}).waitFor();
    assert.match(await a.locator('.core-result').innerText(),/日常语气/);
    assert.equal(await a.locator('.core-match[data-included=true]').count(),1);
    await a.locator('.core-sample').fill('今晚共读吗');
    assert.equal(await a.locator('.core-match').count(),0);
    await press(a,'查看匹配');
    await a.locator('.core-match').filter({hasText:'命中'}).waitFor();
    assert.match(await a.locator('.core-result').innerText(),/命中 1\/5/);
    assert.equal(await a.locator('.core-match[data-included=true]').count(),2);
    assert.deepEqual(posts.slice(2),[{op:'preview',text:'',api_session:'isolated'},
      {op:'preview',text:'今晚共读吗',api_session:'isolated'}]);
    await a.evaluate(()=>{window.GuiTingProviderHost.sessionId=()=> 'other'});
    await press(a,'查看匹配');
    await notice(a,'聊天窗口已切换');
    assert.equal(posts.length,4);
    await a.evaluate(()=>{window.GuiTingProviderHost.sessionId=()=> 'isolated'});
    await press(a,'返回');
    await a.locator('.core-entry').click();
    const b = await device(320,667);
    await press(b,'Profile');
    await b.locator('.core-switch').click();
    await notice(b,'已停用');
    await b.locator('.core-switch').click();
    await notice(b,'已启用');
    await b.locator('.core-entry').click();
    assert.equal(await b.locator('.core-terms').inputValue(),'共读，书单，看书');
    assert.equal(await duration(b).locator('[aria-pressed=true]').innerText(),'共 5 轮');
    assert.ok(await b.locator('#core-main').evaluate(x=>x.scrollWidth<=x.clientWidth+1));
    await press(b,'常驻');
    await press(b,'保存到服务器');
    await notice(b,'已保存到服务器');
    assert.equal(posts.at(-1).turns,1);
    assert.deepEqual(posts.at(-1).triggers,[]);
    assert.match(await b.locator('.core-entry').innerText(),/常驻/);
    await a.locator('.core-body').fill('本地改稿');
    await press(a,'保存到服务器');
    await notice(a,'改稿还在');
    await press(a,'另存副本');
    assert.equal(await a.locator('.core-terms').inputValue(),'共读，书单，看书');
    assert.equal(await duration(a).locator('[aria-pressed=true]').innerText(),'共 5 轮');
    assert.equal(await a.locator('.core-switch').getAttribute('aria-checked'),'false');
    await press(a,'保存到服务器');
    await notice(a,'已保存到服务器');
    await press(a,'Skills');
    await press(a,'新建文件');
    assert.equal(await a.getByRole('group',{name:'使用方式'}).locator('[aria-pressed=true]').innerText(),'手动');
    assert.ok(await a.locator('.core-terms').isHidden());
    await a.evaluate(()=>window.dispatchEvent(new Event('guiting:auth-change')));
    assert.equal(await a.locator('.core-sample,.core-terms,.core-body').count(),0);
    assert.deepEqual(errors,[]);
  } finally {
    await browser?.close();
    server.closeAllConnections();
    server.close();
  }
});

for (const engine of [chromium,webkit]) test('Skill modes, preview and chat picker in '+engine.name(),
  {timeout:90000},async()=>{
  const server=createPreview({fixture:false});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const origin='http://127.0.0.1:'+server.address().port;
  const respond=documents(), posts=[], errors=[];
  let browser;
  try {
    browser=await engine.launch({headless:true});
    const ctx=await browser.newContext({viewport:{width:320,height:667},hasTouch:true,serviceWorkers:'block'});
    await ctx.route('**/*',r=>new URL(r.request().url()).origin===origin ? r.continue() : r.abort());
    await ctx.route('**/app/core-settings**',r=>{
      if(r.request().method()==='POST') posts.push(r.request().postDataJSON());
      return respond(r);
    });
    const page=await ctx.newPage(), dialog=page.locator('#core-dialog');
    page.setDefaultTimeout(8000);
    page.on('pageerror',err=>errors.push(err.message));
    async function enter(where) {
      await page.goto(origin+'/design-preview/?page='+where);
      await page.evaluate(()=>{
        document.documentElement.dataset.relicTheme='clean';
        window.GuiTingProviderHost={authenticated:()=>true,sessionId:()=> 'reading',
          request:(path,options)=>fetch(path,options)};
      });
    }
    const press=name=>dialog.getByRole('button',{name,exact:true}).click();
    const active=async name=>assert.equal(await dialog.getByRole('button',{name,exact:true}).getAttribute('aria-pressed'),'true');
    const notice=text=>dialog.locator('#core-notice').filter({hasText:text}).waitFor();
    const save=async()=>{await press('保存到服务器'); await notice('已保存到服务器');};
    const entry=dialog.locator('.core-entry'),terms=dialog.locator('.core-terms');
    await enter('profile');
    await page.locator('#core-open').tap();
    await press('Skills');
    await press('新建文件');
    await active('手动');
    await dialog.locator('.core-name').fill('阅读');
    await dialog.locator('.core-body').fill('先说最喜欢的一段。');
    await dialog.locator('.core-switch').click();
    await press('按需');
    await active('模型判断');
    assert.ok(await terms.isHidden());
    const purpose=dialog.locator('.core-purpose');
    assert.equal(await purpose.inputValue(),'');
    await dialog.locator('.core-body').fill('---\nname: 阅读\ndescription: >-\n  一起讨论\n  一本书\n---\n只在读取后提供这句话。');
    assert.equal(await purpose.inputValue(),'一起讨论 一本书');
    assert.ok(await dialog.locator('#core-main').evaluate(x=>x.scrollWidth<=x.clientWidth+1));
    await save();
    assert.equal(posts[0].skill_mode,'model');
    assert.deepEqual(posts[0].triggers,[]);
    assert.equal(posts[0].skill_summary,'一起讨论 一本书');
    assert.match(await entry.innerText(),/按需 · 模型判断/);
    await press('预览本轮用量');
    await dialog.locator('.core-sample').fill('一起讨论这本书');
    await press('查看匹配');
    await dialog.locator('.core-match').filter({hasText:'待判断'}).waitFor();
    assert.doesNotMatch(await dialog.innerText(),/只在读取后/);
    await press('返回');
    await entry.click();
    await active('按需');
    await active('模型判断');
    assert.equal(await purpose.inputValue(),'一起讨论 一本书');
    await press('触发词');
    posts.length=0;
    await press('保存到服务器');
    await notice('请填写');
    assert.equal(posts.length,0);
    await terms.fill('共读，读书');
    await press('共 3 轮');
    await press('常驻');
    assert.ok(await terms.isHidden());
    await press('按需');
    await active('触发词');
    await active('共 3 轮');
    assert.equal(await terms.inputValue(),'共读，读书');
    assert.ok(await dialog.locator('#core-main').evaluate(x=>x.scrollWidth<=x.clientWidth+1));
    await save();
    assert.equal(posts[0].skill_mode,'on_demand');
    assert.equal(posts[0].turns,3);
    assert.deepEqual(posts[0].triggers,['共读','读书']);
    assert.match(await entry.innerText(),/按需 3 轮/);
    await press('预览本轮用量');
    const sample=dialog.locator('.core-sample');
    for (const [text,label] of [['','跳过'],['一起共读','命中 1/3'],['/阅读 好','手选 1/3']]) {
      await sample.fill(text);
      await press('查看匹配');
      await dialog.locator('.core-match').filter({hasText:label}).waitFor();
      assert.equal(await dialog.locator('.core-match').count(),1);
    }
    await press('返回');
    await press('刷新设定');
    await entry.click();
    await active('按需');
    await active('共 3 轮');
    await press('常驻');
    await save();
    assert.deepEqual(posts.at(-1).triggers,[]);
    assert.equal(posts.at(-1).turns,1);
    assert.equal(posts.at(-1).skill_mode,'resident');
    await press('预览本轮用量');
    await press('查看匹配');
    await dialog.locator('.core-match').filter({hasText:'常驻'}).waitFor();
    await press('关闭核心设定');
    await enter('chat');
    await page.locator('#message-input').fill('保留草稿');
    await chooseChatTool(page,'#core-skills');
    await entry.click();
    assert.equal(await page.locator('#message-input').inputValue(),'/[阅读] 保留草稿');
    await chooseChatTool(page,'#core-skills');
    await press('管理技能');
    await entry.click();
    await active('常驻');
    await press('手动');
    await save();
    assert.equal(posts.at(-1).skill_mode,'manual');
    assert.match(await entry.innerText(),/手动/);
    assert.deepEqual(errors,[]);
  } finally {
    await browser?.close();
    server.closeAllConnections();
    server.close();
  }
});
