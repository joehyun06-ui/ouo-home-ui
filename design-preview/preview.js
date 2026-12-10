/* Sample mode and visual shell. Live behavior is supplied by live-chat.js. */
(() => {
  'use strict';
  const $ = selector => document.querySelector(selector);
  const $$ = selector => [...document.querySelectorAll(selector)];
  const root = document.documentElement;
  $$('[data-open-appearance]').forEach(b => b.addEventListener('click',() => $('#appearance-dialog').showModal()));
  $$('[data-open-connection]').forEach(b => b.addEventListener('click',() => $('#connection-dialog').showModal()));
  $$('[data-close-dialog]').forEach(b => b.addEventListener('click',() => b.closest('dialog').close()));
  $$('dialog').forEach(dialog => dialog.addEventListener('click',e => { const r = dialog.getBoundingClientRect(); if (dialog.dataset.busy !== 'true' && e.target === dialog && (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)) dialog.close(); }));

  const conversations = [
    {id:'daily',title:'欧欧',subtitle:'给你留好位置了。',time:'09:16',messages:[
      {role:'human',text:'今天想把这里变成\n软软的小窝。',time:'09:12'},
      {role:'ai',text:'好呀。',time:'09:12'},
      {role:'ai',text:'奶白色、浅浅的粉，\n再撒一点小波点。',time:'09:13'},
      {role:'human',text:'像一封每天都能打开的信 ♡',time:'09:13'},
      {role:'ai',text:'嗯。想说什么，\n就慢慢写给我。',time:'09:14'},
      {role:'human',text:'那我就赖在这里啦。',time:'09:15'},
      {role:'ai',text:'给你留好位置了。',time:'09:16'}
    ]},
    {id:'weekend',title:'周末的小计划',subtitle:'散步，翻几页书，发一会儿呆。',time:'昨天',messages:[{role:'human',text:'这个周末，想过得慢一点。',time:'10:02'},{role:'ai',text:'散步，翻几页书。\n剩下的时间，留给临时的小心情。',time:'10:02'},{role:'human',text:'再带一杯热热的饮料。',time:'10:03'}]},
    {id:'letters',title:'写给彼此的小事',subtitle:'路过花店时，多停留的那一会儿。',time:'周五',messages:[{role:'human',text:'路过花店，看见一束很好看的花。',time:'17:26'},{role:'ai',text:'这样的瞬间值得留一下。\n以后再读到，还会想起当时路边的风。',time:'17:26'}]},
    {id:'pocket',title:'口袋里的小确幸',subtitle:'今天也有值得收好的瞬间。',time:'周四',messages:[{role:'ai',text:'今天有没有什么小事，想悄悄收起来？',time:'20:06'},{role:'human',text:'有。回来的路上，天空是很浅的粉色。',time:'20:07'}]}
  ];
  let current = 0, attachment = null, page = 'list', toastTimer, newCounter = 0;
  const urls = new Set(); const input = $('#message-input');
  function icon(name) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg','svg'); const use = document.createElementNS('http://www.w3.org/2000/svg','use');
    use.setAttribute('href',`#i-${name}`); svg.setAttribute('aria-hidden','true'); svg.setAttribute('viewBox',name === 'bunny' ? '0 0 64 64' : '0 0 24 24');
    if (name === 'bunny') svg.classList.add('bunny'); svg.append(use); return svg;
  }
  function toast(message) { $('#toast').textContent = message; $('#toast').hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => { $('#toast').hidden = true; },3000); }
  function rememberDraft() { if(window.GuitingLive?.active){window.GuitingLive.rememberDraft();return;} conversations[current].draft = input.value; conversations[current].attachment = attachment; }
  function showPage(next,{focus=true}={}) {
    if (!['desktop','chat','list','profile','saved'].includes(next)) return;
    if (page === 'chat') rememberDraft(); page = next; $('#app-shell').dataset.page = page;
    $$('.page').forEach(el => { el.hidden = el.id !== `page-${page}`; }); $('#bottom-nav').hidden = page === 'chat' || page === 'desktop';
    $$('.desktop-nav [data-page],.bottom-nav [data-page]').forEach(b => { if (b.dataset.page === page || (page === 'chat' && b.dataset.page === 'list')) b.setAttribute('aria-current','page'); else b.removeAttribute('aria-current'); });
    if (page === 'chat') { $('#conversation-search').value=''; $('#search-navigation').hidden=true; $('#search-more').hidden=true; resizeInput(); }
    if (page === 'list' || page === 'chat') renderNavigation();
    window.dispatchEvent(new CustomEvent('guiting:page-change',{detail:{page}}));
    if (focus) { const heading = $(`#page-${page} h1`); if (heading) { heading.tabIndex = -1; heading.focus({preventScroll:true}); } }
  }
  $$('button[data-page]').forEach(b => b.addEventListener('click',() => showPage(b.dataset.page)));
  function openConversation(index) { rememberDraft(); current = index; renderConversation(); showPage('chat'); }
  function conversationRow(button,conversation) {
    const row=document.createElement('div');row.className='session-row';row.append(button);
    const remove=document.createElement('button');remove.type='button';remove.className='session-delete';remove.setAttribute('aria-label',`删除示例会话：${conversation.title}`);remove.append(icon('trash'));
    remove.onclick=()=>window.GuitingDialogs.askDelete({description:`确定删除“${conversation.title}”吗？\n这会移除本页的示例会话和草稿。`,onDelete:()=>{
      const activeId=conversations[current].id,index=conversations.indexOf(conversation);if(index<0)return;
      const assets=new Set([conversation.attachment?.url,...conversation.messages.map(m=>m.image?.url)].filter(Boolean));assets.forEach(url=>{URL.revokeObjectURL(url);urls.delete(url);});
      conversations.splice(index,1);if(!conversations.length)conversations.push({id:`new-${++newCounter}`,title:'新的一封日常',subtitle:'想说什么，都可以。',time:'刚刚',messages:[]});
      current=Math.max(0,conversations.findIndex(c=>c.id===activeId));renderConversation();toast('示例会话已删除');
    }});row.append(remove);const more=document.createElement('button');more.type='button';more.className='session-more';more.setAttribute('aria-label',`会话选项：${conversation.title}`);more.append(icon('more'));more.onclick=()=>window.GuitingDialogs.sessionActions({rename:()=>renameSample(conversation),remove:()=>remove.click()});row.append(more);return row;
  }
  function renameSample(conversation){window.GuitingDialogs.askRename({value:conversation.title,onSave:title=>{conversation.title=title;renderConversation();toast('示例名称已更改');}});}
  $('#chat-more').onclick=()=>{if(window.GuitingLive?.active){window.GuitingLive.sessionActions();return;}const conversation=conversations[current];window.GuitingDialogs.sessionActions({rename:()=>renameSample(conversation),remove:()=>$('#sidebar-conversations .session-row [aria-current="true"]').closest('.session-row').querySelector('.session-delete').click()});};
  function renderNavigation() {
    if(window.GuitingLive?.active){window.GuitingLive.renderNavigation();return;}
    $('#search-navigation').hidden=!$('#conversation-search').value.trim(); $('#search-status').textContent='示例回忆';
    $('#sidebar-conversations').replaceChildren(); $('#conversation-list').replaceChildren(); const query = $('#conversation-search').value.trim().toLocaleLowerCase(); let found = 0;
    conversations.forEach((conversation,index) => {
      const side = document.createElement('button'); side.type = 'button'; side.setAttribute('aria-current',String(index === current));
      const sideText = document.createElement('span'), sideTitle = document.createElement('strong'), sideDetail = document.createElement('small');
      sideTitle.textContent = conversation.title; sideDetail.textContent = conversation.subtitle; sideText.append(sideTitle,sideDetail); const sideAvatar = document.createElement('span'); sideAvatar.className = 'sidebar-avatar'; sideAvatar.append(icon('bunny')); window.GuitingAppearance.attachAvatar(sideAvatar,'ai'); side.append(sideAvatar,sideText); side.addEventListener('click',() => openConversation(index)); $('#sidebar-conversations').append(conversationRow(side,conversation));
      if (query && !`${conversation.title} ${conversation.subtitle} ${conversation.messages.map(m => m.text).join(' ')}`.toLocaleLowerCase().includes(query)) return;
      found++; const row = document.createElement('button'); row.type = 'button'; row.className = 'conversation-item';
      const avatar = document.createElement('span'); avatar.className = 'list-avatar'; avatar.append(icon('bunny')); window.GuitingAppearance.attachAvatar(avatar,'ai');
      const title = document.createElement('strong'), time = document.createElement('time'), detail = document.createElement('small');
      title.textContent = conversation.title; time.textContent = conversation.time; detail.textContent = conversation.subtitle;
      row.append(avatar,title,time,detail); row.addEventListener('click',() => openConversation(index)); $('#conversation-list').append(conversationRow(row,conversation));
    }); $('#search-empty').hidden = found !== 0;
  }
  $('#conversation-search').addEventListener('input',renderNavigation);
  $('#search-return').onclick=()=>showPage('chat');
  $('#search-cancel').onclick=()=>{$('#conversation-search').value='';$('#conversation-search').blur();renderNavigation();};
  $('#conversation-search').addEventListener('keydown',event=>{if(event.key==='Escape')$('#search-cancel').click();});
  function makeMessage(message,previous) {
    const article = document.createElement('article'); article.className = `message ${message.role}`; if (previous?.role === message.role) article.classList.add('continued');
    article.setAttribute('aria-label',message.role === 'human' ? '你的示例消息' : '欧欧的示例消息');
    const avatar = document.createElement('div'); avatar.className = 'message-avatar'; avatar.setAttribute('aria-hidden','true'); avatar.append(icon('bunny')); window.GuitingAppearance.attachAvatar(avatar,message.role);
    const body = document.createElement('div'); body.className = 'message-body'; const bubble = document.createElement('div'); bubble.className = 'bubble';
    if (message.image) { const image = document.createElement('img'); image.src = message.image.url; image.alt = message.image.name; bubble.append(image); }
    if (message.text) {if(message.role==='ai' && window.GuitingMarkdown){const content=document.createElement('div');window.GuitingMarkdown.render(content,message.text);bubble.append(content);}else bubble.append(document.createTextNode(message.text));}
    const time = document.createElement('span'); time.className = 'bubble-time'; time.textContent = message.time || '示例'; bubble.append(time); body.append(bubble); const token=document.createElement('small');token.className='message-usage';token.textContent='示例 · 未调用模型';body.append(token);
    const actions=document.createElement('div');actions.className='message-actions';
    for(const [name,label] of [['copy','复制'],[message.role==='human'?'edit':'retry',message.role==='human'?'编辑':'重新生成'],['branch','创建分支'],['share','分享']]){const button=document.createElement('button');button.type='button';button.title=label;button.setAttribute('aria-label',label);button.append(icon(name));button.onclick=()=>{if(name==='copy')void window.GuitingDialogs.copy(message.text||'');else if(name==='share')window.GuitingDialogs.share(message.text||'');else if(name==='edit'){const dialog=$('#message-action-dialog');$('#message-action-title').textContent='编辑示例消息';$('#message-action-description').textContent='示例修改只保留在本页。';$('#message-action-text').value=message.text||'';$('#message-action-text').readOnly=false;$('#message-action-confirm').textContent='保存';$('#message-action-feedback').textContent='';dialog.showModal();$('#message-action-cancel').onclick=()=>dialog.close();$('#message-action-form').onsubmit=e=>{e.preventDefault();message.text=$('#message-action-text').value;renderConversation();dialog.close();};}else toast('连接真实聊天后使用此操作');};actions.append(button);}body.append(actions);article.append(avatar,body); return article;
  }
  function renderConversation() {
    const conversation = conversations[current]; $('#chat-name').textContent = conversation.title;
    $('#messages').replaceChildren(...conversation.messages.map((message,i) => makeMessage(message,conversation.messages[i-1]))); renderNavigation();
    input.value = conversation.draft || ''; attachment = conversation.attachment || null; renderAttachment(); resizeInput(); $('#message-scroll').scrollTop = 0;
  }
  function newChat() {
    if(window.GuitingLive?.active){void window.GuitingLive.newChat();return;}
    rememberDraft(); conversations.unshift({id:`new-${++newCounter}`,title:'新的一封日常',subtitle:'想说什么，都可以。',time:'刚刚',messages:[{role:'ai',text:'新的一页。想从哪里开始？',time:'示例'}]});
    current = 0; $('#conversation-search').value = ''; renderConversation(); showPage('chat'); input.focus();
  }
  $$('[data-new-chat]').forEach(b => b.addEventListener('click',newChat));
  $('[data-open-first]').addEventListener('click',() => {const index=conversations.findIndex(c => c.id === 'daily');if(index>=0)openConversation(index);else toast('这条示例会话已删除');});
  $('[data-open-weekend]').addEventListener('click',() => {const index=conversations.findIndex(c => c.id === 'weekend');if(index>=0)openConversation(index);else toast('这条示例会话已删除');});
  function resizeInput() { if(window.GuitingLive?.active){window.GuitingLive.inputChanged();return;} input.style.height = 'auto'; if (input.offsetParent !== null) input.style.height = `${Math.min(input.scrollHeight,126)}px`; $('#send-button').disabled = !input.value.trim() && !attachment; }
  input.addEventListener('input',resizeInput);
  input.addEventListener('keydown',e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); if (!$('#send-button').disabled) $('#composer').requestSubmit(); } });
  $('#composer').addEventListener('submit',e => {
    if(window.GuitingLive?.active){e.preventDefault();void window.GuitingLive.send();return;}
    e.preventDefault(); const text = input.value.trim(); if (!text && !attachment) return;
    const time = new Intl.DateTimeFormat('zh-CN',{hour:'2-digit',minute:'2-digit',hour12:false}).format(new Date());
    const conversation = conversations[current], previous = conversation.messages.at(-1), message = {role:'human',text,time,image:attachment}; conversation.messages.push(message); conversation.subtitle = text || '[图片]'; conversation.time = time; $('#messages').append(makeMessage(message,previous));
    input.value = ''; attachment = null; rememberDraft(); renderAttachment(); resizeInput(); renderNavigation(); $('#message-scroll').scrollTop = $('#message-scroll').scrollHeight;
    toast('示例消息已显示，仅保留在当前预览中');
  });
  $('#add-image').addEventListener('click',() => $('#image-input').click());
  $('#image-input').addEventListener('change',e => {
    if(window.GuitingLive?.active){window.GuitingLive.attach(e.target.files[0]);e.target.value='';return;}
    const file = e.target.files[0]; e.target.value = ''; if (!file) return;
    if (!['image/jpeg','image/png','image/webp','image/gif'].includes(file.type) || file.size > 8*1024*1024) { toast('请选择 8 MB 以内的 JPG、PNG、WebP 或 GIF 图片'); return; }
    if (attachment) { URL.revokeObjectURL(attachment.url); urls.delete(attachment.url); }
    const url = URL.createObjectURL(file); urls.add(url); attachment = {url,name:file.name}; rememberDraft(); renderAttachment(); resizeInput();
  });
  function renderAttachment() {
    const preview = $('#attachment-preview'); preview.replaceChildren(); preview.hidden = !attachment; if (!attachment) return;
    const img = document.createElement('img'); img.src = attachment.url; img.alt = '待发送的本地图片'; const label = document.createElement('span'); label.textContent = attachment.name;
    const remove = document.createElement('button'); remove.type = 'button'; remove.className = 'icon-button'; remove.setAttribute('aria-label','移除图片'); remove.append(icon('close'));
    remove.addEventListener('click',() => { URL.revokeObjectURL(attachment.url); urls.delete(attachment.url); attachment = null; rememberDraft(); renderAttachment(); resizeInput(); }); preview.append(img,label,remove);
  }
  $$('[data-provider]').forEach(b => b.addEventListener('click',() => { $('#model-label').textContent = b.dataset.provider; $$('[data-provider]').forEach(item => item.setAttribute('aria-pressed',String(item === b))); $('#connection-dialog').close(); }));
  // iOS moves the visual viewport as well as shrinking it for the keyboard.
  // Keep the mobile shell inside that rectangle; resizing a document-flow
  // shell alone lets focus scrolling push the whole conversation off screen.
  const viewport = window.visualViewport;
  const mobileLayout = matchMedia('(max-width:760px)');
  let viewportFrame = 0, viewportSettleTimer;
  function updateViewport() {
    viewportFrame = 0;
    if (document.visibilityState === 'hidden') return;
    // Preserve normal pinch zoom and panning; do not treat zoom as a keyboard.
    if (viewport && Math.abs(viewport.scale - 1) > .01) return;
    const height = viewport ? viewport.height : window.innerHeight;
    // A backgrounded/restoring PWA can briefly report a zero-sized viewport.
    if (!Number.isFinite(height) || height <= 0) return;
    const top = Math.max(0, viewport?.offsetTop || 0);
    const scroll = $('#message-scroll'), previousTop = scroll.scrollTop;
    const atLatest = scroll.scrollHeight - previousTop - scroll.clientHeight < 48;
    root.style.setProperty('--visible-height', `${height}px`);
    root.style.setProperty('--viewport-top', `${top}px`);
    root.classList.toggle('keyboard-open', mobileLayout.matches &&
      Math.max(root.clientHeight, window.innerHeight) - height > 120);
    if (mobileLayout.matches && page === 'chat') {
      // Keep the latest reply above the composer, but never pull a reader
      // away from older messages just because the keyboard changed size.
      scroll.scrollTop = atLatest ? scroll.scrollHeight : previousTop;
    }
  }
  function scheduleViewport() {
    if (!viewportFrame) viewportFrame = requestAnimationFrame(updateViewport);
  }
  function settleViewport() {
    scheduleViewport();
    clearTimeout(viewportSettleTimer);
    // Safari may finish the keyboard animation after the focus/pageshow event.
    viewportSettleTimer = setTimeout(scheduleViewport, 350);
  }
  viewport?.addEventListener('resize', scheduleViewport, {passive:true});
  viewport?.addEventListener('scroll', scheduleViewport, {passive:true});
  window.addEventListener('resize', scheduleViewport, {passive:true});
  window.addEventListener('scroll', scheduleViewport, {passive:true});
  window.addEventListener('pageshow', settleViewport);
  document.addEventListener('focusin', settleViewport);
  document.addEventListener('focusout', settleViewport);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') settleViewport();
  });
  updateViewport();
  window.addEventListener('pagehide',e => { if (!e.persisted) urls.forEach(url => URL.revokeObjectURL(url)); });
  const entryUrl = new URL(location.href);
  const requestedPage = entryUrl.searchParams.get('page');
  const explicitPage = ['desktop','chat','list','profile','saved'].includes(requestedPage) ? requestedPage : null;
  const requestedDesktop = !explicitPage && (entryUrl.searchParams.get('view') === 'desktop' || entryUrl.hash === '#desktop');
  let relicHomePref = false;
  try { relicHomePref = localStorage.getItem('guiting_relic_desktop_home') === '1'; } catch {}
  const entryPage = explicitPage || (requestedDesktop || relicHomePref ? 'desktop' : 'list');
  renderConversation(); showPage(entryPage,{focus:false});
  window.GuitingPreview=Object.freeze({showPage,entryPage,icon,toast,prepareUpdate:()=>{rememberDraft();if(conversations.some(c=>c.draft||c.attachment))throw new Error('sample_draft');}});
})();
