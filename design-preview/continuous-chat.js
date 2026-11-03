/* Local display identity, always rechecked against canonical continuation links. */
((root,factory)=>{const value=factory();if(typeof module==='object'&&module.exports)module.exports=value;else root.GuitingContinuousChat=value;})(globalThis,()=>{
  'use strict';
  const MAX_GROUPS=16,MAX_EDGES=16,id=v=>typeof v==='string'&&!!v&&v.length<=128&&!/[\r\n\0]/.test(v);
  function restore(value){
    if(!Array.isArray(value)||value.length>MAX_GROUPS)throw Error('continuity_invalid');
    const occupied=new Set();return value.map(g=>{
      if(!g||!id(g.anchor_id)||!['api','codex'].includes(g.provider)||!Array.isArray(g.path)||!g.path.length||g.path.length>MAX_EDGES)throw Error('continuity_invalid');
      const nodes=[g.anchor_id],path=g.path.map(e=>{
        if(!e||e.source_id!==nodes.at(-1)||!id(e.source_version_id)||!id(e.target_id)||nodes.includes(e.target_id)||e.provider!==g.provider||typeof e.created_at!=='string'||e.created_at.length>64||!Number.isFinite(Date.parse(e.created_at)))throw Error('continuity_invalid');
        nodes.push(e.target_id);return {source_id:e.source_id,source_version_id:e.source_version_id,target_id:e.target_id,provider:e.provider,created_at:e.created_at};
      });
      if(nodes.some(n=>occupied.has(n)))throw Error('continuity_invalid');for(const n of nodes)occupied.add(n);
      return {anchor_id:g.anchor_id,provider:g.provider,path};
    });
  }
  const nodes=g=>[g.anchor_id,...g.path.map(e=>e.target_id)];
  const leaf=g=>g.path.at(-1).target_id;
  const same=(a,b)=>['source_id','source_version_id','target_id','provider','created_at'].every(k=>a[k]===b[k]);
  function available(g,{sessions,conversationOf}){return g.path.every(e=>[e.source_id,e.source_version_id,e.target_id].every(sid=>sessions.some(s=>s.id===sid&&s.provider===g.provider))&&conversationOf(e.source_id)===e.source_id&&conversationOf(e.target_id)===e.target_id&&conversationOf(e.source_version_id)===e.source_id);}
  async function verify(groups,{read,normalize,isCurrent=()=>true,...context}){
    const clean=restore(groups),reports=new Map();
    for(const g of clean){if(!available(g,context))throw Error('continuity_unavailable');for(const edge of g.path){
      if(!isCurrent())throw Error('continuity_changed');if(!reports.has(edge.target_id))reports.set(edge.target_id,normalize(await read(edge.target_id),edge.target_id,g.provider));
      const report=reports.get(edge.target_id);if(!isCurrent()||!available(g,context)||!report.supported||!report.relations.some(e=>same(e,edge)))throw Error('continuity_unavailable');
    }}return clean;
  }
  return {restore,nodes,leaf,same,available,verify,MAX_GROUPS,MAX_EDGES};
});
