/* A recording belongs to the session/version and login which opened this dialog. */
window.GuitingVoiceQuestion=(()=>{
  let current=null,dialog;
  function release(s){
    if(s.recorder?.state==='recording')s.recorder.stop();
    for(const track of s.stream?.getTracks()||[])track.stop();
    s.stream=null;
  }
  function close(){
    const s=current;if(!s)return;
    current=null;release(s);
    if(s.url)URL.revokeObjectURL(s.url);
    dialog.close();dialog.remove();dialog=null;
  }
  function reconcile(){if(current&&!current.valid())close();}
  function open({sid,title,valid,canSend,request,onSaved,maxBytes=8*1024*1024}){
    close();
    if(!valid())return;
    const s=current={valid,requestId:crypto.randomUUID(),stream:null,recorder:null,blob:null,url:'',pending:false,locked:false};
    dialog=document.createElement('dialog');dialog.className='sheet voice-question';dialog.setAttribute('aria-labelledby','voice-title');
    dialog.innerHTML='<h2 id="voice-title">录音提问</h2><p class="voice-target"></p><div class="dialog-actions"><button type="button" class="voice-record">开始录音</button><label>选择录音文件 <input type="file" accept="audio/*"></label></div><audio controls hidden></audio><label>转写文字（可选）<textarea rows="3" maxlength="12000" placeholder="留空时使用服务器转写"></textarea></label><p role="status" aria-live="polite"></p><div class="dialog-actions"><button type="button" class="voice-close">关闭</button><button type="button" class="voice-send" disabled>发送到此会话</button></div>';
    document.body.append(dialog);
    const q=selector=>dialog.querySelector(selector),status=q('[role=status]'),record=q('.voice-record'),
      send=q('.voice-send'),file=q('input'),player=q('audio'),transcript=q('textarea');
    q('.voice-target').textContent='发送到 '+title;
    const live=()=>{reconcile();return current===s;};
    function paint(){
      const busy=s.pending||s.locked;
      record.disabled=busy||!navigator.mediaDevices?.getUserMedia||!window.MediaRecorder;
      file.disabled=busy||!!s.stream;transcript.readOnly=busy;
      send.disabled=s.pending||!!s.stream||!s.blob;
    }
    function selectBlob(blob){
      if(s.url)URL.revokeObjectURL(s.url);
      s.blob=blob;s.url=blob?URL.createObjectURL(blob):'';
      if(blob){player.src=s.url;player.hidden=false;}else{player.removeAttribute('src');player.hidden=true;}
      s.requestId=crypto.randomUUID();s.locked=false;paint();
    }
    file.onchange=()=>{
      if(!live())return;
      const selected=file.files[0];
      if(selected&&selected.size>maxBytes){status.textContent='录音超过大小限制，请选择较短的一段。';file.value='';return;}
      selectBlob(selected||null);status.textContent='';
    };
    record.onclick=async()=>{
      if(!live()||s.pending)return;
      if(s.recorder?.state==='recording'){s.pending=true;paint();release(s);return;}
      s.pending=true;paint();status.textContent='正在打开麦克风…';
      try{
        const stream=await navigator.mediaDevices.getUserMedia({audio:true});
        if(!live()){stream.getTracks().forEach(t=>t.stop());return;}
        s.stream=stream;
        const type=['audio/webm;codecs=opus','audio/mp4','audio/ogg;codecs=opus'].find(t=>MediaRecorder.isTypeSupported(t));
        const r=s.recorder=new MediaRecorder(stream,type?{mimeType:type}:undefined),chunks=[];
        let size=0,overflow=false;
        r.ondataavailable=e=>{if(current!==s)return;size+=e.data.size;
          if(size>maxBytes){overflow=true;release(s);}else if(e.data.size)chunks.push(e.data);};
        r.onerror=()=>{if(current===s){overflow=true;release(s);status.textContent='录音中断，请重新录制。';}};
        r.onstop=()=>{if(!live())return;
          release(s);s.recorder=null;s.pending=false;record.textContent='重新录音';
          selectBlob(!overflow&&chunks.length?new Blob(chunks,{type:r.mimeType||chunks[0].type}):null);
          status.textContent=overflow?'录音未保存，请重新录制较短的一段。':s.blob?'可以试听，确认后发送。':'未录到声音。';};
        r.start(500);s.pending=false;record.textContent='停止录音';status.textContent='正在录音';paint();
      }catch{if(live()){release(s);s.pending=false;paint();status.textContent='麦克风未能打开。可重新授权或选择录音文件。';}}
    };
    send.onclick=async()=>{
      if(!live()||s.pending||!s.blob||s.stream)return;
      if(!s.locked&&!canSend()){status.textContent='请等当前回复结束并恢复连接后发送。';return;}
      s.pending=true;paint();status.textContent='正在提交录音…';
      const body=new FormData();body.set('request_id',s.requestId);body.set('audio',s.blob,'recording');
      body.set('transcript',transcript.value.trim());body.set('timezone',Intl.DateTimeFormat().resolvedOptions().timeZone||'UTC');
      try{
        const response=await request('/app/sessions/'+encodeURIComponent(sid)+'/voice',{method:'POST',body});
        const data=await response.json();
        if(!live())return;
        if(!response.ok){
          let reason=data.error||data.detail;
          try{const detail=JSON.parse(reason);reason=detail.error||detail.detail||reason;}catch{}
          if(response.status===422&&reason==='voice_transcript_required'){
            s.locked=false;status.textContent='这段录音未能自动转写。请填写转写文字后发送。';return;
          }
          if(response.status===413||response.status===415){s.locked=false;status.textContent='请选择较短的 WebM、M4A、OGG 或 WAV 录音。';return;}
          if(reason==='voice_session_unavailable'){s.locked=true;status.textContent='原会话已不可用，录音未转发到其他会话。';return;}
          if(reason==='codex_generation_busy'){status.textContent='原会话正在生成回复，稍后可再试。';return;}
          throw Error('unconfirmed');
        }
        if(data.ok!==true||data.api_session!==sid||!Number.isSafeInteger(data.id)||data.id<=0||data.generation_id!=='codex-gen-'+data.id)throw Error('unconfirmed');
        close();await onSaved(sid);
      }catch{if(live()){s.locked=true;send.textContent='核对这次发送';status.textContent='送达尚未确认。可用同一录音核对。';}}
      finally{if(current===s){s.pending=false;paint();}}
    };
    q('.voice-close').onclick=close;
    dialog.addEventListener('cancel',e=>{e.preventDefault();close();});
    paint();dialog.showModal();
  }
  for(const event of ['pagehide','guiting:auth-change','guiting:page-change'])window.addEventListener(event,close);
  return {open,reconcile,close};
})();
