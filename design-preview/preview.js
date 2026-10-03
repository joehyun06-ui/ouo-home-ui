/* Isolated visual prototype: no live API, auth access, service worker, or real history. */
(() => {
  'use strict';
  const $ = (selector) => document.querySelector(selector);
  const $$ = (selector) => [...document.querySelectorAll(selector)];
  const root = document.documentElement;
  const storageKey = 'guiting_design_preview_v1';
  const defaults = { palette:'morning', bubbles:'soft', fontSize:16, glass:true };
  let appearance = { ...defaults };
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) || '{}');
    if (['morning','evening'].includes(saved.palette)) appearance.palette = saved.palette;
    if (['soft','simple'].includes(saved.bubbles)) appearance.bubbles = saved.bubbles;
    if (Number.isInteger(saved.fontSize) && saved.fontSize >= 14 && saved.fontSize <= 20) appearance.fontSize = saved.fontSize;
    if (typeof saved.glass === 'boolean') appearance.glass = saved.glass;
  } catch { /* Private browsing or unavailable storage keeps safe defaults. */ }
  function applyAppearance() {
    root.dataset.palette = appearance.palette;
    root.dataset.bubbles = appearance.bubbles;
    root.dataset.glass = appearance.glass ? 'on' : 'off';
    root.style.setProperty('--font-size', `${appearance.fontSize}px`);
    $('meta[name="theme-color"]').content = appearance.palette === 'morning' ? '#edf1eb' : '#192b33';
    $$('button[data-palette]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.palette === appearance.palette)));
    $$('button[data-bubbles]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.bubbles === appearance.bubbles)));
    $('#text-size').value = appearance.fontSize;
    $('#text-size-label').value = `${appearance.fontSize} px`;
    $('#glass-switch').setAttribute('aria-checked', String(appearance.glass));
    try { localStorage.setItem(storageKey, JSON.stringify(appearance)); } catch { /* Optional preference storage. */ }
  }
  applyAppearance();
  $$('[data-open-appearance]').forEach(b => b.addEventListener('click', () => { closeNav(); $('#appearance-dialog').showModal(); }));
  $$('[data-close-dialog]').forEach(b => b.addEventListener('click', () => b.closest('dialog').close()));
  $$('dialog').forEach(dialog => dialog.addEventListener('click', e => {
    const r = dialog.getBoundingClientRect();
    if (e.target === dialog && (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)) dialog.close();
  }));
  $$('button[data-palette]').forEach(b => b.addEventListener('click', () => { appearance.palette = b.dataset.palette; applyAppearance(); }));
  $$('button[data-bubbles]').forEach(b => b.addEventListener('click', () => { appearance.bubbles = b.dataset.bubbles; applyAppearance(); }));
  $('#text-size').addEventListener('input', e => { appearance.fontSize = Number(e.target.value); applyAppearance(); });
  $('#glass-switch').addEventListener('click', () => { appearance.glass = !appearance.glass; applyAppearance(); });
  $('#reset-appearance').addEventListener('click', () => { appearance = { ...defaults }; applyAppearance(); });

  const conversations = [
    { title:'把今天，慢慢说给你听。', subtitle:'留一点光，也留一点空白', messages:[
      { role:'ai', text:'回来啦。把外面的忙碌先放一放，今天想从哪件小事说起？', time:'08:12' },
      { role:'human', text:'想把这里换成舒服一点的样子。', time:'08:13' },
      { role:'ai', text:'那就留一点光，也留一点空白。\n\n壁纸柔和一点，消息清楚一点。打开这里的时候，就能慢慢松下来。', time:'08:13' },
      { role:'human', text:'嗯，像一个可以随时回来的小角落。', time:'08:14' },
      { role:'ai', text:'好。我们一点点把它变成喜欢的样子。', time:'08:14' }
    ] },
    { title:'周末，留给喜欢的事', subtitle:'散步、书，还有一杯热饮', messages:[
      { role:'human', text:'这个周末，想过得慢一点。', time:'10:02' },
      { role:'ai', text:'那就不排满。找一条安静的小路走走，带一本翻到一半的书。剩下的时间，留给临时想做的小事。', time:'10:02' }
    ] },
    { title:'想收好的小日常', subtitle:'把普通的一天，也好好留住', messages:[
      { role:'human', text:'路过花店，看见一束很好看的花。', time:'17:26' },
      { role:'ai', text:'这样的瞬间值得留一下。等以后回头看，会想起当时路边的风，和停下来多看了一眼的自己。', time:'17:26' }
    ] }
  ];
  let current = 0;
  let attachment = null;
  const urls = new Set();
  const input = $('#message-input');
  let toastTimer;
  function toast(message) {
    $('#toast').textContent = message; $('#toast').hidden = false;
    clearTimeout(toastTimer); toastTimer = setTimeout(() => { $('#toast').hidden = true; }, 3500);
  }
  function icon(name) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg','svg');
    const use = document.createElementNS('http://www.w3.org/2000/svg','use');
    use.setAttribute('href', `#i-${name}`); svg.setAttribute('aria-hidden','true'); svg.append(use); return svg;
  }
  function renderNavigation() {
    $('#conversations').replaceChildren();
    conversations.forEach((conversation,index) => {
      const button = document.createElement('button'); button.type = 'button'; button.className = 'conversation-item';
      button.setAttribute('aria-current', String(index === current));
      const title = document.createElement('strong'); title.textContent = conversation.title;
      const detail = document.createElement('small'); detail.textContent = conversation.subtitle;
      button.append(icon('chat'),title,detail);
      button.addEventListener('click', () => { rememberDraft(); current = index; renderConversation(); closeNav(); });
      $('#conversations').append(button);
    });
  }
  function makeMessage(message) {
    const article = document.createElement('article'); article.className = `message ${message.role}`;
    const meta = document.createElement('div'); meta.className = 'message-meta';
    const author = document.createElement('span'); author.textContent = message.role === 'human' ? '你' : '欧欧';
    const time = document.createElement('span'); time.textContent = message.time || '示例'; meta.append(author,time);
    const bubble = document.createElement('div'); bubble.className = 'bubble';
    if (message.image) { const img = document.createElement('img'); img.src = message.image.url; img.alt = message.image.name; bubble.append(img); }
    if (message.text) bubble.append(document.createTextNode(message.text));
    article.append(meta,bubble); return article;
  }
  function rememberDraft() { conversations[current].draft = input.value; conversations[current].attachment = attachment; }
  function renderConversation() {
    $('#conversation-title').textContent = conversations[current].title;
    $('#messages').replaceChildren(...conversations[current].messages.map(makeMessage));
    renderNavigation();
    input.value = conversations[current].draft || '';
    attachment = conversations[current].attachment || null; renderAttachment(); resizeInput();
    $('#message-scroll').scrollTop = 0;
  }
  function scrollLatest() { $('#message-scroll').scrollTop = $('#message-scroll').scrollHeight; }
  $('#new-chat').addEventListener('click', () => {
    rememberDraft(); conversations.unshift({ title:'新的一页', subtitle:'想说什么，都可以', messages:[{role:'ai',text:'新的一页。想从哪里开始？',time:'示例'}] });
    current = 0; renderConversation(); closeNav(); input.focus();
  });
  function resizeInput() {
    input.style.height = 'auto'; input.style.height = `${Math.min(input.scrollHeight,132)}px`;
    $('#send-button').disabled = !input.value.trim() && !attachment;
  }
  input.addEventListener('input', resizeInput);
  input.addEventListener('keydown', e => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.keyCode !== 229) {
      e.preventDefault(); if (!$('#send-button').disabled) $('#composer').requestSubmit();
    }
  });
  $('#composer').addEventListener('submit', e => {
    e.preventDefault(); const text = input.value.trim(); if (!text && !attachment) return;
    const now = new Intl.DateTimeFormat('zh-CN', {hour:'2-digit',minute:'2-digit',hour12:false}).format(new Date());
    const message = { role:'human', text, time:now, image:attachment };
    conversations[current].messages.push(message); $('#messages').append(makeMessage(message));
    input.value = ''; attachment = null; rememberDraft(); renderAttachment(); resizeInput(); scrollLatest();
    $('#emoji-tray').hidden = true; $('#emoji-toggle').setAttribute('aria-expanded','false');
    toast('示例消息已显示，仅保留在当前预览中');
  });
  $('#add-image').addEventListener('click', () => $('#image-input').click());
  $('#image-input').addEventListener('change', e => {
    const file = e.target.files[0]; e.target.value = ''; if (!file) return;
    if (!['image/jpeg','image/png','image/webp','image/gif'].includes(file.type) || file.size > 8 * 1024 * 1024) { toast('请选择 8 MB 以内的 JPG、PNG、WebP 或 GIF 图片'); return; }
    if (attachment) { URL.revokeObjectURL(attachment.url); urls.delete(attachment.url); }
    const url = URL.createObjectURL(file); urls.add(url); attachment = {url,name:file.name}; renderAttachment(); resizeInput();
  });
  function renderAttachment() {
    const preview = $('#attachment-preview'); preview.replaceChildren(); preview.hidden = !attachment; if (!attachment) return;
    const img = document.createElement('img'); img.src = attachment.url; img.alt = '待发送的本地图片';
    const label = document.createElement('span'); label.textContent = attachment.name;
    const remove = document.createElement('button'); remove.type = 'button'; remove.className = 'icon-button'; remove.setAttribute('aria-label','移除图片'); remove.append(icon('close'));
    remove.addEventListener('click', () => { URL.revokeObjectURL(attachment.url); urls.delete(attachment.url); attachment = null; rememberDraft(); renderAttachment(); resizeInput(); });
    preview.append(img,label,remove);
  }
  [['🤍','白色爱心'],['🌿','小叶子'],['🌙','月亮'],['☀️','太阳'],['🫶','爱心手势']].forEach(([emoji,label]) => {
    const b = document.createElement('button'); b.type = 'button'; b.textContent = emoji; b.setAttribute('aria-label',label);
    b.addEventListener('click', () => { input.setRangeText(emoji,input.selectionStart,input.selectionEnd,'end'); resizeInput(); input.focus(); $('#emoji-tray').hidden = true; $('#emoji-toggle').setAttribute('aria-expanded','false'); });
    $('#emoji-tray').append(b);
  });
  $('#emoji-toggle').addEventListener('click', () => { const open = $('#emoji-tray').hidden; $('#emoji-tray').hidden = !open; $('#emoji-toggle').setAttribute('aria-expanded',String(open)); });
  $('#model-button').addEventListener('click', () => $('#connection-dialog').showModal());
  $$('[data-provider]').forEach(b => b.addEventListener('click', () => {
    $('#model-label').textContent = b.dataset.provider;
    $$('[data-provider]').forEach(item => item.setAttribute('aria-pressed',String(item === b)));
    $('#connection-dialog').close();
  }));
  function closeNav() { $('#sidebar').classList.remove('open'); $('#nav-scrim').hidden = true; $('#open-nav').setAttribute('aria-expanded','false'); $('.chat').inert = false; $('#sidebar').inert = matchMedia('(max-width:760px)').matches; }
  $('#open-nav').addEventListener('click', () => { $('#sidebar').inert = false; $('#sidebar').classList.add('open'); $('#nav-scrim').hidden = false; $('#open-nav').setAttribute('aria-expanded','true'); $('.chat').inert = true; $('#close-nav').focus(); });
  $('#close-nav').addEventListener('click', () => { closeNav(); $('#open-nav').focus(); });
  $('#nav-scrim').addEventListener('click', () => { closeNav(); $('#open-nav').focus(); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && $('#sidebar').classList.contains('open')) { closeNav(); $('#open-nav').focus(); } });
  matchMedia('(max-width:760px)').addEventListener('change', closeNav);
  function updateViewport() { if (window.visualViewport) root.style.setProperty('--visible-height', `${window.visualViewport.height}px`); }
  if (window.visualViewport) { window.visualViewport.addEventListener('resize',updateViewport); updateViewport(); }
  window.addEventListener('pagehide', e => { if (!e.persisted) urls.forEach(url => URL.revokeObjectURL(url)); });
  closeNav(); renderConversation();
})();
