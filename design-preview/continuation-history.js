/* Explicit, read-only source history. Never changes the composer's session. */
((root,factory)=>{const common=typeof module==='object'&&module.exports,api=factory(common?require('./continuation-links.js').normalize:root.GuitingContinuationLinks.normalize);if(common)module.exports=api;else{root.GuitingContinuationHistory=api;api.mount();}})(globalThis,normalize=>{
  'use strict';
  const SIZE=100;
  const MAX_SOURCES=16;
  const same=(a,b)=>['source_id','source_version_id','target_id','provider','created_at'].every(k=>a[k]===b[k]);
  function edges(path,{targetId,provider}){
    if(!Array.isArray(path)||!path.length||path.length>MAX_SOURCES)throw Error('lineage_invalid');
    let target=targetId;const seen=new Set([targetId]);
    for(const edge of path){normalize({ok:true,contract_version:1,api_session:target,supported:true,partial:false,relations:[edge]},target,provider);
      if(edge.target_id!==target||!edge.source_version_id||seen.has(edge.source_id))throw Error('lineage_invalid');seen.add(edge.source_id);target=edge.source_id;}
  }
  async function verifyPath(path,options){
    edges(path,options);const {provider,readRelations,versionVisible,isCurrent}=options;
    const check=()=>{if(!isCurrent()||path.some(e=>!versionVisible(e)))throw Error('lineage_changed');};check();
    for(const edge of path){const fresh=normalize(await readRelations(edge.target_id),edge.target_id,provider);check();if(!fresh.supported||!fresh.relations.some(r=>same(r,edge)))throw Error('lineage_changed');}check();
  }
  async function extendPath(path,options){
    await verifyPath(path,options);if(path.length===MAX_SOURCES)return {status:'limit'};
    const target=path.at(-1).source_id,fresh=normalize(await options.readRelations(target),target,options.provider);
    if(!options.isCurrent()||!fresh.supported)throw Error('lineage_unavailable');
    const incoming=fresh.relations.find(r=>r.target_id===target);
    if(!incoming&&fresh.partial)throw Error('lineage_scope_unavailable');
    if(!incoming||incoming.source_version_id===null){await verifyPath(path,options);return {status:incoming?'missing_version':'end'};}
    const next=[...path.map(edge=>({...edge})),{...incoming}];await verifyPath(next,options);return {status:'added',path:next};
  }
  function page(value,sid,since){
    const rows=value?.messages;
    if(!Number.isSafeInteger(since)||since<0||!Array.isArray(rows)||rows.length>SIZE+1)throw Error('history_invalid');
    let previous=since;
    for(const m of rows){const n=Number(m?.id);if(!(typeof m?.id==='number'||typeof m?.id==='string'&&/^[1-9]\d*$/.test(m.id))||!Number.isSafeInteger(n)||n<=previous||m?.meta?.api_session!==sid||!['human','ai'].includes(m.from)||typeof m.text!=='string')throw Error('history_invalid');previous=n;}
    return {rows:rows.slice(0,SIZE).map(m=>({id:Number(m.id),from:m.from,text:m.text,kind:typeof m.kind==='string'?m.kind:'',ts:typeof m.ts==='string'?m.ts:'',attachments:Array.isArray(m.meta?.attachments)?m.meta.attachments.length:0})),more:rows.length>SIZE};
  }
  function create({sourceId,isCurrent,verify,read,onChange=()=>{},continuous=false}){
    const state={rows:[],index:0,firstIndex:0,busy:false,error:false,more:false,loaded:false};let cursors=[0],epoch=0,closed=false,pages=new Map();
    const current=attempt=>!closed&&attempt===epoch&&isCurrent();
    async function load(index=state.index){
      if(closed||state.busy||!Number.isInteger(index)||index<0||index>=cursors.length)return;
      const attempt=++epoch,since=cursors[index];state.busy=true;state.error=false;onChange(state);
      try{
        await verify(()=>current(attempt));if(!current(attempt))return;
        const next=page(await read(sourceId,since,SIZE+1),sourceId,since);if(!current(attempt))return;
        // Re-check the relationship and permissions after the body was read.
        await verify(()=>current(attempt));if(!current(attempt))return;
        cursors=cursors.slice(0,index+1);if(next.more)cursors.push(next.rows.at(-1).id);
        if(!continuous||index<=state.index)pages.clear();pages.set(index,next.rows);for(const key of pages.keys())if(key<index-4||key>index)pages.delete(key);
        const visible=[...pages.keys()].sort((a,b)=>a-b);Object.assign(state,{rows:visible.flatMap(key=>pages.get(key)),index,firstIndex:visible[0],more:next.more,loaded:true});
      }catch{if(current(attempt)){pages.clear();cursors=[0];Object.assign(state,{rows:[],index:0,firstIndex:0,more:false,loaded:false,error:true});}}
      finally{if(current(attempt)){state.busy=false;onChange(state);}}
    }
    function close(){closed=true;++epoch;pages.clear();state.rows=[];state.busy=false;state.loaded=false;}
    return {state,load,close};
  }
  let owner=null,reader=null,panel,list,status,previous,next,retry,jump,heading,earlier,nearer,navigating=false,boundary='',continuous=false,drawnIndex=-1;
  function clear(){drawnIndex=-1;globalThis.GuitingContinuationSearch?.clear();reader?.close();reader=null;owner=null;navigating=false;boundary='';if(panel)panel.hidden=true;list?.replaceChildren();if(status)status.textContent='';if(heading)heading.textContent='';}
  function draw(state){
    if(!owner?.isCurrent()){clear();return;}
    // Measure at completion, so scrolling while the request is in flight wins.
    const scroller=continuous?document.getElementById('message-scroll'):list;
    let anchor=null;
    if(continuous&&!state.busy&&state.loaded&&!state.error&&state.index>drawnIndex&&drawnIndex>=0){
      const retained=new Set(state.rows.map(m=>String(m.id))),bounds=scroller.getBoundingClientRect();
      const candidates=[...list.children].filter(row=>retained.has(row.dataset.sourceMessageId));
      const row=candidates.find(row=>{const box=row.getBoundingClientRect();return box.bottom>bounds.top&&box.top<bounds.bottom;})||candidates.at(-1);
      if(row)anchor={id:row.dataset.sourceMessageId,top:row.getBoundingClientRect().top};
    }
    if(!state.busy){list.replaceChildren();
    for(const m of state.rows){
      const row=document.createElement('article'),label=document.createElement('p'),body=document.createElement('p');row.className='source-history-message';row.dataset.sourceMessageId=String(m.id);
      const stamp=new Date(m.ts);label.className='source-history-label';label.textContent=(m.from==='human'?'你':m.kind==='thinking'?'公开过程记录':'欧欧')+(Number.isFinite(stamp.getTime())?' · '+stamp.toLocaleString():'');
      body.className='source-history-text';body.textContent=m.text;row.append(label,body);if(m.attachments){const note=document.createElement('small');note.textContent=`包含 ${m.attachments} 个附件，可在来源版本查看。`;row.append(note);}list.append(row);
    }
    }
    if(!state.busy){drawnIndex=state.loaded?state.index:-1;if(!continuous)list.scrollTop=0;}
    status.textContent=navigating?'正在核对来源链路…':state.busy?'正在核对关系并读取来源原文…':state.error?'原文暂不可用，当前草稿和发送对象保持不变。请重试核对。':state.loaded?`第 ${state.index+1} 页 · ${state.rows.length} 条${state.more?' · 后面还有原文':' · 已读至当前末尾'}${boundary?' · '+boundary:''}`:'';
    const busy=state.busy||navigating;previous.disabled=busy||state.index===0;next.disabled=busy||!state.more;retry.disabled=busy;jump.disabled=busy;
    if(continuous&&state.loaded&&!state.busy&&!state.error)status.textContent=`连续阅读 · 第 ${state.firstIndex+1}～${state.index+1} 页 · ${state.rows.length} 条${state.more?' · 后面还有原文':' · 已读至当前末尾'}${state.firstIndex?' · 更早页已收起，可查看上一段':''}${boundary?' · '+boundary:''}`;
    if(continuous)previous.disabled=busy||state.firstIndex===0;
    next.textContent=continuous?'继续展开原文':'下一页原文';previous.textContent=continuous?'查看上一段原文':'上一页原文';
    earlier.hidden=!owner.earlier;nearer.hidden=!owner.nearer;earlier.disabled=busy||!!boundary;nearer.disabled=busy;
    list.setAttribute('aria-busy',String(busy));
    if(anchor){const row=[...list.children].find(row=>row.dataset.sourceMessageId===anchor.id);if(row)scroller.scrollTop+=row.getBoundingClientRect().top-anchor.top;}

  }
  async function move(kind){
    const target=owner;if(!target||reader.state.busy||navigating)return;navigating=true;draw(reader.state);
    try{const result=await target[kind](()=>owner===target&&target.isCurrent());if(owner!==target||!target.isCurrent())return;
      if(result?.owner)open(result.owner,{continuous});else{boundary=({end:'没有更多可核对的来源',missing_version:'更早来源版本不可用，未继续回看',limit:`已达本次 ${MAX_SOURCES} 级范围，更早来源未核对`})[result?.status];if(!boundary)throw Error('lineage_invalid');}
    }catch{if(owner===target){clear();window.GuitingPreview.toast('来源链路暂不可用，请从续窗关系重新核对；当前草稿仍保留。');}}
    finally{if(owner===target){navigating=false;draw(reader.state);}}
  }
  function mount(){
    panel=document.getElementById('continuation-history-panel');list=document.getElementById('continuation-history-messages');status=document.getElementById('continuation-history-status');heading=document.getElementById('continuation-history-source');
    previous=document.getElementById('continuation-history-previous');next=document.getElementById('continuation-history-next');retry=document.getElementById('continuation-history-retry');jump=document.getElementById('continuation-history-jump');
    earlier=document.getElementById('continuation-history-earlier');nearer=document.getElementById('continuation-history-nearer');earlier.onclick=()=>void move('earlier');nearer.onclick=()=>void move('nearer');
    document.getElementById('continuation-history-search').onclick=()=>{if(owner&&!reader.state.busy&&!navigating)globalThis.GuitingContinuationSearch?.open(owner);};
    previous.onclick=()=>void reader?.load(continuous?reader.state.firstIndex-1:reader.state.index-1);next.onclick=()=>void reader?.load(reader.state.index+1);retry.onclick=()=>{boundary='';void reader?.load(0);};
    panel.tabIndex=-1;document.getElementById('continuation-history-close').onclick=async()=>{if(continuous&&owner?.stopReading){try{await owner.stopReading();}catch{window.GuitingPreview.toast('阅读选择未保存，请稍后再试。');return;}}clear();document.getElementById('chat-more').focus({preventScroll:true});};jump.onclick=async()=>{const target=owner;if(!target)return;try{await target.jump(()=>owner===target&&target.isCurrent());}catch{if(owner===target){clear();window.GuitingPreview.toast('来源暂不可用，当前草稿仍保留。');}}};
    window.addEventListener('guiting:auth-change',e=>{if(!e.detail?.connected)clear();});window.addEventListener('guiting:page-change',e=>{if(document.getElementById('app-shell').dataset.page!=='chat')clear();});
  }
  function open(value,{continuous:mode=false}={}){clear();if(!value?.isCurrent())return;continuous=mode;owner=value;panel.classList.toggle('continuous-reading',mode);panel.hidden=false;heading.textContent=value.title;reader=create({...value,continuous:mode,onChange:draw});void reader.load(0);if(!mode)setTimeout(()=>{if(owner===value&&!panel.hidden){panel.scrollIntoView({block:'start'});panel.focus({preventScroll:true});}},0);}
  function update(){if(owner&&!owner.isCurrent())clear();globalThis.GuitingContinuationSearch?.update();}
  return {SIZE,MAX_SOURCES,page,create,verifyPath,extendPath,mount,open,update,clear,isContinuous:()=>!!panel&&!panel.hidden&&continuous};
});

