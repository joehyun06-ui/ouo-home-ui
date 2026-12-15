/* Project only public, per-turn facts. Never infer a source from answer text,
   substitute session-wide usage, or reproduce prompts and tool payloads. */
((root, factory) => {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./usage-data.js'));
  else root.GuitingProcess = factory(root.GuitingUsage);
})(globalThis, usage => {
  'use strict';
  const unknown = '未提供';
  const states = {
    queued:'排队中', starting:'正在准备', running:'正在生成', stopping:'正在停止',
    stop_uncertain:'停止待确认', dispatch_uncertain:'送达待确认', callback_pending:'正在保存',
    completed:'已完成', failed:'未完成', interrupted:'已中断', stale:'等待同步'
  };
  const toolStates = {
    pending:'等待确认', approved:'已允许', executing:'执行中', completed:'已完成',
    failed:'失败', denied:'已拒绝', cancelled:'已取消', expired:'已过期', unknown:'结果未知'
  };
  const contexts = {state:'当前状态', relationship:'关系设定', time:'时间信息'};
  const waitingCaption = 'i see you';
  const cadences = {natural:'自然',companion:'常伴'};
  const sensing = {ok:'已结合语境',rules:'按本地规则判断',combined:'随心声一起判断',
    error:'语境补判不可用，沿用本地规则',timeout:'语境补判超时，沿用本地规则',excluded:'本轮跳过语境判断'};
  const skipped = {repeat:'刚刚说过相同的话',pause:'这一轮留白',excluded:'本轮内容不参与创作',
    rest:'道过晚安了',closed:'话题已结束',stop:'尊重你说的停下',none:'未达到自然模式的触发条件'};
  const traceOutcomes = {
    skip:'本轮未触发', empty:'没有可展示的中文片段', timeout:'创作超时',
    invalid:'创作失败或内容未通过校验', valid:'片段通过校验，但未附到这条回复'
  };
  const known = (map, key) => typeof key === 'string' && Object.hasOwn(map, key);
  const count = n => usage.count(n);
  const modelName = value => typeof value === 'string' && /^[\p{L}\p{N}\[][\p{L}\p{N}._:/+\[\] -]{0,159}$/u.test(value)
    && !/(:\/\/|^(sk-|ghp_|bearer))/i.test(value) ? value : '';
  const duration = ms => ms === null ? unknown : ms < 1000 ? ms+' 毫秒' : (ms/1000).toFixed(1)+' 秒';

  function project({message, generation, sid, provider, stale = false}) {
    const live = !!generation, meta = message?.meta || {};
    const turn = live ? generation : meta;
    const mid = live ? turn.canonical_message_id : Number(meta.reply_to);
    const id = live ? turn.id : meta.generation_id;
    const copy = !live && !!(meta.branch_origin || meta.version_copy);
    const rewrite = !live && meta.source === 'web_rewrite';
    const associated = !!sid && ['api','codex'].includes(provider) && count(mid) > 0 &&
      id === provider+'-gen-'+mid && (live ? ((!turn.provider || turn.provider === provider) &&
          (!turn.api_session || turn.api_session === sid))
        : !copy && !rewrite && meta.api_session === sid && meta.provider === provider &&
          meta.source === provider+'_generation' && String(mid) === String(meta.reply_to));
    const raw = turn.public_process;
    const verified = associated && raw?.version === 1 && raw.provider === provider && raw.question_id === mid;
    // A legacy task can still have timing. Conflicting references cannot be combined.
    const bound = associated && (raw == null || verified);
    const f = verified ? raw : {};
    // Waiting captions and reply text carry no evidence about a trace.
    const trace = !live && bound && message?.from === 'ai' && message.kind === 'reply' &&
      !message.streaming && !message.incomplete && !meta.web_deleted && meta.finish_reason === 'completed'
      ? typeof meta.thought_id === 'string' && /^[0-9a-f]{32}$/.test(meta.thought_id)
        ? '已附在正文下方，点开即可阅读'
        : known(traceOutcomes,f.trace_writing) ? traceOutcomes[f.trace_writing] : '没有可核对的记录'
      : '';
    const info=trace && f.trace_info;
    const detail=[];
    if (known(cadences,info?.mode)&&typeof info.prepared==='boolean') {
      const notes=[cadences[info.mode]];
      if (f.trace_writing==='skip'&&known(skipped,info.reason)) notes.push(skipped[info.reason]);
      if (known(sensing,info.sensing)) notes.push(sensing[info.sensing]);
      notes.push(info.prepared?'已为正文准备语气提示':'未添加额外语气提示');
      detail.push(['本轮心迹',notes.join(' · ')]);
    }
    const state = live ? (stale || !bound ? 'stale' : turn.status) : bound ? meta.finish_reason : null;
    const status = known(states,state) ? states[state] : '已保存';
    const model = bound ? modelName(live ? turn.model : provider === 'api' ? meta.api?.model : f.model) : '';
    const ms = bound ? count(live ? turn.elapsed_ms : provider === 'api' ? meta.generation?.elapsed_ms : f.elapsed_ms) : null;
    const time = duration(ms);
    const tools = Array.isArray(f.tools) ? f.tools.slice(0,24).map(t => known(toolStates,t) ? t : 'unknown') : null;
    const toolText = tools === null ? unknown : !tools.length ? '本轮没有 MCP 记录' :
      tools.map((t,i) => (i+1)+' · '+toolStates[t]).join(' → ') + (f.tools_truncated ? ' …' : '');
    const images = count(f.images), history = count(f.history_messages);
    const used = count(f.context_tokens), windowSize = count(f.context_window);
    const source = copy ? '分支历史副本' : rewrite ? '已保存的局部改写' :
      bound ? (provider === 'api' ? 'API' : 'Codex')+(live ? ' 任务状态' : ' 回复记录') :
      live ? '任务待核对' : '本地历史记录';
    const task = copy ? '查看历史副本' : rewrite ? '查看改写版本' :
      f.transcript === true ? '回答录音提问' : images > 0 ? '回答带图提问' : '回复消息';
    const sources = [source], evidence = [], limits = [];
    if (verified) {
      sources.push(f.transcript === true ? '录音转写' : '本轮提问');
      if (images > 0) sources.push('附图');
      if (history > 0) sources.push('会话历史');
      if (Array.isArray(f.context)) for (const k of Object.keys(contexts)) {
        if (f.context.includes(k)) sources.push(contexts[k]);
      }
      if (tools?.length) sources.push('MCP 操作记录');
      evidence.push((f.transcript === true ? '本轮提问来自录音转写' : '已关联本轮提问')+
        (images > 0 ? '，附有 '+images+' 张图片' : '')+'。');
      const excerpts = provider === 'api' ? count(f.history_excerpted) : null;
      if (history !== null) evidence.push('请求带入 '+history+' 条历史消息'+
        (excerpts > 0 && excerpts <= history ? '，其中 '+excerpts+' 条较早的长消息只带了摘录' : '')+
        (count(f.history_images) > 0 ? '，含 '+f.history_images+' 张历史图片' : '')+'。');
      if (count(f.corrections) > 0) evidence.push('本轮收到 '+f.corrections+' 次补充指令。');
      if (tools?.length) evidence.push('已记录 '+(f.tools_truncated ? '至少 ' : '')+tools.length+' 次 MCP 操作，完成 '+
        tools.filter(t => t === 'completed').length+' 次。');
    } else {
      evidence.push(copy ? '这条回答沿用原会话内容。' : rewrite ? '这条回答来自局部改写保存。' :
        bound ? '已关联本轮生成任务。' : live ? '无法核实本轮任务的来源。' : '只找到了这条消息的历史记录。');
    }
    evidence.push(live ? '任务状态为“'+status+'”。' : copy ? '副本没有发起新的模型请求。' :
      rewrite ? '保存版本时没有重新生成整条回答。' :
      state === 'interrupted' || state === 'failed' ? '本轮未完成，仅保留已收到的内容。' :
      bound && state === 'completed' ? '已收到并保存本轮回答。' : '完整生成过程无法核实。');

    let context = unknown;
    if (used !== null || windowSize > 0) {
      context = '观测用量 '+(used === null ? unknown : usage.format(used))+' / 窗口 '+
        (windowSize > 0 ? usage.format(windowSize) : unknown)+' Token';
    } else if (history !== null) context = '历史 '+history+' 条 · 窗口未提供';
    if (!verified) limits.push(copy || rewrite ? '无法从此版本核实原请求' : '本轮来源记录不完整');
    if (['stale','dispatch_uncertain','stop_uncertain'].includes(state)) limits.push('当前状态待核实');
    if (f.upstream_unknown === true || (bound && live && turn.upstream_result_unknown === true) ||
        (provider === 'api' && state === 'interrupted' && !(live && turn.upstream_result_unknown === false))) {
      limits.push('上游执行及计费待确认');
    }
    if (count(f.omitted_groups) > 0) limits.push(f.omitted_groups+' 组历史图片未带入');
    if (tools?.some(t => ['pending','approved','executing'].includes(t))) limits.push('部分工具尚无最终结果');
    if (tools?.some(t => t === 'unknown' || t === 'failed')) limits.push('部分工具未成功或结果未知');
    if (f.tools_truncated) limits.push('工具记录只展示前 24 项');
    const record = !live && bound ? usage.messageUsageInfo(message) : null;
    const tokens = live ? (turn.terminal ? unknown : '完成后更新') :
      copy ? '历史副本 · 未产生新用量' : rewrite ? '保存版本未重新生成整条回答' :
      record?.text || 'Token · 服务未提供';
    if (record?.issues.length) limits.push('部分用量数据待核对');
    if (record?.incomplete) limits.push('用量不完整');
    const missing = [!model && '模型', ms === null && '耗时', tokens.includes(unknown) && '用量',
      !(windowSize > 0) && '上下文窗口', tools === null && '工具记录'].filter(Boolean);
    if (missing.length) limits.push(missing.join('、')+'未提供');
    return {
      status, model, time, evidence,
      fields:[
        ['当前任务',task+' · '+status], ['模型',model || unknown],
        ['耗时',time+(ms === null ? '' : provider === 'codex' ? '（含排队）' : '（请求）')],
        ['用量',tokens], ['上下文',context], ['来源',sources.join(' · ')],
        ['工具轨迹',toolText], ...(trace ? [['心迹',trace]] : []), ...detail,
        ['不确定性',limits.join('。') || '记录仅能核实处理过程，回答内容仍需核对。']
      ]
    };
  }

  function cadenceControl(doc, resolve) {
    const select=doc.getElementById('trace-cadence');
    if (!select || !resolve) return;
    const status=doc.getElementById('trace-cadence-status'), retry=doc.getElementById('trace-cadence-retry');
    const visible=()=>doc.getElementById('app-shell').dataset.page==='profile' && !doc.hidden;
    let saved=null, owner=null, pending=null;
    function clear(label='待连接') {
      saved=owner=null;
      select.disabled=true;
      select.options[0].textContent=label;
      select.value='';
      retry.hidden=true;
      status.textContent='';
    }
    async function sync(mode) {
      const link=resolve(), before=saved;
      if (pending || !visible()) return;
      if (!link) { clear(); return; }
      if (mode && (!before || owner!==link || !known(cadences,mode))) return sync();
      const controller=new AbortController();
      pending=controller;
      const timeout=setTimeout(()=>controller.abort(),12000);
      clear(mode?'保存中':'读取中');
      try {
        const response=await link.request('/api/thoughts/settings/mode',{
          cache:'no-store',signal:controller.signal,redirect:'error',
          ...(mode?{method:'POST',headers:{'Content-Type':'application/json'},
            body:JSON.stringify({mode,revision:before.revision})}:{})
        });
        if (!response.ok) throw Error(String(response.status));
        const value=await response.json();
        if (!known(cadences,value?.mode)||!Number.isSafeInteger(value.revision)||value.revision<0||
            (mode&&(mode!==value.mode||value.revision!==before.revision+1))) throw Error('unconfirmed');
        if (controller!==pending||link!==resolve()||!visible()) return;
        saved=value;owner=link;
        select.value=value.mode;
        select.disabled=false;
        status.textContent=mode?'已保存，下一轮生效。':'';
      } catch (err) {
        if (controller!==pending||link!==resolve()||!visible()) return;
        clear('待核对');
        status.textContent=err.message==='409'?'其他设备刚改过，请重新读取。':
          err.message==='404'?'当前服务尚未开放心迹切换。':
          mode?'还不能确认是否保存，请重新读取。':'暂时读不到心迹设置。';
        retry.hidden=false;
      } finally {
        clearTimeout(timeout);
        if (controller===pending) pending=null;
      }
    }
    function refresh() {
      pending?.abort(); pending=null;
      clear();
      if (visible()) void sync();
    }
    select.onchange=()=>{if (select.value!==saved?.mode) void sync(select.value);};
    retry.onclick=refresh;
    for (const event of ['guiting:auth-change','guiting:page-change','guiting:privacy-change','pageshow','online'])
      window.addEventListener(event,refresh);
    doc.addEventListener('visibilitychange',refresh);
    refresh();
  }

  function create(doc, refresh, resolve) {
    cadenceControl(doc,resolve);
    const setting = doc.getElementById('process-mode'), tone = doc.getElementById('process-tone');
    const host = doc.getElementById('live-process'), key = 'guiting_public_process_v1';
    let prefs = {}, lastCaption = 0, captionTurn = '', liveKey = '', revision = 0;
    try { prefs = JSON.parse(localStorage.getItem(key)) || {}; } catch {}
    setting.value = prefs.mode === 'technical' ? 'technical' : 'light';
    // Keep existing opt-ins when moving from three tones to one caption.
    tone.value = ['on','calm','bold','soft'].includes(prefs.tone) ? 'on' : 'off';
    const technical = () => setting.value === 'technical' && doc.documentElement.dataset.homeMode !== 'cozy';
    function update() { revision++; refresh(); }
    function save() {
      try { localStorage.setItem(key, JSON.stringify({mode:setting.value,tone:tone.value})); }
      catch { window.GuitingPreview.toast('本次设置仅在当前页面生效。'); }
      update();
    }
    setting.onchange = tone.onchange = save;
    window.addEventListener('guiting:home-mode', update);
    function el(tag, name, text) {
      const node = doc.createElement(tag);
      if (name) node.className = name;
      if (text !== undefined) node.textContent = text;
      return node;
    }
    // Keep the log lightweight. Closed rows need only their disclosure title.
    function populate(panel) {
      if (!panel.open) {
        panel.querySelector('.process-box')?.remove();
        panel.projection = null;
        return;
      }
      const report = panel.report, full = technical();
      let more = panel.querySelector('.process-tech');
      if (!more) {
        more = el('details','process-tech');
        more.append(el('summary','','技术详情'),el('dl'));
        more.ontoggle = () => {
          if (more.open && panel.open) (panel.parentElement === host ? host : panel).scrollIntoView({block:'nearest'});
        };
        const box = el('div','process-box');
        box.append(el('strong','','公开依据'),el('ol','process-evidence'),more);
        panel.append(box);
      }
      if (more.dataset.mode !== String(full)) {
        more.dataset.mode = String(full);
        more.open = full;
      }
      const signature = JSON.stringify(report);
      if (panel.projection === signature) return;
      panel.projection = signature;
      panel.querySelector('ol').replaceChildren(...report.evidence.map(s => el('li','',s)));
      more.querySelector('dl').replaceChildren(...report.fields.flatMap(([k,v]) => [el('dt','',k),el('dd','',v)]));
    }
    function display(parent, report, live) {
      let panel = parent.querySelector('.reply-process');
      if (!panel) {
        panel = el('details','reply-process');
        panel.append(el('summary'));
        panel.ontoggle = () => {
          populate(panel);
          if (panel.open) (live ? parent : panel).scrollIntoView({block:'nearest'});
        };
        parent.append(panel);
      }
      panel.report = report;
      const title = [live ? report.status : '回复过程',technical() && report.model,
        report.time !== unknown && report.time].filter(Boolean).join(' · ');
      if (panel.firstChild.textContent !== title) panel.firstChild.textContent = title;
      if (panel.open) populate(panel);
    }
    function reply(article, message, sid, provider) {
      if (message.from !== 'ai' || message.kind !== 'reply' || message.streaming) return;
      const report=project({message,sid,provider});
      display(article.querySelector('.message-body'),report,false);
      return [report.model,report.time !== unknown && report.time].filter(Boolean).join(' · ');
    }
    function clear() { host.replaceChildren(); liveKey = ''; captionTurn = ''; }
    function live(view, sid, online, atEnd) {
      const generation = view.generation, provider = view.session.provider;
      const tip = generation?.terminal && view.messages.findLast(m => !m.streaming && m.kind !== 'thinking');
      const noReply = generation?.terminal && generation.assistant_message_id === null &&
        ['interrupted','failed'].includes(generation.status) &&
        tip?.from === 'human' && tip.id === generation.canonical_message_id;
      if (!atEnd || !(view.generationActive || noReply) || !generation ||
          generation.id !== provider+'-gen-'+generation.canonical_message_id) return clear();
      const turn = sid+'/'+generation.id+(noReply ? '/closed' : '');
      if (turn !== liveKey) { clear(); liveKey = turn; }
      const stale = !noReply && (!online || !!view.generationError);
      const report = project({generation,sid,provider,stale});
      display(host,report,!noReply);
      const eligible = !stale && tone.value === 'on' && report.status === states.running &&
        count(generation.elapsed_ms) >= 2500;
      if (eligible && Date.now()-lastCaption >= 60000) { lastCaption = Date.now(); captionTurn = turn; }
      const line = host.querySelector('.process-caption');
      if (!eligible || captionTurn !== turn) return line?.remove();
      if (!line) host.append(el('p','process-caption',waitingCaption));
    }
    return {reply,live,clear,get revision(){ return revision; }};
  }
  return {project,create};
});
