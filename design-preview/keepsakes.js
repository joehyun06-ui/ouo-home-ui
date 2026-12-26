/* Readers for two independently removable placements, shared source picker and editor. */
(() => {
  'use strict';
  const data = window.GuitingKeepsakeData, home = window.GuitingHomeData;
  const $ = id => document.getElementById(id);
  const dialog = $('keepsake-dialog'), page = $('keep-page'), heading = $('keep-heading');
  const add = $('keep-add'), back = $('keep-back'), status = $('keep-status');
  const names = {deep:'深度收藏', chapel:'礼拜堂'};
  const rules = {
    core:'可以编辑题名、附注和手写正文，也可以移出礼拜堂。',
    protected:'只能编辑附注。解除守护后才能改题名、手写正文或移出。',
    sealed:'仅可查看，扉页不显示题名和正文。解封后恢复守护。封存不加密，也不隐藏其他地方的副本。'
  };
  const serverNotice = '保存在归汀服务端，换设备登录也能查看。';
  let owner = null, repo = null, visit = 0, screen = 0, rows = [], partial = false;
  let legacy = [], offline = false, bubbles = null, bubbleSid;
  let space, selected, query, reading, goBack, dirty, busy, pending;
  function node(tag, cls, label) {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (label !== undefined) el.textContent = label;
    return el;
  }
  function button(label, run, cls) {
    const b = node('button',cls,label);
    b.type = 'button';
    b.onclick = () => { if (!busy && b.isConnected) run(); };
    return b;
  }
  function group(...children) {
    const el = node('div','keep-actions');
    el.append(...children);
    return el;
  }
  const muted = label => node('p','keep-caption',label);
  const date = iso => new Date(iso).toLocaleDateString('zh-CN',{year:'numeric',month:'long',day:'numeric'});
  const shorten = (s,n) => s.length > n ? s.slice(0,n).trimEnd() + '…' : s;
  const here = () => rows.filter(row => row.space === space);
  const match = (target,candidate) => rows.find(row => row.space === target &&
    data.address(target,row) === data.address(target,candidate));
  function visible(item) {
    const ref = data.origin(item), privacy = window.GuitingPrivacy;
    return !privacy.locked && !privacy.sensitive(ref.sessionId) && !privacy.sensitive(ref.conversationId);
  }
  function bind(next) {
    close();
    owner = next;
    const current = () => next === owner && !window.GuitingPrivacy.locked;
    repo = next && (next.keepsakeRepository || data.serverRepository(next, item => current() && visible(item),current));
  }
  function clear() {
    bubbles?.close(); bubbles = null;
    visit++; screen++;
    rows = []; legacy = []; offline = false; selected = null; query = ''; reading = null; goBack = null;
    dirty = busy = partial = false; pending = null;
    back.disabled = add.disabled = false;
    dialog.dataset.busy = 'false';
    page.replaceChildren(); status.replaceChildren();
  }
  function close() {
    if (dialog.open) dialog.close();
    clear();
  }
  function leave() {
    if (bubbles) return bubbles.back();
    if (busy || (dirty && !window.confirm('放弃尚未保存的修改？'))) return;
    if (goBack) goBack(); else close();
  }
  function show(view, previous, title = names[space]) {
    bubbles?.close(); bubbles = null;
    screen++;
    dirty = false; reading = null;
    goBack = previous;
    dialog.dataset.space = space;
    dialog.dataset.view = view;
    dialog.dataset.busy = 'false';
    add.hidden = view !== 'home' || offline;
    back.setAttribute('aria-label',previous ? '返回' : '关闭' + names[space]);
    heading.textContent = title;
    status.replaceChildren(); page.replaceChildren(); page.scrollTop = 0;
    heading.focus({preventScroll:true});
  }
  async function open(target, candidate, seed, sid) {
    if (!Object.hasOwn(names,target) || dialog.open || window.GuitingPrivacy.locked) return;
    clear(); space = target; bubbleSid = sid;
    const ticket = visit;
    show('opening',null);
    dialog.showModal();
    if (!owner) {
      const intro = frontispiece('连接归汀后再来这里', '这里的内容只对当前登录的账号可见。');
      intro.append(group(button('去连接',() => { close(); $('connection-dialog').showModal(); },'keep-primary')));
      page.append(intro); return;
    }
    page.append(muted('正在读取…'));
    try {
      const result = await repo.list();
      if (ticket !== visit || !dialog.open) return;
      rows = result.items; partial = result.partial; legacy = result.legacy || []; offline = !!result.offline;
      if (!offline && seed && space === 'deep') bubblePage(seed);
      else if (!offline && candidate && visible(candidate)) offer(candidate, null);
      else homePage();
    } catch {
      if (ticket !== visit || !dialog.open) return;
      show('unavailable',null);
      page.append(muted('暂时无法读取服务端记录，请检查连接后再试。'),
        button('重新读取',() => { close(); open(target,candidate,seed,sid); }));
    }
  }
  function frontispiece(title, caption) {
    const cover = node('div','keep-cover');
    if (space === 'chapel') {
      const emblem = node('img','keep-emblem');
      emblem.src = 'relic-assets/hero_chapel_medallion_hd.png';
      emblem.alt = '';
      cover.append(emblem);
    }
    cover.append(node('h3','',title),muted(caption));
    return cover;
  }
  function bubblePage(seed) {
    show('bubbles',homePage);
    const current = owner;
    bubbles = window.GuitingBubbles.mount({owner,page,heading,status,home:homePage,close,seed,sid:bubbleSid,
      active:() => dialog.open && owner === current && !window.GuitingPrivacy.locked});
  }
  function homePage() {
    show('home', null);
    if (space === 'deep' && !offline && window.GuitingBubbles)
      page.append(window.GuitingBubbles.tabs(false,homePage,() => bubblePage()));
    const items = here();
    if (partial) page.append(muted('部分记录暂时无法读取，已保留原数据。'));
    if (offline) page.append(muted('离线阅读 · 仅显示上次同步的内容，联网后可修改。'),
      group(button('重新连接',() => { close(); open(space); })));
    const local = legacy.filter(item => item.space === space);
    if (local.length) page.append(group(button('查看本机旧记录 · ' + local.length,migrationList,'keep-link')));
    if (offline && !items.length) {
      page.append(frontispiece('暂无离线副本','重新连接后，可查看服务端的记录。'));
    } else if (!items.length) {
      const chapel = space === 'chapel';
      const cover = chapel ? frontispiece('我们共同守住的事','这里还空着。可以从一句约定开始。')
        : frontispiece('还没有深度收藏','从收藏里选一段话，或亲手写下一刻。');
      cover.append(group(button(chapel ? '写下第一句约定' : '亲手写下', writeNew,'keep-primary'),
        button(chapel ? '从已有内容选取' : '从收藏选取', () => picker())));
      page.append(cover);
    } else if (space === 'chapel') {
      chapelPage(items);
    } else {
      deepList(items);
    }
    if (!offline) page.append(node('p','keep-local',serverNotice));
  }
  function migrationList() {
    show('migration',homePage,'本机旧记录');
    page.append(muted('这些记录还只在这台设备上。逐条查看并确认迁移，退出登录前请先处理。'));
    const list = node('ol','keep-list');
    for (const item of legacy.filter(row => row.space === space)) {
      const li = node('li'), b = button('',() => detail(item,migrationList,true));
      b.append(muted((item.level ? data.levels[item.level] + ' · ' : '') + date(item.createdAt)),
        node('strong','',item.level === 'sealed' ? '查看封存' : item.title));
      li.append(b); list.append(li);
    }
    page.append(list);
  }
  function chapelPage(items) {
    const i = Math.max(0,items.findIndex(item => item.id === selected));
    const item = items[i], sealed = item.level === 'sealed';
    selected = item.id;
    const caption = {sealed:'打开后仅可阅读。',protected:'这份约定正在守护中。'};
    const cover = frontispiece(sealed ? '此处已封存' : shorten(item.title,64),
      caption[item.level] ?? (item.title === data.content(item) ? '' : shorten(data.content(item),90)));
    cover.querySelector('h3').before(node('p','keep-inscription',data.levels[item.level] + '  ·  ' + date(item.createdAt)));
    cover.append(group(button(sealed ? '查看封存' : '展开阅读',() => detail(item),'keep-primary')));
    page.append(cover);
    if (items.length < 2) return;
    const turn = delta => { selected = items[(i + delta + items.length) % items.length].id; homePage(); };
    const pager = group(button('上一件',() => turn(-1)),button('目录  ' + (i+1) + ' / ' + items.length,() => {
      show('index',homePage,'礼拜堂 · 目录');
      const list = node('ol','keep-list');
      for (const entry of items) {
        const li = node('li'), b = button('',() => { selected = entry.id; homePage(); });
        b.append(muted(data.levels[entry.level] + ' · ' + date(entry.createdAt)),
          node('strong','',entry.level === 'sealed' ? '此处已封存' : entry.title));
        li.append(b); list.append(li);
      }
      page.append(list);
    }),button('下一件',() => turn(1)));
    pager.classList.add('keep-pager'); page.append(pager);
  }
  function description(item) {
    const ref = item.source.reference;
    if (!ref) return item.source.kind === 'memory' ? '对话记忆 · ' + item.source.asOf : '手写';
    if (ref.version === 3) return '别处的我们 · ' + ref.title;
    return (ref.role === 'ai' ? '晏川' : '你') + ' · ' +
      ({snippet:'聊天片段',images:'图片消息',message:'聊天原文',long:'长消息'})[home.category(ref)];
  }
  function line(item, click, meta) {
    const li = node('li'), b = button('',click);
    b.append(muted(meta),node('strong','',shorten(item.title || '未题名',72)),
      node('span','keep-excerpt',shorten(data.content(item),105)));
    li.append(b);
    return li;
  }
  function search(items, render, placeholder, initial = '') {
    const field = node('input','keep-search');
    field.type = 'search'; field.placeholder = placeholder; field.autocomplete = 'off';
    field.setAttribute('aria-label',placeholder); field.value = initial;
    const list = node('ol','keep-list'), result = muted('');
    function filter() {
      const q = window.GuitingFeel.searchValue(field).trim().toLocaleLowerCase();
      const shown = items.filter(item => !q || [item.title,item.note,data.content(item),description(item)]
        .some(part => part?.toLocaleLowerCase().includes(q)));
      result.textContent = shown.length ? '' : '没有找到匹配的内容。';
      list.replaceChildren(...shown.map(render));
    }
    window.GuitingFeel.bindSearch(field,filter); filter();
    page.append(field,result,list);
    return field;
  }
  function deepList(items) {
    const field = search(items,item => line(item,() => {
      const top = page.scrollTop;
      query = window.GuitingFeel.searchValue(field);
      detail(item,() => { homePage(); page.scrollTop = top; });
    },date(item.createdAt) + '   ·   ' + description(item)), '搜索题名、正文或附注', query);
  }
  function writeNew() { editor(data.written(),null,homePage); }
  async function picker(source = 'saved') {
    show('picker',homePage,'加入' + names[space]);
    const ticket = screen;
    page.append(group(button('亲手写下',writeNew,'keep-primary')));
    if (space === 'chapel') {
      const tabs = group();
      for (const [key,label] of [['saved','普通收藏'],['deep','深度收藏']]) {
        const tab = button(label,() => picker(key));
        tab.setAttribute('aria-pressed',String(source === key));
        tabs.append(tab);
      }
      page.append(tabs);
    } else page.append(node('h3','keep-subtitle','从收藏选取'));
    let candidates;
    if (source === 'saved') {
      try {
        candidates = await repo.candidates();
        if (ticket !== screen || !dialog.open) return;
      } catch {
        if (ticket === screen) page.append(muted('暂时读不到本机收藏。'),button('重试',() => picker(source)));
        return;
      }
    } else candidates = rows.filter(item => item.space === 'deep');
    if (!candidates.length) {
      page.append(muted(source === 'saved' ? '这里还没有可选的收藏。在聊天消息菜单里点「收藏消息」，或在「别处的我们」里收藏长文。' : '还没有可以选取的深度收藏。'));
      return;
    }
    search(candidates,item => line(item,() => offer(item,() => picker(source)),
      description(item) + (match(space,item) ? ' · 已加入' : '')),'搜索可选内容');
  }
  function offer(candidate, previous) {
    const existing = match(space,candidate);
    if (existing) {
      if (existing.level === 'sealed') { selected = existing.id; homePage(); }
      else detail(existing,previous);
      status.textContent = '这一件已经在' + names[space] + '里了。';
    } else editor(candidate,null,previous);
  }
  function sourceInfo(item) {
    const details = node('details','keep-source');
    details.append(node('summary','','查看来源'));
    if (item.id) details.append(muted('条目编号'),node('code','',item.id));
    const ref = item.source.reference;
    if (ref) {
      details.append(muted(ref.title + ' · ' + (ref.version === 3 ? '版本 ' + ref.source.n : '消息 ' + ref.source.messageId)));
      if (ref.source.range) details.append(muted('原文片段 ' + ref.source.range.start + ' – ' + ref.source.range.end));
    }
    details.append(muted('来源编号'));
    for (const id of new Set([item.source_id,...item.source_ids])) details.append(node('code','',id));
    return details;
  }
  async function follow(item) {
    const ticket = screen, ref = item.source.reference;
    const active = () => ticket === screen && dialog.open && visible(item);
    if (!active()) return;
    status.textContent = '正在核对原文…';
    try {
      if (ref.version === 3) await window.GuitingWorldReader.open(ref,active);
      else await owner.openReference(ref,active);
      if (active()) status.replaceChildren();
    } catch (error) {
      if (!active()) return;
      status.textContent = ({reference_busy:'请等当前操作结束后再打开。',reference_offline:'原文尚未缓存，请联网后再试。',
        reference_changed:'原文或会话已变化，仍保留收藏时的记录。',reference_missing:'原文已不可用，仍保留收藏时的记录。'})[error.message] || '暂时无法定位原文，请稍后重试。';
    }
  }
  function detail(item, previous = homePage, migrating = false) {
    show('detail',previous);
    reading = item;
    const can = data.permissions(item), ref = item.source.reference;
    const article = node('article','keep-reading');
    article.append(node('p','keep-inscription',(item.level ? data.levels[item.level] + ' · ' : '') + date(item.createdAt)),
      node('h3','',item.title),muted(description(item)),node('p','keep-text',data.content(item)));
    if (item.note) article.append(node('div','keep-note',item.note));
    if (ref) {
      if (ref.version === 2 || ref.hasAttachments) article.append(muted('附件只保留原文位置。'));
      article.append(button(ref.version === 3 ? '打开原版' : '回到原文',() => follow(item),'keep-link'));
    }
    article.append(sourceInfo(item));
    page.append(article);
    if (offline) {
      page.append(muted('离线阅读中，联网后重新打开即可修改或迁移。'));
      return;
    }
    if (migrating) {
      page.append(muted('确认后，正文、附注、来源和保护层级将保存到归汀服务端。其他登录设备也能查看。封存不加密。'),
        group(button('确认迁移到服务端',() => save(() => repo.migrate(item),item,'已保存到服务端。',true),'keep-primary')));
      return;
    }
    const actions = group();
    if (space === 'deep' && ref?.version === 1 && !ref.hasAttachments &&
        window.GuitingBubbles?.available(owner,ref.source.sessionId))
      actions.append(button('存成泡泡',() => bubblePage(ref.source)));
    if (can.note) actions.append(button(can.title ? '编辑' : '编辑附注',() => editor(item,item,() => detail(item,previous)),'keep-primary'));
    if (item.space === 'deep') {
      actions.append(button(match('chapel',item) ? '在礼拜堂查看' : '加入礼拜堂',() => {
        space = 'chapel';
        offer(item,() => { space = 'deep'; detail(item,previous); });
      }));
    } else {
      page.append(muted(rules[item.level]));
      const choices = {core:{protected:'设为守护',sealed:'封存'},protected:{core:'解除守护',sealed:'封存'},sealed:{protected:'解封'}};
      for (const [level,label] of Object.entries(choices[item.level])) actions.append(
        button(label,() => confirmChange(item,label,level,previous)));
    }
    page.append(actions);
    if (can.remove) page.append(group(button('移出' + names[space],() => confirmChange(item,'移出' + names[space],null,previous),'keep-remove')));
  }
  function confirmChange(item, label, level, previous) {
    const cancel = () => detail(item,previous);
    show('confirm',cancel);
    const notice = level ? rules[level] : '只移除这里的这一份，其他地方的记录会保留。若这是唯一的手写副本，移出后将无法恢复。';
    const info = frontispiece('确认' + label + '？',notice);
    info.append(group(button('取消',cancel),button('确认' + label,() =>
      save(() => repo.update(item,level ? 'level' : 'remove',level), item, level ? '已' + label : '已移出' + names[space]),'keep-primary')));
    page.append(info);
  }
  function editor(source, item, previous) {
    show('edit',previous,(item ? '编辑' : '加入') + names[space]);
    const form = node('form','keep-editor');
    const fields = {}, manual = source.source.kind === 'manual';
    const allow = item ? data.permissions(item) : {title:true,text:manual};
    function field(name,label,value,limit,placeholder,lines) {
      const wrap = node('label','',label);
      const input = node(lines ? 'textarea' : 'input');
      input.name = name; input.value = value || ''; input.maxLength = limit; input.placeholder = placeholder;
      input.autocomplete = 'off';
      if (lines) input.rows = lines;
      fields[name] = input; wrap.append(input); form.append(wrap);
    }
    if (allow.title) field('title','题名',source.title,240,'可留空，取正文第一行');
    else form.append(node('h3','keep-subtitle',source.title));
    if (allow.text) field('text','正文',source.text,12000,space === 'chapel' ? '我们想一起守住的事…' : '想留下的那一刻…',6);
    else form.append(muted(description(source) + ' · 原文只读'),node('p','keep-preview',shorten(data.content(source),360)));
    field('note','附注（可选）',item?.note,2000,'记下它对你的意义…',3);
    let level = 'core';
    if (!item && space === 'chapel') {
      const tiers = group(), hint = muted(rules[level]);
      function choose(key) {
        level = key; hint.textContent = rules[level];
        for (const b of tiers.children) b.setAttribute('aria-pressed',String(b.dataset.level === key));
      }
      for (const [key,label] of Object.entries(data.levels)) {
        const b = button(label,() => { choose(key); dirty = true; });
        b.dataset.level = key; tiers.append(b);
      }
      choose(level);
      form.append(tiers,hint);
      if (source.space === 'deep') form.append(muted('单独保留一份正文和来源，深度收藏的附注不会带入。'));
    }
    const submit = node('button','keep-primary',item ? '保存修改' : '确认加入');
    submit.type = 'submit';
    form.append(group(submit),node('p','keep-local',serverNotice));
    form.oninput = () => { dirty = true; status.replaceChildren(); };
    form.onsubmit = event => {
      event.preventDefault();
      if (busy) return;
      if (fields.text && !fields.text.value.trim()) {
        status.textContent = '请先写下正文。'; fields.text.focus(); return;
      }
      const values = Object.fromEntries(Object.entries(fields).map(([key,input]) => [key,input.value]));
      save(() => item ? repo.update(item,'edit',values) : repo.add(space,source,values,level),item,
        item ? '修改已保存。' : '已加入' + names[space] + '。');
    };
    page.append(form);
  }
  async function save(operation, old, message, migrating = false) {
    const ticket = visit;
    dialog.dataset.busy = 'true'; busy = true;
    const controls = [...dialog.querySelectorAll('button,input,textarea')];
    controls.forEach(el => el.disabled = true);
    status.textContent = '正在保存…';
    try {
      pending = operation();
      const item = await pending;
      if (ticket !== visit || !dialog.open) return;
      if (migrating) legacy = legacy.filter(row => row.id !== old.id);
      rows = rows.filter(row => row.id !== old?.id);
      if (item) {
        rows.unshift(item);
        rows.sort((a,b) => b.createdAt.localeCompare(a.createdAt));
      }
      selected = item?.id; query = '';
      if (!item || item.level === 'sealed') homePage();
      else detail(item);
      status.textContent = message;
    } catch (e) {
      if (ticket !== visit || !dialog.open) return;
      status.textContent = e.message === 'conflict' ?
        (migrating ? '两处记录有差异。没有覆盖服务端，请保留本机原件并核对。' : '其他设备或页面已修改这条记录。请重新打开后核对。') :
        e.message === 'limit' ? '内容过大或空间已满，请检查后重试。' :
        (migrating ? '迁移未完成，已保留本机原件。请重新打开核对。' : '没收到服务端的保存确认。请重试或重新打开核对。');
    } finally {
      if (ticket === visit) {
        busy = false; pending = null; dialog.dataset.busy = 'false';
        controls.forEach(el => el.disabled = false);
      }
    }
  }
  back.onclick = leave; add.onclick = () => { if (!busy) picker(); };
  dialog.addEventListener('cancel',e => { e.preventDefault(); leave(); });
  dialog.addEventListener('close',() => { if (!dialog.open) clear(); });
  dialog.addEventListener('click',e => { if (e.target === dialog) { e.stopImmediatePropagation(); leave(); } },true);
  for (const event of ['guiting:page-change','guiting:privacy-change','pagehide']) window.addEventListener(event,close);
  window.addEventListener('guiting:auth-change',e => { if (!e.detail?.connected) close(); });
  document.addEventListener('visibilitychange',() => {
    if (bubbles && document.hidden) dialog.dataset.shield = 'true';
    else delete dialog.dataset.shield;
    if (document.hidden && reading?.level === 'sealed') homePage();
  });
  window.addEventListener('storage',e => {
    if (dialog.open && owner && e.key === owner.storage.keepsakeSignal && !busy && !bubbles) {
      if (dirty) status.textContent = '其他页面的记录有变化，保存时将再核对。';
      else { close(); window.GuitingPreview.toast('记录已更新，请重新打开。'); }
    }
  });
  window.GuitingKeepsakes = Object.freeze({bind,open,collect:seed=>open('deep',null,seed),async logoutNotice() {
    if (!owner) return '';
    try {
      const count = (await owner.storage.loadKeepsakes()).length;
      return count ? '还有 ' + count + ' 条本机旧记录，退出将清除这些原件。可先取消退出，在深度收藏或礼拜堂中查看并迁移。\n\n' : '';
    } catch { return '暂时无法检查旧记录，未迁移的本机原件会随退出清除。\n\n'; }
  },async prepareUpdate() {
    if (dirty || bubbles?.busy()) throw Error('update_storage');
    if (busy) await pending;
  }});
})();
