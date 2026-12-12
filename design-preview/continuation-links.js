((root,factory)=>{const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else{root.GuitingContinuationLinks=api;api.mount();}})(globalThis,()=>{
  'use strict';
  const id=v=>typeof v==='string'&&v.length>0&&v.length<=128&&!/[\r\n\0]/.test(v);
  function normalize(value,sid,provider){
    if(value?.ok!==true||value.contract_version!==1||value.api_session!==sid||!['api','codex'].includes(provider)||typeof value.supported!=='boolean'||typeof value.partial!=='boolean'||!Array.isArray(value.relations)||value.relations.length>200||!value.supported&&(value.partial||value.relations.length))throw Error('links_invalid');
    const seen=new Set(),relations=value.relations.map(r=>{
      if(!r||!id(r.source_id)||!id(r.target_id)||r.source_id===r.target_id||![r.source_id,r.target_id].includes(sid)||r.provider!==provider||r.source_version_id!==null&&(!id(r.source_version_id)||r.source_version_id===r.target_id)||typeof r.created_at!=='string'||r.created_at.length>64||!Number.isFinite(Date.parse(r.created_at))||seen.has(r.target_id))throw Error('links_invalid');
      seen.add(r.target_id);return {source_id:r.source_id,source_version_id:r.source_version_id,target_id:r.target_id,provider:r.provider,created_at:r.created_at};
    });return {supported:value.supported,partial:value.partial,relations};
  }
  let target=null,serial=0,dialog,feedback,list,refresh,source,outcomeSerial=0,outcomeLink=null;
  const current=(owner,attempt)=>target===owner&&serial===attempt&&owner.isCurrent();
  const el=id=>document.getElementById(id);
  function resetOutcome(){++outcomeSerial;outcomeLink=null;el('continuation-outcome-panel').hidden=true;delete el('continuation-outcome-panel').dataset.stage;el('continuation-outcome-pair').textContent='';el('continuation-outcome-status').textContent='';el('continuation-outcome-values').replaceChildren();el('continuation-outcome-input').hidden=true;el('continuation-outcome-reply').hidden=true;}
  function clear(){++serial;target=null;list?.replaceChildren();if(feedback)feedback.textContent='';if(source)source.textContent='';resetOutcome();}
  const same=(a,b)=>a.source_id===b.source_id&&a.source_version_id===b.source_version_id&&a.target_id===b.target_id&&a.provider===b.provider&&a.created_at===b.created_at;
  async function inspectOutcome(link,receipt=null){
    const owner=target,attempt=serial;if(!owner?.readOutcome||!current(owner,attempt))return;
    resetOutcome();outcomeLink=link;const job=++outcomeSerial,live=()=>current(owner,attempt)&&job===outcomeSerial&&outcomeLink===link&&!document.hidden;
    const panel=el('continuation-outcome-panel'),status=el('continuation-outcome-status');panel.hidden=false;status.textContent='正在核对关系与已有接续回执…';
    el('continuation-outcome-pair').textContent=(owner.resolve(link.source_id)?.title||'来源窗口')+' → '+(owner.resolve(link.target_id)?.title||'后续窗口');
    try{
      const verify=async()=>{const value=normalize(await owner.read(),owner.id,owner.provider);if(!live())return false;if(!value.relations.some(r=>same(r,link))||![link.source_id,link.target_id].every(id=>owner.resolve(id)?.provider===link.provider))throw Error('outcome_relation_changed');return true;};
      if(!await verify())return;const value=await owner.readOutcome(link);if(!live())return;
      const result=window.GuitingContinuationOutcomes.normalize(value,link);if(!await verify()||!live())return;
      if(receipt){const message=receipt==='input'?result.inputId:result.replyId;if(!message||!owner.openOutcomeMessage)throw Error('outcome_message_unavailable');await owner.openOutcomeMessage(link,message);if(target===owner&&serial===attempt)dialog.close();return;}
      for(const [label,key]of [['新窗创建','creation'],['接续材料收件','delivery'],['首条回复','reply'],['重要记忆','memory']]){const dt=document.createElement('dt'),dd=document.createElement('dd');dt.textContent=label;dd.textContent=result[key];const stamp=document.createElement('small');stamp.className='continuation-outcome-time';const at=result.times[key],prefix=key==='creation'&&result.creationTimeSource==='relation'?'关系登记时间：':'回执时间：';if(at){const clock=document.createElement('time');clock.dateTime=at;clock.textContent=new Date(at).toLocaleString();stamp.append(prefix,clock);}else stamp.textContent=prefix+'不可用';dd.append(stamp);el('continuation-outcome-values').append(dt,dd);}
      const checked=document.createElement('time');checked.dateTime=result.checkedAt;checked.textContent=new Date(result.checkedAt).toLocaleString();status.replaceChildren('报告核对时间：',checked,'；仅代表本次读取的回执，历史保留范围外或缺少的阶段保持未确认。');panel.dataset.stage=result.stage;
      for(const [name,id]of [['input',result.inputId],['reply',result.replyId]]){const button=el('continuation-outcome-'+name);button.hidden=!id||!owner.openOutcomeMessage;button.onclick=()=>void inspectOutcome(link,name);}
      panel.scrollIntoView({block:'nearest'});
    }catch(error){if(live()){el('continuation-outcome-values').replaceChildren();el('continuation-outcome-input').hidden=true;el('continuation-outcome-reply').hidden=true;delete panel.dataset.stage;status.textContent='接续结果不可用，请刷新关系后重试；原消息与草稿保留，不会重发或再次建窗。';if(['401','403'].includes(error.message)){clear();dialog.close();}}}
  }
  async function load(){
    const owner=target;if(!owner?.isCurrent())return;resetOutcome();const attempt=++serial;list.replaceChildren();refresh.disabled=true;feedback.textContent='正在读取已确认的续窗关系…';
    try{
      const value=normalize(await owner.read(),owner.id,owner.provider);if(!current(owner,attempt))return;
      if(!value.supported){feedback.textContent='此连接尚未提供可核对的续窗关系。';return;}
      feedback.textContent=value.partial?'仅显示最近 200 条登记范围内的可访问关系。':value.relations.length?'关系只代表已确认创建；消息送达、回复与记忆保留仍需分别核对。':'尚无可核对的续窗关系；这里只显示当前可访问且已确认的登记。';
      for(const link of value.relations){
        const incoming=link.target_id===owner.id,other=incoming?link.source_id:link.target_id,row=owner.resolve(other),li=document.createElement('li'),title=document.createElement('p'),note=document.createElement('small'),button=document.createElement('button');
        title.textContent=(incoming?'来自：':'续至：')+(row?.title||'会话暂不可用');note.textContent=(link.provider==='codex'?'Codex':'API')+' · '+new Date(link.created_at).toLocaleString();
        button.type='button';button.textContent=incoming?'回到来源对话':'打开后续对话';button.disabled=!row||row.provider!==owner.provider;
        li.dataset.relatedId=other;li.append(title,note);if(incoming&&link.source_version_id===null){const missing=document.createElement('p');missing.textContent='来源版本已不可用，将打开来源对话当前版本。';li.append(missing);}li.append(button);list.append(li);
        const activate=async(operation)=>{
          if(!current(owner,attempt))return;resetOutcome();for(const b of list.querySelectorAll('button'))b.disabled=true;refresh.disabled=true;feedback.textContent='正在核对当前关系与会话归属…';
          try{
            const fresh=normalize(await owner.read(),owner.id,owner.provider);if(!current(owner,attempt))return;
            const live=fresh.relations.find(r=>r.source_id===link.source_id&&r.target_id===link.target_id&&r.source_version_id===link.source_version_id);
            if(!live)throw Error('links_changed');await operation(live);if(target===owner&&serial===attempt)dialog.close();
          }catch{if(current(owner,attempt)){list.replaceChildren();feedback.textContent='关系或会话暂不可用，草稿仍保留。请刷新后重新核对。';}}
          finally{if(target===owner&&serial===attempt)refresh.disabled=false;}
        };
        button.onclick=()=>activate(live=>owner.navigate(live,incoming));
        if(owner.readOutcome){const result=document.createElement('button');result.type='button';result.textContent='核对接续结果';result.disabled=button.disabled;result.onclick=()=>void inspectOutcome(link);li.append(result);}
        if(incoming&&owner.history){const preview=document.createElement('button');preview.type='button';preview.textContent='在本窗回看原文';preview.disabled=button.disabled||link.source_version_id===null;preview.onclick=()=>activate(owner.history);li.append(preview);}
      }
    }catch{if(current(owner,attempt)){list.replaceChildren();feedback.textContent='续窗关系暂不可用，请联网后重试。';}}
    finally{if(target===owner&&serial===attempt)refresh.disabled=false;}
  }
  function mount(){
    dialog=document.getElementById('continuation-links-dialog');feedback=document.getElementById('continuation-links-feedback');list=document.getElementById('continuation-links-list');refresh=document.getElementById('continuation-links-refresh');source=document.getElementById('continuation-links-source');
    refresh.onclick=()=>void load();dialog.addEventListener('close',clear);window.addEventListener('guiting:auth-change',e=>{if(!e.detail?.connected){clear();dialog.close();}});
    document.addEventListener('visibilitychange',()=>{if(document.hidden)resetOutcome();});
  }
  function open(owner){clear();if(!owner?.isCurrent())return;target=owner;document.getElementById('continuation-links-source').textContent=owner.title;dialog.showModal();void load();}
  function update(){if(!dialog?.open||!target)return;if(!target.isCurrent()){clear();dialog.close();return;}for(const li of list.children)if(!target.resolve(li.dataset.relatedId))li.remove();if(outcomeLink&&![outcomeLink.source_id,outcomeLink.target_id].every(id=>target.resolve(id)?.provider===outcomeLink.provider))resetOutcome();}
  return {normalize,mount,open,update};
});
