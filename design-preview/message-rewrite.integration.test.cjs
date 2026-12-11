const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createHash,randomUUID}=require('node:crypto');
const {once}=require('node:events');
const http=require('node:http');
const path=require('node:path');
const {spawn}=require('node:child_process');
const readline=require('node:readline');
const {setTimeout:delay}=require('node:timers/promises');
const {create}=require('./chat-client.js');
const {selectionParts}=require('./message-rewrite.js');

test('public relay handles rewrite, image versions, steering and branch-local message deletion',{timeout:60000},async t=>{
  const backend=process.env.GUITING_BACKEND_ROOT;
  assert.ok(backend,'set GUITING_BACKEND_ROOT');
  const source='前缀🙂\r\n原文\r\n后缀', replacement='    pass\r\n\t';
  const previews=[],steeredInputs=[],deletionInputs=[],imageInputs=[];
  let firstConnectionClosed=false;
  const upstream=http.createServer(async(req,res)=>{
    const chunks=[];
    for await(const chunk of req)chunks.push(chunk);
    const body=JSON.parse(Buffer.concat(chunks).toString());
    if(body.stream){
      const latest=body.messages.at(-1).content;
      if(Array.isArray(latest))imageInputs.push(body.messages);
      if(typeof latest==='string'&&latest.startsWith('删除验收'))deletionInputs.push(body.messages);
      res.writeHead(200,{'Content-Type':'text/event-stream'});
      if(latest==='解释这段代码'){
        steeredInputs.push(body.messages);
        res.on('close',()=>{firstConnectionClosed=true;});
        res.write('data: '+JSON.stringify({choices:[{delta:{content:'原先的半段'},finish_reason:null}]})+'\n\n');
        return;
      }
      const corrected=typeof latest==='string'&&latest.endsWith('先给结论');
      if(corrected)steeredInputs.push(body.messages);
      const delta={choices:[{delta:{content:corrected?'结论在这里。':source},finish_reason:null}]};
      res.end('data: '+JSON.stringify(delta)+'\n\ndata: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n');
      return;
    }
    previews.push(JSON.parse(body.messages.at(-1).content));
    const choice={message:{content:replacement},finish_reason:previews.length===1?'length':'stop'};
    res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify({choices:[choice]}));
  });
  upstream.listen(0,'127.0.0.1');
  await once(upstream,'listening');
  t.after(()=>new Promise(resolve=>upstream.close(resolve)));
  const origin='http://127.0.0.1:'+upstream.address().port;
  const proc=spawn(process.env.TEST_PYTHON||'python3',[path.join(__dirname,'../tests/real-backend-preview.py'),backend,origin,origin+'/v1']);
  const exited=once(proc,'exit');
  let stderr='';
  proc.stderr.on('data',chunk=>{stderr=(stderr+chunk).slice(-4000);});
  t.after(async()=>{if(proc.exitCode===null&&proc.signalCode===null)proc.kill('SIGTERM');await exited;});
  const lines=readline.createInterface({input:proc.stdout});
  const {relay}=await Promise.race([once(lines,'line').then(([line])=>JSON.parse(line)),exited.then(()=>{throw Error(stderr||'backend exited');})]);
  let stream;
  const client=create({api:{
    request:(url,opts)=>fetch(relay+url,{...opts,headers:{...opts.headers,Authorization:'Bearer integration-relay-secret'}}),
    openStream:()=>stream={close(){},addEventListener(){}}
  }});
  t.after(()=>client.close());
  await client.start();
  stream.onopen();

  async function waitForReply(receipt){
    const sid=client.state.active;
    assert.ok(receipt.id);
    for(let i=0;i<100;i++){
      const status=await client.request('/app/sessions/'+sid+'/generation');
      if(status.generation?.canonical_message_id===receipt.id&&status.generation.terminal){
        assert.equal(status.generation.status,'completed');
        await client.sync();
        await client.refreshGeneration(sid);
        return receipt.id;
      }
      await delay(50);
    }
    assert.fail('timed out waiting for the isolated generation');
  }
  function sendAndSync(text){
    return client.request('/app/send',{session_id:client.state.active,text}).then(waitForReply);
  }

  const root=await client.createSession('api');
  await sendAndSync('原问题');
  const reply=client.view().messages.find(m=>m.from==='ai');
  assert.equal(reply.text,source);
  const start=source.replaceAll('\r\n','\n').indexOf('原文');
  const parts=selectionParts(source,start,start+2);
  const range={message_id:reply.id,source_sha256:createHash('sha256').update(source).digest('hex'),
    start:parts.before.length,end:parts.before.length+parts.selected.length};
  const generate=()=>client.rewriteReply({...range,request_id:randomUUID(),instructions:'保留缩进'});
  await assert.rejects(generate(),/rewrite_output_incomplete/);
  const generated=await generate();
  assert.equal(generated,replacement);
  assert.deepEqual(previews,Array(2).fill({editing_request:'保留缩进',selected_passage:'原文'}));
  const version=await client.rewriteReply({...range,request_id:randomUUID(),replacement:generated},{save:true});
  assert.equal(client.state.active,root.id);
  await client.selectVersion(version);
  assert.equal(client.view().messages.at(-1).text,parts.before+replacement+parts.after);
  const followup=await sendAndSync('独立的后续问题');
  const edited=await client.forkSession(followup,'edit',randomUUID(),{version:true});
  await client.selectVersion(version);
  const messages=client.view().messages;
  assert.equal(client.messageVersions(messages[0]),null);
  assert.deepEqual(client.messageVersions(messages.find(m=>m.id===followup)).choices,[version,edited.id]);
  await client.selectVersion(root.id);
  assert.deepEqual(client.view().messages.map(m=>m.text),['原问题',source]);

  const correctedRoom=await client.createSession('api');
  client.draft('下一条普通草稿');
  const prompt=await client.request('/app/send',{session_id:correctedRoom.id,text:'解释这段代码'});
  for(let i=0;i<100;i++){
    await client.refreshGeneration(correctedRoom.id);
    if(client.view().canSteer&&client.view().messages.some(m=>m.streaming&&m.text==='原先的半段'))break;
    await delay(50);
  }
  assert.equal(client.view().canSteer,true);
  const generation=client.view().generation;
  const rid=randomUUID(),instruction='先给结论';
  await assert.rejects(client.steerGeneration(correctedRoom.id,generation.id,rid,instruction,0,{confirm:true}),
    /generation_steer_not_received/);
  assert.equal(steeredInputs.length,1);
  const accepted=await client.steerGeneration(correctedRoom.id,generation.id,rid,instruction,generation.steer_revision);
  assert.equal(accepted.state,'acknowledged');
  for(let i=0;i<100&&!client.view().generation.terminal;i++){
    await delay(50);await client.refreshGeneration(correctedRoom.id);
  }
  await client.sync();
  assert.equal(client.view().generation.canonical_message_id,prompt.id);
  assert.equal(client.view().generation.status,'completed');
  assert.equal(client.view().generation.upstream_result_unknown,true);
  assert.equal(client.view().draft,'下一条普通草稿');
  assert.deepEqual(client.view().messages.map(m=>m.text),['解释这段代码','结论在这里。']);
  assert.deepEqual(await client.steerGeneration(correctedRoom.id,generation.id,rid,instruction,0,{confirm:true}),accepted);
  assert.equal(firstConnectionClosed,true);
  assert.equal(steeredInputs.length,2);
  assert.deepEqual(steeredInputs[1].slice(0,-1),steeredInputs[0]);
  assert.match(steeredInputs[1].at(-1).content,/先给结论$/);

  const deletionRoom=await client.createSession('api');
  const firstPrompt=await sendAndSync('删除验收 · 保留问题');
  const firstReply=client.view().messages.at(-1);
  client.draft('尚未发送的草稿');
  const tail=await client.messageDeletePlan(firstReply.id);
  assert.equal(tail.following,0);
  await client.deleteMessage(tail,randomUUID());
  assert.deepEqual(client.view().messages.map(m=>m.id),[firstPrompt]);
  assert.deepEqual(client.view().regenerate,{prompt_id:firstPrompt,reply_id:firstReply.id});
  assert.equal(client.view().draft,'尚未发送的草稿');
  assert.equal((await client.refreshGeneration()).generation,null);
  client.receive(firstReply);
  assert.deepEqual(client.view().messages.map(m=>m.id),[firstPrompt]);

  const regenerated=await client.forkSession(firstReply.id,'regenerate',randomUUID(),{version:true});
  const newPrompt=await sendAndSync('删除验收 · 保留问题');
  assert.notEqual(newPrompt,firstPrompt);
  assert.equal(deletionInputs.at(-1).some(m=>m.role==='assistant'&&m.content===firstReply.text),false);
  await client.selectVersion(deletionRoom.id);
  const nextPrompt=await sendAndSync('删除验收 · 在保留问题后接着问');
  assert.equal(deletionInputs.at(-1).some(m=>m.role==='assistant'&&m.content===firstReply.text),false);
  assert.equal(deletionInputs.at(-1).some(m=>m.role==='user'&&m.content==='删除验收 · 保留问题'),true);
  const middle=await client.messageDeletePlan(firstPrompt);
  assert.equal(middle.following,2);
  assert.ok(nextPrompt>firstReply.id);
  await client.deleteMessage(middle,randomUUID());
  assert.deepEqual(client.view().messages,[]);
  await client.selectVersion(regenerated.id);
  assert.deepEqual(client.view().messages.map(m=>m.text),['删除验收 · 保留问题',source]);

  const imageRoom=await client.createSession('api');
  await client.refreshGeneration(imageRoom.id);
  assert.equal(client.state.capabilities.web_sessions.providers.api.message_image_versions,true);
  const images=[
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGOwr7sOAAKUAZVrOwxfAAAAAElFTkSuQmCC',
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGOoOmwIAAMpAW+LLJlRAAAAAElFTkSuQmCC'
  ];
  const attachments=[];
  for(const [index,data] of images.entries()){
    const upload=await fetch(`${relay}/app/upload?name=fixture-${index}.png`,{
      method:'POST',headers:{Authorization:'Bearer integration-relay-secret','Content-Type':'image/png'},body:Buffer.from(data,'base64')
    });
    assert.equal(upload.ok,true);
    attachments.push(await upload.json());
  }
  const originalCaption='原图说明';
  client.draft(originalCaption);
  const imagePromptId=await waitForReply(await client.send({retainedAttachments:attachments}));
  const imageReplyId=client.view().messages.at(-1).id;
  await sendAndSync('原版本后文');
  const originalRows=client.view().messages;
  const expectedImages=images.map(data=>({type:'image_url',image_url:{url:`data:image/png;base64,${data}`}}));

  for(const [mode,point,caption] of [['edit',imagePromptId,''],['regenerate',imageReplyId,originalCaption]]){
    const before=imageInputs.length;
    const target=await client.forkSession(point,mode,randomUUID(),{version:true});
    assert.equal(imageInputs.length,before);
    assert.deepEqual(client.view().messages,[]);
    client.draft(caption);
    const sentId=await waitForReply(await client.send({retainedAttachments:attachments}));
    assert.equal(imageInputs.length,before+1);
    assert.deepEqual(imageInputs.at(-1).at(-1).content,[...(caption?[{type:'text',text:caption}]:[]),...expectedImages]);
    assert.equal(imageInputs.at(-1).some(row=>row.role==='assistant'||row.content==='原版本后文'),false);
    assert.deepEqual(client.view(target.id).messages.find(m=>m.id===sentId).meta.attachments,attachments);
    await client.selectVersion(imageRoom.id);
    assert.deepEqual(client.view().messages,originalRows);
  }
});
