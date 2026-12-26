/* A single visible conversation owns the mic, reply player and call lease.
 * No client-supplied text, voice ID or provider URL goes to the synthesis endpoint.
 */
(() => {
  'use strict';
  const audio=window.GuitingCallAudio;
  function install({connection}){
    const dialog=document.getElementById('call-dialog');
    const el=id=>document.getElementById('wc-'+id);
    const tool=document.getElementById('web-call-tool');
    const input=el('input'),source=el('source'),captions=el('captions');
    const support=audio.support();
    source.options[0].disabled=!support.browser;
    source.options[1].disabled=true;
    source.value=support.browser?'browser':'type';
    for(let i=0;i<23;i++){
      const bar=document.createElement('i');
      bar.style.setProperty('--bar',(4+Math.abs(Math.sin(i*2.351))*19*Math.sin(Math.PI*i/22))+'px');
      bar.style.setProperty('--beat',(-i*.27)+'s');
      el('wave').append(bar);
    }
    let current=null,observed=null,inspection=0,lastWake=0;
    const same=(a,b=connection())=>!!a&&!!b&&a.sid===b.sid&&a.owner===b.owner&&a.provider===b.provider&&a.transport===b.transport;
    const valid=c=>current===c&&dialog.open&&same(c);
    const live=c=>valid(c)&&c.started&&!c.paused&&!document.hidden&&c.owner.state.status==='online';
    const say=(c,s)=>{if(valid(c))el('notice').textContent=s;};
    const status=(c,s)=>{if(valid(c))el('state').textContent=s;};
    const hasAttachment=v=>v.file||v.fileMissing||v.retainedAttachments?.length;
    const ready=v=>v.canSend&&!hasAttachment(v)&&!v.generationActive&&!v.queueBusy&&!v.outbox;
    const busy=c=>c.turn||c.posting||c.playing;
    const updateMotion=(c,on)=>{
      if(valid(c)){dialog.dataset.motion=on?'on':'off';c.scene?.speaking(on&&c.playing);}
    };
    const label=c=>c.provider==='codex'?'Codex':'API';
    const notice=(err,fallback='连接暂时不可用，请检查网络或返回聊天。')=>({
      busy:'上一通还没结束，正在检查通话状态。',
      call_changed:'通话状态已变化，未挂断。请确认其他设备是否还在通话。',
      expired:'通话已结束，请重新拨打。',
      lost:'会话或消息已变化，请返回聊天确认。',
      off:'请先在「设置 → 声音与试听」开启按需语音回复。',
      claimed:'这段语音已请求过，为避免重复扣费不会再次合成。',
      call_unavailable:'这通电话已失效，请挂断后再拨。',
      text_only:'这条回复只显示文字。',
      tts_denied:'语音服务拒绝了合成，请检查 ElevenLabs 额度和密钥权限。',
      limit:'语音服务暂时受限，请稍后查看 ElevenLabs 用量。',
      voice:'当前音色或模型不可用，请在「声音与试听」里检查音色。',
      upstream:'语音服务没有返回有效的音频，已保留字幕。',
      audio:'收到的音频无法播放，已保留字幕。',
      transcription:'转写未成功，请检查语音识别权限或额度，也可以打字。',
      changed:'声音配置已更改，请挂断后再拨。'
    }[err.message]||fallback);

    async function post(c,action,body={},signal){
      const json=action!=='transcribe';
      const resp=await c.transport.request(json?'/app/calls':'/app/calls/transcribe',{
        method:'POST',cache:'no-store',referrerPolicy:'no-referrer',signal,
        ...(action==='end'?{keepalive:true}:{}),
        headers:json?{'Content-Type':'application/json'}:{},
        body:json?JSON.stringify({action,session_id:c.sid,...body}):body
      });
      if(!resp.ok){
        const data=await resp.json().catch(()=>({}));
        throw Error(data.error||'network');
      }
      if(action==='speak'||action==='voicemail'){
        const content=await resp.blob();
        if(content.type.split(';')[0].trim()!=='audio/mpeg'||content.size<17||content.size>3145728)throw Error('audio');
        return {clip:content,remaining:Number(resp.headers.get('X-GT-Remaining'))||0};
      }
      const data=await resp.json();
      if(!data?.ok||(json&&data.session_id!==c.sid))throw Error('invalid');
      return data;
    }
    function request(c,action,body={},timeout=10000,kind=action){
      const op=new AbortController();
      c.jobs.add(op);op.kind=kind;
      const timer=setTimeout(()=>op.abort(),timeout);
      return post(c,action,body,op.signal).finally(()=>{clearTimeout(timer);c.jobs.delete(op);});
    }
    function abort(c,kind){
      for(const job of c.jobs)if(!kind||job.kind===kind)job.abort();
    }
    function stopRinging(c){
      clearInterval(c.bell);
      if(c.ringtone){
        try{c.ringtone.stop();}catch{}
        c.ringtone=null;
      }
    }
    function ring(c){
      // A short, low-volume phone buzz when browser audio is already unlocked.
      output(c);
      function buzz(){
        if(!valid(c)||!c.out||c.out.state!=='running'||document.hidden||c.starting||c.started)return;
        const oscillator=c.ringtone=c.out.createOscillator(),gain=c.out.createGain(),t=c.out.currentTime;
        oscillator.frequency.value=440;
        gain.gain.value=0;
        for(const dt of [0,.36]){
          gain.gain.setValueAtTime(0,t+dt);
          gain.gain.linearRampToValueAtTime(.045,t+dt+.025);
          gain.gain.linearRampToValueAtTime(0,t+dt+.25);
        }
        oscillator.connect(gain);gain.connect(c.out.destination);
        oscillator.onended=()=>{oscillator.disconnect();gain.disconnect();};
        oscillator.start();oscillator.stop(t+.7);
      }
      buzz();c.bell=setInterval(buzz,4800);
    }
    function output(c){
      const Context=window.AudioContext||window.webkitAudioContext;
      if(!Context)return;
      try{
        if(!c.out||c.out.state==='closed'){
          const ctx=c.out=new Context();
          ctx.onstatechange=()=>{
            if(valid(c)&&ctx===c.out)reflectOutput(c);
          };
        }
        if(c.out.state!=='running')void c.out.resume().catch(()=>{});
      }catch{}
    }
    function detachPlayer(c){
      c.unwatch?.();c.unwatch=null;
      if(c.player){
        c.player.onended=null;
        try{c.player.stop();c.player.disconnect();}catch{}
      }
      c.gain?.disconnect();c.gain=null;c.player=null;
      if(c.media){
        const media=c.media;c.media=null;
        media.onended=media.onerror=media.onplaying=media.onpause=null;
        media.pause();media.removeAttribute('src');media.load();
        URL.revokeObjectURL(c.mediaUrl);c.mediaUrl=null;
      }
      c.pendingAudio=null;c.alternate=null;
    }
    function offer(c,title,fn){
      c.manual=fn;
      if(!valid(c))return;
      const button=el('play');
      button.hidden=!fn;
      if(fn)button.textContent=title;
    }
    function stopSound(c){
      c.soundSeq++;abort(c,'sound');
      detachPlayer(c);offer(c);
      if(c.answerTimer)clearTimeout(c.answerTimer);
      if(c.hold&&c.out?.state==='suspended')void c.out.resume().catch(()=>{});
      c.playing=false;c.hold=false;
      updateMotion(c,false);
    }
    function reflectOutput(c,stalled=false){
      if(!valid(c)||!c.playing||!c.alternate||c.paused||document.hidden)return;
      if(c.hold){offer(c);updateMotion(c,false);return;}
      if(c.out.state==='running'&&c.pendingAudio)return c.pendingAudio();
      const running=!stalled&&c.out.state==='running'&&!!c.player;
      updateMotion(c,running);
      if(running)offer(c);
      else offer(c,'播放原声',c.alternate);
      if(c.started)status(c,running?'晏川在说话':'音频已暂停，点「播放原声」');
    }
    function continueSound(c){
      if(!valid(c)||c.paused)return;
      clearTimeout(c.answerTimer);c.hold=false;
      if(c.out&&c.playing&&!c.media){
        reflectOutput(c);
        if(c.out.state!=='running')void c.out.resume().then(()=>reflectOutput(c)).catch(()=>{});
      }
    }
    function playBuffer(c,buffer,sequence,end,started){
      if(!valid(c)||sequence!==c.soundSeq||document.hidden||c.paused)return;
      if(c.hold||c.out.state!=='running'){
        c.pendingAudio=()=>playBuffer(c,buffer,sequence,end,started);
        reflectOutput(c);
        return;
      }
      c.pendingAudio=null;offer(c);
      const player=c.player=c.out.createBufferSource();
      player.buffer=buffer;
      const gain=c.gain=c.out.createGain();
      gain.gain.value=(c.soft||c.whisper) ? .65 : 1;
      player.connect(gain);gain.connect(c.out.destination);
      player.onended=()=>{
        player.disconnect();gain.disconnect();if(c.gain===gain)c.gain=null;
        if(valid(c)&&sequence===c.soundSeq&&c.player===player){
          c.unwatch?.();c.unwatch=null;c.player=null;c.alternate=null;offer(c);end();
        }
      };
      player.start();reflectOutput(c);started();
      c.unwatch=audio.watchPlayback(c.out,()=>{
        if(c.player===player)reflectOutput(c,true);
      });
    }
    // A user gesture can play the received MP3 directly even when Web Audio
    // is interrupted. No URL or audio bytes survive this call in storage.
    function playMedia(c,clips,finish,started){
      if(!valid(c)||c.paused||document.hidden||c.quiet)return;
      detachPlayer(c);offer(c);cancelGoodbye(c);
      // Let later segments use the normal graph again. The old source has
      // already been stopped, so resuming it cannot double-play this segment.
      if(c.out?.state==='suspended')void c.out.resume().catch(()=>{});
      c.playing=true;controls(c);updateMotion(c,false);
      const seq=c.soundSeq,media=c.media=new Audio();
      const active=()=>valid(c)&&c.media===media&&c.soundSeq===seq&&!c.paused&&!document.hidden;
      let index=0;
      function failed(){
        if(!active())return;
        detachPlayer(c);updateMotion(c,false);
        status(c,'原声播放已暂停');
        offer(c,'播放原声',()=>playMedia(c,clips.slice(index),finish,started));
      }
      function start(){
        if(c.mediaUrl)URL.revokeObjectURL(c.mediaUrl);
        c.mediaUrl=URL.createObjectURL(clips[index]);
        media.src=c.mediaUrl;
        try{media.volume=(c.soft||c.whisper) ? .65 : 1;}catch{}
        c.unwatch?.();c.unwatch=audio.watchPlayback(media,failed);
        void media.play().catch(failed);
      }
      media.onerror=failed;
      media.onpause=()=>{if(!media.ended)failed();};
      media.onplaying=()=>{if(active()){updateMotion(c,true);status(c,'正在播放原声');started?.();}};
      media.onended=()=>{
        if(!active())return;
        if(++index<clips.length)return start();
        detachPlayer(c);updateMotion(c,false);finish();
      };
      start();
    }
    function speak(c,mid,text,mail=false){
      if(!valid(c)||(!mail&&!live(c)))return;
      stopSound(c);
      if(!c.voice||!c.out){
        if(c.voice&&!c.out)say(c,'当前浏览器无法播放语音，已保留文字。');
        else say(c,notice(Error(c.info?.voice?'changed':'off')));
        if(!mail)afterAnswer(c,text);
        return;
      }
      const seq=c.soundSeq,clips=[];
      c.playing=true;c.spoken=audio.clean(text);
      if(!mail)status(c,'正在合成语音');
      else status(c,'正在读取留言');
      controls(c);
      function replay(){
        if(!live(c)||busy(c)||c.quiet||!c.voice)return;
        playMedia(c,clips,()=>{stopSound(c);controls(c);offer(c,'重听原声',replay);});
      }
      function done(){
        if(!valid(c)||c.soundSeq!==seq)return;
        stopSound(c);controls(c);
        if(mail){status(c,'语音通话');void refresh(c);}
        else{
          afterAnswer(c,text);
          if(clips.length&&live(c)&&c.voice)offer(c,'重听原声',replay);
        }
      }
      const active=()=>valid(c)&&c.soundSeq===seq&&!c.paused&&!document.hidden&&!c.quiet;
      let reference=0;
      async function prepare(part){
        // Resolve failures as values: the current clip must finish before any
        // error from a speculative request is shown. Never submit a part twice.
        try{
          if(!active())return null;
          const {clip,remaining}=await request(c,mail?'voicemail':'speak',mail?{mid}:{mid,key:c.key,part},37000,'sound');
          if(!active())return null;
          let buffer;
          try{buffer=await c.out.decodeAudioData(await clip.arrayBuffer());}
          catch{return active()?{clip,remaining}:null;}
          if(!active())return null;
          try{
            const result=audio.prepareSpeech(buffer,text,reference);
            reference=result.reference;buffer=result.buffer;
          }catch{/* Keep the decoded original if local analysis is unavailable. */}
          return {clip,remaining,buffer};
        }catch(error){return {error};}
      }
      async function next(part,ready=prepare(part)){
        if(!active())return;
        try{
          const item=await ready;
          if(!active()||!item)return;
          if(item.error)throw item.error;
          const {clip,remaining,buffer}=item;
          clips.push(clip);
          let upcoming;
          const started=()=>{
            if(!mail&&remaining>0&&part<2&&active()&&!c.hold&&!upcoming)
              upcoming=prepare(part+1);
          };
          const end=()=>{
            if(!active())return;
            if(!mail&&remaining>0&&part<2){
              updateMotion(c,false);status(c,'正在接续语音');
              void next(part+1,upcoming);
            }else done();
          };
          const alternate=()=>playMedia(c,[clip],end,started);
          if(buffer){
            c.alternate=alternate;
            try{playBuffer(c,buffer,seq,end,started);return;}
            catch{detachPlayer(c);}
          }
          status(c,'音频已收到，点「播放原声」');
          offer(c,'播放原声',alternate);
        }catch(e){
          if(!active())return;
          say(c,mail?notice(e):notice(e,'语音未能播放，已保留字幕。不会自动重试。'));
          done();
        }
      }
      void next(0);
    }
    el('play').onclick=()=>{
      const c=current;
      if(c&&valid(c)&&!c.paused&&!document.hidden)c.manual?.();
    };
    function finalCaption(c,node,text){
      if(!/[a-z]{2}/i.test(text)){node.textContent=text;return;}
      const source=document.createElement('span');
      source.textContent=text;node.replaceChildren(source);
      node.translation=window.GuitingVoiceTranslate?.attach(node,source,()=>valid(c));
    }
    function caption(c,text,side){
      if(!valid(c))return;
      const node=document.createElement('p');
      node.dataset.side=side;
      if(side==='ai')finalCaption(c,node,text);
      else node.textContent=text;
      captions.append(node);
      if(captions.children.length>30){
        captions.firstElementChild.translation?.dispose();
        captions.firstElementChild.remove();
      }
      captions.scrollTop=captions.scrollHeight;
      return node;
    }
    function cancelGoodbye(c){clearTimeout(c.goodbye);c.until=0;}
    function afterAnswer(c,text){
      if(!live(c))return;
      if(audio.goodbye(text)&&c.signoff&&!input.value&&!c.quiet){
        c.until=Date.now()+16000;
        c.goodbye=setTimeout(()=>{if(live(c)&&c.until)close();},16000);
      }
      c.signoff=false;
      controls(c);
    }
    function controls(c){
      if(!valid(c))return;
      if(!c.started){
        el('dial').disabled=!!(c.starting||c.saving||c.playing||!c.info||c.info.ongoing||c.checking||!ready(c.owner.view()));
        el('release').disabled=!!(c.saving||c.playing||c.starting||c.checking||!c.info?.ongoing);
        el('incoming').disabled=!!(c.saving||c.starting||!c.info);
        source.disabled=!!c.starting;
        return;
      }
      el('mute').disabled=c.source==='type'||!!c.paused||!!c.quiet;
      el('mute').setAttribute('aria-pressed',String(!!c.muted));
      el('mute').querySelector('b').textContent=c.muted?'开麦':'静音';
      el('quiet').setAttribute('aria-pressed',String(!!c.quiet));
      el('quiet').disabled=!!c.paused;
      el('quiet').querySelector('b').textContent=c.quiet?'继续聊':'安静陪伴';
      el('whisper').hidden=!c.voice||!!c.quiet||!!c.paused;
      el('whisper').setAttribute('aria-pressed',String(!!c.whisper));
      el('stop').hidden=!busy(c);
      el('resume').hidden=!c.paused;
      el('discard').hidden=!input.value;
      el('send').disabled=!input.value.trim()||!!(c.paused||c.posting||c.transcribing);
      if(c.expired)status(c,'通话已结束');
      else if(c.paused)status(c,'通话已暂停');
      else if(c.quiet)status(c,'安静陪伴 · 麦克风已关闭');
      else if(c.until)status(c,'再等你 '+Math.max(0,Math.ceil((c.until-Date.now())/1000))+' 秒，继续说话就不会挂断');
      else if(c.transcribing)status(c,'正在转写');
      else if(c.review)status(c,'确认文字后点 ↑ 发送');
      else if(c.auto)status(c,'即将发送 · 点文字纠错');
      else if(c.turn||c.posting)status(c,'晏川正在想');
      else if(!c.playing)status(c,c.source==='type'?(c.voice?'打字聊，听我说':'文字通话'):c.muted?'麦克风已关闭':'我在听');
    }

    function cancelDraft(c){
      clearTimeout(c.auto);c.auto=null;clearTimeout(c.interimTimer);
      c.review=false;c.partial='';c.dictated='';c.soft=false;
      input.value='';
    }
    function stopMic(c){
      c.micEpoch++;c.mic?.close();c.mic=null;
      abort(c,'transcribe');c.transcribing=false;
      if(c.auto){clearTimeout(c.auto);c.auto=null;c.review=true;}
      if(!c.playing)updateMotion(c,false);
    }
    function stopTurn(c){
      const id=c.turn?.id;
      const view=c.owner.view();
      if(id&&same(c)&&view.generation?.canonical_message_id===id&&!view.generation?.terminal){
        if(view.canStop)void c.owner.stopGeneration().catch(()=>say(c,'本轮已静音，生成仍可能完成。'));
        else c.stopId=id;
      }
      if(c.turn?.node&&!c.turn.node.textContent)c.turn.node.remove();
      c.turn=null;
    }
    function interrupt(c){
      if(!valid(c))return;
      if(busy(c))c.cut=true;
      c.scene?.invalidate();cancelGoodbye(c);stopSound(c);stopTurn(c);
      if(c.posting)c.cancelPosted=true;
      controls(c);
    }
    function pauseCandidate(c){
      if(!live(c))return;
      cancelGoodbye(c);
      if(!c.playing||c.media)return;
      c.hold=true;
      if(c.out.state==='running')void c.out.suspend().then(()=>{
        if(valid(c)&&!c.hold&&!c.paused)void c.out.resume().catch(()=>{});
      }).catch(()=>{});
      clearTimeout(c.answerTimer);
      c.answerTimer=setTimeout(()=>continueSound(c),c.source==='scribe'?3800:1100);
    }
    function voiceStart(c){
      if(!live(c))return;
      if(c.auto){clearTimeout(c.auto);c.auto=null;}
      c.scene?.hearing();
      c.overlap=!!busy(c);
      pauseCandidate(c);
    }
    function finalText(c,text,{cue,match}){
      if(!live(c)||c.muted||c.quiet||!text.trim())return;
      clearTimeout(c.interimTimer);cancelGoodbye(c);
      const overlap=c.overlap||!!busy(c);
      c.overlap=false;
      const kind=audio.intent(text,overlap),simple=audio.clean(text);
      if(match!=='review'&&match!=='short'&&c.scene?.voice(simple,overlap)){
        continueSound(c);controls(c);return;
      }
      if(kind==='ack'||kind==='empty'||(c.playing&&simple.length>=3&&c.spoken.includes(simple))){
        continueSound(c);controls(c);return;
      }
      if(kind==='stop'){interrupt(c);return;}
      if(kind==='quiet'){quiet(c,true);return;}
      if(c.review||document.activeElement===input||input.value&&!c.dictated){
        continueSound(c);say(c,'正在编辑文字，已暂停自动发送。');return;
      }
      if(overlap)interrupt(c);
      clearTimeout(c.auto);c.auto=null;
      c.partial='';
      const combined=(c.dictated||'')+text;
      c.dictated=input.value=combined.slice(0,1200);
      c.cue=cue;
      if(match==='sampled')say(c,'已在本页记住本次声音样本。');
      if(combined.length>1200||['short','review'].includes(match)){
        c.review=true;
        say(c,combined.length>1200?'转写太长，请检查后再发。':'声音样本不足或不相似，请确认这句话。');
      }else{
        c.auto=setTimeout(()=>{
          c.auto=null;
          if(live(c)&&!c.muted&&!c.review&&c.dictated===input.value)void submit(c,true);
        },1500);
      }
      controls(c);
    }
    function startMic(c){
      stopMic(c);
      audio.playbackSession(c,!c.paused&&!c.quiet&&!!c.voice&&(c.muted||c.source==='type'));
      if(c.source==='type'||c.paused||c.quiet||c.muted)return;
      const epoch=c.micEpoch;
      const listening=()=>valid(c)&&epoch===c.micEpoch&&!c.muted&&!c.quiet&&!c.paused&&!document.hidden;
      const enabled=()=>listening()&&!c.transcribing;
      c.mic=audio.capture({
        source:c.source,sense:c.sense,print:c.print,voiceprint:c.voiceprint,enabled,
        onStart:()=>voiceStart(c),
        onLevel:rms=>{if(rms>.008)c.scene?.hearing();if(!c.playing)updateMotion(c,rms>.008);},
        onInterim:text=>{
          if(!live(c)||c.review)return;
          voiceStart(c);status(c,text.slice(-52));
          clearTimeout(c.interimTimer);
          c.interimTimer=setTimeout(()=>{if(valid(c)){continueSound(c);controls(c);}},2500);
        },
        onResult:(text,facts)=>finalText(c,text,facts),
        async onClip(blob,facts){
          if(!live(c)||!enabled())return;
          c.transcribing=true;controls(c);
          const form=new FormData();
          form.set('key',c.key);form.set('session_id',c.sid);form.set('audio',blob,'speech.wav');
          try{
            const result=await request(c,'transcribe',form,23500);
            if(!listening())return;
            c.transcribing=false;
            if(result.text.trim())finalText(c,result.text,facts);
            else continueSound(c);
          }catch(e){
            if(listening()){c.muted=true;stopMic(c);audio.playbackSession(c,c.voice);say(c,notice(e));continueSound(c);}
          }finally{if(listening()){c.transcribing=false;controls(c);}}
        },
        onFail(error){
          if(!listening())return;
          c.muted=true;stopMic(c);audio.playbackSession(c,c.voice);continueSound(c);
          say(c,['not-allowed','NotAllowedError','service-not-allowed'].includes(error)?
            '麦克风或听写权限未开启，可以打字，也可以授权后再开麦。':
            '当前听写不可用，可以打字或重新开麦。');
          controls(c);
        },
        onIdle(){
          if(listening()){c.muted=true;stopMic(c);audio.playbackSession(c,c.voice);continueSound(c);say(c,'听写已休眠，点「开麦」继续。');controls(c);}
        }
      });
      void c.mic.connect();
    }
    function quiet(c,value){
      c.quiet=value;
      if(value){
        interrupt(c);stopMic(c);audio.playbackSession(c,false);
        say(c,'不自动追问，不合成语音。点「继续聊」或打字都能接着说。');
      }else{say(c,'');startMic(c);}
      controls(c);
    }
    async function submit(c,automatic){
      if(!live(c)||c.posting||c.transcribing||!input.value.trim())return;
      clearTimeout(c.auto);c.auto=null;
      const text=input.value.trim();
      if(!automatic&&c.scene?.voice(audio.clean(text),!!busy(c))){
        cancelDraft(c);controls(c);return;
      }
      if(c.quiet)quiet(c,false);
      if(busy(c))interrupt(c);
      if(!ready(c.owner.view())){
        c.review=true;say(c,'上一轮还没结束，文字已保留，稍后点 ↑ 发送。');controls(c);return;
      }
      const cue=c.whisper?'whisper':automatic?c.cue:'typed',cut=!!c.cut;
      offer(c);
      c.cut=false;c.posting=true;c.cancelPosted=false;c.signoff=audio.goodbye(text);
      cancelGoodbye(c);cancelDraft(c);c.soft=cue==='soft';say(c,'');controls(c);
      try{
        const marker=c.scene?.capture();
        const ack=await c.owner.send({question:text,call:{key:c.key,cue,cut,...(marker?{scene:marker.report}:{}),valid:()=>live(c)&&!c.cancelPosted}});
        if(!valid(c)||!ack)return;
        const id=Number(ack.id||ack.canonical_message_id);
        c.turn={id,gen:c.provider+'-gen-'+id,ts:Date.now(),marker};
        caption(c,text,'me');
        if(c.cancelPosted||c.paused)stopTurn(c);
      }catch(e){
        if(!valid(c))return;
        if(!input.value){input.value=text;c.review=true;}
        if(c.owner.view().outbox){
          pause(c,'发送结果待核对，请返回聊天查看，归汀不会自动重发。');
        }else say(c,notice(e));
      }finally{
        c.posting=false;
        if(valid(c)){controls(c);sync(c.owner.view());}
      }
    }
    function track(c,v){
      if(c.stopId){
        const id=c.stopId;
        if(v.generation?.canonical_message_id!==id||v.generation.terminal)c.stopId=null;
        else if(v.canStop){c.stopId=null;void c.owner.stopGeneration().catch(()=>{});}
      }
      const turn=c.turn;
      if(!turn||!live(c))return;
      const answer=v.messages.findLast(m=>m.from==='ai'&&m.kind==='reply'&&!m.streaming&&!m.meta?.version_copy&&
        !m.meta?.branch_origin&&m.meta?.api_session===c.sid&&String(m.meta?.reply_to)===String(turn.id)&&
        m.meta?.provider===c.provider&&m.meta?.source===c.provider+'_generation');
      if(answer){
        c.turn=null;
        if(turn.node)finalCaption(c,turn.node,answer.text);
        else caption(c,answer.text,'ai');
        captions.scrollTop=captions.scrollHeight;
        if(answer.meta.finish_reason==='completed'&&!answer.incomplete&&!c.quiet){
          if(turn.marker)void c.scene?.receive(turn.marker,answer.id);
          speak(c,answer.id,answer.text);
        }else{controls(c);say(c,'上一句已停止。');}
        return;
      }
      const stream=v.messages.find(m=>m.kind==='reply'&&m.streaming&&!m.incomplete&&m.meta?.stream_id===turn.gen);
      if(stream){
        turn.node??=caption(c,'','ai');
        turn.node.textContent=stream.text;captions.scrollTop=captions.scrollHeight;
      }
      if((v.generation?.canonical_message_id===turn.id&&v.generation.terminal&&v.generation.status!=='completed')
          || Date.now()-turn.ts>120000){
        c.turn=null;controls(c);say(c,'本轮未收到完整回复，稍后可在聊天中查看。');
      }
    }

    function pause(c,why){
      if(!valid(c)||c.paused)return;
      c.paused=true;c.scene?.suspend();cancelGoodbye(c);stopMic(c);stopSound(c);audio.playbackSession(c,false);
      c.turn=null;c.cancelPosted=true;controls(c);say(c,why);
    }
    function tick(c){
      if(!valid(c)){close();return;}
      if(!c.started&&!c.starting&&c.info?.ongoing)countdown(c);
      if(c.started){
        el('timer').textContent=audio.clock((Date.now()-c.started)/1000);
        if(document.hidden||c.owner.state.status!=='online')pause(c,'回到前台并联网后，点击恢复。');
        if(c.until)controls(c);
        if(c.turn)track(c,c.owner.view());
        if(!c.paused&&!c.pinging&&Date.now()-c.pulse>25000){
          c.pinging=true;
          void request(c,'ping',{key:c.key}).then(data=>{
            if(!valid(c))return;
            c.pulse=Date.now();
            if(c.voice&&!data.voice){
              c.voice=false;stopSound(c);audio.playbackSession(c,false);
              controls(c);say(c,notice(Error('changed')));
            }
          }).catch(e=>{if(e.message==='expired')expired(c);else pause(c,notice(e));}).finally(()=>{c.pinging=false;});
        }
      }else if(c.invite&&!c.starting){
        const seconds=Math.ceil((c.expires-Date.now())/1000);
        if(seconds<=0){finish(c);el('badge').textContent='未接来电';}
        else status(c,'来电 · '+seconds+' 秒');
      }
    }
    async function dial(c){
      if(!valid(c)||!c.info||c.info.ongoing||c.checking||c.saving||c.starting||c.started||!ready(c.owner.view()))return;
      if(c.invite&&c.expires<=Date.now()){close();return;}
      stopRinging(c);window.GuitingVoiceReply?.stop();
      c.key=crypto.randomUUID();
      c.source=source.value;c.starting=true;
      c.sense=el('sense').checked&&!el('sense').disabled;
      c.print=el('print').checked&&!el('print').disabled;
      c.voiceprint=audio.profile();c.muted=c.source==='type';c.quiet=false;
      output(c);controls(c);say(c,'');status(c,'正在接通');
      // Begin mic permission in the original user gesture. No audio is submitted before start.
      try{
        startMic(c);
        const data=await request(c,'start',{key:c.key,invite:c.invite?.mid||0,scribe:c.source==='scribe'});
        if(!valid(c)||document.hidden){
          void post(c,'end',{key:c.key}).catch(()=>{});if(valid(c))close();return;
        }
        c.started=c.pulse=Date.now();c.voice=c.info.voice&&data.voice;c.starting=false;
        if(!c.voice)audio.playbackSession(c,false);
        el('stop').before(el('play'));
        dialog.dataset.phase='live';dialog.dataset.busy='true';
        el('preflight').hidden=true;el('live').hidden=false;
        el('timer').textContent='00:00';el('timer').hidden=false;el('close').hidden=true;
        el('route').textContent=label(c)+' · 网页通话';
        c.scene=window.GuitingCallScene?.mount({
          live:()=>live(c),
          collect:mid=>request(c,'sound',{key:c.key,mid},3500,'scene'),
          cancel:()=>abort(c,'scene')
        });
        el('hang').focus({preventScroll:true});controls(c);
        if(c.invite){
          caption(c,c.invite.text,'ai');
          speak(c,c.invite.mid,c.invite.text);
        }
      }catch(e){
        if(!valid(c))return;
        stopMic(c);audio.playbackSession(c,false);c.starting=false;c.voiceprint?.clear();
        if(!e.message||['network','Failed to fetch'].includes(e.message)||e.name==='AbortError')
          void post(c,'end',{key:c.key}).catch(()=>{});
        c.key=null;
        status(c,'未接通');say(c,notice(e));controls(c);
        if(e.message==='busy'||e.name==='AbortError')await refresh(c,true);
      }
    }
    function finish(c){
      if(current!==c||!c)return;
      stopRinging(c);c.scene?.dispose();current=null;inspection++;
      // Submit the authenticated hangup before tearing down media on pagehide.
      if(c.key&&(c.started||c.starting))void post(c,'end',{key:c.key}).catch(()=>{});
      clearInterval(c.timer);clearTimeout(c.auto);clearTimeout(c.interimTimer);cancelGoodbye(c);
      stopMic(c);stopSound(c);abort(c);
      audio.playbackSession(c,false);
      el('play').hidden=true;el('notice').before(el('play'));
      c.voiceprint?.clear();c.cancelPosted=true;
      if(c.out)c.out.onstatechange=null;
      if(c.out&&c.out.state!=='closed')void c.out.close().catch(()=>{});
      if(c.started)stopTurn(c);
      for(const node of captions.children)node.translation?.dispose();
      captions.replaceChildren();el('missed').replaceChildren();el('reason').textContent='';
      el('last').textContent='';el('notice').textContent='';el('state').textContent='';
      input.value='';el('print').checked=false;el('sense').checked=false;el('more').open=false;
      source.value=support.browser?'browser':'type';
      dialog.dataset.busy='false';dialog.dataset.motion='off';
      if(dialog.open)dialog.close();
    }
    function close(){if(current)finish(current);else if(dialog.open)dialog.close();}
    function expired(c){
      if(!valid(c))return;
      pause(c,'上一通已结束。点「返回拨号」可重新拨打。');
      c.expired=true;el('resume').textContent='返回拨号';
      status(c,'通话已结束');say(c,'这通电话已断开，麦克风已关闭。');
    }
    function describe(c){
      const type=source.value;
      el('source-note').textContent={
        browser:'听写由浏览器提供，语音可能交给系统服务处理。停顿后自动发送，点文字可改。',
        scribe:'仅本次启用。语音片段会交给 ElevenLabs 转写，额外消耗额度，停顿后自动发送。',
        type:c.voice?'不开麦克风。输入文字，也能听到晏川的声音。':'不开麦克风。输入文字，在通话中查看字幕。'
      }[type];
      for(const name of ['sense','print'])el(name).disabled=type==='type'||!support.pcm;
      if(!support.pcm||type==='type')el('more').open=false;
      el('more').hidden=!support.pcm||type==='type';
      if(c.info){
        el('cost').textContent=(c.voice?'沿用已保存音色，语音合成消耗 ElevenLabs 额度。':
              '按需语音回复未开启，本次只显示文字。可在「设置 → 声音与试听」开启。')+
              '文字留在当前聊天。';
      }
    }
    function countdown(c){
      const left=Math.ceil((c.checkAt-Date.now())/1000);
      const label=left>0?'若无新活动，约 '+left+' 秒后自动结束。':'正在重新检查通话状态…';
      if(el('remaining').textContent!==label)el('remaining').textContent=label;
      if(left<=0&&!c.checking&&!c.saving&&!document.hidden)void refresh(c);
    }
    function paintInfo(c,data){
      if(!valid(c)||c.started||c.starting)return;
      c.info=data;c.voice=data.voice;
      const occupied=!!data.ongoing;
      el('preferences').hidden=el('cost').hidden=occupied;
      el('recovery').hidden=!occupied;
      if(occupied){
        c.checkAt=Date.now()+Math.max(1,Number(data.ongoing.remaining)||1)*1000;
        el('occupied').textContent=(data.ongoing.same_session?'上次通话还没挂断。':'另一个对话还有通话。')+
          '如果其他设备还在通话，结束后也会断开。';
        countdown(c);
      }
      const missed=data.entries.filter(item=>!item.left);
      el('incoming').checked=!!data.incoming;
      source.options[1].disabled=!support.pcm||!data.voice;
      if(source.selectedOptions[0]?.disabled)source.value='type';
      const box=el('missed');box.replaceChildren();box.hidden=!missed.length;
      for(const item of missed){
        const block=document.createElement('article'),stamp=document.createElement('p'),text=document.createElement('div');
        stamp.textContent='未接来电 · '+new Date(item.stamp*1000).toLocaleString('zh-CN',{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'});
        text.textContent=item.text;block.append(stamp,text);
        if(item.attempted&&!item.saved){
          const note=document.createElement('p');
          note.textContent='暂时没有可播放的语音，已保留文字。不会重复合成。';
          block.append(note);
        }else if(data.voice){
          const play=document.createElement('button');play.type='button';
          play.textContent=item.saved?'重听留言':'听留言 · 首次合成消耗额度';
          play.onclick=()=>{
            if(c.playing){stopSound(c);controls(c);status(c,'语音通话');void refresh(c);return;}
            output(c);say(c,'');speak(c,item.mid,item.text,true);
            if(c.playing)play.textContent='停止播放';
          };
          block.append(play);
        }
        box.append(block);
      }
      el('last').hidden=!data.last;
      el('last').textContent=data.last?'上次通话 · '+audio.clock(data.last.ended-data.last.started):'';
      el('badge').textContent=missed.length?'有留言':'';
      describe(c);controls(c);
      if(occupied)status(c,'上一通尚未结束');
      else if(!c.playing)status(c,c.invite?'来电':'语音通话');
      const v=c.owner.view();
      if(!occupied&&!ready(v))say(c,hasAttachment(v)?'请先处理聊天里的附件。':'等当前回复结束后就能拨打。');
    }
    async function refresh(c,resetNotice=false){
      if(!valid(c)||c.checking||c.started||c.starting)return;
      c.checking=true;controls(c);
      try{
        const before=c.info?.ongoing;
        const data=await request(c,'info');
        if(!valid(c))return;
        if(before||resetNotice)say(c,'');
        paintInfo(c,data);
      }catch(e){
        c.checkAt=Date.now()+5000;status(c,'暂时无法接通');say(c,notice(e));
      }finally{c.checking=false;controls(c);}
    }
    el('release').onclick=async()=>{
      const c=current;
      if(!c||!valid(c)||!c.info?.ongoing||c.saving||c.checking||c.started||c.starting)return;
      const ticket=c.info.ongoing.ticket;
      c.saving=true;controls(c);say(c,'');status(c,'正在结束上一通');
      try{
        const data=await request(c,'release',{ticket});
        if(!valid(c))return;
        say(c,'上一通已结束。');paintInfo(c,data);
      }catch(e){
        if(!valid(c))return;
        await refresh(c);
        if(e.message==='call_changed')say(c,notice(e));
        else if(c.info?.ongoing)say(c,'未能确认挂断，请检查连接后重试。');
      }finally{c.saving=false;controls(c);}
    };
    function open(link,data,invite){
      if(dialog.open||current||document.hidden)return;
      dialog.dataset.phase=invite?'ring':'setup';
      dialog.dataset.motion=invite?'on':'off';
      el('timer').hidden=true;el('close').hidden=!!invite;
      el('preflight').hidden=false;el('live').hidden=true;
      el('recovery').hidden=true;el('cost').hidden=false;el('resume').textContent='恢复通话';
      el('preferences').hidden=false;el('invite').hidden=!invite;
      el('missed').hidden=true;el('last').hidden=true;el('play').hidden=true;
      el('decline').hidden=!invite;el('dial').disabled=true;
      el('dial').querySelector('span').textContent=invite?'接听':'拨打';
      el('incoming').disabled=true;el('incoming').checked=false;
      el('notice').textContent='';el('cost').textContent='';
      el('reason').textContent=invite?.text||'';
      el('route').textContent=link?label(link)+' · 当前对话':'归汀';
      el('state').textContent=link?'正在连接':'请先打开已连接的普通对话';
      dialog.showModal();
      if(!link){el('preferences').hidden=true;return;}
      const c=current={...link,invite,expires:Date.now()+(invite?.left||0)*1000,
        jobs:new Set(),soundSeq:0,micEpoch:0};
      if(invite){
        el('title').focus({preventScroll:true});
        el('more').open=false;
        dialog.dataset.busy='true';
        ring(c);navigator.vibrate?.([120,60,120]);
      }
      describe(c);c.timer=setInterval(()=>tick(c),500);
      if(data){paintInfo(c,data);tick(c);}
      else void refresh(c);
    }
    function sync(v){
      const link=connection(), c=current;
      if(!same(observed,link)){
        observed=link;lastWake=0;inspection++;el('badge').textContent='';
      }
      if(c){
        if(!same(c,link)){close();return;}
        if(c.started){
          if(c.owner.state.status!=='online')pause(c,'连接中断，已关闭麦克风。恢复后不会重发上一句。');
          else track(c,v);
        }else controls(c);
        return;
      }
      if(!link||document.hidden||link.owner.state.status!=='online'||!v.loaded||dialog.open)return;
      const wake=v.messages.findLast(m=>m.kind==='reply'&&m.from==='ai'&&m.meta?.autonomous===true&&
        m.meta?.source==='autonomous_wake'&&!m.streaming&&!m.meta?.branch_origin&&!m.meta?.version_copy);
      if(!wake||wake.id===lastWake||document.querySelector('dialog[open]'))return;
      lastWake=wake.id;
      const serial=++inspection;
      void post(link,'info').then(data=>{
        if(inspection!==serial||!same(link)||current||document.hidden)return;
        const item=data.entries.find(x=>x.left>0&&x.mid===wake.id);
        if(item&&data.incoming&&!data.ongoing&&ready(link.owner.view())&&!document.querySelector('dialog[open]')){
          open(link,data,item);
        }else if(data.entries.length)el('badge').textContent='有留言';
      }).catch(()=>{if(serial===inspection)lastWake=0;});
    }
    el('incoming').onchange=async()=>{
      const c=current;if(!c||!c.info||c.saving)return;
      c.saving=true;controls(c);
      try{
        const data=await request(c,'incoming',{enabled:el('incoming').checked});
        paintInfo(c,data);say(c,data.incoming?'已允许这个对话的自唤醒来电。':'已开启免打扰。');
      }catch(e){
        if(valid(c)){el('incoming').checked=c.info.incoming;say(c,notice(e));}
      }finally{c.saving=false;controls(c);}
    };
    source.onchange=()=>{if(current)describe(current);};
    tool.onclick=()=>open(connection());
    el('dial').onclick=()=>{if(current)void dial(current);};
    el('close').onclick=el('hang').onclick=close;
    el('decline').onclick=()=>{
      if(current?.invite)void post(current,'decline',{mid:current.invite.mid}).catch(()=>{});
      close();
    };
    el('stop').onclick=()=>{if(current)interrupt(current);};
    el('whisper').onclick=()=>{
      const c=current;if(!live(c)||!c.voice||c.quiet)return;
      c.whisper=!c.whisper;
      // The existing clip can be attenuated immediately. Never synthesize it again.
      if(c.gain)c.gain.gain.setTargetAtTime((c.soft||c.whisper) ? .65 : 1,c.out.currentTime,.03);
      if(c.media)try{c.media.volume=(c.soft||c.whisper) ? .65 : 1;}catch{}
      say(c,c.whisper?'已调低音量，下一句开始轻声回应。':'已关闭耳语。');
      controls(c);
    };
    el('quiet').onclick=()=>{if(current)quiet(current,!current.quiet);};
    el('mute').onclick=()=>{
      const c=current;if(!c)return;
      c.muted=!c.muted;say(c,'');cancelGoodbye(c);
      if(c.muted){stopMic(c);audio.playbackSession(c,c.voice);continueSound(c);}else startMic(c);
      controls(c);
    };
    el('resume').onclick=async()=>{
      const c=current;
      if(!c||c.owner.state.status!=='online'||!same(c)){if(c)say(c,'请等网络恢复。');return;}
      if(c.expired){const link=connection();close();open(link);return;}
      output(c);el('resume').disabled=true;
      try{
        const data=await request(c,'ping',{key:c.key});
        if(!valid(c)||document.hidden)return;
        if(c.owner.view().outbox){say(c,'请返回聊天核对上次发送结果。');return;}
        c.paused=false;c.scene?.unblock();c.voice=c.voice&&data.voice;c.pulse=Date.now();say(c,'');startMic(c);controls(c);
      }catch(e){if(e.message==='expired')expired(c);else say(c,notice(e));}finally{el('resume').disabled=false;}
    };
    el('compose').onsubmit=e=>{
      e.preventDefault();const c=current;
      if(c){input.blur();output(c);void submit(c,false);}
    };
    function edit(){
      const c=current;if(!c)return;
      clearTimeout(c.auto);c.auto=null;cancelGoodbye(c);
      c.review=!!input.value;controls(c);
    }
    input.onfocus=edit;input.oninput=edit;
    el('discard').onclick=()=>{if(current){cancelDraft(current);controls(current);say(current,'');}};
    dialog.addEventListener('cancel',event=>{event.preventDefault();if(current?.scene?.collapse())return;if(current?.invite&&!current.started)el('decline').click();else close();});
    dialog.addEventListener('close',()=>{if(!dialog.open&&current)close();});
    for(const name of ['guiting:auth-change','guiting:page-change','guiting:privacy-change','guiting:voice-change','pagehide']){
      window.addEventListener(name,()=>{inspection++;close();},true);
    }
    window.addEventListener('offline',()=>{if(current?.started)pause(current,'已离线，麦克风已关闭。');});
    document.addEventListener('visibilitychange',()=>{
      if(document.hidden){
        if(current?.started)pause(current,'离开页面时已关闭麦克风。');
        else if(current)close();
      }else{
        const link=connection();
        if(link)sync(link.owner.view());
      }
    });
    return {sync,close,busy:()=>!!current?.key};
  }
  window.GuitingWebCall=Object.freeze({install});
})();
