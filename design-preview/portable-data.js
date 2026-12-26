/* Schema v1. Pure data collection, with injected account-bound read functions.
   Never copy a raw API object, message metadata, credentials or drafts. */
((root,factory)=>{
  const api=factory();
  if(typeof module==='object'&&module.exports)module.exports=api;
  else root.GuitingPortableData=api;
})(globalThis,()=>{
  'use strict';
  const labels=Object.freeze({chats:'聊天记录',versions:'消息版本',branches:'分支关系',
    memories:'长期记忆',worlds:'别处的我们与长文',settings:'本机设置',attachments:'附件索引',
    favorites:'收藏',timeline:'时间线'});
  const fields={setting:'世界设定',first:'人物一',second:'人物二',bond:'关系',powers:'能力',events:'事件',
    places:'地点',timeline:'时间线',items:'道具',rules:'边界与规则',threads:'未完情节'};
  const legacy='__legacy__', encoder=new TextEncoder();
  const id=v=>typeof v==='string'&&/^[a-zA-Z0-9_][a-zA-Z0-9_.:-]{0,159}$/.test(v);
  const positive=v=>Number.isSafeInteger(v)&&v>0;
  const str=v=>typeof v==='string'?v:'';
  function ensure(value){if(!value)throw Error('invalid_record');}
  function pick(source,keys){
    const row={};
    for(const k of keys.split(' ')){
      const v=source?.[k];
      if(typeof v==='string'||typeof v==='boolean'||Number.isFinite(v))row[k]=v;
    }
    return row;
  }
  function link(source){
    if(!source)return null;
    ensure(id(source.sessionId)&&id(source.conversationId)&&positive(source.messageId));
    return {...pick(source,'sessionId conversationId messageId textHash role imageHash imageCount'),
      ...(source.range?{range:pick(source.range,'start end')}:{})};
  }
  const privateMessage=m=>m.kind==='thinking'||m.streaming||m.meta?.web_deleted!=null||m.meta?.whisper||m.meta?.private;
  async function history(read,sid,withText,withFiles){
    const messages=[],files=[];
    let since=0,revision=null,omitted=0;
    for(;;){
      const page=await read('/app/history?'+new URLSearchParams({session_id:sid,since:String(since),limit:'500'}));
      const rev=page.message_deletion?.revision??0;
      if(page.message_deletion)ensure(page.message_deletion.api_session===sid&&positive(rev));
      if(revision!==null&&revision!==rev)throw Error('history_changed');
      revision=rev;
      ensure(Array.isArray(page.messages)&&page.messages.length<=500);
      for(const m of page.messages){
        ensure(positive(m.id)&&m.id>since&&(m.meta?.api_session||legacy)===sid);
        since=m.id;
        if(privateMessage(m)){omitted++;continue;}
        ensure(['human','ai'].includes(m.from)&&typeof m.text==='string');
        const parts=m.meta?.attachments||[];
        ensure(Array.isArray(parts));
        if(withText)messages.push({...pick(m,'id ts from kind text'),attachmentCount:parts.length});
        if(withFiles)parts.forEach((a,index)=>{
          const path=str(a?.url).split(/[?#]/,1)[0];
          const relative=/^\/(?:relay\/)?uploads\/[a-zA-Z0-9_-]+\.[a-zA-Z0-9]{1,12}$/.test(path)?path:'';
          const name=str(a?.name).split(/[\\/]/).pop().split(/[?#]/)[0];
          files.push({sessionId:sid,messageId:m.id,index:index+1,...pick(a,'kind mime size'),name,path:relative});
        });
      }
      if(page.messages.length<500)break;
    }
    return {messages,files,omitted};
  }

  async function collect(options,source){
    const keys=Object.keys(labels).filter(k=>options.keys.includes(k));
    ensure(keys.length);
    const selected=k=>keys.includes(k), data={},issues=new Set(),omitted={};
    const issue=(k,why='读取未完成')=>{if(selected(k))issues.add(labels[k]+' · '+why);};
    const skip=(k,n=1)=>{if(n>0&&selected(k))omitted[k]=(omitted[k]||0)+n;};
    const step=s=>source.progress?.(s);
    let bytes=0;
    const read=async path=>{
      source.check();
      const result=await source.read(path);
      source.check();
      bytes+=encoder.encode(JSON.stringify(result)).length;
      if(bytes>80*1024*1024)throw Error('too_large');
      ensure(result&&typeof result==='object'&&result.ok!==false);
      return result;
    };
    async function attempt(groups,fn){
      try{return await fn();}
      catch(e){
        if(['cancelled','unauthorized','too_large','account_changed'].includes(e.message)||e.name==='AbortError')throw e;
        source.check();
        for(const k of groups)issue(k,e.message==='history_changed'?'记录有变化，请重新生成':e.message==='invalid_record'?'格式异常，已跳过':'部分内容无法读取');
        return null;
      }
    }
    for(const k of keys)data[k]=[];
    const sessions=new Map(),versions=new Map(),blocked=new Set(),graph=new Map();
    const hidden=sid=>!options.includeSensitive&&!!sid&&(blocked.has(sid)||source.sensitive(sid));
    const linked=s=>s&&(hidden(s.sessionId)||hidden(s.conversationId));
    const related=['chats','versions','branches','attachments'];
    const needsGraph=related.some(selected);
    const needScope=needsGraph||(!options.includeSensitive&&source.hasSensitive&&keys.some(k=>['favorites','timeline','memories'].includes(k)));
    let scopeReady=!needScope;
    if(needScope){
      step('正在核对会话与版本');
      await attempt(needsGraph?related:[],async()=>{
        const catalog=await read('/app/sessions');
        ensure(Array.isArray(catalog.sessions));
        for(const row of catalog.sessions){
          ensure(id(row.id)&&!sessions.has(row.id)&&['api','codex'].includes(row.provider));
          sessions.set(row.id,pick(row,'id title provider created_at updated_at'));
        }
        if(catalog.legacy_available!==false)sessions.set(legacy,{id:legacy,title:'旧主线记录',provider:'legacy'});
        if([...sessions.keys()].some(k=>k!==legacy)){
          const v=await read('/app/conversation-versions');
          ensure(Array.isArray(v.versions)&&Array.isArray(v.selections));
          for(const e of v.versions){
            ensure(sessions.has(e.root_id)&&sessions.has(e.version_id)&&e.root_id!==e.version_id&&
              !versions.has(e.version_id)&&['edit','regenerate'].includes(e.mode));
            const entry=pick(e,'root_id version_id parent_id mode message_id point_key prompt_key created_at');
            entry.selected=v.selections.some(s=>s.root_id===e.root_id&&s.version_id===e.version_id);
            versions.set(entry.version_id,entry);
          }
          for(const e of versions.values()){
            ensure(!versions.has(e.root_id));
            if(hidden(e.version_id)||hidden(e.root_id))blocked.add(e.root_id);
          }
          for(const e of versions.values())if(hidden(e.root_id))blocked.add(e.version_id);
        }
        scopeReady=true;
      });
      if(!scopeReady){
        for(const k of [...related,'favorites','timeline','memories'])issue(k,'无法核对会话范围，已跳过');
      }
    }
    if(scopeReady&&(selected('branches')||(!options.includeSensitive&&source.hasSensitive&&needScope))){
      const roots=[...sessions.values()].filter(s=>s.id!==legacy&&!versions.has(s.id));
      for(const [i,session] of roots.entries()){
        if(graph.has(session.id)||hidden(session.id))continue;
        step('正在核对分支 '+(i+1)+' / '+roots.length);
        const found=await attempt(['branches'],async()=>{
          const res=await read('/app/sessions/'+encodeURIComponent(session.id)+'/branch-map');
          ensure(res.api_session===session.id&&res.provider===session.provider&&Array.isArray(res.nodes)&&res.nodes.some(n=>n.id===session.id));
          if(res.partial)issue('branches','服务只返回了部分关系');
          for(const n of res.nodes){
            ensure(id(n.id)&&id(n.root_id)&&(!n.parent_id||id(n.parent_id)));
            const entry=pick(n,'id root_id parent_id kind title');
            if(n.point)entry.point=pick(n.point,'message_id role');
            graph.set(n.id,entry);
          }
          return !res.partial;
        });
        if(!found&&source.hasSensitive&&!options.includeSensitive){
          blocked.add(session.id);
          for(const k of related)issue(k,'无法确认的分支已跳过');
        }
      }
      // A detached branch may contain a copied prefix of a locked chat.
      if(!options.includeSensitive&&source.hasSensitive){
        let previous;
        do{
          previous=blocked.size;
          for(const n of graph.values())if(hidden(n.parent_id)||hidden(n.root_id)||hidden(n.id))blocked.add(n.id);
          for(const e of versions.values())if(hidden(e.root_id)||hidden(e.parent_id))blocked.add(e.version_id);
        }while(previous!==blocked.size);
      }
      if(selected('branches'))for(const n of graph.values()){
        if(hidden(n.id)||hidden(n.root_id)||hidden(n.parent_id)||!sessions.has(n.id)){skip('branches');continue;}
        data.branches.push(n);
      }
    }
    if(scopeReady&&['chats','versions','attachments'].some(selected)){
      const all=[...sessions.values()];
      for(const [i,row] of all.entries()){
        const sid=row.id,v=versions.get(sid),key=v?'versions':'chats';
        if(!selected(key)&&!selected('attachments'))continue;
        if(hidden(sid)){skip(key);continue;}
        step('正在整理聊天 '+(i+1)+' / '+all.length);
        const chunk=await attempt([key,'attachments'],()=>history(read,sid,selected(key),selected('attachments')));
        if(!chunk)continue;
        if(selected(key)){
          data[key].push({...row,...v,messages:chunk.messages});
          skip(key,chunk.omitted);
        }
        if(selected('attachments'))for(const file of chunk.files)data.attachments.push(file);
      }
    }
    if(selected('memories')&&scopeReady)await attempt(['memories'],async()=>{
      step('正在读取已生效的长期记忆');
      let after=0,through=0;
      do{
        const page=await read('/app/portability/memories'+(after?'?after='+after+'&through='+through:''));
        ensure(page.contract_version===1&&Array.isArray(page.items)&&Number.isSafeInteger(page.through)&&
          page.through>=after&&(!through||page.through===through)&&
          (page.next===0||positive(page.next)&&page.next>after&&page.next<=page.through));
        for(const item of page.items){
          ensure(Array.isArray(item.source_sessions)&&item.source_sessions.every(id)&&typeof item.content==='string'&&
            ['global_user','session','project','channel'].includes(item.scope_type));
          if(item.source_sessions.some(hidden)||item.scope_type==='session'&&hidden(item.scope_ref)){skip('memories');continue;}
          data.memories.push(pick(item,'kind scope_type scope_ref content explicitness first_observed_at last_confirmed_at updated_at'));
        }
        if(positive(page.omitted))skip('memories',page.omitted);
        after=page.next;through=page.through;
      }while(after);
    });
    if(selected('worlds'))await attempt(['worlds'],async()=>{
      step('正在打开别处的我们');
      const shelf=await read('/app/au');
      ensure(Array.isArray(shelf.books));
      for(const [i,b] of shelf.books.entries())await attempt(['worlds'],async()=>{
        ensure(/^[a-f0-9]{32}$/.test(b.id)&&Number.isInteger(b.total)&&b.total>=0&&b.total<=500);
        const path='/app/au/'+b.id;
        step('正在整理别处的我们 '+(i+1)+' / '+shelf.books.length);
        const latest=await read(path);
        ensure(latest.id===b.id&&latest.rev===b.rev&&latest.n===b.total&&latest.fields&&Array.isArray(latest.versions)&&latest.versions.length===b.total);
        const book={...pick(latest,'id title cover rev updated'),fields:pick(latest.fields,Object.keys(fields).join(' ')),versions:[]};
        if(latest.profile)book.profile=pick(latest.profile,'mode meeting opening lore');
        for(const [j,v] of latest.versions.entries()){
          ensure(v.n===j+1);
          step('正在整理长文版本 '+v.n+' / '+b.total);
          const full=v.n===latest.n?latest:await read(path+'?n='+v.n);
          ensure(full.id===b.id&&full.rev===b.rev&&full.n===v.n&&typeof full.text==='string');
          book.versions.push({...pick(v,'n parent kind title created book_rev'),text:full.text});
        }
        data.worlds.push(book);
      });
    });
    if(scopeReady&&selected('favorites'))await attempt(['favorites'],async()=>{
      step('正在读取本机收藏');
      const favorites=await source.favorites();
      source.check();
      for(const f of favorites){
        if(!source.validFavorite(f)){issue('favorites','已跳过损坏的收藏');continue;}
        if(linked(f.source)){skip('favorites');continue;}
        if(f.version===3){
          data.favorites.push({type:'au',...pick(f,'version title chapter savedAt'),source:pick(f.source,'bookId n textHash sessionId conversationId')});
          continue;
        }
        data.favorites.push({type:'message',...pick(f,'version text role messageAt savedAt title hasAttachments'),source:link(f.source)});
      }
    });
    const seen=new Set();
    async function nest(tab,k){
      let cursor='';const cursors=new Set();
      do{
        step('正在整理'+labels[k]);
        const page=await read('/app/nest?tab='+tab+(cursor?'&before='+encodeURIComponent(cursor):''));
        ensure(Array.isArray(page.items)&&typeof page.next==='string'&&!cursors.has(page.next));
        for(const item of page.items){
          ensure(id(item.id));
          if(linked(item.source)){skip(k);continue;}
          const name=str(item.filename).split(/[\\/]/).pop().split(/[?#]/)[0];
          if(k==='attachments'){
            if(name&&!seen.has(item.id)){
              seen.add(item.id);data.attachments.push({nestId:item.id,name,...pick(item,'kind size day')});
            }
            continue;
          }
          const row={...pick(item,'id kind day rev pinned starred on_line created tag title text'),source:link(item.source)};
          if(k==='favorites')row.type='nest';
          if(name)row.attachmentName=name;
          data[k].push(row);
        }
        cursor=page.next;cursors.add(cursor);
      }while(cursor);
    }
    if(scopeReady){
      if(selected('favorites'))await attempt(['favorites'],()=>nest('star','favorites'));
      if(selected('timeline'))await attempt(['timeline'],()=>nest('timeline','timeline'));
      if(selected('attachments'))for(const tab of ['media','material'])await attempt(['attachments'],()=>nest(tab,'attachments'));
    }
    if(selected('settings'))await attempt(['settings'],async()=>{
      step('正在整理本机偏好');
      const s=await source.settings();
      data.settings.push(pick(s,'theme palette material pattern fontSize font avatars humanAvatar aiAvatar wallpaperOpacity wallpaperBlur wallpaperFit cozy nest processMode notificationMode'));
    });
    source.check();
    const counts=Object.fromEntries(keys.map(k=>[k,data[k].length]));
    return {schema:'guiting-portable',version:1,createdAt:new Date().toISOString(),keys,
      sensitiveIncluded:!!options.includeSensitive,counts,omitted,issues:[...issues],data};
  }

  // Keep message bodies literal, including Markdown images and HTML. Opening
  // the reading copy should never request resources mentioned in the chat.
  const inline=v=>String(v??'').replace(/[\r\n\u0000-\u001f]+/g,' ').replace(/[\\`*{}[\]()<>#!|_]/g,'\\$&');
  const literal=v=>String(v??'').replace(/\r\n?/g,'\n').split('\n').map(line=>'    '+line).join('\n');
  const names={theme:'界面主题',palette:'配色',material:'材质',pattern:'纹理',fontSize:'字号',font:'字体',avatars:'显示头像',
    humanAvatar:'显示我的聊天头像',aiAvatar:'显示晏川的聊天头像',
    wallpaperOpacity:'壁纸浓度',wallpaperBlur:'模糊',wallpaperFit:'壁纸适配',cozy:'温馨模式',nest:'小窝模式',
    processMode:'回复过程',notificationMode:'通知内容'};
  function summary(a){
    const rows=['# 归汀 · 我的数据',a.createdAt,'导出文件未加密，请妥善保管。附件只提供索引，本机设置只包含可迁移的偏好。'];
    if(!a.sensitiveIncluded)rows.push('未选择敏感会话。');
    rows.push(a.keys.map(k=>'- '+labels[k]+'　'+a.counts[k]+(a.omitted[k]?'（另过滤 '+a.omitted[k]+' 项）':'')).join('\n'));
    if(a.issues.length)rows.push('## 未完整导出的内容',a.issues.map(x=>'- '+x).join('\n'));
    return rows.join('\n\n')+'\n';
  }
  function section(k,values){
    const out=['## '+labels[k]];
    if(!values.length)out.push('本次没有收录条目。');
    for(const row of values){
      const f=inline,body=literal;
      switch(k){
        case 'chats':case 'versions':
          out.push('### '+f(row.title||'未命名会话'),f(row.id)+' · '+f(row.provider));
          if(row.version_id)out.push('所属会话 '+f(row.root_id)+' · '+f(row.mode)+' · 原消息 '+f(row.message_id)+(row.selected?' · 当前版本':''));
          for(const m of row.messages){
            out.push('**'+(m.from==='human'?'我':'晏川')+'**　'+f(m.ts)+'　#'+m.id,body(m.text));
            if(m.attachmentCount)out.push('附件 '+m.attachmentCount+' 件');
          }break;
        case 'branches':
          out.push('### '+f(row.title||row.id),f(row.kind)+' · '+f(row.id)+' · 上级 '+f(row.parent_id||'无')+(row.point?' · 消息 '+f(row.point.message_id):''));break;
        case 'memories':
          out.push('### '+f(row.kind)+' · '+f(row.last_confirmed_at),f(row.scope_type)+' '+f(row.scope_ref),body(row.content));break;
        case 'worlds':
          out.push('### '+f(row.title)+' · R'+f(row.rev));
          for(const [key,name] of Object.entries(fields))if(row.fields[key])out.push('**'+name+'**',body(row.fields[key]));
          if(row.profile)for(const [key,label] of Object.entries({meeting:'相遇',opening:'开场',lore:'按需设定'})){
            if(row.profile[key])out.push('**'+label+'**',body(row.profile[key]));
          }
          for(const v of row.versions)out.push('#### V'+v.n+' '+f(v.title),f(v.kind)+' · 基于 V'+f(v.parent||0)+' · '+f(v.created),body(v.text));
          break;
        case 'settings':out.push(Object.entries(row).map(([key,value])=>'- '+names[key]+'　'+f(value)).join('\n'));break;
        case 'attachments':
          out.push('### '+f(row.name||row.kind||'附件'),row.sessionId?'会话 '+f(row.sessionId)+' · 消息 '+row.messageId+' · 第 '+row.index+' 件':'小窝 '+f(row.nestId),
            body([row.path,row.mime,row.size!=null?row.size+' B':''].filter(Boolean).join('　')));break;
        default:
          if(row.type==='au'){
            out.push('### '+f(row.title)+' · V'+row.source.n+' '+f(row.chapter),f(row.savedAt),
              '别处的我们 '+f(row.source.bookId)+' · 仅保存版本位置，正文见「别处的我们与长文」。');
            break;
          }
          out.push('### '+f(row.title||row.tag||'未命名'),f(row.day||row.savedAt||row.created),body(row.text||row.attachmentName||'图片收藏'));
          if(row.source)out.push('来源会话 '+f(row.source.sessionId)+' · 消息 '+f(row.source.messageId));
      }
    }
    return out.join('\n\n')+'\n';
  }

  // UTF-8 ZIP32, stored entries. All filenames come from fixed schema keys.
  const table=Uint32Array.from({length:256},(_,n)=>{
    for(let j=0;j<8;j++)n=(n>>>1)^((n&1)?0xedb88320:0);
    return n>>>0;
  });
  function crc32(bytes){
    let sum=0xffffffff;
    for(const b of bytes)sum=table[(sum^b)&255]^(sum>>>8);
    return (sum^0xffffffff)>>>0;
  }
  function zip(entries,date){
    const local=[],directory=[];
    let offset=0,dirSize=0;
    const day=((date.getFullYear()-1980)<<9)|((date.getMonth()+1)<<5)|date.getDate();
    const time=(date.getHours()<<11)|(date.getMinutes()<<5)|(date.getSeconds()>>1);
    function header(size){
      const view=new DataView(new ArrayBuffer(size));
      return {bytes:new Uint8Array(view.buffer),u16:(i,n)=>view.setUint16(i,n,true),u32:(i,n)=>view.setUint32(i,n,true)};
    }
    for(const [path,text] of entries){
      const name=encoder.encode(path),body=encoder.encode(text),crc=crc32(body);
      const h=header(30),c=header(46);
      h.u32(0,0x04034b50);c.u32(0,0x02014b50);c.u16(4,20);
      for(const [v,b] of [[h,4],[c,6]]){
        v.u16(b,20);v.u16(b+2,0x800);v.u16(b+6,time);v.u16(b+8,day);
        v.u32(b+10,crc);v.u32(b+14,body.length);v.u32(b+18,body.length);v.u16(b+22,name.length);
      }
      c.u32(42,offset);local.push(h.bytes,name,body);directory.push(c.bytes,name);
      dirSize+=46+name.length;offset+=30+name.length+body.length;
      if(offset>160*1024*1024)throw Error('too_large');
    }
    const end=header(22);end.u32(0,0x06054b50);end.u16(8,entries.length);end.u16(10,entries.length);
    end.u32(12,dirSize);end.u32(16,offset);
    return new Blob([...local,...directory,end.bytes],{type:'application/zip'});
  }
  function encode(a,format){
    if(format==='json')return new Blob([JSON.stringify(a,null,2)],{type:'application/json;charset=utf-8'});
    if(format==='md')return new Blob([summary(a),...a.keys.map(k=>'\n'+section(k,a.data[k]))],{type:'text/markdown;charset=utf-8'});
    ensure(format==='zip');
    return zip([['README.md',summary(a)],['guiting.json',JSON.stringify(a,null,2)],
      ...a.keys.map(k=>['reading/'+k+'.md',section(k,a.data[k])])],new Date(a.createdAt));
  }
  return Object.freeze({collect,encode,labels});
});
