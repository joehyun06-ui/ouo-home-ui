/* Explicit, read-only source history. Never changes the composer's session. */
((root,factory)=>{const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else{root.GuitingContinuationHistory=api;api.mount();}})(globalThis,()=>{
  'use strict';
  const SIZE=100;
  function page(value,sid,since){
    const rows=value?.messages;
    if(!Number.isSafeInteger(since)||since<0||!Array.isArray(rows)||rows.length>SIZE+1)throw Error('history_invalid');
    let previous=since;
    for(const m of rows){const n=Number(m?.id);if(!(typeof m?.id==='number'||typeof m?.id==='string'&&/^[1-9]\d*$/.test(m.id))||!Number.isSafeInteger(n)||n<=previous||m?.meta?.api_session!==sid||!['human','ai'].includes(m.from)||typeof m.text!=='string')throw Error('history_invalid');previous=n;}
    return {rows:rows.slice(0,SIZE).map(m=>({id:Number(m.id),from:m.from,text:m.text,kind:typeof m.kind==='string'?m.kind:'',ts:typeof m.ts==='string'?m.ts:'',attachments:Array.isArray(m.meta?.attachments)?m.meta.attachments.length:0})),more:rows.length>SIZE};
  }
  function create({sourceId,isCurrent,verify,read,onChange=()=>{}}){
    const state={rows:[],index:0,busy:false,error:false,more:false,loaded:false};let cursors=[0],epoch=0,closed=false;
    const current=attempt=>!closed&&attempt===epoch&&isCurrent();
    async function load(index=state.index){
      if(closed||state.busy||!Number.isInteger(index)||index<0||index>=cursors.length)return;
      const attempt=++epoch,since=cursors[index];state.busy=true;state.error=false;onChange(state);
      try{
        await verify();if(!current(attempt))return;
        const next=page(await read(sourceId,since,SIZE+1),sourceId,since);if(!current(attempt))return;
        // Re-check the relationship and permissions after the body was read.
        await verify();if(!current(attempt))return;
        cursors=cursors.slice(0,index+1);if(next.more)cursors.push(next.rows.at(-1).id);
        Object.assign(state,{rows:next.rows,index,more:next.more,loaded:true});
      }catch{if(current(attempt)){cursors=[0];Object.assign(state,{rows:[],index:0,more:false,loaded:false,error:true});}}
      finally{if(current(attempt)){state.busy=false;onChange(state);}}
    }
    function close(){closed=true;++epoch;state.rows=[];state.busy=false;state.loaded=false;}
    return {state,load,close};
  }
  let owner=null,reader=null,panel,list,status,previous,next,retry,jump,heading;
  function clear(){reader?.close();reader=null;owner=null;if(panel)panel.hidden=true;list?.replaceChildren();if(status)status.textContent='';if(heading)heading.textContent='';}
  function draw(state){
    if(!owner?.isCurrent()){clear();return;}
    list.replaceChildren();
    for(const m of state.rows){
      const row=document.createElement('article'),label=document.createElement('p'),body=document.createElement('p');row.className='source-history-message';row.dataset.sourceMessageId=String(m.id);
      const stamp=new Date(m.ts);label.className='source-history-label';label.textContent=(m.from==='human'?'你':m.kind==='thinking'?'公开过程记录':'欧欧')+(Number.isFinite(stamp.getTime())?' · '+stamp.toLocaleString():'');
      body.className='source-history-text';body.textContent=m.text;row.append(label,body);if(m.attachments){const note=document.createElement('small');note.textContent=`包含 ${m.attachments} 个附件，可在来源版本查看。`;row.append(note);}list.append(row);
    }
    if(!state.busy)list.scrollTop=0;
    status.textContent=state.busy?'正在核对关系并读取来源原文…':state.error?'原文暂不可用，当前草稿和发送对象保持不变。请重试核对。':state.loaded?`第 ${state.index+1} 页 · ${state.rows.length} 条${state.more?' · 后面还有原文':' · 已读至当前末尾'}`:'';
    previous.disabled=state.busy||state.index===0;next.disabled=state.busy||!state.more;retry.disabled=state.busy;jump.disabled=state.busy;
    list.setAttribute('aria-busy',String(state.busy));
  }
  function mount(){
    panel=document.getElementById('continuation-history-panel');list=document.getElementById('continuation-history-messages');status=document.getElementById('continuation-history-status');heading=document.getElementById('continuation-history-source');
    previous=document.getElementById('continuation-history-previous');next=document.getElementById('continuation-history-next');retry=document.getElementById('continuation-history-retry');jump=document.getElementById('continuation-history-jump');
    previous.onclick=()=>void reader?.load(reader.state.index-1);next.onclick=()=>void reader?.load(reader.state.index+1);retry.onclick=()=>void reader?.load(0);
    panel.tabIndex=-1;document.getElementById('continuation-history-close').onclick=()=>{clear();document.getElementById('chat-more').focus({preventScroll:true});};jump.onclick=async()=>{const target=owner;if(!target)return;try{await target.jump();}catch{if(owner===target){clear();window.GuitingPreview.toast('来源暂不可用，当前草稿仍保留。');}}};
    window.addEventListener('guiting:auth-change',e=>{if(!e.detail?.connected)clear();});window.addEventListener('guiting:page-change',e=>{if(document.getElementById('app-shell').dataset.page!=='chat')clear();});
  }
  function open(value){clear();if(!value?.isCurrent())return;owner=value;panel.hidden=false;heading.textContent=value.title;reader=create({...value,onChange:draw});void reader.load(0);setTimeout(()=>{if(owner===value&&!panel.hidden){panel.scrollIntoView({block:'start'});panel.focus({preventScroll:true});}},0);}
  function update(){if(owner&&!owner.isCurrent())clear();}
  return {SIZE,page,create,mount,open,update,clear};
});
