/* Observed context only; this policy never creates, sends or compacts. */
((root,factory)=>{const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.GuitingContextStages=api;})(globalThis,()=>{
  'use strict';
  const MAX_AGE_MS=300000,MIN_CAPACITY=1000000,LINES=[500000,600000,700000,800000];
  const integer=v=>Number.isSafeInteger(v)&&v>=0;
  function analyze(value,{id,provider,now=Date.now()}){
    if(value?.ok!==true||value.contract_version!==1||value.api_session!==id||!['api','codex'].includes(value.provider)||provider&&value.provider!==provider||!value.usage||typeof value.usage!=='object'||Array.isArray(value.usage))throw Error('budget_invalid');
    for(const k of ['input_tokens','output_tokens','total_tokens'])if(value.usage[k]!=null&&!integer(value.usage[k]))throw Error('budget_invalid');
    for(const k of ['context_tokens','context_window'])if(value[k]!=null&&!integer(value[k]))throw Error('budget_invalid');
    if(value.stale!==undefined&&typeof value.stale!=='boolean'||value.model!=null&&typeof value.model!=='string'||value.observed_at!=null&&(typeof value.observed_at!=='string'||!Number.isFinite(Date.parse(value.observed_at))))throw Error('budget_invalid');
    if(value.compaction!=null&&(!['compacting','completed','unknown'].includes(value.compaction.status)))throw Error('budget_invalid');
    const unavailable=reason=>({available:false,reason,remaining:null,next:null,stage:null});
    if(value.provider!=='codex')return unavailable('API 尚未提供可确认的当前上下文占用，不套用累计输入用量。');
    if(!integer(value.context_tokens)||!integer(value.context_window)||value.context_window===0)return unavailable('上下文占用或实际容量不可用，无法判断换窗阶段。');
    if(value.context_tokens>value.context_window)return unavailable('观测占用超过上报容量，需重新核对，未判断换窗阶段。');
    if(value.context_window<MIN_CAPACITY)return unavailable('实际容量不足 1,000K，不套用 500K～800K 换窗方案。');
    if(value.stale!==false||value.observed_at==null)return unavailable('历史或未确认观测，换窗阶段不可用。');
    const age=now-Date.parse(value.observed_at);if(age< -30000||age>MAX_AGE_MS)return unavailable('观测时间异常或超过 5 分钟，换窗阶段不可用。');
    if(['compacting','unknown'].includes(value.compaction?.status))return unavailable('压缩进行中或结果未知，换窗阶段待重新核对。');
    const used=value.context_tokens,index=LINES.filter(line=>used>=line).length;
    return {available:true,stage:['normal','prepare','switch','fallback','emergency'][index],remaining:Math.max(0,600000-used),next:LINES[index]??null,reason:[
      '尚未达到接续材料准备线。','已到 500K 准备线，可先整理并核对接续材料。','已到 600K 默认换窗线，建议换窗。','已超过 700K 日常兜底线，应优先换窗。','已到 800K 特殊应急线，不作为日常目标。'][index]};
  }
  function priority(plan,{pending=false,busy=false,hasDraft=false,armed=false,viewingVersion=false}={}){
    if(!plan?.available||!['fallback','emergency'].includes(plan.stage))return null;
    const headline=plan.stage==='emergency'?'已到 800K 应急线，请优先完成换窗；800K 不作为日常目标。':'已到 700K 兜底线，请优先核对并续窗。';
    const detail=viewingVersion?'当前查看的是消息版本，请先核对这个版本的上下文；续窗包仍归属原对话。':pending?'建窗结果尚未确认，请核对原请求；接续材料仍保留。':busy?'本窗仍在回复或核对发送状态，先保留当前内容，结束后再处理换窗。':hasDraft?'输入或附件草稿已保留；核对续窗包时不会自动发送。':armed?'一次自动建窗许可已保存；材料、来源或条件变化时仍须重新核对。':'续窗包需本人核对；此提醒不会创建新窗或发送消息。';
    const action=viewingVersion||!pending&&busy?'budget':'continuation';
    return {stage:plan.stage,headline,detail,action,label:viewingVersion?'查看当前版本':pending?'核对原建窗请求':action==='budget'?'查看上下文':'核对续窗包'};
  }
  function cacheNote(usage){
    const input=usage?.input_tokens,cached=usage?.cached_input_tokens;
    if(!integer(input)||!integer(cached)||cached>input)return '';
    return '上次报告的输入中，'+cached.toLocaleString('zh-CN')+' 个 Token 来自缓存，已计入输入总数。';
  }
  return {analyze,priority,cacheNote,MAX_AGE_MS,MIN_CAPACITY,LINES};
});
