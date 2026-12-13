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
  const routeReasons={once:'仅下一条',locked:'锁定',image:'图片',translate:'翻译',code:'编程',write:'写作',long:'长文'};
  function modelName(value){
    return typeof value==='string'&&value.length<=256&&value.trim()===value&&!/[\p{C}?#@\\]|:\/\/|(?:^|\s)(?:sk-|ghp_|bearer\b|api[_-]?key\s*=)/iu.test(value)?value:'';
  }
  // Draft preview stays on device. The accepted question carries the authoritative choice.
  function routePreview(settings,draft,hasImage){
    const p=settings.policy;
    if(p.once)return {model:p.once,reason:'仅下一条'};
    if(p.mode==='locked')return {model:p.locked,reason:'锁定'};
    if(p.mode!=='auto')return {model:settings.default_model,reason:''};
    const text=Array.from((draft||'').trim().slice(0,4000)), sample=text.slice(0,512).join('');
    const task=hasImage?'image'
      :/翻译|译成|译为|译一下|中译英|英译中|用.{1,6}怎么说|(?:^|[^\p{L}\p{N}_])(?:translate|translation)(?![\p{L}\p{N}_])/iu.test(sample)?'translate'
      :/\x60{3}|写(?:个|段)?代码|代码|编程|调试|报错|修复.{0,15}(?:错误|问题)|函数|脚本|正则表达式|(?:^|[^\p{L}\p{N}_])(?:python|typescript|javascript|sql|debug|refactor|bug|traceback|code|pytest|git)(?![\p{L}\p{N}_])/iu.test(sample)?'code'
      :/写(?:一|个|封|篇|段|首|作|信|文|诗|小说|故事)|润色|续写|改写|扩写|文案|草拟|起草|(?:^|[^\p{L}\p{N}_])(?:rewrite|draft|compose|write)(?![\p{L}\p{N}_])/iu.test(sample)?'write'
      :text.length>=2000?'long':null;
    return task&&p.rules[task]?{reason:routeReasons[task],model:p.rules[task]}:{reason:'自动',model:settings.default_model};
  }
  function replyCost(value){
    if(!object(value)||value.basis!=='estimated_price_snapshot'||value.scope!=='reply_tokens'||
       !count(value.requests)||!count(value.priced)||value.priced>value.requests||value.requests>128||
       !Array.isArray(value.amounts)||!value.amounts.length||value.amounts.length>value.priced)return '';
    const units=new Set(),parts=[];
    for(const item of value.amounts){
      const unit=item?.currency,n=item?.amount;
      if(typeof unit!=='string'||!/^[A-Z]{3}$/.test(unit)||units.has(unit)||
         typeof n!=='string'||n.length>90||!/^\d+(?:\.\d+)?$/.test(n))return '';
      units.add(unit);parts.push(unit+' '+(n.includes('.')?n.replace(/0+$/,'').replace(/\.$/,''):n));
    }
    const partial=value.priced<value.requests?'（仅 '+value.priced+'/'+value.requests+' 次请求）':'';
    return '预估 '+parts.join(' / ')+partial;
  }
  function messageDetails(message,provider){
    const meta=message?.meta;
    if(!object(meta)||message.from!=='ai'||message.kind!=='reply'||message.streaming||meta.branch_origin||
       meta.version_copy||own(meta,'version_usage')||meta.source==='web_rewrite'||
       !['api','codex'].includes(provider)||meta.provider&&meta.provider!==provider)return '';
    const api=provider==='api'&&object(meta.api)?meta.api:null;
    const route=meta.model_route;
    const model=modelName(api?.reported_model)||modelName(api?.model)||modelName(route?.model)||modelName(meta.public_process?.model);
    const reason=route?.reason==='once'?'单次':own(routeReasons,route?.reason)?routeReasons[route.reason]:'';
    const cost=api?replyCost(api.reply_cost)||'费用不可用':'';
    return [model&&reason,model,cost].filter(Boolean).join(' · ');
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
  return {count,format,messageUsage,messageUsageInfo,windows,modelName,messageDetails,routePreview};
});
