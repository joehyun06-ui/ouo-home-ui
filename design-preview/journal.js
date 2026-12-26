/* A private two-person planner. Only the authenticated relay receives journal data.
 * The PWA caches this program and its styles, never a page or photograph. */
(()=>{
  'use strict';
  const el=(tag,cls='',text='')=>{const n=document.createElement(tag);n.className=cls;n.textContent=text;return n;};
  const group=(cls,...children)=>{const n=el('div',cls);n.append(...children);return n;};
  function btn(text,fn,cls='',label=''){
    const n=el('button',cls,text);n.type='button';n.onclick=fn;
    if(label)n.setAttribute('aria-label',label);
    return n;
  }
  function icon(){
    const ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg'),p=document.createElementNS(ns,'path');
    svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('aria-hidden','true');
    p.setAttribute('d','M5 4h14a2 2 0 0 1 2 2v13a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2ZM8 2v5m8-5v5M3 9h18M12 18s-3.3-2.1-3.3-4.2a1.8 1.8 0 0 1 3.3-1 1.8 1.8 0 0 1 3.3 1C15.3 15.9 12 18 12 18Z');
    svg.append(p);return svg;
  }
  const digit=n=>String(n).padStart(2,'0'),iso=d=>d.toISOString().slice(0,10);
  const add=(s,n)=>iso(new Date(Date.parse(s)+n*86400000));
  const changeMonth=(s,n)=>{const d=new Date(s.slice(0,7)+'-01');d.setUTCMonth(d.getUTCMonth()+n);return iso(d);};
  const weekday=s=>(new Date(s).getUTCDay()+6)%7;
  const valid=s=>/^20\d\d-\d\d-\d\d$/.test(s);
  const clock=v=>digit(Math.floor(v/60))+':'+digit(v%60);
  const minutes=s=>Number(s.slice(0,2))*60+Number(s.slice(3));
  const bounded=(n,a,b)=>Math.max(a,Math.min(Math.round(n),b));
  const pct=(n,d)=>n/d*100+'%';
  const md=s=>Number(s.slice(5,7))+' 月 '+Number(s.slice(-2))+' 日';
  const stampNames={cat:'睡猫',cup:'咖啡',camera:'相机',ticket:'电影票',heart:'手绘心',tick:'对勾',love:'心形印章',mark:'感叹号'};
  const kinds={plan:'日程',anniversary:'纪念日',birthday:'生日',period:'生理期'};
  const msg={changed:'这页有新的改动，返回后再打开看看。',full:'这一天贴得太满了，先腾一点位置吧。',
    storage_full:'照片空间不足，请先移除一些照片。',storage:'暂时读不到手帐，请重试。',busy:'正在整理这一页，请稍后重试。',
    too_large:'图片太大，请换一张小一点的。',image:'照片没能打开，请换一张试试。',invalid:'请检查日期、时间和文字。',
    unauthorized:'登录已失效，请重新连接归汀。',duplicate:'这次修改已经提交过，请重新打开。'};
  function image(src,alt='',cls='',format='webp'){
    const n=el('img',cls);n.alt=alt;n.draggable=false;n.src='data:image/'+format+';base64,'+src;return n;
  }
  function field(label,control){
    const n=el('label','jr-field');n.append(el('span','',label),control);return n;
  }
  function input(type,value){
    const n=el('input');n.type=type;n.value=value;
    if(type==='date'){n.min='2000-01-01';n.max='2099-12-31';}
    return n;
  }
  function select(opts,value){
    const n=el('select');
    for(const [v,label] of opts)n.append(new Option(label,v));
    n.value=value;return n;
  }
  function toggle(label,hint,on){
    const b=btn('',()=>b.setAttribute('aria-checked',String(!checked())),'jr-switch',label);
    const checked=()=>b.getAttribute('aria-checked')==='true';
    b.setAttribute('role','switch');b.setAttribute('aria-checked',String(on));
    b.append(group('jr-description',el('span','',label),el('small','',hint)),el('span','jr-knob'));
    return {b,checked};
  }
  async function shrink(file){
    if(file.size>36*1024*1024)throw Error('too_large');
    if(!/^image\/(jpeg|png|webp|heic|heif|avif)$/i.test(file.type))throw Error('image');
    const src=URL.createObjectURL(file),img=new Image(),canvas=el('canvas');
    try{
      img.src=src;await img.decode();
      const factor=Math.min(1,1440/Math.max(img.naturalWidth,img.naturalHeight));
      canvas.width=Math.max(1,Math.round(img.naturalWidth*factor));canvas.height=Math.max(1,Math.round(img.naturalHeight*factor));
      const c=canvas.getContext('2d');c.fillStyle='#fff';c.fillRect(0,0,canvas.width,canvas.height);
      c.drawImage(img,0,0,canvas.width,canvas.height);
      const blob=await new Promise(ok=>canvas.toBlob(ok,'image/jpeg',.84));
      if(!blob||blob.size>2097152)throw Error('image');
      return blob;
    }catch{throw Error('image');}
    finally{URL.revokeObjectURL(src);canvas.width=canvas.height=0;img.removeAttribute('src');}
  }

  function mount({owner,signal,active,extra,title,status,body,leave}){
    const names=window.GuitingMirror.names(),who={user:names.human||'我',ai:names.ai||'晏川',auto:'自动'};
    let today=iso(new Date(Date.now()+28800000)),day=today,mode='month',pane='',writing=false,dirty=false;
    let prefs,kit,details,token=0,loader,offset=0,at=540,zoom=false,focus=0,dragging=false,turning=false;
    const live=()=>active()&&!signal.aborted&&!document.hidden&&!window.GuitingPrivacy?.busy;
    const busy=()=>dirty||writing||dragging||turning;
    signal.addEventListener('abort',()=>{token++;loader?.abort();body.onscroll=null;body.inert=extra.inert=false;details=kit=prefs=null;},{once:true});
    const fail=e=>{if(live())status.textContent=msg[e.message]||'没能连上手帐，稍后再试。';};
    function head(text,...buttons){
      body.onscroll=null;title.textContent=text;status.textContent='';extra.replaceChildren(...buttons);
      body.replaceChildren();body.scrollTop=0;
    }
    async function request(payload,file){
      const seq=token,ctrl=new AbortController(),stop=()=>ctrl.abort();
      if(!live())throw Error('closed');
      loader=ctrl;const timer=setTimeout(stop,file?45000:20000);
      let data,headers={};
      if(file){
        data=new FormData();data.append('data',JSON.stringify(payload));data.append('photo',file,'print.jpg');
      }else{headers['Content-Type']='application/json';data=JSON.stringify(payload);}
      try{
        const r=await owner.request('/app/journal',{method:'POST',cache:'no-store',redirect:'error',
          referrerPolicy:'no-referrer',signal:ctrl.signal,headers,body:data});
        const d=await r.json();
        if(!live()||seq!==token)throw Error('closed');
        if(!r.ok||!d.ok||d.contract_version!==1)throw Error(d.error||'network');
        return d;
      }finally{clearTimeout(timer);if(loader===ctrl)loader=null;}
    }
    function back(){
      if(writing||dragging)return;
      if(turning){loader?.abort();token++;turning=false;body.inert=extra.inert=false;status.textContent='';}
      if(pane){
        if(dirty&&!confirm('放弃这次还没保存的修改？'))return;
        dirty=false;pane='';return show();
      }
      if(mode==='day'&&zoom){zoom=false;return show();}
      if(mode==='day')return load('month',day);
      leave();
    }
    function show(){
      if(!live()||!details)return;
      if(mode==='day')showDay();else showMonth();
    }
    const readable=()=>live()&&!busy()&&!pane&&mode==='day';
    // Keep the current sheet visible while the requested day loads. No
    // speculative day reads or retained copies of previous photographs.
    async function turnTo(when){
      if(!readable()||!valid(when)||day===when)return;
      const seq=++token,direction=when>day?1:-1;
      turning=true;body.inert=extra.inert=true;status.textContent='正在翻页…';
      try{
        const next=await request({op:'day',day:when});
        const base=image(next.paper.base,'','','jpeg');
        await base.decode().catch(()=>{});
        if(!live()||token!==seq)return;
        day=when;details=next;offset=-1;focus=0;at=540;
        showDay(base);
        window.GuitingFeel.paper(body.querySelector('.jr-sheet'),direction);
      }catch(e){if(token===seq)fail(e);}
      finally{if(token===seq){turning=false;body.inert=extra.inert=false;}}
    }
    async function load(next,when,keep=false){
      if(!live()||writing||!valid(when))return;
      loader?.abort();const seq=++token;
      mode=next;day=when;pane='';dirty=false;details=null;zoom=false;
      if(!keep){offset=-1;focus=0;at=540;}
      head(mode==='month'?'手帐日历':md(day));
      body.append(el('p','jr-loading','正在翻页…'));
      try{
        details=await request({op:mode,day});
        if(mode==='month'){
          prefs=details.prefs;today=details.today;
          if(!kit)kit=(await request({op:'kit'})).kit;
        }
        if(seq===token&&live()){
          show();
          if(mode==='day'&&!keep)window.GuitingFeel.paper(body.querySelector('.jr-sheet'));
        }
      }catch(e){
        if(!live()||seq!==token)return;
        fail(e);body.replaceChildren(btn('重新打开',()=>load(mode,day),'jr-retry'));
      }
    }
    async function save(data,{file,go=day,follow=false}={}){
      if(writing||!live())return;
      writing=true;status.textContent=file?'正在贴照片…':'正在保存…';
      body.inert=true;
      try{
        const blob=file?await shrink(file):null;
        if(!live())return;
        const result=await request(data.op==='settings'?data:{...data,request:crypto.randomUUID().replaceAll('-','')},blob);
        if(!live())return;
        if(data.op==='remove'){
          await window.GuitingFeel.collapse(body.querySelector('.jr-form'),true);
          if(!live())return;
        }
        writing=false;dirty=false;pane='';
        if(data.op==='settings'){prefs=result.prefs;show();return;}
        if(follow)focus=result.id;
        await load('day',go,go===day);
        if(live()&&follow&&data.op==='place'){
          const placed=[...body.querySelectorAll('.jr-piece')].find(b=>b.dataset.piece===String(result.id));
          if(placed)window.GuitingFeel.stick(placed);
        }
      }catch(e){
        if(!live())return;
        writing=false;
        if(!pane)show();
        fail(e);
        if(e.message==='changed'){
          status.append(btn('重新读取',()=>load(mode,day),'jr-restore'));
        }
      }finally{writing=false;if(active())body.inert=false;}
    }
    function showMonth(){
      head('手帐日历',btn('设置',settings));
      const first=day.slice(0,7)+'-01',start=add(first,-weekday(first)),next=changeMonth(first,1);
      const month=new Date(first).toLocaleDateString('en-US',{month:'long',timeZone:'UTC'});
      const jump=input('month',day.slice(0,7));jump.min='2000-01';jump.max='2099-12';jump.setAttribute('aria-label','跳到月份');
      jump.onchange=()=>load('month',jump.value+'-01');
      const name=el('label','jr-month-name');name.append(el('span','',month),el('em','',day.slice(0,4)),jump);
      const prev=btn('‹',()=>load('month',changeMonth(day,-1)),'jr-step','上个月');
      const after=btn('›',()=>load('month',next),'jr-step','下个月');
      prev.disabled=!valid(changeMonth(day,-1));after.disabled=!valid(next);
      const top=group('jr-top',name,prev,btn('今天',()=>load('month',today),'jr-today'),after);
      const grid=group('jr-grid'),days=group('jr-week');
      for(const s of '一二三四五六日')days.append(el('span','',s));
      const total=Math.max(35,Math.ceil((Date.parse(next)-Date.parse(start))/604800000)*7);
      for(let index=0;index<total;index++){
        const date=add(start,index),current=date.slice(0,7)===day.slice(0,7);
        const ev=details.events.filter(e=>e.day<=date&&e.end>=date),marks=details.marks.filter(m=>m.day===date);
        const b=btn('',()=>load('day',date),'jr-cell'+(current?'':' jr-dim'),date);
        b.dataset.day=date;b.disabled=!valid(date);
        if(date===today)b.setAttribute('aria-current','date');
        const num=el('span','jr-num',Number(date.slice(-2)));
        b.append(num);
        if(ev.some(e=>e.kind==='birthday'||e.kind==='anniversary'))b.append(image(kit.love,'纪念','jr-special'));
        for(const e of ev.slice(0,2)){
          const line=el('span','jr-band jr-'+e.author,e.title);line.title=e.title;
          if(date!==e.day&&index%7!==0)line.classList.add('jr-left');
          if(date!==e.end&&index%7!==6)line.classList.add('jr-right');
          b.append(line);
        }
        const stamp=marks.find(m=>m.stamp);
        const info=group('jr-marks');
        if(stamp)info.append(image(kit[stamp.stamp],stampNames[stamp.stamp]));
        if(marks.some(m=>m.kind==='photo'))info.append(image(kit.camera,'照片'));
        for(const author of ['user','ai'])if(marks.some(m=>m.kind==='note'&&m.author===author))info.append(el('i','jr-'+author));
        if(ev.length>2)info.append(el('span','','+'+(ev.length-2)));
        if(info.childElementCount)b.append(info);
        grid.append(b);
      }
      const key=group('jr-key');
      for(const author of ['user','ai','auto'])key.append(el('span','jr-'+author,who[author]));
      const target=day.slice(0,7)===today.slice(0,7)?today:day;
      const paper=group('jr-month',top,days,grid,key);
      const note=el('p','jr-help',prefs.auto?'点日期写手帐。聊天里记下的安排会标为「自动」。':'点日期写手帐。自动记日程已关闭。');
      body.append(paper,group('jr-month-foot',note,btn('翻到 '+md(target),()=>load('day',target),'jr-ink')));
    }
    function edit(titleText){
      pane=titleText;dirty=false;head(titleText);
      const form=group('jr-form');
      form.oninput=()=>{dirty=true;};form.onchange=()=>{dirty=true;};
      form.addEventListener('click',e=>{if(e.target.closest('[role=switch]'))dirty=true;});
      body.append(form);return form;
    }
    function settings(){
      const form=edit('手帐设置');
      const auto=toggle('自动记日程','从新发的普通聊天文字里识别日期明确的安排。跳过私密窗口、分支副本和语音。没有结束时间时默认一小时。',prefs.auto);
      const see=toggle('允许看整页手帐','你请'+who.ai+'看手帐时，当前聊天模型可以收到当天的整页图，包含照片。关闭后只能读日程和便签文字。',prefs.vision);
      form.append(auto.b,see.b,el('p','jr-help','按北京时间记录。内容只保存在归汀，不同步到手机日历，也不发送系统提醒。'),
        btn('保存设置',()=>save({op:'settings',auto:auto.checked(),vision:see.checked(),rev:prefs.rev}),'jr-ink'));
    }
    function summary(e){
      const span=e.day===e.end?'':md(e.day)+' – '+md(e.end)+' · ';
      return span+(e.start<0?'全天':clock(e.start)+' – '+clock(e.finish))+' · '+who[e.author]+(e.yearly?' · 每年':'');
    }
    function showDay(decoded){
      const p=details.paper;
      const zoomBtn=btn(zoom?'放大':'整页',()=>{if(!zoom)offset=body.scrollTop;zoom=!zoom;showDay();},'jr-zoom');
      head(md(day),zoomBtn);
      const strip=group('jr-strip');
      for(let i=-3;i<=3;i++){
        const d=add(day,i);
        const b=btn('',()=>turnTo(d),'',d);b.disabled=!valid(d);
        b.append(el('small','','一二三四五六日'[weekday(d)]),el('span','',Number(d.slice(-2))));
        if(i===0)b.setAttribute('aria-current','date');
        strip.append(b);
      }
      const screen=group('jr-sheet'),base=decoded||image(p.base,'','','jpeg');
      base.className='jr-base';base.alt=day+' 的手帐';
      window.GuitingFeel.book(screen,dir=>turnTo(add(day,dir)),readable);
      screen.style.aspectRatio=p.width+' / '+p.height;
      screen.append(base);
      const rule=()=>screen.getBoundingClientRect().width/p.width;
      const pick=y=>bounded((y-screen.getBoundingClientRect().top)/rule()/p.hour*60-p.origin/p.hour*60,0,1439);
      const nav=group('jr-bar',strip);
      if(zoom){
        const scaleDown=()=>{screen.style.maxWidth=Math.max(30,(body.clientHeight-nav.offsetHeight-18)*p.width/p.height)+'px';};
        screen.classList.add('jr-mini');screen.onclick=()=>{zoom=false;showDay();};
        body.append(nav,screen);scaleDown();
      }else{
        const picker=input('file','');picker.accept='image/jpeg,image/png,image/webp,image/heic,image/heif,image/avif';picker.hidden=true;
        const visible=()=>{const r=body.getBoundingClientRect();return pick((r.top+nav.offsetHeight+r.bottom)/2);};
        const attach=()=>{at=visible();picker.value='';picker.click();};
        picker.onchange=()=>{if(picker.files[0])void save(place('photo',''),{file:picker.files[0],follow:true});};
        const controls=group('jr-actions',
          btn('日程',()=>eventEditor(null),'jr-new-event'),btn('便签',()=>{at=visible();noteEditor();},'jr-new-note'),
          btn('贴纸',()=>{at=visible();stickers();},'jr-new-sticker'),btn('照片',attach,'jr-new-photo'),picker);
        nav.append(controls);
        const list=el('details','jr-index');
        const row=el('summary','',details.events.length+' 项日程  ·  '+p.pieces.length+' 件拼贴');
        row.append(el('small','','查看列表'));list.append(row);
        for(const e of details.events)list.append(itemButton(e.title,summary(e),e.author,()=>eventEditor(e)));
        for(const r of p.pieces)list.append(itemButton(label(r),who[r.author]+' · '+r.time,r.author,()=>pieceEditor(r)));
        nav.append(list);body.append(nav,screen,el('p','jr-help jr-tip','左右滑动空白处翻页，轻点添加日程。拼贴可拖动，轻点可调整大小和角度。'));
        base.onclick=e=>{at=Math.min(1410,Math.round(pick(e.clientY)/15)*15);eventEditor(null,at);};
      }
      for(const box of p.boxes){
        const event=details.events.find(e=>e.id===box.id);
        if(zoom)break;
        const b=btn('',()=>eventEditor(event),'jr-event',event.title+' '+summary(event));
        Object.assign(b.style,{left:pct(box.x,p.width),top:pct(box.y,p.height),width:pct(box.w,p.width),height:pct(box.h,p.height)});
        screen.append(b);
      }
      for(const r of p.pieces){
        const b=zoom?el('span','jr-piece'):btn('',null,'jr-piece',label(r));
        const style=(x,y)=>Object.assign(b.style,{left:pct(x,p.width),top:pct(y,p.height),width:pct(r.w,p.width),
          height:pct(r.h,p.height),transform:'translate(-50%,-50%) rotate('+r.angle+'deg)'});
        b.dataset.piece=String(r.id);
        style(r.cx,r.cy);b.append(image(r.image,''));screen.append(b);
        if(zoom)continue;
        let moving,changed=false;
        b.onpointerdown=e=>{
          if(writing||dragging||e.button!==0)return;
          b.setPointerCapture(e.pointerId);dragging=true;changed=false;
          moving={id:e.pointerId,x:e.clientX,y:e.clientY};
        };
        b.onpointermove=e=>{
          if(moving?.id!==e.pointerId)return;
          const x=e.clientX-moving.x,y=e.clientY-moving.y;
          if(!changed&&Math.hypot(x,y)<6)return;
          changed=true;b.classList.add('jr-moving');
          moving.cx=bounded(r.cx+x/rule(),0,p.width);moving.cy=bounded(r.cy+y/rule(),p.origin,p.origin+24*p.hour);
          style(moving.cx,moving.cy);
        };
        b.onpointerup=e=>{
          if(moving?.id!==e.pointerId)return;
          dragging=false;b.classList.remove('jr-moving');
          if(changed){
            offset=body.scrollTop;
            void save({...arrange(r),x:bounded(moving.cx*10000/p.width,0,10000),y:bounded((moving.cy-p.origin)*60/p.hour,0,1440)});
          }
          moving=null;
        };
        b.onlostpointercapture=b.onpointercancel=()=>{if(moving){moving=null;dragging=false;style(r.cx,r.cy);b.classList.remove('jr-moving');}};
        b.onclick=e=>{if(!changed||!e.detail)pieceEditor(r);changed=false;};
      }
      if(zoom)return;
      const newPiece=p.pieces.find(r=>r.id===focus);
      if(newPiece)offset=nav.offsetHeight+newPiece.cy*rule()-(body.clientHeight+nav.offsetHeight)/2;
      else if(offset<0){
        const y=Math.min(...p.boxes.map(b=>b.y),...p.pieces.map(r=>r.cy-r.h/2));
        const anchor=Number.isFinite(y)?Math.max(0,y-125):p.origin+6*p.hour;
        offset=anchor*rule();
      }
      focus=0;body.scrollTop=Math.max(0,offset);
      body.onscroll=()=>{if(mode==='day'&&!pane&&!zoom&&screen.isConnected)offset=body.scrollTop;};
    }
    function itemButton(text,caption,author,fn){
      const n=btn('',fn,'jr-item jr-'+author);
      n.append(el('span','',text),el('small','',caption));return n;
    }
    function remove(what,row){
      const whatText=what==='event'?(row.yearly?'每年重复的这项日程':'这项日程'):'这件拼贴';
      return btn('删除',()=>{
        if(confirm('删除'+whatText+'？'+(what==='event'?'已关联的便签会保留。':'')))void save({op:'remove',what,id:row.id,rev:row.rev});
      },'jr-delete');
    }
    function eventEditor(e,startAt=-1){
      const form=edit(e?'编辑日程':'新日程');
      const name=input('text',e?.title||'');name.maxLength=72;name.placeholder='想记住什么？';
      const kind=select(Object.entries(kinds),e?.kind||'plan');
      const all=toggle('全天','',e?e.start<0:startAt<0),year=toggle('每年重复','按同一月日记录',!!e?.yearly);
      const first=input('date',e?.original||e?.day||day),last=input('date',e?.original||e?.end||day);
      const start=e?.start>=0?e.start:startAt>=0?startAt:540;
      const s=input('time',clock(start)),f=input('time',clock(e?.finish>=0?e.finish%1440:Math.min(start+60,1439)));
      const dates=group('jr-pair',field('开始日期',first),field('结束日期',last));
      const times=group('jr-pair',field('开始时间',s),field('结束时间',f));
      const sync=()=>{
        times.hidden=all.checked();year.b.hidden=!['anniversary','birthday'].includes(kind.value);
        last.disabled=!year.b.hidden&&year.checked();if(last.disabled)last.value=first.value;
      };
      first.onchange=()=>{if(first.value>last.value||!e&&last.value===day)last.value=first.value;sync();};
      s.onchange=()=>{if(!e&&s.value)f.value=clock(Math.min(minutes(s.value)+60,1439));};
      kind.onchange=sync;year.b.addEventListener('click',sync);all.b.addEventListener('click',sync);sync();
      const submit=btn('保存日程',()=>{
        const a=first.value,b=last.value,x=all.checked()?-1:minutes(s.value),y=all.checked()?-1:minutes(f.value);
        if(!name.value.trim()){name.focus();status.textContent='先写个日程标题。';return;}
        if(!valid(a)||!valid(b)||a>b||(!all.checked()&&(!s.value||!f.value||(a===b&&y<=x)))){
          status.textContent='结束时间要晚于开始时间。跨夜请选第二天。';return;
        }
        const yearly=!year.b.hidden&&year.checked();
        void save({op:'event',id:e?.id||0,rev:e?.rev||0,title:name.value.trim(),day:a,end:b,start:x,finish:y,kind:kind.value,yearly},
          {go:yearly&&e?.original===a?day:day>=a&&day<=b?day:a});
      },'jr-ink');
      form.append(field('标题',name),field('分类',kind),dates,all.b,times,year.b);
      if(e)form.append(el('p','jr-help','记录人 · '+who[e.author]+(e.yearly?'　修改会应用到每一年。':'')));
      form.append(submit);
      if(e)form.append(remove('event',e));
    }
    const place=(kind,text,link=0)=>({op:'place',day,kind,text,link,x:0,y:at});
    const arrange=r=>({op:'arrange',id:r.id,rev:r.rev,x:r.x,y:r.y,scale:r.scale,angle:r.angle,text:r.text});
    const label=r=>r.kind==='photo'?'照片':r.kind==='sticker'?stampNames[r.text]:r.text;
    function textarea(text=''){
      const n=el('textarea','jr-note');n.value=text;n.maxLength=60;n.rows=4;n.placeholder='给这一天留一句话…';return n;
    }
    function noteEditor(){
      const form=edit('贴便签'),n=textarea();
      const link=select([[0,'不关联'],...details.events.map(e=>[e.id,e.title])],0);
      form.append(field('便签 · 60 字以内',n));
      if(details.events.length)form.append(field('关联日程',link));
      form.append(btn('贴到手帐',()=>{
        if(!n.value.trim()){n.focus();status.textContent='写点什么再贴上吧。';return;}
        void save(place('note',n.value.trim(),Number(link.value)),{follow:true});
      },'jr-ink'));
    }
    function stickers(){
      const form=edit('贴纸'),rack=group('jr-rack');
      for(const [id,name] of Object.entries(stampNames)){
        const b=btn('',()=>save(place('sticker',id),{follow:true}),'jr-stamp',name);
        b.append(image(kit[id],''),el('span','',name));rack.append(b);
      }
      form.append(rack,el('p','jr-help','选一枚贴在这页，拖动可以换位置。'));
    }
    function pieceEditor(r){
      const form=edit(r.kind==='note'?'便签':label(r));
      const pic=image(r.image,label(r)),stage=group('jr-stage',pic);
      const scale=input('range',r.scale),angle=input('range',r.angle);
      scale.min=55;scale.max=160;scale.value=r.scale;
      angle.min=-60;angle.max=60;angle.value=r.angle;
      const a=field('缩放',scale),b=field('旋转',angle);
      const preview=()=>{
        pic.style.transform='rotate('+angle.value+'deg) scale('+scale.value/100+')';
        a.firstChild.textContent='缩放  '+scale.value+'%';b.firstChild.textContent='旋转  '+angle.value+'°';
      };
      scale.oninput=angle.oninput=preview;preview();
      form.append(stage);
      let n;
      if(r.kind==='note'){
        if(r.author==='user'){n=textarea(r.text);form.append(field('我的便签',n));}
        else{
          const liked=!!(r.hearts&1);
          form.append(el('p','jr-words',r.text),btn(liked?'♥ 已喜欢':'♡ 喜欢这张便签',()=>{
            void save({op:'heart',id:r.id,rev:r.rev,liked:!liked},{follow:true});
          },'jr-like'));
        }
        if(r.hearts&2)form.append(el('p','jr-help','♥ '+who.ai+' 喜欢这张便签'));
        if(r.link_title)form.append(el('p','jr-help','关联日程 · '+r.link_title));
      }
      form.append(a,b,btn('保存修改',()=>{
        if(n&&!n.value.trim()){n.focus();status.textContent='便签不能留空。';return;}
        void save({...arrange(r),scale:Number(scale.value),angle:Number(angle.value),text:n?n.value.trim():r.text},{follow:true});
      },'jr-ink'),remove('piece',r));
    }
    void load('month',day);
    return {back,busy};
  }
  window.GuitingJournal=Object.freeze({mount,icon});
})();
