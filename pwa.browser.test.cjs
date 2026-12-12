const {test}=require("node:test");
const assert=require("node:assert/strict");
const {chromium}=require("playwright");
const {createPreview}=require("./scripts/provider-settings-preview.cjs");

test("real PWA worker: offline shell/history, resume, deliberate updates and failed-install recovery", {timeout:90000}, async()=>{
  let version="one", browser;
  const failPaths=new Set();
  const server=createPreview({nativeShell:true,failPaths,transform:(pathname,content)=>pathname==="/sw.js"
    ? content.toString().replace(/const CACHE = "[^"]+";/,`const CACHE = "companion-v-test-${version}";`)
    : content});
  await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
  try{
    browser=await chromium.launch({headless:true,...(process.env.TEST_CHROME ? {executablePath:process.env.TEST_CHROME}:{}),args:["--no-sandbox"]});
    const context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:"allow"});
    const base=`http://127.0.0.1:${server.address().port}`;
    // Fonts and third-party resources are irrelevant here; do not contact live services.
    await context.route("**/*",route=>new URL(route.request().url()).origin===base ? route.continue() : route.abort());
    const page=await context.newPage(),errors=[];
    page.on("pageerror",error=>errors.push(error.message));
    await page.goto(base+"/?pwa=1");
    await page.waitForFunction(()=>navigator.serviceWorker.controller && !backfillInFlight && activeApiSession==="api-one");
    assert.equal(await page.title(),"归汀");
    const manifest=await page.evaluate(async()=>{
      const response=await fetch(document.querySelector('link[rel="manifest"]').href);
      return response.json();
    });
    assert.equal(manifest.name,"归汀");
    assert.equal(manifest.display,"standalone");
    assert.equal(new URL(manifest.start_url,base+"/").origin,base);
    for(const size of [192,512]){
      const dimensions=await page.evaluate(size=>new Promise((resolve,reject)=>{
        const icon=new Image();icon.onload=()=>resolve([icon.naturalWidth,icon.naturalHeight]);icon.onerror=reject;icon.src=`icon-${size}.png`;
      }),size);
      assert.deepEqual(dimensions,[size,size]);
    }
    await page.evaluate(async()=>{
      __providerFixture.history=[{id:1,from:"ai",kind:"reply",text:"缓存中的归汀消息",ts:new Date().toISOString(),meta:{api_session:"api-one"}}];
      await backfill();
      await writeMessageCache();
      await caches.open("unrelated-app-cache");
      await fetch("/private-api?token=fixture-token");
      await fetch("/private-api",{headers:{Authorization:"Bearer fixture-token"}});
      await fetch("/private-api-without-token");
    });
    await page.getByText("缓存中的归汀消息",{exact:true}).waitFor({state:"visible"});
    const cachedPaths=await page.evaluate(async()=>{
      const cache=await caches.open("companion-v-test-one");
      return (await cache.keys()).map(request=>new URL(request.url).pathname);
    });
    for(const path of ["/index.html","/album.html","/manifest.webmanifest","/icon-192.png","/icon-512.png","/api-client.js"]){
      assert.ok(cachedPaths.includes(path),`offline cache missing ${path}`);
    }
    assert.ok(cachedPaths.every(path=>!path.includes("private-api") && !path.includes("/app/")));

    await context.setOffline(true);
    await page.reload();
    await page.getByText("缓存中的归汀消息",{exact:true}).waitFor({state:"visible"});
    assert.equal(await page.evaluate(()=>activeApiSession),"api-one","offline boot must retain the cached conversation");
    const album=await context.newPage();
    album.on("pageerror",error=>errors.push(error.message));
    await album.goto(base+"/album.html?pwa=1");
    assert.match(await album.title(),/相册/);
    assert.equal(await album.locator('script[src*="autonomous-sync"]').count(),0,"chat adapters must not be injected into the album");
    await album.close();

    // More than one backend page accumulated while the PWA was disconnected.
    await page.evaluate(()=>{
      __providerFixture.history=Array.from({length:600},(_,i)=>({id:i+2,from:"ai",kind:"reply",text:`恢复消息 ${i+2}`,ts:new Date().toISOString(),meta:{api_session:"api-one"}}));
    });
    await context.setOffline(false);
    await page.waitForFunction(()=>messageByKey.has("601") && !backfillInFlight);
    assert.equal(await page.evaluate(()=>Array.from(messageByKey.values()).filter(m=>Number(m.id)>1).length),600);
    const cursors=await page.evaluate(()=>__providerFixture.requests.filter(r=>r.path==="/app/history").map(r=>new URL(r.url).searchParams.get("since")));
    assert.ok(cursors.includes("1") && cursors.includes("501"),"reconnection must page past the backend's 500-message cap");

    // Exercise the real visibility handler, without pretending to emulate an iOS process kill.
    const streams=await page.evaluate(()=>{
      Object.defineProperty(document,"visibilityState",{configurable:true,get:()=>window.__fixtureVisibility||"visible"});
      Object.defineProperty(document,"hidden",{configurable:true,get:()=>window.__fixtureVisibility==="hidden"});
      window.__fixtureVisibility="hidden";
      document.dispatchEvent(new Event("visibilitychange"));
      __providerFixture.history.push({id:602,from:"ai",kind:"reply",text:"回到前台后的消息",ts:new Date().toISOString(),meta:{api_session:"api-one"}});
      return __providerFixture.streams.length;
    });
    await page.evaluate(()=>{window.__fixtureVisibility="visible";document.dispatchEvent(new Event("visibilitychange"));});
    await page.waitForFunction(()=>messageByKey.has("602") && !backfillInFlight);
    assert.ok(await page.evaluate(n=>__providerFixture.streams.length>n,streams));

    await page.locator("#input").fill("还没发送的草稿");
    await page.evaluate(()=>{window.__sameDocument=true;});
    version="two";
    await page.evaluate(async()=>{await (await navigator.serviceWorker.ready).update();});
    await page.locator("#pwaUpdate").waitFor({state:"visible"});
    assert.equal(await page.evaluate(()=>window.__sameDocument),true,"a waiting update must not reload the document");
    assert.equal(await page.locator("#input").inputValue(),"还没发送的草稿");
    assert.ok(await page.locator("#pwaUpdate").evaluate(e=>e.scrollWidth<=e.clientWidth));
    await page.getByRole("button",{name:"更新并重新打开"}).click();
    assert.equal(await page.locator("#input").inputValue(),"还没发送的草稿");
    assert.match(await page.locator("#pwaUpdate").innerText(),/先发送或复制/);
    await page.locator("#input").fill("");
    await Promise.all([page.waitForEvent("load"),page.getByRole("button",{name:"更新并重新打开"}).click()]);
    await page.waitForFunction(()=>navigator.serviceWorker.controller);
    const cachesAfterUpdate=await page.evaluate(()=>caches.keys());
    assert.ok(cachesAfterUpdate.includes("companion-v-test-two"));
    assert.ok(!cachesAfterUpdate.includes("companion-v-test-one"));
    assert.ok(cachesAfterUpdate.includes("unrelated-app-cache"));

    version="broken";
    failPaths.add("/album.html");
    const failedUpdate=await page.evaluate(async()=>{
      const registration=await navigator.serviceWorker.ready;
      const old=registration.active;
      const failed=new Promise(resolve=>registration.addEventListener("updatefound",()=>{
        const worker=registration.installing;
        worker.addEventListener("statechange",()=>{if(worker.state==="redundant")resolve(true);});
      },{once:true}));
      await registration.update();
      await failed;
      return {sameActive:registration.active===old,waiting:!!registration.waiting};
    });
    assert.deepEqual(failedUpdate,{sameActive:true,waiting:false});
    await context.setOffline(true);
    await page.reload();
    assert.equal(await page.title(),"归汀");
    assert.ok(await page.evaluate(async()=>!!(await (await caches.open("companion-v-test-two")).match("/index.html"))));
    assert.deepEqual(errors,[]);
  }finally{
    if(browser)await browser.close();
    await new Promise(resolve=>server.close(resolve));
  }
});

