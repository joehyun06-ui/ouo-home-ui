/* Private co-watching for the shared tab. Only the owner relay talks to account APIs.
 * No external script, login token, or outbound platform action in this page. */
(()=>{
  'use strict';
  const make=(tag,cls='',text='')=>{const n=document.createElement(tag);n.className=cls;n.textContent=text;return n;};
  const box=(cls,...children)=>{const n=make('div',cls);n.append(...children);return n;};
  const p=text=>make('p','bw-hint',text);
  const button=(text,fn,cls='')=>{const n=make('button',cls,text);n.type='button';n.onclick=fn;return n;};
  const stamp=t=>String(Math.floor(t/60)).padStart(2,'0')+':'+String(Math.floor(t%60)).padStart(2,'0');
  const multi=(bv,part=1)=>({bv,part});
  const valid=x=>/^BV[0-9A-Za-z]{10}$/.test(x);
  function icon(){
    const ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg'),path=document.createElementNS(ns,'path');
    svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('aria-hidden','true');
    path.setAttribute('d','M3 8a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2ZM8 2l4 4 4-4 M10 10l5 3-5 3Z');
    svg.append(path);return svg;
  }
  function parse(text){
    const hit=text.match(/(?:^|[^A-Za-z0-9])(BV[0-9a-zA-Z]{10})(?![A-Za-z0-9])/i);
    if(hit)return multi('BV'+hit[1].slice(2), Math.max(1,Math.min(1000,Number(text.match(/[?&]p=(\d{1,4})/)?.[1])||1)));
    const short=text.match(/(?:^|https?:\/\/)b23\.tv\/([a-zA-Z0-9_-]{3,40})/);
    return short?{code:short[1]}:null;
  }
  const messages={
    expired:'B 站登录已失效，请解除后重新扫码。',network:'暂时连不上 B 站，请稍后再试。',
    qr_expired:'二维码已过期，请重新获取。',login_failed:'未能确认扫码结果，请重试。',
    limited:'B 站暂时限制了访问，请稍后再试。私人片单仍然可以打开。',
    offline:'连接中断，请稍后再试。',login:'请先扫码登录 B 站。',unavailable:'B 站没有返回这项内容。',
    invalid:'这次未能读取，请检查输入后重试。',changed:'播放信息已过期，重新打开视频即可。',storage:'暂时无法读写归汀的记录。',
    short:'短链接未能解析，请复制完整视频链接或 BV 号。',no_subs:'这个视频暂时没有可用字幕。',
    player:'暂时无法直连这个视频。',frame:'没能取得画面。请先播放视频，或关闭「带上画面」后再发。',
    chat:'请先打开一个可用的日常聊天，等上一条回复结束后再试。',manual:'请输入时间，例如 01:25。'
  };
  const explain=e=>messages[e?.message]||'暂时没能确认结果，请检查连接。';
  function mount({owner,signal,active,extra,title,status,body,leave}){
    const names=window.GuitingMirror.names(),client=owner.client;
    const live=()=>active()&&!signal.aborted&&!document.hidden&&!window.GuitingPrivacy?.busy;
    let page,mode='home',player,account={},query='',tab='shelf',data=[],next='',num=1,scroll=0,loading=false,folder='',filter='';
    let sending=false,edit=null;
    const say=t=>{if(live())status.textContent=t;};
    const current=token=>live()&&token===page&&!token.signal.aborted;
    const reset=()=>{
      page?.abort();
      if(player){
        player.pause();player.removeAttribute('src');player.load();player=null;
      }
      edit=null;
    };
    signal.addEventListener('abort',reset,{once:true});
    function scene(key,label,buttons=[]){
      reset();page=new AbortController();mode=key;
      extra.replaceChildren(...buttons);title.textContent=label;status.textContent='';
      body.replaceChildren();body.scrollTop=0;
      return page;
    }
    async function request(payload,token=page){
      const ctor=new AbortController(),cancel=()=>ctor.abort();
      if(!current(token))throw Error('closed');
      const timer=setTimeout(cancel,18000);
      token.signal.addEventListener('abort',cancel,{once:true});
      try{
        const r=await owner.request('/app/watch',{method:'POST',cache:'no-store',redirect:'error',
          referrerPolicy:'no-referrer',signal:ctor.signal,headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});
        if(!current(token))throw Error('closed');
        if(payload.op==='piece'&&r.ok&&r.headers.get('content-type')==='video/mp4')return await r.arrayBuffer();
        const d=await r.json();
        if(!current(token))throw Error('closed');
        if(!r.ok||!d.ok||d.contract_version!==1)throw Error(d.error||'offline');
        return d;
      }finally{clearTimeout(timer);token.signal.removeEventListener('abort',cancel);}
    }
    function back(){
      if(sending)return;
      if(edit?.value.trim()&&!confirm('放弃还没发送的弹幕？'))return;
      if(mode==='home'){
        if(tab!=='shelf'){void browse('shelf');return;}
        leave();
      }else if(mode==='login')void browse('shelf');
      else if(tab==='shelf'||tab==='talked')void browse(tab);
      else home();
    }
    function later(token,fn,ms){
      const id=setTimeout(()=>{token.signal.removeEventListener('abort',stop);if(current(token))fn();},ms);
      function stop(){clearTimeout(id);}
      token.signal.addEventListener('abort',stop,{once:true});
    }
    async function settings(){
      const token=scene('login','B 站账号');
      const blurb=p('可用游客模式。扫码后，归汀只读取视频、关注、历史和收藏。片单、进度和私人弹幕只保存在归汀。');
      const area=box('bw-login');
      body.append(blurb,area);
      const fail=e=>{if(current(token)){say(explain(e));area.replaceChildren(button('返回账号设置',settings,'sp-primary'));}};
      try{
        account=await request({op:'status'},token);
        if(account.signed){
          area.append(make('b','','已连接 · UID 尾号 '+account.suffix),p('解除后会移除归汀保存的登录凭证。B 站的设备管理可在官方应用中查看。'),
            button('解除连接',async()=>{
              if(!confirm('从归汀移除这份 B 站登录凭证？'))return;
              try{await request({op:'unlink'},token);data=[];void settings();}catch(e){fail(e);}
            },'sp-primary'));
          return;
        }
        function showQr(info){
          const flow=info.flow, hint=p('等待扫码…');
          area.replaceChildren();
          if(info.png){
            const img=make('img','bw-code');img.src='data:image/png;base64,'+info.png;img.alt='B 站登录二维码';
            area.append(img,p('可截图后用 B 站「扫一扫」从相册识别。回到这里，确认账号再绑定。请勿分享二维码。'));
          }
          const cancel=button('取消扫码',async()=>{
            try{await request({op:'cancel',flow},token);void settings();}catch(e){fail(e);}
          });
          area.append(hint,cancel);
          const check=async()=>{
            try{
              const d=await request({op:'poll',flow},token);
              if(d.phase==='bind'){
                area.replaceChildren(make('b','','确认连接 UID 尾号 '+d.suffix+' 的账号？'),button('确认绑定',async()=>{
                  try{await request({op:'bind',flow},token);void settings();}catch(e){fail(e);}
                },'sp-primary'),cancel);
              }else{
                hint.textContent=d.phase==='confirm'?'请在 B 站确认登录。':'等待扫码…';
                later(token,check,4000);
              }
            }catch(e){fail(e);}
          };
          later(token,check,info.png?4000:50);
        }
        if(account.pending){
          area.append(button('继续确认登录',()=>showQr({flow:account.pending}),'sp-primary'));
        }
        area.append(button(account.pending?'换一张二维码':'扫码登录',async e=>{
          e.currentTarget.disabled=true;
          try{showQr(await request({op:'qr'},token));}catch(err){fail(err);}
        },account.pending?'':'sp-primary'),p('登录凭证加密保存在归汀服务端，不交给聊天模型。使用非官方接口，B 站可能限制访问。'));
      }catch(e){fail(e);}
    }
    function home(){
      const login=button(account.signed?'已登录':account.pending?'继续登录':'扫码登录',settings,'bw-account');
      const token=scene('home','一起看',[login]);
      const input=make('input','bw-query');input.type='search';input.placeholder='粘贴 B 站链接、BV 号或搜视频';
      input.setAttribute('aria-label','视频链接或关键词');input.value=query;input.maxLength=900;input.enterKeyHint='search';
      const go=button('打开',()=>{});go.type='submit';
      const form=make('form','bw-search');form.append(input,go);
      input.oninput=()=>{query=input.value;go.textContent=query&&!parse(query)?'搜索':'打开';};
      input.oninput();
      form.onsubmit=async e=>{
        e.preventDefault();
        const q=query.trim();if(loading||!q)return;
        let choice=parse(q);input.blur();
        if(choice?.code){
          go.disabled=true;say('正在解析短链接…');
          try{choice=await request({op:'short',code:choice.code},token);}
          catch(err){if(current(token))say(explain(err));return;}
          finally{go.disabled=false;}
        }
        if(!current(token))return;
        if(choice){scroll=body.scrollTop;void play(choice);return;}
        if(q.includes('://')||q.length>100){say('请粘贴 B 站视频链接或 BV 号。');return;}
        void browse('search',q);
      };
      const switcher=box('bw-tabs');
      for(const [key,label] of [['shelf','片单'],['talked','聊过'],['hot','热门'],['following','关注'],['history','历史'],['folders','收藏']]){
        const b=button(label,()=>{if(!loading)void browse(key);});
        b.setAttribute('aria-pressed',String(tab===key||(key==='folders'&&tab==='favorites')||(key==='following'&&tab==='follows')));
        switcher.append(b);
      }
      const list=box('bw-list');
      body.append(form,switcher,list);
      const selected=switcher.querySelector('[aria-pressed=true]');
      if(selected)switcher.scrollLeft=selected.offsetLeft-switcher.offsetLeft-112;
      if(loading){list.append(p('正在读取…'));return list;}
      if(account.pending)list.append(button('已扫码？继续确认登录',settings,'bw-note'));
      if(tab==='search')list.append(p('搜索「'+filter+'」'));
      if(tab==='following'&&account.signed)list.append(button('查看关注的 UP 主',()=>browse('follows'),'bw-note'));
      if(tab==='favorites')list.append(button('返回收藏夹',()=>browse('folders'),'bw-note'));
      if(!data.length){
        const empty=box('bw-empty');
        if(tab==='shelf'||tab==='talked'){
          const art=icon();
          empty.append(art,make('h3','',tab==='shelf'?'想一起看什么？':'还没有聊过的视频'),
            p(tab==='shelf'?'贴个视频链接，或从热门里挑一部。':'在播放页留一条私人弹幕，就能在这里找回它。'),
            button('看看热门',()=>browse('hot'),'sp-primary'));
        }else empty.append(p('这里暂时没有内容。'));
        list.append(empty);
      }
      for(const item of data){
        if(tab==='folders'){
          list.append(button(item.title,()=>{folder=item.id;void browse('favorites',folder);},'bw-folder'));continue;
        }
        if(tab==='follows'){
          list.append(button(item,()=>{query=item;void browse('search',item);},'bw-folder'));continue;
        }
        if(!valid(item.bv))continue;
        const b=button('',()=>{scroll=body.scrollTop;void play(item);},'bw-card');
        const cover=box('bw-cover',icon());
        if(/^https:\/\/[a-z0-9.-]+\.hdslb\.com\//.test(item.cover)){
          const img=make('img');img.alt='';img.loading='lazy';img.referrerPolicy='no-referrer';img.onerror=()=>img.remove();
          img.src=item.cover;cover.append(img);
        }
        if(item.duration)cover.append(make('small','',item.duration));
        const label=[item.up||item.bv,item.part>1?'P'+item.part:'',item.point||item.seconds?stamp(item.point||item.seconds):''].filter(Boolean);
        b.append(cover,box('bw-info',make('b','',item.title),make('small','',label.join(' · '))));
        list.append(b);
      }
      if(next)list.append(button('加载更多',()=>browse(tab,filter,true),'bw-more'));
      if(['shelf','talked'].includes(tab))list.append(p('私人片单与弹幕只留在归汀。'));
      body.scrollTop=scroll;
      return list;
    }
    async function browse(key,q='',more=false){
      const old=more?data:[],offset=more?next:'';
      num=more?num+1:1;scroll=more?body.scrollTop:0;tab=key;filter=q;data=[];next='';loading=true;
      const list=home(),token=page;
      try{
        account=await request({op:'status'},token);
        if(key==='shelf'||key==='talked'){
          const out=await request({op:'shelf'},token);
          data=out.items.filter(x=>key==='shelf'?x.saved:x.talked);
        }else{
          const out=await request({op:'catalog',tab:key,page:num,q:['history','following'].includes(key)?offset:q},token);
          data=old.concat(out.items||out.folders||out.authors||[]);next=out.next||(out.more&&num<100?'more':'');
        }
        loading=false;home();
      }catch(e){
        if(!current(token))return;
        loading=false;
        const btn=e.message==='login'?button('扫码登录',settings,'sp-primary'):button('重新读取',()=>browse(key,q),'sp-primary');
        list.replaceChildren(box('bw-empty',p(explain(e)),btn));
      }
    }
    async function play(item){
      if(sending||!valid(item.bv))return;
      const address=multi(item.bv,item.part||1),sid=client?.state?.active;
      const save=button('加入片单',saveList,'bw-save');
      const token=scene('player','一起看',[save]);
      const here=()=>current(token);
      let heading=item.title||item.bv,saved=false,cues=[],pos=Math.min(86400,item.point||item.seconds||0);
      let native=false,clip=null,lines=[],lastBeat=0,loadingChat=false,until=0,pendingId=0;
      let streamKey='',fallback=false;
      let urlData=null;
      const stage=box('bw-stage'),surface=box('bw-surface'),fly=box('bw-fly'),sub=make('div','bw-sub');
      stage.append(surface,fly,sub);
      const source=box('bw-source'),film=make('h3','bw-title',heading),about=p('正在读取视频信息…');
      const parts=box('bw-parts'),controls=box('bw-actions'),thread=box('bw-log'),msg=p('');
      const input=make('textarea','bw-dm');input.placeholder='这一秒，想说点什么…';input.maxLength=280;input.rows=2;
      input.setAttribute('aria-label','私人弹幕');edit=input;
      const attach=make('input');attach.type='checkbox';attach.disabled=true;
      const attachLabel=make('label','bw-attach');attachLabel.append(attach,'带上画面');
      const mark=make('input','bw-mark');mark.setAttribute('aria-label','弹幕时间');mark.value=stamp(pos);mark.maxLength=8;
      const timing=box('bw-timing',make('span','','手动标记'),mark);timing.hidden=true;
      const toChat=button('发给'+names.ai,()=>send(true),'sp-primary bw-to');
      const local=button('只留弹幕',()=>send(false),'bw-local');
      const controlsRow=box('bw-compose',attachLabel,local,toChat);
      function available(){
        const gate=window.GuitingPrivacy;
        return !!sid&&sid===client?.state.active&&here()&&gate&&!gate.sensitive(sid)&&!gate.blocked(sid)&&
          ['api','codex'].includes(client.activeProvider())&&client.state.status==='online';
      }
      function update(){
        const allowed=available();
        toChat.disabled=sending||!allowed||!input.value.trim();
        local.disabled=sending||!input.value.trim();input.readOnly=sending;
        attach.disabled=sending||!allowed||!native||!clip?.videoWidth||!client.view().canAttachImage;
      }
      input.oninput=update;
      const session=client?.state.sessions?.find(v=>v.id===sid);
      const tip=p(available()?'发给'+names.ai+'会同步到「'+(session?.title||'当前聊天')+'」，使用当前模型额度。勾选后会把这一帧作为聊天图片发送。':'想让'+names.ai+'回复，先打开一个普通聊天窗口。');
      const intro=box('bw-intro',film,about,parts,controls);
      const clear=button('清空',async()=>{
        if(!lines.length||sending||!confirm('移除这部视频本集的私人弹幕？已经发到聊天的消息仍保留。'))return;
        try{await request({op:'clear',...address},token);until=0;lines=[];paint();fly.replaceChildren();}
        catch(e){if(here())say(explain(e));}
      },'bw-clear');
      body.append(stage,source,intro,timing,input,controlsRow,msg,tip,
        box('bw-row',make('h3','','我们的弹幕'),clear),thread);
      const point=()=>{
        if(native)return Math.min(86400,Math.floor(clip?.currentTime||0));
        if(!/^\d{1,4}:[0-5]\d$/.test(mark.value))throw Error('manual');
        const [m,s]=mark.value.split(':').map(Number),t=m*60+s;
        if(t>86400)throw Error('manual');
        return t;
      };
      function label(){save.textContent=saved?'移出片单':'加入片单';}
      async function saveList(){
        if(!here()||sending)return;
        save.disabled=true;
        try{
          await request({op:'save',...address,title:heading,point:point(),saved:!saved},token);
          saved=!saved;label();
          say(saved?'已加入归汀私人片单。':'已从归汀片单移出。');
        }catch(e){if(here())say(explain(e));}
        finally{save.disabled=false;}
      }
      function float(text){
        const line=make('div','bw-bubble',text);
        fly.append(line);while(fly.childElementCount>3)fly.firstChild.remove();
        later(token,()=>line.remove(),5300);
      }
      function paint(){
        thread.replaceChildren();clear.hidden=!lines.length;
        if(!lines.length)thread.append(p('暂时没有弹幕。'));
        for(const line of [...lines].reverse()){
          const time=button(stamp(line.point),()=>{
            if(native){clip.currentTime=line.point;stage.scrollIntoView({block:'nearest'});}
            else{mark.value=stamp(line.point);mark.focus();}
          },'bw-time');
          const words=box('bw-words',box('bw-said',make('b','',names.human),make('span','',line.words)));
          if(line.answer)words.append(box('bw-said',make('b','',names.ai),make('span','',line.answer)));
          thread.append(box('bw-line',time,words));
        }
      }
      async function refresh(first=false){
        if(!here()||loadingChat)return;
        loadingChat=true;
        try{
          const d=await request({op:'thread',...address},token);
          if(first){
            saved=d.saved;label();pos=d.point||pos;mark.value=stamp(pos);
            if(d.pending&&available())until=Date.now()+20000;
          }
          if(!first){
            for(const x of d.lines)if(x.answer&&lines.some(l=>l.id===x.id&&!l.answer)){
              float(names.ai+'  '+x.answer);
              if(x.id===pendingId){pendingId=until=0;msg.textContent='';}
            }
          }
          if(first||JSON.stringify(lines)!==JSON.stringify(d.lines)){lines=d.lines;paint();}
          if(!d.pending&&!pendingId)until=0;
          update();
        }catch(e){if(here())say(explain(e));}
        finally{loadingChat=false;}
      }
      async function poll(){
        if(!here()||!until)return;
        if(!sending)await refresh();
        if(until>Date.now())later(token,poll,2500);
        else if(pendingId&&here()){msg.textContent='回复还没到，可以回聊天查看。';pendingId=until=0;}
      }
      function caption(t){return cues.find(x=>x[0]<=t&&x[1]>=t)?.[2]||'';}
      async function frame(){
        if(!native||!clip?.videoWidth||clip.seeking||clip.readyState<2)throw Error('frame');
        try{
          const scale=Math.min(1,720/Math.max(clip.videoWidth,clip.videoHeight));
          const canvas=make('canvas');canvas.width=Math.round(clip.videoWidth*scale);canvas.height=Math.round(clip.videoHeight*scale);
          canvas.getContext('2d').drawImage(clip,0,0,canvas.width,canvas.height);
          const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg',.78));
          canvas.width=canvas.height=0;
          if(!blob||blob.size>524288)throw Error();
          return new File([blob],'watch-frame.jpg',{type:'image/jpeg'});
        }catch{throw Error('frame');}
      }
      async function send(chat){
        if(!here()||sending||!input.value.trim())return;
        if(chat&&(!available()||!client.view().canSend||client.view().generationActive||client.view().queueBusy||client.view().file)){
          msg.textContent=messages.chat;return;
        }
        sending=true;update();msg.textContent='正在保存…';
        let recorded=false;
        try{
          const when=point(),nonce=crypto.randomUUID(),words=input.value.trim();
          const still=chat&&attach.checked?await frame():null;
          if(!here()||(chat&&!available()))throw Error('chat');
          const out=await request({op:'line',...address,title:heading,text:words,point:when,nonce,
            sid:chat?sid:'',frame:!!still,cue:chat?caption(when):'',manual:!native},token);
          recorded=true;input.value='';
          lines.push({id:out.id,point:when,words,answer:''});paint();float(names.human+'  '+words);
          if(chat){
            if(!available())throw Error('chat');
            msg.textContent='正在发给'+names.ai+'…';
            await client.send({question:out.question,watch:{nonce,frame:still,valid:available}});
            if(!here())return;
            msg.textContent='已发到当前聊天，等'+names.ai+'回复…';
            pendingId=out.id;const running=until>Date.now();until=Date.now()+180000;
            if(!running)later(token,poll,950);
          }else msg.textContent='已留在归汀，没有调用聊天模型。';
        }catch(e){
          if(here())msg.textContent=recorded?'弹幕已保留。聊天发送结果请回原窗口核对。':explain(e);
        }finally{sending=false;if(here())update();}
      }
      function official(){
        if(!here())return;
        if(clip){clip.pause();clip.removeAttribute('src');clip.load();clip=null;player=null;}
        native=false;streamKey='';cues=[];attach.checked=false;sub.textContent='';controls.replaceChildren();
        timing.hidden=false;update();
        const holder=box('bw-alt',icon());
        const open=button('用 B 站播放器打开',()=>{
          let t;try{t=point();}catch(e){say(explain(e));return;}
          const f=make('iframe');f.title='B 站官方播放器';
          f.referrerPolicy='no-referrer';f.allow='fullscreen; picture-in-picture';f.allowFullscreen=true;
          f.setAttribute('sandbox','allow-scripts allow-same-origin allow-presentation');
          f.setAttribute('credentialless','');
          f.src='https://player.bilibili.com/player.html?'+new URLSearchParams({
            bvid:address.bv,p:String(address.part),autoplay:'0',danmaku:'0',t:String(t)});
          surface.replaceChildren(f);say('');
        },'bw-external');
        holder.append(open);surface.replaceChildren(holder);
        const link=make('a','','去 B 站查看');link.target='_blank';link.rel='noopener noreferrer';
        link.href='https://www.bilibili.com/video/'+address.bv+'?p='+address.part;
        source.replaceChildren(p('官方播放器可能沿用浏览器登录并记录观看。归汀无法读取画面和进度，可手动标记弹幕时间。'),link);
      }
      function fallbackPlayer(){
        if(!here())return;
        if(!fallback&&urlData&&navigator.serviceWorker?.controller){
          fallback=true;
          native=false;attach.checked=false;timing.hidden=false;update();
          source.replaceChildren(p('直连暂不可用。可通过归汀转播本集，播放会占用服务器流量。'),
            button('通过归汀播放',()=>nativePlayer(true),'bw-option'),button('官方播放器',official,'bw-option'));
        }else official();
      }
      function nativePlayer(proxy){
        if(!here())return;
        const v=make('video');clip=player=v;
        v.playsInline=true;v.controls=true;v.preload='metadata';v.crossOrigin='anonymous';v.disablePictureInPicture=true;
        v.setAttribute('controlslist','nodownload noremoteplayback');v.setAttribute('aria-label',heading);
        const own=()=>here()&&clip===v;
        let last=-1,failed=false;
        v.onloadedmetadata=()=>{
          if(!own())return;
          native=true;timing.hidden=true;
          if(pos>0&&pos<v.duration-2)v.currentTime=pos;
          source.replaceChildren(p(proxy?'归汀转播 · 进度仅保存在归汀':'视频直连 · 进度仅保存在归汀'));
          update();
        };
        v.onloadeddata=()=>{if(own())update();};
        v.onerror=()=>{
          if(!own()||failed)return;
          failed=true;pos=Math.floor(v.currentTime||pos);mark.value=stamp(pos);
          v.removeAttribute('src');v.load();clip=player=null;surface.replaceChildren(box('bw-alt',icon()));
          fallbackPlayer();
        };
        v.ontimeupdate=()=>{
          if(!own()||!native)return;
          const t=point();if(t===last)return;
          sub.textContent=caption(t);
          if(last>=0&&t>last&&t-last<3){
            for(const l of lines.filter(l=>l.point>last&&l.point<=t).slice(-2)){
              float(names.human+'  '+l.words);if(l.answer)float(names.ai+'  '+l.answer);
            }
          }
          last=t;pos=t;
          if(!v.paused&&Date.now()-lastBeat>20000&&t>2){
            lastBeat=Date.now();void request({op:'progress',...address,title:heading,point:t},token).catch(()=>{});
          }
        };
        v.onpause=()=>{if(own()&&native&&v.currentTime>1)void request({op:'progress',...address,title:heading,point:point()},token).catch(()=>{});};
        source.replaceChildren(p('正在连接播放源…'),button('换用官方播放器',official,'bw-option'));
        surface.replaceChildren(v);
        if(proxy){
          streamKey=crypto.randomUUID().replaceAll('-','');
          v.src=new URL('watch-stream/'+streamKey+'/'+urlData.size+'.mp4',location.href).href;
        }else v.src=urlData.url;
        later(token,()=>{if(own()&&!v.readyState)v.onerror();},14000);
      }
      const serve=async e=>{
        const d=e.data,port=e.ports[0];
        if(!here()||e.source!==navigator.serviceWorker.controller||d?.type!=='GUITING_WATCH_RANGE'||!streamKey||d.token!==streamKey||!port)return;
        try{
          const bytes=await request({op:'piece',media:urlData.media,start:d.start,end:d.end},token);
          if(here()&&streamKey===d.token)port.postMessage(bytes,[bytes]);
        }catch{port.postMessage(null);}finally{port.close();}
      };
      navigator.serviceWorker?.addEventListener('message',serve,{signal:token.signal});
      update();save.disabled=true;await refresh(true);
      if(!here())return;
      save.disabled=false;
      if(until)later(token,poll,3000);
      try{
        const d=await request({op:'info',bv:address.bv},token);
        heading=d.item.title;film.textContent=heading;about.textContent=d.item.up||address.bv;
        if(d.parts.length>1)for(const [i,text] of d.parts.entries()){
          const b=button('P'+(i+1)+' '+text,()=>{
            if(sending||input.value.trim()&&!confirm('放弃未发送的弹幕并换集？'))return;
            void play({...d.item,part:i+1});
          });
          b.setAttribute('aria-pressed',String(i+1===address.part));parts.append(b);
        }
        if(d.description){
          const details=make('details'),sum=make('summary','','简介');details.append(sum,p(d.description));intro.append(details);
        }
        const comments=make('details'),summary=make('summary','','B 站热评');
        comments.append(summary);intro.append(comments);
        let read=false;
        comments.ontoggle=async()=>{
          if(!here()||!comments.open||read)return;read=true;
          try{
            const out=await request({op:'comments',...address},token);
            if(!out.comments.length)comments.append(p('暂时没有公开评论。'));
            for(const c of out.comments)comments.append(p(c.by+'  '+c.text));
          }catch(e){if(here())comments.append(p(explain(e)));}
        };
        const captions=button('加载字幕',async()=>{
          if(cues.length){cues=[];sub.textContent='';captions.textContent='加载字幕';return;}
          captions.disabled=true;
          try{
            const out=await request({op:'subtitles',...address},token);
            if(!here()||!out.cues.length)throw Error('no_subs');
            cues=out.cues;sub.textContent=caption(point());captions.textContent='关闭字幕';say('会随弹幕附上当前这一句字幕。');
          }catch(e){if(here())say(explain(e));}finally{captions.disabled=false;}
        },'bw-option');
        urlData=await request({op:'play',...address},token);
        if(!/^https:\/\/[a-z0-9.-]+\.bilivideo\.(com|cn)\//i.test(urlData.url))throw Error('player');
        controls.append(captions);
        nativePlayer(false);
      }catch(e){
        if(!here())return;
        about.textContent=explain(e);
        official();
      }
    }
    void browse('shelf');
    return {busy:()=>sending||!!edit?.value.trim(),back};
  }
  window.GuitingWatch=Object.freeze({mount,icon});
})();
