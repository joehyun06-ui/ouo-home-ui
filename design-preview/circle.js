/* The shared sheet owns one private feed. No drafts, pictures, URLs or
 * credentials are persisted by this view. Photos use the same auth as text. */
(()=>{
  'use strict';
  const el=(tag,cls='',text='')=>{
    const node=document.createElement(tag);node.className=cls;node.textContent=text;return node;
  };
  const box=(cls,...kids)=>{const node=el('div',cls);node.append(...kids);return node;};
  const button=(label,run,cls='')=>{
    const b=el('button',cls,label);b.type='button';b.onclick=run;return b;
  };
  const strokes={
    circle:'M14 7.5a6.5 6.5 0 1 0 0 9 M10 7.5a6.5 6.5 0 1 1 0 9 M9 12h6',
    write:'M12 6H5a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2v-7 M10 14l1-4 8-8 3 3-8 8-4 1Z',
    chat:'M6 18H5a3 3 0 0 1-3-3V6a3 3 0 0 1 3-3h14a3 3 0 0 1 3 3v9a3 3 0 0 1-3 3h-8l-5 4v-4Z M7 10h10',
    lock:'M7 10V7a5 5 0 1 1 10 0v3 M6 10h12a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2Z M12 15v2',
    photo:'M4 5h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Z M3 18l6-6 5 5 3-3 5 5 M16 10a1 1 0 1 1-2 0 1 1 0 0 1 2 0'
  };
  function icon(name){
    if(!strokes[name])return window.GuitingPreview.icon(name);
    const ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg'),path=document.createElementNS(ns,'path');
    svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('aria-hidden','true');
    path.setAttribute('d',strokes[name]);svg.append(path);return svg;
  }
  function action(label,mark,run,cls='',visible=false){
    const b=button(visible?label:'',run,cls);b.setAttribute('aria-label',label);b.title=label;
    b.prepend(icon(mark));return b;
  }
  const stamp=t=>new Date(t).toLocaleString('zh-CN',{year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false});
  const pair=role=>role==='user'||role==='ai';
  const id=x=>Number.isSafeInteger(x)&&x>0;
  const record=x=>x&&id(x.id)&&id(x.at)&&pair(x.author)&&typeof x.text==='string';
  function valid(p){
    return record(p)&&Number.isInteger(p.photos)&&p.photos>=0&&p.photos<=9&&
      Array.isArray(p.likes)&&p.likes.every(pair)&&Array.isArray(p.comments)&&
      p.comments.every(c=>record(c)&&(c.parent===null||id(c.parent)));
  }
  const intent=()=>crypto.randomUUID().replaceAll('-','');
  const MB=1024*1024;
  // Re-encode before upload. No original file names or camera metadata leave the page.
  async function reduce(file){
    if(!/^image\/(jpeg|png|webp|heic|heif)$/i.test(file.type)||file.size>24*MB)throw Error('image');
    const img=new Image(),url=URL.createObjectURL(file);
    try{
      img.src=url;await img.decode();
      const w=img.naturalWidth,h=img.naturalHeight,scale=Math.min(1,1600/Math.max(w,h));
      if(!w||!h)throw Error('image');
      const canvas=el('canvas');
      canvas.width=Math.max(1,Math.round(w*scale));canvas.height=Math.max(1,Math.round(h*scale));
      const ctx=canvas.getContext('2d');
      ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);
      ctx.drawImage(img,0,0,canvas.width,canvas.height);
      const save=q=>new Promise(r=>canvas.toBlob(r,'image/jpeg',q));
      let jpeg=await save(.84);
      if(jpeg?.size>850000)jpeg=await save(.62);
      canvas.width=canvas.height=0;
      if(!jpeg||jpeg.size>2*MB)throw Error('image');
      return jpeg;
    }finally{URL.revokeObjectURL(url);}
  }

  function mount({body,extra,status,title,owner,signal,active,leave}){
    const names=window.GuitingMirror.names(),name=a=>a==='user'?names.human:names.ai;
    const live=()=>active()&&!signal.aborted&&!document.hidden&&!window.GuitingPrivacy?.busy;
    const urls=new Set(),reactions=new Map();
    const waitForRefresh='请等刷新完成后再删除。';
    let readLikes=null,pages=0;
    let items=[],before=0,filter='',screen='list',pending=false,writing=false,editor=null,scroll=0;
    let life,observer,serial=0,ready=false;
    function clear(){
      life?.abort();observer?.disconnect();
      for(const url of urls)URL.revokeObjectURL(url);
      urls.clear();serial++;
    }
    signal.addEventListener('abort',()=>{
      clear();items=[];editor=null;reactions.clear();readLikes=null;body.inert=false;extra.inert=false;
    },{once:true});
    function show(mode,heading,head=[]){
      clear();life=new AbortController();
      screen=mode;title.textContent=heading;extra.replaceChildren(...head);
      status.textContent='';body.replaceChildren();body.scrollTop=0;
    }
    function say(message){if(live())status.textContent=message;}
    function error(e){
      say(({missing:'这条内容已经移除，请刷新查看。',too_large:'图片太大，请少选几张再试。',
        image:'这张图片无法读取，请换一张照片。',storage_full:'照片空间不足，请先清理不再需要的动态。',
        full:'这条动态下的评论已满。',duplicate:'这次发布已经提交，请刷新确认。',
        busy:'正在处理上一张图片，请稍后再试。',invalid:'内容无法保存，请检查文字或配图。'})[e.message]||
        '暂时没能确认结果，请检查连接后刷新。');
    }
    async function request(data,photo=false,page=life.signal){
      const form=data instanceof FormData,controller=new AbortController();
      const abort=()=>controller.abort(),timer=setTimeout(abort,form?65000:20000);
      page.addEventListener('abort',abort,{once:true});
      try{
        if(!live()||page.aborted)throw Error();
        const r=await owner.request('/app/circle',{method:'POST',cache:'no-store',redirect:'error',
          referrerPolicy:'no-referrer',signal:controller.signal,
          headers:form?{}:{'Content-Type':'application/json'},body:form?data:JSON.stringify(data)});
        if(r.status===401||r.status===403){
          if(live()&&!page.aborted)leave();
          throw Error('unavailable');
        }
        if(photo&&r.ok){
          const result=await r.blob();
          if(!result.size||result.size>8*MB||result.type!=='image/jpeg')throw Error('image');
          return result;
        }
        const result=await r.json();
        if(!r.ok||!result?.ok||result.contract_version!==1||photo)throw Error(result?.error||'unavailable');
        return result;
      }finally{clearTimeout(timer);page.removeEventListener('abort',abort);}
    }
    function localURL(blob){const url=URL.createObjectURL(blob);urls.add(url);return url;}
    function avatar(author){
      const a=box('ci-avatar',icon('bunny'));
      window.GuitingAppearance.attachAvatar(a,author==='user'?'human':'ai');
      return a;
    }
    function saveScroll(){if(screen==='list')scroll=body.scrollTop;}
    function toList(){
      editor=null;render();body.scrollTop=scroll;
    }
    function back(){
      if(writing)return;
      if(screen==='list'){leave();return;}
      if(editor&&(editor.input.value.trim()||editor.files.length)&&!confirm('放弃还没发布的内容？'))return;
      toList();
    }
    async function load(more=false,author=filter){
      if(!live()||pending||writing)return;
      const keep=screen==='list'&&ready,switching=author!==filter;
      pending=true;
      if(!keep){items=[];before=pages=scroll=0;ready=false;render();}
      const version=serial,progress=keep?'正在刷新…':'正在读取…';
      // A feed snapshot can arrive after a tap, its acknowledgement or a rollback.
      readLikes=new Map([...reactions].map(([id,r])=>[id,r.wanted]));
      say(progress);
      try{
        let cursor=more?before:0,count=0;
        const fresh=[],limit=more||switching?1:Math.max(1,pages);
        do{
          const result=await request({op:'feed',author,before:cursor});
          if(!live()||version!==serial)return;
          if(!Array.isArray(result.posts)||!result.posts.every(valid)||
              !(result.before===0||id(result.before))||(cursor&&result.before>=cursor))throw Error('invalid');
          fresh.push(...result.posts);cursor=result.before;count++;
        }while(cursor&&count<limit);
        for(const p of fresh)if(readLikes.has(p.id))setUserLike(p,readLikes.get(p.id));
        const next=more?items.concat(fresh):fresh;
        if(new Set(next.map(p=>p.id)).size!==next.length)throw Error('invalid');
        before=cursor;pages=more?pages+count:count;ready=true;
        if(!keep||switching){
          filter=author;scroll=0;items=next;toList();
        }else{
          updateList(next);
          if(status.textContent===progress||status.textContent===waitForRefresh)say('');
        }
      }catch(e){
        if(live()&&version===serial){
          if(keep)say(more?'暂时读不到更早的动态，请重试。':'刷新失败，已保留当前动态，请重试。');
          else{body.append(button('没有读到动态，点这里重试',()=>load(),'ci-empty'));error(e);}
        }
      }finally{pending=false;readLikes=null;}
    }
    async function mutate(data,success){
      if(!live()||writing||pending)return;
      writing=true;body.inert=true;extra.inert=true;
      say('正在保存…');
      let result;
      try{result=await request(data);}
      catch(e){error(e);}
      finally{writing=false;if(!signal.aborted){body.inert=false;extra.inert=false;}}
      if(!live()||!result)return;
      saveScroll();status.textContent='';success(result);
    }
    function remove(post,comment=null){
      if(pending){say(waitForRefresh);return;}
      if(!confirm(comment?'删除这条评论？':'删除这条动态和它的全部照片、点赞及评论？'))return;
      void mutate({op:'remove',post:post.id,comment:comment?.id||0},()=>{
        if(comment){
          post.comments=post.comments.filter(c=>c!==comment);
          for(const child of post.comments)if(child.parent===comment.id)child.parent=null;
        }else items=items.filter(p=>p!==post);
        toList();
      });
    }
    function setUserLike(post,liked){
      if(liked===post.likes.includes('user'))return;
      if(liked)post.likes.push('user');
      else post.likes=post.likes.filter(a=>a!=='user');
    }
    function reflect(id,liked){
      readLikes?.set(id,liked);
      const post=items.find(p=>p.id===id);
      if(!post)return;
      setUserLike(post,liked);
      const article=body.querySelector('.ci-post[data-post="'+id+'"]');
      if(article)paintLikes(article,post);
    }
    async function like(post){
      if(!live()||writing||screen!=='list')return;
      const id=post.id,prior=reactions.get(id);
      const state=prior||{confirmed:post.likes.includes('user')};
      state.wanted=!post.likes.includes('user');
      reflect(id,state.wanted);
      if(prior)return;
      reactions.set(id,state);
      try{
        // Serialize only this heart. Coalesce further taps to the last intent.
        while(live()&&state.confirmed!==state.wanted){
          const liked=state.wanted;
          const result=await request({op:'like',post:id,liked},false,signal);
          if(result.liked!==liked)throw Error('unconfirmed');
          state.confirmed=liked;
        }
      }catch{
        if(live()){
          reflect(id,state.confirmed);
          if(screen==='list')say('未能确认点赞状态，已恢复，请刷新核对。');
        }
      }finally{reactions.delete(id);}
    }
    function releasePhoto(url){
      if(urls.delete(url))URL.revokeObjectURL(url);
    }
    async function picture(post,slot,container,thumb){
      const version=serial;let img;
      try{
        const data=await request({op:'photo',post:post.id,slot,thumb},true);
        if(!live()||version!==serial||!container.isConnected)return;
        img=el('img');img.alt='配图 '+slot;img.src=localURL(data);
        await img.decode();
        if(live()&&version===serial&&container.isConnected)container.replaceChildren(img);
        else releasePhoto(img.src);
      }catch{
        if(img)releasePhoto(img.src);
        if(live()&&version===serial&&container.isConnected){
          container.textContent='未加载';
          if(!thumb)container.replaceChildren(button('重新加载图片',()=>picture(post,slot,container,false)));
        }
      }
    }
    function view(post,slot){
      if(writing||pending&&!ready)return;
      saveScroll();show('photo',slot+' / '+post.photos,[button('完成',back)]);
      const area=box('ci-large'),nav=box('ci-nav');
      const goto=n=>{if(n>0&&n<=post.photos)view(post,n);};
      let x;
      area.ontouchstart=e=>{x=e.touches.length===1?e.touches[0].clientX:null;};
      area.ontouchend=e=>{
        if(x===null||e.touches.length)return;
        const d=e.changedTouches[0].clientX-x;
        if(Math.abs(d)>65)goto(slot+(d<0?1:-1));
      };
      body.append(area);
      if(post.photos>1){
        const prev=button('上一张',()=>goto(slot-1)),next=button('下一张',()=>goto(slot+1));
        prev.disabled=slot===1;next.disabled=slot===post.photos;
        nav.append(prev,next);body.append(nav);
      }
      void picture(post,slot,area,false);
    }
    function paintLikes(article,post){
      const heart=article.querySelector('.ci-like'),liked=post.likes.includes('user');
      heart.title=liked?'取消赞':'赞';heart.setAttribute('aria-label',heart.title);
      heart.setAttribute('aria-pressed',String(liked));
      let replies=article.querySelector('.ci-replies');
      replies?.querySelector('.ci-likes')?.remove();
      if(post.likes.length){
        if(!replies){replies=box('ci-replies');article.querySelector('.ci-main').append(replies);}
        replies.prepend(box('ci-likes',icon('heart'),el('span','',post.likes.map(name).join('、'))));
      }else if(replies&&!replies.childElementCount)replies.remove();
    }
    function renderPost(post){
      const heart=action('赞','heart',()=>like(post),'ci-like');
      const article=el('article','ci-post'),inner=box('ci-main');
      article.dataset.post=post.id;
      const top=box('ci-line',el('b','',name(post.author)),action('删除动态','trash',()=>remove(post),'ci-remove'));
      inner.append(top);
      if(post.text)inner.append(el('p','ci-copy',post.text));
      if(post.photos){
        const grid=box('ci-grid');grid.dataset.count=post.photos;
        for(let i=1;i<=post.photos;i++){
          const thumb=button('',()=>view(post,i),'ci-thumb');
          thumb.setAttribute('aria-label','打开配图 '+i);
          thumb.load=()=>picture(post,i,thumb,true);
          grid.append(thumb);
          if(observer)observer.observe(thumb);else queueMicrotask(thumb.load);
        }
        inner.append(grid);
      }
      inner.append(box('ci-activity',el('time','',stamp(post.at)),heart,
        action('评论','chat',()=>compose(post),'ci-comment')));
      article.append(avatar(post.author),inner);
      paintReplies(article,post);return article;
    }
    function paintReplies(article,post){
      article.querySelector('.ci-replies')?.remove();
      if(post.comments.length){
        const replies=box('ci-replies');
        for(const c of post.comments){
          const target=post.comments.find(t=>t.id===c.parent);
          const reply=button('',()=>compose(post,c),'ci-reply');
          reply.setAttribute('aria-label','回复'+name(c.author)+'的评论');
          const line=el('span');line.append(el('b','',name(c.author)));
          if(target)line.append(' 回复 ',el('b','',name(target.author)));
          line.append(el('span','ci-inline',c.text));reply.append(line);
          replies.append(box('ci-thread',reply,action('删除评论','close',()=>remove(post,c),'ci-remove')));
        }
        article.querySelector('.ci-main').append(replies);
      }
      paintLikes(article,post);
    }
    function updateList(next){
      // Keep the same photo nodes and event owners for unchanged posts.
      const previous=new Map(items.map(p=>[p.id,p]));
      const nodes=new Map([...body.querySelectorAll('.ci-post')].map(n=>[Number(n.dataset.post),n]));
      const top=body.getBoundingClientRect().top;
      const anchor=body.scrollTop>0&&[...nodes.values()].find(n=>n.getBoundingClientRect().bottom>top);
      const y=anchor&&anchor.getBoundingClientRect().top;
      let tail=body.querySelector('.ci-bar');
      items=next.map(p=>{
        const old=previous.get(p.id);
        let node;
        if(old&&old.at===p.at&&old.author===p.author&&old.text===p.text&&old.photos===p.photos){
          node=nodes.get(p.id);nodes.delete(p.id);
          if(old!==p){
            const changed=JSON.stringify(old.comments)!==JSON.stringify(p.comments);
            old.likes=p.likes;
            if(changed){old.comments=p.comments;paintReplies(node,old);}
            else paintLikes(node,old);
            for(const thumb of node.querySelectorAll('.ci-thumb'))if(thumb.textContent==='未加载')void thumb.load();
          }
          p=old;
        }else node=renderPost(p);
        if(tail.nextElementSibling!==node)tail.after(node);
        tail=node;return p;
      });
      for(const node of nodes.values()){
        for(const thumb of node.querySelectorAll('.ci-thumb'))observer?.unobserve(thumb);
        for(const img of node.querySelectorAll('.ci-thumb img'))releasePhoto(img.src);
        node.remove();
      }
      body.querySelector('.ci-empty,.ci-more')?.remove();appendFoot();
      if(anchor?.isConnected)body.scrollTop+=anchor.getBoundingClientRect().top-y;
    }
    function render(){
      show('list','双人朋友圈',[action('发动态','write',()=>compose(),'ci-publish',true)]);
      const filters=box('ci-tabs');
      for(const [key,label] of [['','全部'],['user','我'],['ai',name('ai')]]){
        const tab=button(label,()=>{if(filter!==key)void load(false,key);});
        tab.setAttribute('aria-pressed',String(key===filter));filters.append(tab);
      }
      const lock=box('ci-private',icon('lock'),el('span','','只有你和'+name('ai')+'可见'));
      body.append(lock,box('ci-bar',filters,action('刷新动态','retry',()=>load(),'ci-refresh')));
      if(!ready)return;
      if(window.IntersectionObserver)observer=new IntersectionObserver(entries=>{
        for(const e of entries)if(e.isIntersecting&&e.target.isConnected){
          observer?.unobserve(e.target);void e.target.load();
        }
      },{root:body,rootMargin:'180px'});
      for(const post of items)body.append(renderPost(post));
      appendFoot();
    }
    function appendFoot(){
      if(!items.length&&!before){
        const empty=box('ci-empty',el('p','',filter?'这里还没有动态。':'还没有动态。'));
        if(filter!=='ai')empty.append(button('写下第一条',()=>compose(),'sp-primary'));
        body.append(empty);
      }
      if(before)body.append(button('更早的动态',()=>load(true),'ci-more'));
    }
    function compose(post=null,parent=null){
      if(writing||pending&&!ready)return;
      saveScroll();
      const input=el('textarea','ci-input'),files=[],counter=el('small','ci-counter');
      const submit=button(post?'发送':'发布',send,'sp-primary');
      const heading=parent?'回复评论':post?'写评论':'发动态';
      show('write',heading,[submit]);
      let nonce=intent();
      editor={input,files};
      input.placeholder=parent?'回复'+name(parent.author)+'…':post?'写下评论…':'分享这一刻…';
      input.setAttribute('aria-label',heading);input.maxLength=post?500:2000;input.rows=post?4:6;
      input.autocomplete='off';
      function changed(){
        nonce=intent();
        submit.disabled=!input.value.trim()&&!files.length;
        counter.textContent=input.value.length+' / '+input.maxLength;
      }
      input.oninput=changed;changed();
      const target=parent||post;
      if(target)body.append(box('ci-reference',el('b','',name(target.author)),el('span','',target.text||'图片动态')));
      body.append(input,counter);
      if(!post){
        const picker=el('input');picker.type='file';picker.accept='image/jpeg,image/png,image/webp,image/heic,image/heif';
        picker.multiple=true;picker.hidden=true;
        const grid=box('ci-grid ci-draft'),pick=action('添加照片','photo',()=>picker.click(),'ci-add',true);
        function layout(){
          grid.replaceChildren();changed();
          for(const [index,file] of files.entries()){
            const img=el('img');img.alt='待发布照片 '+(index+1);img.src=file.url;
            const del=action('移除照片 '+(index+1),'close',()=>{
              URL.revokeObjectURL(file.url);urls.delete(file.url);
              files.splice(index,1);layout();
            });
            grid.append(box('ci-tile',img,del));
          }
          pick.hidden=files.length>=9;
          if(!pick.hidden)grid.append(pick);
        }
        picker.onchange=async()=>{
          const selected=[...picker.files];picker.value='';
          if(!selected.length||writing)return;
          if(files.length+selected.length>9){say('一次最多发 9 张照片。');return;}
          writing=true;submit.disabled=true;pick.disabled=true;grid.inert=true;
          const version=serial;
          try{
            for(const [i,file] of selected.entries()){
              say('正在处理照片 '+(i+1)+' / '+selected.length);
              const blob=await reduce(file);
              if(!live()||version!==serial)return;
              if(files.reduce((n,f)=>n+f.blob.size,blob.size)>8*MB)throw Error('too_large');
              files.push({blob,url:localURL(blob)});
            }
            say('');
          }catch{say('部分照片无法添加，请换一张或减少数量。');}
          finally{
            writing=false;grid.inert=false;pick.disabled=false;
            if(live()&&version===serial)layout();
          }
        };
        layout();body.append(picker,grid,box('ci-note',icon('lock'),
          el('p','','仅你和'+name('ai')+'可见。最多 9 张照片。'+name('ai')+'在对话中看图时，会把缩略图交给当前聊天模型。')));
      }
      async function send(){
        const text=input.value.trim();
        if((!text&&!files.length)||writing)return;
        let data;
        if(post)data={op:'comment',post:post.id,parent:parent?.id||0,text,request:nonce};
        else if(files.length){
          data=new FormData();data.set('request',nonce);data.set('text',text);
          for(const file of files)data.append('photo',file.blob,'photo.jpg');
        }else data={op:'post',text,request:nonce};
        await mutate(data,result=>{
          editor=null;
          if(post&&!result.duplicate){
            post.comments.push({id:result.id,text,author:'user',parent:parent?.id||null,at:Date.now()});
            toList();
          }else{filter='';void load();}
        });
      }
      input.focus({preventScroll:true});
    }
    void load();
    return {back,busy:()=>writing||reactions.size>0||!!(editor&&(editor.input.value.trim()||editor.files.length))};
  }
  window.GuitingCircle=Object.freeze({mount,icon,reduce});
})();
