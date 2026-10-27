/* Validate the normalized app contract before painting. No provider parsing,
   coercion, missing-value defaults, price arithmetic or data mutation. */
(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.GuitingLedgerData=api;})(globalThis,()=>{
  'use strict';
  const object=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
  const count=v=>Number.isSafeInteger(v)&&v>=0;
  const finite=v=>typeof v==='number'&&Number.isFinite(v)&&v>=0;
  const text=v=>typeof v==='string';
  const nullable=(v,check)=>v==null||check(v);
  const list=(v,check)=>Array.isArray(v)&&v.every(check);
  const decimal=v=>text(v)&&/^-?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(v);
  const currency=v=>text(v)&&/^[A-Z]{3}$/.test(v);
  const metrics=['input','output','reasoning','total','cache_read','cache_write','cache_miss'];
  const metric=m=>object(m)&&nullable(m.value,count)&&count(m.reported_requests)&&count(m.requests)&&typeof m.complete==='boolean';
  const cost=c=>object(c)&&currency(c.currency)&&nullable(c.amount,decimal)&&nullable(c.savings,decimal)&&typeof c.complete==='boolean';
  const summary=s=>object(s)&&object(s.metrics)&&metrics.every(k=>metric(s.metrics[k]))&&list(s.costs,cost)
    &&['requests','observed_turns','latency_requests','status_requests'].every(k=>count(s[k]))
    &&nullable(s.latency_ms,finite)&&nullable(s.cache_hit_rate,finite)&&nullable(s.error_rate,finite)
    &&['timeouts','rate_limited','retries'].every(k=>nullable(s[k],count))&&typeof s.cache_rate_complete==='boolean';
  const budget=b=>object(b)&&['day','month'].includes(b.period)&&currency(b.currency)&&decimal(b.limit);
  const budgetView=b=>budget(b)&&nullable(b.known_spend,decimal)&&nullable(b.remaining,decimal)
    &&typeof b.complete==='boolean'&&nullable(b.exceeded,v=>typeof v==='boolean')&&(b.complete||b.remaining==null)
    &&(!b.complete||b.known_spend!=null&&b.remaining!=null)&&(b.exceeded!==true||b.known_spend!=null);
  const event=e=>object(e)&&text(e.at)&&text(e.kind)&&text(e.status)&&nullable(e.snapshot,object)
    &&nullable(e.before_tokens,count)&&nullable(e.after_tokens,count)&&nullable(e.memory_preserved,v=>typeof v==='boolean');
  const change=c=>object(c)&&text(c.at)&&nullable(c.changed,v=>list(v,text))&&nullable(c.snapshot,object);
  function validReport(v,owner){
    if(!object(owner)||!object(v)||v.ok!==true||v.contract_version!==1||!['api','codex'].includes(v.mode)||!['session','all'].includes(v.scope)
      ||v.session_id!==owner.id||v.mode!==owner.mode||v.scope!==owner.scope||!text(v.timezone))return false;
    if(!['summary','last_round','daily','monthly'].every(k=>summary(v[k])))return false;
    const c=v.context,p=v.settings?.policy;
    if(!object(c)||!['tokens','limit','remaining','distance_to_threshold'].every(k=>nullable(c[k],count))
      ||!nullable(c.used_percent,finite)||!nullable(c.source,text)||!nullable(c.stale,v=>typeof v==='boolean')||typeof c.warning!=='boolean'
      ||c.warning&&(c.stale!==false||c.tokens==null||c.distance_to_threshold==null))return false;
    if(!object(p)||!count(v.settings.revision)||!nullable(p.threshold_tokens,count)||!nullable(p.warning_margin_tokens,count)
      ||!nullable(p.timezone,text)||p.budgets!==undefined&&!list(p.budgets,budget))return false;
    if(!object(v.message_counts)||!['turns','total','visible','folded','archived'].every(k=>nullable(v.message_counts[k],count)))return false;
    if(!list(v.models,text)||!list(v.budgets,budgetView)||!list(v.events,event)||!list(v.configuration_changes,change)
      ||!list(v.cache_diagnostics,d=>object(d)&&text(d.at)&&list(d.possible_causes,text)&&nullable(d.from_rate,finite)&&nullable(d.to_rate,finite))
      ||!list(v.trends,t=>object(t)&&text(t.period)&&text(t.at)&&text(t.provider_id)&&text(t.model)&&summary(t.summary)))return false;
    const h=v.collection_health;
    if(h!=null&&(!object(h)||!count(h.unconfirmed)||!object(h.issues)||!Object.values(h.issues).every(count)
      ||!nullable(h.retention,object)||!nullable(h.unassigned_issues,count)||!nullable(h.capture_pauses,count)))return false;
    return true;
  }
  return Object.freeze({validReport});
});
