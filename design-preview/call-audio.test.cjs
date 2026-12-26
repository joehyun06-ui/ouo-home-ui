const {test}=require('node:test');
const assert=require('node:assert/strict');
const call=require('./call-audio.js');
test('Short acknowledgements are contextual; a short stop works during speech',()=>{
  for(const s of ['嗯嗯','好呀。','对对','我在听','yeah']){
    assert.equal(call.intent(s,true),'ack');
    assert.equal(call.intent(s,false),'send');
  }
  for(const s of ['停','等一下','别说了！','等等','wait'])assert.equal(call.intent(s,true),'stop');
  for(const s of ['嗯，我还有话说','等一下我还要去图书馆','别说了，我先来说','对，我想换一个'])assert.equal(call.intent(s,true),'send');
  assert.equal(call.intent('哥哥，陪我写作业',false),'quiet');
  assert.equal(call.goodbye('晚安。'),true);
  assert.equal(call.goodbye('晚安是什么意思？'),false);
  assert.equal(call.clock(65),'01:05');
});
test('No cloud transcription during silence, one bounded 16kHz wav per utterance',async()=>{
  let started=0,clips=[];
  const gate=call.detector(48000,{level(){},start(){started++;},finish:x=>{if(x)clips.push(x);}});
  function emit(count,amplitude){
    for(let i=0;i<count;i++)gate.input(new Float32Array(1024).fill(amplitude));
  }
  emit(1500,0);emit(1,.09);emit(70,0);
  assert.equal(started,0);assert.equal(clips.length,0);
  emit(15,.02);emit(12,0);emit(15,.04);emit(42,0);
  assert.equal(clips.length,1);
  const bytes=await call.wave(clips[0],48000).arrayBuffer();
  const view=new DataView(bytes);
  assert.equal(view.getUint32(24,true),16000);assert.equal(view.getUint16(22,true),1);
  assert.equal(view.getUint32(40,true),bytes.byteLength-44);
  assert.equal(Buffer.from(bytes).toString('ascii',0,4),'RIFF');
  assert.ok(bytes.byteLength<80000);
  emit(2100,.05);assert.equal(clips.length,2);
  assert.ok((await call.wave(clips[1],48000)).size<=960044);
  gate.reset();emit(70,0);assert.equal(clips.length,2);
});
test('Acoustic comparison only asks for review and forgets its reference',()=>{
  const speaker=call.profile();
  const a=Array(20).fill([1,0,2]),b=Array(20).fill([0,2,0]);
  assert.equal(speaker.compare(a.slice(0,4)),'short');
  assert.equal(speaker.compare(a),'sampled');assert.equal(speaker.compare(a),'similar');
  assert.equal(speaker.compare(b),'review');speaker.clear();assert.equal(speaker.compare(b),'sampled');
  assert.ok(call.cepstrum(new Float32Array(512).fill(-100),44100).every(Number.isFinite));
});

const hz=16000;
function voiced(scale=.25,freq=167){
  return Float32Array.from({length:hz*.45},(_,i)=>
    Math.sin(2*Math.PI*freq*i/hz)*scale*(.25+.65*Math.abs(Math.sin(i*.00077))));
}
function join(...parts){
  const samples=new Float32Array(parts.reduce((n,x)=>n+x.length,0));
  let i=0;
  for(const s of parts){samples.set(s,i);i+=s.length;}
  return samples;
}
test('Level matching is bounded, preserves the first voice and never boosts silence',()=>{
  const plan=s=>call.speechPlan(s,hz,'Test playback once',ref);
  const first=call.speechPlan(voiced(),hz,'Test playback once'),ref=first.reference;
  assert.equal(first.gain,1);
  assert.equal(plan(voiced(.255)).gain,1);
  assert.ok(plan(voiced(.9)).gain<.6&&plan(voiced(.9)).gain>.44);
  assert.ok(plan(voiced(.06)).gain>1&&plan(voiced(.06)).gain<1.42);
  assert.equal(plan(new Float32Array(hz)).gain,1);
  const peaked=voiced(.05);peaked[500]=.99;
  assert.equal(plan(peaked).gain,1);
});
test('Only isolated low air crosses a long silent gap, preserving voiced audio',()=>{
  const air=Float32Array.from({length:hz*.15},(_,i)=>i%2?.018:-.018);
  const gap=new Float32Array(.3*hz),edge=new Float32Array(.03*hz);
  const inspect=x=>call.speechPlan(x,hz,'Good morning').move;
  const inhale=inspect(join(edge,air,gap,voiced()));
  assert.ok(inhale&&inhale[2]>inhale[0]);
  const exhale=inspect(join(voiced(),gap,air,edge));
  assert.ok(exhale&&exhale[2]<exhale[0]);
  assert.equal(inspect(join(voiced(),edge,air,edge,voiced())),null);
  assert.equal(inspect(join(voiced(.03),gap,voiced())),null);
});
test('Only near-identical acoustic duplicates at silence are shortened on a copy',async t=>{
  const gap=new Float32Array(.2*hz),a=voiced(),raw=join(a,gap,a);
  const cut=(x,s='Take the longer path today')=>call.speechPlan(x,hz,s).cut;
  assert.ok(cut(raw));
  for(const s of ['嗯嗯我会好好听','Go, go, follow me.','Repeat the first line','再说一遍','3 times',''])
    assert.equal(cut(raw,s),null);
  assert.equal(cut(join(a,gap,voiced(.25,195))),null);
  assert.equal(cut(join(a,a)),null);
  const original=raw.slice();
  const desc=Object.getOwnPropertyDescriptor(globalThis,'AudioBuffer');
  t.after(()=>{if(desc)Object.defineProperty(globalThis,'AudioBuffer',desc);else delete globalThis.AudioBuffer;});
  globalThis.AudioBuffer=class{
    constructor({length,numberOfChannels,sampleRate}){
      this.samples=new Float32Array(length);this.numberOfChannels=numberOfChannels;
      this.sampleRate=sampleRate;this.duration=length/sampleRate;
    }
    getChannelData(){return this.samples;}
  };
  const input=new AudioBuffer({length:raw.length,numberOfChannels:1,sampleRate:hz});
  input.samples=raw;
  const {buffer,changed}=call.prepareSpeech(input,'Take the longer path today');
  assert.ok(changed&&buffer.duration<input.duration&&buffer.duration>=.45);
  assert.deepEqual(input.samples,original);
  const clip=new Blob([new Uint8Array(25)]);
  assert.equal(await call.noteAudio(clip,'Test playback once'),clip);
});
