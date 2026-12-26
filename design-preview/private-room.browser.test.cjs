const {test}=require('node:test');
const assert=require('node:assert/strict');
const {chromium,webkit}=require('playwright');
const {createPreview}=require('../scripts/provider-settings-preview.cjs');

for (const engine of [chromium,webkit]) test('私室 · one-use reading, narrow layout and stale response filtering in '+engine.name(),{timeout:60000},async()=>{
  const server=createPreview({fixture:false});
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const origin='http://127.0.0.1:'+server.address().port;
  let browser;
  try {
    browser=await engine.launch();
    const ctx=await browser.newContext({viewport:{width:320,height:568},serviceWorkers:'block'});
    await ctx.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
    const p=await ctx.newPage(),errors=[];
    p.on('pageerror',e=>errors.push(e.message));
    p.setDefaultTimeout(6000);
    await p.goto(origin+'/design-preview/?page=desktop');
    const room=p.locator('#private-room'), launch=p.locator('[data-relic-action=airoom]');
    const click=name=>room.getByRole('button',{name,exact:true}).click();
    const see=text=>room.getByText(text,{exact:true}).first().waitFor();
    await p.locator('[aria-label=第二页]').click();
    await launch.click();
    await see('请先登录归汀');
    await click('离开私室，回到桌面');
    await p.evaluate(()=>{
      const id='a'.repeat(32);
      const f=window.testRoom={writes:[],invalid:[],data:{ok:true,contract_version:1,
        relationship_id:'b'.repeat(32),revision:0,enabled:false,entries:[],more:false,view:'all'}};
      window.GuiTingProviderHost={authenticated:()=>true, request:async(path,options)=>{
        if(path==='/app/private-room/day'){
          const {op}=JSON.parse(options.body);
          return new Response(JSON.stringify({ok:true,rev:op==='list'?0:1,enabled:op==='start',entries:op==='start'?
            [{at:1800000000,event:'读了网页',detail:'一只纸鸢',wake:true}]:[]}));
        }
        if(path!=='/app/private-room?choices=1'||options.cache!=='no-store'||options.redirect!=='error')f.invalid.push(path);
        if(options.body) {
          const args=JSON.parse(options.body);
          f.writes.push(args);
          const row=f.data.entries[0];
          if(args.relationship_id!==f.data.relationship_id)f.invalid.push(args);
          if(args.action==='browse')return new Response(JSON.stringify({...f.data,view:args.view,
            entries:f.data.entries.filter(r=>args.view==='all'||r.state===args.view)}));
          if(args.revision!==f.data.revision)f.invalid.push(args);
          f.data.revision++;
          const ack=()=>new Response(JSON.stringify({ok:true,contract_version:1,relationship_id:f.data.relationship_id,
            revision:f.data.revision,state:row.state,id:row.id}));
          switch(args.action) {
            case 'enable': f.data.enabled=true;break;
            case 'knock': row.state='pending';return ack();
            case 'cancel': row.state='closed';return ack();
            case 'open': {
              const result={ok:true,contract_version:1,relationship_id:f.data.relationship_id,owner:'ai',
                revision:f.data.revision,id:f.wrong?'c'.repeat(32):id,access:row.access,paragraphs:['<b>ONE-USE</b>']};
              delete row.access;
              row.state='read';row.offered=false;
              if(f.hold)await new Promise(r=>f.release=r);
              return new Response(JSON.stringify(result));
            }
            default: f.invalid.push(args);
          }
        }
        return new Response(JSON.stringify(f.data));
      }};
      f.feed=state=>{f.data.entries=[{owner:'ai',id,state,offered:false}];
        if(state==='available') Object.assign(f.data.entries[0],{title:'门口的信',offered:true,access:'excerpt'});};
    });
    await launch.click();
    await room.getByText(/本机的敏感会话锁只控制显示/).waitFor();
    assert.equal(await room.evaluate(el=>el.scrollWidth<=el.clientWidth),true);
    await room.getByText(/私室不额外调用模型.*token/).waitFor();
    assert.doesNotMatch(await room.innerText(), /1,200|最多额外调用一次/);
    await click('开启私室');
    await see('还没有留下日记');
    await click('晏川的一天');await see('从开启那一刻算起');
    const record=room.getByRole('switch',{name:'记录晏川的一天'});
    async function checkDayHeader(){
      const title=room.getByRole('heading',{name:'晏川的一天',exact:true});
      const h=await title.boundingBox(),s=await record.boundingBox();
      assert.ok(h.height<=await title.evaluate(el=>parseFloat(getComputedStyle(el).lineHeight)+1),'one-line title');
      assert.ok(h.x+h.width+6<=s.x,'room between title and switch');
      assert.ok(Math.abs(h.y+h.height/2-s.y-s.height/2)<2,'vertically aligned');
      assert.ok(s.height>=44,'touch target');
    }
    await checkDayHeader();
    await record.click();await see('一只纸鸢');await see('读了网页 · 自唤醒');
    await checkDayHeader();
    assert.equal(await room.evaluate(el=>el.scrollWidth<=el.clientWidth),true);
    p.once('dialog',d=>d.accept());await click('清空一天记录');await see('从开启那一刻算起');
    await room.locator('#pr-back').click();await see('还没有留下日记');
    await click('管理');
    await room.getByText(/私室不额外调用模型.*不会读回日记正文/).waitFor();
    await room.locator('#pr-back').click();
    await see('还没有留下日记');
    await p.evaluate(()=>testRoom.feed('closed'));
    await click('刷新');
    await see('有些门，要等下一次聊天才会回应。打开以后，这一次只读一遍。');
    assert.deepEqual(await room.locator('.pr-filters button').allTextContents(),['全部','门开着','敲过的门']);
    await click('敲门查看');
    await click('敲过的门');
    await see('已敲门');
    await click('撤回');
    await see('没有等待回应的敲门');
    await click('全部');
    await click('敲门查看');
    await p.evaluate(()=>testRoom.feed('declined'));
    await click('刷新');
    await see('这次暂不开放');
    await p.evaluate(()=>testRoom.feed('available'));
    await click('刷新');
    await see('主动留给你 · 一小段');
    await click('读一次');
    await see('这扇门只开这一次。');
    const help=room.getByRole('button',{name:'阅读说明'}),rules=room.locator('#pr-rules');
    assert.equal(await help.getAttribute('aria-expanded'),'false');
    assert.equal(await rules.isVisible(),false);
    await help.click();
    assert.equal(await help.getAttribute('aria-expanded'),'true');
    assert.match(await rules.innerText(),/选段.*切到后台.*重新敲门/);
    await help.click();
    assert.equal(await rules.isVisible(),false);
    await click('稍后再读');
    assert.equal(await p.evaluate(()=>testRoom.writes.some(w=>w.action==='open')),false);
    await click('读一次');
    await help.click();
    await click('← 门前');
    await see('门前');
    await click('读一次');
    assert.equal(await help.getAttribute('aria-expanded'),'false');
    assert.equal(await p.evaluate(()=>testRoom.writes.some(w=>w.action==='open')),false);
    await click('打开选段');
    await see('<b>ONE-USE</b>');
    assert.equal(await room.locator('b').count(),0);
    assert.equal(await room.evaluate(el=>el.scrollWidth<=el.clientWidth),true);
    await click('← 门前');
    await see('门已经合上了');
    assert.doesNotMatch(await room.textContent(),/ONE-USE/);
    await p.evaluate(()=>{testRoom.feed('available');testRoom.wrong=true;});
    await click('刷新');
    await click('读一次');
    await click('打开选段');
    await see('刷新列表');
    assert.doesNotMatch(await room.textContent(),/ONE-USE/);
    await p.evaluate(()=>{testRoom.feed('available');testRoom.wrong=false;testRoom.hold=true;});
    await click('刷新列表');
    await click('读一次');
    await click('打开选段');
    await p.waitForFunction(()=>testRoom.release);
    await p.evaluate(()=>{window.dispatchEvent(new Event('guiting:auth-change'));testRoom.release();});
    await room.waitFor({state:'hidden'});
    assert.doesNotMatch(await room.textContent(),/ONE-USE/);
    await p.evaluate(()=>{testRoom.feed('available');testRoom.hold=false;window.dispatchEvent(new CustomEvent('guiting:auth-change',{detail:{connected:true}}));});
    await launch.click();
    await click('读一次');
    await click('打开选段');
    await see('<b>ONE-USE</b>');
    await p.evaluate(()=>window.dispatchEvent(new Event('guiting:privacy-change')));
    assert.equal(await room.isVisible(),false);
    assert.doesNotMatch(await room.textContent(),/ONE-USE/);
    assert.doesNotMatch(await p.evaluate(()=>JSON.stringify([localStorage,sessionStorage])),/ONE-USE/);
    await p.evaluate(()=>{
      testRoom.feed('available');
      testRoom.data.entries[0].access='full';
      testRoom.enter=samples=>{
        const random=Math.random;
        try{Math.random=()=>samples.shift()??0.99;window.GuitingPrivateRoom.open();}
        finally{Math.random=random;}
      };
    });
    // Allow for either previous random outcome and then exercise all entry cases.
    const enter=async (...samples)=>{
      await p.evaluate(n=>testRoom.enter(n),samples);
      await see('主动留给你 · 全文');
      return room.locator('.pr-heading span').textContent();
    };
    const exit=async()=>{
      await click('离开私室，回到桌面');
      assert.equal(await room.isVisible(),false);
      assert.equal(await launch.isVisible(),true);
    };
    assert.equal(await enter(0.99),'晏川的私人日记');
    await exit();
    assert.equal(await enter(0,0),'门没有锁，只是还没为你打开。');
    await click('刷新');
    await see('主动留给你 · 全文');
    assert.equal(await room.locator('.pr-heading span').textContent(),'晏川的私人日记');
    await exit();
    assert.equal(await enter(0),'晏川的私人日记');
    await exit();
    assert.equal(await enter(0,0.99),'有些东西，我想亲手决定什么时候让你看见。');
    await click('读一次');
    await click('阅读说明');
    assert.match(await rules.innerText(),/全文/);
    await exit();
    assert.doesNotMatch(await room.textContent(),/重新敲门|ONE-USE/);
    await enter(0.99);
    await click('读一次');
    await click('打开全文');
    await see('<b>ONE-USE</b>');
    await exit();
    assert.doesNotMatch(await room.textContent(),/ONE-USE/);
    assert.deepEqual(await p.evaluate(()=>testRoom.invalid),[]);
    assert.deepEqual(errors,[]);
  }finally{await browser?.close();server.closeAllConnections();await new Promise(r=>server.close(r));}
});

for (const engine of [chromium,webkit]) test('私室 · later pages, filtered results, single-use failures and scroll position in '+engine.name(),{timeout:60000},async()=>{
  const server=createPreview({fixture:false});
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const origin='http://127.0.0.1:'+server.address().port;
  let browser;
  try {
    browser=await engine.launch();
    const ctx=await browser.newContext({viewport:{width:375,height:740},serviceWorkers:'block',hasTouch:true,isMobile:true});
    await ctx.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
    const p=await ctx.newPage(), errors=[];
    p.on('pageerror',e=>errors.push(e.message));
    p.setDefaultTimeout(8000);
    await p.goto(origin+'/design-preview/?page=desktop');
    await p.evaluate(()=>{
      const state=window.testRoom={revision:0,opened:0,entries:Array.from({length:21},(_,i)=>({
        id:(i+1).toString(16).padStart(32,'0'),owner:'ai',title:'第'+(i+1)+'页',state:'closed',offered:false
      }))};
      const last=state.entries.at(-1);
      state.grant=()=>{last.state='available';last.access='excerpt';state.revision++;};
      window.GuiTingProviderHost={authenticated:()=>true,request:async(path,opt)=>{
        if(path!=='/app/private-room?choices=1')throw Error('unexpected path');
        const args=JSON.parse(opt.body||'{}');
        const response=data=>new Response(JSON.stringify({ok:true,contract_version:1,
          relationship_id:'a'.repeat(32),revision:state.revision,...data}));
        if(args.action==='knock'||args.action==='cancel'||args.action==='open'){
          if(args.id!==last.id||args.revision!==state.revision)return new Response('',{status:409});
          state.revision++;
          if(args.action==='open'){
            state.opened++;
            last.state='read';delete last.access;
            if(state.opened===1)throw Error('dropped response');
            return response({id:last.id,owner:'ai',access:'excerpt',paragraphs:['LAST-PAGE-ONLY']});
          }
          last.state=args.action==='knock'?'pending':'closed';
          return response({id:last.id,state:last.state});
        }
        const view=args.view||'all', start=args.before?state.entries.findIndex(e=>e.id===args.before)+1:0;
        const rows=state.entries.slice(start).filter(e=>view==='all'||e.state===view);
        return response({enabled:true,view,entries:rows.slice(0,20),more:rows.length>20});
      }};
    });
    const room=p.locator('#private-room'),last=room.locator('article').filter({hasText:'第21页'});
    const tap=name=>room.getByRole('button',{name,exact:true}).tap();
    const old=()=>tap('更早的日记');
    const open=async()=>{await last.getByText('读一次').tap();await tap('打开选段');};
    await p.locator('[aria-label=第二页]').tap();
    await p.locator('[data-relic-action=airoom]').tap();
    await room.getByText('第1页',{exact:true}).waitFor();
    await p.evaluate(()=>new Promise(ok=>requestAnimationFrame(()=>requestAnimationFrame(()=>ok()))));
    assert.equal(await room.evaluate(el=>el.scrollTop),0);
    await old();
    await last.getByText('敲门查看').tap();
    await last.getByText('撤回').waitFor();
    assert.ok(await room.evaluate(el=>el.scrollTop>500));
    await last.getByText('撤回').tap();
    await last.getByText('敲门查看').tap();
    await tap('敲过的门');
    await room.locator('.pr-filters [aria-pressed=true]').filter({hasText:'敲过的门'}).waitFor();
    await last.waitFor();
    assert.equal(await room.locator('article').count(),1);
    await p.evaluate(()=>testRoom.grant());
    await tap('门开着');
    await last.getByText('你敲过门 · 留给你一小段').waitFor();
    await open();
    await tap('刷新列表');
    assert.equal(await p.evaluate(()=>testRoom.opened),1);
    await p.evaluate(()=>testRoom.grant());
    await tap('刷新');
    await old();
    await open();
    await room.getByText('LAST-PAGE-ONLY').waitFor();
    await tap('合上这篇');
    await last.getByText('门已经合上了').waitFor();
    assert.ok(await room.evaluate(el=>el.scrollTop>500));
    assert.doesNotMatch(await room.textContent(),/LAST-PAGE-ONLY/);
    await tap('门开着');
    await room.getByText('暂时没有开着的门').waitFor();
    assert.equal(await p.evaluate(()=>testRoom.opened),2);
    assert.deepEqual(errors,[]);
  }finally{await browser?.close();server.closeAllConnections();await new Promise(r=>server.close(r));}
});

for(const engine of [chromium,webkit])test('AI room choices · permission, cover, display privacy and revocation in '+engine.name(),{timeout:60000},async()=>{
  const server=createPreview({fixture:false});
  await new Promise(ok=>server.listen(0,'127.0.0.1',ok));
  let browser;
  try {
    const origin='http://127.0.0.1:'+server.address().port;
    browser=await engine.launch();
    const p=await browser.newPage({viewport:{width:320,height:620},timezoneId:'Asia/Singapore',isMobile:true,hasTouch:true,serviceWorkers:'block'});
    await p.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
    const errors=[];p.on('pageerror',e=>errors.push(e.message));p.setDefaultTimeout(6500);
    await p.goto(origin+'/design-preview/?page=desktop');
    await p.locator('[aria-label=第二页]').tap();
    await p.locator('.rd-pager-track').evaluate(el=>Promise.all(el.getAnimations().map(a=>a.finished)));
    await p.evaluate(()=>{
      const f=window.arrange={posts:[],rev:4,items:{},enabled:false,revision:2};
      const item=value=>({provider:'codex',value,session:'night',root:'start',at:1797451200});
      f.choose=(cover,ornament)=>{
        f.rev++;
        f.items={cover:item(cover),ornament:item(ornament),status:item('留盏灯，等唱片转完这一面。'),
          paper:{...item('下雨的时候，把那首大提琴曲再听一次。'),tag:'音乐',day:'2026-12-15'}};
      };
      window.GuitingPrivacy={...window.GuitingPrivacy,sensitive:id=>f.masked&&id==='start'};
      window.GuiTingProviderHost={authenticated:()=>true,request:async(path,opt)=>{
        if(path!=='/app/private-room?choices=1'||opt.cache!=='no-store'||opt.redirect!=='error')throw Error('unexpected route');
        if(opt.body){
          const data=JSON.parse(opt.body);f.posts.push(data);
          if(Object.keys(data).sort().join()!=='action,choices_revision,relationship_id,revision' ||
             data.relationship_id!=='b'.repeat(32)||data.revision!==f.revision||data.choices_revision!==f.rev)
            return new Response('',{status:409});
          f.enabled=data.action==='choices_on';
          if(data.action==='choices_clear')f.items={};
          f.rev++;f.revision++;
        }
        if(f.wait)await new Promise(done=>{f.done=done;});
        return new Response(JSON.stringify({ok:true,contract_version:1,enabled:true,view:'all',more:false,
          relationship_id:'b'.repeat(32),revision:f.revision,
          entries:[{id:'a'.repeat(32),owner:'ai',title:'雨声',offered:false,state:'closed'}],
          choices:{enabled:f.enabled,rev:f.rev,saved:!!Object.keys(f.items).length,items:f.enabled?f.items:{}}}));
      }};
    });
    const room=p.locator('#private-room'),launch=p.locator('[data-relic-action=airoom]');
    const tap=name=>room.getByRole('button',{name,exact:true}).tap();
    const sw=room.getByRole('switch',{name:'允许晏川布置私室',exact:true});
    const checked=value=>sw.and(room.locator('[aria-checked='+value+']')).waitFor();
    const fits=async()=>assert.equal(await room.evaluate(el=>el.scrollWidth<=el.clientWidth+1),true);
    const line=room.getByText('留盏灯，等唱片转完这一面。',{exact:true});
    const back=()=>p.locator('#pr-back').tap();
    await launch.tap();await tap('管理');await checked(false);await fits();
    assert.deepEqual(await p.evaluate(()=>arrange.posts),[]);
    await sw.tap();await checked(true);await back();await room.getByText('雨声',{exact:true}).waitFor();
    assert.equal(await room.locator('.pr-display').count(),0);
    for(const [cover,ornament] of [['vinyl','moth'],['roses','raven'],['chapel','antler'],['desk','bow']]){
      await p.evaluate(([c,o])=>arrange.choose(c,o),[cover,ornament]);await tap('刷新');
      await p.locator('#private-room[data-cover='+cover+'] .pr-ornament[data-kind='+ornament+']').waitFor();
      await room.locator('.pr-ornament').evaluate(img=>img.decode());await line.waitFor();await fits();
      await room.locator('.pr-display summary').tap();
      await room.getByText(/大提琴曲/).waitFor();
    }
    await tap('管理');await sw.tap();await checked(false);await back();await tap('管理');
    assert.equal(await room.getAttribute('data-cover'),null);
    assert.doesNotMatch(await room.textContent(),/留盏灯|大提琴曲/);
    await sw.tap();await checked(true);await back();await line.waitFor();
    await p.evaluate(()=>{arrange.masked=true;window.dispatchEvent(new Event('guiting:privacy-change'));});
    await room.waitFor({state:'hidden'});assert.equal(await room.getAttribute('data-cover'),null);
    assert.equal(await p.locator('#pr-body').textContent(),'');
    await launch.tap();await room.getByText('雨声',{exact:true}).waitFor();
    assert.doesNotMatch(await room.textContent(),/留盏灯|大提琴曲/);
    assert.equal(await room.locator('.pr-ornament').count(),0);
    await p.evaluate(()=>{arrange.masked=false;});await tap('刷新');await line.waitFor();
    await tap('管理');await p.evaluate(()=>arrange.rev++);await sw.tap();
    await room.getByText('许可或日记有变化').waitFor();
    assert.equal(await room.getAttribute('data-cover'),null);
    await tap('刷新列表');await line.waitFor();
    await tap('管理');await tap('清除布置…');await tap('取消');await checked(true);
    await tap('清除布置…');await tap('确认清除布置');await checked(false);await back();
    await room.getByText('雨声',{exact:true}).waitFor();assert.equal(await line.count(),0);
    assert.deepEqual(await p.evaluate(()=>arrange.posts.map(v=>v.action)),['choices_on','choices_off','choices_on','choices_off','choices_clear']);
    await p.evaluate(()=>{arrange.enabled=true;arrange.choose('desk','bow');arrange.items.cover.value='url(https://example.org)';});
    await tap('刷新');await room.getByText('暂时联系不上私室').waitFor();assert.equal(await line.count(),0);
    await p.evaluate(()=>{arrange.choose('roses','moth');arrange.wait=true;});await tap('刷新列表');
    await p.waitForFunction(()=>!!arrange.done);
    await p.evaluate(()=>{window.dispatchEvent(new Event('guiting:auth-change'));arrange.done();});
    await room.waitFor({state:'hidden'});
    assert.equal(await room.locator('.pr-ornament').count(),0);
    assert.equal(await p.evaluate(()=>JSON.stringify(localStorage).includes('留盏灯')),false);
    assert.deepEqual(errors,[]);
  }finally{await browser?.close();server.closeAllConnections();server.close();}
});
