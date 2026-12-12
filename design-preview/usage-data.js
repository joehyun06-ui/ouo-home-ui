/* Counts are provider-reported request totals, never text-length estimates. */
((root,factory)=>{const value=factory();if(typeof module==='object'&&module.exports)module.exports=value;else root.GuitingUsage=value;})(globalThis,()=>{
  'use strict';
  const count=n=>Number.isSafeInteger(n)&&n>=0?n:null;
  const format=n=>n.toLocaleString('zh-CN');
  const object=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
  const own=(v,key)=>object(v)&&Object.prototype.hasOwnProperty.call(v,key);
  function sourceOf(meta){
    // Explicit absence belongs to this version/source; never borrow another
    // response's counts just because null, zero or an invalid object is falsy.
    if(own(meta,'version_usage')||meta.version_copy||meta.source==='web_rewrite')
      return {source:'version',value:meta.version_usage,incomplete:meta.version_usage_complete===false};
    if(own(meta.api,'usage'))return {source:'api',value:meta.api.usage,incomplete:meta.api.usage_complete===false};
    if(own(meta,'usage'))return {source:'message',value:meta.usage,incomplete:meta.usage_complete===false};
    return {source:'none',value:null,incomplete:false};
  }
  function metric(raw,paths){
    const values=[];let invalid=false;
    for(const path of paths){
      let value=raw,present=true;
      for(const key of path){if(!own(value,key)){present=false;break;}value=value[key];}
      if(!present||value==null)continue;
      const n=count(value);if(n===null)invalid=true;else values.push(n);
    }
    const conflict=new Set(values).size>1;
    return {value:invalid||conflict?null:values[0]??null,invalid,conflict};
  }
  function messageUsageInfo(message){
    const meta=object(message?.meta)?message.meta:{};
    const result=(text,source,title,metrics=null,issues=[])=>({text,source,title,metrics,issues});
    if(meta.branch_origin&&!meta.version_copy)return result('历史副本 · 未产生新用量','copy','历史副本沿用原文，不算一次新的请求。');
    if(message?.from==='human')return result('Token 计入本轮回复','included','计入对应回复的用量，不按文字长度估算。');
    if(message?.streaming)return result('Token · 回复完成后更新','pending','等待回复完成后的用量记录。');
    if(message?.kind==='thinking')return result('Token 计入本轮回复','included','计入对应回复的用量，不按文字长度估算。');
    const selected=sourceOf(meta),u=selected.value;
    const labels={version:'此消息版本保存的用量记录',api:'此消息保存的 API 用量，可包含多次上游请求',message:'此消息保存的用量记录',none:'服务未提供用量记录'};
    let title=`来源：${labels[selected.source]}。输入包含整轮上下文；缓存和推理为子项，不重复计入总量。`;
    if(!object(u))return {...result('Token · 服务未提供',selected.source,title+'此来源没有可确认的数值。'),incomplete:selected.incomplete};
    const fields={input:[['prompt_tokens'],['input_tokens'],['inputTokens']],output:[['completion_tokens'],['output_tokens'],['outputTokens']],
      total:[['total_tokens'],['totalTokens']],cached:[['prompt_tokens_details','cached_tokens'],['input_tokens_details','cached_tokens'],['cached_input_tokens'],['cachedInputTokens']],
      reasoning:[['completion_tokens_details','reasoning_tokens'],['output_tokens_details','reasoning_tokens'],['reasoning_output_tokens'],['reasoningOutputTokens']]};
    const metrics={},issues=[];
    for(const [key,paths]of Object.entries(fields)){const parsed=metric(u,paths);metrics[key]=parsed.value;if(parsed.invalid)issues.push(key+'_invalid');if(parsed.conflict)issues.push(key+'_conflict');}
    if(metrics.input!==null&&metrics.output!==null&&metrics.total!==null&&(!Number.isSafeInteger(metrics.input+metrics.output)||metrics.total!==metrics.input+metrics.output)){metrics.total=null;issues.push('total_conflict');}
    for(const [key,parent]of [['cached','input'],['reasoning','output']])if(metrics[key]!==null&&metrics[parent]!==null&&metrics[key]>metrics[parent]){metrics[key]=null;issues.push(key+'_conflict');}
    const {input,output,total,cached,reasoning}=metrics;
    const parts=[];
    if(total!==null)parts.push(`${format(total)} Token`);
    if(input!==null)parts.push(`输入 ${format(input)}`);
    if(output!==null)parts.push(`输出 ${format(output)}`);
    if(cached!==null)parts.push(`含缓存 ${format(cached)}`);
    if(reasoning!==null)parts.push(`含推理 ${format(reasoning)}`);
    let text=parts.length?parts.join(' · '):issues.some(x=>x.endsWith('_conflict'))?'Token · 用量待核对':'Token · 服务未提供';
    if(issues.length){if(parts.length)text+=' · 部分用量不可用，待核对';title+='部分数值未通过一致性核对，已撤下；原始记录未改变。';}
    if(selected.incomplete){text+=' · 用量未完整返回';title+='服务端标记此记录的用量不完整。';}
    return {...result(text,selected.source,title,metrics,issues),incomplete:selected.incomplete};
  }
  function messageUsage(message){return messageUsageInfo(message).text;}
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
  return {count,format,messageUsage,messageUsageInfo,windows};
});
