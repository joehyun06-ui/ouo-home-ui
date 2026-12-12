/* Read-only memory evidence panel for the existing relay session.
   No OpenAI key, no local persistence, no mutation or automatic retry. */
((root,factory)=>{
  const api=factory();
  if(typeof module==='object'&&module.exports)module.exports=api;
  else root.GuitingMemoryEvidence=api;
})(globalThis,()=> {
  'use strict';
  const allowed=new Set(['found','conflict_abstain','not_found','ambiguous_or_unsupported_question']);
  const isoDate=/^\d{4}-\d{2}-\d{2}$/;
  const safeText=(value,max)=>typeof value==='string'&&value.length<=max;
  function normalize(payload,sessionId){
    if(!payload||payload.schema!=='guitting-memory-retrieval-ui-v1'||payload.mode!=='server_readonly'||
       payload.ready_for_live_frontend!==true||payload.api_session!==sessionId||
       !Array.isArray(payload.views)||payload.views.length>50)throw Error('unverified_memory_contract');
    return payload.views.map((view)=>{
      if(!view||!allowed.has(view.retrieval_status)||!safeText(view.answer,4000)||
         !safeText(view.case,120)||!safeText(view.as_of,10)||!isoDate.test(view.as_of)||
         (!Number.isFinite(Date.parse(view.as_of+'T00:00:00Z'))||new Date(view.as_of+'T00:00:00Z').toISOString().slice(0,10)!==view.as_of)||
         !Array.isArray(view.source_ids)||view.source_ids.length>20||
         !view.source_ids.every(id=>safeText(id,160)&&id.length>0)||
         (view.retrieval_status==='found'&&view.source_ids.length===0)||
         (view.retrieval_status==='not_found'&&view.source_ids.length!==0))
        throw Error('invalid_memory_result');
      return Object.freeze({case:view.case,status:view.retrieval_status,
        answer:view.retrieval_status==='found'?view.answer:'证据不足，暂不作答',
        asOf:view.as_of,sources:Object.freeze([...view.source_ids])});
    });
  }
  function mount(doc){
    const dialog=doc.getElementById('memory-evidence-dialog');
    if(!dialog)return;
    const title=doc.getElementById('memory-evidence-session'),
      note=doc.getElementById('memory-evidence-feedback'),
      list=doc.getElementById('memory-evidence-list'),
      refreshButton=doc.getElementById('memory-evidence-refresh'),
      closeButton=doc.getElementById('memory-evidence-close');
    let target=null,serial=0,busy=false,returnFocus=null;
    const feedback=(message)=>{note.textContent=message;};
    const clear=()=>list.replaceChildren();
    const make=(tag,className,value)=>{
      const el=doc.createElement(tag);if(className)el.className=className;
      el.textContent=value;return el;
    };
    function render(rows){
      clear();
      if(!rows.length){feedback('当前会话没有符合来源及会话绑定要求的可展示记录；不代表记忆库为空。');return;}
      const labels={found:'已找到',conflict_abstain:'来源冲突 · 暂不作答',
        not_found:'未找到',ambiguous_or_unsupported_question:'问题不明确 · 暂不作答'};
      for(const row of rows){
        const item=make('li','memory-evidence-item','');
        item.append(make('strong','memory-evidence-status',labels[row.status]),
          make('p','memory-evidence-answer',row.answer),
          make('p','memory-evidence-date','证据最后确认：'+row.asOf));
        const sources=make('p','memory-evidence-sources',row.sources.length?
          '来源 ID：'+row.sources.join('、'):'来源：未提供');
        item.append(sources);
        list.append(item);
      }
      feedback('只读服务端结果；来源 ID 为服务端声明，未在浏览器端独立验证。');
    }
    async function refresh(){
      if(!dialog.open||!target||busy)return;
      const owner=target,attempt=++serial;
      if(!owner.isCurrent()){clear();feedback('登录或会话已变化，请关闭后重新打开。');return;}
      busy=true;refreshButton.disabled=true;clear();feedback('正在读取本会话记忆证据…');
      try {
        const result=await owner.request('/app/sessions/'+encodeURIComponent(owner.id)+'/memory/evidence');
        if(attempt!==serial||owner!==target||!dialog.open||!owner.isCurrent())return;
        const rows=normalize(result,owner.id);render(rows);
      }catch(error){
        if(attempt!==serial||owner!==target||!dialog.open)return;
        clear();
        feedback(String(error?.message)==='404'||String(error?.message)==='501'?
          '后端尚未提供会话记忆证据接口；当前不会显示模拟记忆。':
          '暂时无法验证记忆证据，请核对连接与服务端契约。');
      }finally{
        if(attempt===serial){busy=false;refreshButton.disabled=false;}
      }
    }
    function open(next){
      if(dialog.open||!next?.isCurrent())return;
      target=next;returnFocus=doc.activeElement;title.textContent=next.title||'当前会话';
      clear();feedback('');dialog.showModal();void refresh();
    }
    closeButton.addEventListener('click',()=>dialog.close());
    dialog.addEventListener('close',()=>{
      ++serial;target=null;busy=false;refreshButton.disabled=false;clear();feedback('');
      if(returnFocus?.isConnected)returnFocus.focus({preventScroll:true});
    });
    refreshButton.addEventListener('click',()=>void refresh());
    return {open};
  }
  let ui=null;
  return Object.freeze({normalize,mount,open(next){if(!ui&&typeof document!=='undefined')ui=mount(document);ui?.open(next);}});
});
