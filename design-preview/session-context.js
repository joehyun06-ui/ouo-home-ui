/* Server-backed conversation preferences. No memory or tool configuration. */
(() => {
  'use strict';
  const $=s=>document.querySelector(s), dialog=$('#context-dialog'), form=$('#context-form');
  const fields=['user_name','assistant_name','relationship','tone','avoid','mode','recent','project','agreements','timezone'];
  const toggles=['state_enabled','relationship_enabled','time_enabled'];
  const extra=['identity','unresolved','short_term'];
  const field=key=>form.elements.namedItem(key);
  let target=null, revision=null, serial=0, busy=false, returnFocus=null;
  let extended=false, saved=null, expiryTimer=null, review=null, reviewToken=0;
  const note=(text,error=false)=>{const el=$('#context-feedback');el.textContent=text;el.dataset.error=String(error);};
  const current=()=>target?.isCurrent();
  const endpoint=id=>'/app/sessions/'+encodeURIComponent(id)+'/context';
  const localDate=iso=>{
    if(!iso)return '';
    const d=new Date(iso);
    return new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,16);
  };
  let sleepSaved=null,clockTurn=0,readingClock=false;
  const supportsClock=()=>sleepSaved!==null;
  function clearClock(){
    ++clockTurn;readingClock=false;
    $('#clock-sample').replaceChildren();$('#clock-sample').hidden=true;
    $('#clock-refresh').textContent='查看此刻的时间与间隔';
  }
  function clockControls(){
    const supported=supportsClock();
    $('#clock-options').hidden=$('#clock-jump').hidden=!supported;
    $('#clock-legend').textContent=supported?'时间与睡眠':'时间上下文';
    $('#clock-help').textContent=supported?'按服务器收到消息的时间，分别计算距上一条消息和距你上次发言的间隔。':'使用服务器接收时间和上一条消息时间计算间隔。';
    if(!supported)return;
    const enabled=field('time_enabled').checked&&field('capsule_enabled').checked;
    const changed=enabled&&(!saved?.capsule_enabled||!saved.time_enabled||field('timezone').value.trim()!==saved.timezone||
      field('sleep_enabled').checked!==sleepSaved);
    const notice=$('#clock-notice');
    notice.textContent=!enabled?'关闭时间或状态胶囊时，睡眠模式也会暂停。':
      changed?'保存后可以查看新的时间设置。':'';
    notice.hidden=!notice.textContent;
    field('sleep_enabled').disabled=busy||!enabled;
    $('#clock-refresh').disabled=busy||readingClock||!enabled||changed||revision===null;
    if(!enabled||changed||revision===null)clearClock();
  }
  function duration(seconds){
    if(!Number.isSafeInteger(seconds)||seconds<0)throw Error('clock_invalid');
    if(seconds<60)return seconds+' 秒';
    const mins=Math.floor(seconds/60),hours=Math.floor(mins/60),days=Math.floor(hours/24);
    return days?days+' 天'+(hours%24?' '+hours%24+' 小时':''):
      hours?hours+' 小时'+(mins%60?' '+mins%60+' 分钟':''):mins+' 分钟';
  }
  function clockLines(report,id,root){
    if(report?.ok!==true||report.contract_version!==1||report.api_session!==id||report.root_id!==root||
       report.revision!==revision||!report.time)throw Error('clock_changed');
    const c=report.time;
    const date=v=>{
      if(typeof v!=='string'||!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d[+-]\d\d:\d\d$/.test(v)||!Number.isFinite(Date.parse(v)))throw Error('clock_invalid');
      return v.slice(0,10).replaceAll('-','/')+' · '+v.slice(11,16);
    };
    if(typeof c.timezone!=='string'||!/^[a-zA-Z0-9_+./-]{1,80}$/.test(c.timezone)||!/^周[一二三四五六日]$/.test(c.weekday))throw Error('clock_invalid');
    const lines=[date(c.local_time)+'  '+c.weekday,c.timezone];
    if((c.user_gap_seconds===undefined)!==(c.previous_user_time===undefined)||
       (c.previous_role===undefined)!==(c.gap_seconds===undefined)||
       c.previous_role!==undefined&&!['user','assistant'].includes(c.previous_role))throw Error('clock_invalid');
    if(c.user_gap_seconds!==undefined){
      lines.push('上次发言　'+date(c.previous_user_time),'距你上次发言　'+duration(c.user_gap_seconds));
      const delta=(Date.parse(c.local_time)-Date.parse(c.previous_user_time))/1000-c.user_gap_seconds;
      if(delta<0||delta>1||c.previous_role==='user'&&c.gap_seconds!==c.user_gap_seconds)throw Error('clock_invalid');
    }else lines.push('当前版本没有可核对的上次发言时间。');
    if(c.previous_role==='assistant')lines.push('距上条回复　'+duration(c.gap_seconds));
    if(c.rest!==undefined){
      if(!sleepSaved||!['soon','later'].includes(c.rest)||c.user_gap_seconds===undefined||
          c.user_gap_seconds>=43200||(c.rest==='soon')!==(c.user_gap_seconds<1800))throw Error('clock_invalid');
      lines.push(c.rest==='soon'?'刚说过晚安，回来可以接着聊。':'上次说过晚安，回来时按当地时间接话。');
    }
    lines.push('仅供核对，发送时会重新计算。');
    return lines;
  }
  $('#clock-jump').onclick=()=>{
    field('time_enabled').focus({preventScroll:true});
    $('#clock-card').scrollIntoView({block:'center'});
  };
  $('#clock-refresh').onclick=async()=>{
    if(!supportsClock()||!current()||$('#clock-refresh').disabled)return;
    const owner=target,version=()=>owner.clockVersion?owner.clockVersion():owner.id;
    const id=version(),root=owner.root||owner.id,box=$('#clock-sample');
    clearClock();const ticket=clockTurn;
    const live=()=>clockTurn===ticket&&dialog.open&&owner===target&&current();
    readingClock=true;clockControls();
    box.hidden=false;box.textContent='正在核对…';
    try{
      if(!id)throw Error('clock_changed');
      const tz=Intl.DateTimeFormat().resolvedOptions().timeZone||'UTC';
      const value=await owner.request(endpoint(id)+'/clock?timezone='+encodeURIComponent(tz));
      if(!live())return;
      if(id!==version())throw Error('clock_changed');
      const lines=clockLines(value,id,root);
      box.replaceChildren(...lines.map((line,index)=>{
        const p=document.createElement(index===0?'strong':'p');p.textContent=line;return p;
      }));
    }catch(e){
      if(live())box.textContent=e.message==='clock_changed'?'版本或设置已变化，请刷新后核对。':'暂时无法核对时间，请稍后重试。';
    }finally{
      if(live()){
        readingClock=false;$('#clock-refresh').textContent='重新核对时间';clockControls();
        if(!box.hidden)box.scrollIntoView({block:'nearest'});
      }
    }
  };
  function pending(value){
    busy=value;dialog.dataset.busy=String(value);
    for(const el of dialog.querySelectorAll('input,textarea,select,button'))el.disabled=value;
    $('#context-save').disabled=value||revision===null;
    $('#capsule-review').disabled=value||!$('#capsule-source').value;
    clockControls();
  }
  function values(){
    const config=Object.fromEntries([...fields.map(key=>[key,field(key).value.trim()]),...toggles.map(key=>[key,field(key).checked])]);
    if(extended){
      for(const k of extra)config[k]=field(k).value.trim();
      config.capsule_enabled=field('capsule_enabled').checked;
      const date=field('short_term_until').value;
      config.short_term_until='';
      if(config.short_term&&date){
        // Preserve the original UTC instant across a daylight saving fold.
        const end=saved?.short_term_until;
        config.short_term_until=end&&date===localDate(end)?end:new Date(date).toISOString();
        if(localDate(config.short_term_until)!==date)throw Error('date_invalid');
      }
    }
    return config;
  }
  function paint(){
    const modeCue=window.GuitingMood?.cue(field('mode').value.trim())||'';
    $('#context-mode-cue').hidden=!modeCue;
    $('#context-mode-cue').textContent=modeCue;
    clearTimeout(expiryTimer);
    if(!extended||!dialog.open)return;
    clockControls();
    const status=$('#capsule-status'),preview=$('#capsule-value');
    preview.textContent='';
    $('#capsule-preview').hidden=true;
    try{
      const c=values(),copy=window.GuitingContextCopy;
      const remaining=c.short_term_until?Date.parse(c.short_term_until)-Date.now():null;
      const expiry=$('#capsule-expiry');
      expiry.textContent=remaining===null?'可选。留空会沿用到手动清空。':
        remaining<=0?'已到期，下一条不会带上这项。':'到期自动停用，原文仍保留。';
      if(remaining>0)expiryTimer=setTimeout(paint,Math.min(remaining+10,2147483647));
      const lines=copy.preview(c);
      if(supportsClock()&&c.capsule_enabled&&c.time_enabled&&field('sleep_enabled').checked)
        lines.push('睡眠模式 · 明确道晚安后只提示下一轮');
      $('#capsule-preview').hidden=!lines.length;
      preview.textContent=lines.join('\n');
      if(remaining>0&&c.capsule_enabled&&c.state_enabled)
        preview.textContent+='\n\n短期状态到 '+new Date(c.short_term_until).toLocaleString('zh-CN')+' 自动停用。';
      const dirty=!copy.equal(c,saved)||supportsClock()&&field('sleep_enabled').checked!==sleepSaved;
      status.textContent=revision===null?'保存状态待核对':(dirty?'预览 · 保存后':'下一条消息')+
        (c.capsule_enabled?(!lines.length?'没有附加设置':'会带上 '+lines.length+' 项设置'):'不附上设置和时间');
      if(remaining!==null&&remaining<=0&&c.capsule_enabled&&c.state_enabled)status.textContent+=' · 短期状态已到期';
    }catch{status.textContent='请检查填写内容和截止时间。';}
  }
  function resetReview(){
    ++reviewToken;review=null;
    $('#capsule-import-note').textContent='';$('#capsule-import-value').textContent='';
    $('#capsule-apply').hidden=true;
    $('#capsule-review').disabled=busy||!$('#capsule-source').value;
  }
  function clearSources(){
    resetReview();
    $('#capsule-source').replaceChildren();
    $('#capsule-excerpts').replaceChildren();$('#capsule-excerpt-note').textContent='';
    for(const el of dialog.querySelectorAll('details'))el.open=false;
  }
  function fill(result){
    const copy=window.GuitingContextCopy;
    const value=copy.payload(result,target.root||target.id);
    extended=result.capsule_version===1||Object.hasOwn(value.config,'capsule_enabled');
    clearClock();sleepSaved=value.sleep_enabled??null;
    field('sleep_enabled').checked=sleepSaved!==false;
    saved=copy.expand(value.config);revision=value.revision;
    for(const key of [...fields,...extra])field(key).value=saved[key];
    for(const key of [...toggles,'capsule_enabled'])field(key).checked=saved[key];
    field('short_term_until').value=localDate(saved.short_term_until);
    for(const el of form.querySelectorAll('[data-capsule]'))el.hidden=!extended;
    $('#capsule-import').hidden=!extended||!target.identitySources;
    $('#capsule-recent').hidden=!extended||!target.recentMessages;
    $('#capsule-history').textContent=target.provider==='codex'?'最近对话由 Codex 线程接续，关闭胶囊不会清除历史。':
      '最近对话按 API 历史设置带入，关闭胶囊不会清除历史。';
    paint();
  }
  async function refresh(){
    if(!current()||busy)return;
    const attempt=++serial, owner=target;revision=null;clearClock();clearSources();pending(true);note('正在读取本窗设置…');
    try{
      const result=await owner.request(endpoint(owner.id));
      if(attempt!==serial||owner!==target||!current())return;
      fill(result);note(result.updated_at?'已与服务器同步，保存后从下一条消息生效。':'还没有自定义设置，填写后保存即可。');
    }catch{if(attempt===serial)note('暂时无法读取设置，请联网后刷新。',true);}
    finally{if(attempt===serial){pending(false);paint();}}
  }
  async function open(next){
    if(dialog.open)return;
    if(!next?.isCurrent()){window.GuitingPreview.toast('请先连接归汀并打开一个会话。');return;}
    // A close event may still be queued when another conversation opens.
    clearDialog();
    target=next;revision=null;returnFocus=document.activeElement;$('#context-session-name').textContent=next.title||'当前会话';
    dialog.showModal();dialog.scrollTop=0;await refresh();
  }
  function clearDialog(){
    ++serial;target=null;revision=null;saved=null;busy=false;extended=false;
    clearTimeout(expiryTimer);clearClock();sleepSaved=null;clearSources();form.reset();clockControls();note('');
    for(const el of form.querySelectorAll('[data-capsule]'))el.hidden=true;
    for(const key of ['context-mode-cue','context-session-name','capsule-status','capsule-value','capsule-history'])$('#'+key).textContent='';
  }
  $('#context-close').onclick=()=>{if(!busy)dialog.close();};
  dialog.addEventListener('cancel',event=>{if(busy)event.preventDefault();});
  dialog.addEventListener('close',()=>{
    if(dialog.open)return;
    clearDialog();if(returnFocus?.isConnected)returnFocus.focus({preventScroll:true});returnFocus=null;
  });
  window.addEventListener('guiting:auth-change',e=>{
    if(!e.detail?.connected&&dialog.open){clearDialog();dialog.close();}
  });
  $('#context-refresh').onclick=refresh;
  $('#context-reset').onclick=()=>{form.reset();clearClock();clearSources();paint();note('表单已恢复默认，点击保存后才会生效。');};
  form.addEventListener('input',paint);
  form.addEventListener('change',paint);
  $('#capsule-recent').ontoggle=()=>{
    const el=$('#capsule-excerpts'),hint=$('#capsule-excerpt-note');
    el.replaceChildren();hint.textContent='';
    if(!$('#capsule-recent').open||!current()||busy)return;
    const messages=target.recentMessages?.()||[];
    if(!messages.length)hint.textContent='请在当前聊天加载完成后查看可用文字。';
    for(const m of messages){
      const button=document.createElement('button'),text=Array.from(m.text).slice(0,160).join('');
      button.type='button';button.textContent=text+(text.length<m.text.length?'…（仅摘录所示部分）':'');
      button.onclick=()=>{
        if(!current()||busy||!target.recentMessages().some(row=>row.id===m.id&&row.text===m.text)){
          el.replaceChildren();hint.textContent='原消息已变化，请重新展开。';return;
        }
        const dest=field($('#capsule-destination').value),joined=[dest.value.trim(),text.trim()].filter(Boolean).join('\n');
        if(joined.length>dest.maxLength){hint.textContent='超过该栏长度，请先精简已有内容。';return;}
        dest.value=joined;hint.textContent='已摘录到下方，仍需保存。';paint();dest.focus();
      };
      el.append(button);
    }
  };
  const source=$('#capsule-source');
  $('#capsule-import').ontoggle=()=>{
    source.replaceChildren();resetReview();
    if(!$('#capsule-import').open||!current()||busy)return;
    const rows=target.identitySources?.()||[];
    source.add(new Option(rows.length?'选择一条对话':'没有其他可选对话',''));
    for(const row of rows)source.add(new Option((row.provider==='codex'?'Codex':'API')+' · '+(row.title||'未命名对话'),row.id));
  };
  source.onchange=resetReview;
  function sourceAvailable(owner,id){
    return owner===target&&current()&&id&&id===source.value&&id!==(owner.root||owner.id)&&
      owner.identitySources?.().some(row=>row.id===id);
  }
  $('#capsule-review').onclick=async()=>{
    const owner=target,id=source.value;
    if(busy||!sourceAvailable(owner,id))return;
    resetReview();
    const attempt=reviewToken,hint=$('#capsule-import-note');
    hint.textContent='正在核对…';
    try{
      const value=await owner.request(endpoint(id)+'/identity');
      if(attempt!==reviewToken||!sourceAvailable(owner,id))return;
      const item=window.GuitingContextCopy.reviewIdentity(value,id);
      if(!item){hint.textContent='原对话没有启用的身份或语气设置。';return;}
      review={...item,id};
      $('#capsule-import-value').textContent=item.text;
      hint.textContent='来源修订 '+item.revision+' · 填入会替换下列项目，其他栏目保留。';
      $('#capsule-apply').hidden=false;
    }catch{if(attempt===reviewToken)hint.textContent='无法核对来源，当前填写内容已保留。';}
  };
  $('#capsule-apply').onclick=()=>{
    if(busy||!review||!sourceAvailable(target,review.id))return;
    for(const [k,v] of Object.entries(review.fields))field(k).value=v;
    resetReview();paint();
    $('#capsule-import-note').textContent='已填入，核对后再保存。原有开关保持不变。';
  };
  form.onsubmit=async event=>{
    event.preventDefault();if(busy||revision===null)return;
    if(!current()){note('会话或登录状态已变化，请重新打开本窗设置。',true);return;}
    let config;
    try{config=values();window.GuitingContextCopy.expand(config);}
    catch{note('请检查文字长度、特殊字符和短期状态截止时间。',true);return;}
    if(config.timezone){try{new Intl.DateTimeFormat('zh-CN',{timeZone:config.timezone}).format();}catch{note('请填写有效时区，例如 Asia/Shanghai，或留空跟随设备。',true);return;}}
    const sleep=supportsClock()?{sleep_enabled:field('sleep_enabled').checked}:{};
    const attempt=serial, owner=target;clearClock();resetReview();pending(true);note('正在保存…');
    try{
      const result=await owner.request(endpoint(owner.id),{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({revision,config,...sleep})});
      if(attempt!==serial||owner!==target||!current())return;
      const copy=window.GuitingContextCopy,confirmed=copy.payload(result,owner.root||owner.id);
      if(confirmed.revision!==revision+1||!copy.equal(confirmed.config,config)||
         supportsClock()&&confirmed.sleep_enabled!==sleep.sleep_enabled)throw Error('unconfirmed');
      fill(result);note('已保存，从下一条消息生效。');
    }catch(error){if(attempt===serial){revision=null;note(String(error?.message).includes('409')?'设置已在其他页面修改；请刷新后再编辑，避免覆盖。':'保存结果尚未确认，请刷新核对。填写的内容仍在此处。',true);}}
    finally{if(attempt===serial){pending(false);paint();}}
  };
  const budgetDialog=$('#budget-dialog');
  let budgetTarget=null,budgetSerial=0,budgetBusy=false,budgetTimer=null,budgetFocus=null,budgetReport=null;
  let compactState=null,compactBusy=false,compactRequest=null;
  const numeric=value=>Number.isSafeInteger(value)&&value>=0;
  const format=value=>numeric(value)?value.toLocaleString('zh-CN'):'尚未提供';
  function clearBudget(){
    $('#budget-auto-preparation-status').textContent='';
    budgetReport=null;compactState=null;$('#compact-controls').hidden=true;$('#compact-confirm').hidden=true;
    $('#budget-stage').hidden=true;delete $('#budget-stage').dataset.stage;$('#budget-stage-status').textContent='';$('#budget-stage-distance').textContent='';
    $('#budget-details').hidden=true;$('#budget-meter').hidden=true;$('#budget-model').textContent='';
    for(const el of budgetDialog.querySelectorAll('[data-budget-value]'))el.textContent='';
  }
  function showBudget(value){
    const stage=window.GuitingContextStages.analyze(value,{id:budgetTarget.id,provider:budgetTarget.provider});
    if(value?.ok!==true||value.contract_version!==1||value.api_session!==budgetTarget.id||!['api','codex'].includes(value.provider)||!value.usage||typeof value.usage!=='object')throw Error('invalid');
    budgetReport=structuredClone(value);const codex=value.provider==='codex',usage=value.usage;
    $('#budget-stage').hidden=false;$('#budget-stage-status').textContent=stage.reason;$('#budget-stage').dataset.stage=stage.stage||'unavailable';$('#budget-stage-distance').textContent=stage.available?'距离 600K 建议换窗线还剩 '+format(stage.remaining)+' Token'+(stage.next===null?'':'；下一阶段阈值 '+format(stage.next)+' Token'):'距离换窗线：不可用';$('#budget-stage-prepare').disabled=!budgetTarget.continueDraft||!stage.available;
    $('#budget-details').hidden=false;
    $('#budget-source').textContent=codex?'Codex 实际上报':'API 回复用量';
    $('#budget-model').textContent=typeof value.model==='string'?value.model:'尚未收到模型数据';
    $('#budget-input').textContent=format(usage.input_tokens);$('#budget-output').textContent=format(usage.output_tokens);
    $('#budget-total').textContent=format(usage.total_tokens);$('#budget-window').textContent=format(value.context_window);
    const measured=codex&&numeric(value.context_tokens)&&numeric(value.context_window)&&value.context_window>0;
    $('#budget-used').textContent=measured?format(value.context_tokens):'尚未提供';
    $('#budget-remaining').textContent=measured?format(Math.max(0,value.context_window-value.context_tokens)):'无法计算';
    $('#budget-meter').hidden=!measured;
    if(measured){const percentage=Math.min(100,value.context_tokens/value.context_window*100);$('#budget-progress').value=percentage;$('#budget-percentage').textContent=`约 ${percentage.toFixed(1)}% 已用`;}
    const date=value.observed_at?new Date(value.observed_at):null;
    $('#budget-updated').textContent=date&&!Number.isNaN(date.getTime())?date.toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',second:'2-digit'}):'还没有上报';
    $('#budget-freshness').textContent=value.stale?'历史观测，尚未覆盖最新消息':'最近一次观测；下一次请求可能变化';
    const status=value.compaction?.status;
    $('#budget-compaction').textContent=!codex?'当前 API 未提供压缩状态':status==='compacting'?'Codex 正在压缩上下文':status==='completed'?'已观察到压缩完成':status==='unknown'?'上次压缩结果待确认':'尚未观察到压缩事件';
    const note=window.GuitingContextStages.cacheNote?.(usage)||'';
    $('#budget-explanation').textContent=note+(codex
      ?'上下文占用包含模型开销，和订阅额度分开计算。下轮可用空间可能变化。'
      :'输入和输出取自最近一次实际回复。API 未提供窗口上限，无法估算占用比例和剩余空间。');
  }
  async function refreshBudget(){
    if(!budgetDialog.open||budgetBusy||compactBusy||!budgetTarget)return;
    clearTimeout(budgetTimer);const owner=budgetTarget,attempt=++budgetSerial;
    if(!owner.isCurrent()){clearBudget();$('#budget-feedback').textContent='会话或登录状态已变化，请重新打开。';return;}
    budgetBusy=true;$('#budget-refresh').disabled=true;$('#budget-feedback').textContent='正在读取…';
    try{const result=await owner.request(`/app/sessions/${encodeURIComponent(owner.id)}/context-budget`);
      if(attempt!==budgetSerial||!budgetDialog.open||owner!==budgetTarget)return;
      if(!owner.isCurrent())throw Error('changed');showBudget(result);$('#budget-feedback').textContent='';
      try{const compact=await owner.request(`/app/sessions/${encodeURIComponent(owner.id)}/compact`);
        if(attempt===budgetSerial&&owner===budgetTarget&&owner.isCurrent())showCompact(compact);
      }catch{if(attempt===budgetSerial){compactState=null;$('#compact-controls').hidden=true;}}
    }catch{if(attempt===budgetSerial){clearBudget();$('#budget-feedback').textContent='暂时无法读取上下文用量，请联网后刷新。';}}
    finally{if(attempt===budgetSerial){budgetBusy=false;$('#budget-refresh').disabled=false;if(budgetDialog.open)budgetTimer=setTimeout(refreshBudget,5000);}}
  }
  function openBudget(next){
    if(budgetDialog.open||!next?.isCurrent())return;
    ++budgetSerial;budgetBusy=false;compactBusy=false;compactRequest=null;clearTimeout(budgetTimer);
    budgetTarget=next;budgetFocus=document.activeElement;clearBudget();$('#budget-auto-preparation').hidden=!next.setAutoPrepare;$('#budget-auto-preparation-toggle').checked=!!next.autoPrepareEnabled?.();$('#budget-auto-preparation-toggle').disabled=next.provider!=='codex';$('#budget-auto-preparation-status').textContent=next.provider==='codex'?'阅读条件须满足实际 1,000K 容量及有效观测。':'当前 API 缺少可确认的上下文观测，未提供自动准备。';$('#budget-session-name').textContent=next.title||'当前会话';budgetDialog.showModal();refreshBudget();
  }
  $('#budget-stage-prepare').onclick=()=>{const owner=budgetTarget;if(!owner?.isCurrent()||budgetBusy||compactBusy||!budgetReport)return;const stage=window.GuitingContextStages.analyze(budgetReport,{id:owner.id,provider:owner.provider});if(!stage.available){$('#budget-stage').dataset.stage='unavailable';$('#budget-stage-status').textContent=stage.reason;$('#budget-stage-distance').textContent='距离换窗线：不可用';$('#budget-stage-prepare').disabled=true;return;}budgetDialog.close();window.GuitingContinuation.open(owner);};
  $('#budget-auto-preparation-toggle').onchange=async()=>{const owner=budgetTarget;if(!owner?.isCurrent()||!owner.setAutoPrepare)return;const checkbox=$('#budget-auto-preparation-toggle'),current=()=>budgetDialog.open&&budgetTarget===owner&&owner.isCurrent();checkbox.disabled=true;try{await owner.setAutoPrepare(checkbox.checked);if(current())$('#budget-auto-preparation-status').textContent='选择已保存到当前设备；材料准备后仍需本人核对。';}catch{if(current()){checkbox.checked=!!owner.autoPrepareEnabled?.();$('#budget-auto-preparation-status').textContent='选择尚未保存，请稍后重试。';}}finally{if(current())checkbox.disabled=owner.provider!=='codex';}};
  $('#budget-refresh').onclick=refreshBudget;
  $('#budget-close').onclick=()=>budgetDialog.close();
  budgetDialog.addEventListener('close',()=>{if(budgetDialog.open)return;++budgetSerial;clearTimeout(budgetTimer);budgetTarget=null;budgetBusy=false;clearBudget();$('#budget-feedback').textContent='';if(budgetFocus?.isConnected)budgetFocus.focus({preventScroll:true});});
  function showCompact(value){
    if(value?.ok!==true||value.contract_version!==1||value.api_session!==budgetTarget.id||typeof value.supported!=='boolean'){compactState=null;$('#compact-controls').hidden=true;return;}
    compactState=value;$('#compact-controls').hidden=!value.supported;
    const status=value.operation?.status;
    const labels={queued:'压缩已排队',preparing:'正在准备压缩',dispatching:'已请求压缩，等待进度',running:'正在压缩上下文',unknown:'压缩结果待确认。请核对结果；当前会话暂不能发送，可使用续窗包。',reconcile_queued:'已排队核对结果',reconciling:'正在核对压缩结果',completed:'压缩已完成，原聊天记录仍保留。',failed:'压缩未完成，可以再次尝试。'};
    $('#compact-status').textContent=status?(labels[status]||'状态待确认'):'压缩会整理模型使用的上下文，原聊天记录保留。';
    $('#compact-start').disabled=compactBusy||!value.can_start;$('#compact-reconcile').hidden=status!=='unknown';$('#compact-reconcile').disabled=compactBusy;
    if(value.operation?.request_id===compactRequest&&['completed','failed'].includes(status))compactRequest=null;
  }
  $('#compact-start').onclick=()=>{if(compactState?.can_start&&!compactBusy)$('#compact-confirm').hidden=false;};
  $('#compact-cancel').onclick=()=>$('#compact-confirm').hidden=true;
  async function compact(reconcile=false){
    if(compactBusy||!budgetTarget?.isCurrent()||!compactState)return;
    if(reconcile?compactState.operation?.status!=='unknown':!compactState.can_start)return;
    const owner=budgetTarget,attempt=budgetSerial;
    const rid=reconcile?compactState.operation.request_id:(compactRequest||crypto.randomUUID());compactRequest=rid;
    compactBusy=true;clearTimeout(budgetTimer);$('#compact-confirm').hidden=true;showCompact(compactState);$('#compact-status').textContent=reconcile?'正在请求核对…':'正在提交压缩…';
    try{const result=await owner.request(`/app/sessions/${encodeURIComponent(owner.id)}/compact${reconcile?'/reconcile':''}`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({request_id:rid})});
      if(attempt===budgetSerial&&owner===budgetTarget&&owner.isCurrent())showCompact(result);
    }catch{if(attempt===budgetSerial)$('#compact-status').textContent='提交结果尚未确认，请刷新核对。不会自动重试压缩。';}
    finally{if(attempt===budgetSerial){compactBusy=false;$('#compact-start').disabled=true;$('#compact-reconcile').disabled=false;if(budgetDialog.open)budgetTimer=setTimeout(refreshBudget,1000);}}
  }
  $('#compact-submit').onclick=()=>compact();$('#compact-reconcile').onclick=()=>compact(true);

  window.addEventListener('guiting:auth-change',e=>{if(!e.detail?.connected){++budgetSerial;clearTimeout(budgetTimer);budgetTarget=null;budgetBusy=false;clearBudget();if(budgetDialog.open)budgetDialog.close();}});
  const openContinuation=next=>window.GuitingContinuation.open(next);
  window.GuitingContext=Object.freeze({open,openBudget,openContinuation});
})();
