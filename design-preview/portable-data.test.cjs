const {test}=require('node:test');
const assert=require('node:assert/strict');
const {collect,encode,labels}=require('./portable-data');
const all=Object.keys(labels);
const wid='a'.repeat(32);
const sessions=['main','v2','branch','secret','copy','locked-child'].map(id=>({id,title:'名称'+id,provider:'api',token:'NO-PEEK'}));
const versions=[
  {root_id:'main',version_id:'v2',mode:'edit',parent_id:'main',message_id:4},
  {root_id:'secret',version_id:'copy',mode:'regenerate',parent_id:'secret',message_id:5}
];
const source=(sessionId='main')=>({sessionId,conversationId:sessionId,messageId:1,textHash:'abc',token:'NO-PEEK'});
function fixture(){
  const paths=[];
  const api={
    paths,check(){},hasSensitive:true,sensitive:sid=>sid==='secret',validFavorite:()=>true,
    favorites:async()=>[{text:'摘录',source:source(),password:'NO-PEEK'},{text:'NO-PEEK',source:source('copy')}],
    settings:async()=>({theme:'clean',fontSize:16,token:'NO-PEEK',pin:'NO-PEEK'}),
    read:async path=>{
      paths.push(path);const u=new URL(path,'http://fixture'),q=u.searchParams;
      switch(u.pathname){
        case '/app/sessions':return {sessions,legacy_available:false};
        case '/app/conversation-versions':return {ok:true,versions,selections:[{root_id:'main',version_id:'v2'}]};
        case '/app/history':{
          const sid=q.get('session_id');
          return {messages:[
            {id:1,kind:'reply',from:'ai',text:'花开了 '+sid,meta:{api_session:sid,trace:'NO-PEEK',attachments:[
              {kind:'image',url:'/uploads/pic.jpg?token=NO-PEEK',mime:'image/jpeg',name:'前院.jpg',secret:'NO-PEEK'}]}},
            ...[{kind:'thinking'},{whisper:true},{private:true},{web_deleted:{}}].map((v,i)=>({
              id:i+2,kind:v.kind||'user',from:'human',text:'NO-PEEK',meta:{api_session:sid,...v}}))]};
        }
        case '/app/portability/memories':return {contract_version:1,through:5,next:0,items:[
          {scope_type:'global_user',source_sessions:['main'],content:'喝茶',fingerprint:'NO-PEEK'},
          {scope_type:'session',source_sessions:['secret'],scope_ref:'secret',content:'私密的记忆'}]};
        case '/app/au':return {books:[{id:wid,rev:5,total:2}]};
        case '/app/au/'+wid:return {id:wid,rev:5,n:q.has('n')?1:2,title:'山海',fields:{bond:'友人',key:'NO-PEEK'},
          text:q.has('n')?'第一版':'新版',versions:[{n:1},{n:2,parent:1}],exports:[{token:'NO-PEEK'}]};
        case '/app/nest':{
          const tab=q.get('tab');
          if(tab==='media')return {items:[{id:'pic',filename:'画.jpg',url:'NO-PEEK',size:393}],next:''};
          if(tab==='timeline'&&!q.has('before'))return {items:[{id:'hidden',source:source('locked-child'),text:'NO-PEEK'}],next:'2026-01-01:1'};
          return {items:[{id:tab,text:'正文 '+tab,url:'NO-PEEK',source:source()}],next:''};
        }
        default:if(path.endsWith('/branch-map'))return {api_session:path.split('/')[3],provider:'api',partial:false,
          nodes:sessions.map(s=>({id:s.id,title:s.title,kind:'branch',root_id:s.id,parent_id:s.id==='locked-child'?'secret':null}))};
        throw Error('unexpected');
      }
    }
  };
  return api;
}
test('all nine sections, versions, AU history, local and shared favorites with no credential metadata',async()=>{
  const env=fixture(),a=await collect({keys:all},env),d=a.data;
  assert.deepEqual(a.issues,[]);assert.equal(a.keys.length,9);
  assert.deepEqual(d.chats.map(c=>c.id),['main','branch']);
  assert.equal(d.versions[0].selected,true);assert.equal(d.versions[0].messages[0].text,'花开了 v2');
  assert.equal(d.branches.length,3);assert.equal(d.memories.length,1);
  assert.deepEqual(d.worlds[0].versions.map(v=>v.text),['第一版','新版']);
  assert.equal(d.attachments.length,4);assert.equal(d.attachments[0].path,'/uploads/pic.jpg');
  assert.equal(d.favorites.length,2);assert.equal(d.timeline.length,1);
  assert.deepEqual(d.settings,[{theme:'clean',fontSize:16}]);
  assert.doesNotMatch(JSON.stringify(a),/NO-PEEK|secret|locked-child|私密的记忆|名称copy/);
  assert.ok(!env.paths.some(p=>p.includes('session_id=secret')||p.includes('session_id=copy')||p.includes('session_id=locked-child')));
});
test('explicit sensitive inclusion does not reintroduce private turns or deleted messages',async()=>{
  const a=await collect({keys:['chats','versions','memories'],includeSensitive:true},fixture());
  assert.equal(a.counts.chats,4);assert.equal(a.counts.versions,2);assert.equal(a.counts.memories,2);
  assert.doesNotMatch(JSON.stringify(a),/NO-PEEK/);
});
test('appearance export keeps separate chat visibility without local files',async()=>{
  const s=fixture(),prefs={theme:'clean',avatars:true,humanAvatar:false,aiAvatar:true};
  s.settings=async()=>({...prefs,assets:{human:'NO-PEEK'},wallpaper:'NO-PEEK'});
  const a=await collect({keys:['settings']},s);
  assert.deepEqual(a.data.settings,[prefs]);
  const md=await encode(a,'md').text();
  assert.match(md,/显示我的聊天头像/);assert.match(md,/显示晏川的聊天头像/);assert.doesNotMatch(md,/NO-PEEK/);
});
test('a settings-only file never queries accounts, chat or server data',async()=>{
  const s=fixture(),a=await collect({keys:['settings']},s);
  assert.deepEqual(s.paths,[]);assert.deepEqual(Object.keys(a.data),['settings']);
});
test('history uses the last verified cursor, preserves order, and drops a mixed or changed page',async()=>{
  for(const mode of ['ok','foreign','deletion','stalled']){
    const s=fixture(),base=s.read;s.hasSensitive=false;s.sensitive=()=>false;
    s.read=async p=>{
      if(p==='/app/sessions')return {sessions:[sessions[0]],legacy_available:false};
      if(p==='/app/conversation-versions')return {versions:[],selections:[]};
      if(!p.startsWith('/app/history'))return base(p);
      const next=p.includes('since=500');
      return {messages:Array.from({length:next?1:500},(_,i)=>({
        id:next?(mode==='stalled'?500:501):i+1,text:'正文',from:'ai',meta:{api_session:next&&mode==='foreign'?'b':'main'}})),
        ...(next&&mode==='deletion'?{message_deletion:{revision:2,api_session:'main'}}:{})};
    };
    const a=await collect({keys:['chats']},s);
    if(mode==='ok')assert.equal(a.data.chats[0].messages.at(-1).id,501);
    else {assert.equal(a.counts.chats,0);assert.ok(a.issues.length);}
  }
});
test('read failures cannot masquerade as an empty complete backup',async()=>{
  const s=fixture();s.read=async()=>{throw Error('NO-PEEK');};
  const a=await collect({keys:all},s);assert.ok(a.issues.length>=8);
  assert.deepEqual(a.data.chats,[]);assert.doesNotMatch(JSON.stringify(a),/NO-PEEK/);
});
test('cancellation and revoked authentication stop the entire export',async()=>{
  for(const reason of ['cancelled','unauthorized','account_changed']){
    const s=fixture();s.read=async()=>{throw Error(reason);};
    await assert.rejects(collect({keys:all},s),new RegExp(reason));
  }
});
test('repeated cursors never create an infinite export',async()=>{
  const s=fixture();s.hasSensitive=false;let calls=0;
  s.read=async()=>{calls++;return {items:[],next:'same'};};
  const a=await collect({keys:['timeline']},s);assert.equal(calls,2);assert.equal(a.issues.length,1);
});
test('real ZIP central directory, JSON round-trip and literal Markdown',async()=>{
  const a=await collect({keys:all},fixture());
  a.data.chats[0].messages[0].text='![remote](https://example.invalid)\n<script>测试</script>';
  a.data.chats[0].messages.push({id:99,from:'human',text:'AI 和阿晏是原文'});
  const bytes=Buffer.from(await encode(a,'zip').arrayBuffer());
  assert.equal(bytes.readUInt32LE(0),0x04034b50);assert.equal(bytes.readUInt32LE(bytes.length-22),0x06054b50);
  assert.equal(bytes.readUInt16LE(bytes.length-12),11);
  assert.ok(bytes.includes(Buffer.from('reading/worlds.md')));
  assert.deepEqual(JSON.parse(await encode(a,'json').text()),a);
  const md=await encode(a,'md').text();
  assert.match(md,/\*\*晏川\*\*　.*#1\n/);
  assert.match(md,/\*\*我\*\*　.*#99\n\s+AI 和阿晏是原文/);
  assert.match(md,/\n    !\[remote\]/);assert.match(md,/\n    <script>测试/);assert.match(md,/第一版/);
});

test('exporting favorites alone keeps the AU edition reference without reading its body',async()=>{
  const home=require('./home-data.js'),env=fixture();
  const ref=await home.bookmark({id:wid,n:1,title:'夜航',versions:[{n:1,title:'灯塔'}],text:'不该出现的正文'},
    {sessionId:'au-room',conversationId:'au-root'});
  env.favorites=async()=>[ref];env.validFavorite=home.isFavorite;
  const result=await collect({keys:['favorites']},env);
  assert.equal(result.issues.length,0);
  const row=result.data.favorites.find(r=>r.type==='au');
  assert.deepEqual(row.source,ref.source);
  assert.equal(env.paths.some(path=>path.startsWith('/app/au')),false);
  const md=await encode(result,'md').text();
  assert.match(md,/夜航.*V1.*灯塔/);
  assert.doesNotMatch(JSON.stringify(result)+md,/不该出现的正文/);
  for(const id of ['au-room','au-root']){
    env.sensitive=sid=>sid===id;
    assert.ok(!(await collect({keys:['favorites']},env)).data.favorites.some(r=>r.type==='au'));
  }
});
