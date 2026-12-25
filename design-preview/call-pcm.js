// Mono frames only. No recording, timers, storage or networking in the audio thread.
class CallPCM extends AudioWorkletProcessor {
  constructor(){
    super();
    this.frames=new Float32Array(1024);
    this.offset=0;
  }
  process(inputs){
    const block=inputs[0]?.[0];
    if(block)for(const sample of block){
      this.frames[this.offset++]=sample;
      if(this.offset===this.frames.length){
        this.port.postMessage(this.frames);
        this.offset=0;
      }
    }
    return true;
  }
}
registerProcessor('gt-call-pcm',CallPCM);
