/* Markdown is presentation only. Chat storage, edit, copy and share keep source.
   Build a small, fixed DOM vocabulary; never insert model-generated HTML. */
(() => {
  'use strict';
  const MAX_SOURCE = 100000, MAX_NODES = 16000;
  const states = new WeakMap();
  const tags = new Set(['p','h1','h2','h3','h4','h5','h6','blockquote','ul','ol','li','strong','em','s','table','thead','tbody','tr','th','td']);
  let parser;

  function safeURL(value) {
    if(typeof value !== 'string' || !/^https?:\/\//i.test(value) || /[\u0000-\u0020\u007f\\]/.test(value))return '';
    try {const url = new URL(value);return url.hostname && !url.username && !url.password ? url.href : '';} catch {return '';}
  }
  function element(tag, className) {
    const node = document.createElement(tag);
    if(className)node.className = className;
    return node;
  }
  function link(value) {
    const href = safeURL(value), node = element(href ? 'a' : 'span');
    if(href){node.href = href;node.target = '_blank';node.rel = 'noopener noreferrer';node.referrerPolicy = 'no-referrer';}
    return node;
  }
  function codeBlock(token) {
    const block = element('div','md-code'), header = element('div','md-code-header');
    const language = token.info.trim().split(/\s+/,1)[0];
    const label = element('span');label.textContent = /^[\w.+#-]{1,32}$/.test(language) ? language : '代码';
    const copy = element('button','md-copy-code');copy.type = 'button';copy.textContent = '复制代码';copy.setAttribute('aria-label','复制代码');
    const pre = element('pre');pre.tabIndex = 0;pre.setAttribute('aria-label','代码，可横向滚动');
    const code = element('code');code.textContent = token.content;
    header.append(label,copy);pre.append(code);block.append(header,pre);return block;
  }
  function build(tokens) {
    const root = document.createDocumentFragment();let count = 0;
    function append(items, parent) {
      const stack = [parent];
      for(const token of items) {
        if(++count > MAX_NODES)throw new Error('markdown_size');
        if(token.hidden)continue;
        const current = stack[stack.length - 1];
        if(token.type === 'inline'){append(token.children || [],current);continue;}
        if(token.nesting === -1){if(stack.length > 1)stack.pop();continue;}
        if(token.nesting === 1) {
          let node;
          if(token.type === 'link_open')node = link(token.attrGet('href'));
          else if(tags.has(token.tag))node = element(token.tag);
          else throw new Error('markdown_token');
          if(token.tag === 'ol') {
            const start = Number(token.attrGet('start'));
            if(Number.isSafeInteger(start) && start > 0)node.start = start;
          }
          if(token.tag === 'th' || token.tag === 'td') {
            const align = /^text-align:(left|center|right)$/.exec(token.attrGet('style') || '');
            if(align)node.className = `md-align-${align[1]}`;
            if(token.tag === 'th')node.scope = 'col';
          }
          if(token.tag === 'table') {
            const pane = element('div','md-table');pane.tabIndex = 0;pane.setAttribute('role','region');pane.setAttribute('aria-label','表格，可横向滚动');
            pane.append(node);current.append(pane);
          }else current.append(node);
          stack.push(node);continue;
        }
        if(token.type === 'fence' || token.type === 'code_block')current.append(codeBlock(token));
        else if(token.type === 'code_inline'){const code = element('code');code.textContent = token.content;current.append(code);}
        else if(token.type === 'softbreak' || token.type === 'hardbreak')current.append(element('br'));
        else if(token.type === 'hr')current.append(element('hr'));
        else if(token.type === 'image') {
          // Model-provided image URLs are explicit links, never tracking requests.
          const image = link(token.attrGet('src'));image.className = 'md-image-link';image.textContent = `图片：${token.content || '打开图片'}`;current.append(image);
        }else if(token.type === 'text' || token.type === 'html_inline' || token.type === 'html_block')current.append(document.createTextNode(token.content));
        else throw new Error('markdown_token');
      }
    }
    append(tokens,root);return root;
  }
  function reconcile(parent, desired) {
    // Keep matching nodes in place during deltas: code/table scroll positions,
    // focused copy buttons and an open thinking panel must not reset each frame.
    let index = 0;
    for(const next of [...desired.childNodes]) {
      const old = parent.childNodes[index++];
      if(!old){parent.append(next);continue;}
      if(old.nodeName !== next.nodeName || old.nodeType === 1 && old.className !== next.className){old.replaceWith(next);continue;}
      if(old.nodeType === 3){if(old.data !== next.data)old.data = next.data;continue;}
      for(const attr of [...old.attributes])if(!next.hasAttribute(attr.name))old.removeAttribute(attr.name);
      for(const attr of [...next.attributes])if(old.getAttribute(attr.name) !== attr.value)old.setAttribute(attr.name,attr.value);
      reconcile(old,next);
    }
    while(parent.childNodes.length > index)parent.lastChild.remove();
  }
  async function copyCode(event) {
    const button = event.target.closest?.('.md-copy-code');
    if(!button || !event.currentTarget.contains(button))return;
    const text = button.closest('.md-code').querySelector('pre code').textContent;
    try {await navigator.clipboard.writeText(text);window.GuitingPreview?.toast('代码已复制');}
    catch {
      // Provide the actual code for manual selection when clipboard permission
      // is unavailable, using the existing local share/selection dialog.
      window.GuitingDialogs?.share(text);window.GuitingPreview?.toast('可以在预览中长按选择并复制代码');
    }
  }
  // The stream already supplies the full text, including corrected snapshots.
  // Use the parser's real paragraph boundaries so a blank line in a list,
  // quote or fence can never become a separate chat segment.
  function projectSegments(content,source,streaming) {
    if(!content.childElementCount || source.length>1200 || content.querySelector('code,.md-image-link'))return false;
    const segments=[...content.children];
    if(!segments.every(node=>node.tagName==='P'))return false;
    const open=streaming && !/\n[ \t]*\n[ \t]*$/.test(source.replace(/\r\n?/g,'\n'));
    for(const node of segments)node.dataset.segment=open && node===content.lastElementChild?'streaming':'complete';
    return true;
  }
  // The source and the parser are authoritative. Only a live, on-screen prose
  // reply may be paced. Never split raw Markdown or put unrevealed lines in
  // the layout. Keep the last safe fragment for immediate completion.
  const wet=new Map(), reduced=matchMedia('(prefers-reduced-motion: reduce)');
  const segmenter=typeof Intl.Segmenter==='function'?new Intl.Segmenter(undefined,{granularity:'grapheme'}):null;
  function planProse(fragment){
    const ops=[];
    let length=0;
    function visit(parent){
      for(const n of parent.childNodes){
        if(n.nodeType===3){
          if(n.length){ops.push({value:n.data});length+=n.length;}
        }else if(n.tagName==='BR')ops.push('BR');
        else if(parent===fragment?n.tagName==='P':['STRONG','EM','S'].includes(n.tagName)){
          ops.push(n.tagName);
          if(!visit(n))return false;
          ops.push('/');
        }else return false;
      }
      return true;
    }
    if(!visit(fragment)||!length)return null;
    while(ops.at(-1)==='/')ops.pop();
    return {ops,length};
  }
  function continues(job,plan){
    // A snapshot can correct words, whitespace or emphasis. Only continue
    // when every already displayed run has exactly the same meaning.
    for(let i=0;i<=job.index;i++){
      const a=job.ops[i],b=plan.ops[i];
      if(typeof a==='string'){if(a!==b)return false;}
      else if(!b?.value || (i===job.index?
          !b.value.startsWith(a.value.slice(0,job.offset)):a.value!==b.value))return false;
    }
    return true;
  }
  function revealDetails(article){
    if(!article?.isConnected||article.closest('[hidden]')||document.hidden||reduced.matches)return;
    for(const node of article.querySelectorAll('.message-timestamp,.message-usage,.message-model-cost')){
      if(!node.textContent||node.hidden||!node.getClientRects().length)continue;
      const opacity=getComputedStyle(node).opacity;
      node.animate([{opacity:0},{opacity}],{duration:180,easing:'ease-out'});
    }
  }
  function clearInk(job,complete,soft=false){
    const {root,article}=job;
    if(!wet.delete(root))return;
    cancelAnimationFrame(job.frame);
    for(const animation of job.fades)animation.cancel();
    job.fades.clear();
    job.events.abort();
    if(article)delete article.dataset.ink;
    if(complete)reconcile(root,job.fragment);
    root.removeAttribute('aria-busy');
    // The final render can attach usage just after the prose settles.
    if(soft)queueMicrotask(()=>{
      if(article?.contains(root)&&!wet.has(root))revealDetails(article);
    });
  }
  function settleInk(){
    for(const job of wet.values())clearInk(job,true);
  }
  function finishIfReady(job){
    // Pauses between packets should not make the footer blink on and off.
    if(job.final&&job.shown===job.length&&!job.fades.size)clearInk(job,true,true);
  }
  function writeRun(job,value){
    const node=element('span','reply-ink');
    node.textContent=value;job.parent.append(node);
    const fade=node.animate([{opacity:.28},{opacity:1}],{duration:job.final?340:470,easing:'ease-out'});
    job.fades.add(fade);
    const dry=()=>{
      if(!job.fades.delete(fade))return;
      // Fold dry ink into the adjacent text. A long reply must not leave a
      // permanent span for every character or disturb earlier paragraphs.
      const before=node.previousSibling;
      if(before?.nodeType===3){before.appendData(value);node.remove();}
      else node.replaceWith(document.createTextNode(value));
      finishIfReady(job);
    };
    fade.finished.then(dry,dry);
  }
  function nextInk(job,now){
    job.frame=0;
    if(!wet.has(job.root))return;
    if(document.hidden||reduced.matches||now-job.last>700){clearInk(job,true);return;}
    if(job.final&&now>=job.deadline){clearInk(job,true,true);return;}
    const pending=job.length-job.shown;
    const elapsed=Math.min(75,Math.max(0,now-job.last));job.last=now;
    // Keep short messages legible, then catch up to bursts. A completed
    // response can never be held for the duration of a slow typewriter.
    const pace=Math.max(32+Math.max(0,pending-14)*2.3,
      job.final?pending*1000/Math.max(16,job.deadline-now):0);
    job.credit+=elapsed*pace/1000;
    while(job.credit>=1&&job.shown<job.length){
      const part=job.ops[job.index];
      if(typeof part==='string'){
        job.index++;
        if(part==='/')job.parent=job.parent.parentNode;
        else{
          const el=element(part.toLowerCase());
          if(part==='P'&&job.conversational){
            if(job.root.lastElementChild)job.root.lastElementChild.dataset.segment='complete';
            el.dataset.segment='streaming';
          }
          job.parent.append(el);
          if(part!=='BR')job.parent=el;
        }
        continue;
      }
      if(job.offset===part.value.length){job.index++;job.offset=0;continue;}
      const start=job.offset;
      const limit=Math.min(part.value.length,start+Math.floor(job.credit));
      // The unit of display is a grapheme, including combining accents,
      // variation selectors and joined emoji, never a UTF-16 code unit.
      part.units??=segmenter.segment(part.value);
      const last=part.units.containing(limit-1);
      job.offset=last.index+last.segment.length;
      const piece=part.value.slice(start,job.offset);
      job.shown+=piece.length;job.credit-=Math.min(piece.length,Math.floor(job.credit));
      if(!job.final&&pending<40){
        if(/[。！？!?…]$/.test(piece))job.credit-=1.6;
        else if(/[，、,；;]$/.test(piece))job.credit-=.7;
      }
      writeRun(job,piece);
    }
    if(job.shown<job.length)job.frame=requestAnimationFrame(t=>nextInk(job,t));
    else{
      if(job.conversational&&job.root.lastElementChild)
        job.root.lastElementChild.dataset.segment=job.fragment.lastElementChild.dataset.segment;
      finishIfReady(job);
    }
  }
  function reveal(root,fragment,plan,streaming,conversational){
    let job=wet.get(root);
    const now=performance.now();
    if(job){
      if(!continues(job,plan))return false;
      const current=plan.ops[job.index];
      if(job.offset&&current?.value.length>job.offset){
        // A later packet can add an accent or join an emoji to the last
        // glyph. Do not leave the two halves in different spans.
        current.units=segmenter.segment(current.value);
        if(current.units.containing(job.offset).index!==job.offset)return false;
      }
      if(job.conversational&&!conversational){
        job.conversational=false;
        for(const p of root.children)delete p.dataset.segment;
      }
      if(!job.frame)job.last=now;
    }else{
      const article=root.closest('.message'),events=new AbortController();
      job={root,article,events,parent:root,frame:0,index:0,offset:0,shown:0,
        credit:1,last:now,conversational,fades:new Set()};
      wet.set(root,job);root.setAttribute('aria-busy','true');
      const skip=event=>{
        if(event.target.closest('a,button,summary,input,textarea,select,audio,video')||getSelection()?.isCollapsed===false)return;
        clearInk(job,true);
      };
      (root.closest('.bubble')||root).addEventListener('click',skip,{signal:events.signal});
    }
    Object.assign(job,plan,{fragment,final:!streaming});
    if(job.final)job.deadline=now+550;
    if(job.article)job.article.dataset.ink='writing';
    if(!job.frame)nextInk(job,now);
    return true;
  }
  for(const name of ['pagehide','offline','guiting:auth-change','guiting:privacy-change','guiting:page-change'])
    window.addEventListener(name,settleInk);
  document.addEventListener('visibilitychange',()=>{if(document.hidden)settleInk();});
  reduced.addEventListener('change',settleInk);

  function render(container, value, {reply=true,streaming=false,ink}={}) {
    const source = String(value ?? ''), previous = states.get(container);
    const running=wet.get(container);
    if(previous?.source===source && previous.reply===reply && previous.streaming===streaming){
      if(running&&!ink)clearInk(running,true);
      return;
    }
    if(!previous){container.classList.add('message-markdown');container.addEventListener('click',copyCode);}
    const existing=container.childElementCount;
    let content, format = 'markdown', conversational=false;
    try {
      if(source.length > MAX_SOURCE)throw new Error('markdown_size');
      parser ||= window.markdownit({html:false,breaks:true,linkify:true,typographer:false,maxNesting:32});
      const env={};
      content = build(parser.parse(source,env));
      conversational=reply && !env.references && projectSegments(content,source,streaming);
    }catch {
      content = document.createDocumentFragment();content.append(document.createTextNode(source));format = 'plain';
    }
    container.dataset.format=format;
    container.dataset.renderMode=conversational?'conversational':'document';
    states.set(container,{source,reply,streaming});
    // A newly mounted final reply, a snapshot correction, or a stream that
    // the reader skipped must always show the source immediately.
    if(ink&&reply&&format==='markdown'&&source.length<=12000&&segmenter&&
       !document.hidden&&!reduced.matches&&typeof container.animate==='function'&&
       (running?source.startsWith(previous.source):streaming&&(!previous||previous.streaming&&!previous.source))){
      const plan=planProse(content);
      if(plan&&reveal(container,content,plan,streaming,conversational))return;
    }
    if(running)clearInk(running,false);
    reconcile(container,content);
    if(ink!==undefined)return;
    // Animate only newly appended paragraphs. Edits to the tail, stream
    // completion and history hydration must not restart the entrance.
    if(conversational && streaming && container.childElementCount>existing &&
       (!previous || source.startsWith(previous.source)) && !window.matchMedia('(prefers-reduced-motion: reduce)').matches){
      for(let i=existing;i<container.childElementCount;i++){
        container.children[i].animate?.([
          {opacity:0,transform:'translateY(3px)'},{opacity:1,transform:'translateY(0)'}
        ],{duration:180,easing:'ease-out'});
      }
    }
  }
  function detach(article){
    const job=wet.get(article.querySelector('.message-content'));
    if(job)clearInk(job,false);
  }
  window.GuitingMarkdown = Object.freeze({render,settleInk,detach});
})();
