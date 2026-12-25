/* One on-device translator shared by voice notes and completed call captions.
 * Only language assets are persisted. Neither this UI nor the worker needs the relay. */
(() => {
  'use strict';
  let worker, pending, timer, ready=false, temporary=false, sequence=0;
  const errors={
    unsupported:'当前浏览器不支持本地翻译。',
    integrity:'语言包校验失败，请重新下载。',
    offline:'语言包加载失败，请检查网络后重试。',
    input:'这段文字太长，可以轻点其中一个英文单词。',
    timeout:'翻译超时，请重试。',
    engine:'本地翻译暂时不可用，请重试。'
  };
  function reset(){
    clearTimeout(timer);
    worker?.terminate();worker=null;ready=temporary=false;pending=null;
  }
  function fail(reason){
    const job=pending;
    reset();
    if(job?.view.valid())job.view.notice(errors[reason]||errors.engine,
      ['unsupported','input'].includes(reason)?null:'重试',()=>run(job.view,job.word));
  }
  function deadline(ms){
    clearTimeout(timer);
    timer=setTimeout(()=>fail('timeout'),ms);
  }
  function send(){
    const job=pending;
    if(!job?.view.valid())return reset();
    job.view.notice('正在本机翻译…');
    deadline(30000);
    worker.postMessage({action:'text',id:job.id,text:job.text,word:job.word});
  }
  function receive({data}){
    const job=pending;
    if(!job)return;
    const {view,word}=job;
    if(!view.valid())return reset();
    switch(data.phase){
      case 'consent':
        reset();
        view.notice('首次使用需下载约 57 MB 英中语言包。翻译在本机完成，原文不会发给翻译服务。',
          '下载并翻译',()=>run(view,word,true));
        break;
      case 'download':
        deadline(130000);
        view.notice('正在下载语言包 · '+data.percent+'%');
        break;
      case 'ready':
        ready=true;temporary=data.ephemeral;send();break;
      case 'error':
        fail(data.reason);break;
      default:
        if(data.id!==job.id)return;
        pending=null;clearTimeout(timer);
        timer=setTimeout(reset,120000);
        view.result(data.value,word,data.gloss,temporary);
    }
  }
  function run(view,word='',download=false){
    if(!view.valid())return;
    const text=view.read();
    if(!text)return view.notice('没有可翻译的英文。');
    if(text.length>6000&&!word)return view.notice(errors.input);
    const previous=pending;
    pending={id:++sequence,view,word,text:text.length>6000?word:text};
    if(previous&&previous.view!==view)previous.view.close();
    if(ready)return send();
    view.notice('正在准备本地翻译…');
    if(worker)return; // A second tap shares the in-progress language pack.
    if(!window.Worker||!window.isSecureContext)return fail('unsupported');
    try{
      const instance=worker=new Worker('./voice-translate-worker.js');
      instance.onmessage=event=>{if(worker===instance)receive(event);};
      instance.onerror=instance.onmessageerror=()=>{if(worker===instance)fail('engine');};
      deadline(30000);
      worker.postMessage({action:'prepare',download});
    }catch{fail('engine');}
  }

  // Keep the source selectable and preserve Markdown links, code and formatting.
  function tappedWord(event,source){
    if(!event.detail||event.target.closest('a,button,code,pre')||window.getSelection()?.isCollapsed===false)return '';
    const {clientX:x,clientY:y}=event;
    const point=document.caretPositionFromPoint?.(x,y) || document.caretRangeFromPoint?.(x,y);
    const node=point?.offsetNode||point?.startContainer, offset=point?.offset??point?.startOffset;
    if(node?.nodeType!==Node.TEXT_NODE||!source.contains(node))return '';
    for(const match of node.data.matchAll(/[a-z]+(?:['’-][a-z]+)*/gi)){
      const word=match[0];
      if(offset<match.index||offset>match.index+word.length||word.length>64)continue;
      const range=document.createRange();
      range.setStart(node,match.index);range.setEnd(node,match.index+word.length);
      if([...range.getClientRects()].some(r=>x>=r.left-1&&x<=r.right+1&&y>=r.top-4&&y<=r.bottom+4))return word;
    }
    return '';
  }
  function element(tag,cls,label){
    const node=document.createElement(tag);
    node.className=cls;
    if(tag==='button')node.type='button';
    if(label)node.textContent=label;
    return node;
  }
  function attach(holder,source,canRead){
    if(!/[a-z]{2}/i.test(source.textContent))return;
    const toggle=element('button','vt-toggle','翻译'),panel=element('span','vt-panel');
    toggle.setAttribute('aria-expanded','false');
    panel.hidden=true;panel.id='vt-result-'+(++sequence);
    panel.setAttribute('aria-live','polite');panel.lang='zh-Hans';
    toggle.setAttribute('aria-controls',panel.id);
    holder.append(toggle,panel);
    const valid=()=>holder.isConnected&&source.isConnected&&!document.hidden&&canRead();
    function read(){
      function extract(node){
        if(node.nodeType===Node.TEXT_NODE)return node.data;
        if(node.nodeType!==Node.ELEMENT_NODE)return '';
        if(node!==source&&node.matches('button,.md-code,[hidden]'))return '';
        const line=node.matches('br,p,li,td,h1,h2,h3,h4,h5,h6');
        return Array.from(node.childNodes,extract).join('')+(line?'\n':'');
      }
      return extract(source).trim();
    }
    function show(...nodes){
      const first=panel.hidden;
      panel.replaceChildren(...nodes);panel.hidden=false;
      toggle.textContent='收起译文';toggle.setAttribute('aria-expanded','true');
      const scroller=holder.closest('#wc-captions,#message-scroll');
      if(!scroller)return;
      const box=scroller.getBoundingClientRect(),target=panel.getBoundingClientRect();
      // Do not pull someone back to an earlier caption after a slow download.
      if(first||target.top<box.bottom&&target.bottom>box.top){
        scroller.scrollTop+=target.top<box.top ? target.top-box.top :
          Math.max(0,Math.min(target.bottom-box.bottom+6,target.top-box.top));
      }
    }
    function notice(message,label,action){
      const old=panel.firstElementChild;
      if(!label&&old?.className==='vt-status'&&panel.childElementCount===1){
        old.textContent=message;return;
      }
      const text=element('span','vt-status',message);
      if(!label)return show(text);
      const confirm=element('button','vt-confirm',label);
      confirm.onclick=action;show(text,confirm);
    }
    function hint(){
      const tip=panel.querySelector('.vt-hint');
      if(tip)tip.textContent=source.hidden?'点「转文字」可查单词':'轻点英文单词看词义';
    }
    function result(value,word,gloss,ephemeral){
      const lines=[];
      if(word)lines.push(element('span','vt-word',word+' · '+(gloss||'暂无单独释义')));
      if(value&&(!word||value!==gloss))lines.push(element('span','vt-zh',value));
      if(!lines.length)lines.push(element('span','vt-status','没有可显示的译文。'));
      if(ephemeral)lines.push(element('span','vt-status','本机未能保存语言包，下次可能需要重新下载。'));
      else if(value&&!word)lines.push(element('span','vt-hint'));
      show(...lines);hint();
    }
    function close(){
      if(pending?.view===view)reset();
      panel.hidden=true;panel.replaceChildren();toggle.textContent='翻译';toggle.setAttribute('aria-expanded','false');
    }
    function lookup(event){
      if(!valid())return;
      const word=tappedWord(event,source);
      if(word)run(view,word);
    }
    const view={valid,read,notice,result,close};
    toggle.onclick=()=>panel.hidden?run(view):close();
    source.addEventListener('click',lookup);
    return {close,hint,dispose(){close();source.removeEventListener('click',lookup);toggle.remove();panel.remove();}};
  }
  function clear(){
    pending?.view.close();reset();
  }
  for(const name of ['guiting:auth-change','guiting:page-change','guiting:privacy-change','guiting:voice-change','pagehide'])
    window.addEventListener(name,clear,true);
  document.addEventListener('visibilitychange',()=>{if(document.hidden)clear();});
  window.GuitingVoiceTranslate=Object.freeze({attach,clear});
})();
