/* Shared desktop views. Circle writes are handled by the private feed. No independent account, index or content cache. */
(()=>{
  'use strict';
  const $=id=>document.getElementById('shared-'+id);
  const panel=$('pages'),body=$('content'),title=$('title'),extra=$('extra'),status=$('status');
  const data=window.GuitingHomeData,ui=window.GuitingPreview;
  const labels={album:'相册',echo:'回响',us:'我们',circle:'双人朋友圈',watch:'一起看',journal:'手帐日历',engawa:'檐廊'};
  const batch=18;
  let owner=null,view=null;

  function el(tag,cls='',value=''){
    const n=document.createElement(tag);n.className=cls;n.textContent=value;return n;
  }
  function button(text,fn,cls='',icon=''){
    const b=el('button',cls,text);b.type='button';b.onclick=fn;
    if(icon)b.prepend(ui.icon(icon));
    return b;
  }
  function arrow(label,fn,icon){
    const b=button('',fn,'sp-arrow',icon);b.setAttribute('aria-label',label);return b;
  }
  function group(cls,...children){
    const n=el('div',cls);n.append(...children);return n;
  }
  function art(name){
    const n=el('img','sp-art');n.src='relic-assets/'+name+'.png';n.alt='';return n;
  }
  function safe(id){
    const privacy=window.GuitingPrivacy;
    return !!id&&!!privacy&&!privacy.sensitive(id)&&!privacy.blocked(id);
  }
  const allowed=r=>safe(r.sessionId)&&safe(r.conversationId);
  const current=v=>v===view&&panel.open&&v.owner===owner&&!window.GuitingPrivacy?.locked;
  function resetPhotos(v){
    v.observer?.disconnect();v.photos?.abort();
    for(const url of v.urls)URL.revokeObjectURL(url);
    v.urls.clear();
  }
  function release(){
    const v=view;
    view=null;
    if(v){v.life.abort();resetPhotos(v);albumBusy(v,false);}
    delete panel.dataset.viewer;extra.replaceChildren();body.replaceChildren();title.textContent=status.textContent='';
  }
  function close(){release();panel.close();}
  function bind(next){close();owner=next;}
  function back(){
    if(view?.journal)return view.journal.back();
    if(view?.watch)return view.watch.back();
    if(view?.circle)return view.circle.back();
    if(view?.writing)return;
    if(view?.form){viewer(view,view.single,true);return;}
    if(view?.single!=null)album(view,true);
    else close();
  }
  $('back').onclick=back;
  panel.addEventListener('cancel',e=>{e.preventDefault();back();});
  panel.addEventListener('close',()=>{if(!panel.open)release();});
  window.addEventListener('guiting:auth-change',e=>{if(!e.detail?.connected)bind(null);else close();});
  for(const event of ['pagehide','guiting:privacy-change'])window.addEventListener(event,close);
  document.addEventListener('visibilitychange',()=>{if(document.hidden)close();});

  function open(key){
    if(!owner||!Object.hasOwn(labels,key)||!window.GuitingPrivacy||window.GuitingPrivacy.locked)return false;
    close();
    const v=view={owner,key,life:new AbortController(),urls:new Set(),read:0,page:0,single:null,role:'',query:'',rows:[]};
    panel.dataset.page=key;title.textContent=labels[key];
    panel.showModal();title.focus({preventScroll:true});
    if(key==='engawa')engawa(v);
    else if(key==='us')us(v);
    else if(key==='journal')v.journal=window.GuitingJournal.mount({body,extra,status,title,owner,
      signal:v.life.signal,active:()=>current(v),leave:()=>open('us')});
    else if(key==='watch')v.watch=window.GuitingWatch.mount({body,extra,status,title,owner,
      signal:v.life.signal,active:()=>current(v),leave:()=>open('us')});
    else if(key==='circle')v.circle=window.GuitingCircle.mount({body,extra,status,title,owner,
      signal:v.life.signal,active:()=>current(v),leave:()=>open('us')});
    else history(v);
    return true;
  }
  function launch(fn){
    if(fn())close();
    else status.textContent='暂时打不开，请稍后再试。';
  }
  function shelf(tab,item){launch(()=>window.GuitingNest?.open(tab,item));}
  function history(v,refresh=false){
    const rows=[],images=new Set();
    for(const row of v.owner.client.sharedHistory()){
      const m=row.message;
      if(v.key==='echo'){
        if(m.text?.trim())rows.push(row);
      }else{
        for(const attachment of data.questionImages(m)){
          const path=attachment.url.replace(/^\/relay\//,'/');
          if(images.has(path))continue;
          images.add(path);rows.push({...row,attachment,path});
        }
      }
    }
    const stamp=r=>Date.parse(r.message.ts)||0;
    rows.sort((a,b)=>stamp(b)-stamp(a)||b.message.id-a.message.id);
    if(v.key==='album')return loadAlbum(v,rows,refresh);
    v.rows=rows;v.page=0;echo(v);return true;
  }
  function syncControl(v){
    const b=button('同步旧对话',async()=>{
      if(v.syncing||!current(v))return;
      v.syncing=true;b.disabled=true;
      const isCurrent=()=>current(v)&&v.single==null&&!v.writing;
      try{
        const result=await v.owner.client.prepareSearch({selectedOnly:true,isCurrent,onProgress:progress=>{
          if(isCurrent())b.textContent='正在同步 '+progress.done+' / '+progress.total;
        }});
        if(!isCurrent())return;
        if(!await history(v,true)||!current(v))return;
        const message=result.offline?'离线中，仅显示已载入的对话。':
          result.failed?'部分对话未能同步，可以稍后重试。':'已同步可查看的对话。';
        if(v.undo)status.querySelector('span').textContent=message+'可撤销上次删除。';
        else status.textContent=message;
      }catch{if(isCurrent())status.textContent='同步未完成，请稍后重试。';}
      finally{v.syncing=false;b.disabled=false;b.textContent='同步旧对话';}
    },'sp-sync','retry');
    return group('sp-foot',el('span','','只显示已载入的普通对话'),b);
  }
  async function original(v,row){
    if(!current(v)||v.navigating||!allowed(row))return;
    const valid=()=>current(v)&&allowed(row)&&v.target===row;
    v.navigating=true;status.textContent='正在找原消息…';
    try{
      const ref=await data.favorite(row);
      if(row.attachment&&!ref.source.imageHash){
        const images=data.questionImages(row.message);
        ref.source.imageCount=images.length;ref.source.imageHash=await data.imageHash(images);
      }
      if(!valid())return;
      await v.owner.openReference(ref,valid);
      if(valid())close();
    }catch{if(valid())status.textContent='原消息已变化或暂时无法打开。';}
    finally{v.navigating=false;}
  }

  // Use the same validated upload paths as saved image references. Never put
  // bearer credentials, arbitrary third-party URLs or filenames into the DOM.
  async function photo(v,row,box,signal){
    const live=()=>current(v)&&!signal.aborted&&box.isConnected&&allowed(row);
    if(!live())return;
    const controller=new AbortController(),stop=()=>controller.abort(),timer=setTimeout(stop,20000);
    signal.addEventListener('abort',stop,{once:true});
    try{
      const response=await v.owner.request(row.path,{signal:controller.signal,cache:'no-store',redirect:'error'});
      const mime=row.attachment.mime,limit=8*1024*1024;
      if(!live())return;
      if(!response.ok||response.headers.get('content-type')?.split(';')[0]!==mime||
         Number(response.headers.get('content-length'))>limit)throw Error('unavailable');
      const reader=response.body.getReader(),chunks=[];
      let size=0;
      while(true){
        const {value,done}=await reader.read();if(done)break;
        size+=value.byteLength;
        if(!live()||size>limit){await reader.cancel();throw Error('size');}
        chunks.push(value);
      }
      if(!live())return;
      if(!size||row.attachment.size!=null&&size!==row.attachment.size)throw Error('changed');
      const url=URL.createObjectURL(new Blob(chunks,{type:mime}));v.urls.add(url);
      const img=el('img');img.alt='聊天图片';img.src=url;
      await img.decode();
      if(live()){
        box.replaceChildren(img);
        if(box.classList.contains('sp-thumb')&&row.entry.title)box.append(el('span','sp-photo-title',row.entry.title));
      }
    }catch{
      if(live())box.textContent='图片暂不可用';
    }finally{clearTimeout(timer);signal.removeEventListener('abort',stop);}
  }
  // Album labels are independent of chat. Never send a message id, file URL,
  // upload body or chat operation to the album endpoint.
  async function albumRequest(v,params){
    const controller=new AbortController(),stop=()=>controller.abort(),timer=setTimeout(stop,18000);
    v.life.signal.addEventListener('abort',stop,{once:true});
    try{
      const response=await v.owner.request('/app/album',{method:'POST',body:JSON.stringify(params),
        headers:{'Content-Type':'application/json'},cache:'no-store',redirect:'error',signal:controller.signal});
      if(response.status===401||response.status===403){
        if(current(v))close();
        throw Error('unavailable');
      }
      if(response.status===409)throw Error('conflict');
      const result=await response.json();
      if(!current(v)||!response.ok||!result?.ok||result.contract_version!==1)throw Error('album');
      return result;
    }finally{clearTimeout(timer);v.life.signal.removeEventListener('abort',stop);}
  }
  function validEntry(m){
    return m&&typeof m.id==='string'&&Number.isSafeInteger(m.rev)&&m.rev>0&&
      typeof m.title==='string'&&m.title.length<=64&&typeof m.note==='string'&&m.note.length<=600&&
      typeof m.removed==='boolean'&&(!m.removed||(!m.title&&!m.note));
  }
  async function loadAlbum(v,rows,refresh){
    const keep=refresh&&v.rows.length&&v.rows.every(allowed);
    if(!keep){
      resetPhotos(v);v.single=v.target=v.form=null;delete panel.dataset.viewer;
      title.textContent=labels.album;extra.replaceChildren(button('媒体柜',()=>shelf('media')));
      body.replaceChildren(el('p','sp-empty','正在翻开相册…'));status.replaceChildren();
    }
    const read=++v.read;
    try{
      for(let start=0;start<rows.length;start+=128){
        const batch=rows.slice(start,start+128);
        const ids=await Promise.all(batch.map(r=>data.hashText('album:v1\n'+r.path)));
        if(!current(v)||v.read!==read)return;
        const {items}=await albumRequest(v,{op:'lookup',ids});
        if(!Array.isArray(items)||items.some(m=>!validEntry(m)||!ids.includes(m.id)))throw Error('invalid');
        const metadata=new Map(items.map(m=>[m.id,m]));
        batch.forEach((r,i)=>{r.entry=metadata.get(ids[i])||{id:ids[i],rev:0,title:'',note:'',removed:false};});
      }
      if(!current(v)||v.read!==read)return;
      // Never show raw history while the removal markers are still loading.
      if(v.undo){
        const old=v.undo.row.entry;
        if(!rows.some(r=>r.entry.id===old.id&&r.entry.rev===old.rev&&r.entry.removed))v.undo=null;
      }
      const previous=keep?v.rows:null;
      v.rows=rows.filter(r=>!r.entry.removed&&allowed(r));
      v.page=keep?Math.min(v.page,Math.max(0,Math.ceil(v.rows.length/batch)-1)):0;
      album(v,false,previous);
      return true;
    }catch{
      if(!current(v)||v.read!==read)return;
      if(keep){
        // Only retain already verified rows still in the same visible history.
        const visible=new Set(rows.filter(r=>allowed(r)&&!r.entry?.removed).map(r=>r.path));
        if(v.rows.every(r=>allowed(r)&&visible.has(r.path))){
          const message='同步未完成，仍显示上次的相册。';
          if(v.undo&&status.querySelector('span'))status.querySelector('span').textContent=message+'可撤销上次删除。';
          else status.textContent=message;
          return false;
        }
        resetPhotos(v);status.replaceChildren();
      }
      v.rows=[];
      body.replaceChildren(group('sp-empty',el('p','','暂时读不到相册记录，请联网后重试。'),
        button('重试',()=>history(v),'sp-retry','retry')));
      return false;
    }
  }
  function albumBusy(v,value){
    v.writing=value;body.inert=value;extra.inert=value;$('back').disabled=value;
  }
  async function changePhoto(v,row,op,fields={}){
    if(!current(v)||v.writing||!allowed(row))return;
    const old=row.entry;
    v.read++;albumBusy(v,true);
    status.textContent=op==='remove'?'正在从相册删除…':'正在保存…';
    try{
      const {item}=await albumRequest(v,{op,id:old.id,rev:old.rev,...fields});
      if(!current(v)||!allowed(row))return;
      if(!validEntry(item)||item.id!==old.id||item.rev!==old.rev+1||item.removed!==(op==='remove'))throw Error('invalid');
      row.entry=item;
      if(op==='edit'){
        viewer(v,v.single,true);
        status.textContent='相册信息已保存';
      }else if(op==='remove'){
        v.undo={row,fields:{title:old.title,note:old.note}};
        v.rows.splice(v.single,1);
        v.page=Math.min(v.page,Math.max(0,Math.ceil(v.rows.length/batch)-1));
        album(v,true);
      }else{
        v.undo=null;
        await history(v);
        if(current(v))status.textContent='已撤销删除';
      }
    }catch(error){
      if(!current(v))return;
      const conflict=error.message==='conflict';
      status.replaceChildren(el('span','',conflict?'另一处已改过这张照片。':'未能确认结果，请联网后核对。'),
        button('重新载入',()=>{v.undo=null;void history(v);},'sp-reload'));
    }finally{if(current(v))albumBusy(v,false);}
  }
  function photoForm(v,row,remove=false){
    if(!current(v)||v.navigating||!allowed(row))return;
    const box=body.querySelector('.sp-photo'),m=row.entry;
    extra.replaceChildren();status.replaceChildren();v.form={dirty:()=>false};
    title.textContent=remove?'从相册删除':'编辑照片';
    const form=el('form','sp-editor'),cancel=button('取消',()=>viewer(v,v.single,true),'sp-cancel');
    const submit=button(remove?'确认删除':'保存',null,remove?'sp-primary sp-danger':'sp-primary');
    submit.type='submit';
    if(remove){
      form.append(el('p','sp-confirm','只删除这张照片在相册里的记录和备注。原聊天消息、原图和其他照片都会保留。'));
      form.onsubmit=e=>{e.preventDefault();void changePhoto(v,row,'remove');};
    }else{
      const name=el('input'),note=el('textarea');
      name.maxLength=64;name.placeholder='给照片取个名字';name.value=m.title;
      note.maxLength=600;note.placeholder='记下拍照时的小事…';note.value=m.note;note.rows=3;
      const a=el('label','','标题'),b=el('label','','说明');
      a.append(name);b.append(note);
      const count=el('span','sp-length');
      form.append(a,b,group('sp-meta',el('span','','只修改相册，不改聊天原文'),count));
      const fields=()=>({title:name.value.trim(),note:note.value.trim()});
      v.form.dirty=()=>fields().title!==m.title||fields().note!==m.note;
      form.oninput=()=>{count.textContent=note.value.length+' / 600';submit.disabled=!v.form.dirty();};
      form.oninput();
      form.onsubmit=e=>{e.preventDefault();if(!submit.disabled)void changePhoto(v,row,'edit',fields());};
    }
    form.append(group('sp-controls',cancel,submit));body.replaceChildren(box,form);
    body.scrollTop=0;title.focus({preventScroll:true});
  }

  function album(v,restore=false,previous=null){
    const top=body.scrollTop,reuse=new Map();
    if(previous){
      const visible=new Map(v.rows.slice(v.page*batch,(v.page+1)*batch).map(r=>[r.path,r]));
      for(const thumb of body.querySelectorAll('.sp-thumb')){
        const img=thumb.querySelector('img'),old=previous[Number(thumb.dataset.index)];
        const next=visible.get(old.path);
        if(img&&next&&allowed(old)&&old.attachment.mime===next.attachment.mime&&
           old.attachment.size===next.attachment.size&&v.urls.delete(img.src))reuse.set(old.path,img);
      }
    }
    resetPhotos(v);
    v.single=v.target=v.form=null;delete panel.dataset.viewer;
    title.textContent=labels.album;status.textContent='';
    extra.replaceChildren(button('媒体柜',()=>shelf('media')));
    if(v.undo){
      const {row,fields}=v.undo;
      status.append(el('span','','已从相册删除，原图仍在聊天里。'),
        button('撤销',()=>changePhoto(v,row,'restore',fields),'sp-undo'));
    }
    const total=v.rows.length,offset=batch*v.page;
    body.replaceChildren(group('sp-summary',el('span','','聊天图片'),el('span','sp-count',total+' 张')));
    if(!total)body.append(el('p','sp-empty','相册里还没有照片。新发到普通对话里的图片会按日期排在这里。'));
    const signal=(v.photos=new AbortController()).signal;
    const jobs=[];
    let running=0;
    function pump(){
      while(running<3&&jobs.length&&!signal.aborted){
        const box=jobs.shift();running++;
        photo(v,v.rows[Number(box.dataset.index)],box,signal).finally(()=>{running--;pump();});
      }
    }
    v.observer=new IntersectionObserver(entries=>{
      for(const job of entries)if(job.isIntersecting){
        v.observer?.unobserve(job.target);jobs.push(job.target);
      }
      pump();
    },{root:body,rootMargin:'190px'});
    let day,grid;
    v.rows.slice(offset,offset+batch).forEach((row,i)=>{
      const d=data.dayKey(row.message.ts),index=i+offset;
      if(day!==d){
        day=d;grid=el('div','sp-grid');
        body.append(el('h3','sp-date',data.dateLabel(row.message.ts)||'日期未记录'),grid);
      }
      const b=button('',()=>{v.top=body.scrollTop;viewer(v,index);},'sp-thumb');
      b.setAttribute('aria-label',row.entry.title||'查看第 '+(index+1)+' 张图片');b.dataset.index=index;
      grid.append(b);
      const img=reuse.get(row.path);
      if(img){
        v.urls.add(img.src);b.append(img);
        if(row.entry.title)b.append(el('span','sp-photo-title',row.entry.title));
      }else v.observer.observe(b);
    });
    if(total>batch){
      const prev=arrow('上一页',()=>{v.page--;album(v);},'back');
      const next=arrow('下一页',()=>{v.page++;album(v);},'next');
      prev.disabled=!v.page;next.disabled=offset+batch>=total;
      body.append(group('sp-controls',prev,el('span','',(v.page+1)+' / '+Math.ceil(total/batch)),next));
    }
    body.append(syncControl(v));
    body.scrollTop=previous?top:restore?v.top||0:0;
    if(restore)body.querySelector('[data-index="'+v.last+'"]')?.focus({preventScroll:true});
  }
  function viewer(v,index,reuse=false){
    if(!current(v)||!v.rows[index])return;
    if(!allowed(v.rows[index])){close();return;}
    v.read++;
    const existing=reuse?body.querySelector('.sp-photo'):null;
    if(!existing)resetPhotos(v);
    v.form=null;v.single=v.last=index;
    if(v.page!==Math.floor(index/batch)){v.page=Math.floor(index/batch);v.top=0;}
    panel.dataset.viewer='true';extra.replaceChildren();status.textContent='';
    title.textContent=(index+1)+' / '+v.rows.length;
    const row=v.target=v.rows[index],box=existing||el('div','sp-photo','正在打开…');
    const edit=button('编辑',()=>photoForm(v,row),'sp-edit');
    const remove=button('',()=>photoForm(v,row,true),'sp-delete','trash');
    remove.setAttribute('aria-label','从相册删除');remove.title='从相册删除';
    extra.append(edit,remove);
    const prev=arrow('上一张',()=>viewer(v,index-1),'back');
    const next=arrow('下一张',()=>viewer(v,index+1),'next');
    prev.disabled=index===0;next.disabled=index===v.rows.length-1;
    const m=row.entry,caption=group('sp-caption',el('strong','',m.title||row.title));
    if(m.note)caption.append(el('p','sp-note',m.note));
    caption.append(el('div','sp-origin',(m.title?row.title+' · ':'')+data.messageTime(row.message.ts)));
    body.replaceChildren(box,caption,
      group('sp-controls',prev,button('回到原消息',()=>original(v,row),'sp-primary'),next));
    let touch;
    box.ontouchstart=e=>{touch=e.touches.length===1?e.touches[0]:null;};
    box.ontouchend=e=>{
      if(v.form||v.writing||!touch||e.touches.length)return;
      const dx=e.changedTouches[0].clientX-touch.clientX,dy=e.changedTouches[0].clientY-touch.clientY;
      if(Math.abs(dx)>Math.max(48,Math.abs(dy)*1.5))viewer(v,index-Math.sign(dx));
    };
    title.focus({preventScroll:true});body.scrollTop=0;
    if(!existing)void photo(v,row,box,(v.photos=new AbortController()).signal);
  }
  panel.addEventListener('keydown',e=>{
    if(view?.single==null||view.form||view.writing)return;
    if(e.key==='ArrowLeft'||e.key==='ArrowRight'){
      e.preventDefault();viewer(view,view.single+(e.key==='ArrowLeft'?-1:1));
    }
  });

  function echo(v){
    extra.replaceChildren(button('会话列表',()=>{close();ui.showPage('list');}));
    const search=el('input');search.type='search';search.placeholder='在旧消息里找一句话';
    search.setAttribute('aria-label','搜索回响');search.maxLength=120;search.value=v.query;
    const roles=el('div','sp-roles'),stage=el('section','sp-stage');
    roles.setAttribute('role','group');roles.setAttribute('aria-label','说话的人');
    const names=window.GuitingMirror.names();
    for(const [id,label] of [['','全部'],['human','我说的'],['ai',names.ai+'说的']]){
      const b=button(label,()=>{v.role=id;filter();});
      b.dataset.role=id;roles.append(b);
    }
    let matches=[],index=0;
    function pick(){
      // Draw without immediately repeating the last entry, including two-item sets.
      if(matches.length>1)index=(index+1+Math.floor(Math.random()*(matches.length-1)))%matches.length;
      show();
    }
    function show(){
      status.textContent='';
      const row=v.target=matches[index];
      if(!row){
        stage.replaceChildren(el('p','sp-empty',v.rows.length?'没有找到这句话。试试别的词，或换一位说话的人。':'载入聊天记录后，就能在这里翻到说过的话。'));
        return;
      }
      if(!allowed(row)){close();return;}
      const m=row.message;
      const time=el('span','',data.messageTime(m.ts)),author=el('strong','',m.from==='human'?'我':names.ai);
      const quote=el('blockquote','sp-quote',m.text.trim());
      quote.tabIndex=0;
      const card=group('sp-letter',group('sp-written',author,time),
        el('span','sp-mark','“'),quote,group('sp-source',el('span','',row.title),el('span','sp-count',(index+1)+' / '+matches.length)));
      card.querySelector('.sp-mark').setAttribute('aria-hidden','true');
      const shuffle=button('换一句',pick,'sp-shuffle','retry');
      shuffle.disabled=matches.length<2;
      stage.replaceChildren(card,group('sp-controls',shuffle,button('回到原消息',()=>original(v,row),'sp-primary')));
    }
    function filter(){
      for(const b of roles.children)b.setAttribute('aria-pressed',String(b.dataset.role===v.role));
      const norm=s=>s.normalize('NFKC').toLocaleLowerCase();
      const terms=norm(v.query.trim()).split(/\s+/).filter(Boolean);
      matches=v.rows.filter(r=>{
        if(v.role&&r.message.from!==v.role)return false;
        if(!terms.length)return true;
        const text=norm(r.message.text);
        return terms.every(term=>text.includes(term));
      });
      index=terms.length?0:Math.floor(Math.random()*matches.length);
      show();
    }
    let timer;
    window.GuitingFeel.bindSearch(search,value=>{
      v.query=value;
      clearTimeout(timer);
      timer=setTimeout(()=>{if(current(v)&&search.isConnected)filter();},120);
    });
    body.replaceChildren(group('sp-search',ui.icon('search'),search),roles,stage,syncControl(v));
    body.scrollTop=0;filter();
  }

  // The relay returns past visits and current selections. Opening this page
  // never asks the model to browse or fetches an external image or feed.
  function engawa(v){
    const tabs=group('sp-roles eg-tabs'),page=el('div','eg-page');
    const types={article:'打开文章',poem:'诗词',art:'馆藏',apod:'天文图',sky_tonight:'夜空',
      rss_read:'翻阅目录',hobby_corner:'浏览资讯',shelf:'查看书架',shelf_suggest:'浏览推荐',
      arxiv_new:'论文速览',on_this_day:'往年今日'};
    const tags={architecture:'建筑',longform:'长文',wonder:'奇闻',science:'科学',ocean:'海洋',hobby:'爱好'};
    const refresh=button('刷新',()=>load(),'eg-refresh','retry');
    const names=[['history','最近逛过'],['subscriptions','订阅'],['hobbies','爱好']];
    let key='history',state=null,busy=false;
    function isHere(){return current(v)&&!document.hidden&&!v.life.signal.aborted;}
    const dateKey=d=>[d.getFullYear(),d.getMonth()+1,d.getDate()].join('-');
    const digits=n=>String(n).padStart(2,'0');
    function label(d){
      const now=new Date(),yesterday=new Date(now);
      yesterday.setDate(now.getDate()-1);
      const day=(d.getFullYear()===now.getFullYear()?'':d.getFullYear()+'年')+(d.getMonth()+1)+'月'+d.getDate()+'日';
      return (dateKey(d)===dateKey(now)?'今天 · ':dateKey(d)===dateKey(yesterday)?'昨天 · ':'')+day;
    }
    function link(raw){
      try{
        const u=new URL(raw);
        if(u.protocol!=='https:'||u.port||u.username||u.password||u.search||u.hash||
          !/^[a-z0-9.-]+\.[a-z]{2,63}$/.test(u.hostname)||/\.(local|localhost|internal|lan)$/.test(u.hostname))return '';
        return u.href;
      }catch{return '';}
    }
    function visit(row,d){
      const clock=el('time','eg-clock',digits(d.getHours())+':'+digits(d.getMinutes()));
      clock.dateTime=d.toISOString();
      const lead=el('div','eg-meta',[types[row.kind],row.site].filter(Boolean).join(' · '));
      const item=group('eg-item',lead);
      if(row.kind==='poem'){
        item.append(el('blockquote','eg-title',row.sentence),
          el('p','eg-credit',[row.author,row.title?'《'+row.title+'》':''].filter(Boolean).join(' ')));
      }else{
        const href=['article','art','apod'].includes(row.kind)&&row.url&&link(row.url);
        const title=el(href?'a':'p','eg-title',row.title);
        if(href){
          title.href=href;title.target='_blank';title.rel='noopener noreferrer';title.referrerPolicy='no-referrer';
          const arrow=el('span','eg-out','↗');arrow.setAttribute('aria-hidden','true');title.append(arrow);
          title.setAttribute('aria-label',row.title+'，在新窗口打开原页');
        }
        item.append(title);
      }
      if(Array.isArray(row.headlines)&&row.headlines.length){
        const details=el('details','eg-details'),list=el('ul');
        const preview={shelf:'书架上的站点',shelf_suggest:'推荐的站点',on_this_day:'当日条目'}[row.kind]||'当时的标题';
        details.append(el('summary','',preview+' · '+(row.partial?'选列 ':'')+row.headlines.length),list);
        for(const line of row.headlines)list.append(el('li','',line));
        item.append(details);
      }
      return group('eg-visit',clock,item);
    }
    function empty(text,compact=false){page.append(el('p',compact?'eg-note':'sp-empty',text));}
    function historyList(start=0){
      if(!state.remember)return empty('檐廊的阅读记录已关闭。');
      if(!state.history.length)return empty('晏川还没留下足迹。');
      let day=start?dateKey(new Date(state.history[start-1].at)):'';
      for(const row of state.history.slice(start)){
        const d=new Date(row.at);
        if(!Number.isFinite(+d)||!Object.hasOwn(types,row.kind))continue;
        if(day!==dateKey(d)){
          day=dateKey(d);page.append(el('h3','eg-day',label(d)));
        }
        page.append(visit(row,d));
      }
      if(state.next){
        const more=button('更早的足迹',()=>load(state.next),'eg-more');
        more.disabled=busy;page.append(more);
      }else page.append(el('p','eg-end','保留近 180 天的记录，最多 2,000 条。'));
    }
    function source(row){
      const meta=[row.site,...(row.tags||[]).map(t=>tags[t])].filter(Boolean);
      return group('eg-source',el('h3','eg-title',row.title),el('div','eg-meta',meta.join(' · ')));
    }
    function show(){
      if(!isHere()||!state)return;
      for(const tab of tabs.children)tab.setAttribute('aria-pressed',String(tab.dataset.engawa===key));
      page.replaceChildren();
      if(!state.enabled)empty('檐廊暂时停用，仍可翻看已有记录。',true);
      const list=state[key];
      if(list===null){
        empty('这部分暂时读不到，请刷新再试。',true);
      }else if(key==='history')historyList();
      else if(key==='subscriptions'){
        if(!list.length)empty('晏川还没有自己订阅的站点。',true);
        else{
          page.append(el('h3','eg-day','晏川订阅的站点 · '+list.length));
          for(const row of list)page.append(source(row));
        }
      }else{
        if(!list.length)return empty('晏川还没有记下新的爱好。');
        page.append(el('h3','eg-day','晏川在关注 · '+list.length));
        for(const row of list){
          const added=row.added?row.added.replaceAll('-','.')+' 起':'';
          page.append(group('eg-hobby',el('h3','eg-title',row.topic),el('small','eg-meta',added)));
        }
      }
      if(key==='subscriptions'&&state.builtins.length){
        const shelf=el('details','eg-shelf');
        shelf.append(el('summary','','内置书架 · '+state.builtins.length+' 个站点'));
        for(const row of state.builtins)shelf.append(source(row));
        page.append(shelf);
      }
    }
    async function load(cursor=''){
      if(busy||!isHere())return;
      busy=refresh.disabled=true;
      const more=page.querySelector('.eg-more');
      if(more)more.disabled=true;
      status.textContent=cursor?'正在翻到更早的足迹…':state?'正在刷新…':'';
      if(!state)page.replaceChildren(el('p','sp-empty','正在翻开檐廊…'));
      const ctrl=new AbortController(),abort=()=>ctrl.abort(),timer=setTimeout(abort,15000);
      v.life.signal.addEventListener('abort',abort,{once:true});
      try{
        const r=await v.owner.request('/app/engawa'+(cursor?'?before='+encodeURIComponent(cursor):''),
          {signal:ctrl.signal,cache:'no-store',redirect:'error'});
        if(!r.ok)throw Error();
        const data=await r.json();
        if(!isHere())return;
        if(data?.ok!==true||data.contract_version!==1||typeof data.remember!=='boolean'||
          typeof data.next!=='string'||!/^([1-9]\d{0,17})?$/.test(data.next)||
          !(data.history===null||Array.isArray(data.history))||
          (!cursor&&(!Array.isArray(data.builtins)||![data.subscriptions,data.hobbies].every(x=>x===null||Array.isArray(x))))||
          (cursor&&(data.history===null||data.next===cursor)))throw Error();
        const size=cursor?state.history.length:0;
        if(cursor){
          state.history=data.remember?state.history.concat(data.history):[];
          state.next=data.next;state.remember=data.remember;
        }else{state=data;body.scrollTop=0;}
        status.textContent='';
        if(cursor&&key==='history'&&data.remember&&size&&page.querySelector('.eg-more')){
          // Preserve expanded lists and the reader's scroll position when paging.
          page.querySelector('.eg-more').remove();
          historyList(size);
        }else if(!cursor||key==='history')show();
      }catch{
        if(!isHere())return;
        if(!state)page.replaceChildren(el('p','sp-empty','暂时打不开檐廊，联网后再试。'));
        status.replaceChildren(el('span','',cursor?'更早的记录暂时读不到。':state?'未能刷新，仍显示上次的记录。':'加载失败。'),
          button('重试',()=>load(cursor),'sp-retry'));
      }finally{
        clearTimeout(timer);v.life.signal.removeEventListener('abort',abort);
        busy=refresh.disabled=false;
        const button=page.querySelector('.eg-more');
        if(button)button.disabled=false;
      }
    }
    for(const [id,name] of names){
      const tab=button(name,()=>{
        if(key===id)return;
        key=id;body.scrollTop=0;
        for(const t of tabs.children)t.setAttribute('aria-pressed',String(t.dataset.engawa===key));
        show();
      });
      tab.setAttribute('aria-pressed',String(id===key));tab.dataset.engawa=id;tabs.append(tab);
    }
    extra.replaceChildren(refresh);body.replaceChildren(tabs,page);body.scrollTop=0;
    void load();
  }

  function us(v){
    const names=window.GuitingMirror.names();
    extra.replaceChildren(button('镜面',()=>launch(()=>window.GuitingMirror.open())));
    const identity=group('sp-identity',art('hero_dried_roses'),
      group('sp-names',el('span','',names.human),el('span','','×'),el('span','',names.ai)));
    const shortcuts=el('div','sp-shortcuts');
    for(const [name,img,fn] of [
      ['信箱','26_satin_bow_heart',()=>shelf('note')],
      ['日记','37_bat_book_page',()=>shelf('diary')],
      ['此刻','icon_03_moment',()=>launch(()=>window.GuitingMoment.open())],
      ['素材库','icon_04_shared',()=>shelf('material')]
    ]){
      const b=button(name,fn);b.prepend(art(img));shortcuts.append(b);
    }
    const circle=button('',()=>open('circle'),'sp-circle-link');
    circle.append(window.GuitingCircle.icon('circle'),el('span','','双人朋友圈'),el('small','','仅彼此可见'),ui.icon('next'));
    const watch=button('',()=>open('watch'),'sp-watch-link');
    watch.append(window.GuitingWatch.icon(),el('span','','一起看'),el('small','','B 站 · 私人弹幕'),ui.icon('next'));
    const journal=button('',()=>open('journal'),'sp-journal-link');
    journal.append(window.GuitingJournal.icon(),el('span','','手帐日历'),el('small','','日程 · 便签 · 拼贴'),ui.icon('next'));
    const records=button('',()=>launch(()=>window.GuitingRecords?.open()),'sp-watch-link');
    records.id='us-records';
    records.append(document.querySelector('#record-tool svg').cloneNode(true),el('span','','唱片柜'),el('small','','互赠的歌 · 专属歌单'),ui.icon('next'));
    body.replaceChildren(identity,shortcuts,circle,watch,records,journal);
    body.scrollTop=0;
    function section(tab,label,empty){
      const home=tab==='home',key=home?'note':tab,list=el('div',home?'sp-paper':'sp-timeline');
      const head=group('sp-section',el('h3','',label),button(home?'打开信箱':'查看全部',()=>shelf(key),'sp-more','next'));
      body.append(head,list);
      async function load(){
        list.replaceChildren(el('p','sp-muted','正在翻开…'));
        try{
          const items=await window.GuitingNest.overview(tab,v.life.signal);
          if(!current(v))return;
          list.replaceChildren();
          for(const item of items){
            if(item.source&&!allowed(item.source))continue;
            const b=button('',()=>shelf(key,item),'sp-item');
            const date=String(item.day||'').replaceAll('-','.');
            if(home){
              b.append(el('span','sp-preview',item.text||item.title),el('small','',date));
            }else{
              b.append(el('small','',date),el('span','sp-preview',item.title||item.text||item.tag),ui.icon('next'));
            }
            list.append(b);
          }
          if(!list.childElementCount)list.append(button(empty,()=>shelf(key),'sp-empty-link'));
        }catch{
          if(current(v))list.replaceChildren(button('暂时没能读到，点这里重试',load,'sp-empty-link'));
        }
      }
      void load();
    }
    section('home','置顶纸条','从信箱里选一张纸条放在这里');
    section('timeline','时间线','去时间线记下第一件事');
  }
  window.GuitingSharedPages=Object.freeze({bind,open,prepareUpdate(){
    if(view?.writing||view?.form?.dirty()||view?.circle?.busy()||view?.watch?.busy()||view?.journal?.busy())throw Error('album_busy');
  }});
})();
