/* AU library. A local bookmark records edition metadata, never manuscript text. */
(() => {
  'use strict';
  const labels = {
    setting:'世界设定', first:'人物一的身份', second:'人物二的身份', bond:'关系', powers:'能力',
    events:'已发生事件', places:'地点', timeline:'时间线', items:'重要道具', rules:'边界与规则', threads:'未完情节'
  };
  const covers = {tide:'潮汐',wood:'鹿角',city:'飞蛾',moon:'月相'};
  const tabs = {book:'设定',read:'长文',tree:'版本树',archive:'归档'};
  const kinds = {new:'新篇',append:'续写',rewrite:'局部改写',branch:'分支'};
  const errors = {
    changed:'另一处已更新。请先复制你的修改，再重新打开这本书。',
    busy:'会话正在同步或回复中，请稍后再切换。', missing:'未找到这本书，请刷新书架。',
    shelf_full:'书架已达 100 本。',versions_full:'这本书已有 500 个版本，请另建一本。',
    setting_required:'请填写世界设定。',book_limit:'设定总计最多 6,000 字，每项最多 2,000 字。',
    draft_limit:'合并后的全文最多 60,000 字。',unchanged:'请写入新内容，或选择开分支保留相同正文。',
    invalid:'请检查名称、正文和所选范围。',open_failed:'没有切换成功，请稍后重新打开这本书。',
    login:'请先在设置中连接归汀，再打开世界书。', unsupported:'当前连接尚未提供世界书服务。'
  };
  const host = () => window.GuitingWorldHost;
  const count = s => Array.from(s).length;
  const current = b => b.versions[b.n - 1];
  const key = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), x => x.toString(16).padStart(2,'0')).join('');
  function node(tag, cls, value) {
    const e = document.createElement(tag);
    if (cls) e.className = 'au-' + cls;
    if (value != null) e.textContent = value;
    return e;
  }
  function group(cls, ...children) {
    const e = node('div',cls);
    e.append(...children);
    return e;
  }
  const note = t => node('p','note',t);
  function button(label, action, cls='button') {
    const e = node('button',cls,label);
    e.type = 'button';
    e.onclick = () => { if (!busy) action(); };
    return e;
  }
  const link = (t,f) => button(t,f,'link');
  const primary = (t,f) => button(t,f,'primary');
  const dialog = node('dialog');
  dialog.id = 'au-dialog';
  dialog.setAttribute('aria-labelledby','au-title');
  const header = node('header','head'), nav = node('nav','tabs'), main = node('div','body');
  const foot = node('footer','actions'), status = node('div','status');
  nav.setAttribute('aria-label','世界书栏目');
  status.setAttribute('role','status');
  dialog.append(header,nav,main,status,foot);
  document.body.append(dialog);
  let epoch=0, busy=false, dirty=false, from='', active=null, returnTo='', back=null, pending;
  function lock(flag) {
    busy = flag;
    dialog.setAttribute('aria-busy',String(flag));
    for (const area of [main,foot,header,nav]) area.inert=flag;
  }
  function dispose() {
    epoch++;
    pending?.abort();
    lock(false);
    dirty=false;
    from='';
    back=null;
    dialog.close();
    for (const area of [header,nav,main,status,foot]) area.replaceChildren();
  }
  function leave(fn) {
    if (busy) return;
    if (!dirty) { fn(); return; }
    status.replaceChildren(group('row',note('修改还没有保存。'),
      link('继续编辑',()=>status.replaceChildren()),
      button('放弃修改',()=>{dirty=false;fn();})));
  }
  dialog.addEventListener('cancel',e=>{e.preventDefault();leave(back||dispose);});
  window.addEventListener('guiting:auth-change',()=>{returnTo='';active=null;dispose();});
  window.addEventListener('beforeunload',e=>{if (dirty) {e.preventDefault();e.returnValue=true;}});
  main.addEventListener('input',()=>{dirty=true;});
  function screen(title, previous=null, extra=null) {
    dirty=false;
    back=previous;
    const heading=node('h2',null,title);
    heading.id='au-title';
    heading.tabIndex=-1;
    const close=button('×',()=>leave(dispose),'icon');
    close.setAttribute('aria-label','关闭世界书');
    header.replaceChildren();
    if (previous) {
      const prev=button('‹',()=>leave(previous),'icon');
      prev.setAttribute('aria-label','上一步');
      header.append(prev);
    }
    header.append(heading);
    if (extra) header.append(extra);
    header.append(close);
    for (const area of [main,nav,status,foot]) area.replaceChildren();
    main.scrollTop=0;
    if (!busy) heading.focus({preventScroll:true});
  }
  async function run(work, fallback='暂时无法同步。请保留修改，重新核对后再试。') {
    if (busy) return;
    const ticket=epoch;
    lock(true);
    status.textContent='正在同步…';
    try {
      if (!host()?.authenticated()) throw Error('login');
      await work();
      if (ticket===epoch && status.textContent==='正在同步…') status.replaceChildren();
    } catch (err) {
      if (ticket!==epoch) return;
      status.textContent=errors[err.message] || fallback;
      if (!main.childElementCount) main.append(button('重新读取',shelf));
    } finally {
      if (ticket===epoch) {
        lock(false);
        if (!dialog.contains(document.activeElement)) header.querySelector('h2')?.focus({preventScroll:true});
      }
    }
  }
  async function request(suffix,body) {
    const ticket=epoch;
    const ctrl=pending=new AbortController();
    const timer=setTimeout(()=>ctrl.abort(),25000);
    try {
      const res=await host().request('/app/au'+suffix,{
        cache:'no-store',signal:ctrl.signal,
        ...(body ? {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)} : {})
      });
      if (res.status===404 && suffix.startsWith('?')) throw Error('unsupported');
      const v=await res.json();
      if (ticket!==epoch || !host().authenticated()) throw Error('login');
      if (!res.ok || v.ok!==true || v.contract_version!==1) throw Error(v.error || 'unsupported');
      return v;
    } finally {
      clearTimeout(timer);
      if (pending===ctrl) pending=null;
    }
  }
  function goTo(b) {
    run(async()=>{
      const ticket=epoch;
      if (from!==host().sessionId()) throw Error('busy');
      if (b.id!==active) {
        const provider=host().provider();
        const r=await request('/open',{id:b.id,rev:b.rev,provider});
        if (r.id!==b.id || r.provider!==provider || !/^au-[0-9a-f]{32}$/.test(r.sid)) throw Error('open_failed');
        if (!active && from && from!=='__legacy__') returnTo=from;
        await host().select(r.sid,from);
      } else await host().select(from,from,true);
      if (ticket===epoch) dispose();
    });
  }
  function returnMain() {
    if (!returnTo) {dispose();host().list();return;}
    run(async()=>{
      const ticket=epoch;
      const check=await request('?sid='+encodeURIComponent(returnTo));
      if (check.active) throw Error('changed');
      await host().select(returnTo,from,true);
      if (epoch===ticket) {returnTo='';dispose();}
    });
  }
  function shelf() {
    run(async()=>{
      const sid=host().sessionId() || '';
      const result=await request('?sid='+encodeURIComponent(sid==='__legacy__'?'':sid));
      if (sid!==(host().sessionId()||'')) throw Error('busy');
      from=sid;
      active=result.active;
      screen('世界书',null,link('＋ 新建',()=>edit()));
      const selected=result.books.find(b=>b.id===active);
      const context=group('row',node('span','context',selected?'当前 · '+selected.title:'当前 · 现实主线'));
      if (active) context.append(button(returnTo?'回到主线':'选择主线',returnMain));
      main.append(context);
      if (!result.books.length) {
        main.append(group('empty',node('span','ornament'),node('h3',null,'写下另一种相遇'),
          note('为一个新世界取名，写下设定。进入它的独立对话时，归汀会自动带上这本书。'),
          primary('创建第一本世界书',()=>edit())));
      } else {
        main.append(note('每个 AU 都有独立对话，进入时自动加载设定。'));
        for (const [i,b] of result.books.entries()) {
          const item=node('article','jacket');
          item.dataset.cover=b.cover;
          const face=button('',()=>readBook(b),'face');
          face.setAttribute('aria-label','打开《'+b.title+'》');
          face.append(node('span','number','AU   /   '+String(i+1).padStart(2,'0')),
            node('strong',null,b.title),node('span','meta','设定 '+b.rev+'   ·   '+(b.total?b.total+' 个长文版本':'尚无长文')));
          const open=button('翻开书页',()=>readBook(b),'turn');
          const talk=button(active===b.id?'回到对话 ↗':'进入对话 ↗',()=>goTo(b),'enter');
          item.append(face,group('jacketfoot',open,talk));
          main.append(item);
        }
      }
    });
  }
  function readBook(b,n,tab='book') {
    run(async()=>{
      const value=await request('/'+b.id+(n==null?'':'?n='+n));
      if (value.id!==b.id || (n!=null && value.n!==n)) throw Error('changed');
      detail(value,tab);
    });
  }
  function field(id,label,value='',lines=0,placeholder='') {
    const el=node(lines?'textarea':'input');
    el.id='au-'+id;
    el.value=value;
    el.autocomplete='off';
    if (lines) el.rows=lines;
    el.placeholder=placeholder;
    const wrap=node('label','input',label);
    wrap.append(el);
    main.append(wrap);
    return el;
  }
  function edit(b) {
    const original=b || {id:key(),title:'',rev:0,cover:'tide',fields:{}};
    const cancel=b?()=>detail(b,'book'):shelf;
    screen(b?'编辑设定':'新建世界书',cancel);
    const title=field('name','世界名称',original.title,0,'例如，雾港来信');
    let cover=original.cover;
    const choices=group('covers');
    for (const [name,label] of Object.entries(covers)) {
      const choice=button(label,()=>{
        cover=name;
        dirty=true;
        for (const child of choices.children) child.setAttribute('aria-pressed',String(child===choice));
      },'cover');
      choice.dataset.cover=name;
      choice.setAttribute('aria-pressed',String(name===cover));
      choices.append(choice);
    }
    main.append(choices,note('名称和世界设定必填。其他细节可以随故事补全。'));
    const inputs={};
    for (const [k,label] of Object.entries(labels)) {
      if (k==='first'||k==='events'||k==='rules') main.append(node('h3',null,{first:'人物',events:'故事',rules:'约定与伏笔'}[k]));
      inputs[k]=field(k,label,original.fields[k]||'',k==='setting'?4:2,k==='setting'?'这里与现实有什么不同？':'');
    }
    const meter=note('');
    const total=()=>Object.values(inputs).reduce((n,e)=>n+count(e.value),0);
    const update=()=>{meter.textContent=total().toLocaleString('en-US')+' / 6,000 字';};
    for (const e of Object.values(inputs)) e.oninput=update;
    update();
    foot.append(meter,primary('保存世界书',()=>{
      if (!title.value.trim()||count(title.value)>60) {status.textContent='请填写 60 字以内的名称。';title.focus();return;}
      if (!inputs.setting.value.trim()) {status.textContent=errors.setting_required;inputs.setting.focus();return;}
      const long=Object.values(inputs).find(e=>count(e.value)>2000);
      if (total()>6000||long) {status.textContent=errors.book_limit;long?.focus();return;}
      const fields=Object.fromEntries(Object.entries(inputs).map(([k,e])=>[k,e.value]));
      run(async()=>{
        const saved=await request('',{id:original.id,rev:original.rev,cover,title:title.value.trim(),fields});
        if (b?.n && saved.n!==b.n) {
          // Editing a world from an older manuscript must not silently select another branch.
          saved.n=b.n;
          saved.text=b.text;
        }
        detail(saved,'book');
        status.textContent='设定已保存，下次发消息时生效。';
      });
    }));
  }
  function detail(b,tab) {
    screen(b.title,shelf);
    for (const [k,title] of Object.entries(tabs)) {
      const t=button(title,()=>detail(b,k),'tab');
      if (k===tab) t.setAttribute('aria-current','page');
      nav.append(t);
    }
    if (tab==='book') {
      const top=group('intro',node('span','number','AU   /   设定 '+b.rev),node('p','prose',b.fields.setting));
      top.dataset.cover=b.cover;
      main.append(top);
      let filled=0;
      for (const [k,label] of Object.entries(labels)) {
        if (k==='setting'||!b.fields[k].trim()) continue;
        main.append(group('fact',node('h4',null,label),node('p','prose',b.fields[k])));
        filled++;
      }
      if (!filled) main.append(note('编辑设定时还可以补充人物、关系、时间线和未完情节。'));
      foot.append(button('编辑设定',()=>edit(b)),primary(active===b.id?'回到对话':'进入对话 ↗',()=>goTo(b)));
    } else if (tab==='archive') showArchive(b);
    else if (!b.n) main.append(group('empty',node('span','ornament'),node('h3',null,'故事从这里开始'),
      note('每次保存都会留下一个可以重读、续写或另开分支的版本。'),primary('写第一篇',()=>compose(b,'new'))));
    else if (tab==='tree') tree(b);
    else {
      const v=current(b);
      const id=window.GuitingHomeData.editionOf(b);
      const saved=window.GuitingHome.hasEdition(id);
      const pin=link(saved?'已收藏此版':'收藏此版',()=>run(async()=>{
        const ticket=epoch;
        // Only the shelf response establishes which book owns this session.
        // A book opened independently does not belong to an unrelated chat.
        await window.GuitingHome.saveEdition(b,active===b.id?from:null);
        if(ticket!==epoch||!pin.isConnected)return;
        pin.textContent='已收藏此版';
        pin.setAttribute('aria-pressed','true');
        status.textContent='已存入本机收藏，可从桌面「收藏 → 长文」回看此版。';
      },'未能保存这版书签，请在收藏页刷新后重试。'));
      pin.classList.add('au-bookmark');
      pin.hidden=!id;
      pin.setAttribute('aria-pressed',String(saved));
      pin.title='在本机保存书名、篇名和版本位置，回看需联网';
      main.append(group('row',note(tag(v)+' · '+v.size.toLocaleString('en-US')+' 字'),link('＋ 新篇',()=>compose(b,'new'))),
        group('row',node('h3','story',v.title),pin),node('div','manuscript',b.text));
      if (v.parent) main.append(link('回看原稿 V'+v.parent,()=>readBook(b,v.parent,'read')));
      foot.append(button('开分支',()=>compose(b,'branch')),button('局部改写',()=>rewrite(b)),primary('续写',()=>compose(b,'append')));
    }
  }
  function tag(v) {
    return 'V'+v.n+' · '+kinds[v.kind]+(v.parent?' · 来自 V'+v.parent:'');
  }
  function tree(b) {
    main.append(group('row',note('共 '+b.versions.length+' 版 · 点版本阅读原稿'),link('＋ 新篇',()=>compose(b,'new'))));
    const children=new Map();
    for (const v of b.versions) {
      if (!children.has(v.parent)) children.set(v.parent,[]);
      children.get(v.parent).push(v);
    }
    function draw(parent,depth,rails=[]) {
      const siblings=children.get(parent)||[];
      for (const [i,v] of siblings.entries()) {
        const more=i+1<siblings.length;
        const row=button('',()=>readBook(b,v.n,'read'),'version');
        row.dataset.depth=String(Math.min(4,depth));
        row.setAttribute('aria-label','阅读 V'+v.n+' '+v.title);
        if (b.n===v.n) row.setAttribute('aria-current','true');
        row.append(node('span','v','V'+v.n),group('vinfo',node('strong',null,v.title),
          note(kinds[v.kind]+(v.parent?' · 来自 V'+v.parent:'')+' · '+v.size+' 字')));
        if (b.n===v.n) row.append(node('span','selected','在读'));
        // Continue a parent's line through every descendant of the earlier sibling.
        for (const level of rails) {
          const rail=node('span','rail');
          rail.dataset.offset=String(Math.min(4,depth)-level);
          rail.setAttribute('aria-hidden','true');
          row.append(rail);
        }
        if (more && depth>0 && depth<=4) row.dataset.more='true';
        main.append(row);
        draw(v.n,depth+1,row.dataset.more ? [...rails,depth] : rails);
      }
    }
    draw(0,0);
    foot.append(button('从 V'+b.n+' 开分支',()=>compose(b,'branch')),primary('阅读 V'+b.n,()=>detail(b,'read')));
  }
  function rewrite(b) {
    screen('选择改写范围',()=>detail(b,'read'));
    main.append(note('长按选取原文，或点下面的段落直接改写。未选中的文字会原样保留。'));
    const source=field('source','原稿 V'+b.n,b.text,7);
    source.readOnly=true;
    const select=(a,z)=>{
      // A browser reports UTF-16 offsets. The server indexes Unicode code points.
      if (a>=z || [a,z].some(i=>/[\udc00-\udfff]/.test(b.text.charAt(i)))) {
        status.textContent='请先选中完整的文字。';
        return;
      }
      compose(b,'rewrite',{piece:b.text.slice(a,z),start:count(b.text.slice(0,a)),end:count(b.text.slice(0,z))});
    };
    const pick=primary('改写选中内容',()=>select(source.selectionStart,source.selectionEnd));
    pick.onpointerdown=e=>e.preventDefault();
    foot.append(pick);
    main.append(node('h3',null,'按段落选择'));
    let pos=0, index=0;
    const more=link('显示更多段落',page);
    function page() {
      more.remove();
      let shown=0;
      while (pos<b.text.length && shown<50) {
        const a=pos, end=b.text.indexOf('\n',a), z=end===-1?b.text.length:end;
        pos=z+1;
        const part=b.text.slice(a,z);
        if (!part.trim()) continue;
        const entry=button('',()=>select(a,z),'passage');
        entry.append(node('span','index',String(++index).padStart(2,'0')),node('span',null,part));
        main.append(entry);
        shown++;
      }
      if (pos<b.text.length) main.append(more);
    }
    page();
  }
  function compose(b,kind,selection) {
    const parent=kind==='new'?0:b.n, original=current(b);
    screen(kind==='branch'?'开分支':kinds[kind],()=>kind==='rewrite'?rewrite(b):detail(b,'read'));
    if (parent) main.append(note('基于 V'+parent+' · 保存后生成新版本，原稿保留。'));
    const initial=kind==='new'?'':original.title;
    const title=field('chapter','篇名',initial,0,'为这段故事取名');
    if (selection) main.append(group('quote',note('原文'),node('p','prose',selection.piece)));
    if (kind==='append') main.append(group('quote',note('承接上文'),node('p','prose',Array.from(b.text).slice(-130).join(''))));
    const text=field('text',({new:'正文',append:'接着写',branch:'分支正文',rewrite:'替换文字'})[kind],
      kind==='branch'?b.text:selection?.piece||'',kind==='rewrite'?6:11,'从这里落笔…');
    const piece=()=>kind==='append'&&text.value&&!b.text.endsWith('\n')&&!text.value.startsWith('\n')?'\n\n'+text.value:text.value;
    const size=()=>count(piece())+({new:0,append:original?.size,branch:0,rewrite:original?.size-(selection?.end-selection?.start)})[kind];
    const meter=note('');
    text.oninput=()=>{meter.textContent='全文 '+size().toLocaleString('en-US')+' 字';};
    text.oninput();
    foot.append(meter,primary(kind==='branch'?'保存分支':'保存新版本',()=>{
      if (!title.value.trim()||count(title.value)>60) {status.textContent='请填写 60 字以内的篇名。';title.focus();return;}
      if (size()>60000) {status.textContent=errors.draft_limit;return;}
      if ((kind!=='rewrite'&&!text.value.trim())||selection?.piece===text.value||!size()) {
        status.textContent=errors.unchanged;return;
      }
      run(async()=>{
        const v=await request('/'+b.id+'/versions',{kind,parent,tip:b.versions.length,rev:b.rev,
          title:title.value.trim(),text:piece(),start:selection?.start||0,end:selection?.end||0});
        detail(v,'read');
        status.textContent='已保存 V'+v.n+(parent?'，原稿 V'+parent+' 可在版本树查看。':'。');
      });
    }));
  }
  function download(b) {
    const chunks=['# '+b.title,'归汀 AU · '+b.id+' · 设定 '+b.rev];
    for (const [k,label] of Object.entries(labels)) if (b.fields[k]) chunks.push('## '+label,b.fields[k]);
    if (b.n) chunks.push('## '+current(b).title,tag(current(b)),b.text);
    const uri=URL.createObjectURL(new Blob([chunks.join('\n\n')+'\n'],{type:'text/markdown;charset=utf-8'}));
    const a=node('a');
    a.href=uri;
    a.download='AU-'+b.id.slice(0,8)+'-R'+b.rev+'-V'+b.n+'.md';
    a.click();
    setTimeout(()=>URL.revokeObjectURL(uri),30000);
  }
  function showArchive(b) {
    const messages={
      saved:'已存入 Notion', pending:'正在核对，请勿重复提交。',unknown:'未收到明确回执，请先在 Notion 核对。不会自动重发。',
      rejected:'Notion 未接受这次归档。请确认授权和目标页后重试。',
      unconfigured:'尚未连接 Notion，没有发送内容。你可以先下载 Markdown。'
    };
    const receipt=b.exports.find(r=>r.n===b.n&&r.rev===b.rev);
    const summary='设定 '+b.rev+(b.n?' ＋ 长文 V'+b.n:'');
    main.append(node('h3',null,'完整归档'),group('quote',node('strong',null,summary),
      note(b.n?current(b).title+' · '+current(b).size+' 字':'仅世界书，暂无长文')),
      note('默认存入 Notion。只发送当前设定和选定的全文，不包含聊天、其他分支或草稿。'));
    if (b.n && current(b).book_rev!==b.rev) main.append(note('这篇长文写于设定 '+current(b).book_rev+'，归档会使用目前的设定 '+b.rev+'。'));
    if (receipt) main.append(node('p','result',messages[receipt.status]||'状态待核对'));
    const refresh=()=>readBook(b,b.n,'archive');
    if (!receipt || ['unconfigured','rejected'].includes(receipt.status)) {
      const commit=()=>run(async()=>{
        const saved=await request('/'+b.id+'/archive',{destination:'notion',rev:b.rev,n:b.n});
        detail(saved,'archive');
      },'未能确认归档结果，请刷新归档记录后核对。');
      foot.append(primary('存入 Notion',()=>{
        status.replaceChildren(note('确认将「'+b.title+'」的'+summary+' 存入 Notion？'),
          group('row',link('取消',()=>status.replaceChildren()),primary('确认归档',commit)));
      }));
    } else foot.append(button('刷新归档记录',refresh));
    foot.prepend(button('下载 Markdown',()=>download(b)));
    if (b.exports.length) {
      main.append(node('h3',null,'归档记录'));
      for (const r of b.exports) {
        const row=group('receipt',node('strong',null,'设定 '+r.rev+(r.n?' · V'+r.n:'')));
        if (r.status==='saved'&&/^https:\/\/www\.notion\.so\/[0-9a-f]{32}$/.test(r.page)) {
          const a=node('a','link','打开 Notion ↗');
          a.href=r.page;a.target='_blank';a.rel='noopener noreferrer';
          row.append(a);
        } else row.append(note(r.status==='saved'?'链接待核对':messages[r.status]||'待核对'));
        main.append(row);
      }
    }
  }
  // Read only the saved edition. Opening a bookmark must not open an AU
  // conversation, change its active branch, or fall back to the current tip.
  async function openEdition(item,isCurrent){
    const data=window.GuitingHomeData;
    if(dialog.open||busy||!isCurrent()||item.version!==3||!data.isFavorite(item))throw Error('reference_changed');
    const {bookId,n}=item.source,ticket=epoch;
    screen(item.title,dispose);
    main.append(note('收藏的长文 · V'+n));
    foot.append(primary('返回收藏',dispose));
    dialog.showModal();
    await run(async()=>{
      const b=await request('/'+bookId+'?n='+n);
      if(!await data.sameEdition(item,b))throw Error('edition_changed');
      if(ticket!==epoch||!dialog.open)return;
      if(!isCurrent()){dispose();return;}
      screen(item.title,dispose);
      main.append(note('收藏的长文 · V'+n),node('h3','story',item.chapter),node('div','manuscript',b.text));
      foot.append(primary('返回收藏',dispose));
    },'未能核对收藏的版本。请确认网络或原文是否仍可用。');
  }
  window.GuitingWorldReader=Object.freeze({open:openEdition});
  document.querySelectorAll('[data-open-worlds]').forEach(e=>e.addEventListener('click',()=>{
    if (dialog.open) return;
    screen('世界书');
    dialog.showModal();
    shelf();
  }));
})();
