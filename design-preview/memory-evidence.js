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
    const heading=doc.getElementById('memory-evidence-title'),
      deep=doc.getElementById('memory-open-deep'),
      picker=doc.getElementById('memory-space-picker'),
      select=doc.getElementById('memory-space-session');
    let choices=null,target=null,serial=0,busy=false,returnFocus=null;
    const feedback=(message)=>{note.textContent=message;};
    const clear=()=>list.replaceChildren();
    const make=(tag,className,value)=>{
      const el=doc.createElement(tag);if(className)el.className=className;
      el.textContent=value;return el;
    };
    function renderSpace(rows){
      const confirmed=rows.filter(row=>row.status==='found'&&row.answer.trim())
        .sort((a,b)=>b.asOf.localeCompare(a.asOf));
      if(!confirmed.length){
        feedback(rows.length?'这段对话里还没有能确认的记忆。':'这段对话暂时没有可展示的记忆。');
      }else{
        feedback('按最后确认日期排列 · 仅供回看');
      }
      for(const row of confirmed){
        const item=make('li','memory-evidence-item','');
        const details=make('details','memory-space-detail','');
        details.append(make('summary','','查看来源（'+row.sources.length+'）'),
          make('p','memory-evidence-sources','服务端提供的来源编号：'+row.sources.join('、')));
        item.append(make('p','memory-evidence-date','最后确认 · '+row.asOf),
          make('p','memory-evidence-answer',row.answer),details);
        // Only an explicit action can open a separate local copy editor.
        const owner=target;
        if(owner.offerKeepsake){
          const keep=make('button','keep-from-memory','深度收藏');
          keep.type='button';keep.setAttribute('aria-haspopup','dialog');
          keep.onclick=()=>{if(dialog.open&&owner===target&&owner.isCurrent())owner.offerKeepsake(row);};
          item.append(keep);
        }
        list.append(item);
      }
      const pending=rows.length-confirmed.length;
      if(pending){
        const item=make('li','memory-space-note','');
        const reasons={conflict_abstain:'来源有分歧',not_found:'没有找到来源',
          ambiguous_or_unsupported_question:'问题还不够明确或暂不支持',found:'没有可展示的文字'};
        const detail=make('details','memory-space-detail','');
        detail.append(make('summary','','还有 '+pending+' 条未展示'));
        for(const row of rows){
          if(!confirmed.includes(row))detail.append(make('p','',row.asOf+' · '+reasons[row.status]));
        }
        item.append(detail);
        list.append(item);
      }
    }
    function render(rows){
      clear();
      if(choices){renderSpace(rows);return;}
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
      if(!owner.isCurrent()){dismiss();return;}
      busy=true;refreshButton.disabled=true;clear();feedback(choices?'正在读取这段对话的记忆…':'正在读取本会话记忆证据…');
      try {
        const result=await owner.request('/app/sessions/'+encodeURIComponent(owner.id)+'/memory/evidence');
        if(attempt!==serial||owner!==target||!dialog.open)return;
        if(!owner.isCurrent()){dismiss();return;}
        const rows=normalize(result,owner.id);render(rows);
      }catch(error){
        if(attempt!==serial||owner!==target||!dialog.open)return;
        if(!owner.isCurrent()){dismiss();return;}
        clear();
        const status=String(error?.message);
        if(status==='401'||status==='403')feedback('当前账号无法读取这段对话的记忆。');
        else if(status==='404'||status==='501')feedback('服务端尚未提供这段对话的记忆。');
        else if(doc.defaultView.navigator.onLine===false)feedback('当前离线，联网后可点「刷新」。');
        else feedback('暂时无法核实这段对话的记忆，请稍后刷新。');
      }finally{
        if(attempt===serial){busy=false;refreshButton.disabled=false;}
      }
    }
    function choose(next){
      ++serial;
      busy=false;
      target=next;
      dialog.scrollTop=0;
      void refresh();
    }
    function open(next,sessions=null){
      if(dialog.open||(!next&&!sessions?.length)||(next&&!next.isCurrent()))return false;
      reset();
      choices=sessions;
      returnFocus=doc.activeElement;
      heading.textContent=choices?'记忆':'会话记忆证据';
      closeButton.setAttribute('aria-label',choices?'关闭记忆':'关闭记忆证据');
      dialog.toggleAttribute('data-memory-space',!!choices);
      if(picker)picker.hidden=!choices;
      if(deep)deep.hidden=!choices;
      title.hidden=!!choices;
      title.textContent=choices?'':next.title||'当前会话';
      if(choices){
        select.replaceChildren(...choices.map((entry,index)=>{
          const option=make('option','',entry.title||'未命名对话');
          option.value=String(index);
          option.selected=entry===next;
          return option;
        }));
      }
      if(!next){
        // A legacy or restricted chat must never silently read a different session.
        const prompt=make('option','','请选择对话');
        prompt.disabled=true;prompt.selected=true;prompt.value='';
        select.prepend(prompt);select.value='';
        refreshButton.disabled=true;
        feedback('请选择一段对话，查看其中的记忆。');
      }
      dialog.showModal();
      if(next)choose(next);
      return true;
    }
    deep?.addEventListener('click',()=>{
      if(dialog.open&&choices&&(!target||target.isCurrent())&&!window.GuitingPrivacy.locked)
        window.GuitingKeepsakes.open('deep',null,null,target?.id||'');
    });
    select?.addEventListener('change',()=>{
      const next=select.value===''?null:choices?.[Number(select.value)];
      if(!dialog.open||!next?.isCurrent()){dismiss();return;}
      choose(next);
    });
    function reset(){
      ++serial;target=null;choices=null;busy=false;refreshButton.disabled=false;
      title.textContent='';select?.replaceChildren();clear();feedback('');
    }
    function dismiss(){
      if(dialog.open)dialog.close();
      reset();
    }
    function reconcile(sessions){
      if(target&&!target.isCurrent()){dismiss();return;}
      if(!choices)return;
      const available=new Set(sessions.filter(s=>s.provider!=='invalid').map(s=>s.id));
      if(choices.some(entry=>!available.has(entry.id)))dismiss();
    }
    for(const event of ['guiting:auth-change','pagehide'])doc.defaultView.addEventListener(event,dismiss);
    closeButton.addEventListener('click',dismiss);
    dialog.addEventListener('close',()=>{
      if(dialog.open)return;
      reset();
      if(returnFocus?.isConnected)returnFocus.focus({preventScroll:true});
      returnFocus=null;
    });
    refreshButton.addEventListener('click',()=>void refresh());
    return {open,reconcile};
  }
  let ui=null;
  return Object.freeze({normalize,mount,open(next,sessions){
    if(!ui&&typeof document!=='undefined')ui=mount(document);
    return ui?.open(next,sessions);
  },reconcile(sessions){ui?.reconcile(sessions);}});
});
