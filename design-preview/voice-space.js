/* Device-only preference. All cue and audio state is owned by the open chat.
 * The single-use worker gets mono samples and numeric/enum hints only. */
(()=>{
  'use strict';
  const key='guiting.voice.headphones.v1',rate=48000;
  const url=new URL('voice-space-worker.js',document.currentScript.src);
  const toggle=document.getElementById('el-immersive');
  const available=typeof Worker==='function'&&typeof OfflineAudioContext==='function';
  let enabled=false;
  try{enabled=available&&localStorage.getItem(key)==='1';}catch{}
  function sync(){toggle.setAttribute('aria-checked',String(enabled));}
  function change(next){
    if(next===enabled)return;
    enabled=next;sync();
    window.dispatchEvent(new Event('guiting:headphones'));
  }
  sync();
  if(!available){
    toggle.disabled=true;
    document.getElementById('el-immersive-hint').textContent='此浏览器暂不支持双耳处理，语音条继续播放原声。';
  }
  toggle.onclick=()=>{
    change(!enabled);
    try{localStorage.setItem(key,enabled?'1':'0');}catch{}
  };
  window.addEventListener('storage',event=>{
    if(available&&(event.key===key||event.key===null))change(event.newValue==='1');
  });
  function scene(value){
    if(!['sleep','close','around','behind','hug'].includes(value?.kind))return null;
    const side=['left','right'].includes(value.side)?value.side:'auto';
    const effect=['kiss','cloth'].includes(value.effect)?value.effect:null;
    return {kind:value.kind,side,effect,away:value.away===true};
  }
  function route(hint,previous){
    const direct=hint?.side==='left'||hint?.side==='right';
    const side=direct?hint.side:previous?.az>0?'left':'right';
    const same=previous&&(previous.az>0)===(side==='left');
    return {kind:hint?.kind||'close',side,direct,previous:same?previous:null,
      away:hint?.away===true,effect:hint?.effect||null};
  }
  function stereo(pcm){
    const header=new ArrayBuffer(44),v=new DataView(header);
    const str=(i,s)=>{for(let k=0;k<s.length;k++)v.setUint8(i+k,s.charCodeAt(k));};
    str(0,'RIFF');v.setUint32(4,36+pcm.byteLength,true);str(8,'WAVEfmt ');
    v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,2,true);
    v.setUint32(24,rate,true);v.setUint32(28,rate*4,true);
    v.setUint16(32,4,true);v.setUint16(34,16,true);
    str(36,'data');v.setUint32(40,pcm.byteLength,true);
    return new Blob([header,pcm.buffer],{type:'audio/wav'});
  }
  function render(blob,plan,signal){
    return new Promise(resolve=>{
      if(!enabled||signal.aborted||blob.size>1300000)return resolve(null);
      let worker,closed=false;
      const abort=()=>finish(null),timer=setTimeout(abort,8500);
      function finish(result){
        if(closed)return;
        closed=true;clearTimeout(timer);signal.removeEventListener('abort',abort);
        worker?.terminate();resolve(result);
      }
      signal.addEventListener('abort',abort,{once:true});
      async function decode(){
        const ctx=new OfflineAudioContext(1,1,rate);
        const bytes=await blob.arrayBuffer();
        if(closed)return;
        const audio=await ctx.decodeAudioData(bytes);
        if(closed)return;
        if(audio.sampleRate!==rate||audio.duration>75||audio.numberOfChannels>2)return abort();
        const samples=audio.getChannelData(0).slice();
        if(audio.numberOfChannels===2){
          const right=audio.getChannelData(1);
          for(let i=0;i<samples.length;i++)samples[i]=(samples[i]+right[i])*.5;
        }
        worker=new Worker(url.href);
        worker.onerror=e=>{e.preventDefault();abort();};
        worker.onmessageerror=abort;
        worker.onmessage=e=>{
          const {pcm,end}=e.data||{};
          if(!(pcm instanceof Int16Array)||!pcm.length||pcm.length%2||!Number.isFinite(end?.az)||
              !Number.isFinite(end?.d))return abort();
          try{finish({blob:stereo(pcm),end});}catch{abort();}
        };
        worker.postMessage({samples,plan},[samples.buffer]);
      }
      decode().catch(abort);
    });
  }
  window.GuitingVoiceSpace=Object.freeze({get enabled(){return enabled;},scene,route,render});
})();
