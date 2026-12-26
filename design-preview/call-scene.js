/* Call-scoped, local audio. Only opaque slot numbers and observed playback state
 * may be sent with the next turn. No URLs, arbitrary model text, or microphone data. */
(()=>{
  'use strict';
  const BEDS={rain:'窗雨',sea:'海浪',wind:'林风',fire:'壁炉',white:'白噪音',pink:'粉红噪音',brown:'棕色噪音'};
  const PIANO='窗边微光';
  const timers=[0,1,5,10,15,20,30,45,60,90,120];
  const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  const clock=ms=>Math.floor(ms/60000)+':'+String(Math.floor(ms/1000)%60).padStart(2,'0');

  // Cyclic, non-musical broadband textures. Filter states settle before the splice.
  function noise(ctx,id){
    const rate=24000, size=rate*16, fade=rate, n=size+fade;
    const data=new Float32Array(n);
    let brown=0,slow=0,middle=0,high=0,air=0,rumble=0,spark=0,drops=0;
    for(let i=0;i<n;i++){
      const x=Math.random()*2-1;
      slow=.998*slow+.034*x;middle=.973*middle+.12*x;high=.74*high+.34*x;
      brown=.993*brown+.033*x;air=.86*air+.14*x;rumble=.984*rumble+.016*brown;
      const pink=slow+middle+high+.11*x;
      let y;
      switch(id){
        case 'white':y=x;break;
        case 'pink':y=pink;break;
        case 'brown':y=brown;break;
        case 'rain':
          if(Math.random()<.0025)drops+=Math.random()*.85;
          drops*=.988;
          y=(.45*air+.2*high+.13*pink+.065*x)*(.85+drops)+brown*.32;
          break;
        case 'fire':
          if(Math.random()<.0006)spark+=.12+Math.random()*.65;
          spark*=.98;y=rumble*.86+brown*.23+spark*(high+.48*x);break;
        default:{
          const u=2*Math.PI*i/size;
          const swell=.5+.27*Math.sin(2*u+.67)+.18*Math.sin(3*u);
          y=id==='sea'?(brown+.14*pink+.1*air)*(.23+swell*swell)+.18*rumble:
            (.2+.82*swell)*(.72*rumble+.43*brown+.13*air);
        }
      }
      data[i]=y;
    }
    const buffer=ctx.createBuffer(1,size,rate), out=buffer.getChannelData(0);
    let power=0;
    for(let i=0;i<size;i++){
      const w=i/fade*Math.PI*.5;
      out[i]=i<fade?data[i]*Math.sin(w)+data[size+i]*Math.cos(w):data[i];
      power+=out[i]*out[i];
    }
    const level=(id==='white'?.032:id==='pink'?.044:.064)/Math.max(.001,Math.sqrt(power/size));
    for(let i=0;i<size;i++)out[i]=Math.tanh(out[i]*level);
    return buffer;
  }

  function mount({live,collect,cancel}){
    const by=id=>document.getElementById(id), el=id=>by('ws-'+id);
    const dialog=by('call-dialog'),button=by('wc-scene'),panel=by('wc-landscape');
    const auto=el('auto'),track=el('track'),timer=el('timer'),file=el('files');
    const events=new AbortController();
    const on=(node,type,fn)=>node.addEventListener(type,fn,{signal:events.signal});
    const lane=name=>({name,id:'',state:'stopped',generation:0,offset:0,volume:name==='bed'?.35:.45});
    const main=lane('main'),bed=lane('bed'),both=[main,bed];
    let ctx,piano,closed=false,epoch=0,timerMs=0,last=performance.now(),speaking=false,hearingUntil=0;
    let files=[],queue=['piano'],index=0,loop=true,chosen=false,message='',pulse=0;
    const available=id=>id==='piano'||(typeof id==='string'&&/^[1-9]\d?$/.test(id)&&+id<=files.length);
    const title=id=>id==='piano'?PIANO:BEDS[id]||(files[Number(id)-1]?.name||'').replace(/\.[^.]+$/u,'');
    const running=l=>l.state==='playing'||l.state==='loading';
    const present=l=>running(l)||l.state==='paused';
    const active=()=>!closed&&live();
    const put=(node,s)=>{if(node.textContent!==s)node.textContent=s;};
    const status=l=>title(l.id)+({playing:'',loading:' · 准备中',paused:' · 已暂停',error:' · 未播放',ended:' · 已结束'}[l.state]||'');
    function draw(){
      if(closed)return;
      const playing=both.some(running),has=both.some(present);
      const text=both.filter(present).map(status).join('  /  ');
      put(el('now'),message||text||'选一首歌，或留一点雨声。');
      put(el('info'),text||message);el('strip').hidden=!panel.hidden||(!has&&!message);
      button.dataset.on=String(playing);
      put(el('toggle'),playing?'暂停':'继续');el('toggle').hidden=!has;
      put(el('main'),running(main)?'暂停':main.state==='paused'?'继续':'播放');
      put(el('bed'),bed.state==='paused'?'继续':'暂停');el('bed').disabled=!present(bed);
      el('next').disabled=queue.length<2;
      for(const b of el('beds').children)b.setAttribute('aria-pressed',String(b.value===(present(bed)?bed.id:'none')));
      put(el('left'),timerMs?clock(Math.ceil(timerMs/1000)*1000):'');
      el('loop').setAttribute('aria-pressed',String(loop));
      el('queue').hidden=!chosen&&queue.length<=1;
      el('off').disabled=!has&&!timerMs&&!message;
      put(el('queue'),(chosen?'晏川选的':'本次歌单')+' · '+queue.map(title).join(' / '));
      for(const l of both)put(el(l.name+'-value'),Math.round(l.volume*100)+'%');
    }
    function show(value){
      panel.hidden=!value;
      button.setAttribute('aria-expanded',String(value));
      dialog.dataset.scene=value?'open':'closed';
      if(value){panel.scrollTop=0;el('back').focus({preventScroll:true});}
      else button.focus({preventScroll:true});
      draw();
    }
    function collapse(){
      if(panel.hidden)return false;
      show(false);return true;
    }
    function invalidate(){
      epoch++;cancel();
    }
    function context(){
      if(!ctx){
        const Audio=window.AudioContext||window.webkitAudioContext;
        if(!Audio)throw Error();
        ctx=new Audio();
        for(const l of both){
          l.gain=ctx.createGain();l.gain.gain.value=0;l.gain.connect(ctx.destination);
        }
        ctx.onstatechange=()=>{
          if(!closed&&ctx.state!=='running'&&both.some(l=>l.state==='playing')){
            invalidate();both.forEach(pause);
            message='音频已中断，点「继续」恢复。';draw();
          }
        };
      }
      if(ctx.state!=='running')return ctx.resume();
      return Promise.resolve();
    }
    function level(l){
      if(!ctx||!l.gain)return;
      const user=performance.now()<hearingUntil;
      const duck=l===bed ? (user||speaking ? .6 : 1) : user ? .2 : speaking ? .3 : 1;
      const fade=timerMs?Math.min(1,timerMs/2000):1;
      const target=l.state==='playing'?l.volume*duck*fade:0;
      if(l.target===target)return;
      const g=l.gain.gain,fall=target<(l.target||0);
      l.target=target;
      g.setTargetAtTime(target,ctx.currentTime,fall?(l===bed?.05:.022):(l===bed?.17:.09));
    }
    function tick(){
      if(closed)return;
      const now=performance.now();
      if(timerMs&&both.some(l=>l.state==='playing')&&ctx?.state==='running'){
        timerMs=Math.max(0,timerMs-(now-last));
        if(!timerMs){stopAll();return;}
      }
      last=now;both.forEach(level);
      if(timerMs)put(el('left'),clock(Math.ceil(timerMs/1000)*1000));
      if(!both.some(running)){clearInterval(pulse);pulse=0;}
    }
    function arm(minutes){
      timerMs=minutes*60000;last=performance.now();
      if(![...timer.options].some(o=>+o.value===minutes))timer.add(new Option(minutes+' 分钟',String(minutes)));
      timer.value=String(minutes);both.forEach(level);draw();
    }
    function detach(l,release){
      l.generation++;l.abort?.abort();l.abort=null;
      clearTimeout(l.timeout);
      if(l.source){
        l.source.onended=null;
        try{l.source.stop();}catch{}
        l.source.disconnect();l.source=null;
      }
      if(l.audio){
        const a=l.audio;
        a.onended=a.onplaying=a.onerror=a.onwaiting=a.onpause=null;
        a.pause();
        if(release){
          l.route?.disconnect();l.route=null;
          a.removeAttribute('src');a.load();
          URL.revokeObjectURL(l.url);l.url=null;l.audio=null;
        }
      }
      if(release){l.offset=0;l.buffer=null;}
      if(l.gain){
        l.gain.gain.cancelScheduledValues(ctx.currentTime);
        l.gain.gain.setValueAtTime(0,ctx.currentTime);l.target=0;
      }
    }
    function stop(l,state='stopped'){
      detach(l,true);l.state=state;
      if(state==='stopped')l.id='';
    }
    function stopAll(){
      invalidate();auto.checked=false;both.forEach(l=>stop(l));message='';arm(0);
    }
    function pause(l){
      if(!running(l))return;
      if(l.source&&l.buffer)l.offset=(l.offset+Math.max(0,ctx.currentTime-l.start))%l.buffer.duration;
      detach(l,false);l.state='paused';
    }
    function setLoop(value){
      loop=value;
      if(main.source)main.source.loop=loop&&queue.length===1;
    }
    function next(explicit=false){
      if(!explicit&&!loop&&index===queue.length-1){stop(main,'ended');draw();return;}
      index=(index+1)%queue.length;
      track.value=queue[index];void start(main,track.value);
    }
    async function start(l,id,resuming=false){
      if(!active()||(l===main?!available(id):!Object.hasOwn(BEDS,id)))return;
      detach(l,!resuming);l.id=id;l.state='loading';message='';draw();
      const seq=l.generation, current=()=>active()&&seq===l.generation;
      const failed=reason=>{
        if(!current())return;
        if(reason?.name==='NotAllowedError'){
          pause(l);message='浏览器暂停了音频，点「继续」播放。';
        }else{
          stop(l,'error');message='未能播放「'+title(id)+'」，请重新选择。';
        }
        draw();
      };
      const ready=()=>{
        if(!current())return;
        if(ctx.state!=='running'){pause(l);message='点「继续」恢复声音。';draw();return;}
        clearTimeout(l.timeout);l.state='playing';level(l);
        if(!pulse){last=performance.now();pulse=setInterval(tick,160);}
        draw();
      };
      l.timeout=setTimeout(()=>failed(),14000);
      const ended=()=>{if(current()&&l===main)next();};
      try{
        const resumed=context();
        if(l===main&&id!=='piano'){
          // Stream large local files instead of decoding an entire album into RAM.
          if(!l.audio){
            const a=l.audio=document.createElement('audio');
            a.preload='auto';a.src=l.url=URL.createObjectURL(files[Number(id)-1]);
            l.route=ctx.createMediaElementSource(a);l.route.connect(l.gain);
          }
          const a=l.audio;
          a.onended=ended;a.onerror=failed;a.onplaying=ready;
          a.onwaiting=()=>{if(current()){l.state='loading';draw();}};
          a.onpause=()=>{if(current()&&!a.ended&&a.paused){pause(l);draw();}};
          await Promise.all([resumed,a.play()]);
          return;
        }
        await resumed;
        if(!current())return;
        let buffer=l.buffer||(l===main?piano:null);
        if(!buffer&&l===main){
          l.abort=new AbortController();
          const res=await fetch('window-light.mp3',{signal:l.abort.signal,credentials:'omit',redirect:'error'});
          if(!res.ok)throw Error();
          buffer=await ctx.decodeAudioData(await res.arrayBuffer());
        }
        if(!current())return;
        if(l===main)piano=buffer;
        l.buffer=buffer||noise(ctx,id);
        const src=l.source=ctx.createBufferSource();
        src.buffer=l.buffer;src.loop=l===bed||(loop&&queue.length===1);src.connect(l.gain);
        src.onended=ended;l.start=ctx.currentTime;
        src.start(0,l.offset);
        // Do not confirm until the device's audio clock is actually advancing.
        const verify=()=>{
          if(!current())return;
          if(ctx.currentTime>l.start)ready();else setTimeout(verify,45);
        };
        verify();
      }catch(e){failed(e);}
    }
    function resume(l){if(l.state==='paused')void start(l,l.id,true);}
    function toggle(l){if(running(l))pause(l);else resume(l);}
    function toggleAll(){
      const op=both.some(running)?pause:resume;
      both.forEach(op);
    }
    function playList(ids,model=false,first=0){
      if(!ids.length||!ids.every(available))return;
      chosen=model;queue=ids.slice();index=first;track.value=queue[index];
      void start(main,track.value);
    }
    function execute(l,op){
      if(op==='stop')stop(l);
      else if(op==='pause')pause(l);
      else if(op==='resume')resume(l);
      else if(l===main&&op==='next')next(true);
      else if(l===main&&Array.isArray(op))playList(op,true);
      else if(l===bed&&Object.hasOwn(BEDS,op))void start(bed,op);
    }
    function report(l){
      const confirmed=ctx?.state==='running'&&(!l.audio||(!l.audio.paused&&!l.audio.ended));
      return {id:l.id,state:l.state==='playing'&&!confirmed?'paused':l.state};
    }
    function capture(){
      invalidate();
      if(!auto.checked||!active())return;
      return {epoch,report:{count:files.length,main:report(main),bed:report(bed),remaining:Math.ceil(timerMs/1000)}};
    }
    async function receive(marker,mid){
      const until=Date.now()+8000;
      const eligible=()=>active()&&auto.checked&&epoch===marker.epoch&&Date.now()<=until;
      for(const delay of [0,180,350,620,1100,1800]){
        if(delay)await wait(delay);
        if(!eligible())return;
        try{
          const {pending,command}=await collect(mid);
          if(!eligible())return;
          if(pending)continue;
          if(!command)return;
          if(typeof command.loop==='boolean')setLoop(command.loop);
          if(Number.isInteger(command.minutes)&&command.minutes>=0&&command.minutes<=120)arm(command.minutes);
          for(const l of both)if(command[l.name])execute(l,command[l.name]);
          if(!both.some(present)&&!command.minutes)arm(0);
          draw();return;
        }catch{return;}
      }
    }
    function act(fn){
      if(!active())return;
      invalidate();message='';fn();draw();
    }
    function voice(text,overlap){
      if(!active()||!both.some(present))return false;
      // A bare "停一下" still interrupts the speaker. Music has explicit verbs.
      let fn;
      if(/^(?:停止音景|关掉音景|关闭音景|全部停下|全部停止|停止全部音景|别放了)$/.test(text))fn=stopAll;
      else if(/^(?:暂停音景|全部暂停)$/.test(text))fn=()=>both.forEach(pause);
      else if(/^(?:继续音景|恢复音景|继续播放|全部继续)$/.test(text))fn=()=>both.forEach(resume);
      else if(/^(?:停|关掉|关闭|停止)(?:环境音|雨声|白噪音|背景声|海浪声|风声|壁炉声)$/.test(text))fn=()=>stop(bed);
      else if(text==='暂停环境音')fn=()=>pause(bed);
      else if(text==='继续环境音')fn=()=>resume(bed);
      else if(/^(?:(?:停|停止|关闭|关掉)(?:放歌|音乐|歌)|把歌关了)$/.test(text))fn=()=>stop(main);
      else if(/^(?:下一首|切歌|换一首)$/.test(text)&&queue.length>1)fn=()=>next(true);
      else if(/^(?:暂停音乐|暂停放歌|暂停歌曲)$/.test(text))fn=()=>pause(main);
      else if(/^(?:继续音乐|继续放歌|继续放)$/.test(text))fn=()=>resume(main);
      else if(!overlap&&text==='暂停')fn=()=>pause(running(main)?main:bed);
      else if(!overlap&&text==='继续'&&both.some(l=>l.state==='paused'))
        fn=()=>resume(main.state==='paused'?main:bed);
      if(!fn)return false;
      act(fn);return true;
    }
    function suspend(){
      invalidate();auto.checked=false;both.forEach(pause);collapse();
      button.disabled=true;el('strip').hidden=true;
    }
    function dispose(){
      closed=true;invalidate();clearInterval(pulse);events.abort();
      both.forEach(l=>stop(l));files=[];queue=[];piano=null;
      if(ctx){ctx.onstatechange=null;if(ctx.state!=='closed')void ctx.close().catch(()=>{});}
      auto.checked=false;file.value='';track.replaceChildren();el('beds').replaceChildren();
      for(const id of ['now','queue','info','left'])el(id).textContent='';
      button.hidden=true;button.disabled=false;button.dataset.on='false';
      button.setAttribute('aria-expanded','false');panel.hidden=el('strip').hidden=true;
      delete dialog.dataset.scene;
    }
    function options(){
      track.replaceChildren(new Option(PIANO+' · 钢琴','piano'));
      files.forEach((f,i)=>track.add(new Option((i+1)+' · '+title(String(i+1)),String(i+1))));
    }
    function choose(){
      const id=track.value;
      playList(id==='piano'?['piano']:files.map((f,i)=>String(i+1)),false,id==='piano'?0:+id-1);
    }
    button.hidden=false;button.disabled=false;auto.checked=false;file.value='';options();
    timer.replaceChildren(...timers.map(t=>new Option(t?t+' 分钟':'不定时',String(t))));
    timer.value='0';
    for(const [id,name] of Object.entries({none:'无',...BEDS})){
      const b=document.createElement('button');b.value=id;b.type='button';b.textContent=name;
      el('beds').append(b);
      on(b,'click',()=>act(()=>{
        if(id==='none')stop(bed);
        else if(id===bed.id&&present(bed))toggle(bed);
        else void start(bed,id);
      }));
    }
    for(const l of both){
      const slider=el(l.name+'-level');slider.value=String(l.volume*100);
      on(slider,'input',()=>act(()=>{l.volume=+slider.value/100;level(l);}));
    }
    on(button,'click',()=>show(panel.hidden));on(el('back'),'click',collapse);
    on(el('info'),'click',()=>show(true));
    on(auto,'change',()=>act(()=>{
      if(!auto.checked)return;
      try{
        const key=epoch;
        void context().catch(()=>{
          if(key===epoch&&!closed){auto.checked=false;message='请允许本页播放音频后再试。';draw();}
        });
      }catch{auto.checked=false;message='这个浏览器暂时不能播放音景。';}
    }));
    on(el('pick'),'click',()=>file.click());
    // Mobile file pickers may background the phone. Only adopt the selection
    // on return to this live call, never start output from the change event.
    function importPicked(){
      const picks=Array.from(file.files);file.value='';
      if(!picks.length)return;
      if(picks.length>12||picks.some(f=>!f.size||!f.type.startsWith('audio/')||/mpegurl|playlist|scpls/i.test(f.type))){
        message='请选 1 至 12 个音频文件。';return;
      }
      stop(main);files=picks;options();chosen=false;index=0;
      queue=files.map((f,i)=>String(i+1));track.value='1';
      message='已选 '+picks.length+' 首，点「播放」开始。';
    }
    on(file,'change',()=>act(importPicked));
    on(track,'change',()=>act(choose));
    on(el('main'),'click',()=>act(()=>{if(present(main))toggle(main);else choose();}));
    on(el('next'),'click',()=>act(()=>next(true)));
    on(el('bed'),'click',()=>act(()=>toggle(bed)));
    on(el('toggle'),'click',()=>act(toggleAll));
    on(el('loop'),'click',()=>act(()=>setLoop(!loop)));
    on(timer,'change',()=>act(()=>arm(+timer.value)));
    for(const id of ['off','stop'])on(el(id),'click',stopAll);
    draw();
    return {dispose,capture,receive,voice,invalidate,suspend,collapse,
      unblock(){button.disabled=false;if(file.files.length)act(importPicked);else draw();},
      speaking(value){speaking=!!value;both.forEach(level);},
      hearing(){hearingUntil=performance.now()+1100;both.forEach(level);}
    };
  }
  window.GuitingCallScene=Object.freeze({mount});
})();
