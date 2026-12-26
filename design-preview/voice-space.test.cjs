const {test}=require('node:test');
const assert=require('node:assert/strict');
const {render,clock,path}=require('./voice-space-worker.js');
const rate=48000;
function sample(seconds){
  let state=1122;
  return Float32Array.from({length:Math.round(seconds*rate)},(_,i)=>{
    state=(Math.imul(state,1664525)+1013904223)>>>0;
    return (state/4294967296-.5)*.14+Math.sin(i*.041)*.09;
  });
}
function levels(pcm,start=0,end=pcm.length/(2*rate)){
  let l=0,r=0;
  for(let i=Math.round(start*rate)*2;i<Math.round(end*rate)*2;i+=2){l+=pcm[i]**2;r+=pcm[i+1]**2;}
  return [l,r];
}
test('Measured near-field responses put the earlier, stronger signal in the selected ear',()=>{
  for(const side of ['left','right']){
    const dry=new Float32Array(rate/2);dry[500]=.82;
    const {pcm}=render(dry,{side,kind:'close',direct:true});
    const ear=side==='left'?0:1;
    const energy=levels(pcm);
    assert.ok(energy[ear]>energy[1-ear]*5);
    const peak=c=>Array.from(pcm).reduce((p,x,i)=>i%2===c&&Math.abs(x)>Math.abs(pcm[p])?i:p,c);
    assert.ok(peak(ear)<peak(1-ear));
    assert.ok(pcm.every(x=>Math.abs(x)<29200));
  }
});
test('A long pause stops horizontal motion; sleep stays close and a requested arc travels behind',()=>{
  const dry=sample(3);dry.fill(0,rate,rate*2);
  const {time}=clock(dry);
  assert.equal(time[58],time[92]);
  const stay=path({kind:'sleep',side:'right'},10);
  assert.ok([0,2,5,10].every(s=>stay(s).az<0&&stay(s).d<=.34));
  assert.ok(path({kind:'around',side:'left'},1)(1).az>0);
  const arc=path({kind:'around',side:'left'},6);
  assert.ok(Math.abs(arc(2.79).az)>160);
  assert.ok(arc(6).az<0);
  const {pcm,end}=render(sample(4),{kind:'around',side:'right'});
  const [l1,r1]=levels(pcm,0,.4),[l2,r2]=levels(pcm,3.5,4);
  assert.ok(l1<r1&&l2>r2&&end.az>0);
  const next=path({kind:'close',side:'left',previous:end,away:true},4);
  assert.deepEqual(next(0),end);
  assert.equal(next(4).d,.5);
});
test('Effects stay on the positioned side. Replays are deterministic and never change the original.',()=>{
  const src=sample(.95),copy=src.slice();
  const clean=render(src,{kind:'close',side:'left',direct:true});
  for(const effect of ['kiss','cloth']){
    const plan={kind:'close',side:'left',direct:true,effect};
    const {pcm}=render(src,plan);
    assert.deepEqual(pcm,render(src,plan).pcm);
    assert.notDeepEqual(pcm,clean.pcm);
    const [l,r]=levels(pcm);
    assert.ok(l>r*3);
  }
  assert.deepEqual(src,copy);
});
test('Corrupt, silent, tiny and oversized samples yield original playback',()=>{
  const bad=sample(1);bad[100]=NaN;
  for(const dry of [null,new Float32Array(100),new Float32Array(rate),bad,new Float32Array(rate*76)])
    assert.equal(render(dry,{}),null);
});
