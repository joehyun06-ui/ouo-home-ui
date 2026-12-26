/* Device audio for one visible call. No global mic or persisted speaker data. */
((root,factory)=>{
  const api=factory();
  if(typeof module==='object'&&module.exports)module.exports=api;
  else root.GuitingCallAudio=api;
})(globalThis,()=>{
  'use strict';
  const short=/^(?:嗯+|唔+|哦+|噢+|啊哈|对+|是的|好[的呀啊]?|我在听|继续|你说|m+h+m+|uhhuh|yeah|ok)$/iu;
  const clean=s=>s.toLowerCase().replace(/[\s\p{P}]/gu,'');
  function intent(text,overlap){
    const s=clean(text);
    if(!s)return 'empty';
    if(overlap&&short.test(s))return 'ack';
    if(/^(?:等一?等|等一下|等会儿?|停一下|打断一下|停|别说了?|先停一下|stop|wait)$/iu.test(s))return 'stop';
    if(/^(?:哥哥)?(?:安静陪伴|安静地?陪我|陪我写作业|陪我学习|先别说话|陪我一会儿别说话|安静陪着我)$/u.test(s))return 'quiet';
    return 'send';
  }
  function goodbye(text){
    return /(?:晚安|拜拜|再见|我先挂了|明天见|good\s?night|bye)[呀啦哦了吧安~～。！!\s.]*$/iu.test(text.trim());
  }
  function clock(sec){
    const n=Math.max(0,Math.floor(sec));
    return [Math.floor(n/60),n%60].map(x=>String(x).padStart(2,'0')).join(':');
  }
  // Resample at a fixed boundary. Only an explicit Scribe call produces a short WAV.
  function wave(frames,rate){
    const n=frames.reduce((s,frame)=>s+frame.length,0), joined=new Float32Array(n);
    let pos=0;
    for(const frame of frames){joined.set(frame,pos);pos+=frame.length;}
    const count=Math.min(480000,Math.floor(n*16000/rate));
    const mono=new Float32Array(count);
    for(let i=0;i<count;i++){
      const start=Math.floor(i*rate/16000),end=Math.max(start+1,Math.floor((i+1)*rate/16000));
      let x=0;
      for(let j=start;j<end;j++)x+=joined[j];
      mono[i]=x/(end-start);
    }
    return pcm(mono,16000);
  }

  function pcm(mono,rate){
    const count=mono.length;
    const bytes=new ArrayBuffer(44+count*2), v=new DataView(bytes);
    const put=(at,s)=>[...s].forEach((c,i)=>v.setUint8(at+i,c.charCodeAt(0)));
    const u32=(i,x)=>v.setUint32(i,x,true),u16=(i,x)=>v.setUint16(i,x,true);
    put(0,'RIFF');u32(4,bytes.byteLength-8);put(8,'WAVEfmt ');u32(16,16);u16(20,1);u16(22,1);
    u32(24,rate);u32(28,2*rate);u16(32,2);u16(34,16);put(36,'data');u32(40,2*count);
    for(let i=0;i<count;i++){
      v.setInt16(44+2*i,Math.round(32767*Math.min(1,Math.max(-1,mono[i]))),true);
    }
    return new Blob([bytes],{type:'audio/wav'});
  }

  // Delivery analysis uses a local copy, never the microphone or the saved recording.
  // Each 10 ms frame contributes energy and zero crossings. Use a voiced percentile
  // rather than the length of pauses when matching adjacent pieces of a single turn.
  function speechPlan(samples,rate,source,reference=0){
    const step=Math.round(rate/100),levels=[],crossings=[];
    let peak=0;
    for(let i=0;i<samples.length;i+=step){
      let energy=0,changes=0;
      const end=Math.min(samples.length,i+step);
      for(let j=i;j<end;j++){
        const x=samples[j];
        peak=Math.max(peak,Math.abs(x));energy+=x*x;
        if(j>i&&(x>=0)!==(samples[j-1]>=0))changes++;
      }
      levels.push(Math.sqrt(energy/(end-i)));crossings.push(changes*rate/(end-i));
    }
    const audible=levels.filter(x=>x>Math.max(.0008,peak*.025)).sort((a,b)=>a-b);
    const plan={reference,gain:1,move:null,cut:null};
    if(audible.length<10||!Number.isFinite(peak))return plan;
    const level=audible[Math.floor(.72*audible.length)];
    if(reference>0){
      const db=20*Math.log10(reference/level);
      if(db < -1.5||db > 3){
        const gain=10**(Math.max(-7,Math.min(3,db))/20);
        plan.gain=Math.min(gain,Math.max(1,.96/peak));
      }
    }
    plan.reference=reference||level;
    const spans=[],floor=Math.max(.00035,level*.022);
    for(let i=0;i<levels.length;i++){
      if(levels[i]<floor)continue;
      const last=spans.at(-1);
      if(!last||i-last.end>=9)spans.push({start:i,end:i+1});
      else last.end=i+1;
    }
    // Move only isolated low-energy, unvoiced air through silence. Never stretch
    // a word or fabricate breath audio. Keep a guard at both ends of the gap.
    for(let i=0;i<spans.length;i++){
      const {start,end}=spans[i],n=end-start;
      if(!start||n<10||n>42||Math.max(...levels.slice(start,end))>level*.34)continue;
      if(crossings.slice(start,end).filter(x=>x>4200).length<n*.72)continue;
      const prev=spans[i-1],next=spans[i+1];
      const before=prev?start-prev.end:Infinity,after=next?next.start-end:Infinity;
      const towardNext=after<=before;
      const gap=Math.min(before,after);
      if(gap<12||gap>65)continue;
      const target=towardNext?next.start-4-n:prev.end+4;
      plan.move=[(start-1)*step,Math.min(samples.length,(end+1)*step),(target-1)*step];
      break;
    }
    // Only cut a high-confidence duplicated waveform at a silent seam.
    // Written repeats, counting, names, short acknowledgements and ambiguous
    // performances always win over the detector.
    if(plan.move||spans.length<2||!source||/(?:重复|再说|两遍|repeat|twice|again|\d)/iu.test(source))return plan;
    const words=clean(source);
    if(words.length<6||/(.{2,20})\1/u.test(words)||/([\p{Script=Han}])\1/u.test(words))return plan;
    const same=(a,b)=>{
      const size=a.end-a.start;
      if(size<16||size>850||b.start-a.end>85||Math.abs(size-(b.end-b.start))>1)return false;
      const envelope=levels.slice(a.start,a.end);
      if(Math.max(...envelope)<level*.55||Math.min(...envelope)>.85*Math.max(...envelope))return false;
      const firstOnset=span=>{
        const limit=Math.min(samples.length,(span.start+2)*step);
        for(let i=span.start*step;i<limit;i++)if(Math.abs(samples[i])>=level*.08)return i;
        return span.start*step;
      };
      const x=firstOnset(a),y=firstOnset(b);
      const length=Math.min(a.end*step-x,b.end*step-y,samples.length-y);
      let xy=0,xx=0,yy=0;
      for(let j=0;j<length;j+=3){
        const u=samples[x+j],v=samples[y+j];
        xy+=u*v;xx+=u*u;yy+=v*v;
      }
      return xx>0&&yy>0&&xy/Math.sqrt(xx*yy)>.975;
    };
    // An initial laugh may precede the repeated phrase.
    for(let i=0;i<spans.length-1;i++){
      const a=spans[i],b=spans[i+1];
      if(i>0&&a.end-a.start<65&&a.start>450)continue;
      if(same(a,b)){
        plan.cut=[Math.max(0,a.start-2)*step,(b.start-2)*step];
        break;
      }
    }
    return plan;
  }

  function prepareSpeech(buffer,source,reference=0){
    if(buffer.numberOfChannels!==1||buffer.duration>60)return {buffer,reference};
    const raw=buffer.getChannelData(0);
    const plan=speechPlan(raw,buffer.sampleRate,source,reference);
    if(!plan.cut&&!plan.move&&plan.gain===1)return {buffer,reference:plan.reference};
    const [from,to]=plan.cut||[0,0];
    const copy=new AudioBuffer({length:raw.length-(to-from),numberOfChannels:1,sampleRate:buffer.sampleRate});
    const data=copy.getChannelData(0);
    data.set(raw.subarray(0,from));data.set(raw.subarray(to),from);
    if(plan.move){
      const [start,end,target]=plan.move;
      data.fill(0,start,end);data.set(raw.subarray(start,end),target);
    }
    if(plan.gain!==1)for(let i=0;i<data.length;i++)data[i]*=plan.gain;
    return {buffer:copy,reference:plan.reference,changed:true};
  }

  async function noteAudio(blob,source){
    if(blob.size>800000||typeof OfflineAudioContext!=='function')return blob;
    try{
      const ctx=new OfflineAudioContext(1,1,44100);
      const buffer=await ctx.decodeAudioData(await blob.arrayBuffer());
      const shaped=prepareSpeech(buffer,source);
      if(shaped.changed)return pcm(shaped.buffer.getChannelData(0),shaped.buffer.sampleRate);
    }catch{/* Manual playback of the original remains available. */}
    return blob;
  }

  // Simple local spectral-envelope comparison. It can only request review, never identify
  // a person, authorize a turn, or drop one. Enrolment and features die with the call.
  function cepstrum(bins,rate){
    const bands=new Float64Array(24),mel=f=>2595*Math.log10(1+f/700);
    const low=mel(100), high=mel(5500);
    for(let i=1;i<bins.length;i++){
      const b=(mel(i*rate/(2*bins.length))-low)/(high-low)*25-1, k=Math.floor(b);
      const power=10**(Math.max(-110,bins[i])/10);
      if(k>=0&&k<24)bands[k]+=power*(1-b+k);
      if(k>=-1&&k<23)bands[k+1]+=power*(b-k);
    }
    const logs=bands.map(x=>Math.log(x+1e-11));
    return Array.from({length:12},(_,i)=>logs.reduce((s,x,j)=>s+x*Math.cos(Math.PI*(i+1)*(j+.5)/24),0)/24);
  }
  function mean(frames){
    if(frames.length<10)return null;
    return frames[0].map((_,i)=>frames.reduce((s,row)=>s+row[i],0)/frames.length);
  }
  function similarity(a,b){
    const dot=(x,y)=>x.reduce((s,value,i)=>s+value*y[i],0);
    return dot(a,b)/Math.max(.000001,Math.sqrt(dot(a,a)*dot(b,b)));
  }
  function profile(){
    let ref=null;
    return {
      compare(frames){
        const now=mean(frames);
        if(!now)return 'short';
        if(!ref){ref=now;return 'sampled';}
        return similarity(ref,now)<.84?'review':'similar';
      },
      clear(){ref=null;}
    };
  }
  // Dynamic noise floor, pre-roll and hangover. A long call does not accumulate PCM.
  function detector(rate,{start,finish,level}){
    let pre=[],talk=[],duration=0,silence=0,voiced=0,floor=.002,rise=0;
    function reset(){pre=[];talk=[];duration=silence=voiced=rise=0;}
    function input(frame){
      const dt=frame.length/rate;
      const rms=Math.sqrt(frame.reduce((sum,x)=>sum+x*x,0)/frame.length);
      const speech=rms>Math.max(.006,Math.min(.042,floor*3.5));
      level(rms,speech,floor);
      if(!talk.length){
        pre.push(frame);
        if(pre.length>Math.ceil(.27/dt))pre.shift();
        if(!speech)floor=.95*floor+.05*rms;
        rise=speech?rise+dt:0;
        if(rise<.085)return;
        talk=pre;pre=[];duration=talk.length*dt;voiced=rise;start();
      }else{
        talk.push(frame);duration+=dt;
        silence=speech?0:silence+dt;
        if(speech)voiced+=dt;
      }
      if(silence>.72||duration>=29){
        const copy=talk,ok=voiced>=.135;
        reset();
        finish(ok?copy:null);
      }
    }
    return {input,reset};
  }
  function support(){
    return {browser:!!(window.SpeechRecognition||window.webkitSpeechRecognition),
      pcm:!!(navigator.mediaDevices?.getUserMedia&&(window.AudioContext||window.webkitAudioContext)&&window.AudioWorkletNode)};
  }
  // Use a media session for playback without a microphone. Release only our
  // own override when the player stops or the call returns to microphone input.
  function playbackSession(owner,on){
    try{
      const session=navigator.audioSession;
      if(!session)return;
      if(on&&session.type==='auto'){
        session.type='playback';owner.playbackSession=true;
      }else if(!on&&owner.playbackSession){
        if(session.type==='playback')session.type='auto';
        owner.playbackSession=false;
      }
    }catch{} // Optional browser API.
  }
  // Playback can appear active without the media or Web Audio clock moving.
  // Observe only a local player. Never request a second synthesis.
  function watchPlayback(media,stalled){
    let last=media.currentTime;
    const timer=setInterval(()=>{
      if(media.ended)return clearInterval(timer);
      if(media.currentTime!==last){last=media.currentTime;return;}
      clearInterval(timer);stalled();
    },3500);
    return ()=>clearInterval(timer);
  }
  function capture({source,sense,print,voiceprint,enabled,onStart,onInterim,onResult,onClip,onLevel,onFail,onIdle}){
    let alive=true,stream,rec,node,mic,meter,recognizerTimer,watch,gate;
    let vectors=[],loud=[],background=.002,delay=250,lastFinal=0,failures=0,ctx;
    const ok=()=>alive&&enabled();
    function close(){
      alive=false;
      clearTimeout(recognizerTimer);clearTimeout(watch);
      if(rec){rec.onend=rec.onresult=rec.onerror=rec.onspeechstart=null;try{rec.abort();}catch{}rec=null;}
      if(node){node.port.onmessage=null;node.disconnect();}
      gate?.reset();mic?.disconnect();meter?.disconnect();
      stream?.getTracks().forEach(t=>t.stop());
      if(ctx&&ctx.state!=='closed')void ctx.close().catch(()=>{});
      vectors=[];loud=[];
    }
    function fail(error){
      if(!alive)return;
      close();onFail(error);
    }
    function facts(){
      const peak=loud.length?Math.max(...loud):0;
      const cue=!sense?'plain':peak&&peak<.036?'soft':background>.008?'noise':'plain';
      const match=print?voiceprint.compare(vectors):'off';
      vectors=[];loud=[];
      return {cue,match};
    }
    function idleTimer(){
      clearTimeout(watch);
      if(source==='browser')watch=setTimeout(()=>{if(ok()){close();onIdle();}},60000);
    }
    function recognition(){
      if(!ok())return;
      const Recognition=window.SpeechRecognition||window.webkitSpeechRecognition;
      if(!Recognition){fail('unsupported');return;}
      try{
        const current=rec=new Recognition();
        current.lang='zh-CN';current.interimResults=true;current.continuous=true;
        let finalIndex=0;
        current.onspeechstart=()=>{if(ok()){onStart();idleTimer();}};
        current.onresult=e=>{
          if(!ok()||current!==rec)return;
          idleTimer();delay=250;failures=0;
          let interim='',final='';
          for(let i=Math.max(finalIndex,e.resultIndex||0);i<e.results.length;i++){
            const row=e.results[i];
            if(row.isFinal){final+=row[0].transcript;finalIndex=i+1;}
            else interim+=row[0].transcript;
          }
          if(final.trim()){
            const key=clean(final);
            if(key&&!(key===lastFinal?.key&&Date.now()-lastFinal.time<1100)){
              lastFinal={key,time:Date.now()};onResult(final.trim(),facts());
            }
          }
          if(interim.trim())onInterim(interim.trim());
        };
        current.onerror=e=>{
          if(!ok())return;
          if(e.error==='no-speech'){delay=700;return;}
          if(e.error==='aborted'&&failures++<1)return;
          fail(e.error);
        };
        current.onend=()=>{
          if(!ok()||current!==rec)return;
          if(++failures>4){close();onIdle();return;}
          recognizerTimer=setTimeout(recognition,delay);delay=Math.min(1700,delay*1.7);
        };
        current.start();
      }catch{fail('unavailable');}
    }
    async function connect(){
      if(source==='type')return;
      if(source==='browser'&&!sense&&!print){recognition();idleTimer();return;}
      try{
        if(!support().pcm){fail('unsupported');return;}
        const Audio=window.AudioContext||window.webkitAudioContext;
        ctx=new Audio();
        const ready=ctx.resume();
        stream=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true,autoGainControl:false},video:false});
        if(!ok()){close();return;}
        stream.getAudioTracks().forEach(t=>t.onended=()=>fail('unavailable'));
        await ready;
        await ctx.audioWorklet.addModule(new URL('call-pcm.js',document.baseURI).href);
        if(!ok()){close();return;}
        mic=ctx.createMediaStreamSource(stream);
        meter=ctx.createAnalyser();meter.fftSize=1024;meter.smoothingTimeConstant=.2;
        const buf=new Float32Array(meter.frequencyBinCount);
        mic.connect(meter);
        node=new AudioWorkletNode(ctx,'gt-call-pcm');
        mic.connect(node);node.connect(ctx.destination); // processor returns silence
        gate=detector(ctx.sampleRate,{
          start(){if(source==='scribe')onStart();},
          finish(frames){
            if(source==='scribe'&&frames&&ok())onClip(wave(frames,ctx.sampleRate),facts());
          },
          level(rms,voiced,floor){
            background=floor;onLevel(rms);
            if(!voiced)return;
            if(loud.length>=500)loud.shift();
            loud.push(rms);
            if(print){
              meter.getFloatFrequencyData(buf);
              if(vectors.length>=180)vectors.shift();
              vectors.push(cepstrum(buf,ctx.sampleRate));
            }
          }
        });
        node.port.onmessage=e=>{if(ok())gate.input(e.data);};
        if(source==='browser'){recognition();idleTimer();}
      }catch(error){fail(error.name);}
    }
    return {connect,close};
  }
  return {intent,goodbye,clock,wave,speechPlan,prepareSpeech,noteAudio,detector,profile,cepstrum,similarity,support,capture,clean,playbackSession,watchPlayback};
});
