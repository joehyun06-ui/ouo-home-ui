/* Stable, version-pinned text bookmarks and device-local calendar labels. */
((root,factory)=>{const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.GuitingHomeData=api;})(globalThis,()=>{
  'use strict';
  const stamp=value=>typeof value==='string'&&value.trim()?Date.parse(value):NaN;
  const validDate=value=>Number.isFinite(stamp(value));
  const dayNumber=d=>Date.UTC(d.getFullYear(),d.getMonth(),d.getDate())/86400000;
  function dayKey(value){const d=new Date(stamp(value));return Number.isFinite(+d)?`${d.getFullYear()}-${d.getMonth()+1}-${d.getDate()}`:'';}
  function dateLabel(value,now=Date.now()){
    const d=new Date(stamp(value)),today=new Date(now);if(!Number.isFinite(+d))return '';
    const days=dayNumber(today)-dayNumber(d),relative=days===0?'今天':days===1?'昨天':days===2?'前天':'';
    const date=d.toLocaleDateString('zh-CN',{...(d.getFullYear()!==today.getFullYear()?{year:'numeric'}:{}),month:'long',day:'numeric'});
    return relative?`${relative} · ${date}`:date;
  }
  function gapLabel(previous,current){
    const minutes=Math.floor((stamp(current)-stamp(previous))/60000);if(!Number.isFinite(minutes)||minutes<30)return '';
    const days=Math.floor(minutes/1440),hours=Math.floor(minutes%1440/60),rest=minutes%60;
    return '相隔 '+(days?`${days} 天${hours?` ${hours} 小时`:''}`:hours?`${hours} 小时${rest?` ${rest} 分钟`:''}`:`${minutes} 分钟`);
  }
  function divider(previous,current,now=Date.now()){
    if(!validDate(current))return '';
    const date=dayKey(previous)!==dayKey(current)?dateLabel(current,now):'';
    return [date,gapLabel(previous,current)].filter(Boolean).join(' · ');
  }
  function referenceId(source){return JSON.stringify([source.sessionId,source.messageId,source.textHash,source.range?.start??null,source.range?.end??null]);}
  async function hashText(text){return [...new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256',new TextEncoder().encode(text)))].map(n=>n.toString(16).padStart(2,'0')).join('');}
  async function favorite({conversationId,sessionId,message,title,range=null,now=Date.now()}){
    if(!message||message.streaming||!Number.isSafeInteger(message.id)||message.id<=0||!['human','ai'].includes(message.from)||typeof message.text!=='string'||!message.text.trim()||message.text.length>1048576)throw new Error('favorite_message_invalid');
    const text=message.text;
    if(range&&(!Number.isSafeInteger(range.start)||!Number.isSafeInteger(range.end)||range.start<0||range.end>text.length||range.end<=range.start||!text.slice(range.start,range.end).trim()))throw new Error('favorite_range_invalid');
    const source={conversationId,sessionId,messageId:message.id,textHash:await hashText(text),range:range?{start:range.start,end:range.end}:null};
    const entry={version:1,id:referenceId(source),source,text:range?text.slice(range.start,range.end):text,role:message.from,messageAt:validDate(message.ts)?message.ts:'',title:String(title||'新的日常').slice(0,240),savedAt:new Date(now).toISOString(),hasAttachments:!!message.meta?.attachments?.length};
    if(!isFavorite(entry))throw new Error('favorite_reference_invalid');return entry;
  }
  function isFavorite(value){
    const s=value?.source;
    return value?.version===1&&!!s&&[s.conversationId,s.sessionId].every(x=>typeof x==='string'&&x.length>0&&x.length<=512)&&Number.isSafeInteger(s.messageId)&&s.messageId>0&&/^[a-f0-9]{64}$/.test(s.textHash)&&
      (s.range===null||(Number.isSafeInteger(s.range?.start)&&Number.isSafeInteger(s.range?.end)&&s.range.start>=0&&s.range.end>s.range.start&&s.range.end<=1048576&&s.range.end-s.range.start===value.text?.length))&&
      value.id===referenceId(s)&&typeof value.text==='string'&&value.text.length>0&&value.text.length<=1048576&&['human','ai'].includes(value.role)&&typeof value.title==='string'&&value.title.length<=240&&validDate(value.savedAt)&&typeof value.messageAt==='string';
  }
  return Object.freeze({dateLabel,gapLabel,divider,dayKey,hashText,favorite,isFavorite,referenceId});
});
