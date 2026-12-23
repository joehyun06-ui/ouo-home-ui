/* Account-wide Markdown. Only open a body on demand. Never cache it in browser storage. */
(() => {
  'use strict';
  const $ = s => document.querySelector(s);
  const dialog = $('#core-dialog'), main = $('#core-main'), actions = $('#core-actions');
  const back = $('#core-back'), refresh = $('#core-refresh'), close = $('#core-close');
  const input = $('#core-import'), heading = $('#core-title'), notice = $('#core-notice');
  const markdownTypes = input.accept, zip = window.GuitingSkillZip;
  const host = () => window.GuiTingProviderHost;
  const limit = 64 * 1024, bytes = text => new TextEncoder().encode(text).length;
  const names = {prompt:'Prompt', profile:'Profile', skill:'Skills'};
  const labels = {prompt:'全局提示词', profile:'个人与关系档案', skill:'按需技能'};
  const intros = {
    prompt:'写下你希望晏川怎样与你聊天。启用后，所有窗口从下一条消息开始使用。',
    profile:'记录你和晏川的称呼、偏好与共同经历。启用后，所有窗口从下一条消息开始使用。',
    skill:'每份文件写一个技能。启用后，在聊天工具里选用，或用 /[技能名] 开头。只在当轮读取说明，不运行代码。'
  };
  const errors = {
    login:'请先到「设置 → 模型与连接」登录归汀。', large:'每份 Markdown 最多 64 KiB。',
    type:'请选择 .md 或 .markdown 文件。', utf8:'无法读取，请用 UTF-8 编码保存 Markdown。',
    zipType:'请选择 .zip 格式的技能包。', zipLarge:'ZIP 文件最多 10 MiB。', zipCount:'ZIP 内的文件和文件夹合计不能超过 512 个。',
    zipInvalid:'ZIP 不完整或文件校验失败，请重新打包后再试。', zipLocked:'请先去除 ZIP 的密码保护。',
    zipPath:'包内有重名文件、链接或无效路径，请整理后再试。', zipMissing:'没有找到 SKILL.md，请检查技能包内的文件名。',
    zipFormat:'请使用普通 ZIP 压缩（存储或 Deflate），不支持分卷。', zipBrowser:'此浏览器无法解压，请更新浏览器或改用 .md。',
    zipBudget:'合并后超过 64 KiB，请取消勾选部分资料。', zipRead:'无法读取 ZIP，请重新选择文件。',
    duplicate:'这一类里已有同名文件，请换个名称。', full:'最多可保存 64 份文件，请先整理旧文件。',
    budget:'已启用的 Prompt 和 Profile 合计最多 64 KiB。请缩短正文或先停用其他文件。',
    title:'请输入 1 至 80 字的名称，不含斜杠、反斜杠和方括号。', body:'请填写有效的 Markdown 正文。',
    changed:'这份文件已在别处更改。请刷新列表后再试。', missing:'文件已被移除，请刷新列表。',
    invalid:'请检查名称与正文，再试一次。', storage:'服务器暂时无法读写，请稍后重试。',
    network:'暂时无法连接服务器，请检查网络后重试。', uncertain:'未收到保存确认。请先下载草稿，再刷新列表核对。'
  };
  let files = [], category = 'prompt', owner, session, picking = false, fromChat = false;
  let draft = null, job = null, generation = 0, pendingImport;
  const dirty = () => !!draft && draft.dirty;
  const canLeave = () => !dirty() || window.confirm('还有未保存的修改。放弃这些修改吗？');
  const id = () => crypto.randomUUID().replaceAll('-', '');
  const valid = () => dialog.open && owner === host() && owner?.authenticated() && !window.GuitingPrivacy?.locked;
  function el(tag, cls, text) {
    const node = document.createElement(tag);
    if (cls) node.className = 'core-' + cls;
    if (text != null) node.textContent = text;
    return node;
  }
  function button(text, run, cls) {
    const node = el('button', cls, text);
    node.type = 'button';
    node.onclick = run;
    return node;
  }
  function say(text = '', warn = false) {
    notice.textContent = text;
    notice.dataset.warn = String(warn);
  }
  function busy(on, writing = false) {
    main.inert = actions.inert = refresh.disabled = back.disabled = on;
    close.disabled = on && writing;
    dialog.setAttribute('aria-busy', String(on));
  }
  function clear() {
    generation++;
    job?.abort();
    owner = draft = pendingImport = session = job = null;
    back.onclick = null;
    files = [];
    input.value = '';
    busy(false);
    main.replaceChildren();
    actions.replaceChildren();
    heading.textContent = '核心设定';
    say();
  }
  function dismiss() {
    dialog.close();
    clear();
  }
  function screen(title, goBack) {
    heading.textContent = title;
    main.replaceChildren();
    actions.replaceChildren();
    main.scrollTop = 0;
    say();
    back.hidden = !goBack;
    back.onclick = goBack || null;
    refresh.hidden = !!draft;
    heading.focus({preventScroll:true});
  }
  function leave() {
    if (close.disabled) return;
    if (draft && !job) {
      if (canLeave()) list();
    } else if (canLeave()) dismiss();
  }
  dialog.addEventListener('cancel', e => { e.preventDefault(); leave(); });
  dialog.addEventListener('close', () => { if (!dialog.open) clear(); });
  close.onclick = () => { if (canLeave()) dismiss(); };
  window.addEventListener('guiting:auth-change', dismiss);
  window.addEventListener('guiting:privacy-change', () => { if (window.GuitingPrivacy?.locked) dismiss(); });
  window.addEventListener('beforeunload', e => { if (dirty()) { e.preventDefault(); e.returnValue = true; } });
  window.addEventListener('pagehide', dismiss);

  async function request(suffix, post, done) {
    if (job) return;
    if (!valid()) return say(errors.login, true);
    const controller = job = new AbortController();
    const timer = setTimeout(() => controller.abort(), 22000);
    busy(true, !!post);
    say(post ? '正在保存…' : '正在从服务器读取…');
    try {
      const res = await owner.request('/app/core-settings' + suffix, {
        cache:'no-store', redirect:'error', signal:controller.signal,
        ...(post ? {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(post)} : {})
      });
      if (res.status === 401 || res.status === 403) throw Error('login');
      const data = await res.json();
      if (!res.ok || data.ok !== true || data.version !== 1) throw Error(data.error || 'network');
      if (job !== controller || !valid()) return;
      say();
      done(data);
    } catch (e) {
      if (job !== controller || !dialog.open) return;
      if (draft && e.message === 'changed') {
        say('服务器上的版本已变动。你的改稿还在，可以下载或另存为副本。', true);
        if (!$('#core-copy')) {
          const copy = button('另存副本', () => {
            const {title, body} = draft;
            edit({title:title.value.slice(0, 74) + ' 副本', body:body.value}, true);
          }, 'pill');
          copy.id = 'core-copy';
          actions.prepend(copy);
        }
      } else {
        say(Object.hasOwn(errors, e.message) ? errors[e.message] :
          post ? draft ? errors.uncertain : '未收到更改确认，请刷新列表核对。' : errors.network, true);
      }
    } finally {
      clearTimeout(timer);
      if (job === controller) { job = null; busy(false); }
    }
  }
  function load() {
    request('', null, data => { files = data.files; list(); });
  }
  function update(post) {
    request('', post, data => {
      files = files.filter(f => f.id !== post.id);
      if (data.file) files.unshift(data.file);
      list();
      say(post.op === 'delete' ? '已删除' : post.op === 'save' ? '已保存到服务器' :
        data.file.enabled ? '已启用' : '已停用');
    });
  }
  function toggle(enabled, label, action) {
    const b = button(enabled ? '已启用' : '未启用', action, 'switch');
    b.setAttribute('role', 'switch');
    b.setAttribute('aria-label', label);
    b.setAttribute('aria-checked', String(enabled));
    return b;
  }
  function format(size) {
    return size < 1024 ? size + ' B' : (size / 1024).toFixed(1) + ' KiB';
  }
  function choose(f) {
    const field = $('#message-input');
    if (!valid() || !session || owner.sessionId() !== session || field.disabled || field.readOnly)
      return say('当前窗口已切换或暂时无法输入，请返回聊天重新选择。', true);
    const text = '/[' + f.title + '] ' + field.value.replace(/^\s*\/\[[^\]\n]{1,80}\](?:\s|$)/, '');
    if (text.length > field.maxLength) return say('草稿太长，请缩短后再选技能。', true);
    dismiss();
    field.value = text;
    field.dispatchEvent(new Event('input', {bubbles:true}));
    field.focus();
    field.setSelectionRange(text.length, text.length);
  }
  function list() {
    draft = pendingImport = null;
    screen(picking ? '选用技能' : '核心设定', fromChat && !picking ? () => {
      picking = true; category = 'skill'; list();
    } : null);
    if (!picking) {
      const nav = el('div', 'tabs');
      nav.setAttribute('role','group');
      nav.setAttribute('aria-label','设定类别');
      for (const [key, name] of Object.entries(names)) {
        const b = button(name, () => { category = key; list(); });
        b.setAttribute('aria-pressed', String(key === category));
        nav.append(b);
      }
      main.append(nav);
    }
    const items = files.filter(f => f.kind === category && (!picking || f.enabled));
    main.append(el('h3', '', picking ? '这一条消息' : labels[category]),
      el('p','hint', picking ? '选好后会把指令放进输入框，你可以继续写，点发送才生效。' : intros[category]));
    const area = el('div', 'files');
    if (!items.length) {
      const empty = el('div', 'empty');
      empty.append(el('strong', '', picking ? '还没有启用的技能' : '还没有' + labels[category]),
        el('p','hint', picking ? '到「管理技能」里添加并启用一份说明。' : category === 'skill' ?
          '可以上传 .md，也可以直接导入含 SKILL.md 的 ZIP。' : '上传一份 .md 文件，或从空白开始写。'));
      area.append(empty);
    }
    for (const f of items) {
      const row = el('div', 'row');
      const open = button('', () => picking ? choose(f) : request('/' + f.id, null, data => edit(data.file)), 'entry');
      open.append(el('strong','', f.title), el('small','hint', picking ? '/[' + f.title + ']' :
        format(f.bytes) + ' · ' + new Date(f.updated).toLocaleString('zh-CN', {month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'})));
      row.append(open);
      if (!picking) row.append(toggle(f.enabled, '启用 ' + f.title, () =>
        update({op:'toggle', id:f.id, rev:f.rev, enabled:!f.enabled})));
      area.append(row);
    }
    main.append(area);
    if (picking) {
      actions.append(button('管理技能', () => { picking = false; list(); }, 'pill'));
    } else {
      const used = files.reduce((n, f) => n + (f.enabled && f.kind !== 'skill' ? f.bytes : 0), 0);
      main.append(el('p','summary', category === 'skill' ? '每轮可选一份 · 每份最多 64 KiB' :
        'Prompt 与 Profile 已启用 ' + format(used) + ' / 64 KiB'));
      actions.append(button('上传 .md', () => pickFile(false), 'pill'));
      if (category === 'skill') actions.append(button('导入 ZIP', () => pickFile(true), 'pill'));
      actions.append(button('新建文件', () => edit({}), 'primary'));
    }
  }
  function download() {
    const a = el('a');
    const url = URL.createObjectURL(new Blob([draft.body.value], {type:'text/markdown;charset=utf-8'}));
    a.href = url;
    a.download = (draft.title.value.trim() || names[category]).replace(/[\\/:*?"<>|]/g, '_').replace(/\.(md|markdown)$/i, '') + '.md';
    dialog.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  }
  function edit(file, imported = false) {
    const title = el('input','name'), body = el('textarea','body');
    const key = file.id || id(), rev = file.rev || 0;
    let enabled = !!file.enabled, previewing = false;
    draft = {title, body, dirty:imported};
    screen(names[category], leave);
    title.placeholder = category === 'skill' ? '技能名' : '文件名（无需 .md）';
    title.setAttribute('aria-label', '文件名');
    title.autocomplete = 'off';
    title.value = file.title || '';
    body.setAttribute('aria-label', 'Markdown 正文');
    body.placeholder = '用 Markdown 写下' + labels[category] + '…';
    body.autocomplete = 'off';
    body.spellcheck = false;
    body.value = file.body || '';
    const tools = el('div','tools'), size = el('small','hint'), output = el('article','preview');
    output.hidden = true;
    const preview = button('预览', () => {
      previewing = !previewing;
      if (previewing) window.GuitingMarkdown.render(output, body.value, {reply:false});
      preview.textContent = previewing ? '继续编辑' : '预览';
      body.hidden = previewing;
      output.hidden = !previewing;
    }, 'small');
    function count() {
      const n = bytes(body.value);
      size.textContent = format(n) + ' / 64 KiB';
      size.dataset.warn = String(n > limit);
    }
    function changed() {
      draft.dirty = true;
      count();
    }
    title.oninput = body.oninput = changed;
    count();
    tools.append(size, preview, button('下载', download, 'small'));
    const sw = toggle(enabled, '启用文件', () => {
      enabled = !enabled;
      sw.setAttribute('aria-checked', String(enabled));
      sw.textContent = enabled ? '已启用' : '未启用';
      changed();
    });
    const options = el('div', 'options');
    options.append(el('p','hint', category === 'skill' ? '启用后，选用时才发给模型。' :
      '启用后，所有聊天窗口都会把这份设定发给当前模型。'), sw);
    main.append(title, tools, body, output, options);
    if (rev) actions.append(button('删除', () => {
      if (window.confirm('确定删除「' + file.title + '」？之后不再加载。已发送消息引用的版本会保留。'))
        update({op:'delete', id:key, rev});
    }, 'danger'));
    actions.append(button('保存到服务器', () => {
      const name = title.value.trim();
      if (!name || [...name].length > 80 || /[\x00-\x1f\x7f/\\[\]]/.test(name)) return say(errors.title, true);
      if (!body.value.trim()) return say(errors.body, true);
      if (bytes(body.value) > limit) return say(errors.large, true);
      update({op:'save', id:key, rev, kind:category, title:name, body:body.value, enabled});
    }, 'primary'));
    if (imported) say('尚未保存。请核对正文和启用状态。');
  }
  function pickFile(archive) {
    input.value = '';
    input.accept = archive ? '.zip,application/zip,application/x-zip-compressed' : markdownTypes;
    pendingImport = {generation, category, archive};
    input.click();
  }
  // Keep the archive in this dialog only. Reuse the same cancellation
  // boundary as a server read if the user closes, locks or changes account.
  async function localRead(read, done, fallback) {
    if (job || !valid()) return;
    const controller = job = new AbortController();
    busy(true);
    say('正在本机读取…');
    try {
      const value = await read();
      if (job !== controller || !valid()) return;
      say();
      done(value);
    } catch (e) {
      if (job === controller && valid()) say(Object.hasOwn(errors, e.message) ? errors[e.message] : errors[fallback], true);
    } finally {
      if (job === controller) { job = null; busy(false); }
    }
  }
  function chooseRoot(archive) {
    screen('选择技能', list);
    refresh.hidden = true;
    main.append(el('p', 'hint', '这个压缩包里有多个技能，每次选择一个导入。'));
    const rows = el('div', 'files');
    for (const path of archive.paths) {
      const row = el('div', 'row');
      row.append(button(path, () => localRead(() => archive.select(path),
        skill => review(archive, path, skill), 'zipRead'), 'entry'));
      rows.append(row);
    }
    main.append(rows);
  }
  function review(archive, path, skill) {
    screen('导入技能', archive.paths.length > 1 ? () => chooseRoot(archive) : list);
    refresh.hidden = true;
    main.append(el('h3','',skill.title), el('p','hint',path),
      el('p','zip-help','主文件和勾选的资料会合成一份 Markdown。核对并保存后才会上传正文，ZIP 留在本机。'));
    const selected = new Set(), count = el('p','summary');
    const next = button('继续编辑', () => {
      const names = skill.choices.filter(f => selected.has(f.name)).map(f => f.name);
      localRead(() => skill.compose(names), result => edit(result, true), 'zipRead');
    }, 'primary');
    function summary() {
      const n = skill.estimate([...selected]);
      count.textContent = '主文件 + ' + selected.size + ' 份资料 · ' + format(n) + ' / 64 KiB';
      next.disabled = n > limit;
      say(next.disabled ? errors.zipBudget : '', next.disabled);
    }
    if (skill.choices.length) main.append(el('h3','','配套资料'));
    for (const f of skill.choices) {
      const row = el('label','zip-file'), box = el('input');
      box.type = 'checkbox';
      box.checked = f.checked;
      box.disabled = !f.available;
      if (f.checked) selected.add(f.name);
      box.onchange = () => {
        if (box.checked) selected.add(f.name);
        else selected.delete(f.name);
        summary();
      };
      row.append(box, el('span','',f.name), el('small','hint',f.available ? format(f.size) : '无法合并'));
      main.append(row);
    }
    if (skill.ignored) main.append(el('p','hint','另有 ' + skill.ignored + ' 个文件已跳过。仅可合并 .md、.markdown 和 .txt。'));
    main.append(count);
    actions.append(button('取消', list, 'pill'), next);
    summary();
  }
  input.onchange = () => {
    const file = input.files?.[0], token = pendingImport;
    pendingImport = null;
    input.value = '';
    if (!file || !token || token.generation !== generation || token.category !== category || !valid() || draft || job) return;
    if (category === 'skill' && (token.archive || /\.zip$/i.test(file.name))) {
      if (!/\.zip$/i.test(file.name)) return say(errors.zipType, true);
      return localRead(async () => {
        const archive = await zip.open(file), [path] = archive.paths;
        const skill = archive.paths.length === 1 ? await archive.select(path) : null;
        return {archive, path, skill};
      }, ({archive, path, skill}) => skill ? review(archive, path, skill) : chooseRoot(archive), 'zipRead');
    }
    if (!/\.(md|markdown)$/i.test(file.name)) return say(errors.type, true);
    if (file.size > limit) return say(errors.large, true);
    return localRead(async () => {
      const text = new TextDecoder('utf-8', {fatal:true}).decode(await file.arrayBuffer()).replace(/\r\n?/g, '\n');
      let name = file.name.replace(/\.(md|markdown)$/i, '');
      if (token.category === 'skill' && /^skill$/i.test(name)) name = zip.titleOf(text, name);
      return {title:name, body:text};
    }, result => edit(result, true), 'utf8');
  };
  function open(skill) {
    if (dialog.open || window.GuitingPrivacy?.locked) return;
    clear();
    owner = host();
    picking = fromChat = skill;
    session = owner?.sessionId?.();
    category = skill ? 'skill' : 'prompt';
    if (skill) $('#chat-tools-dialog').close();
    screen(skill ? '选用技能' : '核心设定');
    dialog.showModal();
    load();
  }
  refresh.onclick = load;
  $('#core-open').onclick = () => open(false);
  $('#core-skills').onclick = () => open(true);
})();
