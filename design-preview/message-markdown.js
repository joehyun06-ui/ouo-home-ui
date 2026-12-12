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
  function render(container, value, {reply=true,streaming=false}={}) {
    const source = String(value ?? ''), previous = states.get(container);
    if(previous?.source===source && previous.reply===reply && previous.streaming===streaming)return;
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
    reconcile(container,content);
    container.dataset.format=format;
    container.dataset.renderMode=conversational?'conversational':'document';
    states.set(container,{source,reply,streaming});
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
  window.GuitingMarkdown = Object.freeze({render});
})();
