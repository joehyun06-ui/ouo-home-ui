const {test}=require('node:test');
const assert=require('node:assert/strict');
const {chromium,webkit}=require('playwright');
const {createPreview}=require('../scripts/provider-settings-preview.cjs');

for (const engine of [chromium,webkit]) test('Nest paper, archive, exact sources and isolation in '+engine.name(),{timeout:70000},async()=>{
  const server=createPreview({fixture:false});
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const origin='http://127.0.0.1:'+server.address().port;
  let browser;
  try{
    browser=await engine.launch({headless:true});
    const ctx=await browser.newContext({viewport:{width:360,height:770},serviceWorkers:'block'});
    const errors=[];
    await ctx.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
    const page=await ctx.newPage(),loc=s=>page.locator(s),dlg=loc('#nest-dialog');
    page.setDefaultTimeout(6000);
    page.on('pageerror',e=>errors.push(e.message));
    await page.goto(origin+'/design-preview/?page=chat');
    assert.equal(await loc('#nest-home').isVisible(),false);
    await page.evaluate(()=>{
      const values=[],message={id:201,text:'下次读到 <img src=x onerror=alert(1)> 这一页',kind:'reply',from:'ai'};
      const f=window.fixture={values,message,posts:[],jumps:[]};
      f.client={state:{active:'ver-2',sessions:[{id:'main',title:'读书笔记'}]},conversationOf:()=>'main'};
      f.account={client:f.client,openReference:async({source},guard)=>{
        if(!guard()||source.sessionId!=='ver-2'||source.conversationId!=='main'||source.messageId!==201||
           !await GuitingHomeData.matchesFavorite(source,message))throw Error('reference_changed');
        f.jumps.push(source.sessionId);
      },request:async(path,opt)=>{
        if(opt.cache!=='no-store'||!path.startsWith('/app/nest'))throw Error('unexpected_request');
        const response=(fields,status=200)=>new Response(JSON.stringify({ok:status===200,contract_version:1,...fields}),{status});
        if(opt.method==='POST'){
          const b=JSON.parse(opt.body);
          f.posts.push(b);
          if(f.fail)throw Error('offline');
          if(f.conflict)return response({error:'changed'},409);
          let item=values.find(x=>x.id===b.id);
          if(b.op==='create'){
            item={...b,pinned:b.kind==='note',starred:false,on_line:b.kind==='timeline',rev:1};
            if(b.file){item.size=atob(b.file.data).length;item.filename=b.file.name;}
            values.unshift(item);
          }else if(b.op==='delete'){
            values.splice(values.indexOf(item),1);return response({deleted:b.id});
          }else if(b.op==='edit')Object.assign(item,b,{rev:b.rev+1});
          else{item[{star:'starred',timeline:'on_line',pin:'pinned'}[b.op]]=b.value;item.rev++;}
          return response({item});
        }
        if(path.endsWith('/file'))return response({data:values.find(item=>path.includes(item.id)).file.data});
        const key=new URL(path,location.href).searchParams.get('tab');
        if(key==='home'&&f.delay)await new Promise(done=>{f.finish=done;});
        const items=values.filter(x=>key==='star'?x.starred:key==='timeline'?x.on_line:key==='home'?x.pinned:x.kind===key);
        // A backdated pin is outside the first page. Loading older entries must not repeat it.
        if(key==='note'&&f.backdated&&!path.includes('before='))return response({
          items:[{...items[0],pinned:false,id:'b'.repeat(32),text:'更新的纸条'}],next:'2026-01-01:4'
        });
        return response({items,next:''});
      }};
      GuitingNest.bind(f.account);
    });
    const collect=()=>page.evaluate(()=>GuitingNest.collect(fixture.client,'ver-2',fixture.message));
    const press=name=>dlg.getByRole('button',{name,exact:true}).first().click();
    const save=async()=>{await loc('#nest-save').click();await loc('#nest-save').waitFor({state:'detached'});};
    const close=()=>loc('#nest-close').click();
    await collect();
    assert.equal(await loc('#nest-kind').inputValue(),'note');
    await page.evaluate(()=>fixture.fail=true);
    await loc('#nest-save').click();
    await loc('#nest-status').getByText(/不能确认/).waitFor();
    assert.match(await loc('#nest-text').inputValue(),/下次读到/);
    await page.evaluate(()=>fixture.fail=false);await save();
    assert.equal(await page.evaluate(()=>fixture.posts[0].id===fixture.posts[1].id),true);
    await loc('.nest-card').waitFor();
    assert.equal(await dlg.locator('img').count(),0);
    await loc('#nest-switch').click();
    assert.equal(await loc('html').getAttribute('data-nest'),'on');
    await close();
    await page.evaluate(()=>GuitingPreview.showPage('list'));
    const paper=loc('#nest-paper');
    await paper.getByText('收藏',{exact:true}).click();
    await paper.getByText('已收藏').waitFor();
    await paper.getByText('存入时间线').click();
    await paper.getByText('已在时间线').waitFor();
    await paper.locator('.nest-dismiss').click();
    await paper.waitFor({state:'hidden'});
    await loc('#nest-home [data-nest-open="note"]').click();
    await press('收藏的纸条');
    await loc('.nest-card').getByText('已收藏').waitFor();
    await press('时间线');
    await loc('.nest-card').getByText('已在时间线').waitFor();
    await page.evaluate(()=>fixture.message.text='已经被改过');
    await dlg.getByText(/回到原文/).click();
    await loc('#nest-status').getByText(/版本已变化/).waitFor();
    assert.deepEqual(await page.evaluate(()=>fixture.jumps),[]);
    await page.evaluate(()=>fixture.message.text=fixture.values[0].text);
    await dlg.getByText(/回到原文/).click();
    await dlg.waitFor({state:'hidden'});
    await page.evaluate(()=>GuitingPreview.showPage('chat'));
    for(const shelf of ['media','material']){
      await collect();await loc('#nest-kind').selectOption(shelf);
      await loc('#nest-url').fill('javascript:alert(1)');
      await loc('#nest-save').click();
      await loc('#nest-status').getByText(/有效/).waitFor();
      await loc('#nest-url').fill('https://example.org/');
      if(shelf==='media')await loc('#nest-file').setInputFiles({
        name:'book.dat',mimeType:'application/octet-stream',
        buffer:require('node:fs').readFileSync(require('node:path').join(__dirname,'relic-assets','37_bat_book_page.png'))
      });
      if(shelf==='material')await loc('#nest-file').setInputFiles({name:'chapter.txt',mimeType:'text/plain',buffer:Buffer.from('test')});
      await save();
      await dlg.locator('a[rel="noopener noreferrer"]').waitFor();
      if(shelf==='media'){
        await dlg.locator('.nest-file').click();
        await dlg.locator('.nest-photo').evaluate(img=>img.decode());
        assert.ok(await dlg.locator('.nest-photo').evaluate(img=>img.naturalWidth>0));
      }
      await dlg.getByText(/回到原文/).click();await dlg.waitFor({state:'hidden'});
    }
    assert.deepEqual(await page.evaluate(()=>fixture.jumps),Array(3).fill('ver-2'));
    assert.equal(await page.evaluate(()=>fixture.posts.at(-1).file.data),'dGVzdA==');
    await page.evaluate(()=>GuitingNest.open('diary'));
    await press('写日记');await loc('#nest-text').fill('一场雨');await save();
    await loc('.nest-options summary').click();await press('编辑');
    await loc('#nest-text').fill('雨停了');
    await page.evaluate(()=>fixture.conflict=true);
    await loc('#nest-save').click();await loc('#nest-status').getByText(/另一台/).waitFor();
    assert.equal(await loc('#nest-text').inputValue(),'雨停了');
    await page.evaluate(()=>fixture.conflict=false);await save();
    await dlg.getByText('雨停了').waitFor();
    await page.setViewportSize({width:320,height:568});
    assert.equal(await loc('#nest-body').evaluate(x=>x.scrollWidth<=x.clientWidth+1),true);
    await close();
    await page.evaluate(()=>{
      fixture.values.find(r=>r.kind==='note').pinned=true;fixture.backdated=true;
      GuitingNest.open('note');
    });
    await dlg.getByText('更新的纸条').waitFor();
    assert.match(await dlg.locator('.nest-copy').first().innerText(),/下次读到/);
    await press('查看更多');
    await dlg.getByText('查看更多').waitFor({state:'hidden'});
    assert.equal(await dlg.locator('.nest-card').count(),2);
    await close();
    await page.evaluate(()=>{
      fixture.delay=true;
      GuitingNest.bind(fixture.account);GuitingNest.open('media');
    });
    await page.waitForFunction(()=>!!fixture.finish);
    await dlg.getByText(/回到原文/).waitFor();
    await page.evaluate(()=>{GuitingNest.clear();fixture.finish();});
    await page.waitForTimeout(100);
    assert.equal(await dlg.isVisible(),false);
    assert.equal(await paper.textContent(),'');
    assert.equal(await loc('#nest-whisper').textContent(),'');
    assert.equal(await loc('#nest-body').textContent(),'');
    assert.equal(await page.evaluate(()=>JSON.stringify(localStorage).includes('下次读到')),false);
    assert.deepEqual(errors,[]);
  }finally{await browser?.close();server.closeAllConnections();server.close();}
});
