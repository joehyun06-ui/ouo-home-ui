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
  const durations = [1, 3, 5, 10];
  const labels = {prompt:'全局提示词', profile:'个人与关系档案', skill:'技能'};
  const modeOf = f => f.kind === 'skill' ? f.skill_mode || 'manual' : f.on_demand ? 'on_demand' : 'resident';
  // Only use explicit front matter or a heading for the index. Never
  // silently send the first paragraph of a private Markdown document.
  function suggestedPurpose(text, title) {
    const header = text.replace(/\r\n?/g,'\n').match(/^---[ \t]*\n([\s\S]*?)\n---[ \t]*(?:\n|$)/)?.[1];
    const line = header?.match(/^description:[ \t]*([^\n]*(?:\n[ \t]+[^\n]*)*)/mi)?.[1] || '';
    const desc = line.replace(/^[>|][-+]?\s*/, '').trim().replace(/^['"]|['"]$/g,'');
    const label = text.match(/^#{1,3}[ \t]+(.+)$/m)?.[1].trim();
    return [...(desc || (label && label !== title ? label : '')).replace(/\s+/g, ' ')].slice(0,180).join('');
  }
  const intros = {
    prompt:'把日常语气设为常驻。只在特定场景用到的规则，可以点开文件改为按需。',
    profile:'称呼和日常偏好可以常驻。共同经历或专题资料可以按需使用。',
    skill:'按需时，晏川会根据对话判断是否读取技能。你也可以设置触发词，或随时用 /[技能名] 手选。只读取说明，不运行代码。'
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
    triggers:'按需文件请填写 1 至 16 个触发词，每个最多 48 字。',
    turns:'请选择仅当前轮、共 3 轮、共 5 轮或共 10 轮。',
    budget:'已启用的 Prompt 和 Profile 合计最多 64 KiB。请缩短正文或先停用其他文件。',
    skill_budget:'常驻和触发词技能加上最大的一份可选技能，合计最多 64 KiB。请缩短正文或停用部分技能。',
    skill_summary:'用途简介最多 180 字，请用一行文字。',
    skill_mode:'请选择手动、按需或常驻。',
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
    const previewing = post?.op === 'preview';
    busy(true, !!post && !previewing);
    say(previewing ? '正在匹配…' : post ? '正在保存…' : '正在从服务器读取…');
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
            const {title, body, rule} = draft;
            edit({title:title.value.slice(0, 74) + ' 副本', body:body.value, ...rule()}, true);
          }, 'pill');
          copy.id = 'core-copy';
          actions.prepend(copy);
        }
      } else {
        say(Object.hasOwn(errors, e.message) ? errors[e.message] :
          post && !previewing ? draft ? errors.uncertain : '未收到更改确认，请刷新列表核对。' : errors.network, true);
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
  const total = rows => rows.reduce((n, row) => n + row.bytes, 0);
  function usagePreview() {
    screen('预览本轮用量',list);
    refresh.hidden = true;
    const input = el('textarea','sample'), result = el('div','result');
    input.setAttribute('aria-label','模拟消息');
    input.placeholder = '输入一句话，例如「一起读书吧」';
    input.autocomplete = 'off';
    input.spellcheck = false;
    input.maxLength = 12000;
    input.oninput = () => { result.replaceChildren(); say(); };
    result.setAttribute('aria-live','polite');
    const sid = owner.sessionId?.() || '';
    main.append(el('p','hint', (sid ? '按当前聊天窗口的下一轮预览。' : '未选聊天窗口，按新窗口预览。') +
      '归汀服务器只做匹配，不调用模型，不写入聊天，也不计入轮数。'),
      input, el('p','hint','留空可查看常驻和仍在延续的文件。正文大小不等于实际消耗的额度。'), result);
    actions.append(button('查看匹配', () => {
      input.blur();
      result.replaceChildren();
      const switched = () => (owner.sessionId?.() || '') !== sid;
      const warn = () => say('聊天窗口已切换，请返回后重新打开预览。', true);
      if (switched()) return warn();
      request('', {op:'preview', text:input.value, ...(sid ? {api_session:sid} : {})}, ({preview}) => {
        if (switched()) return warn();
        const used = preview.filter(f => f.included), skipped = preview.filter(f => !f.included);
        const pending = skipped.some(f => modeOf(f) === 'model');
        result.append(el('h3','',(pending ? '确定带入 ' : '本轮带入 ') + format(total(used))),
          el('p','hint', pending ? '待判断的技能只提供名称和用途。实际聊天时，晏川决定是否读取，读到的正文另计。' :
            '相比全部常驻，少带入 ' + format(total(skipped)) + ' 正文。'));
        if (!preview.length) result.append(el('p','hint','没有启用的设定或选中的技能。'));
        for (const file of [...used, ...skipped]) {
          const row = el('div','match');
          const mode = modeOf(file);
          let label = mode === 'resident' ? '常驻' : file.selected || mode === 'manual' ? '手选' :
            mode === 'model' ? '待判断' : !file.included ? '跳过' : file.position > 1 ? '延续' : '命中';
          if (file.on_demand && file.included && file.turns > 1)
            label += ' ' + file.position + '/' + file.turns;
          row.dataset.included = String(file.included);
          row.append(el('span','',label), el('strong','',file.kind === 'skill' ? '技能 · ' + file.title : file.title),
            el('small','hint',format(file.bytes)));
          result.append(row);
        }
      });
    }, 'primary'));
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
    const label = el('h3', '', picking ? '这一条消息' : labels[category]);
    if (!picking) {
      const line = el('div','heading');
      line.append(label,button('预览本轮用量',usagePreview,'small'));
      main.append(line);
    } else main.append(label);
    main.append(el('p','hint', picking ? '选好后会把指令放进输入框，你可以继续写，点发送才生效。' : intros[category]));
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
      const mode = modeOf(f);
      const usage = mode === 'manual' ? '手动' : mode === 'resident' ? '常驻' : mode === 'model' ? '按需 · 模型判断' :
        f.turns > 1 ? '按需 ' + f.turns + ' 轮' : f.kind === 'skill' ? '按需 · 触发词' : '按需';
      open.append(el('strong','', f.title), el('small','hint',usage + ' · ' + (picking ? '/[' + f.title + ']' :
        format(f.bytes) + ' · ' + new Date(f.updated).toLocaleString('zh-CN', {month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'}))));
      if (!picking && mode === 'model' && f.skill_last_read)
        open.append(el('small','hint','上次自动读取 ' + new Date(f.skill_last_read).toLocaleString('zh-CN',
          {month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',second:'2-digit'})));
      row.append(open);
      if (!picking) row.append(toggle(f.enabled, '启用 ' + f.title, () =>
        update({op:'toggle', id:f.id, rev:f.rev, enabled:!f.enabled})));
      area.append(row);
    }
    main.append(area);
    if (picking) {
      actions.append(button('管理技能', () => { picking = false; list(); }, 'pill'));
    } else {
      const skills = category === 'skill';
      const enabled = files.filter(f => f.enabled && (f.kind === 'skill') === skills);
      const fixed = total(enabled.filter(f => modeOf(f) === 'resident'));
      const optional = total(enabled.filter(f => modeOf(f) === 'on_demand'));
      const largest = Math.max(0, ...enabled.filter(f => ['manual','model'].includes(modeOf(f))).map(f => f.bytes));
      main.append(el('p','summary', '常驻 ' + format(fixed) + (skills ? ' · 触发词 ' : ' · 按需 ') + format(optional) +
        (skills ? ' · 可选单份最大 ' + format(largest) + '\n技能正文每轮合计最多 64 KiB' :
          '\nPrompt 与 Profile 共启用 ' + format(fixed + optional) + ' / 64 KiB')));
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
    const skill = category === 'skill', terms = el('textarea','terms'), purpose = el('textarea','purpose');
    let mode = modeOf({...file, kind:category});
    let demand = mode === 'on_demand' ? 'on_demand' : 'model';
    let purposeChosen = file.skill_summary != null && (mode === 'model' || !!file.skill_summary);
    purpose.value = file.skill_summary || '';
    let turns = durations.includes(file.turns) ? file.turns : 1;
    terms.value = (file.triggers || []).join('，');
    const rule = () => ({
      ...(skill ? {skill_mode:mode, skill_summary:mode === 'model' ?
        purpose.value.trim().replace(/\s+/g,' ') : file.skill_summary || ''} : {}),
      on_demand:mode === 'on_demand' || mode === 'model',
      turns:mode === 'on_demand' ? turns : 1,
      triggers:mode === 'on_demand' ? terms.value.split(/[,，、;；\n]+/).map(t => t.trim()).filter(Boolean) : []
    });
    draft = {title, body, dirty:imported, rule};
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
      if (skill && !purposeChosen) purpose.value = suggestedPurpose(body.value, title.value.trim());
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
    const hint = el('p','hint');
    options.append(hint, sw);
    main.append(title);
    {
      const group = el('div','modes'), area = el('div','rule');
      group.setAttribute('role','group');
      group.setAttribute('aria-label','使用方式');
      const choices = skill ? [['manual','手动'],['on_demand','按需'],['resident','常驻']] :
        [['resident','常驻'],['on_demand','按需']];
      if (skill) group.classList.add('core-skill-modes');
      for (const [value,label] of choices)
        group.append(button(label, () => setMode(skill && value === 'on_demand' ? demand : value)));
      const strategy = el('div','modes'), modelArea = el('div','rule');
      if (skill) {
        strategy.setAttribute('role','group');
        strategy.setAttribute('aria-label','按需方式');
        strategy.append(button('模型判断', () => setMode('model')), button('触发词', () => setMode('on_demand')));
        purpose.setAttribute('aria-label','用途简介');
        purpose.placeholder = '用途简介（选填）。留空时按技能名判断。';
        purpose.autocomplete = 'off';
        purpose.rows = 2;
        purpose.oninput = () => { purposeChosen = true; changed(); };
        modelArea.append(purpose, el('p','hint','用途可留空，最多 180 字。每轮先提供名称和用途，晏川会根据对话判断是否读取正文。'));
      }
      terms.setAttribute('aria-label','触发词');
      terms.placeholder = '触发词，例如 读书，书单，共读';
      terms.autocomplete = 'off';
      terms.rows = 2;
      terms.oninput = changed;
      const duration = el('div','modes');
      duration.classList.add('core-duration');
      duration.setAttribute('role','group');
      duration.setAttribute('aria-label','持续轮数');
      for (const n of durations) {
        duration.append(button(n === 1 ? '仅当前轮' : '共 ' + n + ' 轮', () => {
          if (turns === n) return;
          turns = n;
          paintMode();
          changed();
        }));
      }
      area.append(terms, el('p','hint','用逗号或换行分隔，最多 16 个，命中任意一个即可。'),
        duration, el('p','hint',skill ? '命中触发词或手选时从第 1 轮开始。各窗口独立计数，同一技能只带入一次。' :
          '含触发当轮。各窗口独立计数，再次命中从第 1 轮开始。'));
      function paintMode() {
        const tab = mode === 'model' ? 'on_demand' : mode;
        choices.forEach(([value],i) => group.children[i].setAttribute('aria-pressed', String(value === tab)));
        if (skill) {
          strategy.hidden = tab !== 'on_demand';
          modelArea.hidden = mode !== 'model';
          ['model','on_demand'].forEach((v,i) => strategy.children[i].setAttribute('aria-pressed', String(mode === v)));
        }
        durations.forEach((n,i) => duration.children[i].setAttribute('aria-pressed', String(n === turns)));
        area.hidden = mode !== 'on_demand';
        hint.textContent = mode === 'manual' ? '在聊天工具里选用，或用 /[技能名] 开头，仅当轮生效。' :
          mode === 'model' ? '每轮重新判断。需要支持工具调用，仍可手选。' :
          mode === 'resident' ? (skill ? '启用后，所有普通聊天窗口每轮都使用这份技能。' : '启用后，所有聊天窗口每轮都使用这份设定。') :
          turns === 1 ? '启用后，仅命中的这一轮带入。' : '连续 ' + turns + ' 轮带入正文，每轮占用上下文。';
      }
      function setMode(next) {
        if (next === mode) return;
        mode = next;
        if (next === 'model' || next === 'on_demand') demand = next;
        paintMode();
        changed();
        if (next === 'on_demand') terms.focus();
      }
      paintMode();
      main.append(group);
      if (skill) main.append(strategy,modelArea);
      main.append(area);
    }
    main.append(tools, body, output, options);
    if (rev) actions.append(button('删除', () => {
      if (window.confirm('确定删除「' + file.title + '」？之后不再加载。已发送消息引用的版本会保留。'))
        update({op:'delete', id:key, rev});
    }, 'danger'));
    actions.append(button('保存到服务器', () => {
      const name = title.value.trim();
      if (!name || [...name].length > 80 || /[\x00-\x1f\x7f/\\[\]]/.test(name)) return say(errors.title, true);
      if (!body.value.trim()) return say(errors.body, true);
      if (bytes(body.value) > limit) return say(errors.large, true);
      const {triggers, turns:duration, skill_summary} = rule();
      if (skill && [...skill_summary].length > 180) return say(errors.skill_summary, true);
      if (mode === 'on_demand' && (!triggers.length || triggers.length > 16 || triggers.some(t => [...t].length > 48))) {
        terms.focus();
        return say(errors.triggers, true);
      }
      update({op:'save', id:key, rev, kind:category, title:name, body:body.value, enabled,
        triggers, turns:duration, ...(skill ? {skill_mode:mode, skill_summary} : {})});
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
