const {test}=require("node:test");
const assert=require("node:assert/strict");
const {create}=require("./api-client.js");

test("worker never intercepts token-bearing streams or attachments with a page-injected base",()=>{
  const handlers={};
  const self={GUITING_CONFIG:{apiBase:"https://production.test/relay"},location:{href:"https://preview.test/sw.js"},addEventListener:(name,fn)=>{handlers[name]=fn;}};
  require("node:vm").runInNewContext(require("node:fs").readFileSync(require("node:path").join(__dirname,"sw.js"),"utf8"),{self,URL,location:{origin:"https://preview.test"},importScripts:()=>{}});
  for(const url of ["https://preview.test/custom/app/stream?token=test", "https://preview.test/custom/uploads/x?token=test"]){
    let intercepted=false;
    handlers.fetch({request:{url,method:"GET",headers:new Headers()},respondWith:()=>{intercepted=true;}});
    assert.equal(intercepted,false);
  }
});

test("HTTP shares base, fresh bearer token, upload body and abort signal",async()=>{
  const calls=[];let token="first";
  const client=create({apiBase:"http://localhost:3011",getToken:()=>token,fetchImpl:async(...args)=>{calls.push(args);return {status:200};}});
  const blob=new Blob(["file"]);const controller=new AbortController();
  await client.request("/app/upload?name=x",{method:"POST",body:blob,headers:new Headers({"Content-Type":"image/png","Authorization":"Bearer stale"}),signal:controller.signal});
  token="second";await client.request("/app/sessions");
  assert.equal(calls[0][0],"http://localhost:3011/app/upload?name=x");
  assert.equal(calls[0][1].headers.authorization,"Bearer first");
  assert.equal(calls[0][1].headers["content-type"],"image/png");
  assert.strictEqual(calls[0][1].body,blob);assert.strictEqual(calls[0][1].signal,controller.signal);
  assert.equal(calls[1][1].headers.authorization,"Bearer second");
  assert.equal(calls[0][1].redirect,"error");assert.equal(calls[0][1].credentials,"omit");
});

test("401 is handled once, transient/busy errors stay available, writes never retry",async()=>{
  let status=401,hits=0,expired=0;
  const client=create({apiBase:"https://relay.test/relay",getToken:()=>"key",onUnauthorized:()=>expired++,fetchImpl:async()=>{hits++;return {status};}});
  await assert.rejects(client.request("/app/send",{method:"POST"}),/401/);
  assert.equal(expired,1);assert.equal(hits,1);
  status=409;assert.equal((await client.request("/app/send",{method:"POST"})).status,409);assert.equal(hits,2);
});

test("SSE and attachments follow a custom prefix and never send bearer to external URLs",()=>{
  let streamUrl;
  const client=create({apiBase:"https://dev.test/gateway",getToken:()=>"key & one",eventSourceFactory:url=>{streamUrl=url;return "stream";}});
  assert.equal(client.openStream(),"stream");
  assert.equal(new URL(streamUrl).pathname,"/gateway/app/stream");
  assert.equal(new URL(streamUrl).searchParams.get("token"),"key & one");
  for(const input of ["/uploads/x?d=1#v","/relay/uploads/x?d=1#v","/gateway/uploads/x?d=1#v"]){
    const url=new URL(client.attachmentUrl(input));assert.equal(url.pathname,"/gateway/uploads/x");
    assert.equal(url.searchParams.get("d"),"1");assert.equal(url.hash,"#v");assert.equal(url.searchParams.getAll("token").length,1);
  }
  assert.equal(client.attachmentUrl("https://cdn.test/a"),"https://cdn.test/a");
  assert.equal(client.attachmentUrl("javascript:alert(1)"),"");
  assert.equal(client.attachmentUrl("blob:fixture"),"blob:fixture");
  for(const path of ["https://other.test", "//other.test", "/../outside", "/%2e%2e/outside", "/\\other.test"]){assert.throws(()=>client.url(path),/invalid_api_path/);}
  for(const apiBase of ["https://user:pass@relay.test", "http://remote.test", "https://relay.test?token=x"]){assert.throws(()=>create({apiBase,getToken:()=>""}),/invalid_api_base/);}
});

test("same-origin preview proxy keeps protection cookies and maps only trusted upstream attachments",async()=>{
  const source=require('node:fs').readFileSync(require('node:path').join(__dirname,'api-client.js'),'utf8');
  const context={URL,Headers,location:{href:'https://preview.test/design-preview/',origin:'https://preview.test'}};
  require('node:vm').runInNewContext(source,context);
  const calls=[];
  const client=context.GuiTingApi.create({apiBase:'/design-preview/relay',attachmentBase:'https://api.ouoalways.com/relay',getToken:()=> 'private-key',fetchImpl:async(...args)=>{calls.push(args);return {status:200};}});
  await client.request('/app/history');assert.equal(calls[0][1].credentials,'same-origin');assert.equal(calls[0][1].headers.authorization,'Bearer private-key');
  for(const raw of ['https://api.ouoalways.com/relay/uploads/photo.png','/relay/uploads/photo.png','/uploads/photo.png']){
    const url=new URL(client.attachmentUrl(raw));assert.equal(url.origin,'https://preview.test');assert.equal(url.pathname,'/design-preview/relay/uploads/photo.png');assert.equal(url.searchParams.get('token'),'private-key');
  }
  assert.equal(client.attachmentUrl('https://other.test/relay/uploads/photo.png'),'https://other.test/relay/uploads/photo.png');
});
