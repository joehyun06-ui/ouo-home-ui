/* Memory confirmation UX rehearsal only. Intentionally NO relay, fetch, write,
   storage, clipboard, provider calls, token, or real confirmation tickets.
   Only available by explicit localhost URL flag: ?memory_confirm_review=1 */
((root,factory)=>{
  const api=factory();
  if(typeof module==='object'&&module.exports)module.exports=api;
  else root.GuitingMemoryConfirmReview=api;
})(globalThis,()=>{
  'use strict';
  const TTL_MS=120000;
  const CONFIRM='确认演练';
  function isEnabled(location){
    const loc=location||(typeof window!=='undefined'?window.location:null);
    if(!loc)return false;
    const host=loc.hostname;
    if(host!=='localhost'&&host!=='127.0.0.1'&&host!=='::1'&&host!=='[::1]')return false;
    try{return new URLSearchParams(loc.search).get('memory_confirm_review')==='1';}
    catch{return false;}
  }
  function validateContent(value){
    return typeof value==='string'&&value.length>=1&&value.length<=1000&&
      value===value.trim()&&!!value.trim()&&!/[\u0000-\u0008\u000b\u000e-\u001f\u007f]/.test(value);
  }
  function mount(doc){
    const dialog=doc.getElementById('memory-confirm-review-dialog');
    if(!dialog)return null;
    const field=doc.getElementById('memory-confirm-review-content');
    const preview=doc.getElementById('memory-confirm-review-preview');
    const before=doc.getElementById('memory-confirm-review-compose');
    const after=doc.getElementById('memory-confirm-review-confirm');
    const feedback=doc.getElementById('memory-confirm-review-feedback');
    const targetName=doc.getElementById('memory-confirm-review-session');
    const proceed=doc.getElementById('memory-confirm-review-next');
    const final=doc.getElementById('memory-confirm-review-submit');
    const phrase=doc.getElementById('memory-confirm-review-phrase');
    const understood=doc.getElementById('memory-confirm-review-understood');
    const close=doc.getElementById('memory-confirm-review-close');
    const back=doc.getElementById('memory-confirm-review-back');
    let owner=null,expiry=0,original='',complete=false,returnFocus=null;
    function reset(){
      owner=null;expiry=0;original='';complete=false;field.value='';preview.textContent='';
      phrase.value='';understood.checked=false;feedback.textContent='';
      before.hidden=false;after.hidden=true;final.disabled=true;proceed.disabled=false;
    }
    function validOwner(){try{return !!owner&&typeof owner.isCurrent==='function'&&owner.isCurrent()===true;}catch{return false;}}
    function refreshFinal(){
      final.disabled=complete||!validOwner()||Date.now()>=expiry||
        field.value!==original||!understood.checked||phrase.value!==CONFIRM;
    }
    function open(session){
      if(!isEnabled()||dialog.open||!session||!session.id||!validSession(session))return;
      reset();owner=session;returnFocus=doc.activeElement;
      targetName.textContent='目标会话：'+(session.title||'当前会话');
      feedback.textContent='仅供本机交互评审。本页没有连接记忆写入接口。';
      dialog.showModal();field.focus();
    }
    function validSession(session){
      try{return session.isCurrent()===true;}catch{return false;}
    }
    function review(){
      if(!validOwner()){feedback.textContent='会话已变化：请关闭并重新打开。';return;}
      if(!validateContent(field.value)){feedback.textContent='请输入 1–1000 字、不含控制字符且首尾无空格的文字。';return;}
      original=field.value;expiry=Date.now()+TTL_MS;complete=false;
      preview.textContent=original; // NEVER innerHTML
      feedback.textContent='请核对以下文字；此操作是离线演练，不会保存。';
      before.hidden=true;after.hidden=false;phrase.value='';understood.checked=false;
      refreshFinal();phrase.focus();
    }
    function submit(){
      refreshFinal();
      if(final.disabled){feedback.textContent='确认条件不满足或已超过两分钟；没有保存任何内容。';return;}
      complete=true;final.disabled=true;understood.disabled=true;phrase.disabled=true;
      preview.textContent='';
      field.value='';original='';expiry=0;
      feedback.textContent='离线确认演练完成。没有向服务器发送请求，也没有保存记忆。';
    }
    proceed.addEventListener('click',review);
    final.addEventListener('click',submit);
    phrase.addEventListener('input',refreshFinal);
    understood.addEventListener('change',refreshFinal);
    back.addEventListener('click',()=>{
      if(complete)return;
      after.hidden=true;before.hidden=false;phrase.value='';understood.checked=false;
      preview.textContent='';expiry=0;original='';
      feedback.textContent='已返回编辑阶段，之前的确认失效。';field.focus();
    });
    close.addEventListener('click',()=>dialog.close());
    dialog.addEventListener('close',()=>{
      reset();understood.disabled=false;phrase.disabled=false;
      if(returnFocus?.isConnected)returnFocus.focus({preventScroll:true});
      returnFocus=null;
    });
    return Object.freeze({open});
  }
  let ui=null;
  function open(session){
    if(!isEnabled())return;
    if(!ui&&typeof document!=='undefined')ui=mount(document);
    ui?.open(session);
  }
  return Object.freeze({
    isEnabled,validateContent,open,
    reviewContract:Object.freeze({
      reviewPhrase:CONFIRM,
      previewTtlSeconds:TTL_MS/1000,
      previewMaxChars:1000,
      writesMemory:false,
      sendsMemoryContentToServer:false,
      generatesRealTicket:false,
    }),
  });
});
