/* Version-pinned text copies, image bookmarks and device-local calendar labels. */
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
  function messageTime(value,now=Date.now()){
    if(!validDate(value))return '';
    const d=new Date(stamp(value)),today=new Date(now),year=d.getFullYear()===today.getFullYear()?'':`${d.getFullYear()}年`;
    return `${year}${d.getMonth()+1}月${d.getDate()}日 ${String(d.getHours()).padStart(2,'0')}:${String(d.getMinutes()).padStart(2,'0')}`;
  }
  function questionImages(message){
    const images=message?.meta?.attachments;
    if(message?.from!=='human'||message.kind!=='user'||!Array.isArray(images)||images.length<1||images.length>4)return [];
    return images.every(item=>item?.kind==='image'&&typeof item.url==='string'&&item.url.length<=512&&
      /^\/(?:relay\/)?uploads\/[a-z0-9_-]+\.[a-z0-9]{1,8}$/i.test(item.url)&&
      /^image\/(png|jpeg|webp|gif)$/.test(item.mime))?images:[];
  }
  function referenceId(source){
    const parts=[source.sessionId,source.messageId,source.textHash,source.range?.start??null,source.range?.end??null];
    if(source.imageHash)parts.push(source.imageHash);
    return JSON.stringify(parts);
  }
  async function hashText(text){return [...new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256',new TextEncoder().encode(text)))].map(n=>n.toString(16).padStart(2,'0')).join('');}
  const imageHash=images=>hashText(JSON.stringify(images.map(item=>[item.url,item.mime,item.size])));
  // Keep explicit upstream identifiers separate from the version / range key.
  function keepSourceIds(entry,source){
    const id=source.source_id??source.meta?.source_id,ids=source.source_ids??source.meta?.source_ids;
    const usable=value=>typeof value==='string'&&value.length<=4096&&!!value.trim();
    if(usable(id))entry.source_id=id;
    if(Array.isArray(ids)&&ids.length&&ids.length<=64&&ids.every(usable))entry.source_ids=[...ids];
  }
  async function matchesFavorite(source,message){
    if(await hashText(message.text)!==source.textHash)return false;
    if(!source.imageHash)return true;
    const images=questionImages(message);
    return images.length===source.imageCount&&await imageHash(images)===source.imageHash;
  }
  async function favorite({conversationId,sessionId,message,title,range=null,now=Date.now()}){
    if(!message||message.streaming||!Number.isSafeInteger(message.id)||message.id<=0||!['human','ai'].includes(message.from)||typeof message.text!=='string'||message.text.length>1048576)throw new Error('favorite_message_invalid');
    const text=message.text;
    const images=text.trim()?[]:questionImages(message);
    if(!text.trim()&&!images.length)throw new Error('favorite_message_invalid');
    if(range&&(!Number.isSafeInteger(range.start)||!Number.isSafeInteger(range.end)||range.start<0||range.end>text.length||range.end<=range.start||!text.slice(range.start,range.end).trim()))throw new Error('favorite_range_invalid');
    const source={conversationId,sessionId,messageId:message.id,textHash:await hashText(text),range:range?{start:range.start,end:range.end}:null};
    if(images.length){source.imageCount=images.length;source.imageHash=await imageHash(images);}
    const entry={version:images.length?2:1,id:referenceId(source),source,text:images.length?'':range?text.slice(range.start,range.end):text,role:message.from,messageAt:validDate(message.ts)?message.ts:'',title:String(title||'新的日常').slice(0,240),savedAt:new Date(now).toISOString(),hasAttachments:!!message.meta?.attachments?.length};
    keepSourceIds(entry,message);
    if(!isFavorite(entry))throw new Error('favorite_reference_invalid');return entry;
  }
  // AU text stays on the server. An immutable edition has its own bookmark,
  // even if a later branch starts with exactly the same manuscript.
  function editionId(bookId,n){return 'au:'+bookId+':'+n;}
  function editionOf(book){
    const n=book?.n;
    if(typeof book?.id!=='string'||!/^[a-f0-9]{32}$/.test(book.id)||
       !Number.isSafeInteger(n)||n<1||n>500||book.versions?.[n-1]?.n!==n||
       typeof book.text!=='string'||!book.text.trim())return null;
    return editionId(book.id,n);
  }
  async function bookmark(book,origin=null){
    const id=editionOf(book);
    if(!id)throw Error('invalid_edition');
    const v=book.versions[book.n-1];
    const entry={id,version:3,source:{bookId:book.id,n:book.n,textHash:await hashText(book.text)},
      title:String(book.title||'别处的我们').slice(0,240),chapter:String(v.title||'未命名长文').slice(0,240),
      savedAt:new Date().toISOString()};
    if(origin){
      entry.source.sessionId=origin.sessionId;
      entry.source.conversationId=origin.conversationId;
    }
    keepSourceIds(entry,v);
    if(!isFavorite(entry))throw Error('invalid_edition');
    return entry;
  }
  async function sameEdition(item,book){
    return item?.version===3&&isFavorite(item)&&item.id===editionOf(book)&&
      item.source.textHash===await hashText(book.text);
  }
  function category(item){
    if(item.version===3)return 'long';
    if(item.version===2)return 'images';
    if(item.source.range)return 'snippet';
    return item.text.length>320?'long':'message';
  }
  function isFavorite(value){
    const s=value?.source;
    if(value?.version===3)return typeof s?.bookId==='string'&&/^[a-f0-9]{32}$/.test(s.bookId)&&
      ((s.sessionId===undefined&&s.conversationId===undefined)||
        [s.sessionId,s.conversationId].every(x=>typeof x==='string'&&/^[A-Za-z0-9][A-Za-z0-9._:-]{0,159}$/.test(x)))&&
      Number.isSafeInteger(s.n)&&s.n>0&&s.n<=500&&value.id===editionId(s.bookId,s.n)&&
      typeof s.textHash==='string'&&/^[a-f0-9]{64}$/.test(s.textHash)&&
      [value.title,value.chapter].every(t=>typeof t==='string'&&t.length>0&&t.length<=240)&&
      validDate(value.savedAt)&&value.text===undefined;
    if(!s||typeof value.text!=='string'||value.text.length>1048576)return false;
    if(value.version===2){
      if(value.text!==''||s.range!==null||value.role!=='human'||value.hasAttachments!==true||
         !Number.isInteger(s.imageCount)||s.imageCount<1||s.imageCount>4||!/^[a-f0-9]{64}$/.test(s.imageHash))return false;
    }else if(value.version!==1||!value.text.length||s.imageCount!==undefined||s.imageHash!==undefined)return false;
    return [s.conversationId,s.sessionId].every(x=>typeof x==='string'&&x.length>0&&x.length<=512)&&Number.isSafeInteger(s.messageId)&&s.messageId>0&&/^[a-f0-9]{64}$/.test(s.textHash)&&
      (s.range===null||(Number.isSafeInteger(s.range?.start)&&Number.isSafeInteger(s.range?.end)&&s.range.start>=0&&s.range.end>s.range.start&&s.range.end<=1048576&&s.range.end-s.range.start===value.text?.length))&&
      value.id===referenceId(s)&&['human','ai'].includes(value.role)&&typeof value.title==='string'&&value.title.length<=240&&validDate(value.savedAt)&&typeof value.messageAt==='string';
  }
  return Object.freeze({dateLabel,messageTime,dayKey,hashText,favorite,isFavorite,referenceId,questionImages,imageHash,matchesFavorite,
    editionOf,bookmark,sameEdition,category});
});
