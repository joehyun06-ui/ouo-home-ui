/* Counts are provider-reported request totals, never text-length estimates. */
((root,factory)=>{const value=factory();if(typeof module==='object'&&module.exports)module.exports=value;else root.GuitingUsage=value;})(globalThis,()=>{
  'use strict';
  const count=n=>Number.isSafeInteger(n)&&n>=0?n:null;
  const pick=(value,...keys)=>{for(const key of keys){const n=count(value?.[key]);if(n!==null)return n;}return null;};
  const format=n=>n.toLocaleString('zh-CN');
  function messageUsage(message) {
    if(message.meta?.branch_origin&&!message.meta?.version_copy)return '历史副本 · 未产生新用量';
    if(message.from==='human')return 'Token 计入本轮回复';
    if(message.streaming)return 'Token · 回复完成后更新';
    if(message.kind==='thinking')return 'Token 计入本轮回复';
    const u=message.meta?.version_usage || message.meta?.api?.usage || message.meta?.usage;
    if(!u || typeof u!=='object')return 'Token · 服务未提供';
    const input=pick(u,'prompt_tokens','input_tokens','inputTokens'), output=pick(u,'completion_tokens','output_tokens','outputTokens');
    const total=pick(u,'total_tokens','totalTokens');
    const cached=pick(u.prompt_tokens_details,'cached_tokens')??pick(u.input_tokens_details,'cached_tokens')??pick(u,'cached_input_tokens','cachedInputTokens');
    const reasoning=pick(u.completion_tokens_details,'reasoning_tokens')??pick(u.output_tokens_details,'reasoning_tokens')??pick(u,'reasoning_output_tokens','reasoningOutputTokens');
    const parts=[];
    if(total!==null)parts.push(`${format(total)} Token`);
    if(input!==null)parts.push(`输入 ${format(input)}`);
    if(output!==null)parts.push(`输出 ${format(output)}`);
    if(cached!==null)parts.push(`含缓存 ${format(cached)}`);
    if(reasoning!==null)parts.push(`含推理 ${format(reasoning)}`);
    return (parts.length?parts.join(' · '):'Token · 服务未提供')+(message.meta?.api?.usage_complete===false?' · 用量未完整返回':'');
  }
  function windows(status) {
    const result=[];
    for(const bucket of Array.isArray(status?.rate_limits)?status.rate_limits:[]) {
      const values=Array.isArray(bucket.windows)?bucket.windows:[{...bucket,window:'primary'}];
      for(const value of values) {
        const minutes=value.window_duration_mins, used=value.used_percent;
        if(typeof used!=='number'||!Number.isFinite(used)||used<0||used>100)continue;
        const validMinutes=typeof minutes==='number'&&Number.isFinite(minutes)&&minutes>0;
        const label=minutes===10080?'每周额度':validMinutes?(minutes%1440===0?`${minutes/1440} 天额度`:minutes%60===0?`${minutes/60} 小时额度`:`${minutes} 分钟额度`):'额度窗口';
        result.push({label,weekly:minutes===10080,name:String(bucket.limit_name || bucket.limit_id || 'Codex'),used,
          resetsAt:typeof value.resets_at==='number'&&value.resets_at>0&&Number.isFinite(new Date(value.resets_at*1000).getTime())?value.resets_at:null});
      }
    }
    return result;
  }
  return {count,format,messageUsage,windows};
});

