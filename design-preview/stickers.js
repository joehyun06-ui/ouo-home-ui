/* Single-owner shelf. Only opaque references enter the ordinary chat outbox.
   No credentials in media URLs and no private image or catalogue in storage. */
(() => {
  'use strict';
  const $=s=>document.querySelector(s);
  const tag=/\[sticker:([1-9][0-9]{7})\]/g;
  const valid=id=>typeof id==='string' && /^[1-9][0-9]{7}$/.test(id);
  const base='/app/stickers';
  const notes={
    name:'请输入 1 到 24 个字的表情名，避开括号和换行。',too_large:'单张图片不能超过 5 MB。',
    format:'图片无法读取，请换一张 PNG、JPG、GIF 或 WebP。',dimensions:'图片尺寸或动画帧数太大，试试缩小后再上传。',
    duplicate:'这张表情已经在抽屉里了。',full:'抽屉空间不足，请移除不用的表情。',
    stale:'另一台设备改过这张表情，列表已刷新。',missing:'这张表情已被移除。',busy:'正在处理其他图片，请稍后再试。',
    vision_busy:'正在处理其他请求，请稍后再试。',
    vision_session:'会话已变化，请重新打开表情包。',
    vision_unavailable:'当前模型暂时不可用，可以手动起名。',
    vision_failed:'没能识别这张图。请手动起名，或换用能看图的模型。',
    vision_duplicate:'这次识别已经提交过了，没有重复请求。',
    vision_uncertain:'没有收到识别结果，可能已消耗额度。没有自动重试。'
  };
  function el(name,cls,text){
    const n=document.createElement(name);
    if(cls)n.className=cls;
    if(text!==undefined)n.textContent=text;
    return n;
  }
  function button(text,fn,cls){
    const b=el('button',cls,text);b.type='button';b.onclick=fn;return b;
  }
  const note=text=>el('p','ss-note',text);
  const row=(...children)=>{const r=el('div','ss-row');r.append(...children);return r;};
  function field(value){
    const i=el('input');i.type='text';i.placeholder='起个名字，如「贴贴」';
    i.autocomplete='off';i.value=value;i.setAttribute('aria-label','表情名称');return i;
  }
  function create(host){
    const dialog=$('#sticker-shelf'),main=$('#sticker-main'),status=$('#sticker-notice');
    const open=$('#sticker-open'),tool=$('#sticker-tool'),manage=$('#sticker-manage');
    const back=$('#sticker-back'),close=$('#sticker-close'),pick=$('#sticker-files');
    if(!dialog||!open||!tool||!window.IntersectionObserver)return null;
    let owner=null,state=null,filter=0,query='',editing=false,busy=false,screen='',epoch=0;
    let action=null;
    const media=new Map(),files=new Map(),suggestions=new Map();
    const here=()=>dialog.open && owner && owner===host.session();
    function notice(text='',bad=false){status.textContent=text;status.dataset.error=String(bad);}
    function release(img){
      const job=media.get(img);if(!job)return;
      observer.unobserve(img);job.abort?.abort();
      img.removeAttribute('src');
      if(job.url)URL.revokeObjectURL(job.url);
      media.delete(img);
    }
    function cleanup(){
      for(const img of media.keys())if(!img.isConnected)release(img);
      for(const [img,url] of files)if(!img.isConnected){URL.revokeObjectURL(url);files.delete(img);}
    }
    function fail(img,missing){
      release(img);img.dataset.failed='true';img.alt=missing?'表情已移除':'表情暂不可用';
    }
    async function loadImage(img){
      const job=media.get(img),id=img.dataset.sticker;
      if(!job || !valid(id) || !host.session() || job.abort || !img.isConnected)return;
      job.abort=new AbortController();
      const timer=setTimeout(()=>job.abort.abort(),18000);
      try{
        const res=await host.request(base+'/'+id+'/'+(img.dataset.thumb?'thumb':'image'),
          {cache:'no-store',signal:job.abort.signal});
        if(!res.ok)throw Error(String(res.status));
        const blob=await res.blob();
        if(!/^image\/(gif|png|webp|jpeg)$/.test(blob.type)||blob.size>5*1024*1024)throw Error();
        if(media.get(img)!==job||!img.isConnected||job.sid!==host.session())return;
        img.onerror=()=>{if(media.get(img)===job)fail(img,false);};
        img.src=job.url=URL.createObjectURL(blob);
      }catch(e){if(media.get(img)===job)fail(img,e.message==='404');}
      finally{clearTimeout(timer);}
    }
    const observer=new IntersectionObserver(entries=>{
      for(const e of entries)if(e.isIntersecting){observer.unobserve(e.target);void loadImage(e.target);}
    });
    function sync(){
      const sid=host.session();
      open.hidden=tool.hidden=!sid;
      if(dialog.open&&sid!==owner)dialog.close();
      for(const [img,job] of media)if(job.sid!==sid)release(img);
      cleanup();
      if(!sid||$('#app-shell').dataset.page!=='chat')return;
      for(const img of document.querySelectorAll('#messages img[data-sticker],#sticker-shelf img[data-sticker]')){
        if(media.has(img)||img.dataset.failed)continue;
        media.set(img,{sid});observer.observe(img);
      }
    }
    function image(id,name,thumb=false){
      const img=el('img','gt-sticker');img.alt=name;img.dataset.sticker=id;
      if(thumb)img.dataset.thumb='1';
      return img;
    }
    function display(m){
      if(m.from!=='ai'||typeof m.text!=='string')return m.text;
      if(m.streaming||m.incomplete)return m.text.replace(/\[sticker:[^\]\n]*(?:\]|$)/g,'');
      return m.text;
    }
    const summary=text=>text?.replace(tag,'[表情包]');
    function decorate(root,m){
      if(!m.text?.includes('[sticker:')||m.streaming||m.incomplete||!['reply','user'].includes(m.kind)){
        root.closest('.bubble.gt-sticker-only')?.classList.remove('gt-sticker-only');
        return;
      }
      const walker=document.createTreeWalker(root,NodeFilter.SHOW_TEXT);
      const matches=[];
      for(let n=walker.nextNode();n;n=walker.nextNode()){
        if(n.data.includes('[sticker:')&&!n.parentElement.closest('a,pre,code,button'))matches.push(n);
      }
      let count=root.querySelectorAll('img.gt-sticker').length;
      for(const n of matches){
        let last=0;const chunk=document.createDocumentFragment();
        for(const found of n.data.matchAll(tag)){
          const id=found[1];
          if((m.from==='ai'&&(count||id!==m.meta?.sticker_id))||count>=4)continue;
          chunk.append(n.data.slice(last,found.index),image(id,'表情包'));count++;
          last=found.index+found[0].length;
        }
        if(last){chunk.append(n.data.slice(last));n.replaceWith(chunk);}
      }
      root.closest('.bubble')?.classList.toggle('gt-sticker-only',!!root.querySelector('.gt-sticker')&&!root.textContent.trim()&&!m.meta?.attachments?.length);
    }
    function reset(){
      epoch++;action?.abort();action=null;state=null;owner=null;busy=false;editing=false;filter=0;query='';
      pick.value='';main.replaceChildren();notice();cleanup();suggestions.clear();
      dialog.dataset.busy='false';close.disabled=false;manage.disabled=false;back.disabled=false;main.inert=false;
    }
    function start(name,title){
      screen=name;back.hidden=name==='grid';manage.hidden=name!=='grid'||!state?.items.length;
      $('#sticker-title').textContent=title;
      main.replaceChildren();dialog.scrollTop=0;notice();cleanup();
    }
    function block(on){
      busy=on;main.inert=on;back.disabled=manage.disabled=close.disabled=on;dialog.dataset.busy=String(on);
    }
    async function request(suffix='',options={}){
      if(!here())throw Error('changed');
      const ctrl=new AbortController();action=ctrl;
      const timer=setTimeout(()=>ctrl.abort(),options.method==='POST'?45000:15000);
      try{
        const res=await host.request(base+suffix,{cache:'no-store',...options,signal:ctrl.signal});
        const data=await res.json().catch(()=>null);
        if(!res.ok)throw Error(data?.error||'unavailable');
        if(!here()||ctrl!==action)throw Error('changed');
        if(suffix==='/recognize'){
          if(data?.request_id!==options.body.get('request_id')||typeof data?.name!=='string'||
             !data.name.trim()||[...data.name].length>24)throw Error('vision_uncertain');
          return data;
        }
        if(!data||!Array.isArray(data.items)||!data.items.every(r=>valid(r.id)&&typeof r.name==='string'&&typeof r.allowed==='boolean'))throw Error('invalid');
        return data;
      }finally{clearTimeout(timer);}
    }
    async function run(task){
      if(busy||!here())return;
      const runId=epoch;block(true);notice();
      try{await task();}
      catch(e){
        if(runId!==epoch||!here())return;
        if(['stale','missing'].includes(e.message)){
          try{state=await request();grid();}catch{if(runId===epoch&&here())unavailable();}
        }
        if(runId===epoch&&here())notice(Object.hasOwn(notes,e.message)?notes[e.message]:'暂时无法确认操作结果，请重新打开抽屉核对。',true);
      }finally{if(runId===epoch)block(false);}
    }
    function unavailable(){
      start('grid','表情包');
      main.append(note('暂时读不到表情包。'),button('重新加载',refresh,'ss-wide'));
    }
    function refresh(){
      return run(async()=>{
        start('grid','表情包');notice('正在打开抽屉…');
        try{state=await request();grid();}
        catch{if(here()&&screen==='grid'&&!state)unavailable();else throw Error('unavailable');}
      });
    }
    function grid(){
      if(!here()||!state)return;
      start('grid',editing?'管理表情':'表情包');manage.textContent=editing?'完成':'管理';
      const upload=button('添加表情',()=>pick.click(),'primary-action');
      if(!state.items.length){
        const empty=el('div','ss-empty');
        empty.append(el('h3','','把喜欢的表情放进来'),note('从相册选图，给它起个名字。动图也可以。'),upload);
        main.append(empty,note('默认仅你可发。打开「晏川可用」后，我就能按名字选用。'));
        return;
      }
      const search=el('input');search.type='search';search.placeholder='搜索表情';search.value=query;
      search.setAttribute('aria-label','搜索表情');
      const tabs=el('div','ss-filters'),box=el('div');
      function results(){
        box.replaceChildren();
        const items=state.items.filter(it=>(filter===0||it.allowed===(filter===1))&&
          it.name.toLowerCase().includes(query.trim().toLowerCase()));
        [...tabs.children].forEach((tab,i)=>tab.setAttribute('aria-pressed',String(i===filter)));
        if(!items.length)box.append(note(query?'没找到这个名字。':filter===1?'在管理中打开「晏川可用」，我就可以选用它。':'这里还没有仅你可发的表情。'));
        else{
          const gallery=el('div','ss-grid');
          for(const it of items){
            const b=button('',()=>editing?edit(it):preview(it),'ss-cell');
            b.setAttribute('aria-label',(editing?'管理':'预览')+it.name);
            const frame=el('span');frame.append(image(it.id,'',true));
            if(it.animated)frame.append(el('small','','动'));
            b.append(frame,el('b','',it.name));
            if(editing){const access=el('em','',it.allowed?'晏川可用':'仅我');access.dataset.enabled=String(it.allowed);b.append(access);}
            gallery.append(b);
          }
          box.append(gallery);
        }
        sync();
      }
      ['全部','晏川可用','仅我'].forEach((name,i)=>tabs.append(button(name,()=>{filter=i;results();})));
      window.GuitingFeel.bindSearch(search,value=>{query=value;results();});
      const used=state.used/1048576;
      const info=state.items.length+' / '+state.maxItems+' 张 · '+(used<.1?'不足 0.1':used.toFixed(1))+' / '+Math.round(state.limit/1048576)+' MB';
      main.append(row(search,upload),tabs,box,note(info));results();
    }
    function preview(it){
      start('preview','发送表情');
      const draft=host.draft();
      main.append(image(it.id,it.name),el('p','ss-caption',it.name));
      main.firstChild.classList.add('ss-preview');
      if(draft.trim())main.append(note('与输入框中的文字一起发送'),el('p','ss-draft',draft));
      const post=button(draft.trim()?'一起发送':'发送表情',()=>run(async()=>{
        const current=await request();
        const selected=current.items.find(r=>r.id===it.id);
        if(!selected||selected.version!==it.version){state=current;grid();notice('这张表情有更新，请重新选择。',true);return;}
        const reason=host.post(it.id,owner,draft);
        if(reason)notice(reason,true);else dialog.close();
      }),'primary-action ss-wide');
      main.append(post,button('管理这张表情',()=>edit(it),'ss-wide'));sync();
    }
    function visionNote(){
      const model=host.provider()==='codex'?'Codex 会话模型':'API 主模型';
      return note('点「自动识别」才会调用'+model+'，可能消耗额度。只发送所选表情的压缩预览，动图会先抽帧。');
    }
    function naming({file,it,remove}){
      const name=field(it?.name||''), key=it?.id||file;
      const box=el('div','ss-naming'), hint=el('div','ss-suggestion');
      hint.setAttribute('role','status');
      const provider=host.provider();
      const identify=button('自动识别',()=>run(async()=>{
        if(!here()||!box.isConnected||provider!==host.provider())return;
        if(suggestions.has(key)){show(suggestions.get(key));return;}
        if(!navigator.onLine||!host.readyForVision()){
          hint.textContent='请等连接恢复、当前回复结束后再识别。';return;
        }
        const form=new FormData();
        form.set('session_id',owner);form.set('provider',provider);form.set('request_id',crypto.randomUUID());
        if(file)form.set('file',file,'sticker');
        else{form.set('id',it.id);form.set('version',String(it.version));}
        hint.replaceChildren();identify.disabled=true;identify.textContent='识别中…';
        try{
          const data=await request('/recognize',{method:'POST',body:form});
          if(!box.isConnected||!here()||provider!==host.provider())return;
          suggestions.set(key,data.name);show(data.name);
        }catch(e){
          if(!box.isConnected||!here())return;
          if(['stale','missing'].includes(e.message))throw e;
          hint.textContent=Object.hasOwn(notes,e.message)?notes[e.message]:notes.vision_uncertain;
          identify.disabled=false;identify.textContent='自动识别';
        }
      }),'ss-recognize');
      function show(value){
        if(!name.value.trim())name.value=value;
        identify.disabled=true;identify.textContent='已识别';
        hint.textContent=name.value===value?'已填入建议名称，可修改后保存。':'建议用「'+value+'」';
        if(name.value!==value)hint.append(button('采用',()=>{name.value=value;show(value);},'ss-use'));
      }
      const header=remove?row(identify,remove):row(el('span','ss-label','表情名称'),identify);
      header.classList.add('ss-name-head');
      box.append(header,name,hint);
      if(suggestions.has(key))show(suggestions.get(key));
      return box;
    }
    function edit(it){
      start('edit','编辑表情');
      const pic=image(it.id,it.name);pic.classList.add('ss-preview');
      const fields=naming({it}),name=fields.querySelector('input');
      const toggle=button('',()=>set(!allowed),'ss-switch');toggle.setAttribute('role','switch');
      toggle.setAttribute('aria-label','晏川可用');let allowed=it.allowed;
      function set(on){allowed=on;toggle.textContent=allowed?'已开启':'已关闭';toggle.setAttribute('aria-checked',String(allowed));}
      set(allowed);
      const permission=el('div','ss-permission');permission.append('晏川可用',toggle);
      const save=button('保存',()=>run(async()=>{
        if(!name.value.trim()||[...name.value.trim()].length>24){notice(notes.name,true);return;}
        state=await request('/'+it.id,{method:'PATCH',headers:{'Content-Type':'application/json'},
          body:JSON.stringify({name:name.value.trim(),allowed,version:it.version})});
        filter=0;query='';grid();notice('已保存。');
      }),'primary-action');
      const remove=button('删除',()=>{
        if(!confirm('删除「'+it.name+'」？所有设备上的原图都会移除，聊天记录里会显示“表情已移除”。'))return;
        void run(async()=>{
          state=await request('/'+it.id,{method:'DELETE',headers:{'Content-Type':'application/json'},body:JSON.stringify({version:it.version})});
          for(const img of document.querySelectorAll('#messages img[data-sticker]'))if(img.dataset.sticker===it.id)fail(img,true);
          if(!state.items.length)editing=false;
          grid();notice('已移除表情。');
        });
      },'ss-delete');
      const actions=row(remove,save);actions.classList.add('ss-actions');
      main.append(pic,fields,visionNote(),permission,
        note('开启后，晏川可以按名字选用。关闭后只有你能发。你发出时，模型会收到表情名。'),actions);sync();
    }
    function chosen(list){
      if(!list.length||!here())return;
      if(list.length>12){notice('一次最多选 12 张。',true);return;}
      if(list.some(f=>!f.size||f.size>5*1024*1024)){notice(notes.too_large,true);return;}
      if(list.some(f=>!/^image\/(gif|png|webp|jpeg)$/.test(f.type))){notice(notes.format,true);return;}
      start('upload','添加表情');
      const pending=el('div','ss-files');
      for(const f of list){
        const pic=el('img');pic.alt='待上传的表情';pic.src=URL.createObjectURL(f);files.set(pic,pic.src);
        const remove=button('移除',()=>{
          suggestions.delete(f);item.remove();cleanup();if(!pending.children.length)grid();
        });
        const item=row(pic,naming({file:f,remove}));item.file=f;pending.append(item);
      }
      const save=button('保存到抽屉',()=>run(async()=>{
        const batch=[...pending.children];
        if(batch.some(x=>!x.querySelector('input').value.trim()||[...x.querySelector('input').value.trim()].length>24)){notice(notes.name,true);return;}
        let i=0;
        for(const item of batch){
          notice('正在保存 '+(++i)+' / '+batch.length);
          const form=new FormData();form.append('file',item.file,'sticker');form.append('name',item.querySelector('input').value.trim());
          state=await request('',{method:'POST',body:form});suggestions.delete(item.file);item.remove();cleanup();
        }
        filter=0;editing=false;query='';grid();notice('已保存 '+batch.length+' 张。点「管理」可以授权给晏川。');
      }),'ss-wide primary-action');
      main.append(note('默认仅你可发。单张最多 5 MB，名字最多 24 个字。'),visionNote(),pending,save);
    }
    function enter(){
      if(!host.session()||dialog.open)return;
      $('#chat-tools-dialog').close();reset();owner=host.session();
      dialog.showModal();void refresh();
    }
    open.onclick=tool.onclick=enter;
    manage.onclick=()=>{editing=!editing;grid();};
    back.onclick=grid;
    close.onclick=()=>dialog.close();
    pick.onchange=()=>{const list=[...pick.files];pick.value='';chosen(list);};
    dialog.addEventListener('cancel',e=>{if(busy)e.preventDefault();});
    dialog.addEventListener('close',()=>{if(!dialog.open)reset();});
    function leave(){
      if(dialog.open)dialog.close();
      reset();for(const img of media.keys())release(img);
    }
    for(const event of ['guiting:auth-change','guiting:privacy-change','guiting:page-change','pagehide'])
      window.addEventListener(event,()=>{leave();if(event!=='pagehide')sync();});
    window.addEventListener('pageshow',sync);
    window.addEventListener('online',()=>{
      for(const img of document.querySelectorAll('#messages img[data-failed]'))delete img.dataset.failed;
      sync();
    });
    return {display,decorate,sync,summary};
  }
  window.GuitingStickers={create};
})();
