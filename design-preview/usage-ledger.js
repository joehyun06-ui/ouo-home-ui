/* The ledger reads observed data only. No model calls or synthetic fallback. */
(() => {
  'use strict';
  const $=id=>document.getElementById(id),dialog=$('ledger-dialog'),rawDialog=$('ledger-raw-dialog');
  const shell=$('app-shell'),originalTitle=document.title;
  let account=null,returnUrl=null,routeKey='';
  function route(){
    if(!/^#usage(?:\?|$)/.test(location.hash))return null;
    const q=new URLSearchParams(location.hash.slice(7));
    return {id:q.get('session')||'',mode:['api','codex'].includes(q.get('mode'))?q.get('mode'):null,scope:q.get('scope')==='all'?'all':'session',model:(q.get('model')||'').slice(0,200)};
  }
  function routeUrl(value){const q=new URLSearchParams({session:value.id,mode:value.mode,scope:value.scope});if(value.model)q.set('model',value.model);return '#usage?'+q;}
  function rememberRoute(){if(!target)return;history.replaceState(history.state,'',routeUrl({id:target.id,mode:$('ledger-mode').value,scope:$('ledger-scope').value,model:$('ledger-model').value}));routeKey=JSON.stringify(route());}
  function showPage(){const changed=dialog.hidden;shell.hidden=true;dialog.hidden=false;document.title='归汀 · 使用量';if(changed)window.dispatchEvent(new CustomEvent('guiting:page-change',{detail:{page:'usage'}}));}
  function hidePage(){const changed=!dialog.hidden;dialog.hidden=true;shell.hidden=false;document.title=originalTitle;if(changed)window.dispatchEvent(new CustomEvent('guiting:page-change',{detail:{page:shell.dataset.page}}));}
  let target=null,serial=0,state=null,saving=false,focus=null;
  let policyBase=null,policyConflict=false,liveTimer=null,liveEpoch=0,liveBusy=false,liveSupported=true,lastRead=null,pageActive=true;
  let entrySerial=0,entryCursor=null,entryNext=null,entryBack=[],entryBusy=false;
  let rawRecord=null;
  const numeric=v=>Number.isSafeInteger(v)&&v>=0;
  const n=v=>numeric(v)?v.toLocaleString('zh-CN'):'不可用';
  const pct=v=>typeof v==='number'&&Number.isFinite(v)?(v*100).toFixed(1)+'%':'不可用';
  const feedback=(text,error=false)=>{$('ledger-feedback').textContent=text;$('ledger-feedback').dataset.error=String(error);};
  const query=()=>new URLSearchParams({mode:$('ledger-mode').value,scope:$('ledger-scope').value,...($('ledger-model').value?{model:$('ledger-model').value}:{})}).toString();
  const path=()=>`/app/sessions/${encodeURIComponent(target.id)}/usage-ledger`;
  const alive=owner=>!dialog.hidden&&owner===target&&owner?.isCurrent();
  const liveNote=(text,stale=false)=>{$('ledger-live-status').textContent=text;$('ledger-live-status').dataset.stale=String(stale);};
  const readTime=()=>lastRead?'最近读取 '+lastRead.toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',second:'2-digit'}):'尚未读取';
  function stopLive(){clearTimeout(liveTimer);liveTimer=null;++liveEpoch;liveBusy=false;}
  function canLive(){return pageActive&&document.visibilityState==='visible'&&$('ledger-auto-refresh').checked&&liveSupported&&state&&!saving&&alive(target);}
  function scheduleLive(){clearTimeout(liveTimer);liveTimer=null;if(canLive()&&!liveBusy)liveTimer=setTimeout(()=>void refreshLive(),15000);}
  function readDone(){lastRead=new Date();liveNote(`${$('ledger-auto-refresh').checked?'可见时每 15 秒更新':'自动更新已暂停'} · ${readTime()}`);}
  async function refreshLive(){
    if(target&&!target.isCurrent()){close();return;}
    if(!canLive()||liveBusy)return;
    const owner=target,attempt=serial,epoch=liveEpoch,q=query();liveBusy=true;liveNote(`正在更新 · ${readTime()}`);
    const current=()=>owner===target&&!dialog.hidden&&attempt===serial&&epoch===liveEpoch&&q===query();
    try{
      const value=await owner.request(path()+'?'+q);
      if(!current())return;if(!owner.isCurrent()){close();return;}
      const retentionChanged=retentionKey(value)!==retentionKey(state);
      const top=dialog.scrollTop;render(value,true);dialog.scrollTop=top;readDone();
      if(retentionChanged){clearEntries();void entries();}
    }catch(error){if(current()){
      if(['401','403'].includes(error.message)){close();return;}
      if(error.message==='404')liveSupported=false;
      liveNote(`${liveSupported?'自动更新失败，保留上次统计':'此后端暂不支持自动更新，请手动刷新'} · ${readTime()}；当前预警待确认`,true);
      $('ledger-threshold').textContent='更新未确认，当前换窗预警不可用。';$('ledger-threshold').dataset.warning='false';
      $('ledger-context-source').textContent='上次读取的历史观测，当前占用待确认。';
      rolloverUnavailable('更新未确认，当前换窗阶段不可用。');
    }}finally{if(current()){liveBusy=false;scheduleLive();}}
  }
  const money=costs=>Array.isArray(costs)&&costs.some(c=>typeof c.amount==='string')?costs.filter(c=>typeof c.amount==='string').map(c=>`${c.amount} ${c.currency}${c.complete?'':'（部分）'}`).join(' / '):'不可用';
  function retentionKey(report){
    const r=report?.collection_health?.retention;
    return JSON.stringify([r?.raw_before,r?.records_before,r?.records_removed,r?.retired_sessions]);
  }
  function clearRaw(){
    rawRecord=null;
    $('ledger-raw-json').value='';
    for(const id of ['ledger-raw-source','ledger-raw-note','ledger-raw-feedback'])$(id).textContent='';
    if(rawDialog.open)rawDialog.close();
  }
  rawDialog.addEventListener('close',()=>{if(!rawDialog.open)clearRaw();});
  function clearEntries(){
    ++entrySerial;entryCursor=null;entryNext=null;entryBack=[];entryBusy=false;clearRaw();
    $('ledger-record-prev').disabled=true;$('ledger-record-next').disabled=true;$('ledger-record-status').textContent='';$('ledger-record-list').replaceChildren();
  }
  function clear(){state=null;clearEntries();$('ledger-data-health').textContent='';$('ledger-body').hidden=true;rolloverUnavailable('尚未读取当前观测。');for(const id of ['ledger-cards','ledger-events','ledger-changes','ledger-diagnostics','ledger-trends','ledger-budgets'])$(id).replaceChildren();}
  function rolloverUnavailable(reason){
    $('ledger-rollover-stage').textContent='不可用';$('ledger-rollover-stage').dataset.stage='unavailable';
    $('ledger-rollover-distance').textContent=reason;$('ledger-rollover-source').textContent='';
  }
  function renderRollover(p){
    if(p?.status!=='observed'){
      const reasons={single_session_required:'请选择单个会话；累计消耗不能作为当前上下文占用。',unconfirmed_work:'有未确认工作，当前阶段暂不可判断。',pending_state_unavailable:'工作状态尚未确认。',context_unavailable:'缺少当前上下文观测。',capacity_unavailable:'模型有效容量尚不可用。',context_exceeds_capacity:'上下文观测与容量不一致，请刷新核对。',capacity_below_profile:'观测容量小于 1,000K，此参考方案不适用。',observation_not_current:'当前仅有历史观测，请等待新的用量上报。',source_unavailable:'观测来源尚不可用。',observation_time_unavailable:'观测时间尚不可用。'};
      rolloverUnavailable(p?(Object.hasOwn(reasons,p.reason)?reasons[p.reason]:'缺少可核对的当前阶段观测。'):'当前后端尚未提供换窗阶段观测。');return;
    }
    const labels={normal:'尚未达到准备线',prepare:'已达到接续包准备线',switch:'已达到建议换窗线',priority:'已达到优先换窗线',emergency:'已进入特殊应急区间',capacity_reached:'已达到观测容量上限'};
    $('ledger-rollover-stage').textContent=labels[p.stage];$('ledger-rollover-stage').dataset.stage=p.stage;
    const distance=p.distance_to_switch_tokens>0?`距建议换窗线 ${n(p.distance_to_switch_tokens)} Token`:'已达到建议换窗线';
    $('ledger-rollover-distance').textContent=distance+(p.next_threshold_tokens===null?'；观测容量已用尽。':` · 距${p.stage==='emergency'?'观测容量上限':'下一参考线'} ${n(p.distance_to_next_tokens)} Token`);
    const o=p.observation;
    $('ledger-rollover-source').textContent=`${o.source} · ${new Date(o.observed_at).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',second:'2-digit'})} 的观测`;
  }
  async function entries(cursor=null,back=false){
    if(!state||!alive(target)||entryBusy)return;const owner=target,attempt=serial,job=++entrySerial;
    clearRaw();$('ledger-record-list').replaceChildren();
    entryBusy=true;$('ledger-record-prev').disabled=true;$('ledger-record-next').disabled=true;$('ledger-record-status').textContent='正在读取明细…';
    try{
      const q=new URLSearchParams(query());q.set('limit','25');if(cursor)q.set('cursor',cursor);
      const data=await owner.request(path()+'/records?'+q);
      if(attempt!==serial||job!==entrySerial||!alive(owner))return;
      if(data?.ok!==true||!Array.isArray(data.records)||data.mode!==$('ledger-mode').value||data.scope!==$('ledger-scope').value||data.scope==='session'&&data.session_id!==owner.id||data.model!==($('ledger-model').value||null)||data.records.some(r=>r?.mode!==data.mode||data.scope==='session'&&r.session_id!==owner.id||data.model&&r.model!==data.model)||data.records.length>25||data.next_cursor!==null&&typeof data.next_cursor!=='string')throw Error('invalid');
      if(back)entryBack.pop();else if(cursor)entryBack.push(entryCursor);
      entryCursor=cursor;entryNext=data.next_cursor;
      renderEntries(data.records,owner,job);
      $('ledger-record-status').textContent=`第 ${entryBack.length+1} 页 · 本页 ${data.records.length} 条；上方汇总包含全部保留记录。`;
    }catch(error){if(attempt===serial&&job===entrySerial&&alive(owner))$('ledger-record-status').textContent=error.message==='404'?'当前后端尚未提供分页明细。':'明细暂时不可用或已发生清理，请点击刷新后重试。';}
    finally{if(job===entrySerial){entryBusy=false;$('ledger-record-prev').disabled=!entryBack.length;$('ledger-record-next').disabled=!entryNext;}}
  }
  function renderEntries(rows,owner,job){
    const root=$('ledger-record-list');
    if(!rows.length){const empty=document.createElement('p');empty.className='ledger-note';empty.textContent='当前范围没有已入账明细。';root.append(empty);return;}
    const statuses={completed:'完成',error:'错误',timeout:'超时',rate_limited:'限流',interrupted:'中断'};
    for(const row of rows){
      const item=document.createElement('div');item.className='ledger-record';
      const summary=document.createElement('p'),note=document.createElement('p');note.className='ledger-note';
      const status=Object.hasOwn(statuses,row.status)?statuses[row.status]:'结果不可用';
      const cost=row.mode==='codex'?'订阅模式，API 费用不适用':typeof row.cost?.amount==='string'?row.cost.amount+' '+row.cost.currency:'费用不可用';
      summary.textContent=`${row.at} · ${row.model} · ${status} · 输入 ${n(row.normalized?.metrics?.input)} / 输出 ${n(row.normalized?.metrics?.output)} · ${cost}`;
      item.append(summary);root.append(item);
      const raw=row.raw_usage;
      if(row._retention?.raw_removed===true){note.textContent='原始用量已清理，统计保留。';item.append(note);continue;}
      if(!raw||typeof raw!=='object'||Array.isArray(raw)||!Object.keys(raw).length){note.textContent='原始用量不可用。';item.append(note);continue;}
      const button=document.createElement('button');button.type='button';button.textContent='查看原始用量';button.setAttribute('aria-haspopup','dialog');
      button.onclick=()=>{
        if(!alive(owner)||job!==entrySerial||entryBusy||rawDialog.open)return;
        let json;
        try{
          json=JSON.stringify(raw,(_key,value)=>{
            if(Number.isInteger(value)&&!Number.isSafeInteger(value))throw Error('unsafe_number');
            return value;
          },2);
        }catch{
          note.textContent='此记录无法在浏览器中精确预览。可导出 JSON 核对。';button.replaceWith(note);return;
        }
        rawRecord={owner,job};
        const source=row.mode==='api'?'API · 单次请求':'Codex · 原生用量快照';
        $('ledger-raw-source').textContent=[source,row.at,row.provider_id,row.model].filter(Boolean).join(' · ');
        const coverage=row.usage_complete===false?' · 上报不完整':row.usage_complete!==true?' · 上报完整性未知':'';
        $('ledger-raw-note').textContent='账本保留的历史记录'+coverage+'。'+(row.mode==='codex'?'原生快照可包含线程累计值。':'');
        $('ledger-raw-json').value=json;
        rawDialog.showModal();
      };
      item.append(button);
    }
  }
  $('ledger-raw-copy').onclick=async()=>{
    const record=rawRecord;
    if(!rawDialog.open||!record||record.job!==entrySerial||!alive(record.owner)){clearRaw();return;}
    const field=$('ledger-raw-json'),feedback=$('ledger-raw-feedback');
    try{await navigator.clipboard.writeText(field.value);if(rawRecord===record)feedback.textContent='已复制 JSON。';}
    catch{if(rawRecord===record){feedback.textContent='复制受浏览器限制，请手动选择 JSON。';field.focus();field.select();}}
  };
  function stat(label,value,note=''){
    const card=document.createElement('dl');card.className='ledger-stat';const title=document.createElement('dt'),number=document.createElement('dd'),detail=document.createElement('small');title.textContent=label;number.textContent=value;detail.textContent=note;card.append(title,number,detail);$('ledger-cards').append(card);
  }
  function metric(label,m){stat(label,n(m?.value),m?.reported_requests?`${m.complete?'已上报':'部分已上报'} · ${m.reported_requests}/${m.requests} ${state?.mode==='codex'?'轮':'次请求'}`:state?.mode==='codex'?'缺少可核对的轮次基线或用量字段':'服务未提供');}
  function records(id,values,format,empty){const root=$(id);root.replaceChildren();if(!values.length){const p=document.createElement('p');p.className='ledger-note';p.textContent=empty;root.append(p);return;}for(const v of values){const item=document.createElement('p');item.className='ledger-record';item.textContent=format(v);root.append(item);}}
  function trends(){
    if(!state)return;const rows=state.trends.filter(r=>r.period===$('ledger-period').value),root=$('ledger-trends');root.replaceChildren();
    if(state.trends_complete===false){root.textContent='趋势分组较多，请缩小会话或模型范围；上方汇总仍包含全部保留记录。';return;}
    if(!rows.length){root.textContent='尚无已记录的用量。';return;}
    const table=document.createElement('table'),head=document.createElement('thead'),tr=document.createElement('tr');for(const label of ['时段','服务 / 模型','输入','输出','缓存命中','估算费用']){const th=document.createElement('th');th.scope='col';th.textContent=label;tr.append(th);}head.append(tr);table.append(head);
    const body=document.createElement('tbody');for(const row of rows){const tr=document.createElement('tr');for(const text of [row.at,row.provider_id+' / '+row.model,n(row.summary.metrics.input.value),n(row.summary.metrics.output.value),state.mode==='codex'?'不适用':pct(row.summary.cache_hit_rate),state.mode==='codex'?'不适用':money(row.summary.costs)]){const td=document.createElement('td');td.textContent=text;tr.append(td);}body.append(tr);}table.append(body);root.append(table);
  }
  function policyFields(){const p=state.settings.policy,codex=state.mode==='codex';$('ledger-policy-threshold').value=p.threshold_tokens??'';$('ledger-policy-margin').value=p.warning_margin_tokens??'';$('ledger-policy-zone').value=p.timezone||'Asia/Shanghai';
    for(const id of ['currency','day','month'])$('ledger-policy-'+id).disabled=codex;
    if(codex)$('ledger-policy-currency').value='';else if(!/^[A-Z]{3}$/.test($('ledger-policy-currency').value))$('ledger-policy-currency').value='USD';
    currencyFields();}
  function currencyFields(){if(!state)return;const p=(policyBase||state.settings).policy,c=$('ledger-policy-currency').value;for(const period of ['day','month']){$('ledger-policy-'+period).value=state.mode==='codex'?'':p.budgets?.find(b=>b.currency===c&&b.period===period)?.limit??'';$('ledger-policy-'+period).placeholder=state.mode==='codex'?'订阅模式不适用':'未设置';}}
  function render(value,passive=false){
    if(!window.GuitingLedgerData.validReport(value,{id:target.id,mode:$('ledger-mode').value,scope:$('ledger-scope').value}))throw Error('invalid');
    state=value;const s=value.summary,last=value.last_round,ctx=value.context,codex=value.mode==='codex';$('ledger-body').hidden=false;
    $('ledger-coverage').textContent=`仅统计已记录${codex?'原生轮次':'请求'} · ${s.requests} ${codex?'轮':'次'} · 时区 ${value.timezone}。“全部会话”仅指本账本保留的记录，不代表账户全部用量。未提供的数据标为“不可用”，不补零。`;
    const health=value.collection_health,retention=health?.retention;
    $('ledger-data-health').textContent=health?`采集状态：${n(health.unconfirmed)} 条尚未确认入账，${n(Object.values(health.issues||{}).reduce((a,b)=>a+b,0))} 条已知采集异常${health.unassigned_issues?'；另有 '+n(health.unassigned_issues)+' 条采集异常无法归属会话':''}。${health.capture_pauses?'曾主动停采 '+n(health.capture_pauses)+' 次，停采期间未记录的用量无法确认。':''}${health.budget_has_observed_gaps?'此模式存在采集缺口，预算剩余无法完整确认。':''}${retention?.raw_before?'部分原始用量已按策略清理，归一化统计保留。':''}${retention?.records_removed?'历史记录已清理或删除，统计仅代表保留范围。':retention?.default==='keep_all'&&retention.automatic_cleanup===false?'默认保留全部账本记录，未开启自动清理。':'历史保留策略尚未确认。'}`:'此后端尚未提供持久化采集状态。';
    $('ledger-context-percent').textContent=typeof ctx.used_percent==='number'&&Number.isFinite(ctx.used_percent)?ctx.used_percent.toFixed(1)+'%':'不可用';$('ledger-context-count').textContent=`${n(ctx.tokens)} / ${n(ctx.limit)} Token · 剩余 ${n(ctx.remaining)}`;
    $('ledger-context-meter').hidden=!Number.isFinite(ctx.used_percent);if(Number.isFinite(ctx.used_percent))$('ledger-context-meter').value=Math.min(100,ctx.used_percent);
    $('ledger-threshold').textContent=numeric(ctx.distance_to_threshold)?`距离换窗预警阈值还有 ${n(ctx.distance_to_threshold)} Token${ctx.warning?' · 已接近阈值':''}`:'未设置换窗阈值或缺少上下文观测';$('ledger-threshold').dataset.warning=String(ctx.warning);
    $('ledger-context-source').textContent=ctx.source?`${ctx.source} · ${ctx.stale===false?'最近观测':'历史观测，当前占用待确认'}`:'当前上下文占用尚不可用；累计消耗不能代替上下文大小。';
    renderRollover(value.rollover_preview);
    $('ledger-cards').replaceChildren();metric('上一轮输入',last.metrics.input);metric('上一轮输出',last.metrics.output);metric('上一轮推理',last.metrics.reasoning);
    stat('缓存命中率',codex?'不适用':pct(s.cache_hit_rate),codex?'Codex 订阅不套用 API 缓存':'按已上报输入 Token 加权'+(s.cache_rate_complete?'':' · 数据可能不完整'));
    metric('累计输入',s.metrics.input);metric('累计输出',s.metrics.output);metric('累计 Token',s.metrics.total);
    stat('本轮估算费用',codex?'不适用':money(last.costs),'按本轮价格快照');stat('累计估算费用',codex?'不适用':money(s.costs),'仅 Token 费用');
    stat('今日估算费用',codex?'不适用':money(value.daily.costs),'此模式全部会话');stat('本月估算费用',codex?'不适用':money(value.monthly.costs),'此模式全部会话');
    const saved=s.costs.filter(c=>typeof c.savings==='string').map(c=>c.savings+' '+c.currency).join(' / ');stat('缓存净节省',codex?'不适用':saved||'不可用','相对普通输入计价；可能为负值');
    for(const [label,key]of [['缓存读取','cache_read'],['缓存写入','cache_write'],['缓存未命中','cache_miss']]){if(codex)stat(label,'不适用');else metric(label,s.metrics[key]);}
    const counts=value.message_counts,provenance=value.message_counts_provenance;
    const historyNote=provenance?.status==='available'?`当前选中版本 · 含 ${n(provenance.copied_messages)} 条历史副本`:'会话计数来源未接通或不适用于当前范围';
    for(const [label,key]of [['总轮数','turns'],['总消息数','total'],['可见消息','visible'],['已折叠消息','folded'],['已归档消息','archived']])stat(label,n(counts[key]),key==='turns'&&provenance?.status==='available'?'当前选中版本的用户消息数':key==='folded'||key==='archived'?'暂无独立存储来源；屏幕外消息不算折叠或归档':key==='visible'&&provenance?.status==='available'?'当前历史中可读取的消息；包括屏幕外消息':historyNote);
    stat('已记录轮数',n(s.observed_turns),'不代表全部历史轮数');stat('平均请求延迟',codex?'不适用':typeof s.latency_ms==='number'?s.latency_ms.toFixed(0)+' ms':'不可用',codex?'原生轮次耗时不冒充 API 延迟':`${s.latency_requests} 次请求有耗时`);stat(codex?'轮次失败率':'请求错误率',pct(s.error_rate),`${s.status_requests} ${codex?'轮':'次请求'}有结果`);stat('超时 / 限流',codex?'不可用':`${n(s.timeouts)} / ${n(s.rate_limited)}`,codex?'原生结果未提供独立请求状态':'已记录请求');stat('重试次数',codex?'不可用':n(s.retries),'缺失时不推测为 0');
    $('ledger-cost-note').textContent=codex?'归汀独占绑定线程时，Codex 单轮消耗来自已核对的线程累计差值；上下文来自最近一次原生观测，两者不相加。首次基线缺失、重启、漏轮或压缩时显示不可用；不代表官方订阅账单。订阅额度仍在“我的”中查看，此处不计算 API 缓存或 API 账单。':'费用仅按请求当时保存的价格估算 Token 部分，不含未记录的工具费等项目；价格或用量不完整时不可计算，未换算不同币种。';
    records('ledger-budgets',codex?[]:value.budgets,b=>`${b.period==='day'?'每日':'每月'}预算 ${b.limit} ${b.currency} · 已知支出 ${b.known_spend??'不可用'} · 剩余 ${b.remaining??'不可用'}${b.exceeded===true?' · 已知支出已达到预算':''}${b.complete?'':' · 完整费用待确认'}`,codex?'不适用 · Codex 订阅不计入 API 金额预算；官方额度请到“我的”查看。':'尚未设置预算。');
    $('ledger-budget-policy-note').textContent=codex?'Codex 仅保存换窗预警阈值与统计时区，不修改已有的 API 金额预算配置。':'预算按此模式全部会话计算，筛选模型不会隐藏已花费用量。当前只预警；未完整获取费用时无法保证预算上限。保存保留其他币种的预算。';
    records('ledger-events',value.events,e=>{
      const memory=`重要记忆：${e.memory_preserved===true?'经独立验证保留':e.memory_preserved===false?'独立验证未通过':'不可用'}`;
      if(e.kind==='continuation'){
        const stages={target_created:'新窗已创建，尚未确认发送',message_received:'续窗内容已由后端接收，等待首条回复',reply_completed:'首条回复已完成，续窗成功',reply_failed:'首条回复失败',content_unverified:'新窗首条消息与登记内容不一致，续窗结果不可用'};
        return `${e.at} · 续窗 · ${stages[e.snapshot?.stage]||'缺少权威回执，续窗结果不可用'} · ${memory}`;
      }
      if(e.kind==='compaction'&&e.source==='codex_manual_task'){
        const stages={queued:'压缩已排队',preparing:'正在准备压缩',dispatching:'已请求压缩，等待回执',running:'正在压缩',unknown:'压缩结果待确认',reconcile_queued:'已排队核对结果',reconciling:'正在核对结果',completed:'压缩任务已确认完成',failed:'压缩任务失败'};
        return `${e.at} · 手动压缩 · ${stages[e.snapshot?.stage]||'状态不可用'}${e.snapshot?.after_usage_observed?' · 压缩后用量已观测':''} · 压缩前 ${n(e.before_tokens)} / 压缩后 ${n(e.after_tokens)} · ${memory}`;
      }
      return `${e.at} · ${{compaction:'上下文压缩',model_switch:'模型切换'}[e.kind]||e.kind} · ${{completed:'已完成',failed:'失败',unknown:'结果不可用',observed:'已观察'}[e.status]||e.status}${e.kind==='compaction'?` · 压缩前 ${n(e.before_tokens)} / 压缩后 ${n(e.after_tokens)}`:''} · ${memory}`;
    },'尚无压缩或续窗记录；完成状态不等于记忆已保留。');
    records('ledger-changes',[...value.configuration_changes,...value.events.filter(e=>e.kind==='model_switch')],r=>`${r.at} · ${r.before_model||''} → ${r.model||r.snapshot?.model||'不可用'} · 变化：${r.changed?.join('、')||'服务端记录'} · 上限 ${n(r.context_limit??r.snapshot?.context_limit)}`,'尚无模型、价格或缓存策略变化记录。');
    const reasons={stable_prefix_changed:'稳定前缀变化',model:'模型变化',price:'价格快照变化',cache_policy:'缓存策略变化',config_revision:'配置版本变化',context_limit:'上下文上限变化',provider_cache_expiry_or_routing_unknown:'可能过期或路由变化，原因未确认'};
    records('ledger-diagnostics',value.cache_diagnostics,r=>`${r.at} · 命中率 ${pct(r.from_rate)} → ${pct(r.to_rate)} · 待核对：${r.possible_causes.map(k=>reasons[k]||k).join('、')}（诊断线索，尚未证实因果）`,'尚无可比较的缓存异常；保持稳定提示词与工具前缀，动态内容放在后段，并核对服务商缓存机制。');
    const selected=$('ledger-model').value,models=[...new Set([...value.models,...(selected?[selected]:[])])];$('ledger-model').replaceChildren(new Option('全部模型',''),...models.map(m=>new Option(m,m)));$('ledger-model').value=selected;
    if(!passive){policyBase=structuredClone(value.settings);policyConflict=false;policyFields();}
    $('ledger-policy-changed').textContent=policyBase&&policyBase.revision!==value.settings.revision?'其他页面已更新设置；当前填写保留，保存时会核对版本。':'';
    trends();
  }
  async function load(){
    if(!target)return;stopLive();liveSupported=true;policyBase=null;policyConflict=false;const owner=target,attempt=++serial;clear();feedback('正在读取使用量…');liveNote('正在读取…');$('ledger-policy-save').disabled=true;
    try{if(!alive(owner))throw Error('changed');const value=await owner.request(path()+'?'+query());if(attempt!==serial||!alive(owner))return;render(value);readDone();feedback('');await entries();}
    catch(error){if(attempt===serial){clear();feedback(error.message==='404'?'账本采集尚未接入此后端；当前没有可展示的统计。':'账本暂时不可用，请刷新。不会用示例数值代替真实记录。',true);}}
    finally{if(attempt===serial){$('ledger-policy-save').disabled=!state||policyConflict||saving;if(!state)liveNote('自动更新尚未开始，请刷新后核对。',true);scheduleLive();}}
  }
  $('ledger-policy-form').onsubmit=async event=>{
    event.preventDefault();if(!state||!policyBase||policyConflict||saving||!alive(target))return;const owner=target,attempt=serial,mode=$('ledger-mode').value,old=policyBase;
    try{
      const integer=id=>{const v=$(id).value;if(v==='')return null;const parsed=Number(v);if(!numeric(parsed))throw Error('请填写有效的整数 Token。');return parsed;};
      const currency=$('ledger-policy-currency').value;if(mode==='api'&&!/^[A-Z]{3}$/.test(currency))throw Error('币种请填写三位大写字母。');
      const budgets=mode==='codex'?structuredClone(old.policy.budgets||[]):(old.policy.budgets||[]).filter(b=>b.currency!==currency);if(mode==='api')for(const period of ['day','month']){const limit=$('ledger-policy-'+period).value.trim();if(limit){if(!/^\d+(?:\.\d{1,12})?$/.test(limit))throw Error('预算请填写非负金额。');budgets.push({period,currency,limit});}}
      saving=true;stopLive();$('ledger-policy-save').disabled=true;feedback('正在保存阈值与预算…');
      await owner.request(`/app/usage-ledger/settings/${mode}`,{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({revision:old.revision,policy:{threshold_tokens:integer('ledger-policy-threshold'),warning_margin_tokens:integer('ledger-policy-margin'),timezone:$('ledger-policy-zone').value,budgets}})});
      if(attempt===serial&&alive(owner)){await load();if(alive(owner))feedback('阈值与预算已保存。');}
    }catch(error){if(attempt===serial&&alive(owner)){feedback(error.message==='409'?'设置已在其他页面修改，请刷新后再保存。':error.message||'保存结果尚未确认，请刷新后核对。',true);if(error.message==='409')policyConflict=true;}}
    finally{if(owner===target){saving=false;if(alive(owner)){$('ledger-policy-save').disabled=!state||policyConflict;scheduleLive();}}}
  };
  async function download(format){if(!state||!alive(target))return;const owner=target,attempt=serial;
    try{const text=await owner.request(path()+'/export?'+query()+'&format='+format,{},'text');if(attempt!==serial||!alive(owner))return;
      const blob=new Blob([format==='csv'?'\ufeff'+text:text],{type:format==='csv'?'text/csv':'application/json'}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=`归汀-${$('ledger-mode').value}-用量账本.${format}`;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
    }catch{if(attempt===serial&&alive(owner))feedback('导出暂时不可用，请重试。',true);}}
  $('ledger-export-json').onclick=()=>void download('json');$('ledger-export-csv').onclick=()=>void download('csv');
  $('ledger-record-next').onclick=()=>{if(entryNext&&!entryBusy)void entries(entryNext);};$('ledger-record-prev').onclick=()=>{if(entryBack.length&&!entryBusy)void entries(entryBack.at(-1),true);};
  for(const id of ['ledger-scope','ledger-mode','ledger-model'])$(id).onchange=()=>{if(id!=='ledger-model')$('ledger-model').replaceChildren(new Option('全部模型',''));rememberRoute();void load();};
  function reset(){stopLive();++serial;target=null;saving=false;policyBase=null;policyConflict=false;lastRead=null;clear();feedback('');liveNote('');$('ledger-policy-changed').textContent='';$('ledger-session').textContent='';$('ledger-policy-form').reset();for(const id of ['ledger-context-percent','ledger-context-count','ledger-threshold','ledger-context-source','ledger-cost-note','ledger-coverage'])$(id).textContent='';}
  function close(){reset();routeKey='';hidePage();if(route()){if(returnUrl){const url=returnUrl;returnUrl=null;history.replaceState(null,'',url);}else history.replaceState(null,'',location.pathname+location.search);}if(focus?.isConnected&&!shell.hidden)focus.focus({preventScroll:true});}
  $('ledger-period').onchange=trends;$('ledger-policy-currency').onchange=currencyFields;$('ledger-refresh').onclick=()=>void load();$('ledger-close').onclick=close;
  window.addEventListener('guiting:auth-change',event=>{if(event.detail?.connected){syncRoute();return;}const hadAccount=!!account||!!target;account=null;if(hadAccount)close();else{reset();syncRoute();}$('ledger-session-select').replaceChildren();delete $('ledger-session-select').dataset.sessions;});
  $('ledger-auto-refresh').onchange=()=>{stopLive();if($('ledger-auto-refresh').checked)void refreshLive();else liveNote(`自动更新已暂停 · ${readTime()}`);};
  document.addEventListener('visibilitychange',()=>{stopLive();if(document.visibilityState==='visible')void refreshLive();else if(target)liveNote(`页面在后台，自动更新已暂停 · ${readTime()}`);});
  window.addEventListener('pagehide',()=>{pageActive=false;stopLive();});
  window.addEventListener('pageshow',()=>{pageActive=true;void refreshLive();});
  function readTarget(next,value){
    reset();target=next;$('ledger-session').textContent=next.title||'当前会话';
    $('ledger-mode').value=value.mode|| (next.provider==='codex'?'codex':'api');$('ledger-scope').value=value.scope;
    $('ledger-model').replaceChildren(new Option('全部模型',''),...(value.model?[new Option(value.model,value.model)]:[]));$('ledger-model').value=value.model;
    $('ledger-session-select').value=next.id;rememberRoute();void load();
  }
  function syncRoute(){
    const value=route();if(!value){if(!dialog.hidden){reset();routeKey='';hidePage();if(focus?.isConnected)focus.focus({preventScroll:true});}return;}
    showPage();
    if(!account){reset();routeKey='';feedback('连接归汀后可查看真实使用量。请先回到会话完成连接。');return;}
    const id=value.id||account.selectedId,key=JSON.stringify({...value,id});
    if(routeKey===key&&target?.isCurrent())return;
    const next=account.resolve(id);
    if(!next?.isCurrent()){reset();routeKey='';$('ledger-session-select').value='';feedback('此会话已删除或当前连接不可访问，请选择其他会话。',true);return;}
    routeKey=key;readTarget(next,value);
  }
  function open(next){
    if(!next?.isCurrent())return;
    focus=document.activeElement;if(!route())returnUrl=location.pathname+location.search+location.hash;
    history.pushState(null,'',routeUrl({id:next.id,mode:next.provider==='codex'?'codex':'api',scope:'session'}));
    showPage();readTarget(next,{mode:null,scope:'session',model:''});routeKey=JSON.stringify({...route(),id:next.id});$('ledger-title').focus({preventScroll:true});
  }
  $('ledger-session-select').onchange=()=>{
    const next=account?.resolve($('ledger-session-select').value);if(!next?.isCurrent())return;
    const value={id:next.id,mode:next.provider==='codex'?'codex':'api',scope:'session',model:''};
    history.pushState(null,'',routeUrl(value));syncRoute();
  };
  document.querySelectorAll('[data-open-usage]').forEach(button=>button.addEventListener('click',()=>{
    const next=account?.resolve(account.selectedId);if(next?.isCurrent()){open(next);return;}
    focus=document.activeElement;returnUrl=location.pathname+location.search+location.hash;history.pushState(null,'','#usage');syncRoute();$('ledger-title').focus({preventScroll:true});
  }));
  window.addEventListener('popstate',syncRoute);window.addEventListener('hashchange',syncRoute);
  window.GuitingLedger=Object.freeze({open,updateAccount(next){
    if(account&&account.key!==next.key){reset();routeKey='';}
    account=next;const select=$('ledger-session-select'),selected=target?.id||'';
    const signature=JSON.stringify(next.sessions.map(s=>[s.id,s.title]));
    if(select.dataset.sessions!==signature){select.dataset.sessions=signature;select.replaceChildren(new Option('选择会话',''),...next.sessions.map(s=>new Option(s.title||'未命名会话',s.id)));select.value=selected;}
    syncRoute();
  }});
  syncRoute();
})();
