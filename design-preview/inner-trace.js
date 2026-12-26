// The card owns its text. Neither the message model nor chat persistence sees it.
(() => {
  'use strict';
  function element(tag, name, text) {
    const node=document.createElement(tag);
    node.className=name;
    if(text)node.textContent=text;
    return node;
  }

  // Read short public summaries only for cards entering the viewport, not for
  // every history row. Full prose remains an explicit disclosure read.
  const pending = new Map();
  const observer = typeof IntersectionObserver === 'function' ? new IntersectionObserver(entries=>{
    for(const entry of entries) if(entry.isIntersecting){
      observer.unobserve(entry.target);
      const run=pending.get(entry.target);pending.delete(entry.target);run?.();
    }
  }) : null;
  const cleanup = new MutationObserver(()=>{
    for(const card of pending.keys()) if(!card.isConnected){
      observer?.unobserve(card);pending.delete(card);
    }
  });
  function queuePreview(card, run){
    if(!observer){queueMicrotask(run);return;}
    pending.set(card,run);observer.observe(card);
    if(pending.size===1)cleanup.observe(document.querySelector('#messages')||document.body,{childList:true,subtree:true});
  }
  function excerpt(value) {
    if(typeof value!=='string')return '';
    const chars=Array.from(value.trim().replace(/\s+/gu,' '));
    return chars.length>32?chars.slice(0,32).join('')+'…':chars.join('');
  }

  // Shared with the scent index. Only explicitly opened entries reach here.
  function writeText(parent,original,content,data,caption){
    const compact=s=>s.replace(/\s+/gu,'').replace(/[。.!！?？]+$/u,'');
    const seen=new Set([compact(caption)]);
    const facets=element('dl','trace-facets');
    for(const [key,label] of [['want','想要'],['chose','选了'],['held','忍住']]){
      const value=data.facets?.[key];
      if(typeof value!=='string'||value.length>200||!value.trim()||seen.has(compact(value)))continue;
      seen.add(compact(value));
      facets.append(element('dt','',label),element('dd','',value));
    }
    original.textContent=seen.has(compact(content))?'':content;
    parent.querySelector('.trace-facets')?.remove();
    if(facets.childElementCount)original.after(facets);
  }

  function render(article, message, sid, transport, current, startReading) {
    const meta=message.meta||{}, id=meta.thought_id;
    const old=article.querySelector('.inner-trace');
    const eligible=message.from==='ai' && message.kind==='reply' && !message.streaming && !message.incomplete &&
      meta.api_session===sid && meta.finish_reason==='completed' && !meta.version_copy && !meta.web_deleted &&
      ['api','codex'].includes(meta.provider) && meta.source===meta.provider+'_generation' &&
      typeof id==='string' && /^[0-9a-f]{32}$/.test(id);
    if(eligible && old?.dataset.trace===id && old.dataset.session===sid)return;
    if(old){observer?.unobserve(old);pending.delete(old);old.remove();}
    if(!eligible)return;

    const card=element('details','inner-trace');
    card.dataset.trace=id;
    card.dataset.session=sid;
    const summary=element('summary','trace-title');
    const heading=element('span','trace-heading','❥心迹：');
    const synopsis=element('span','trace-preview');
    summary.append(heading,synopsis);
    let previewText='';
    function syncTitle(){
      // The synopsis stays in place while the first read is in flight.
      synopsis.textContent=previewText||(card.open?'':'展开查看心迹');
      summary.setAttribute('aria-label',card.open?'收起心迹':
        previewText?'展开心迹，'+previewText:'展开查看心迹');
    }
    syncTitle();
    const pane=element('div','trace-sheet');
    const original=element('div','trace-original');
    const translated=element('section','trace-translation');
    const value=element('div','trace-value');
    translated.append(element('h4','trace-label','译文'),value);
    translated.hidden=true;
    const button=element('button','trace-action','翻译');
    button.type='button';
    button.hidden=true;
    const status=element('span','trace-status');
    status.setAttribute('role','status');
    const controls=element('div','trace-controls');
    controls.append(status,button);
    pane.append(original,translated,controls);
    card.append(summary,pane);
    // A separate row before the avatar, outside the copyable reply and its controls.
    article.prepend(card);

    let loaded=false, busy=false;
    const valid=()=>current() && card.isConnected && article.contains(card);
    function lock(){
      const mark=element('div','inner-trace trace-locked');
      Object.assign(mark.dataset,card.dataset);
      mark.setAttribute('role','img');
      mark.setAttribute('aria-label','心迹已上锁');
      const text=element('span','trace-heading','❥心迹');
      text.append(element('span','trace-lock'));
      mark.append(text);
      loaded=true;
      card.replaceWith(mark);
    }
    function setPreview(data){
      if(data.locked===true)return lock();
      if(typeof data.scent==='string'&&data.scent.trim()&&data.scent.length<=40){
        card.classList.add('trace-scent');
        previewText=data.scent.trim();syncTitle();return;
      }
      const value=typeof data.summary==='string' && Array.from(data.summary).length<=41
        ? data.summary.trim() : excerpt(data.content);
      if(value&&!previewText){
        previewText=value;
        syncTitle();
      }
    }
    async function preview(){
      if(!valid()||loaded||busy)return;
      const controller=new AbortController();
      const timer=setTimeout(()=>controller.abort(),8000);
      try{
        const query=new URLSearchParams({session_id:sid,preview:'1'});
        const res=await transport.request('/api/thoughts/'+id+'?'+query,{cache:'no-store',signal:controller.signal});
        if(!res.ok)return;
        const data=await res.json();
        if(valid() && !loaded && data.thought_id===id && data.message_id===message.id)setPreview(data);
      }catch{}finally{clearTimeout(timer);}
    }
    queuePreview(card,preview);
    const reveal=()=>{
      if(!valid()||!card.open)return;
      const area=document.querySelector('#message-scroll').getBoundingClientRect();
      const box=card.getBoundingClientRect();
      if(box.bottom>area.bottom && box.top>=area.top && box.top<area.bottom)
        card.scrollIntoView({block:box.height>area.height?'start':'nearest'});
    };
    async function load(translate) {
      if(busy||!valid())return;
      busy=true;
      button.disabled=true;
      button.hidden=!translate;
      button.textContent=translate?'翻译中…':'翻译';
      status.textContent=translate?'':'正在读取心迹…';
      const controller=new AbortController();
      const timer=setTimeout(()=>controller.abort(),translate?19000:8000);
      try {
        const url='/api/thoughts/'+id+(translate?'/translate':'')+'?'+new URLSearchParams({session_id:sid});
        const options={cache:'no-store',signal:controller.signal};
        if(translate)Object.assign(options,{method:'POST',headers:{'Content-Type':'application/json'},
          body:JSON.stringify({target_language:'zh-CN'})});
        const res=await transport.request(url,options);
        if(!res.ok)throw Error();
        const data=await res.json();
        if(!valid())return;
        if(data.locked===true){
          if(data.thought_id===id && data.message_id===message.id)return lock();
          throw Error();
        }
        const content=translate?data.translation:data.content;
        if(data.thought_id!==id || typeof content!=='string'|| !content.trim() ||
          (translate?data.target_language!=='zh-CN'||content.length>6000:
            data.message_id!==message.id||content.length>2000||Array.from(content).length>1000))throw Error();
        // The transcript may have re-rendered while the read was in flight.
        if(card.open)startReading();
        if(translate) {
          value.textContent=content;
          translated.hidden=false;
          button.textContent='收起译文';
        } else {
          setPreview(data);
          // A very short reaction can be its own summary. Render it once.
          writeText(pane,original,content,data,previewText);
          if(data.source_language==='zh-CN'){
            pane.lang='zh-CN';
            controls.remove();
          }
          loaded=true;
        }
      } catch {
        if(valid())button.textContent=translate?'翻译失败，重试':'读取失败，重试';
      } finally {
        clearTimeout(timer);
        busy=false;
        status.textContent='';
        button.hidden=false;
        button.disabled=false;
        requestAnimationFrame(reveal);
      }
    }
    summary.onclick=()=>{if(valid()&&!card.open)startReading();};
    card.ontoggle=()=>{
      syncTitle();
      if(!card.open||!valid())return;
      if(!loaded)load(false);
      else requestAnimationFrame(reveal);
    };
    button.onclick=()=>{
      if(!valid()||busy)return;
      if(!loaded)return load(false);
      if(!value.textContent)return load(true);
      if(translated.hidden)startReading();
      translated.hidden=!translated.hidden;
      button.textContent=translated.hidden?'展开译文':'收起译文';
      if(!translated.hidden)requestAnimationFrame(reveal);
    };
  }
  window.GuitingInnerTrace={render,writeText};
})();
