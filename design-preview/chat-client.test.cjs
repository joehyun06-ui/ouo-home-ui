const {test}=require('node:test');
const assert=require('node:assert/strict');
const {create}=require('./chat-client.js');
const caps={contract_version:1,web_sessions:{provider_immutable:true,providers:{api:{create:true},codex:{create:true,text_only:true}}}};
const packet=text=>({contract_version:1,text,source_version_id:'a',sources:[{message_id:1,truncated:false}],partial:false,created_at:'2026-10-29T12:00:00Z',edited:true});
test('an unregistered uncertain creation remains marked across restart and blocks new edits',async()=>{
  const f=fixture();let restored;
  try{
    await f.client.start();await f.client.saveContinuationDraft('a',{...packet('legacy uncertain packet'),source_version_id:null,creation_unknown:true});await f.client.close();
    restored=fixture(()=>undefined,f.storage.value);await restored.client.start({offline:true});
    assert.equal(restored.client.continuationDraft('a').creation_unknown,true);assert.equal(restored.client.continuationDraft('a').text,'legacy uncertain packet');
    await assert.rejects(restored.client.saveContinuationDraft('a',packet('replacement')),/continuation_pending/);assert.equal(restored.calls.length,0);
  }finally{await f.client.close();await restored?.client.close();}
});
test('editable continuation draft survives a restart without changing ordinary chat drafts or sending',async()=>{
  const f=fixture();let restored;
  try{
    await f.client.start();f.client.draft('ordinary source draft');const value=packet('  reviewed edits\nnext step  ');
    await f.client.saveContinuationDraft('a',value);await f.client.saveContinuationDraft('b',{...packet('other mode'),source_version_id:'b'});
    assert.equal(f.client.view('a').draft,'ordinary source draft');await f.client.flush();await f.client.close();
    restored=fixture(()=>undefined,f.storage.value);await restored.client.start({offline:true});
    assert.deepEqual(restored.client.continuationDraft('a'),{...value,provider:'api'});assert.equal(restored.client.continuationDraft('b').provider,'codex');
    assert.equal(restored.calls.length,0);const returned=restored.client.continuationDraft('a');returned.sources[0].message_id=999;assert.equal(restored.client.continuationDraft('a').sources[0].message_id,1);
  }finally{await f.client.close();await restored?.client.close();}
});
test('the newest synchronous editor journal wins over an older cache, including intentionally empty text',async()=>{
  const cached={version:1,active:'a',sessions:[{id:'a',provider:'api'}],rooms:[['a',{messages:[],loaded:true,draft:'chat',continuationDraft:{...packet('older'),provider:'api'}}]]};
  const f=fixture(()=>undefined,cached);f.storage.readJournal=()=>({version:1,active:'a',rooms:[['a',{draft:'chat',continuationDraft:{...packet(''),provider:'api'}}]]});
  try{await f.client.start({offline:true});assert.equal(f.client.continuationDraft('a').text,'');assert.equal(f.client.view().draft,'chat');}finally{await f.client.close();}
});
test('invalid excerpt references cannot replace a valid local packet',async()=>{
  const f=fixture();try{
    await f.client.start();await f.client.saveContinuationDraft('a',packet('keep edits'));
    for(const sources of [[{message_id:-1,truncated:false}],[{message_id:1,truncated:false},{message_id:1,truncated:true}],Array.from({length:25},(_,i)=>({message_id:i+1,truncated:false})),[{message_id:1,truncated:'unknown'}]]){
      await assert.rejects(f.client.saveContinuationDraft('a',{...packet('invalid replacement'),sources}),/continuation_invalid/);
      assert.equal(f.client.continuationDraft('a').text,'keep edits');
    }
    assert.equal(f.calls.some(c=>c.options.method==='POST'),false);
  }finally{await f.client.close();}
});
test('a known changed source version blocks creation before a pending request or POST is written',async()=>{
  const f=fixture();try{
    await f.client.start();await f.client.saveContinuationDraft('a',{...packet('keep old version'),source_version_id:'old-version'});
    await assert.rejects(f.client.createContinuation('a','keep old version','old-version','11111111-1111-4111-8111-111111111111'),/continuation_selection_changed/);
    assert.equal(f.client.pendingContinuation('a'),null);assert.equal(f.client.continuationDraft('a').text,'keep old version');assert.equal(f.calls.some(c=>c.options.method==='POST'),false);
  }finally{await f.client.close();}
});
test('an editor packet clears only together with the restored target draft, and pending creation blocks edits',async()=>{
  const rid='11111111-1111-4111-8111-111111111111',target={id:'api-continuation-'+rid.replaceAll('-',''),provider:'api'};let created=false;
  const f=fixture(path=>{
    if(path==='/app/sessions')return {sessions:[{id:'a',provider:'api'},...(created?[target]:[])],active_session:'a'};
    if(path.endsWith('/continuation')){created=true;throw Error('lost');}
    if(path.endsWith('/reconcile'))return {ok:true,contract_version:1,api_session:'a',registered:true,created:target};
  });try{
    await f.client.start();await f.client.saveContinuationDraft('a',packet('packet'));
    await assert.rejects(f.client.createContinuation('a','packet','a',rid));await assert.rejects(f.client.saveContinuationDraft('a',packet('changed')),/continuation_pending/);
    assert.equal(f.client.continuationDraft('a').text,'packet');await f.client.reconcileContinuation('a');
    assert.equal(f.client.continuationDraft('a'),null);assert.equal(f.client.view().draft,'packet');await f.client.flush();
    assert.equal(f.storage.value.rooms.find(([id])=>id==='a')[1].continuationDraft,null);assert.equal(f.calls.some(c=>c.path==='/app/send'),false);
  }finally{await f.client.close();}
});
test('a deleted source removes its saved editor packet from the retained account cache',async()=>{
  let removed=false;const f=fixture(path=>path==='/app/sessions'?{sessions:removed?[{id:'b',provider:'codex'}]:[{id:'a',provider:'api'},{id:'b',provider:'codex'}],active_session:removed?'b':'a'}:undefined);
  try{await f.client.start();await f.client.saveContinuationDraft('a',packet('private editor'));removed=true;await f.client.refreshSessions();await f.client.flush();assert.equal(f.client.continuationDraft('a'),null);assert.equal(f.storage.value.rooms.some(([id])=>id==='a'),false);}finally{await f.client.close();}
});
test('registered continuation uses one server request, preserves provider and never sends',async()=>{
  for(const [sourceId,provider]of [['a','api'],['b','codex']]){
    let created=false;const target={id:provider+'-continuation-11111111111141118111111111111111',provider,title:'registered draft'};
    const f=fixture((path,options)=>{
      if(path.endsWith('/continuation')){created=true;assert.deepEqual(JSON.parse(options.body),{request_id:'11111111-1111-4111-8111-111111111111',source_version_id:sourceId,text:'edited draft'});return {ok:true,contract_version:1,api_session:sourceId,registered:true,created:target};}
      if(path==='/app/sessions')return {sessions:[{id:'a',provider:'api'},{id:'b',provider:'codex'},...(created?[target]:[])],active_session:sourceId};
    });
    try{
      await f.client.start();f.client.draft('source draft',null,sourceId);
      const row=await f.client.createContinuation(sourceId,'edited draft',sourceId,'11111111-1111-4111-8111-111111111111');
      f.client.draft('edited draft',null,row.id);
      assert.equal(f.client.state.active,target.id);assert.equal(f.client.view(sourceId).draft,'source draft');assert.equal(f.client.view().draft,'edited draft');
      assert.equal(f.calls.filter(c=>c.path.endsWith('/continuation')).length,1);assert.equal(f.calls.filter(c=>c.path==='/app/send'||c.path==='/app/sessions'&&c.options.method==='POST').length,0);
    }finally{await f.client.close();}
  }
});
test('uncertain continuation registration cannot fall back to creating or sending another window',async()=>{
  const f=fixture(path=>{if(path.endsWith('/continuation'))throw Error('lost response');});
  try{await f.client.start();f.client.draft('keep source');await assert.rejects(f.client.createContinuation('a','draft','a','11111111-1111-4111-8111-111111111111'),/lost response/);assert.equal(f.client.view().draft,'keep source');assert.equal(f.calls.filter(c=>c.options.method==='POST').length,1);}finally{await f.client.close();}
});
test('pending continuation survives restart and only explicit reconciliation restores its draft',async()=>{
  for(const provider of ['api','codex']){
    const sid=provider==='api'?'a':'b',rid='11111111-1111-4111-8111-111111111111',target={id:provider+'-continuation-'+rid.replaceAll('-',''),provider,title:'exact target'};
    let created=false;
    const handler=(path,options)=>{
      if(path.endsWith('/continuation')){created=true;throw new TypeError('lost response');}
      if(path.endsWith('/continuation/reconcile')){assert.deepEqual(JSON.parse(options.body),{request_id:rid,source_version_id:sid,text:'reviewed packet'});return {ok:true,contract_version:1,api_session:sid,registered:true,created:target};}
      if(path==='/app/sessions')return {sessions:[{id:'a',provider:'api'},{id:'b',provider:'codex'},...(created?[target]:[])],active_session:sid,legacy_available:false};
    };
    const first=fixture(handler);let restored;
    try{
      await first.client.start();first.client.draft('source draft',null,sid);
      await assert.rejects(first.client.createContinuation(sid,'reviewed packet',sid,rid),/lost response/);
      assert.equal(first.storage.value.rooms.find(([id])=>id===sid)[1].continuation.request_id,rid);
      await assert.rejects(first.client.createContinuation(sid,'another packet',sid,rid),/continuation_pending/);
      assert.equal(first.calls.filter(c=>c.path.endsWith('/continuation')).length,1);
      await first.client.close();restored=fixture(handler,first.storage.value);await restored.client.start();
      assert.equal(restored.client.pendingContinuation(sid).text,'reviewed packet');assert.equal(restored.calls.some(c=>c.options.method==='POST'),false,'restart never replays creation');
      const result=await restored.client.reconcileContinuation(sid);
      assert.equal(result.id,target.id);assert.equal(restored.client.view().draft,'reviewed packet');assert.equal(restored.client.view(sid).draft,'source draft');assert.equal(restored.client.pendingContinuation(sid),null);
      assert.deepEqual(restored.calls.filter(c=>c.options.method==='POST').map(c=>c.path),[`/app/sessions/${sid}/continuation/reconcile`]);
      await restored.client.flush();assert.equal(restored.storage.value.rooms.find(([id])=>id===sid)[1].continuation,null);
    }finally{await first.client.close();await restored?.client.close();}
  }
});
test('continuation saves its receipt before dispatch and storage failure cannot create a window',async()=>{
  const f=fixture();try{
    await f.client.start();await f.client.flush();f.storage.save=async()=>{throw Error('disk unavailable');};
    await assert.rejects(f.client.createContinuation('a','copy this packet','a','11111111-1111-4111-8111-111111111111'),/continuation_storage/);
    assert.equal(f.calls.some(c=>c.options.method==='POST'),false);assert.equal(f.client.pendingContinuation('a').text,'copy this packet');
  }finally{await f.client.close();}
});
test('recovery never overwrites a target with messages, attachments or a different draft',async()=>{
  for(const occupied of ['message','reply','draft','attachment','generation']){
    const target={id:'api-continuation-11111111111141118111111111111111',provider:'api'};
    const f=fixture((path)=>{
      if(path==='/app/provider/capabilities'&&occupied==='generation')return {...caps,web_sessions:{...caps.web_sessions,providers:{api:{create:true,generation_controls:true}}}};
      if(path.endsWith('/generation'))return {ok:true,contract_version:1,api_session:path.split('/')[3],generation:path.includes(target.id)?{id:'api-gen-9',canonical_message_id:9,status:'running',terminal:false,can_stop:true}:null};
      if(path==='/app/sessions')return {sessions:[{id:'a',provider:'api'},target],active_session:'a'};
      if(path.endsWith('/continuation'))throw Error('lost response');
      if(path.endsWith('/continuation/reconcile'))return {ok:true,contract_version:1,api_session:'a',registered:true,created:target};
      if(path.includes('session_id='+target.id))return {messages:occupied==='message'?[human(99,'already sent',target.id)]:occupied==='reply'?[reply(99,'existing reply',target.id)]:[]};
    });
    try{
      await f.client.start();if(occupied!=='message')f.client.draft(occupied==='draft'?'other draft':'',occupied==='attachment'?new File(['x'],'x.txt'):null,target.id);
      await assert.rejects(f.client.createContinuation('a','keep pending packet','a','11111111-1111-4111-8111-111111111111'));
      await assert.rejects(f.client.reconcileContinuation('a'),/continuation_target_used/);
      assert.equal(f.client.state.active,'a');assert.equal(f.client.pendingContinuation('a').text,'keep pending packet');
      if(occupied==='draft')assert.equal(f.client.view(target.id).draft,'other draft');
      assert.equal(f.calls.filter(c=>c.path==='/app/send'||c.path==='/app/sessions'&&c.options.method==='POST').length,0);
    }finally{await f.client.close();}
  }
});
test('recovery rejects a mismatched target and retains the exact pending request',async()=>{
  const f=fixture(path=>{
    if(path.endsWith('/continuation'))throw Error('lost response');
    if(path.endsWith('/continuation/reconcile'))return {ok:true,contract_version:1,api_session:'a',registered:true,created:{id:'unrelated',provider:'api'}};
  });try{
    await f.client.start();await assert.rejects(f.client.createContinuation('a','packet','a','11111111-1111-4111-8111-111111111111'));
    await assert.rejects(f.client.reconcileContinuation('a'),/invalid_sessions/);assert.equal(f.client.pendingContinuation('a').text,'packet');assert.equal(f.client.state.active,'a');
  }finally{await f.client.close();}
});
test('a malformed saved receipt stays unavailable and cannot silently start another creation',async()=>{
  const cached={version:1,active:'a',sessions:[{id:'a',provider:'api'}],rooms:[['a',{messages:[],loaded:true,draft:'keep',continuation:{request_id:'broken',text:'partial'}}]]};
  const f=fixture(()=>undefined,cached);try{
    await f.client.start();assert.deepEqual(f.client.pendingContinuation('a'),{unavailable:true});
    await assert.rejects(f.client.createContinuation('a','new','a','11111111-1111-4111-8111-111111111111'),/continuation_pending/);
    await assert.rejects(f.client.reconcileContinuation('a'),/continuation_missing/);assert.equal(f.calls.some(c=>c.options.method==='POST'),false);
  }finally{await f.client.close();}
});
test('Codex image-only and caption sends upload once and preserve canonical attachments',async()=>{
  for(const text of ['', 'look at this']){
    const file=new File(['fixture bytes'],'image.png',{type:'image/png'}),uploaded={url:'/uploads/att-abcdefghijklmn.png',name:'image.png',mime:'image/png',kind:'image',size:file.size};
    const f=fixture((path,options)=>{
      if(path==='/app/provider/capabilities')return {...caps,web_sessions:{...caps.web_sessions,providers:{...caps.web_sessions.providers,codex:{create:true,image_input:true,text_only:false}}}};
      if(path.startsWith('/app/upload')){assert.equal(options.body,file);assert.equal(options.headers['Content-Type'],'image/png');return uploaded;}
      if(path==='/app/send')return {id:9};
    });
    try{
      await f.client.start();await f.client.select('b');f.streams.at(-1).onopen();assert.equal(f.client.view().canAttachImage,true);
      f.client.draft(text,file);await f.client.send();
      const {client_request_id,...body}=JSON.parse(f.calls.find(c=>c.path==='/app/send').options.body);assert.match(client_request_id,/^[a-f0-9-]{36}$/);
      assert.deepEqual(body,{text,session_id:'b',timezone:Intl.DateTimeFormat().resolvedOptions().timeZone,attachments:[uploaded]});
      assert.deepEqual(f.client.view().messages[0].meta.attachments,[uploaded]);assert.equal(f.client.view().file,null);
      assert.equal(f.calls.filter(c=>c.path.startsWith('/app/upload')).length,1);await f.client.flush();
      const restored=fixture(()=>undefined,f.storage.value);try{await restored.client.start({offline:true});assert.deepEqual(restored.client.view().messages[0].meta.attachments,[uploaded]);}finally{await restored.client.close();}
    }finally{await f.client.close();}
  }
});
test('old Codex capabilities block images before upload and keep the draft',async()=>{
  const f=fixture(),file=new File(['image'],'image.png',{type:'image/png'});
  try{
    await f.client.start();await f.client.select('b');f.streams.at(-1).onopen();f.client.draft('keep',file);
    assert.equal(f.client.view().canAttachImage,false);await assert.rejects(f.client.send(),/image_input_unavailable/);
    assert.equal(f.calls.some(c=>c.path.startsWith('/app/upload')||c.path==='/app/send'),false);assert.equal(f.client.view().file,file);assert.equal(f.client.view().draft,'keep');
  }finally{await f.client.close();}
});
test('favorite navigation selects the pinned version, keeps the draft and never generates',async()=>{
  const sessions=[{id:'a',provider:'api'},{id:'v',provider:'api'}],versions=[{root_id:'a',version_id:'v',parent_id:'a',mode:'regenerate',point_key:2,prompt_key:1,message_id:2}];
  const f=fixture((path,options)=>{
    if(path==='/app/provider/capabilities')return {...caps,web_sessions:{...caps.web_sessions,providers:{api:{create:true,message_versions:true}}}};
    if(path==='/app/sessions')return {sessions,active_session:'a',legacy_available:false};
    if(path==='/app/conversation-versions')return {ok:true,versions,selections:[]};
    if(path.endsWith('/version-selection'))return {ok:true,root_id:'a',version_id:JSON.parse(options.body).version_id};
    if(path.includes('session_id=v')&&path.includes('since=0'))return {messages:[reply(20,'saved version','v')]};
  });
  try{
    await f.client.start();f.streams.at(-1).onopen();f.client.draft('retain source draft');
    await assert.rejects(f.client.openReference({conversationId:'a',sessionId:'v',messageId:20},
      {verify:async row=>row.text==='changed'}),/reference_changed/);
    assert.equal(f.client.state.active,'a');assert.equal(f.client.view().draft,'retain source draft');
    assert.equal(f.calls.filter(c=>c.path.endsWith('/version-selection')).length,0);
    const row=await f.client.openReference({conversationId:'a',sessionId:'v',messageId:20});
    assert.equal(row.text,'saved version');assert.equal(f.client.state.active,'v');assert.equal(f.client.state.versionSelections.a,'v');assert.equal(f.client.view('a').draft,'retain source draft');
    assert.equal(f.calls.filter(c=>c.path==='/app/send'||c.path.endsWith('/versions')||c.path.endsWith('/fork')).length,0);
    f.client.pause();const calls=f.calls.length;
    assert.equal((await f.client.openReference({conversationId:'a',sessionId:'v',messageId:20})).text,'saved version');assert.equal(f.calls.length,calls);
    await assert.rejects(f.client.openReference({conversationId:'a',sessionId:'v',messageId:999}),/reference_offline/);
    await assert.rejects(f.client.openReference({conversationId:'wrong-root',sessionId:'v',messageId:20}),/reference_missing/);
  }finally{await f.client.close();}
});
test('favorite navigation cannot switch context during streaming or uncertain sending',async()=>{
  const f=fixture();try{await f.client.start();f.streams.at(-1).onopen();f.client.receive({type:'reply_delta',api_session:'a',stream_id:'s',text:'pending'});
    await assert.rejects(f.client.openReference({conversationId:'b',sessionId:'b',messageId:20}),/reference_busy/);assert.equal(f.client.state.active,'a');
  }finally{await f.client.close();}
});
test('a slow favorite lookup cannot redirect a newer user navigation',async()=>{
  const pending=deferred(),entered=deferred();let block=false;
  const f=fixture(path=>{if(path==='/app/sessions'&&block){entered.resolve();return pending.promise;}});
  try{await f.client.start();f.streams.at(-1).onopen();block=true;
    const rejected=assert.rejects(f.client.openReference({conversationId:'a',sessionId:'a',messageId:1}),/reference_changed/);
    await entered.promise;await f.client.select('b');f.client.draft('newer navigation draft');
    pending.resolve({sessions:[{id:'a',provider:'api'},{id:'b',provider:'codex'}],active_session:'a'});await rejected;
    assert.equal(f.client.state.active,'b');assert.equal(f.client.view().draft,'newer navigation draft');
  }finally{await f.client.close();}
});
test('cached reference displays before slow metadata, history and version writes finish',async()=>{
  const hold=deferred(),entered=deferred();let block=false;
  const versions=[{root_id:'a',version_id:'v',parent_id:'a',mode:'regenerate',point_key:2,prompt_key:1,message_id:2}];
  const f=fixture((path,options)=>{
    if(path==='/app/provider/capabilities')return {...caps,web_sessions:{...caps.web_sessions,providers:{api:{create:true,message_versions:true}}}};
    if(path==='/app/sessions')return {sessions:[{id:'a',provider:'api'},{id:'v',provider:'api'}],active_session:'a',legacy_available:false};
    if(path==='/app/conversation-versions')return {ok:true,versions,selections:[]};
    if(path.endsWith('/version-selection')){entered.resolve();return hold.promise;}
    if(path.startsWith('/app/history')&&block)return hold.promise.then(()=>({messages:[]}));
  });
  try{
    await f.client.start();f.streams.at(-1).onopen();await f.client.sync();
    f.client.receive(reply(20,'cached exact source','v'));f.client.draft('keep draft');block=true;
    const start=f.calls.length;
    const result=await f.client.openReference({conversationId:'a',sessionId:'v',messageId:20});
    assert.equal(result.text,'cached exact source');assert.equal(f.client.state.active,'v');assert.equal(f.client.view('a').draft,'keep draft');
    assert.equal(f.calls.slice(start).filter(c=>c.path==='/app/sessions'||c.path==='/app/conversation-versions').length,0);
    await entered.promise;hold.resolve({ok:true,root_id:'a',version_id:'v'});await f.client.sync('v');
  }finally{hold.resolve({ok:true,root_id:'a',version_id:'v'});await f.client.close();}
});
test('quick cached version jumps serialize server selection and resist stale list refreshes',async()=>{
  const hold=deferred(),entered=deferred(),writes=[];let selected='a';
  const f=fixture((path,options)=>{
    if(path==='/app/provider/capabilities')return {...caps,web_sessions:{...caps.web_sessions,providers:{api:{create:true,message_versions:true}}}};
    if(path==='/app/sessions')return {sessions:[{id:'a',provider:'api'},{id:'v',provider:'api'}],active_session:'a',legacy_available:false};
    if(path==='/app/conversation-versions')return {ok:true,versions:[{root_id:'a',version_id:'v',parent_id:'a',mode:'regenerate',point_key:2,prompt_key:1,message_id:2}],selections:[{root_id:'a',version_id:selected}]};
    if(path.endsWith('/version-selection')){const id=JSON.parse(options.body).version_id;writes.push(id);if(id==='v'){entered.resolve();return hold.promise.then(()=>{selected=id;return {ok:true,root_id:'a',version_id:id};});}selected=id;return {ok:true,root_id:'a',version_id:id};}
  });
  try{
    await f.client.start();f.streams.at(-1).onopen();await f.client.sync();f.client.receive(reply(2,'original','a'));f.client.receive(reply(20,'version','v'));
    assert.deepEqual([...f.client.sharedHistory()].map(r=>r.message.id),[2]);
    await f.client.openReference({conversationId:'a',sessionId:'v',messageId:20});await entered.promise;
    assert.deepEqual([...f.client.sharedHistory()].map(r=>r.message.id),[20]);
    await f.client.refreshSessions();assert.equal(f.client.selectedVersion('a'),'v');
    await f.client.openReference({conversationId:'a',sessionId:'a',messageId:2});await f.client.refreshSessions();assert.equal(f.client.selectedVersion('a'),'a');
    hold.resolve();await f.client.prepareUpdate();assert.deepEqual(writes,['v','a']);assert.equal(selected,'a');assert.equal(f.client.state.active,'a');
  }finally{hold.resolve();await f.client.close();}
});
test('search fills unopened rooms, old versions, legacy and every history page without changing selection',async()=>{
  const history={a:[human(1,'older summer memory'),reply(2,'last line')],b:Array.from({length:502},(_,i)=>reply(100+i,i===501?'SUMMER needle after page 500':'another line','b')),v:[reply(800,'summer old answer','v')],__legacy__:[reply(900,'summer legacy','__legacy__')]};
  const f=fixture(path=>{
    if(path==='/app/provider/capabilities')return {...caps,web_sessions:{...caps.web_sessions,providers:{api:{create:true,message_versions:true},codex:{create:true}}}};
    if(path==='/app/sessions')return {sessions:[{id:'a',provider:'api',title:'first'},{id:'b',provider:'codex',title:'second'},{id:'v',provider:'api',title:'version'}],active_session:'a'};
    if(path==='/app/conversation-versions')return {ok:true,versions:[{root_id:'a',version_id:'v',parent_id:'a',mode:'regenerate',point_key:2,prompt_key:1,message_id:2}],selections:[]};
    if(path.startsWith('/app/history')){const q=new URL('http://fixture'+path).searchParams;return {messages:(history[q.get('session_id')]||[]).filter(m=>m.id>Number(q.get('since'))).slice(0,500)};}
  });
  try{
    await f.client.start();f.streams.at(-1).onopen();f.client.draft('untouched draft');
    assert.equal(f.client.searchMessages('summer').length,1);
    const progress=await f.client.prepareSearch();assert.deepEqual(progress,{done:4,total:4,failed:0,offline:false});
    assert.deepEqual(f.client.searchMessages('summer').map(x=>x.messageId),[900,800,601,1]);
    assert.equal(f.client.searchMessages('ｓｕｍｍｅｒ NEEDLE')[0].messageId,601);
    assert.equal(f.client.searchMessages('second')[0].sessionId,'b');
    assert.equal(f.client.state.active,'a');assert.equal(f.client.view().draft,'untouched draft');assert.equal(f.calls.some(c=>c.options.method),false);
    f.client.pause();const calls=f.calls.length;assert.equal((await f.client.prepareSearch()).offline,true);assert.equal(f.calls.length,calls);assert.equal(f.client.searchMessages('summer').length,4);
  }finally{await f.client.close();}
});
test('leaving a slow search prevents further rooms being fetched and does not hijack navigation',async()=>{
  const entered=deferred(),hold=deferred();let block=false,current=true;
  const f=fixture(path=>{if(path==='/app/sessions'&&block){entered.resolve();return hold.promise;}});
  try{
    await f.client.start();f.streams.at(-1).onopen();await f.client.sync();block=true;
    const work=f.client.prepareSearch({isCurrent:()=>current});await entered.promise;current=false;
    await f.client.select('b');f.client.draft('new draft');const count=f.calls.length;
    hold.resolve({sessions:[{id:'a',provider:'api'},{id:'b',provider:'codex'}],active_session:'a'});await work;
    assert.equal(f.calls.length,count);assert.equal(f.client.state.active,'b');assert.equal(f.client.view().draft,'new draft');
  }finally{hold.resolve({sessions:[]});await f.client.close();}
});
test('a canceled missing reference does not change the currently displayed conversation',async()=>{
  const entered=deferred(),hold=deferred();let block=false,current=true;
  const f=fixture(path=>{if(path==='/app/sessions'&&block){entered.resolve();return hold.promise;}});
  try{
    await f.client.start();f.streams.at(-1).onopen();block=true;
    const rejected=assert.rejects(f.client.openReference({conversationId:'b',sessionId:'b',messageId:30},{isCurrent:()=>current}),/reference_changed/);
    await entered.promise;current=false;hold.resolve({sessions:[{id:'a',provider:'api'},{id:'b',provider:'codex'}],active_session:'a'});await rejected;
    assert.equal(f.client.state.active,'a');
  }finally{hold.resolve({sessions:[]});await f.client.close();}
});
test('message versions preserve provider and source draft; Codex question branches restore a draft without sending',async()=>{
  for(const provider of ['api','codex']){
    const sessions=[{id:'a',title:'Source',provider}],fork={id:'fork',title:'Branch',provider};
    const f=fixture(path=>{
      if(path==='/app/provider/capabilities')return {...caps,web_sessions:{...caps.web_sessions,providers:{api:{create:true,message_fork:true},codex:{create:true,text_only:true,message_fork:true}}}};
      if(path==='/app/sessions')return {sessions,active_session:'a'};
      if(path.endsWith('/fork')){sessions.push(fork);return {ok:true,created:fork,...(provider==='codex'?{draft:'original question'}:{})};}
    });
    try{await f.client.start();f.streams.at(-1).onopen();f.client.draft('source draft');await f.client.forkSession(12,'branch','request-fixture');
      assert.equal(f.client.activeProvider(),provider);assert.equal(f.client.state.active,'fork');assert.equal(f.client.view('a').draft,'source draft');assert.equal(f.client.view().draft,provider==='codex'?'original question':'');assert.equal(f.calls.filter(c=>c.path==='/app/send').length,0);
    }finally{await f.client.close();}
  }
});
test('an image branch recovered after a lost response keeps its draft once without uploading or sending',async()=>{
  const sessions=[{id:'a',provider:'codex'}],attachments=[{kind:'image',url:'/uploads/att-abcdefghijklmn.png',mime:'image/png',size:72}];
  const text='原文\r\n第二行',prompt={...human(1,text),meta:{api_session:'a',attachments}};
  const requestId=crypto.randomUUID(),target='codex-fork-'+requestId.replaceAll('-','');
  let lose=true;
  function relay(path,options){
    if(path==='/app/provider/capabilities')return {...caps,web_sessions:{...caps.web_sessions,providers:{...caps.web_sessions.providers,codex:{create:true,message_fork:true,image_input:true,image_branch_draft:true}}}};
    if(path==='/app/sessions')return {sessions,active_session:'a'};
    if(path.startsWith('/app/history?'))return {messages:path.includes('session_id=a&since=0')?[prompt]:[]};
    if(path.endsWith('/fork')){
      const body=JSON.parse(options.body);
      assert.deepEqual(body.image_draft,{text_sha256:require('node:crypto').createHash('sha256').update(text).digest('hex'),attachments});
      assert.equal(body.request_id,requestId);
      if(lose){sessions.push({id:target,provider:'codex'});lose=false;throw Error('lost response');}
      return {ok:true,duplicate:true,created:sessions[1],draft_attachments:attachments};
    }
  }
  const first=fixture(relay);let second;
  try{
    await first.client.start();first.streams.at(-1).onopen();
    first.client.draft('源会话草稿');
    await assert.rejects(first.client.forkSession(1,'branch',requestId),/lost response/);
    await first.client.close();
    second=fixture(relay,first.storage.value);await second.client.start();second.streams.at(-1).onopen();
    assert.equal(second.client.view().draft,'源会话草稿');
    assert.equal(second.client.view(target).draft,text);
    assert.deepEqual(second.client.view(target).retainedAttachments,attachments);
    assert.equal(second.calls.filter(c=>c.path.endsWith('/fork')).length,0);
    await second.client.select(target);second.client.draft('',null,target,true);
    await second.client.select('a');await second.client.forkSession(1,'branch',requestId);
    assert.equal(second.client.view().draft,'');assert.deepEqual(second.client.view().retainedAttachments,[]);
    assert.equal([...first.calls,...second.calls].filter(c=>c.path==='/app/send'||c.path.startsWith('/app/upload')).length,0);
  }finally{await first.client.close();await second?.client.close();}
});
test('lost edit acknowledgement restores the right provider, version and unsent draft once',async()=>{
  for(const provider of ['api','codex'])for(const image of [true,false]){
    const requestId=crypto.randomUUID(),id=provider+'-fork-'+requestId.replaceAll('-','');
    const attachments=image?[{kind:'image',url:'/uploads/att-abcdefghijklmn.png',mime:'image/png',size:72}]:[];
    const versionDraft={text:'改过的提问',attachments},sessions=[{id:'a',provider}],versions=[];
    const writes=[];
    function relay(path,options){
      if(path==='/app/provider/capabilities')return {contract_version:1,web_sessions:{provider_immutable:true,
        providers:{[provider]:{create:true,message_versions:true,image_input:true,message_image_versions:true}}}};
      if(path==='/app/sessions')return {sessions,active_session:'a'};
      if(path==='/app/conversation-versions')return {ok:true,versions,selections:[]};
      if(path.startsWith('/app/history?'))return {messages:path.includes('session_id=a&since=0')?
        [{...human(1),meta:{api_session:'a',attachments}}]:[]};
      if(options.method==='POST'){
        writes.push(path);
        assert.deepEqual(JSON.parse(options.body),{mode:'edit',message_id:1,request_id:requestId});
        throw Error('lost ack');
      }
    }
    const first=fixture(relay);let second;
    try{
      await first.client.start();first.streams.at(-1).onopen();
      first.client.draft('旧草稿');
      await assert.rejects(first.client.forkSession(1,'edit',requestId,{version:true,versionDraft}),/lost ack/);
      await first.client.close();
      second=fixture(relay,first.storage.value);await second.client.start();second.streams.at(-1).onopen();
      assert.equal(second.client.pendingEdit(1).text,versionDraft.text);
      sessions.push({id,provider});
      versions.push({root_id:'a',version_id:id,parent_id:'a',message_id:1,point_key:1,prompt_key:1,mode:'edit'});
      await second.client.refreshSessions();
      assert.equal(second.client.pendingEdit(1),undefined);
      assert.equal(second.client.view('a').draft,'旧草稿');
      assert.equal(second.client.view(id).draft,versionDraft.text);
      assert.deepEqual(second.client.view(id).retainedAttachments,attachments);
      second.client.draft('再次修改',null,id,true);
      await second.client.refreshSessions();
      assert.equal(second.client.view(id).draft,'再次修改');
      assert.deepEqual(second.client.view(id).retainedAttachments,[]);
      assert.deepEqual(writes,['/app/sessions/a/versions']);
    }finally{await first.client.close();await second?.client.close();}
  }
});
test('voice draft and send receipts survive lost replies without replaying the recording',async()=>{
  const sessions=[{id:'a',provider:'codex'}];
  const attachment={kind:'audio',url:'/uploads/voice-abcdefghijklmn.wav',mime:'audio/wav',size:123};
  const original={...human(1,'🎤 原始转写'),kind:'voice',meta:{api_session:'a',attachments:[attachment]}};
  const forkId=crypto.randomUUID(),target='codex-fork-'+forkId.replaceAll('-','');
  const posted=[];
  let accepted;
  function relay(path,options){
    if(path==='/app/provider/capabilities')return {contract_version:1,web_sessions:{
      provider_immutable:true,providers:{codex:{create:true,message_fork:true,message_voice_versions:true}}}};
    if(path==='/app/sessions')return {sessions,active_session:'a'};
    if(path.startsWith('/app/history?')){
      const params=new URL(path,'http://test').searchParams;
      const message=params.get('session_id')==='a'?original:accepted;
      return {messages:message&&message.id>Number(params.get('since'))?[message]:[]};
    }
    if(options.method!=='POST')return;
    posted.push(path);
    const body=JSON.parse(options.body);
    if(path==='/app/sessions/a/fork'){
      assert.deepEqual(body.voice_draft,{text_sha256:require('node:crypto').createHash('sha256').update(original.text).digest('hex'),attachments:[attachment]});
      sessions.push({id:target,provider:'codex'});
      throw Error('fork reply lost');
    }
    if(path===`/app/sessions/${target}/voice/reuse`){
      assert.deepEqual(body.attachment,attachment);
      accepted={...human(5,body.text,target),meta:{api_session:target,channel:'web',source:'relay',
        client_request_id:body.request_id,attachments:[attachment]}};
      throw Error('send reply lost');
    }
    throw Error('unexpected write');
  }
  const first=fixture(relay);
  let second,third;
  try{
    await first.client.start();first.streams.at(-1).onopen();
    first.client.draft('原会话草稿');
    await assert.rejects(first.client.forkSession(1,'branch',forkId),/fork reply lost/);
    await first.client.close();
    second=fixture(relay,first.storage.value);await second.client.start();second.streams.at(-1).onopen();
    assert.equal(second.client.view().draft,'原会话草稿');
    await second.client.select(target);
    assert.equal(second.client.view().draft,'原始转写');
    assert.deepEqual(second.client.view().retainedAttachments,[attachment]);
    second.client.draft(' ');
    await assert.rejects(second.client.send(),/voice_transcript_required/);
    second.client.draft('分支\n自定义提问');
    await assert.rejects(second.client.send(),/send reply lost/);
    await second.client.close();
    third=fixture(relay,second.storage.value);await third.client.start();third.streams.at(-1).onopen();
    assert.equal(third.client.view().outbox.phase,'unknown');
    assert.equal((await third.client.reconcileSend()).id,5);
    assert.equal(third.client.view().messages.at(-1).text,'分支\n自定义提问');
    assert.equal(third.client.view().draft,'');
    assert.deepEqual(third.client.view().retainedAttachments,[]);
    assert.deepEqual(posted,['/app/sessions/a/fork',`/app/sessions/${target}/voice/reuse`]);
  }finally{await first.client.close();await second?.client.close();await third?.client.close();}
});
test('a Codex fork cannot silently become an API session',async()=>{
  const f=fixture(path=>path==='/app/provider/capabilities'?{...caps,web_sessions:{...caps.web_sessions,providers:{...caps.web_sessions.providers,codex:{create:true,text_only:true,message_fork:true}}}}:path.endsWith('/fork')?{ok:true,created:{id:'bad',provider:'api'}}:undefined);
  try{await f.client.start();await f.client.select('b');f.streams.at(-1).onopen();await assert.rejects(f.client.forkSession(12,'branch','request-fixture'),/fork_contract_mismatch/);assert.equal(f.client.state.active,'b');}finally{await f.client.close();}
});
test('switching rooms during fork history loading cannot overwrite or send into the other room',async()=>{
  const pending=deferred(),entered=deferred(),sessions=[{id:'a',provider:'codex',title:'Source'},{id:'b',provider:'codex',title:'Other'}];
  const f=fixture(path=>{
    if(path==='/app/provider/capabilities')return {...caps,web_sessions:{...caps.web_sessions,providers:{...caps.web_sessions.providers,codex:{create:true,text_only:true,message_fork:true}}}};
    if(path==='/app/sessions')return {sessions,active_session:'a'};
    if(path.endsWith('/fork')){const created={id:'fork',provider:'codex',title:'Branch'};sessions.push(created);return {ok:true,created,draft:'branch question'};}
    if(path.includes('session_id=fork')){entered.resolve();return pending.promise;}
  });
  try{await f.client.start();f.streams.at(-1).onopen();const action=f.client.forkSession(12,'branch','request-fixture');const rejected=assert.rejects(action,/fork_selection_changed/);await entered.promise;await f.client.select('b');f.client.draft('keep this');pending.resolve({messages:[]});await rejected;
    assert.equal(f.client.state.active,'b');assert.equal(f.client.view().draft,'keep this');assert.equal(f.client.view('fork').draft,'branch question');assert.equal(f.calls.filter(c=>c.path==='/app/send').length,0);
  }finally{await f.client.close();}
});
const human=(id,text='hello',sid='a')=>({id,from:'human',kind:'user',text,ts:'2026-10-04T01:00:00Z',meta:{api_session:sid}});
const reply=(id,text,sid='a',stream='s1')=>({...human(id,text,sid),from:'ai',kind:'reply',meta:{api_session:sid,stream_id:stream}});
function deferred(){let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return {promise,resolve,reject};}
function fixture(handler=()=>undefined,cached,options={}) {
  const streams=[],calls=[],storage={value:cached,async load(){return structuredClone(this.value);},async save(value){this.value=structuredClone(value);},async clear(){this.value=null;}};
  const api={openStream(){const source={close(){this.closed=true;},addEventListener(){}};streams.push(source);return source;},async request(path,options={}){
    calls.push({path,options});const result=await handler(path,options);
    const body=result ?? (path==='/app/sessions'?{sessions:[{id:'a',provider:'api',title:'A'},{id:'b',provider:'codex',title:'B'}],active_session:'a'}:path==='/app/provider/capabilities'?caps:{messages:[]});
    return {ok:true,status:200,json:async()=>body};
  }};
  const client=create({api,storage,...options});return {client,streams,calls,storage};
}
test('SSE cannot advance history cursor; reconnect fills gaps across 500-row pages and deduplicates',async()=>{
  let ready=false;
  const f=fixture(path=>{
    if(!path.startsWith('/app/history'))return;
    const q=new URL('http://test'+path).searchParams, since=Number(q.get('since'));
    return {messages:ready?Array.from({length:502},(_,i)=>reply(i+1,'row '+(i+1),'a','s'+i)).filter(m=>m.id>since).slice(0,500):[]};
  });
  try {
    await f.client.start();ready=true;f.client.receive(reply(502,'row 502','a','s501'));
    await f.client.sync();assert.equal(f.client.view().messages.length,502);
    assert.ok(f.calls.some(c=>c.path.includes('since=500')));
    f.client.receive(reply(502,'row 502','a','s501'));assert.equal(f.client.view().messages.length,502);
    await f.client.flush();assert.equal(f.storage.value.rooms.find(([id])=>id==='a')[1].cursor,502);
  }finally{await f.client.close();}
});
test('message deletion drops a stale in-flight page, late reply echo and outdated offline cache',async()=>{
  const pending=deferred(),entered=deferred();
  const oldReply=reply(2,'已删除的回答'),question=human(1,'保留问题');
  const change={api_session:'a',revision:1,previous_revision:0,after_id:1,through_id:2,reply_key:2};
  let hold=false,deleted=false,restored;
  const f=fixture(path=>{
    if(!path.startsWith('/app/history'))return;
    if(hold){hold=false;entered.resolve();return pending.promise;}
    const since=Number(new URL('http://test'+path).searchParams.get('since'));
    return deleted?{messages:since===0?[question]:[],message_deletion:{...change,regenerate:{prompt_id:1,reply_id:2}}}:
      {messages:[question,oldReply].filter(m=>m.id>since)};
  });
  try{
    await f.client.start();f.client.draft('保留草稿');await f.client.flush();
    const oldCache=structuredClone(f.storage.value);
    hold=true;const syncing=f.client.sync();await entered.promise;
    deleted=true;f.client.receive({type:'message_deleted',...change});f.client.receive(oldReply);
    pending.resolve({messages:[reply(3,'过时页面中的后续回答')]});await syncing;
    assert.deepEqual(f.client.view().messages.map(m=>m.text),['保留问题']);
    assert.equal(f.client.view().regenerate.reply_id,2);
    assert.equal(f.client.view().draft,'保留草稿');
    restored=fixture(()=>undefined,oldCache);
    restored.storage.readJournal=()=>({version:1,active:'a',rooms:[['a',{draft:'保留草稿',messageDeletion:change}]]});
    await restored.client.start({offline:true});
    assert.equal(restored.client.view().messages.some(m=>m.id===2),false);
    assert.equal(restored.client.view().draft,'保留草稿');
  }finally{await f.client.close();await restored?.client.close();}
});
test('regenerate resends a retained Codex image-only question using its existing upload reference',async()=>{
  const attachments=[{kind:'image',mime:'image/png',url:'/uploads/att-abcdefghijklmn.png',name:'原图.png',size:73}];
  const prompt=human(5,'','b');prompt.meta.attachments=attachments;
  const branch={id:'b-fork',title:'重新生成',provider:'codex'};
  const edge={root_id:'b',version_id:branch.id,parent_id:'b',mode:'regenerate',point_key:6,prompt_key:5,message_id:6};
  const change={api_session:'b',revision:1,previous_revision:0,after_id:5,through_id:6,reply_key:6,regenerate:{prompt_id:5,reply_id:6}};
  let created=false;
  const f=fixture((path,opts)=>{
    if(path==='/app/provider/capabilities')return {...caps,web_sessions:{...caps.web_sessions,
      providers:{codex:{image_input:true,message_versions:true,generation_controls:true}}}};
    if(path==='/app/sessions')return {sessions:[{id:'b',title:'B',provider:'codex'},...(created?[branch]:[])],active_session:'b',legacy_available:false};
    if(path==='/app/conversation-versions')return {ok:true,versions:created?[edge]:[],selections:[]};
    if(path.startsWith('/app/history')){
      const query=new URL('http://test'+path).searchParams;
      if(query.get('session_id')==='b')return {messages:Number(query.get('since'))<5?[prompt]:[],message_deletion:change};
    }
    if(path.endsWith('/generation'))return {ok:true,contract_version:1,api_session:path.split('/')[3],generation:null};
    if(path.endsWith('/versions')){
      assert.equal(JSON.parse(opts.body).message_id,6);created=true;return {ok:true,created:branch,version:edge};
    }
    if(path==='/app/send'){
      const sent=JSON.parse(opts.body);
      assert.equal(sent.session_id,branch.id);assert.equal(sent.text,'');assert.deepEqual(sent.attachments,attachments);
      return {id:7};
    }
  });
  try{
    await f.client.start();f.streams.at(-1).onopen();await f.client.refreshGeneration();
    const view=f.client.view(),original=view.messages.find(m=>m.id===view.regenerate.prompt_id);
    await f.client.forkSession(view.regenerate.reply_id,'regenerate',crypto.randomUUID(),{version:true});
    f.client.draft(original.text);await f.client.send({retainedAttachments:original.meta.attachments});
    assert.equal(f.calls.filter(c=>c.path==='/app/send').length,1);
    assert.equal(f.calls.filter(c=>c.path.startsWith('/app/upload')).length,0);
  }finally{await f.client.close();}
});
test('a retained image-only draft survives uncertain delivery and a manual restore',async()=>{
  const attachments=[{kind:'image',mime:'image/png',url:'/uploads/att-abcdefghijklmn.png',size:73}];
  const original=fixture(path=>{if(path==='/app/send')throw Error('lost response');});
  let restoring,reopened;
  try{
    await original.client.start();original.streams.at(-1).onopen();
    await assert.rejects(original.client.send({retainedAttachments:attachments}),/lost response/);
    await original.client.close();
    const legacyCache=structuredClone(original.storage.value);
    delete legacyCache.rooms.find(([id])=>id==='a')[1].retainedAttachments;
    restoring=fixture(()=>undefined,legacyCache);
    await restoring.client.start({offline:true});
    assert.equal(restoring.client.view().outbox.phase,'unknown');
    restoring.client.dismissUncertain({restore:true});
    assert.deepEqual(restoring.client.view().retainedAttachments,attachments);
    assert.equal(restoring.client.view().draft,'');
    assert.equal(restoring.calls.length,0);
    await restoring.client.close();
    reopened=fixture((path,opts)=>{
      if(path!=='/app/send')return;
      const sent=JSON.parse(opts.body);
      assert.equal(sent.text,'');assert.deepEqual(sent.attachments,attachments);
      return {id:71};
    },restoring.storage.value);
    await reopened.client.start();reopened.streams.at(-1).onopen();
    assert.equal(reopened.calls.filter(c=>c.path==='/app/send').length,0);
    await reopened.client.send();
    assert.deepEqual(reopened.client.view().retainedAttachments,[]);
    assert.equal(reopened.calls.filter(c=>c.path==='/app/send').length,1);
    assert.equal(reopened.calls.filter(c=>c.path.startsWith('/app/upload')).length,0);
  }finally{await original.client.close();await restoring?.client.close();await reopened?.client.close();}
});
test('stream chunks preserve repeated characters; final replaces draft and rejects late deltas',async()=>{
  const f=fixture();try{await f.client.start();const delta={type:'reply_delta',api_session:'a',stream_id:'s1',text:'哈'};
    f.client.receive(delta);f.client.receive(delta);assert.equal(f.client.view().messages[0].text,'哈哈');
    f.client.pause();assert.equal(f.client.view().messages[0].incomplete,true);
    f.client.receive(reply(8,'哈哈，完整回复'));f.client.receive(delta);
    assert.deepEqual(f.client.view().messages.map(m=>m.text),['哈哈，完整回复']);
  }finally{await f.client.close();}
});
test('a slow previous session request cannot contaminate the newly selected session',async()=>{
  const pending=deferred();let block=false;
  const f=fixture(path=>{if(path.includes('/app/history')&&path.includes('session_id=a')&&block)return pending.promise;});
  try{await f.client.start();block=true;const old=f.client.sync('a');await f.client.select('b');pending.resolve({messages:[human(1,'A only')]});await old;
    assert.equal(f.client.state.active,'b');assert.equal(f.client.view().messages.length,0);assert.equal(f.client.view('a').messages[0].text,'A only');
  }finally{await f.client.close();}
});
test('Codex queued ACK confirms human row only; canonical SSE echo stays single',async()=>{
  const f=fixture(path=>path==='/app/send'?{ok:true,queued:true,canonical_message_id:9,provider:'codex',status:'queued'}:undefined);
  try{await f.client.start();await f.client.select('b');f.streams.at(-1).onopen();f.client.draft('真实发出');await f.client.send();
    assert.equal(f.client.view().messages.length,1);assert.equal(f.client.view().messages[0].from,'human');
    f.client.receive(human(9,'真实发出','b'));assert.equal(f.client.view().messages.length,1);
    f.client.receive(reply(10,'最终回复','b'));assert.equal(f.client.view().messages.length,2);
    const body=JSON.parse(f.calls.find(c=>c.path==='/app/send').options.body);assert.match(body.client_request_id,/^[a-f0-9-]{36}$/);assert.deepEqual({...body,client_request_id:undefined},{text:'真实发出',session_id:'b',timezone:Intl.DateTimeFormat().resolvedOptions().timeZone,client_request_id:undefined});
  }finally{await f.client.close();}
});
test('lost POST response stays uncertain and survives restart; no retry or text matching',async()=>{
  const f=fixture(path=>{if(path==='/app/send')throw new TypeError('network');});
  try{await f.client.start();f.streams.at(-1).onopen();f.client.draft('可能已经送达');await assert.rejects(f.client.send());
    f.client.receive(human(42,'可能已经送达'));await f.client.sync();await f.client.resume();await f.client.flush();
    assert.equal(f.calls.filter(c=>c.path==='/app/send').length,1);assert.equal(f.client.view().outbox.phase,'unknown');
    const next=fixture(()=>undefined,f.storage.value);try{await next.client.start();assert.equal(next.client.view().outbox.text,'可能已经送达');assert.equal(next.client.view().canSend,false);next.client.dismissUncertain({restore:true});assert.equal(next.client.view().draft,'可能已经送达');assert.equal(next.calls.filter(c=>c.path==='/app/send').length,0);}finally{await next.client.close();}
  }finally{await f.client.close();}
});
test('drafts are independent, persisted, and interrupted sends restore as uncertain',async()=>{
  const pending=deferred();const f=fixture(path=>path==='/app/send'?pending.promise:undefined);
  await f.client.start();f.streams.at(-1).onopen();f.client.draft('A draft');await f.client.select('b');f.client.draft('B draft');await f.client.select('a');
  assert.equal(f.client.view().draft,'A draft');const sending=f.client.send();await f.client.flush();const cached=structuredClone(f.storage.value);await f.client.close();pending.resolve({id:9});await sending;
  const next=fixture(()=>undefined,cached);try{await next.client.start();assert.equal(next.client.view().outbox.phase,'unknown');await next.client.select('b');assert.equal(next.client.view().draft,'B draft');}finally{await next.client.close();}
});
test('mixed history page fails closed without consuming cursor; storage failure retains memory',async()=>{
  let bad=false;const f=fixture(path=>path.startsWith('/app/history')&&bad?{messages:[human(4,'foreign','b')]}:undefined);
  try{await f.client.start();bad=true;await assert.rejects(f.client.sync(),/invalid_history/);assert.equal(f.client.view().cursor,0);assert.equal(f.client.view().messages.length,0);
    f.storage.save=async()=>{throw new Error('quota');};f.client.draft('keep');await f.client.flush();assert.equal(f.client.state.storageError,true);assert.equal(f.client.view().draft,'keep');
  }finally{await f.client.close();}
});
test('logout ignores a late history result',async()=>{
  const pending=deferred();let block=false;const f=fixture(path=>path.startsWith('/app/history')&&block?pending.promise:undefined);
  await f.client.start();block=true;const syncing=f.client.sync();await f.client.close({clear:true});pending.resolve({messages:[reply(99,'late')]});await syncing;assert.equal(f.storage.value,null);assert.equal(f.client.view().messages.length,0);
});

test('a stalled POST times out to uncertain without resubmission',async()=>{
  const f=fixture((path,options)=>path==='/app/send'?new Promise((resolve,reject)=>options.signal.addEventListener('abort',()=>reject(new DOMException('timeout','AbortError')))):undefined,undefined,{writeTimeout:10});
  try{await f.client.start();f.streams.at(-1).onopen();f.client.draft('保留超时消息');await assert.rejects(f.client.send(),{name:'AbortError'});assert.equal(f.client.view().outbox.phase,'unknown');assert.equal(f.calls.filter(c=>c.path==='/app/send').length,1);assert.equal(f.client.view().draft,'保留超时消息');}finally{await f.client.close();}
});

test('immediate reload restores latest text journal over stale IndexedDB and reports a lost attachment',async()=>{
  const f=fixture();let journal;
  f.storage.journal=value=>{journal=structuredClone(value);};
  try {
    await f.client.start();f.client.draft('旧草稿');await f.client.flush();const disk=structuredClone(f.storage.value);
    f.client.draft('刷新前最后一句',new File(['file'],'draft.png',{type:'image/png'}));
    const latest=structuredClone(journal), next=fixture(()=>undefined,disk);next.storage.readJournal=()=>latest;
    try{await next.client.start();next.streams.at(-1).onopen();assert.equal(next.client.view().draft,'刷新前最后一句');assert.equal(next.client.view().fileMissing,true);assert.equal(next.client.view().canSend,false);
      next.client.draft(next.client.view().draft,null,'a',true);assert.equal(next.client.view().canSend,true);
    }finally{await next.client.close();}
  }finally{await f.client.close();}
});

function deleteFixture({provider='api',legacy=false}={}) {
  const id=legacy?'__legacy__':'a', sessions=[{id:'a',provider,title:'A',delete_allowed:provider==='api'},{id:'b',provider:'api',title:'B',delete_allowed:true}];
  let available=legacy, allow=legacy;
  const operations=[],faults={},publicState=()=>({sessions:structuredClone(sessions),active_session:'b',legacy_available:available,legacy_delete_allowed:allow});
  const f=fixture(async(path,options)=>{
    if(path==='/app/sessions')return publicState();
    if(path.endsWith('/retire')) {
      operations.push('retire');if(faults.busy)throw new Error('web_session_delete_job_active');
      const target=sessions.find(s=>s.id===id);target.delete_allowed=true;
      return {ok:true,retired:{...target,status:'retired'}};
    }
    if(options.method==='DELETE') {
      operations.push('delete');if(faults.lost)throw new TypeError('network');
      if(faults.invalid)return {deleted:{id:'someone-else'}};
      if(legacy){available=false;allow=false;}else sessions.splice(sessions.findIndex(s=>s.id===id),1);
      return {...publicState(),deleted:{id,scope:legacy?'legacy':'session',provider:legacy?null:provider,content_deleted:true,memory_deleted:false}};
    }
  });return {...f,id,operations,faults,sessions};
}
test('deletion commits only the selected room, clears its draft and ignores stale SSE/history',async()=>{
  const f=deleteFixture();try {
    await f.client.start();f.streams.at(-1).onopen();await f.client.select('a');f.client.draft('remove A');
    await f.client.select('b');f.client.draft('keep B');f.client.receive(reply(9,'remove message','a'));
    await f.client.deleteSession('a');f.client.receive(reply(10,'late deleted reply','a'));f.client.receive({type:'reply_delta',api_session:'a',stream_id:'late',text:'late'});
    await f.client.flush();assert.equal(f.client.state.active,'b');assert.equal(f.client.view().draft,'keep B');
    assert.deepEqual(f.operations,['delete']);assert.ok(!f.storage.value.rooms.some(([id])=>id==='a'));assert.ok(!f.client.state.sessions.some(s=>s.id==='a'));
  }finally{await f.client.close();}
});
test('active Codex retirement checks authority before DELETE; busy or uncertain results preserve the room',async()=>{
  const f=deleteFixture({provider:'codex'});try {
    await f.client.start();f.streams.at(-1).onopen();f.faults.busy=true;
    await assert.rejects(f.client.deleteSession('a'),/job_active/);assert.deepEqual(f.operations,['retire']);assert.ok(f.client.state.sessions.some(s=>s.id==='a'));
    f.faults.busy=false;await f.client.deleteSession('a');assert.deepEqual(f.operations,['retire','retire','delete']);
    const retire=f.calls.findIndex(c=>c.path.endsWith('/retire')),del=f.calls.findIndex(c=>c.options.method==='DELETE');assert.ok(f.calls.slice(retire+1,del).some(c=>c.path==='/app/sessions'));
  }finally{await f.client.close();}
});
test('uncertain or malformed DELETE does not clear drafts or automatically retry',async()=>{
  for(const fault of ['lost','invalid']) {
    const f=deleteFixture();try {
      await f.client.start();f.streams.at(-1).onopen();await f.client.select('a');f.client.draft('keep until confirmed');f.faults[fault]=true;
      await assert.rejects(f.client.deleteSession('a'),error=>error.deletionUncertain===true);
      assert.equal(f.client.view().draft,'keep until confirmed');assert.ok(f.client.state.sessions.some(s=>s.id==='a'));assert.deepEqual(f.operations,['delete']);
    }finally{await f.client.close();}
  }
});
test('legacy deletion uses explicit authority and selects a surviving real session',async()=>{
  const f=deleteFixture({legacy:true});try{
    await f.client.start();f.streams.at(-1).onopen();await f.client.select(f.id);f.client.draft('legacy draft');await f.client.deleteSession(f.id);
    assert.equal(f.client.state.legacyAvailable,false);assert.equal(f.client.state.active,'b');assert.deepEqual(f.operations,['delete']);
  }finally{await f.client.close();}
});
test('deletion prevents an already-running history or session read from resurrecting a deleted room',async()=>{
  const history=deferred(),sessions=deferred();let blockHistory=false,blockSessions=false,removed=false;
  const publicState=()=>({sessions:[...(removed?[]:[{id:'a',provider:'api',delete_allowed:true}]),{id:'b',provider:'api',delete_allowed:true}],active_session:'b',legacy_available:false,legacy_delete_allowed:false});
  const f=fixture((path,options)=>{
    if(path==='/app/sessions') {if(blockSessions){blockSessions=false;return sessions.promise;}return publicState();}
    if(path.includes('session_id=a')&&blockHistory)return history.promise;
    if(options.method==='DELETE'){removed=true;return {...publicState(),deleted:{id:'a',scope:'session',provider:'api',content_deleted:true,memory_deleted:false}};}
  });
  try{
    await f.client.start();f.streams.at(-1).onopen();await f.client.select('a');const oldState=publicState();blockHistory=true;blockSessions=true;
    const oldHistory=f.client.sync('a'),oldSessions=f.client.refreshSessions();await f.client.deleteSession('a');
    history.resolve({messages:[human(10,'must stay deleted')]});sessions.resolve(oldState);await Promise.all([oldHistory,oldSessions]);await f.client.flush();
    assert.ok(!f.client.state.sessions.some(s=>s.id==='a'));assert.ok(!f.storage.value.rooms.some(([id])=>id==='a'));
  }finally{await f.client.close();}
});

test('immediate offline reload honors the deletion journal over stale IndexedDB',async()=>{
  const f=deleteFixture();let journal;
  f.storage.journal=value=>{journal=structuredClone(value);};
  try{
    await f.client.start();f.streams.at(-1).onopen();await f.client.select('a');f.client.draft('must not restore');await f.client.flush();const stale=structuredClone(f.storage.value);
    await f.client.deleteSession('a');const deletedJournal=structuredClone(journal);
    const next=fixture(path=>{if(path==='/app/sessions')throw Error('offline');},stale);next.storage.readJournal=()=>deletedJournal;
    try{await next.client.start();assert.equal(next.client.state.status,'offline');await next.client.flush();assert.ok(!next.client.state.sessions.some(s=>s.id==='a'));assert.ok(!next.storage.value.rooms.some(([id])=>id==='a'));}
    finally{await next.client.close();}
  }finally{await f.client.close();}
});

test('rename uses only title PATCH and survives stale list responses without changing selection or draft',async()=>{
 const old=deferred();let stale=false;const f=fixture((path,options)=>{if(path==='/app/sessions/a'&&options.method==='PATCH')return {sessions:[{id:'a',provider:'api',title:'新的名字'}]};if(path==='/app/sessions'&&stale)return old.promise;});
 try{await f.client.start();f.streams.at(-1).onopen();f.client.draft('保留原草稿');stale=true;const refresh=f.client.refreshSessions();await f.client.renameSession('a',' 新的名字 ');old.resolve({sessions:[{id:'a',provider:'api',title:'旧名字'}]});await refresh;
 assert.equal(f.client.view().session.title,'新的名字');assert.equal(f.client.view().draft,'保留原草稿');const patch=f.calls.find(c=>c.options.method==='PATCH');assert.deepEqual(JSON.parse(patch.options.body),{title:'新的名字'});await f.client.flush();assert.equal(f.storage.value.sessions[0].title,'新的名字');
 await assert.rejects(f.client.renameSession('a',' '),/title_invalid/);await assert.rejects(f.client.renameSession('__legacy__','title'),/session_missing/);
 }finally{await f.client.close();}
});

function versionFixture(provider='api',cached){
  const sessions=[{id:'a',title:'同一个会话',provider,delete_allowed:true},{id:'b',title:'另外一个会话',provider:'api',delete_allowed:true}],versions=[],selections={};
  const history={a:[human(1,'原问题'),reply(2,'原回答'),human(3,'后续问题'),reply(4,'后续回答')],b:[]};
  const publicState=()=>({sessions:structuredClone(sessions),active_session:'a',legacy_available:false,legacy_delete_allowed:false});
  const f=fixture((path,options)=>{
    if(path==='/app/sessions')return publicState();
    if(path==='/app/provider/capabilities')return {...caps,web_sessions:{...caps.web_sessions,providers:{api:{create:true,message_fork:true,message_versions:true},codex:{create:true,text_only:true,message_fork:true,message_versions:true}}}};
    if(path==='/app/conversation-versions')return {ok:true,versions:structuredClone(versions),selections:Object.entries(selections).map(([root_id,version_id])=>({root_id,version_id}))};
    if(path.startsWith('/app/history')){const q=new URL('http://test'+path).searchParams;return {messages:(history[q.get('session_id')]||[]).filter(m=>m.id>Number(q.get('since')))};}
    if(path.endsWith('/versions')){const created={id:'v1',title:'内部版本',provider,delete_allowed:true},version={version_id:'v1',root_id:'a',parent_id:'a',mode:'regenerate',message_id:2,point_key:2,prompt_key:1};sessions.push(created);versions.push(version);selections.a='v1';history.v1=[human(10,'原问题','v1'),reply(11,'新回答','v1')];return {ok:true,created,version};}
    if(path.endsWith('/version-selection')){const {version_id}=JSON.parse(options.body);selections.a=version_id;return {ok:true,root_id:'a',version_id};}
    if(path==='/app/conversations/a'&&options.method==='DELETE'){sessions.splice(0,sessions.length,sessions.find(s=>s.id==='b'));versions.length=0;delete selections.a;return {...publicState(),deleted_ids:['v1','a'],deleted:{id:'a',scope:'session',provider,content_deleted:true,memory_deleted:false}};}
  },cached);return {...f,sessions,versions,selections,history};
}
test('API and Codex regenerate inside a single named row; arrows recover full old history without inference',async()=>{
  for(const provider of ['api','codex']){
    const f=versionFixture(provider);try{
      await f.client.start();f.streams.at(-1).onopen();f.client.draft('原版本草稿');await f.client.forkSession(2,'regenerate','uuid',{version:true});
      assert.deepEqual(f.client.visibleSessions().map(s=>s.id),['a','b']);assert.equal(f.client.conversationOf(),'a');assert.equal(f.client.view().session.title,'同一个会话');assert.equal(f.client.activeProvider(),provider);
      assert.deepEqual(f.client.messageVersions(f.client.view().messages[1]),{choices:['a','v1'],index:1,mode:'regenerate'});
      await f.client.selectVersion('a');assert.deepEqual(f.client.view().messages.map(m=>m.text),['原问题','原回答','后续问题','后续回答']);assert.equal(f.client.view().draft,'原版本草稿');
      assert.equal(f.client.messageVersions(f.client.view().messages[1]).index,0);await f.client.selectVersion('v1');await f.client.select('b');await f.client.select('a');assert.equal(f.client.state.active,'v1');
      assert.equal(f.calls.filter(c=>c.path==='/app/send').length,0);await f.client.flush();assert.equal(f.storage.value.versionSelections.a,'v1');assert.equal(f.storage.value.versions.length,1);
    }finally{await f.client.close();}
  }
});
test('editing a follow-up to a saved rewrite keeps its arrows on the follow-up',async()=>{
  const f=versionFixture();
  try{
    const copied=human(10,'原问题','rewrite');
    Object.assign(copied.meta,{version_copy:true,version_key:1});
    const rewritten=reply(11,'局部改写','rewrite');
    Object.assign(rewritten.meta,{source:'web_rewrite',version_key:2});
    const followup=human(12,'独立的后续提问','rewrite');
    f.sessions.push({id:'rewrite',provider:'api'},{id:'edited',provider:'api'});
    f.versions.push(
      {root_id:'a',parent_id:'a',version_id:'rewrite',mode:'regenerate',message_id:2,point_key:2,prompt_key:1},
      {root_id:'a',parent_id:'rewrite',version_id:'edited',mode:'edit',message_id:12,point_key:12,prompt_key:12}
    );
    f.history.rewrite=[copied,rewritten,followup];
    f.selections.a='rewrite';
    await f.client.start();
    assert.equal(f.client.messageVersions(copied),null);
    assert.deepEqual(f.client.messageVersions(rewritten).choices,['a','rewrite']);
    assert.deepEqual(f.client.messageVersions(followup).choices,['rewrite','edited']);
  }finally{await f.client.close();}
});
test('server selection restores a message version on refresh and group deletion purges every local alternative',async()=>{
  const f=versionFixture();try{
    await f.client.start();f.streams.at(-1).onopen();await f.client.forkSession(2,'regenerate','uuid',{version:true});await f.client.flush();
    const saved=structuredClone(f.storage.value);await f.client.deleteSession('v1');assert.deepEqual(f.client.visibleSessions().map(s=>s.id),['b']);assert.equal(f.client.state.versions.length,0);assert.equal(f.calls.filter(c=>c.path==='/app/conversations/a').length,1);
    await f.client.flush();assert.ok(f.storage.value.rooms.every(([id])=>!['a','v1'].includes(id)));
    const restore=versionFixture('api',saved);restore.sessions.push({id:'v1',title:'内部版本',provider:'api'});restore.versions.push(...saved.versions);restore.selections.a='v1';restore.history.v1=[human(10,'原问题','v1'),reply(11,'新回答','v1')];
    try{await restore.client.start();assert.equal(restore.client.state.active,'v1');assert.equal(restore.client.visibleSessions().length,2);assert.equal(restore.client.view().messages[1].text,'新回答');}finally{await restore.client.close();}
  }finally{await f.client.close();}
});
test('a lost version creation response never sends or invents another visible conversation',async()=>{
  const f=fixture(path=>{
    if(path==='/app/provider/capabilities')return {...caps,web_sessions:{...caps.web_sessions,providers:{api:{create:true,message_versions:true}}}};
    if(path==='/app/conversation-versions')return {ok:true,versions:[],selections:[]};
    if(path.endsWith('/versions'))throw new TypeError('network');
  });try{await f.client.start();f.streams.at(-1).onopen();await assert.rejects(f.client.forkSession(2,'regenerate','uuid',{version:true}));assert.equal(f.client.state.active,'a');assert.equal(f.calls.filter(c=>c.path.endsWith('/versions')).length,1);assert.equal(f.calls.filter(c=>c.path==='/app/send').length,0);}finally{await f.client.close();}
});

function offlineSnapshot(){return {version:1,active:'a',sessions:[{id:'a',title:'缓存会话',provider:'api'},{id:'b',title:'缓存 Codex',provider:'codex'}],rooms:[['a',{messages:[human(1),reply(2,'已保存的回复')],cursor:2,draft:'保留草稿',loaded:true}],['b',{messages:[reply(3,'第二个会话','b')],cursor:3,loaded:true}]]};}
test('offline cold boot restores only the supplied account cache and switches cached rooms without HTTP',async()=>{
  const f=fixture(()=>undefined,offlineSnapshot());try{
    await f.client.start({offline:true});assert.equal(f.client.state.status,'offline');assert.equal(f.client.state.cacheRestored,true);assert.equal(f.client.view().canSend,false);assert.equal(f.client.view().draft,'保留草稿');
    await f.client.select('b');assert.equal(f.client.view().messages[0].text,'第二个会话');assert.equal(f.calls.length,0);assert.equal(f.streams.length,0);
    f.client.draft('离线草稿');await f.client.prepareUpdate();assert.equal(f.storage.value.rooms.find(([id])=>id==='b')[1].draft,'离线草稿');
    await f.client.resume();f.streams.at(-1).onopen();assert.equal(f.client.state.status,'online');assert.equal(f.calls.filter(c=>c.path==='/app/send').length,0);
  }finally{await f.client.close();}
});
test('offline boot with no matching saved account cannot invent cached history',async()=>{
  const f=fixture();try{await assert.rejects(f.client.start({offline:true}),/offline_cache_missing/);assert.equal(f.client.state.cacheRestored,false);assert.equal(f.calls.length,0);}finally{await f.client.close();}
  const unreachable=fixture(()=>{throw new TypeError('Failed to fetch');});
  try{await assert.rejects(unreachable.client.start(),/offline_cache_missing/);assert.equal(unreachable.client.state.cacheRestored,false);assert.equal(unreachable.client.state.status,'offline');}finally{await unreachable.client.close();}
});
test('cold offline resume groups newly synced answer versions inside their original conversation',async()=>{
  const f=versionFixture('api',offlineSnapshot());
  f.sessions.push({id:'v1',title:'内部版本',provider:'api'});
  f.versions.push({version_id:'v1',root_id:'a',parent_id:'a',mode:'regenerate',message_id:2,point_key:2,prompt_key:1});
  f.selections.a='a';
  try{
    await f.client.start({offline:true});f.client.draft('离线继续写的草稿');
    await f.client.resume();f.streams.at(-1).onopen();
    assert.equal(f.client.state.status,'online');assert.deepEqual(f.client.visibleSessions().map(s=>s.id),['a','b']);
    assert.equal(f.client.state.versions.length,1);assert.equal(f.client.view().draft,'离线继续写的草稿');
    assert.equal(f.calls.filter(c=>c.options.method).length,0);
  }finally{await f.client.close();}
});
test('network outage opens a saved account offline but a revoked credential still fails',async()=>{
  const f=fixture(()=>{throw new TypeError('network');},offlineSnapshot());try{await f.client.start();assert.equal(f.client.state.status,'offline');assert.equal(f.client.view().messages[1].text,'已保存的回复');}finally{await f.client.close();}
  const denied=fixture(()=>{const error=new Error('401');error.status=401;throw error;},offlineSnapshot());try{await assert.rejects(denied.client.start(),/401/);assert.equal(denied.client.view().canSend,false);}finally{await denied.client.close();}
});
test('app update waits for a reply and refuses to discard a draft after a storage failure',async()=>{
  const f=fixture();try{await f.client.start();f.streams.at(-1).onopen();f.client.receive({type:'reply_delta',api_session:'a',stream_id:'in-progress',text:'正在回复'});await assert.rejects(f.client.prepareUpdate(),/update_busy/);
    f.client.receive(reply(2,'完成','a','in-progress'));f.client.draft('更新前的草稿');await f.client.prepareUpdate();assert.equal(f.storage.value.rooms.find(([id])=>id==='a')[1].draft,'更新前的草稿');
    f.storage.save=async()=>{throw new Error('quota');};f.client.draft('保存失败仍保留');await assert.rejects(f.client.prepareUpdate(),/update_storage/);assert.equal(f.client.view().draft,'保存失败仍保留');
  }finally{await f.client.close();}
});

test('Codex rewrite stays on its own provider and selects the saved answer only on request',async()=>{
  const rid='c1a80b54-4d73-4d5a-8e91-6016c71d8763',id='codex-fork-'+rid.replaceAll('-','');
  const sessions=[{id:'a',provider:'codex'}],versions=[];
  const f=fixture((path,options)=>{
    if(path==='/app/sessions')return {active_session:'a',sessions:[...sessions]};
    if(path==='/app/provider/capabilities')return {...caps,web_sessions:{...caps.web_sessions,providers:{...caps.web_sessions.providers,codex:{create:true,message_versions:true,message_rewrite:true}}}};
    if(path==='/app/conversation-versions')return {ok:true,versions:[...versions],selections:[]};
    if(path.startsWith('/app/history'))return {messages:path.includes('since=0')?[reply(2,'原答','a')]:[]};
    if(path.endsWith('/rewrite/preview'))return {ok:true,request_id:rid,replacement:'  改\r\n'};
    if(path.endsWith('/rewrite/versions')){
      const version={version_id:id,root_id:'a',parent_id:'a',mode:'regenerate',message_id:2,point_key:2,prompt_key:1};
      const created={id,provider:'codex'};
      sessions.push(created);versions.push(version);
      return {ok:true,created,version};
    }
  });
  try{
    await f.client.start();f.streams.at(-1).onopen();
    const body={request_id:rid,message_id:2,start:0,end:1,source_sha256:'a'.repeat(64)};
    const replacement=await f.client.rewriteReply({...body,instructions:'更清楚'});
    assert.equal(await f.client.rewriteReply({...body,replacement},{save:true}),id);
    assert.equal(f.client.state.active,'a');
    assert.deepEqual(f.client.messageVersions(f.client.view().messages[0]).choices,['a',id]);
    assert.equal(f.calls.filter(c=>c.path==='/app/send').length,0);
  }finally{await f.client.close();}
});

for(const provider of ['api','codex']){
  test(provider+' edit pins new prompt to its branch across a stale refresh and a stale composer',async()=>{
    const requestId=crypto.randomUUID(),id=provider+'-fork-'+requestId.replaceAll('-','');
    const root={id:'a',provider},created={id,provider},text='好想你啊';
    const version={version_id:id,root_id:'a',parent_id:'a',mode:'edit',message_id:3,point_key:3,prompt_key:3};
    const prefix=[human(5,'早安',id),reply(6,'早呀',id)].map(m=>({...m,meta:{...m.meta,version_copy:true}}));
    const hold=Promise.withResolvers(),started=Promise.withResolvers();
    let stale=false;const sends=[];
    const f=fixture(async(path,opt)=>{
      if(path==='/app/provider/capabilities')return {contract_version:1,web_sessions:{provider_immutable:true,
        providers:{[provider]:{create:true,message_versions:true}}}};
      if(path==='/app/sessions'){
        if(stale){started.resolve();await hold.promise;}
        return {sessions:[root],active_session:'a'};
      }
      if(path==='/app/conversation-versions')return {ok:true,versions:[],selections:[]};
      if(path.startsWith('/app/history?')){
        const q=new URL('http://test'+path).searchParams,since=Number(q.get('since'));
        const rows=q.get('session_id')==='a'?[human(1,'早安'),reply(2,'早呀'),human(3,'原提问'),reply(4,'原回复')]:
          [...prefix,...(sends.length?[human(7,text,id),reply(8,'新回复',id)]:[])];
        return {messages:rows.filter(m=>m.id>since)};
      }
      if(path==='/app/sessions/a/versions')return {ok:true,created,version};
      if(path==='/app/send'){sends.push(JSON.parse(opt.body));return {id:7,api_session:id};}
    });
    try{
      await f.client.start();f.streams.at(-1).onopen();
      f.client.draft('原草稿');stale=true;
      const old=f.client.refreshSessions();await started.promise;
      stale=false;
      await f.client.forkSession(3,'edit',requestId,{version:true,versionDraft:{text,attachments:[]}});
      hold.resolve();await old;
      assert.equal(f.client.state.active,id);
      assert.equal(f.client.view().draft,text);
      assert.equal(f.client.view('a').draft,'原草稿');
      const edit={target:id,requestId,text};
      f.client.draft('被自动填回的原提问');
      await assert.rejects(f.client.send({edit}),/edit_target_changed/);
      assert.equal(sends.length,0);
      f.client.draft(text);
      await f.client.send({edit});
      assert.equal(sends.length,1);
      assert.deepEqual([sends[0].session_id,sends[0].text,sends[0].client_request_id],[id,text,requestId]);
      await f.client.sync();
      assert.deepEqual(f.client.view().messages.map(m=>m.text),['早安','早呀',text,'新回复']);
      assert.deepEqual(f.client.view('a').messages.map(m=>m.text),['早安','早呀','原提问','原回复']);
    }finally{hold.resolve();await f.client.close();}
  });

  test(provider+' edit cannot overwrite a non-empty version after a lost acknowledgement',async()=>{
    const requestId=crypto.randomUUID(),id=provider+'-fork-'+requestId.replaceAll('-','');
    const root={id:'a',provider},created={id,provider};
    const version={version_id:id,root_id:'a',parent_id:'a',mode:'edit',message_id:1,point_key:1,prompt_key:1};
    let createdOnServer=false;
    const f=fixture(path=>{
      if(path==='/app/provider/capabilities')return {contract_version:1,web_sessions:{provider_immutable:true,
        providers:{[provider]:{create:true,message_versions:true}}}};
      if(path==='/app/sessions')return {sessions:createdOnServer?[root,created]:[root],active_session:'a'};
      if(path==='/app/conversation-versions')return {ok:true,versions:createdOnServer?[version]:[],
        selections:createdOnServer?[{root_id:'a',version_id:id}]:[]};
      if(path.startsWith('/app/history?'))return {messages:path.includes('session_id=a&')?[human(1,'原问题')]:[human(3,'已发送',id)]};
      if(path.endsWith('/versions')){createdOnServer=true;throw Error('lost ack');}
    });
    try{
      await f.client.start();f.streams.at(-1).onopen();
      await assert.rejects(f.client.forkSession(1,'edit',requestId,{version:true,versionDraft:{text:'新改稿',attachments:[]}}),/edit_target_changed/);
      assert.equal(f.calls.filter(c=>c.path.endsWith('/versions')).length,1);
      assert.equal(f.calls.filter(c=>c.path==='/app/send').length,0);
    }finally{await f.client.close();}
  });
}

test('Pending topics exclude locked windows from ordinary and sensitive sends',async()=>{
  for(const [locked,eligible] of [['a',['b']],['b',[]]]){
    const f=fixture(path=>path==='/app/send'?{ok:true,queued:true,canonical_message_id:9,provider:'codex',status:'queued'}:undefined,
      undefined,{isSensitive:id=>id===locked});
    try{
      await f.client.start();await f.client.select('b');f.streams.at(-1).onopen();
      f.client.draft('今天怎样');await f.client.send();
      const body=JSON.parse(f.calls.find(c=>c.path==='/app/send').options.body);
      assert.deepEqual(body.pending_windows,eligible);
      await f.client.flush();assert.equal(JSON.stringify(f.storage.value).includes('pending_windows'),false);
    }finally{await f.client.close();}
  }
});

test('shared pages only enumerate committed ordinary messages and skip sensitive rooms during sync',async()=>{
  let hide=true;
  const f=fixture(path=>{
    if(!path.startsWith('/app/history'))return;
    const sid=new URL(path,'https://fixture.test').searchParams.get('session_id');
    if(sid==='b')return {messages:[human(11,'protected','b')]};
    const hidden=(id,flag)=>({...human(id,'excluded'),meta:{api_session:'a',[flag]:true}});
    return {messages:[human(1,'first'),reply(2,'second'),hidden(3,'whisper'),hidden(4,'private'),
      hidden(5,'web_deleted'),hidden(6,'incomplete'),{...reply(7,'trace'),kind:'thinking'}]};
  },undefined,{isSensitive:id=>hide&&id==='b'});
  try{
    await f.client.start();f.streams[0].onopen();f.client.draft('unsent');
    const list=()=>[...f.client.sharedHistory()].map(r=>r.message.id).sort((a,b)=>a-b);
    assert.deepEqual(list(),[1,2]);
    const progress=await f.client.prepareSearch({selectedOnly:true});assert.equal(progress.total,1);
    assert.equal(f.client.view().draft,'unsent');assert.equal(f.client.state.active,'a');
    hide=false;await f.client.prepareSearch({selectedOnly:true});
    assert.deepEqual(list(),[1,2,11]);
    hide=true;assert.deepEqual(list(),[1,2]);
    f.client.pause();
    const before=f.calls.length;
    assert.equal((await f.client.prepareSearch({selectedOnly:true})).offline,true);
    assert.deepEqual(list(),[1,2]);assert.equal(f.calls.length,before);
  }finally{await f.client.close();}
  assert.equal([...f.client.sharedHistory()].length,0);
});

const rhythm={rev:1,burst:true,split:false,hesitation:false};
test('chat bursts flush only submitted lines on pause, keep later typing and reconcile one receipt',async()=>{
  let incoming,resolve;
  const queued=new Promise(done=>{resolve=done;});
  const f=fixture((path,opts)=>{
    if(path.startsWith('/app/history'))return {messages:[],chat_rhythm:rhythm};
    if(path==='/app/send'){incoming=JSON.parse(opts.body);assert.equal(opts.keepalive,true);return queued;}
  });
  const c=f.client;
  f.storage.journal=v=>{f.storage.receipt=structuredClone(v);};
  try{
    await c.start();f.streams.at(-1).onopen();
    c.draft('第一条');assert.equal(c.collectBurst(),true);
    assert.equal(c.view().draft,'');assert.equal(c.view().canSend,true);
    c.draft('第二条');assert.equal(c.collectBurst(),true);
    c.draft('第二条');assert.equal(incoming,undefined);
    c.pause();c.pause();
    assert.equal(incoming.text,'第一条|||第二条');
    assert.equal(incoming.chat_batch,true);
    assert.equal(f.storage.receipt.rooms[0][1].outbox.request_id,incoming.client_request_id);
    assert.equal(f.calls.filter(q=>q.path==='/app/send').length,1);
    resolve({id:19});await new Promise(r=>setTimeout(r,15));
    assert.equal(c.view().draft,'第二条');
    assert.equal(c.view().messages[0].meta.chat_batch,true);
    assert.equal(c.view().messages.length,1);
    assert.equal(c.view().outbox,null);
  }finally{resolve({id:19});await c.close();}
});
test('chat bursts respect per-window opt-ins and never replay a restored buffer',async()=>{
  const f=fixture();let restored;
  const c=f.client;
  try{
    await c.start();f.streams.at(-1).onopen();c.draft('普通话语');
    assert.equal(c.collectBurst(),false);
    c.rememberRhythm('a',rhythm);
    for(const literal of ['x|||y','[sticker:12345678]','/command','```js\na\n```']){
      c.draft(literal);assert.equal(c.collectBurst(),false);
    }
    c.draft('已提交');assert.equal(c.collectBurst(),true);
    c.draft('未发送');await c.flush();const cache=structuredClone(f.storage.value);
    await c.select('b');
    assert.equal(f.calls.filter(q=>q.path==='/app/send').length,1);
    c.draft('另一窗');assert.equal(c.collectBurst(),false);
    restored=fixture(undefined,cache);await restored.client.start();
    assert.equal(restored.client.view().outbox.phase,'failed');
    assert.equal(restored.client.view().draft,'未发送');
    assert.equal(restored.calls.filter(q=>q.path==='/app/send').length,0);
    restored.client.dismissUncertain({restore:true});
    assert.equal(restored.client.view().draft,'已提交');
  }finally{await c.close();await restored?.client.close();}
});
test('a burst waits for a draft but its first submission has a fixed twenty second deadline',async t=>{
  let time=100000;
  const f=fixture(path=>path==='/app/send'?{id:11}:undefined,undefined,{now:()=>time});
  const c=f.client;
  try{
    await c.start();f.streams.at(-1).onopen();c.rememberRhythm('a',rhythm);
    const realTimer=global.setTimeout;
    let tick;
    t.mock.method(global,'setTimeout',(fn,ms,...args)=>{
      if(ms===2500)tick=fn;
      return realTimer(fn,ms,...args);
    });
    c.draft('已发送');assert.equal(c.collectBurst(),true);c.draft('还没有发送');
    for(let i=1;i<=8;i++){
      assert.equal(c.view().collecting,true);
      time+=2500;const cb=tick;tick=null;cb();
    }
    await new Promise(r=>setImmediate(r));
    const writes=f.calls.filter(q=>q.path==='/app/send');
    assert.equal(writes.length,1);assert.equal(JSON.parse(writes[0].options.body).text,'已发送');
    assert.equal(c.view().draft,'还没有发送');
  }finally{await c.close();}
});

test('edit clock ignores restored text, idle gaps, background and different owners',()=>{
  let elapsed=0;
  const t=require('./chat-client.js').createEditTimer(()=>elapsed,()=>elapsed);
  t.input(undefined,false,true);
  t.input('a#1',false,false);
  assert.equal(t.sample('a#1'),undefined);
  t.input('a#1',false,true);elapsed=400;t.input('a#1',false,false);
  elapsed+=8000;t.input('a#1',false,false);
  t.pause();elapsed+=1200;t.input('a#1',false,false);
  elapsed+=900;t.input('a#1',false,false);elapsed+=2500;
  assert.deepEqual(t.sample('a#1'),{draft_wall_ms:13000,active_typing_ms:1300});
  for(const key of ['a#2','b#1',undefined])assert.equal(t.sample(key),undefined);
  t.input('a#1',true,false);assert.equal(t.sample('a#1'),undefined);
  t.input('a#1',false,true);elapsed+=86400001;assert.equal(t.sample('a#1'),undefined);
  t.reset();assert.equal(t.sample('a#1'),undefined);
});

test('only submitted durations are aggregated under a current opt-in, outside the journal',async()=>{
  const sends=[],time_sense={rev:2,editing:true,life:true,activities:[{what:'transient'}]};
  const f=fixture((path,opts)=>{
    if(path.startsWith('/app/history'))return {messages:[],chat_rhythm:rhythm,time_sense};
    if(path==='/app/send'){sends.push(JSON.parse(opts.body));return {id:18+sends.length};}
  });
  const c=f.client;
  f.storage.journal=v=>{f.storage.receipt=structuredClone(v);};
  try{
    await c.start();f.streams.at(-1).onopen();
    assert.equal(c.view().timeSense.activities,undefined);
    for(const text of ['one','two']){
      c.draft(text);
      assert.equal(c.collectBurst({draft_wall_ms:4800,active_typing_ms:3000,unknown:'drop'}),true);
    }
    c.draft('private');
    assert.equal(sends.length,0);
    assert.doesNotMatch(JSON.stringify(f.storage.receipt),/active_typing|draft_wall_ms|transient/);
    await c.flushBurst(c.state.active);
    assert.deepEqual(sends[0].time_sense,{rev:2,parts:2,draft_wall_ms:9600,active_typing_ms:6000});
    assert.doesNotMatch(JSON.stringify(sends),/private|unknown/);
    c.draft('three');c.collectBurst({draft_wall_ms:1200,active_typing_ms:111});
    c.rememberRhythm(c.state.active,null,{time_sense:{rev:3,editing:false,life:false}});
    await c.flushBurst(c.state.active);
    assert.equal(sends[1].time_sense,undefined);
  }finally{await c.close();}
});
