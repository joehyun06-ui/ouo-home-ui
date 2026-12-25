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
