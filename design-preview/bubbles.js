/* Owner-only conversation snapshots. No persistent browser store, public URLs or background sync. */
(()=>{
  'use strict';
  const el=(tag,cls='',text='')=>{
    const node=document.createElement(tag);node.className=cls;node.textContent=text;return node;
  };
  const group=(cls,...kids)=>{const n=el('div',cls);n.append(...kids);return n;};
  const row=(...kids)=>group('keep-actions',...kids);
  const hint=text=>el('p','keep-caption',text);
  const button=(label,run,cls='')=>{
    const b=el('button',cls,label);b.type='button';b.onclick=run;return b;
  };
  const tabs=(inside,list,bubbles)=>{
    const bar=group('bb-tabs',button('列表',list),button('泡泡',bubbles));
    bar.setAttribute('role','group');bar.setAttribute('aria-label','深度收藏视图');
    [...bar.children].forEach((b,i)=>b.setAttribute('aria-pressed',String(!!i===inside)));
    return bar;
  };
  const allowed=(owner,sid)=>{
    const p=window.GuitingPrivacy;
    return !!sid&&!!owner?.request&&!p.locked&&!p.sensitive(sid)&&!p.sensitive(owner.client.conversationOf(sid));
  };
  const available=(owner,sid)=>allowed(owner,sid)&&sid!==window.GuitingChat.LEGACY&&
    owner.client.state.sessions.some(x=>x.id===sid||x.id===owner.client.conversationOf(sid));
  const date=t=>new Date(t).toLocaleDateString('zh-CN',{year:'numeric',month:'numeric',day:'numeric'});
  const author=x=>x==='user'?'我':'晏川';
  const title=t=>el('h3','keep-subtitle',t);
  const key=()=>crypto.randomUUID().replaceAll('-','');
  const field=(label,max,value='',lines=0)=>{
    const input=el(lines?'textarea':'input');input.maxLength=max;input.autocomplete='off';
    input.value=value;input.spellcheck=false;if(lines)input.rows=lines;
    const wrap=el('label','bb-field',label);wrap.append(input);return {wrap,input};
  };
  const check=text=>{
    const input=el('input');input.type='checkbox';input.autocomplete='off';
    const wrap=el('label','bb-check');wrap.append(input,el('span','',text));return {wrap,input};
  };
  const messages={
    unavailable:'请回到原对话的当前版本再试。',source_changed:'原话已更改或无法用于泡泡，请重新选取。已存的内容仍保留。',
    stale:'另一处已更新，请返回后重新打开。',duplicate:'这次保存已提交，请返回泡泡查看。',missing:'这颗泡泡或其中的内容已移除。',
    image:'无法读取这张照片，请重新选择。',storage_full:'照片空间不足。',busy:'正在处理照片，请稍后再试。',
    too_large:'内容太长或照片太大，请少选一些。',full:'已达到数量上限。',invalid:'请检查所选内容再试。'
  };
  const explain=e=>messages[e.message]||'暂时没能确认结果，请检查连接后重新打开。';
  const stamp=b=>author(b.author)+'珍藏 · '+date(b.created)+' · '+b.lines.length+' 句';
  const categories=['日常','心动','想念','约定','玩笑','纪念'];
  function annotations(b,changed){
    const category=field('分类',20,b.category||'');
    category.input.placeholder='选择下方分类，或自己取名';
    const reason=field('我的珍藏理由 · 选填',600,b.my_reason||'',2);
    reason.input.placeholder='为什么想留住这一刻？';
    const choices=group('bb-labels');
    const update=()=>{
      for(const n of choices.children)n.setAttribute('aria-pressed',String(n.textContent===category.input.value.trim()));
    };
    for(const name of categories)choices.append(button(name,()=>{
      category.input.value=category.input.value.trim()===name?'':name;update();changed();
    }));
    category.input.oninput=()=>{update();changed();};
    reason.input.oninput=changed;update();
    return {wrap:group('bb-notes',category.wrap,choices,reason.wrap),
      values:()=>({category:category.input.value.trim(),my_reason:reason.input.value}),
      dirty:()=>category.input.value!==(b.category||'')||reason.input.value!==(b.my_reason||'')};
  }
  function mount({owner,page,heading,status,home,close,seed,active,sid:chosen}){
    let life,previous=home,dirty=false,saving=false,closed=false,zoom;
    let items=[],oldest=[],cursor='',now=0,batch=0,query='',catalog=false,filter='';
    let drawer=false,category=null;
    const urls=new Set();
    const current=s=>!closed&&active()&&s&&!s.aborted;
    function release(){
      life?.abort();zoom?.();
      for(const u of urls)URL.revokeObjectURL(u);
      urls.clear();page.inert=false;
    }
    function enter(label,back=home){
      release();life=new AbortController();previous=back;dirty=false;
      heading.textContent=label;status.textContent='';page.replaceChildren();page.scrollTop=0;
      heading.focus({preventScroll:true});return life.signal;
    }
    const abandon=()=>!dirty||window.confirm('放弃还没保存的内容？');
    function back(){
      if(saving)return;
      if(zoom)return zoom();
      if(abandon())previous();
    }
    function say(text){if(current(life?.signal))status.textContent=text;}
    async function request(q,files=[],signal=life.signal){
      const controller=new AbortController(),abort=()=>controller.abort();
      signal.addEventListener('abort',abort,{once:true});
      const timeout=setTimeout(abort,files.length?65000:20000);
      try{
        if(!current(signal)||q.sid&&!allowed(owner,q.sid))throw Error('unavailable');
        let body=JSON.stringify(q);
        if(files.length){
          const form=new FormData();form.append('data',body);
          for(const file of files)form.append('photo',file,'photo.jpg');
          body=form;
        }
        const res=await owner.request('/app/bubbles',{method:'POST',cache:'no-store',referrerPolicy:'no-referrer',
          redirect:'error',headers:files.length?{}:{'Content-Type':'application/json'},body,signal:controller.signal});
        if(res.status===401||res.status===403){
          if(current(signal))close();
          throw Error();
        }
        if(q.op==='photo'&&res.ok){
          const blob=await res.blob();
          if(!blob.size||blob.size>8*1024*1024||blob.type!=='image/jpeg')throw Error('image');
          return blob;
        }
        const data=await res.json();
        if(!res.ok||!data?.ok||q.op==='photo')throw Error(data?.error);
        if(data.item&&!allowed(owner,data.item.sid))throw Error('unavailable');
        return data;
      }finally{clearTimeout(timeout);signal.removeEventListener('abort',abort);}
    }
    async function save(q,files=[],done=detail){
      const signal=life.signal;
      if(!current(signal)||saving)return;
      saving=true;page.inert=true;say('正在保存…');
      try{
        const result=await request(q,files,signal);
        if(!current(signal))return;
        dirty=false;say('');done(result.item||result);
      }catch(e){if(current(signal))say(explain(e));}
      finally{saving=false;if(!closed)page.inert=false;}
    }
    function act(b,op,extra={},files=[],done){
      if(!allowed(owner,b.sid)||!abandon())return;
      save({op,id:b.id,rev:b.rev,...extra},files,done);
    }
    async function open(id,backTo=gallery){
      const signal=enter('泡泡',backTo);
      page.append(hint('正在打开…'));
      try{
        const r=await request({op:'open',id});
        if(current(signal))detail(r.item,backTo);
      }catch(e){if(current(signal))page.replaceChildren(hint(explain(e)),button('重试',()=>open(id,backTo)));}
    }

    // Only a bubble deliberately opened counts as touched. Listing and long presses never renew it.
    function orb(b,[x,y,d],i){
      const fog=Math.min(1,Math.max(0,((now-b.touched)/86400000-3)/80));
      const n=button('',()=>open(b.id),'bb-orb');
      n.style.cssText='--x:'+x+'%;--y:'+(y+fog*1.8)+'%;--d:'+d+'%;--mist:'+fog+';--delay:'+(-i*1.73)+'s';
      n.setAttribute('aria-label',b.title+'，'+author(b.author)+'珍藏，'+b.lines+'句');
      const meta=[author(b.author),b.photos?'图':null,b.pending?'待回':null].filter(Boolean).join(' · ');
      n.append(group('bb-glass',el('strong','',b.title),el('small','',meta)));
      let timer,held=false;
      n.onpointerdown=()=>{
        held=false;clearTimeout(timer);
        timer=setTimeout(()=>{held=true;n.classList.add('bb-close');},360);
      };
      n.onpointerup=n.onpointerleave=n.onpointercancel=()=>{clearTimeout(timer);n.classList.remove('bb-close');};
      n.oncontextmenu=e=>e.preventDefault();
      n.onclick=e=>{if(!held||!e.detail)open(b.id);held=false;};
      return n;
    }
    function floatView(){
      const pool=el('div','bb-pool');
      const layout=[[26,16,40],[77,10,26],[66,32,34],[18,42,26],[87,53,23],
        [46,57,30],[16,71,23],[73,78,32],[37,89,23]];
      const spare=[[],[[50,43,57]],[[33,27,52],[68,65,43]],[[28,23,47],[72,47,43],[33,75,36]]];
      const rotate=(list,step)=>list.slice(step).concat(list.slice(0,step));
      const tail=new Set(oldest.map(b=>b.id));
      const poolItems=items.filter(b=>!tail.has(b.id)).concat(oldest);
      const split=Math.max(6,poolItems.length-3);
      const fresh=poolItems.slice(0,split),old=poolItems.slice(split);
      const draw=()=>{
        const shown=rotate(fresh,batch*(fresh.length>6?5:1)%fresh.length).slice(0,6).concat(rotate(old,batch%Math.max(1,old.length)));
        const pos=spare[shown.length]||layout;
        pool.replaceChildren(...shown.map((b,i)=>orb(b,pos[i],i)));
      };
      draw();
      const shuffle=()=>{batch++;draw();};
      let down=null;
      pool.addEventListener('touchstart',e=>{down=e.touches.length===1&&page.scrollTop<=1?e.touches[0].clientY:null;},{passive:true});
      pool.addEventListener('touchend',e=>{
        if(down!==null&&e.changedTouches[0].clientY>down+65)shuffle();down=null;
      },{passive:true});
      pool.addEventListener('touchcancel',()=>{down=null;});
      const nav=group('bb-nav',hint('长按凑近看 · 点开拂去雾气'));
      if(poolItems.length>1)nav.append(button('换一批',shuffle));
      page.append(pool,nav);
    }
    function index(){
      const input=el('input','keep-search');input.type='search';input.autocomplete='off';
      input.placeholder='搜索题名或开头';input.setAttribute('aria-label',input.placeholder);input.value=query;
      const list=el('ol','keep-list'),options=row(),labels=group('bb-labels bb-groups');
      if(drawer){
        const counts=new Map([[null,items.length]]);
        for(const b of items)counts.set(b.category||'',(counts.get(b.category||'')||0)+1);
        if(!counts.has(category))category=null;
        for(const [name,count] of counts){
          const n=button((name===null?'全部分类':name||'未分类')+' · '+count,()=>{category=name;draw();});
          n.value=name??'';labels.append(n);
        }
        page.append(labels);
      }
      function draw(){
        query=window.GuitingFeel.searchValue(input);
        const match=query.trim().toLowerCase();
        list.replaceChildren();
        for(const b of items){
          if(drawer&&category!==null&&category!==(b.category||''))continue;
          if(filter&&filter!==b.author||!(b.title+' '+b.excerpt).toLowerCase().includes(match))continue;
          const li=el('li'),n=button('',()=>open(b.id));
          const tag=drawer?' · '+(b.category||'未分类')+(b.has_reason?' · 有理由':''):'';
          n.append(hint(author(b.author)+' · '+date(b.created)+' · '+b.lines+' 句'+(b.photos?' · 有照片':'')+tag),
            el('strong','',b.title),el('span','keep-excerpt',b.excerpt));
          li.append(n);list.append(li);
        }
        if(!list.children.length)list.append(el('li','keep-caption',cursor?'这批里没有找到，点「查看更多」继续查找。':'没有找到匹配的泡泡。'));
        for(const b of options.children)b.setAttribute('aria-pressed',String(b.value===filter));
        for(const n of labels.children)n.setAttribute('aria-pressed',String(category===(n===labels.firstChild?null:n.value)));
      }
      for(const [value,label] of [['','全部'],['user','我存的'],['ai','晏川存的']]){
        const b=button(label,()=>{filter=value;draw();});b.value=value;options.append(b);
      }
      window.GuitingFeel.bindSearch(input,draw);draw();page.append(input,options,list);
    }
    function mode(sid,signal){
      const container=group('bb-mode'),session=owner.client.state.sessions.find(x=>x.id===owner.client.conversationOf(sid));
      const info=group('',el('strong','','晏川主动珍藏'),hint(session?.title||'当前对话'));
      const toggle=button('读取中',null,'bb-toggle');toggle.disabled=true;
      const note=hint('仅此对话。晏川可以挑几句原话，写下理由放进秘密抽屉。若开启持续情境，醒来时也能珍藏。');
      const render=value=>{
        if(!current(signal))return;
        toggle.disabled=false;toggle.textContent=value.enabled?'已开启':'已关闭';
        toggle.setAttribute('aria-checked',String(value.enabled));
        toggle.onclick=()=>save({op:'toggle',sid,rev:value.rev,enabled:!value.enabled},[],render);
      };
      toggle.setAttribute('role','switch');toggle.setAttribute('aria-label','晏川主动珍藏');
      container.append(group('bb-nav',info,toggle),note);page.append(container);
      request({op:'mode',sid}).then(render).catch(()=>{
        if(current(signal)){toggle.textContent='不可用';note.textContent='请在普通对话中设置主动珍藏。';}
      });
    }
    // Search runs only on submit. The list carries titles and opaque references,
    // never the body of a heart, a bubble or a sealed entry.
    async function scentPage(sid,term=''){
      const signal=enter('气味词典',gallery);
      const here=()=>current(signal)&&available(owner,sid);
      const session=owner.client.state.sessions.find(x=>x.id===owner.client.conversationOf(sid));
      const loading=hint('正在翻开词典…');
      page.append(loading);
      let prefs,next;
      const list=group('bb-scents');
      const more=button('查看更多',async()=>{
        more.disabled=true;
        try{
          const result=await request({op:'scent_list',sid,cursor:next,query:term},[],signal);
          if(here()){say('');append(result);}
        }catch(e){if(here())say(explain(e));}
        finally{more.disabled=false;}
      });
      const switches=[];
      function setting(key,label,copy){
        const toggle=button('',()=>{
          save({op:'scent_set',sid,key,value:!prefs[key],rev:prefs.rev},[],data=>{
            if(here())sync(data.mode);
          });
        },'bb-toggle');
        toggle.setAttribute('role','switch');toggle.setAttribute('aria-label',label);
        switches.push({key,toggle});
        page.append(group('bb-mode bb-scent-setting',group('bb-nav',el('strong','',label),toggle),hint(copy)));
      }
      function sync(value){
        prefs=value;
        for(const {key,toggle} of switches){
          toggle.textContent=value[key]?'已开启':'已关闭';
          toggle.setAttribute('aria-checked',String(value[key]));
        }
      }
      function entry(item){
        const card=el('details','bb-scent');
        const summary=el('summary');
        const name=el('strong','',item.scent);
        summary.append(el('small','',date(item.created)+(item.saved?' · 已珍藏':'')),name);
        const body=group('bb-scent-body');
        card.append(summary,body);
        let fetching=false,loaded=false;
        card.ontoggle=async()=>{
          if(!here()||!card.open||fetching||loaded)return;
          fetching=true;body.replaceChildren(hint('正在读取…'));
          try{
            const {card:data}=await request({op:'scent_read',sid,tid:item.tid},[],signal);
            if(!here()||!card.isConnected)return;
            if(!data||data.locked||data.tid!==item.tid||data.scent!==item.scent||
               typeof data.content!=='string'||!Array.isArray(data.links))throw Error('missing');
            const text=el('p','bb-text');
            body.replaceChildren(text);
            window.GuitingInnerTrace.writeText(body,text,data.content,data,data.scent);
            if(data.links.length){
              const words=item.words.filter(w=>w!==item.scent);
              if(words.length)body.append(hint('相关词 · '+words.join('、')));
              const links=row();
              data.links.forEach((id,i)=>links.append(button(data.links.length===1?'打开泡泡':'泡泡 '+(i+1),
                ()=>open(id,()=>scentPage(sid,term)))));
              body.append(links);
            }
            loaded=true;
          }catch(e){
            if(here())body.replaceChildren(hint(e.message==='missing'?'这篇心迹已经移除。':explain(e)));
          }finally{fetching=false;}
        };
        return card;
      }
      function append(data){
        next=data.cursor;
        for(const item of data.cards)list.append(entry(item));
        more.hidden=!next;
        if(!next&&!list.childElementCount)list.append(hint(term?'没有找到这个气味名。':'有了第一篇带气味名的心迹，就会收在这里。'));
      }
      try{
        const data=await request({op:'scent_list',sid,cursor:0,query:term},[],signal);
        if(!here())return;
        loading.remove();
        page.append(hint('只在这段对话中生效 · '+(session?.title||'当前对话')));
        setting('writing','气味心迹','让晏川偶尔给心迹取个气味名，写下想要、选了或忍住的事。上锁的心迹只显示一把锁。');
        setting('recall','气味召回','聊到熟悉的气味时，晏川可以想起关联泡泡中珍藏的原话。24 小时内最多三次，同一个气味一次。');
        sync(data.mode);
        const form=el('form','bb-scent-search'),input=el('input');
        input.type='search';input.autocomplete='off';input.maxLength=40;input.value=term;
        input.placeholder='按气味名查找';input.setAttribute('aria-label','查找气味名');
        const submit=button('查找');submit.type='submit';
        form.onsubmit=e=>{e.preventDefault();if(here())scentPage(sid,input.value.trim());};
        form.append(input,submit);
        page.append(form);
        if(term)page.append(button('查看全部气味',()=>scentPage(sid)));
        page.append(list,more);append(data);
      }catch(e){
        if(current(signal))page.replaceChildren(hint(explain(e)),button('重试',()=>scentPage(sid,term)));
      }
    }

    async function gallery(){
      const source=chosen??owner.client.state.active;
      const sid=owner.client.state.versionSelections?.[source]||source;
      const signal=drawer?enter('秘密抽屉',()=>{drawer=false;query=filter='';gallery();}):enter('深度收藏');
      const can=available(owner,sid);
      const add=()=>compose({sessionId:sid});
      const dictionary=()=>button('气味词典',()=>scentPage(sid));
      const showDrawer=()=>{drawer=true;query=filter='';category=null;gallery();};
      if(!drawer)page.append(tabs(true,home,()=>{}));
      const loading=hint('正在读取…');page.append(loading);
      try{
        const data=await request({op:'list',cursor:''});
        if(!current(signal))return;
        items=data.items.filter(b=>allowed(owner,b.sid));cursor=data.cursor;now=data.now;
        oldest=(data.oldest||[]).filter(b=>allowed(owner,b.sid)).reverse();
        if(drawer){
          const known=new Set(items.map(x=>x.id)),seen=new Set();
          while(cursor){
            if(seen.size>=34||seen.has(cursor))throw Error('stale');
            seen.add(cursor);
            loading.textContent='整理分类中 · '+items.length;
            const next=await request({op:'list',cursor});
            if(!current(signal))return;
            for(const b of next.items)if(!known.has(b.id)&&allowed(owner,b.sid)){items.push(b);known.add(b.id);}
            cursor=next.cursor;
          }
        }
        loading.remove();
        if(drawer){
          const nav=group('bb-nav',hint(items.length?'按分类翻看我们存下的泡泡。':'第一颗泡泡会出现在这里。'));
          if(can)nav.append(button('＋ 存一段',add));
          page.append(nav);
          if(items.length)index();
        }else if(items.length||oldest.length||cursor){
          const nav=group('bb-nav',button(catalog?'看泡泡':'查找泡泡',()=>{catalog=!catalog;gallery();}));
          nav.append(button('秘密抽屉',showDrawer));
          if(can){
            nav.classList.add('bb-browse');
            nav.append(dictionary(),button('＋ 存一段',add));
          }
          page.append(nav);
          if(catalog||!items.length&&!oldest.length)index();else floatView();
        }else{
          const cover=group('keep-cover',el('h3','','留住一段对话'),hint('从一两句原话开始，写下那时的事。以后翻开，还能在下面接着聊。'));
          if(can)cover.append(row(button('存第一颗泡泡',add,'keep-primary')));
          else cover.append(hint('在普通聊天的消息菜单里，点「收藏消息」就能开始。'));
          const views=row(button('秘密抽屉',showDrawer));
          if(can)views.append(dictionary());
          page.append(cover,views);
        }
        if(cursor){
          const more=button('查看更多',async()=>{
            more.disabled=true;
            try{
              const next=await request({op:'list',cursor});
              if(!current(signal))return;
              const known=new Set(items.map(x=>x.id));
              items.push(...next.items.filter(b=>!known.has(b.id)&&allowed(owner,b.sid)));
              cursor=next.cursor;catalog=true;
              const top=page.scrollTop;
              const nav=page.querySelector('.bb-nav');
              if(nav){
                nav.firstChild.textContent='看泡泡';
                while(nav.nextSibling&&nav.nextSibling!==more)nav.nextSibling.remove();
                const tail=[more,...page.querySelectorAll('.bb-mode,.keep-local')];
                index();page.append(...tail);page.scrollTop=top;
              }
              if(!cursor)more.remove();
            }catch(e){if(current(signal))say(explain(e));}
            finally{more.disabled=false;}
          });
          page.append(more);
        }
        if(can&&!drawer)mode(sid,signal);
        page.append(el('p','keep-local','对话和照片加密保存在归汀，登录后可查看。'));
      }catch(e){
        if(current(signal))loading.replaceWith(hint(explain(e)),button('重试',gallery));
      }
    }

    function photoPicker(limit,onReady){
      const input=el('input','bb-files');input.type='file';input.multiple=true;
      input.accept='image/jpeg,image/png,image/webp,image/heic,image/heif';input.hidden=true;
      const trigger=button('选照片',()=>input.click());
      input.onchange=async()=>{
        const signal=life.signal,files=[...input.files];input.value='';
        if(!files.length||saving||!current(signal))return;
        if(files.length>limit)return say('还能选 '+limit+' 张照片。');
        const photos=[];
        saving=true;page.inert=true;say('正在处理照片…');
        try{
          for(const file of files){
            photos.push(await window.GuitingCircle.reduce(file));
            if(!current(signal))return;
          }
        }catch{if(current(signal))say(messages.image);return;}
        finally{saving=false;if(!closed)page.inert=false;}
        say('');onReady(photos);
      };
      return group('bb-picker',input,trigger);
    }
    function localURL(blob){
      const url=URL.createObjectURL(blob);urls.add(url);return url;
    }
    function drop(url){URL.revokeObjectURL(url);urls.delete(url);}
    async function compose(seed,existing){
      const sid=seed.sessionId;
      const signal=enter(existing?'再选几句':'存成泡泡',existing?()=>detail(existing):gallery);
      if(!available(owner,sid)){page.append(hint(messages.unavailable));return;}
      const picked=new Map(),saved=new Map((existing?.lines||[]).map(x=>[x.id,x]));
      const lines=new Map(),bid=key(),max=32-saved.size;
      const label=field('题名',80),preface=field('我的前情 · 选填',2000,'',3);
      const notes=annotations({},update);
      const invite=check('请晏川补写前情');
      const list=group('bb-choices'),earlier=button('更早的对话',()=>load(-1)),later=button('更晚的对话',()=>load(1));
      const saveBtn=button('',submit,'keep-primary'),files=[],previews=group('bb-previews');
      const actions=group('bb-submit',saveBtn);
      const source=owner.client.state.sessions.find(x=>x.id===owner.client.conversationOf(sid));
      function update(){
        saveBtn.disabled=!picked.size;
        saveBtn.textContent=(existing?'追加':'珍藏')+' '+picked.size+' 句';
        dirty=!!(picked.size||files.length||label.input.value||preface.input.value||invite.input.checked||notes.dirty());
      }
      function render(line){
        const n=button('',()=>{
          if(saved.has(line.id))return;
          if(picked.has(line.id))picked.delete(line.id);
          else{
            if(picked.size>=max)return say('每颗泡泡最多 32 句。');
            picked.set(line.id,{id:line.id,hash:line.hash,range:line.range||null});
          }
          n.setAttribute('aria-pressed',String(picked.has(line.id)));update();say('');
        },'bb-choice');
        n.dataset.mid=String(line.id);n.disabled=saved.has(line.id);
        n.setAttribute('aria-pressed',String(picked.has(line.id)||n.disabled));
        const shown=saved.get(line.id)||line;
        n.append(el('small','',author(shown.role)+(n.disabled?' · 已珍藏':shown.range?' · 所选片段':'')),
          el('span','',shown.text));
        return n;
      }
      async function load(direction=0){
        const anchor=direction<0?Math.min(...lines.keys()):direction>0?Math.max(...lines.keys()):seed.messageId||0;
        earlier.disabled=later.disabled=true;
        try{
          const result=await request({op:'choose',sid,anchor});
          if(!current(signal))return;
          if(!direction&&anchor&&!existing){
            const x=result.lines.find(x=>x.id===anchor);
            if(!x||seed.textHash&&x.hash!==seed.textHash||seed.original!==undefined&&x.text!==seed.original)
              throw Error('source_changed');
            if(seed.range){
              const {start,end}=seed.range;
              if(!(start>=0&&end<=x.text.length&&start<end&&x.text.slice(start,end).trim()))throw Error('source_changed');
              x.text=x.text.slice(start,end);x.range={start,end};
            }
            picked.set(x.id,{id:x.id,hash:x.hash,range:x.range||null});
          }
          const added=result.lines.filter(x=>!lines.has(x.id));
          if(!direction&&!added.length){page.replaceChildren(hint('这里还没有可以选取的普通对话。'));return;}
          for(const x of added)lines.set(x.id,x);
          const old=list.scrollHeight,buttons=added.map(render);
          if(direction<0){list.prepend(...buttons);list.scrollTop+=list.scrollHeight-old;}
          else list.append(...buttons);
          if(!direction){
            page.replaceChildren(hint((source?.title||'当前对话')+' · 只存勾选的文字，原话日后改动或删除，这里仍保留。'),
              earlier,list,later);
            if(!existing){
              const picker=photoPicker(6,selected=>{
                for(const url of urls)drop(url);
                files.splice(0,files.length,...selected);previews.replaceChildren();
                for(const file of files){
                  const url=localURL(file),picture=el('img');picture.src=url;picture.alt='待保存的照片';
                  const remove=button('移除',()=>{files.splice(files.indexOf(file),1);drop(url);tile.remove();update();});
                  const tile=group('',picture,remove);previews.append(tile);
                }
                picker.lastChild.textContent='重新选照片';update();
              });
              for(const f of [label.input,preface.input,invite.input])f.oninput=update;
              page.append(label.wrap,notes.wrap,preface.wrap,picker,previews,invite.wrap,
                hint('勾选后，原对话下次聊天或开启持续情境后的唤醒可以递交原话摘录。照片、分类、理由和我的前情只留在这里。'));
            }else if(existing.ask||existing.comments.some(c=>c.pending)){
              page.append(hint('追加后会取消未完成的邀请，之前的留言不会带着新原话发出。'));
            }
            page.append(actions);
            const focus=list.querySelector('[data-mid="'+anchor+'"]');
            list.scrollTop=focus?focus.offsetTop-list.offsetTop-50:list.scrollHeight;
          }
          if(direction<=0)earlier.hidden=direction?added.length===0:anchor?!result.lines.some(x=>x.id<anchor):added.length<32;
          if(direction>=0)later.hidden=direction?added.length===0:!anchor||!result.lines.some(x=>x.id>anchor);
          update();
        }catch(e){
          if(!current(signal))return;
          if(direction)say(explain(e));
          else page.replaceChildren(hint(explain(e)),button('重新选取',()=>compose({sessionId:sid},existing)));
        }finally{earlier.disabled=later.disabled=false;}
      }
      function submit(){
        const picks=[...picked.values()];
        if(!picks.length)return;
        if(existing)return save({op:'extend',id:existing.id,rev:existing.rev,picks});
        const first=lines.get(Math.min(...picked.keys()));
        const name=label.input.value.trim()||Array.from(first.text.trim().split('\n')[0]).slice(0,16).join('');
        save({op:'create',sid,id:bid,picks,title:name,...notes.values(),mine:preface.input.value,ask:invite.input.checked},files);
      }
      page.append(hint('正在核对原话…'));load();
    }
    function edit(b){
      enter('编辑泡泡',()=>detail(b));
      const label=field('题名',80,b.title),mine=field('我的前情',2000,b.mine,6);
      const notes=annotations(b,changed);
      function changed(){dirty=label.input.value!==b.title||mine.input.value!==b.mine||notes.dirty();}
      label.input.oninput=mine.input.oninput=changed;
      page.append(label.wrap,notes.wrap,mine.wrap,hint('题名、分类、我的理由和前情只留在这里。'),
        row(button('保存修改',()=>{
          if(!label.input.value.trim())return label.input.focus();
          save({op:'edit',id:b.id,rev:b.rev,title:label.input.value,mine:mine.input.value,...notes.values()});
        },'keep-primary')));
    }
    function images(b,signal){
      async function fetchImage(photo,thumb){
        const blob=await request({op:'photo',id:b.id,photo,thumb},[],signal);
        if(!current(signal))throw Error();
        return localURL(blob);
      }
      async function enlarge(photo,trigger){
        trigger.disabled=true;say('正在打开…');
        try{
          const url=await fetchImage(photo,false);
          if(!current(signal))return;
          if(zoom)return drop(url);
          const img=el('img');img.src=url;img.alt='泡泡照片';
          const dismiss=button('收起照片',()=>zoom());
          const viewer=group('bb-viewer',img,dismiss);
          viewer.setAttribute('role','dialog');viewer.setAttribute('aria-label','查看照片');
          viewer.onclick=()=>zoom?.();
          page.append(viewer);dismiss.focus({preventScroll:true});say('');
          zoom=()=>{viewer.remove();drop(url);zoom=null;if(trigger.isConnected)trigger.focus({preventScroll:true});};
        }catch{if(current(signal))say('照片暂时无法打开。');}
        finally{trigger.disabled=false;}
      }
      if(b.photos.length){
        const gallery=group('bb-previews');
        for(const [i,photo] of b.photos.entries()){
          const trigger=button('读取中',()=>enlarge(photo,trigger),'bb-thumb');
          trigger.setAttribute('aria-label','查看照片 '+(i+1));
          fetchImage(photo,true).then(url=>{
            if(!current(signal))return;
            const img=el('img');img.src=url;img.alt='';trigger.replaceChildren(img);
          }).catch(()=>{trigger.textContent='点开查看';});
          const remove=button('移除',()=>{
            if(window.confirm('从泡泡里删除这张照片？'))act(b,'detach',{photo});
          });
          gallery.append(group('',trigger,remove));
        }
        page.append(gallery);
      }
      if(b.photos.length<6)page.append(photoPicker(6-b.photos.length,files=>act(b,'attach',{},files)));
    }
    function comments(b){
      const input=field('留一句话',1200,'',3),share=check('发给晏川');
      const target=group('bb-nav'),privacy=hint('只留在这里。'),submit=button('留言',post,'keep-primary');
      let parent='';
      function update(){
        submit.disabled=!input.input.value.trim();
        dirty=!!input.input.value||share.input.checked;
        privacy.textContent=share.input.checked?'只递一次这条留言和原话摘录。开启持续情境后，晏川也能在唤醒时看。照片、前情和其他留言不会带去。':'只留在这里。';
      }
      input.input.oninput=share.input.onchange=update;update();
      const tree=group('bb-thread');
      function children(pid,depth){
        for(const c of b.comments.filter(c=>c.parent===pid)){
          const message=group('bb-comment',hint(author(c.author)+' · '+date(c.at)+(c.pending?' · 待晏川回复':c.shared?' · 已交给晏川':'')),el('p','bb-text',c.text));
          message.style.marginInlineStart=Math.min(depth,3)*14+'px';
          const reply=button('回复',()=>{
            parent=c.id;share.input.checked=false;update();
            target.replaceChildren(hint('回复'+author(c.author)+' · '+c.text.slice(0,24)),button('取消回复',()=>{
              parent='';target.replaceChildren();share.input.checked=false;update();
            }));
            input.input.focus();input.wrap.scrollIntoView({block:'center'});
          });
          const remove=button('删除',()=>{
            if(window.confirm('删除这条留言？已有回复会单独保留。'))act(b,'remove_comment',{comment:c.id});
          },'keep-remove');
          const tools=group('bb-tools',reply,remove);
          if(c.pending)tools.append(button('取消发送',()=>act(b,'withdraw',{comment:c.id})));
          message.append(tools);tree.append(message);children(c.id,depth+1);
        }
      }
      function post(){
        if(!input.input.value.trim())return;
        save({op:'comment',id:b.id,rev:b.rev,text:input.input.value,parent,share:share.input.checked},[],item=>{
          detail(item);page.querySelector('.bb-thread')?.scrollIntoView({block:'start'});
        });
      }
      children('',0);
      if(!available(owner,b.sid))share.wrap.hidden=true;
      page.append(title('留言'+(b.comments.length?' · '+b.comments.length:'')),tree,target,input.wrap,
        group('bb-nav',share.wrap,submit),privacy);
    }
    function detail(b,backTo=gallery){
      const signal=enter('泡泡',backTo);
      if(!allowed(owner,b.sid))return close();
      const source=owner.client.state.sessions.find(x=>x.id===owner.client.conversationOf(b.sid));
      const head=group('bb-title',hint(stamp(b)),el('h3','',b.title));
      head.append(hint([b.category||'未分类',source?.title].filter(Boolean).join(' · ')));
      page.append(head);
      for(const [name,text] of [['晏川的珍藏理由',b.ai_reason],['我的珍藏理由',b.my_reason]]){
        if(text)page.append(group('bb-reason',hint(name),el('p','bb-text',text)));
      }
      const intro=group('bb-intro');
      const preface=b.ai_preface??b.theirs;
      for(const [name,text] of [['我的前情',b.mine],['晏川的前情',preface]]){
        if(text)intro.append(group('',hint(name),el('p','bb-text',text)));
      }
      if(intro.childElementCount)page.append(intro);
      const tools=row(button('编辑分类、理由和前情',()=>{if(abandon())edit(b);}));
      if(b.ask||available(owner,b.sid)&&!preface){
        tools.append(button(b.ask?'取消邀请':'请晏川补写前情',()=>{
          if(b.ask||window.confirm('请晏川在原对话聊天时或开启持续情境后的唤醒中补写前情？只递交原话摘录。照片和你的前情只留在这里。'))
            act(b,'ask',{value:!b.ask});
        }));
      }
      page.append(tools);
      if(b.ask)page.append(hint('已邀请晏川补写前情。'));
      const transcript=group('bb-transcript');
      for(const line of b.lines)transcript.append(group('',hint(author(line.role)+(line.excerpt?' · 片段':'')),el('p','bb-text',line.text)));
      page.append(transcript);
      if(b.lines.length<32&&available(owner,b.sid)){
        page.append(row(button('再选几句',()=>{
          if(abandon())compose({sessionId:b.sid,messageId:b.lines.at(-1).id},b);
        })));
      }
      images(b,signal);comments(b);
      page.append(row(button('删除这颗泡泡',()=>{
        if(window.confirm('删除这颗泡泡、照片和全部留言？聊天原文和其他收藏会保留。'))
          act(b,'delete',{},[],gallery);
      },'keep-remove')));
    }
    if(seed)compose(seed);else gallery();
    return {back,busy:()=>dirty||saving,close(){
      closed=true;release();items=[];oldest=[];previous=null;
    }};
  }
  window.GuitingBubbles=Object.freeze({mount,tabs,available});
})();
