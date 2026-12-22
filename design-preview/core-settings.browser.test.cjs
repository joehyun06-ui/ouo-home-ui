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
      return done({files:[...files.values()].map(({body,...f})=>f)});
    const {op,id,rev,...values} = req.postDataJSON();
    if ((files.get(id)?.rev || 0) !== rev) return done({error:'changed'},409);
    if (op === 'delete') { files.delete(id); return done({deleted:id}); }
    const file = {...files.get(id),...values,id,rev:++revision,updated:new Date().toISOString()};
    file.bytes = Buffer.byteLength(file.body);
    files.set(id,file);
    const {body,...meta} = file;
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
