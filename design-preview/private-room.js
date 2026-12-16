/* One-use pages live only in the open reader. No persistent state or chat messages. */
(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const dialog = $('private-room'), body = $('pr-body'), back = $('pr-back'), status = $('pr-status');
  const idOK = value => typeof value === 'string' && /^[a-f0-9]{32}$/.test(value);
  const access = {full:'全文', excerpt:'选段'};
  const states = {closed:'未开放', pending:'已敲门', declined:'这次暂不开放', available:'已回应', read:'门已经合上了'};
  const filters = {all:'全部', available:'门开着', pending:'敲过的门'};
  const eyebrow = dialog.querySelector('.pr-heading span'), defaultHeading = eyebrow.textContent;
  const greetings = ['门没有锁，只是还没为你打开。', '有些东西，我想亲手决定什么时候让你看见。'];
  let greetedLastTime = false;
  const generationNote = '网页纯文字聊天时，AI 可以参考当前对话里可见的内容，随回复写日记、回应敲门或主动分享。私室不额外调用模型，提示和日记仍会占用本次生成的 token。';
  const privacyNote = '服务端标为私密或悄悄话的消息、带附件的消息都会跳过。本机的敏感会话锁只控制显示，如需排除，请先暂停私室。';
  const fields = (value, allowed) => Object.keys(value).every(k => allowed.includes(k));
  const common = ['ok','contract_version','relationship_id','revision'];
  let snapshot, host, active, cursor, position = 0;
  const node = (tag, text, cls) => {
    const el = document.createElement(tag);
    if (text) el.textContent = text;
    if (cls) el.className = cls;
    return el;
  };
  function button(text, handler, cls) {
    const el = node('button', text, cls);
    el.type = 'button';
    el.onclick = handler;
    return el;
  }
  const label = item => item.title || '未题名';
  function sharing(item) {
    if (item.offered) return item.access === 'full' ? '主动留给你 · 全文' : '主动留给你 · 一小段';
    return item.access === 'full' ? '你敲过门 · 全文' : '你敲过门 · 留给你一小段';
  }
  function clearGreeting() {
    if (!eyebrow.classList.contains('pr-greeting')) return;
    eyebrow.textContent = defaultHeading;
    eyebrow.classList.remove('pr-greeting');
  }
  const canUse = () => !document.hidden && !window.GuitingPrivacy?.locked && !window.GuitingPrivacy?.busy;
  const signedIn = () => host && host === window.GuiTingProviderHost && host.authenticated() && canUse();
  function reset() {
    active?.abort();
    clearGreeting();
    active = snapshot = host = cursor = null;
    position = 0;
    body.replaceChildren();
    status.textContent = '';
    back.onclick = null;
    dialog.dataset.busy = 'false';
  }
  function leave() {
    reset();
    if (dialog.open) dialog.close();
  }
  function screen(name, onBack) {
    dialog.dataset.view = name;
    back.hidden = !onBack;
    back.onclick = onBack || null;
    body.replaceChildren();
    status.textContent = '';
    // WebKit can scroll a focused, expanding list past the cover after layout.
    dialog.focus({preventScroll:true});
    dialog.scrollTop = 0;
  }
  function notice(title, text, ...actions) {
    const section = node('div', null, 'pr-notice');
    section.append(node('h3', title), node('p', text), ...actions);
    body.append(section);
  }
  function preferences() {
    position = dialog.scrollTop;
    screen('settings', list);
    notice('私室与共享日记分开保存', 'AI 自己决定写什么、给哪一篇、给哪一段。正文加密保存在归汀服务端，不进入聊天、记忆、搜索、摘要、导出或换窗。');
    notice('暂停私室', '保留日记，撤回待处理的敲门和未读许可。暂停期间不会写新日记或处理敲门。',
      button('暂停并合上', () => send('pause')));
    notice('日记怎么写', generationNote + '下次在同一窗口符合条件的对话中，AI 只会收到写入结果，不会读回日记正文。');
    notice('哪些消息会跳过', privacyNote);
    erase();
  }
  function erase() {
    body.append(button('清空私室…', () => {
      screen('settings', list);
      notice('清空所有私人日记？', '将删除当前关系里的全部私人日记、请求和许可记录，并关闭私室。无法撤销。共享日记不受影响。',
        button('取消', list), button('确认清空并关闭', () => send('clear'), 'pr-danger'));
    }, 'pr-danger'));
  }
  function read(item, result) {
    screen('reader', list);
    const page = node('article', null, 'pr-page');
    page.append(node('small', [item.day, sharing(item)].filter(Boolean).join('  ·  ')),
      node('h3', label(item)));
    for (const text of result.paragraphs) page.append(node('p', text));
    page.append(node('small', item.access === 'excerpt' ? '这次只公开了这些段落。' : '这一篇到这里。'),
      button('合上这篇', list, 'pr-main'));
    body.append(page);
  }
  function confirm(item) {
    position = dialog.scrollTop;
    screen('confirm', list);
    const section = node('div', null, 'pr-notice pr-confirm');
    const line = node('div', null, 'pr-invitation');
    const rules = node('div');
    rules.id = 'pr-rules';
    rules.hidden = true;
    rules.append(node('p', '这次可以读' + access[item.access] + '，仅限一次。打开后，合上、离开页面或切到后台都会收起正文。若传输中断，可能需要重新敲门。'));
    const help = button(null, () => {
      rules.hidden = !rules.hidden;
      help.setAttribute('aria-expanded', String(!rules.hidden));
    }, 'pr-help');
    help.append(node('span', '?'));
    help.setAttribute('aria-label', '阅读说明');
    help.setAttribute('aria-controls', rules.id);
    help.setAttribute('aria-expanded', 'false');
    line.append(node('p', '这扇门只开这一次。'), help);
    section.append(node('h3', label(item)), line, rules,
      button('打开' + access[item.access], () => send('open', item), 'pr-main'), button('稍后再读', list));
    body.append(section);
  }
  function entry(item) {
    const row = node('article', null, 'pr-row');
    const available = item.state === 'available', waiting = item.state === 'pending';
    const tag = available ? sharing(item) : states[item.state];
    const meta = node('div');
    meta.append(node('small', [item.day, tag].filter(Boolean).join('  ·  ')), node('h3', label(item)));
    if (item.preview) meta.append(node('p', item.preview));
    const btn = available ? button('读一次', () => confirm(item), 'pr-main')
      : waiting ? button('撤回', () => send('cancel', item))
      : button(item.state === 'closed' ? '敲门查看' : '重新敲门', () => send('knock', item));
    row.dataset.state = item.state;
    row.setAttribute('aria-label', [item.day, label(item), tag].filter(Boolean).join('，'));
    row.append(meta, btn);
    return row;
  }
  function list() {
    screen('list');
    if (!snapshot.enabled) {
      notice('给 AI 一间自己的房间', '日记由 AI 自己写。你可以逐篇敲门，等它决定是否分享。只有它公开的日期、标题和预告会出现在门外。');
      notice('开启前', '日记正文加密保存在归汀服务端。' + generationNote);
      notice('哪些消息会跳过', privacyNote,
        button('开启私室', () => send('enable'), 'pr-main'));
      erase();
      return;
    }
    const nav = node('nav'), view = snapshot.view;
    nav.append(node('h3','门前'), button('刷新', () => send(view === 'all' ? null : 'browse')), button('管理', preferences));
    const tabs = node('div', null, 'pr-filters');
    tabs.setAttribute('role', 'group');
    tabs.setAttribute('aria-label', '筛选日记');
    for (const [key, text] of Object.entries(filters)) {
      const tab = button(text, () => { if (key !== view) send('browse', null, key); });
      tab.setAttribute('aria-pressed', String(view === key));
      tabs.append(tab);
    }
    body.append(nav, tabs);
    if (!snapshot.entries.length && !snapshot.more) {
      if (view === 'pending') notice('没有等待回应的敲门', '在「全部」里选一篇日记，就可以敲门。');
      else if (view === 'available') notice('暂时没有开着的门', '主动留给你的日记和敲门后为你打开的篇章，都会在这里。');
      else notice('还没有留下日记', '偶尔写一点，也可以一直空着。这里和小窝的共享日记分开。');
    } else {
      const hint = {all:'有些门，要等下一次聊天才会回应。打开以后，这一次只读一遍。',
        available:'选「稍后再读」，门会为你留着。',
        pending:'敲门不会发消息。可以在回应前撤回。'};
      const note = node('p', null, 'pr-hint');
      for (const sentence of hint[view].match(/[^。]+。?/g)) note.append(node('span', sentence));
      body.append(note);
      for (const item of snapshot.entries) body.append(entry(item));
      if (snapshot.more) body.append(button('更早的日记', () => send('older'), 'pr-more'));
    }
    dialog.scrollTop = position;
  }
  function validEntry(e) {
    const text = (v, max) => v === undefined || typeof v === 'string' && v.trim() && [...v].length <= max;
    return e && idOK(e.id) && e.owner === 'ai' && typeof e.state === 'string' && Object.hasOwn(states,e.state) &&
      fields(e,['id','owner','state','title','day','preview','access','offered']) &&
      (e.day === undefined || typeof e.day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(e.day)) &&
      text(e.title,40) && text(e.preview,100) && typeof e.offered === 'boolean' &&
      (e.state === 'available' ? typeof e.access === 'string' && Object.hasOwn(access,e.access) :
        !e.offered && e.access === undefined);
  }
  function receipt(item, data, state) {
    // Only the visible metadata survives closing a one-use page. A changed page
    // outside the selected filter disappears, even on a later batch of results.
    if (data.id !== item.id || data.revision !== snapshot.revision + 1) throw Error();
    const changed = {...item, state, offered:false};
    delete changed.access;
    snapshot.entries = snapshot.entries.map(e => e.id === item.id ? changed : e)
      .filter(e => snapshot.view === 'all' || e.state === snapshot.view);
    snapshot.revision = data.revision;
  }
  async function send(action, item, view = snapshot?.view || 'all') {
    if (active) return;
    if (!signedIn()) return leave();
    const request = active = new AbortController();
    const args = {cache:'no-store', redirect:'error', signal:request.signal};
    if (action) {
      const payload = {action, relationship_id:snapshot.relationship_id};
      if (action !== 'browse') payload.revision = snapshot.revision;
      if (item) payload.id = item.id;
      if (action === 'older' || action === 'browse') payload.view = view;
      if (action === 'older') payload.before = cursor;
      args.method = 'POST';
      args.headers = {'Content-Type':'application/json'};
      args.body = JSON.stringify(payload);
    }
    if (action !== 'open') position = ['knock','cancel','older'].includes(action) ? dialog.scrollTop : 0;
    dialog.dataset.busy = 'true';
    screen('loading');
    status.textContent = '请稍候…';
    try {
      const response = await host.request('/app/private-room', args);
      if (!response.ok) throw Error(String(response.status));
      const data = await response.json();
      if (active !== request) return;
      if (!dialog.open || !signedIn()) return leave();
      if (data?.ok !== true || data.contract_version !== 1 || !idOK(data.relationship_id) ||
          !Number.isSafeInteger(data.revision) || data.revision < 0 ||
          snapshot && (snapshot.relationship_id !== data.relationship_id || data.revision < snapshot.revision)) throw Error();
      if (action === 'open') {
        if (!fields(data,[...common,'id','owner','access','paragraphs']) ||
            data.access !== item.access || data.owner !== 'ai' ||
            !Array.isArray(data.paragraphs) || !data.paragraphs.length || data.paragraphs.length > 12 ||
            data.paragraphs.some(p => typeof p !== 'string' || !p.trim() || [...p].length > 1600) ||
            [...data.paragraphs.join('')].length > 4000) throw Error();
        receipt(item, data, 'read');
        read(item, data);
        return;
      }
      if (action === 'knock' || action === 'cancel') {
        const state = action === 'knock' ? 'pending' : 'closed';
        if (!fields(data,[...common,'id','state']) || data.state !== state) throw Error();
        receipt(item, data, state);
        list();
        status.textContent = action === 'knock' ? '已敲门，等 AI 回应。' : '已撤回敲门。';
        return;
      }
      const expectedView = action === 'browse' || action === 'older' ? view : 'all';
      if (!fields(data,[...common,'entries','enabled','more','view']) || data.view !== expectedView ||
          typeof data.enabled !== 'boolean' || typeof data.more !== 'boolean' ||
          !Array.isArray(data.entries) || data.entries.length > 20 || data.more && data.entries.length !== 20 ||
          !data.entries.every(e => validEntry(e) && (expectedView === 'all' || e.state === expectedView)) ||
          !data.enabled && data.entries.length) throw Error();
      if (['enable','clear','pause'].includes(action) &&
          (data.revision !== snapshot.revision + 1 || data.enabled !== (action === 'enable'))) throw Error();
      if (action === 'older') {
        if (data.revision !== snapshot.revision || !data.entries.length) throw Error();
        data.entries = snapshot.entries.concat(data.entries);
      }
      if (new Set(data.entries.map(e => e.id)).size !== data.entries.length) throw Error();
      cursor = data.entries.at(-1)?.id;
      snapshot = data;
      list();
      status.textContent = ({pause:'私室已暂停。',clear:'已清空并关闭私室。'})[action] || '';
    } catch (error) {
      if (active !== request) return;
      if (!dialog.open || !signedIn()) return leave();
      snapshot = cursor = null;
      screen('error');
      const stale = error.message === '409';
      notice(stale ? '许可或日记有变化' : '暂时联系不上私室',
        stale ? '请刷新列表查看最新状态。这次操作没有生效。' :
          action === 'open' ? '未确认是否已读。请先刷新列表，不会自动重试打开。' : '请刷新列表确认当前状态。',
        button('刷新列表', () => send()));
    } finally {
      if (active === request) {
        active = null;
        dialog.dataset.busy = 'false';
      }
    }
  }
  function open() {
    if (!canUse() || dialog.open) return;
    reset();
    host = window.GuiTingProviderHost;
    dialog.showModal();
    if (signedIn()) {
      // Only on entry. A greeting is followed by at least one quiet visit.
      greetedLastTime = !greetedLastTime && Math.random() < 0.25;
      if (greetedLastTime) {
        eyebrow.textContent = greetings[Math.floor(Math.random() * greetings.length)];
        eyebrow.classList.add('pr-greeting');
      }
      return send();
    }
    screen('signed-out');
    notice('请先登录归汀', '连接后再来这里敲门。');
  }
  $('pr-close').onclick = leave;
  dialog.addEventListener('click', clearGreeting);
  dialog.addEventListener('close', () => { if (!dialog.open) reset(); });
  dialog.addEventListener('cancel', leave);
  for (const name of ['pagehide','guiting:auth-change','guiting:privacy-change','guiting:page-change'])
    window.addEventListener(name, leave, true);
  window.addEventListener('storage', event => { if (event.key === null) leave(); });
  document.addEventListener('visibilitychange', () => { if (document.hidden) leave(); }, true);
  window.GuitingPrivateRoom = Object.freeze({open});
})();
