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
  let target=null,serial=0,dialog,feedback,list,refresh,source;
  const current=(owner,attempt)=>target===owner&&serial===attempt&&owner.isCurrent();
  function clear(){++serial;target=null;list?.replaceChildren();if(feedback)feedback.textContent='';if(source)source.textContent='';}
  async function load(){
    const owner=target;if(!owner?.isCurrent())return;const attempt=++serial;list.replaceChildren();refresh.disabled=true;feedback.textContent='正在读取已确认的续窗关系…';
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
          if(!current(owner,attempt))return;for(const b of list.querySelectorAll('button'))b.disabled=true;refresh.disabled=true;feedback.textContent='正在核对当前关系与会话归属…';
          try{
            const fresh=normalize(await owner.read(),owner.id,owner.provider);if(!current(owner,attempt))return;
            const live=fresh.relations.find(r=>r.source_id===link.source_id&&r.target_id===link.target_id&&r.source_version_id===link.source_version_id);
            if(!live)throw Error('links_changed');await operation(live);if(target===owner&&serial===attempt)dialog.close();
          }catch{if(current(owner,attempt)){list.replaceChildren();feedback.textContent='关系或会话暂不可用，草稿仍保留。请刷新后重新核对。';}}
          finally{if(target===owner&&serial===attempt)refresh.disabled=false;}
        };
        button.onclick=()=>activate(live=>owner.navigate(live,incoming));
        if(incoming&&owner.history){const preview=document.createElement('button');preview.type='button';preview.textContent='在本窗回看原文';preview.disabled=button.disabled||link.source_version_id===null;preview.onclick=()=>activate(owner.history);li.append(preview);}
      }
    }catch{if(current(owner,attempt)){list.replaceChildren();feedback.textContent='续窗关系暂不可用，请联网后重试。';}}
    finally{if(target===owner&&serial===attempt)refresh.disabled=false;}
  }
  function mount(){
    dialog=document.getElementById('continuation-links-dialog');feedback=document.getElementById('continuation-links-feedback');list=document.getElementById('continuation-links-list');refresh=document.getElementById('continuation-links-refresh');source=document.getElementById('continuation-links-source');
    refresh.onclick=()=>void load();dialog.addEventListener('close',clear);window.addEventListener('guiting:auth-change',e=>{if(!e.detail?.connected){clear();dialog.close();}});
  }
  function open(owner){clear();if(!owner?.isCurrent())return;target=owner;document.getElementById('continuation-links-source').textContent=owner.title;dialog.showModal();void load();}
  function update(){if(!dialog?.open||!target)return;if(!target.isCurrent()){clear();dialog.close();return;}for(const li of list.children)if(!target.resolve(li.dataset.relatedId))li.remove();}
  return {normalize,mount,open,update};
});
