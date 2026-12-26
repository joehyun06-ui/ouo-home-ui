/* Standalone offline renderer for one voice note. No text, IDs, network calls
 * or persistent audio. Coordinates are horizontal degrees (+left) and metres.
 * KU100 measurements, their source and attribution are in voice-space-ir.js. */
'use strict';
const RATE=48000,TAPS=128,STEP=960,LIMIT=RATE*75;
const clamp=(x,a=0,b=1)=>Math.max(a,Math.min(b,x));
const ease=x=>{const u=clamp(x);return u*u*(3-2*u);};
let table;
function loadTable(encoded){
  const bin=atob(encoded);
  if(bin.length!==2*120*2*TAPS*2)throw Error('table');
  const bytes=Uint8Array.from(bin,c=>c.charCodeAt(0)),view=new DataView(bytes.buffer);
  table=new Float32Array(bin.length/2);
  for(let i=0;i<table.length;i++)table[i]=view.getInt16(2*i,true)/32767;
}
// Interpolate azimuth at the wrap and distance with the original dataset gains.
// Never normalize each ear separately: both level and delay convey direction.
function filters(out,angle,distance){
  const pos=((angle%360)+360)%360/3,lo=Math.floor(pos),frac=pos-lo;
  const offset=2*TAPS*lo,adj=2*TAPS*((lo+1)%120),far=120*2*TAPS;
  const d=clamp((distance-.25)/.25);
  for(let i=0;i<out.length;i++){
    const a=offset+i,b=adj+i;
    out[i]=(1-d)*((1-frac)*table[a]+frac*table[b])+.33*d*((1-frac)*table[far+a]+frac*table[far+b]);
  }
}
// Measure active time after decoding. Movement stops for pauses. Bridge only
// tiny intra-word gaps and taper the edges to avoid a sudden speed change.
function clock(dry){
  const count=Math.ceil(dry.length/STEP),bands=new Float32Array(count),time=new Float32Array(count+1);
  let energy=0,peak=0,last=-1,active=0;
  for(let i=0;i<count;i++){
    const start=i*STEP,end=Math.min(start+STEP,dry.length);
    let sum=0;
    for(let k=start;k<end;k++)sum+=dry[k]*dry[k];
    energy+=sum;bands[i]=Math.sqrt(sum/(end-start));peak=Math.max(peak,bands[i]);
  }
  if(!Number.isFinite(energy)||peak<.0001)return null;
  for(let i=0;i<count;i++){
    if(bands[i]<peak*.055){bands[i]=0;continue;}
    if(last>=0&&i-last<=12)bands.fill(1,last+1,i);
    last=i;bands[i]=1;active++;
  }
  for(let i=0;i<count;i++){
    let weight=0;
    for(let k=-3;k<=3;k++)weight+=(bands[i+k]||0)*(4-Math.abs(k));
    time[i+1]=time[i]+weight/16*STEP/RATE;
  }
  return {time,energy,last,level:Math.sqrt(energy/(active*STEP))};
}
function path(plan,total){
  const {kind,side,previous,away}=plan;
  const sign=side==='left'?1:-1;
  const moving=kind==='around'&&total>=3.3;
  let start=previous||{az:0,d:.41};
  let end={az:sign*86,d:.265};
  if(moving){
    start={az:sign*90,d:.27};
    end={az:sign*270,d:.27};
  }else if(kind==='behind'||kind==='hug'){
    end={az:sign*(kind==='behind'?164:130),d:.31};
    if(!previous)start={az:sign*110,d:.40};
  }else if(kind==='sleep'){
    end={az:sign*67,d:.315};
    if(!previous)start={az:sign*59,d:.335};
  }else if(plan.direct||total<.85){
    start=end;
  }
  // Preserve distance at the start of a subsequent note on the same side.
  const span=moving?Math.min(4.6,total*.73):Math.min(kind==='sleep'?3:1.7,total*(away ? .51 : .84));
  const delay=moving?Math.min(.6,total*.10):0;
  return t=>{
    const p=ease((t-delay)/Math.max(.01,span));
    const a=start.az+(end.az-start.az)*p;
    const d=start.d+(end.d-start.d)*p;
    const fade=away?ease((t-total*.64)/Math.max(.01,total*.32)):0;
    return {az:((a+540)%360)-180,d:d+(.5-d)*fade};
  };
}
// Quiet incidental sounds made from filtered noise and short damped pressure
// pulses. Mix into the same moving source; the voice and cue share one position.
// Keep these out of the activity detector and leave the saved recording intact.
function accent(dry,kind,stats){
  if(kind!=='cloth'&&kind!=='kiss')return dry;
  const kiss=kind==='kiss',len=Math.round(RATE*(kiss ? .125 : .39));
  const pos=kiss?Math.min(dry.length,(stats.last+2)*STEP):Math.floor(dry.length*.12);
  const wet=new Float32Array(Math.max(dry.length,pos+len));
  wet.set(dry);
  const scale=Math.min(.18,stats.level);
  let seed=dry.length+1,slow=0,fast=0;
  for(let i=0;i<len;i++){
    seed=(Math.imul(seed,1664525)+1013904223)>>>0;
    const noise=seed/2147483648-1,t=i/RATE;
    slow+=.033*(noise-slow);fast+=.35*(noise-fast);
    const curve=Math.sin(Math.PI*i/len)**2;
    if(kiss){
      const click=Math.max(0,t-.043);
      const pressure=Math.sin(2*Math.PI*click*(1050-2300*click))*Math.exp(-click*98);
      wet[pos+i]+=scale*curve*(.52*pressure+(fast-slow)*(.22+.85*Math.exp(-Math.abs(t-.044)*130)));
    }else{
      wet[pos+i]+=scale*(slow+.19*fast)*curve*(.32+.19*Math.cos(t*27));
    }
  }
  return wet;
}
// Block convolution with a complementary 5.33 ms crossfade. Pair the real
// ear responses as real and imaginary components: only one inverse FFT per
// grain. 640 + 256 + 128 - 1 samples fit without wraparound in 1024 bins.
const N=1024,HOP=640,FADE=256;
const cos=new Float64Array(N/2),sin=new Float64Array(N/2),rev=new Uint16Array(N);
for(let i=0;i<N;i++){
  rev[i]=(rev[i>>1]>>1)|((i&1)*(N/2));
  if(i<N/2){cos[i]=Math.cos(2*Math.PI*i/N);sin[i]=Math.sin(2*Math.PI*i/N);}
}
function fft(x,y,inverse){
  for(let i=0;i<N;i++){
    const j=rev[i];
    if(j<=i)continue;
    const r=x[i],s=y[i];x[i]=x[j];y[i]=y[j];x[j]=r;y[j]=s;
  }
  for(let span=1;span<N;span*=2){
    const step=N/(2*span);
    for(let offset=0;offset<N;offset+=span*2){
      let k=0;
      for(let a=offset;a<offset+span;a++,k+=step){
        const b=a+span,c=cos[k],s=inverse?sin[k]:-sin[k];
        const r=x[b]*c-y[b]*s,t=x[b]*s+y[b]*c;
        x[b]=x[a]-r;y[b]=y[a]-t;x[a]+=r;y[a]+=t;
      }
    }
  }
}
function convolve(mono,time,at){
  const out=new Float32Array(2*(mono.length+TAPS));
  const left=new Float64Array(N),right=new Float64Array(N),h=new Float32Array(2*TAPS);
  const x=new Float64Array(N),y=new Float64Array(N);
  let last;
  // First grain is full-strength at sample zero, including initial consonants.
  for(let base=-FADE;base<mono.length;base+=HOP){
    const center=base+(HOP+FADE)/2;
    const i=Math.min(time.length-1,Math.floor(center/STEP));
    const t=time[i]+((time[i+1]??time[i])-time[i])*(center%STEP)/STEP;
    const pose=at(t);
    if(!last||pose.az!==last.az||pose.d!==last.d){
      filters(h,pose.az,pose.d);
      left.fill(0);right.fill(0);
      left.set(h.subarray(0,TAPS));right.set(h.subarray(TAPS));
      fft(left,right,false);last=pose;
    }
    const lo=Math.max(0,-base),hi=Math.min(HOP+FADE,mono.length-base);
    x.fill(0);y.fill(0);
    for(let j=lo;j<hi;j++){
      const gain=j<FADE?j/FADE:j<HOP?1:(HOP+FADE-j)/FADE;
      x[j]=mono[base+j]*gain;
    }
    fft(x,y,false);
    for(let j=0;j<N;j++){
      const a=x[j],b=y[j];
      x[j]=a*left[j]-b*right[j];y[j]=a*right[j]+b*left[j];
    }
    fft(x,y,true);
    for(let j=lo;j<hi+TAPS-1;j++){
      const index=2*(base+j);
      out[index]+=x[j]/N;out[index+1]+=y[j]/N;
    }
  }
  return out;
}
function render(dry,plan){
  if(!(dry instanceof Float32Array)||dry.length<.06*RATE||dry.length>LIMIT||!table)return null;
  const stats=clock(dry);
  if(!stats)return null;
  const mono=accent(dry,plan.effect,stats),time=stats.time,total=time[time.length-1];
  const at=path(plan,total),end=at(total);
  const out=convolve(mono,time,at);
  let energy=0,peak=0;
  for(let k=0;k<out.length;k++){
    energy+=out[k]*out[k];peak=Math.max(peak,Math.abs(out[k]));
  }
  if(!(energy>0&&Number.isFinite(energy)))return null;
  // One common gain, bounded peaks. No boost during an intentional retreat.
  const mult=Math.min(.89/peak,plan.away?1.08:2.2,Math.sqrt(1.56*stats.energy/energy));
  const pcm=new Int16Array(out.length);
  for(let k=0;k<out.length;k++)pcm[k]=Math.round(out[k]*mult*32767);
  return {pcm,end};
}
if(typeof module==='object'&&module.exports){
  loadTable(require('./voice-space-ir.js'));
  module.exports={render,path,clock};
}else{
  importScripts('voice-space-ir.js');
  loadTable(ku100);
  self.onmessage=({data})=>{
    const result=render(data.samples,data.plan);
    if(result)self.postMessage(result,[result.pcm.buffer]);
    else self.postMessage(null);
  };
}
