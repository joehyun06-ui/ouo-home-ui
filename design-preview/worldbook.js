/* AU library. A local bookmark records edition metadata, never manuscript text. */
(() => {
  'use strict';
  const labels = {
    setting:'世界设定', first:'我的身份', second:'晏川的身份', bond:'关系', powers:'能力',
    events:'共同的过去', places:'地点', timeline:'时间线', items:'重要道具', rules:'边界与规则', threads:'未完情节'
  };
  const covers = {tide:'潮汐',wood:'鹿角',city:'飞蛾',moon:'月相'};
  const tabs = {book:'设定',time:'时光带',read:'长文',tree:'版本树',archive:'归档'};
  const kinds = {new:'新篇',append:'续写',rewrite:'局部改写',branch:'分支'};
  const errors = {
    draft_invalid:'没有收到完整的设定。灵感还在，可以改一改或自己写。',
    draft_unavailable:'这次没收到完整草稿，可能已产生用量。灵感仍在，不会自动重试。',
    lore_invalid:'每行用「关键词｜设定」填写。最多 32 行，每行 8 个关键词，设定最多 420 字。',
    changed:'另一处已更新。请先复制你的修改，再重新打开这本书。',
    busy:'会话正在同步或回复中，请稍后再切换。', missing:'未找到这本书，请刷新书架。',
    shelf_full:'书架已达 100 本。',versions_full:'这本书已有 500 个版本，请另建一本。',
    setting_required:'请填写世界设定。',book_limit:'设定总计最多 6,000 字，每项最多 2,000 字。',
    draft_limit:'合并后的全文最多 60,000 字。',unchanged:'请写入新内容，或选择开分支保留相同正文。',
    invalid:'请检查名称、正文和所选范围。',open_failed:'没有切换成功，请稍后重新打开这本书。',
    login:'请先在设置中连接归汀，再打开「别处的我们」。', unsupported:'当前连接尚未提供「别处的我们」。'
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
  nav.setAttribute('aria-label','别处的我们栏目');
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
  window.addEventListener('guiting:auth-change',()=>{returnTo='';active=null;clearTitle();dispose();});
  window.addEventListener('beforeunload',e=>{if (dirty) {e.preventDefault();e.returnValue=true;}});
  main.addEventListener('input',()=>{dirty=true;});
  function screen(title, previous=null, extra=null) {
    dirty=false;
    back=previous;
    const heading=node('h2',null,title);
    heading.id='au-title';
    heading.tabIndex=-1;
    const close=button('×',()=>leave(dispose),'icon');
    close.setAttribute('aria-label','关闭别处的我们');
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
    const timer=setTimeout(()=>ctrl.abort(),suffix==='/draft'?115000:25000);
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
    run(()=>selectBook(b));
  }
  async function selectBook(b) {
      const ticket=epoch;
      if (from!==host().sessionId()) throw Error('busy');
      if (b.id!==active) {
        const provider=host().provider();
        const r=await request('/open',{id:b.id,rev:b.rev,provider});
        if (r.id!==b.id || r.provider!==provider || !/^au-[0-9a-f]{32}$/.test(r.sid)) throw Error('open_failed');
        if (!active && from && from!=='__legacy__') returnTo=from;
        remember(r.sid,returnTo);
        await host().select(r.sid,from);
      } else await host().select(from,from,true);
      if (ticket===epoch) dispose();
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
      if(active&&!returnTo)returnTo=remembered(sid);
      screen('别处的我们',null,link('＋ 手写',()=>edit()));
      const selected=result.books.find(b=>b.id===active);
      const context=group('row',node('span','context',selected?'当前 · '+selected.title:'当前 · 现实主线'));
      if (active) context.append(button(returnTo?'回到主线':'选择主线',returnMain));
      if(selected&&showing?.sid===sid){showing.title=selected.title;drawTitle();}
      main.append(context);
      const start=button('',()=>idea(),'begin');
      start.append(group('startcopy',node('strong',null,'一句话创建'),node('span',null,'从一个「如果」开始')),node('span','arrow','↗'));
      main.append(start);
      if (!result.books.length) {
        main.append(group('empty',node('span','ornament'),node('h3',null,'写下另一种相遇'),
          note('每个世界都有自己的过去。哪怕隔了很久，也能从上次停下的地方继续。')));
      } else {
        main.append(note('每个世界独立保存，API 和 Codex 各有一条故事线。'));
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
  const modes={none:'都不记得',ai:'只有晏川记得',user:'只有我记得',both:'我们都记得'};
  const stateNames={clock:'时间',place:'地点',bond:'关系',mood:'晏川的心情',event:'此刻',threads:'还没说完'};
  const extras={meeting:'相遇的契机',opening:'开场',lore:'按需出现的设定'};
  const blank={mode:'none',recall:'',meeting:'',opening:'',lore:''};
  const providerName=()=>host().provider()==='codex'?'Codex':'API';
  function idea(initial='') {
    screen('一句话创建',shelf);
    const prompt=field('idea','如果我们……',initial,4,'如果我们在海边的小城开一家只在夜里营业的书店呢？');
    main.append(note('用当前的 '+providerName()+' 起草背景、两个人的身份、相遇和开场。只发送这句灵感，不带入聊天。'),
      note('可以先改好再进入。保存之前，草稿只在这一页。'));
    foot.append(button('自己写',()=>leave(()=>edit())),primary('帮我起草',()=>{
      const text=prompt.value.trim();
      if(!text||count(text)>600){status.textContent='写下一句灵感吧，最多 600 字。';prompt.focus();return;}
      if(!from||from!==host().sessionId()){status.textContent=errors.busy;return;}
      run(async()=>{
        status.textContent=providerName()+' 正在起草，灵感会留在这里。';
        const res=await request('/draft',{sid:from,provider:host().provider(),idea:text,request:key()});
        if(host().sessionId()!==from)throw Error('busy');
        edit(null,res.draft,()=>idea(text));
      });
    }));
  }
  function setupProfile(p) {
    let mode=p.mode;
    const choices=group('modes');
    main.append(node('h3',null,'谁记得现实中的彼此？'),choices);
    const recall=field('recall','允许晏川记得的事',p.recall,3,'只写想带进来的事，最多 800 字。');
    const explain=note('');
    main.append(explain);
    function paint(){
      const knows=mode==='ai'||mode==='both';
      recall.parentElement.hidden=!knows;
      explain.textContent=knows?'只带入你在这里写下的现实记忆。主线聊天和私密记录不会自动带入。':
        '晏川只知道世界里的事。切换设定不会抹去本世界已经说过的话。';
      for(const child of choices.children)child.setAttribute('aria-pressed',String(child.dataset.key===mode));
    }
    for(const [k,label] of Object.entries(modes)){
      const item=button(label,()=>{mode=k;dirty=true;paint();},'mode');
      item.dataset.key=k;
      choices.append(item);
    }
    paint();
    return ()=>({mode,recall:recall.value});
  }
  function timeline(b,before=0,previous=[]) {
    run(async()=>{
      const params=new URLSearchParams({provider:host().provider()});
      if(active===b.id&&from)params.set('sid',from);
      if(before)params.set('before',String(before));
      const res=await request('/'+b.id+'/scenes?'+params);
      if(res.rev!==b.rev||from!==host().sessionId())throw Error('changed');
      detail(b,'time');
      const points=[...previous,...res.points];
      main.append(group('row',node('h3',null,'状态板'),note(providerName()+' · 本线')));
      const board=group('board');
      for(const [k,label] of Object.entries(stateNames)){
        if(res.state[k])board.append(group('fact',node('h4',null,label),node('p','prose',res.state[k])));
      }
      main.append(board.childElementCount?board:note('随着故事展开，时间、地点和关系会在这里更新。'));
      main.append(node('h3',null,'时光带'));
      if(!points.length){
        if(b.profile?.opening)main.append(group('quote',note('开场'),node('p','prose',b.profile.opening)));
        main.append(note('聊完第一轮，故事就从这里开始。API 和 Codex 各自延续。'));
      }else{
        main.append(note('点开一幕可以重读。勾选相邻或分散的几幕，按时间顺序整理成一篇。'));
      }
      const selected=new Set();
      const composeButton=button('整理成篇',()=>{
        if(!selected.size){status.textContent='先选一幕喜欢的故事。';return;}
        const ordered=points.filter(item=>selected.has(item.id)).reverse();
        const text=ordered.map(p=>'你\n'+p.question+'\n\n我\n'+p.answer).join('\n\n· · ·\n\n');
        if(count(text)>60000){status.textContent='篇幅超过 60,000 字了，请少选几幕。';return;}
        compose(b,'new',null,{text,title:b.title.slice(0,36)+' · 第 '+(b.versions.filter(v=>v.kind==='new').length+1)+' 章'});
      });
      function select(p,el){
        if(selected.has(p.id))selected.delete(p.id);
        else selected.add(p.id);
        el.setAttribute('aria-pressed',String(selected.has(p.id)));
        el.textContent=selected.has(p.id)?'已选':'选取';
        composeButton.textContent='整理成篇'+(selected.size?' · '+selected.size:'');
        status.textContent='';
      }
      const stream=group('stream');
      main.append(stream);
      for(const p of points){
        const row=node('article','moment');
        const toggle=button('选取',()=>select(p,toggle),'pick');
        toggle.setAttribute('aria-pressed','false');
        const date=new Date(p.ts);
        const when=Number.isFinite(date.getTime())?date.toLocaleDateString('zh-CN',{month:'short',day:'numeric',year:'numeric'}):'此刻';
        row.append(group('row',note(when+' · '+(p.derived?'剧情摘要':'原文摘录')),toggle));
        const more=node('details','unfold');
        more.append(node('summary',null,p.summary),
          note('你'),node('p','prose',p.question),note('晏川'),node('p','prose',p.answer));
        if(p.clipped)more.append(note('这一幕较长，预览及成篇仅收录摘选。完整原文仍在对话里。'));
        more.append(group('row',
          link('写进共同的过去',()=>{
            edit(b);
            const input=main.querySelector('#au-events');
            input.value=[input.value,p.summary].filter(Boolean).join('\n');
            input.dispatchEvent(new Event('input',{bubbles:true}));
            input.scrollIntoView({block:'center'});
            status.textContent='确认后保存，这段过去会随设定一直带入。';
          }),
          link('从这一幕另开世界 ↗',()=>run(async()=>{
          const out=await request('/'+b.id+'/branch',{sid:res.sid,point:p.id});
          edit(null,out.draft,()=>timeline(b),true);
        }))));
        row.append(more);
        stream.append(row);
      }
      if(res.more)main.append(button('更早的故事',()=>{
        if(selected.size){status.textContent='先整理已选片段或取消选择，再翻到前一页。';return;}
        timeline(b,points.at(-1).id,points);
      }));
      if(points.length)foot.append(composeButton);
      foot.append(primary(active===b.id?'回到对话 ↗':'进入对话 ↗',()=>goTo(b)));
    });
  }


  function edit(b,seed,onBack,isBranch=false) {
    const original=b || {id:key(),title:'',rev:0,cover:'tide',fields:{},...seed};
    const cancel=b?()=>detail(b,'book'):onBack||shelf;
    screen(b?'编辑设定':seed?(isBranch?'另一条路':'世界草稿'):'新建世界',cancel);
    if(seed){
      dirty=true;
      main.append(note(isBranch?'只承接到所选一幕，带上当时的设定、前情和最后一段回应。保存后会多一个独立世界。':
        '这是第一稿。你可以先改一改，也可以直接保存进入。'));
    }
    const profile={...blank,...original.profile};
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
    main.append(choices);
    const memory=setupProfile(profile);
    let meeting,opening;
    if(!seed)main.append(note('名称和世界设定必填。其他细节可以随故事补全。'));
    const inputs={};
    for (const [k,label] of Object.entries(labels)) {
      if (k==='first'||k==='events'||k==='rules') main.append(node('h3',null,{first:'人物',events:'故事',rules:'约定与伏笔'}[k]));
      if(k==='powers'){
        meeting=field('meeting',extras.meeting,profile.meeting,2);
        opening=field('opening',extras.opening,profile.opening,4,'第一句话从哪里开始？');
        main.append(node('h3',null,'世界细节'));
      }
      inputs[k]=field(k,label,original.fields[k]||'',k==='setting'?4:2,k==='setting'?'这里与现实有什么不同？':'');
    }
    const lore=field('lore',extras.lore,profile.lore,3,'每行一条，例如「钟楼、塔楼｜整点时钟会倒着走」');
    main.append(note('关键词用顿号分开。只在你的消息或上一幕提到时，才会加载这一条。'));
    const meter=note('');
    const total=()=>Object.values(inputs).reduce((n,e)=>n+count(e.value),0);
    const update=()=>{meter.textContent=total().toLocaleString('en-US')+' / 6,000 字';};
    for (const e of Object.values(inputs)) e.oninput=update;
    update();
    function save(enter){
      const profile={...memory(),opening:opening.value,meeting:meeting.value,lore:lore.value};
      for(const [k,n] of Object.entries({recall:800,opening:1200,meeting:500,lore:2600})){
        if(count(profile[k])>n){status.textContent=(extras[k]||'现实记忆')+'最多 '+n+' 字。';return;}
      }
      if (!title.value.trim()||count(title.value)>60) {status.textContent='请填写 60 字以内的名称。';title.focus();return;}
      if (!inputs.setting.value.trim()) {status.textContent=errors.setting_required;inputs.setting.focus();return;}
      const long=Object.values(inputs).find(e=>count(e.value)>2000);
      if (total()>6000||long) {status.textContent=errors.book_limit;long?.focus();return;}
      const fields=Object.fromEntries(Object.entries(inputs).map(([k,e])=>[k,e.value]));
      run(async()=>{
        const saved=await request('',{id:original.id,rev:original.rev,cover,title:title.value.trim(),fields,profile});
        if (b?.n && saved.n!==b.n) {
          // Editing a world from an older manuscript must not silently select another branch.
          saved.n=b.n;
          saved.text=b.text;
        }
        if(active===saved.id&&showing?.sid===from){
          Object.assign(showing,{title:saved.title,opening:profile.opening,rev:saved.rev});
          drawTitle();
        }
        detail(saved,'book');
        status.textContent='设定已保存，下次发消息时生效。';
        if(enter)await selectBook(saved);
      });
    }
    foot.append(meter,button('保存',()=>save(false)));
    if(!b)foot.append(primary('保存并进入',()=>save(true)));

  }
  function detail(b,tab) {
    screen(b.title,shelf);
    for (const [k,title] of Object.entries(tabs)) {
      const t=button(title,()=>k==='time'?timeline(b):detail(b,k),'tab');
      if (k===tab) t.setAttribute('aria-current','page');
      nav.append(t);
    }
    if(tab==='time')return;
    if (tab==='book') {
      const top=group('intro',node('span','number','AU   /   设定 '+b.rev),node('p','prose',b.fields.setting));
      top.dataset.cover=b.cover;
      main.append(top);
      const p={...blank,...b.profile};
      main.append(group('fact',node('h4',null,'现实记忆'),node('p','prose',modes[p.mode])));
      for(const [k,label] of Object.entries(extras)){
        if(p[k])main.append(group('fact',node('h4',null,label),node('p','prose',p[k])));
      }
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
  function compose(b,kind,selection,episode) {
    const parent=kind==='new'?0:b.n, original=current(b);
    screen(kind==='branch'?'开分支':kinds[kind],()=>kind==='rewrite'?rewrite(b):episode?timeline(b):detail(b,'read'));
    if(episode){dirty=true;main.append(note('按时间顺序摘录了选中的场景。可以自由改写，保存后原对话仍在。'));}
    if (parent) main.append(note('基于 V'+parent+' · 保存后生成新版本，原稿保留。'));
    const initial=kind==='new'?(episode?.title||''):original.title;
    const title=field('chapter','篇名',initial,0,'为这段故事取名');
    if (selection) main.append(group('quote',note('原文'),node('p','prose',selection.piece)));
    if (kind==='append') main.append(group('quote',note('承接上文'),node('p','prose',Array.from(b.text).slice(-130).join(''))));
    const text=field('text',({new:'正文',append:'接着写',branch:'分支正文',rewrite:'替换文字'})[kind],
      kind==='branch'?b.text:episode?.text||selection?.piece||'',kind==='rewrite'?6:11,'从这里落笔…');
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
    if(b.profile){
      chunks.push('## 现实记忆',modes[b.profile.mode]);
      for(const [k,name] of Object.entries(extras))if(b.profile[k])chunks.push('## '+name,b.profile[k]);
    }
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
      note(b.n?current(b).title+' · '+current(b).size+' 字':'仅基础设定，暂无长文')),
      note('默认存入 Notion。只发送基础设定和所选长文。现实记忆、开场、按需设定、聊天与草稿不随书归档。'));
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
  // Only a session pointer survives a reload. Revalidate it before leaving fiction.
  let showing=null, generation=0;
  const opening=node('aside','first-page');
  opening.hidden=true;
  document.getElementById('messages')?.before(opening);
  function remember(id,sid){
    if(!id||!sid)return;
    try{sessionStorage.setItem('gt-au-home:'+id,sid);}catch{}
  }
  function remembered(id){
    try{return sessionStorage.getItem('gt-au-home:'+id)||'';}catch{return '';}
  }
  function clearTitle(){
    generation++;
    showing=null;
    opening.hidden=true;
    opening.replaceChildren();
    document.getElementById('au-return')?.remove();
  }
  async function home(sid){
    if(busy||dialog.open||sid!==host().sessionId())return;
    const target=returnTo||remembered(sid);
    const ticket=generation;
    if(!target||!host().available?.(target)){host().list();return;}
    try{
      const check=await host().request('/app/au?sid='+encodeURIComponent(target),{cache:'no-store'});
      const value=await check.json();
      if(generation!==ticket||host().sessionId()!==sid)return;
      if(!check.ok||!value.ok||value.active){host().list();return;}
      await host().select(target,sid,true);
    }catch{if(generation===ticket)host().toast?.(errors.busy);}
  }
  function drawTitle(){
    const current=showing, h=document.getElementById('chat-name');
    if(!current||!h||host()?.sessionId()!==current.sid||!current.title)return;
    const el=button('',()=>home(current.sid),'return');
    el.id='au-return';
    el.setAttribute('aria-label',current.title+'，回到现实主线');
    el.append(node('span',null,current.title),node('small',null,'回家 ↩︎'));
    h.replaceChildren(el);
    const text=current.empty?current.opening:'';
    opening.hidden=!text;
    if(text&&opening.dataset.key!==current.sid+':'+current.rev){
      opening.dataset.key=current.sid+':'+current.rev;
      opening.replaceChildren(node('small',null,'序 · '+current.title),node('p',null,text));
    }
  }
  async function hydrate(target){
    const sid=target.sid, ticket=generation;
    const get=async path=>{
      const res=await host().request('/app/au'+path,{cache:'no-store'});
      const data=await res.json();
      if(!res.ok||!data.ok||ticket!==generation||host().sessionId()!==sid)throw Error('changed');
      return data;
    };
    try{
      const shelf=await get('?sid='+encodeURIComponent(sid));
      const book=shelf.books.find(b=>b.id===shelf.active);
      if(!book)return;
      Object.assign(target,{title:book.title,id:book.id,rev:book.rev});
      drawTitle();
      if(!target.empty)return;
      const value=await get('/'+book.id);
      target.opening=value.profile?.opening||'';
      drawTitle();
    }catch{/* The next open of the shelf refreshes an unavailable title. */}
  }
  function paint(sid,root,title,messages){
    const same=showing?.sid===sid;
    const world=messages.at(-1)?.meta?.web_context_v1?.world||messages.at(-2)?.meta?.web_context_v1?.world;
    if(!same){
      if(showing)clearTitle();
      delete opening.dataset.key;
      if(![sid,root].some(id=>/^au-[a-f0-9]{32}$/.test(id))&&!world&&!/^AU · /.test(title))return;
      showing={sid,empty:!messages.length,title:world?.title||title.replace(/^AU · /,''),id:world?.id};
      returnTo=remembered(sid)||remembered(root);
      void hydrate(showing);
    }
    showing.empty=!messages.length;
    drawTitle();
  }
  window.GuitingElsewhere=Object.freeze({paint,clear:clearTitle});
  window.addEventListener('guiting:privacy-change',()=>{
    clearTitle();
    if(dialog.open)dispose();
  });

  window.GuitingWorldReader=Object.freeze({open:openEdition});
  document.querySelectorAll('[data-open-worlds]').forEach(e=>e.addEventListener('click',()=>{
    if (dialog.open) return;
    screen('别处的我们');
    dialog.showModal();
    shelf();
  }));
})();
