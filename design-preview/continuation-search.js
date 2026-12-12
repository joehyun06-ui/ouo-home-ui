/* Explicit, bounded search of verified continuation originals. No chat writes. */
((root,factory)=>{const common=typeof module==='object'&&module.exports,api=factory(common?require('./continuation-history.js'):root.GuitingContinuationHistory);if(common)module.exports=api;else{root.GuitingContinuationSearch=api;api.mount();}})(globalThis,history=>{
  'use strict';
  const BATCH_PAGES=5,MAX_RESULTS=100,SNIPPET=300;
  const normalized=v=>v.normalize('NFKC').toLocaleLowerCase().replace(/\s+/g,' ').trim();
  function terms(query){if(typeof query!=='string'||[...query].length>160)throw Error('query_invalid');const value=normalized(query);if(!value)throw Error('query_invalid');return value.split(' ');}
  const matches=(text,words)=>{const value=normalized(text);return words.every(word=>value.includes(word));};
  function create(first,query,{isCurrent=()=>true,onChange=()=>{}}={}){
    const words=terms(query),state={results:[],busy:false,error:false,loaded:false,scanned:0,sources:0,boundary:'',more:true};
    let source=first,cursor=0,advance=false,epoch=0,closed=false,refs=[],seen=new Set(),depth=first.depth||1;
    const current=attempt=>!closed&&attempt===epoch&&isCurrent()&&first.isCurrent();
    const check=attempt=>{if(!current(attempt)||!source.isCurrent())throw Error('search_changed');};
    const wipe=()=>{state.results=[];refs=[];};
    async function verify(owner,attempt){await owner.verify(()=>current(attempt)&&owner.isCurrent());if(!current(attempt)||!owner.isCurrent())throw Error('search_changed');}
    async function next(){
      if(closed||state.busy||!state.more||state.error)return;
      const attempt=++epoch;state.busy=true;onChange(state);const rows=[...state.results],pending=[...refs];let count=0,scanned=state.scanned,sources=state.sources,boundary='';
      try{
        while(count<BATCH_PAGES){
          check(attempt);
          if(advance){
            if(depth>=history.MAX_SOURCES){boundary='limit';break;}
            if(!source.earlier){boundary='unsupported';break;}
            const result=await source.earlier(()=>current(attempt));check(attempt);
            if(result?.status!=='added'){
              if(!['end','missing_version','limit'].includes(result?.status))throw Error('search_scope_invalid');
              boundary=result.status;break;
            }
            if(!result.owner||typeof result.owner.sourceId!=='string'||seen.has(result.owner.sourceId)||result.owner.depth!==undefined&&result.owner.depth!==depth+1)throw Error('search_scope_invalid');
            source=result.owner;depth++;cursor=0;advance=false;check(attempt);
          }
          if(!seen.has(source.sourceId)){seen.add(source.sourceId);sources++;}
          await verify(source,attempt);
          const page=history.page(await source.read(source.sourceId,cursor,history.SIZE+1),source.sourceId,cursor);check(attempt);await verify(source,attempt);
          const start=cursor;count++;scanned+=page.rows.length;
          for(const row of page.rows){
            if(row.kind==='thinking'||!matches(row.text,words))continue;
            if(rows.length===MAX_RESULTS){boundary='results';break;}
            const points=[...row.text];rows.push({sourceId:source.sourceId,messageId:row.id,title:source.title,depth,from:row.from,ts:row.ts,snippet:points.slice(0,SNIPPET).join(''),truncated:points.length>SNIPPET,attachments:row.attachments});
            pending.push({owner:source,cursor:start,messageId:row.id});
            if(rows.length===MAX_RESULTS){boundary='results';break;}
          }
          cursor=page.rows.at(-1)?.id||cursor;advance=!page.more;
          if(boundary)break;
        }
        check(attempt);Object.assign(state,{results:rows,loaded:true,scanned,sources,boundary,more:!boundary});refs=pending;
      }catch{if(current(attempt)){wipe();Object.assign(state,{error:true,more:false,boundary:'unavailable'});}}
      finally{if(current(attempt)){state.busy=false;onChange(state);}}
    }
    async function inspect(index){
      if(closed||state.busy||state.error||!Number.isInteger(index)||!refs[index])return null;
      const attempt=++epoch,ref=refs[index];state.busy=true;onChange(state);
      try{
        await verify(ref.owner,attempt);
        const page=history.page(await ref.owner.read(ref.owner.sourceId,ref.cursor,history.SIZE+1),ref.owner.sourceId,ref.cursor);
        await verify(ref.owner,attempt);
        const row=page.rows.find(r=>r.id===ref.messageId);
        if(!row||row.kind==='thinking'||!matches(row.text,words))throw Error('search_result_changed');
        return {row,title:ref.owner.title,sourceId:ref.owner.sourceId};
      }catch{if(current(attempt)){wipe();Object.assign(state,{error:true,more:false,boundary:'unavailable'});}return null;}
      finally{if(current(attempt)){state.busy=false;onChange(state);}}
    }
    function valid(){return !closed&&isCurrent()&&first.isCurrent()&&refs.every(ref=>ref.owner.isCurrent());}
    function close(){closed=true;++epoch;wipe();state.busy=false;}
    return {state,next,inspect,close,valid};
  }
  let dialog,input,form,list,status,more,body,bodyTitle,back,target=null,reader=null,serial=0,focus=null;
  function reset(){++serial;reader?.close();reader=null;target=null;list?.replaceChildren();if(body)body.textContent='';if(bodyTitle)bodyTitle.textContent='';if(status)status.textContent='';if(input)input.value='';}
  function clear(){reset();if(dialog?.open)dialog.close();}
  const labels={end:'已查至各来源当前可访问的末尾；不是创建时的冻结快照',missing_version:'更早原版本不可用，未越过缺口查找',limit:'已达 16 级来源范围，更早部分未查',results:'已达 100 条结果上限，请细化关键词',unsupported:'更早来源未提供，范围未确认'};
  function draw(state){
    if(!target?.isCurrent()){clear();return;}
    list.replaceChildren();body.textContent='';bodyTitle.textContent='';back.hidden=true;
    for(const [i,r]of state.results.entries()){
      const li=document.createElement('li'),label=document.createElement('p'),text=document.createElement('p'),button=document.createElement('button');
      label.textContent=r.title+' · 消息 #'+r.messageId;text.textContent=r.snippet+(r.truncated?'…':'');text.className='source-search-snippet';button.type='button';button.textContent='核对这条原文';button.disabled=state.busy;button.dataset.resultIndex=String(i);button.onclick=()=>void inspect(i);li.append(label,text,button);list.append(li);
    }
    status.textContent=state.error?'来源或原文暂不可用，已撤下结果。请重新查找；当前草稿和发送对象仍保留。':state.busy?'正在核对来源和查找原文…':state.loaded?'找到 '+state.results.length+' 条 · 已核对 '+state.sources+' 级来源、'+state.scanned+' 条记录 · '+(state.more?'尚未查完，可继续查找':labels[state.boundary]):'仅查找本级及更早的已确认原版本。每次最多 500 条，结果最多 100 条；不搜索当前窗或其他分支。';
    input.disabled=state.busy;form.querySelector('button').disabled=state.busy;more.hidden=!state.loaded||!state.more;more.disabled=state.busy;list.hidden=false;
  }
  async function inspect(index){
    const owner=target,job=reader,attempt=serial;if(!owner||!job)return;const value=await job.inspect(index);
    if(target!==owner||reader!==job||attempt!==serial||!owner.isCurrent()||!value)return;
    list.hidden=true;bodyTitle.textContent=value.title+' · 消息 #'+value.row.id+' · 当前可访问原文';body.textContent=value.row.text+(value.row.attachments?'\n\n包含 '+value.row.attachments+' 个附件，可在来源版本查看。':'');back.hidden=false;
  }
  function open(owner){
    clear();if(!owner?.isCurrent())return;target=owner;focus=document.activeElement;dialog.showModal();draw({results:[],busy:false,loaded:false});input.focus();
  }
  function mount(){
    const $=id=>document.getElementById(id);dialog=$('continuation-search-dialog');input=$('continuation-search-input');form=$('continuation-search-form');list=$('continuation-search-results');status=$('continuation-search-status');more=$('continuation-search-more');body=$('continuation-search-body');bodyTitle=$('continuation-search-body-title');back=$('continuation-search-back');
    form.onsubmit=event=>{event.preventDefault();if(!target?.isCurrent()||reader?.state.busy)return;reader?.close();reader=null;++serial;body.textContent='';bodyTitle.textContent='';list.replaceChildren();draw({results:[],busy:false,loaded:false});try{const owner=target;reader=create(owner,input.value,{isCurrent:()=>target===owner&&dialog.open,onChange:draw});void reader.next();}catch{status.textContent='请输入 1～160 个字符的关键词。';}};
    more.onclick=()=>void reader?.next();back.onclick=()=>{if(reader)draw(reader.state);};
    $('continuation-search-close').onclick=()=>dialog.close();dialog.addEventListener('close',()=>{if(dialog.open)return;reset();if(focus?.isConnected)focus.focus({preventScroll:true});});
    window.addEventListener('guiting:auth-change',e=>{if(!e.detail?.connected)clear();});window.addEventListener('guiting:page-change',()=>{if($('app-shell').dataset.page!=='chat')clear();});
  }
  function update(){if(target&&(!target.isCurrent()||reader&&!reader.valid()))clear();}
  return {BATCH_PAGES,MAX_RESULTS,terms,create,mount,open,update,clear};
});
