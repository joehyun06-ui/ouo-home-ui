/* Read existing canonical receipts only. Absence, success and memory are distinct. */
((root,factory)=>{const api=factory(typeof module==='object'&&module.exports?require('./usage-ledger-data.js'):root.GuitingLedgerData);if(typeof module==='object'&&module.exports)module.exports=api;else root.GuitingContinuationOutcomes=api;})(globalThis,ledger=>{
 'use strict';
 const id=v=>typeof v==='string'&&v.length>0&&v.length<=128&&!/[\r\n\0]/.test(v),positive=v=>Number.isSafeInteger(v)&&v>0;
 const time=v=>typeof v==='string'&&v.length<=64&&/(?:Z|[+-]\d{2}:\d{2})$/.test(v)&&Number.isFinite(Date.parse(v));
 const states={target_created:['observed',null],message_received:['observed',null],reply_completed:['completed',true],reply_failed:['failed',false],content_unverified:['unknown',null]};
 function normalize(value,link,{now=Date.now()}={}){
  if(!link||!id(link.source_id)||!id(link.target_id)||link.source_id===link.target_id||!['api','codex'].includes(link.provider)||!time(link.created_at)||Date.parse(link.created_at)>now+30000||!ledger.validReport(value,{id:link.source_id,mode:link.provider,scope:'session'}))throw Error('outcome_invalid');
  const byStage=new Map(),memories=[],memoryTimes=[],seen=new Set();let request=null;
  for(const e of value.events){
   if(e.kind!=='continuation'||!['canonical_continuation_receipt','independent_memory_verification'].includes(e.source))continue;
   if(e.session_id!==link.source_id||e.mode!==link.provider||!id(e.target_session_id)||!time(e.at)||Date.parse(e.at)>now+30000||!id(e.event_id)||seen.has(e.event_id))throw Error('outcome_invalid');seen.add(e.event_id);
   if(e.source==='independent_memory_verification'){
    if(e.snapshot!=null||typeof e.memory_preserved!=='boolean')throw Error('outcome_invalid');
    if(e.target_session_id===link.target_id){if(Date.parse(e.at)<Date.parse(link.created_at))throw Error('outcome_invalid');memories.push(e.memory_preserved);memoryTimes.push(e.at);}continue;
   }
   const s=e.snapshot,match=/^continuation-([a-f0-9]{32})-(target_created|message_received|reply_completed|reply_failed|content_unverified)$/.exec(e.event_id);
   if(!s||Object.keys(s).sort().join(',')!=='input_message_id,reply_message_id,stage,success'||!match||match[2]!==s.stage||!states[s.stage]||e.status!==states[s.stage][0]||s.success!==states[s.stage][1]||e.memory_preserved!=null)throw Error('outcome_invalid');
   if(s.stage==='target_created'?s.input_message_id!==null:s.input_message_id===null||!positive(s.input_message_id))throw Error('outcome_invalid');
   if(s.stage==='reply_completed'?!positive(s.reply_message_id)||s.reply_message_id<=s.input_message_id:s.reply_message_id!==null)throw Error('outcome_invalid');
   const target=/^(api|codex)-continuation-([a-f0-9]{32})$/.exec(e.target_session_id);if(target&&(target[1]!==link.provider||target[2]!==match[1]))throw Error('outcome_invalid');
   if(e.target_session_id!==link.target_id)continue;
   if(Date.parse(e.at)<Date.parse(link.created_at)||request&&request!==match[1]||byStage.has(s.stage))throw Error('outcome_invalid');request=match[1];byStage.set(s.stage,e);
  }
  const created=byStage.get('target_created'),received=byStage.get('message_received'),completed=byStage.get('reply_completed'),failed=byStage.get('reply_failed'),different=byStage.get('content_unverified'),terminal=completed||failed||different;
  if([completed,failed,different].filter(Boolean).length>1||different&&received)throw Error('outcome_invalid');
  for(const e of [received,terminal].filter(Boolean))if(created&&Date.parse(e.at)<Date.parse(created.at))throw Error('outcome_invalid');
  if(received&&terminal&&(received.snapshot.input_message_id!==terminal.snapshot.input_message_id||Date.parse(terminal.at)<Date.parse(received.at)))throw Error('outcome_invalid');
  const completeChain=!!received;
  const delivery=different?'首条内容与登记材料不一致，原接续材料收件不可确认':received?'后端已接收原接续材料':'尚未确认收件；缺少回执不表示未发送';
  const reply=different?'不可用 · 原接续材料未获确认':terminal&&!completeChain?'不可用 · 关联收件回执缺失':completed?'首条回复已完成':failed?'首条回复失败':'尚未确认首条回复完成';
  const memory=memories.length&&memories.every(v=>v===memories[0])?(memories[0]?'独立核验回执显示保留':'独立核验未通过'):memories.length?'不可用 · 独立核验标记相互矛盾':'不可用 · 尚无此续窗的独立核验回执';
  const times={creation:created?.at??link.created_at,delivery:received?.at??null,reply:terminal&&completeChain?terminal.at:null,memory:memories.length&&memories.every(v=>v===memories[0])?memoryTimes.reduce((a,b)=>Date.parse(a)>=Date.parse(b)?a:b):null};
  return {checkedAt:new Date(now).toISOString(),times,creationTimeSource:created?'receipt':'relation',creation:'已确认 · 续窗关系',delivery,reply,memory,inputId:received?.snapshot.input_message_id??null,replyId:completed&&completeChain?completed.snapshot.reply_message_id:null,stage:different?'content_unverified':terminal&&!completeChain?'incomplete':completed?'reply_completed':failed?'reply_failed':received?'message_received':'target_created',evidenceCount:byStage.size};
 }
 return {normalize};
});
