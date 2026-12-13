// The card owns its text. Neither the message model nor chat persistence sees it.
(() => {
  'use strict';
  function element(tag, name, text) {
    const node=document.createElement(tag);
    node.className=name;
    if(text)node.textContent=text;
    return node;
  }

  function render(article, message, sid, transport, current, startReading) {
    const meta=message.meta||{}, id=meta.thought_id;
    const old=article.querySelector('.inner-trace');
    const eligible=message.from==='ai' && message.kind==='reply' && !message.streaming && !message.incomplete &&
      meta.api_session===sid && meta.finish_reason==='completed' && !meta.version_copy && !meta.web_deleted &&
      ['api','codex'].includes(meta.provider) && meta.source===meta.provider+'_generation' &&
      typeof id==='string' && /^[0-9a-f]{32}$/.test(id);
    if(eligible && old?.dataset.trace===id && old.dataset.session===sid)return;
    old?.remove();
    if(!eligible)return;

    const card=element('details','inner-trace');
    card.dataset.trace=id;
    card.dataset.session=sid;
    const summary=element('summary','trace-title','心迹 · 他刚才在想什么');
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
    // The transcript follows the end of a streaming reply. Keep the disclosure
    // in that reading position, even when the bubble spans several screens.
    article.querySelector('.bubble').after(card);

    let loaded=false, busy=false;
    const valid=()=>current() && card.isConnected && article.contains(card);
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
          original.textContent=content;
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
  window.GuitingInnerTrace={render};
})();
