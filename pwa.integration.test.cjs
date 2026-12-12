const {test}=require("node:test");
const assert=require("node:assert/strict");
const http=require("node:http");
const fs=require("node:fs");
const path=require("node:path");
const {spawn}=require("node:child_process");
const {once}=require("node:events");
const readline=require("node:readline");
const {chromium}=require("playwright");
const {createPreview}=require("./scripts/provider-settings-preview.cjs");

test("PWA talks to real P3 relay/loop, CORS, SQLite history and SSE",{timeout:90000},async()=>{
  const backendRoot=process.env.GUITING_BACKEND_ROOT;
  assert.ok(backendRoot,"set GUITING_BACKEND_ROOT to the tested Tidal_Echo checkout");
  const calls=[],frames=[],errors=[];
  const upstream=http.createServer(async(req,res)=>{
    if(req.url==="/v1/models"){
      calls.push({path:req.url,auth:req.headers.authorization});
      res.writeHead(200,{"Content-Type":"application/json"});
      res.end(JSON.stringify({data:[{id:"integration-model-a"},{id:"integration-model-b"}]}));return;
    }
    if(req.url!=="/v1/chat/completions"){res.writeHead(404).end();return;}
    const chunks=[];for await(const chunk of req)chunks.push(chunk);
    const body=JSON.parse(Buffer.concat(chunks).toString());calls.push({path:req.url,auth:req.headers.authorization,body});
    res.writeHead(200,{"Content-Type":"text/event-stream"});
    for(const text of ["真实后端", "联调回复。"]){
      res.write("data: "+JSON.stringify({choices:[{index:0,delta:{content:text},finish_reason:null}]})+"\n\n");
      await new Promise(resolve=>setTimeout(resolve,30));
    }
    res.end('data: {"choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n');
  });
  const server=createPreview({fixture:false,nativeShell:true});
  let browser,python,lines,stderr="";
  try{
    await new Promise(resolve=>upstream.listen(0,"127.0.0.1",resolve));
    await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
    const origin=`http://127.0.0.1:${server.address().port}`;
    const provider=`http://127.0.0.1:${upstream.address().port}/v1`;
    python=spawn(process.env.TEST_PYTHON||"python3",[path.join(__dirname,"tests/real-backend-preview.py"),backendRoot,origin,provider],{stdio:["ignore","pipe","pipe"]});
    python.stderr.on("data",chunk=>{stderr=(stderr+chunk).slice(-14000);});
    lines=readline.createInterface({input:python.stdout});
    const ready=await Promise.race([
      once(lines,"line").then(([line])=>JSON.parse(line)),
      once(python,"exit").then(([code])=>{throw Error(`backend exited ${code}: ${stderr}`);}),
      once(python,"error").then(([error])=>{throw error;})
    ]);
    const denied=await fetch(ready.relay+"/app/provider/api/config",{method:"OPTIONS",headers:{Origin:"https://unapproved.example","Access-Control-Request-Method":"GET"}});
    assert.equal(denied.status,400);
    assert.equal(denied.headers.get("access-control-allow-origin"),null);
    browser=await chromium.launch({headless:true,...(process.env.TEST_CHROME ? {executablePath:process.env.TEST_CHROME}:{}),args:["--no-sandbox"]});
    const context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:"allow"});
    await context.route("**/*",route=>[origin,ready.relay].includes(new URL(route.request().url()).origin) ? route.continue() : route.abort());
    await context.addInitScript(apiBase=>{window.GUITING_CONFIG={apiBase};},ready.relay);
    const page=await context.newPage();page.on("pageerror",e=>errors.push(e.message));
    const cdp=await context.newCDPSession(page);await cdp.send("Network.enable");
    cdp.on("Network.eventSourceMessageReceived",event=>{try{frames.push(JSON.parse(event.data));}catch{}});
    await page.goto(origin);
    await page.locator("#secretInput").fill("wrong-relay-secret");await page.locator('#loginForm button').click();
    await page.waitForFunction(()=>document.querySelector("#loginErr").textContent.length>0);
    await page.locator("#secretInput").fill("integration-relay-secret");await page.locator('#loginForm button').click();
    await page.locator("#app").waitFor({state:"visible"});
    await page.waitForFunction(()=>navigator.serviceWorker.controller && connected);
    assert.equal(await page.evaluate(()=>typeof window.__providerFixture),"undefined");

    await page.locator("#moreBtn").click();
    await page.waitForFunction(provider=>document.querySelector("#providerApiUrl")?.value===provider,provider);
    await page.locator("#providerApiRefresh").click();
    await page.waitForFunction(()=>document.querySelectorAll("#providerApiModels option").length===2);
    await page.locator("#providerApiModel").fill("integration-model-b");await page.locator("#providerApiSave").click();
    await page.waitForFunction(()=>document.querySelector("#providerApiStatus").textContent.includes("已保存"));
    const disk=JSON.parse(fs.readFileSync(ready.configPath,"utf8"));
    assert.equal(disk.main_chain[0].model,"integration-model-b");
    assert.equal(disk.main_chain[0].key,"integration-upstream-key");
    assert.equal(await page.evaluate(()=>JSON.stringify(localStorage).includes("integration-upstream-key")),false);
    await page.locator("#providerCodexTab").click();
    await page.waitForFunction(()=>document.querySelector("#providerAccountStatus").textContent.includes("未登录"));
    assert.equal(await page.locator("#providerLogin").isEnabled(),true);
    await page.locator("#profileClose").click();
    page.on("dialog",dialog=>dialog.accept("PWA 真实接口联调"));
    await page.locator("#sessionBtn").click();await page.locator("#sessionNewBtn").click();
    await page.waitForFunction(()=>activeApiSession && activeApiSession!==LEGACY_SESSION_ID);
    await page.locator("#input").fill("仅隔离环境的联调消息");await page.locator("#sendBtn").click();
    await page.getByText("真实后端联调回复。",{exact:true}).waitFor({state:"visible"});
    await page.waitForFunction(()=>Array.from(messageByKey.values()).some(m=>Number(m.id)>0 && m.from==="ai" && m.text==="真实后端联调回复。"));
    assert.ok(frames.some(frame=>frame.type==="reply_delta"),"real SSE must carry reply_delta");
    assert.ok(frames.some(frame=>frame.from==="ai" && frame.text==="真实后端联调回复。"),"real SSE must carry the persisted final message");
    const generated=calls.find(call=>call.path==="/v1/chat/completions");
    assert.equal(generated.body.model,"integration-model-b");
    assert.equal(generated.body.stream,true);
    assert.equal(generated.auth,"Bearer integration-upstream-key");
    const session=await page.evaluate(()=>activeApiSession);
    await page.reload();
    await page.getByText("真实后端联调回复。",{exact:true}).waitFor({state:"visible"});
    assert.equal(await page.evaluate(()=>activeApiSession),session);
    const history=await page.evaluate(async()=>{const response=await appFetch(`/app/history?since=0&session_id=${encodeURIComponent(activeApiSession)}`);return response.json();});
    assert.ok(history.messages.some(message=>message.text==="真实后端联调回复。" && message.meta.api_session===session));
    assert.deepEqual(errors,[]);
  }finally{
    if(browser)await browser.close();
    if(python && python.exitCode===null){python.kill("SIGTERM");await once(python,"exit");}
    if(lines)lines.close();
    await new Promise(resolve=>server.close(resolve));
    await new Promise(resolve=>upstream.close(resolve));
  }
});
