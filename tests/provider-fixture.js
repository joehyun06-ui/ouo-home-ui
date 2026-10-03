/* Browser-only test fixture. Every provider request stays in this page. */
(() => {
  const params = new URLSearchParams(location.search);
  const apiBase = params.get("fixtureBackend") === "local" ? "http://127.0.0.1:3011" : "https://api.ouoalways.com/relay";
  window.GUITING_CONFIG = {apiBase};
  const apiUrl = new URL(apiBase);
  const fixture = window.__providerFixture = {
    requests: [], streams: [], history: [], connected:false, pending:false, busy:false,
    enabled:params.get("disabled")!=="1", modelsUnavailable:false,
    api:{url:"https://api.example.test/v1",model:"api-model-a",has_key:true,scope:"all_api_sessions"},
    selection:{session_id:"api-codex",model:"codex-model-a",reasoning_effort:"high",effective:"next_message"},
    active:"api-one",
  };
  localStorage.setItem("companion_secret","fixture-relay-secret");
  if(params.get("pwa")!=="1")localStorage.removeItem("companion_api_session_pick");
  // PWA tests use the real worker; every event stream remains a local fixture.
  if(params.get("pwa")!=="1")delete Navigator.prototype.serviceWorker;
  window.EventSource = class {constructor(url){fixture.streams.push(url);} close(){} addEventListener(){} removeEventListener(){}};
  const originalFetch=window.fetch.bind(window);
  window.fetch=async (input, init={})=>{
    const url=new URL(typeof input==="string" ? input : input.url,location.href);
    if(url.origin===location.origin)return originalFetch(input,init);
    if(url.origin!==apiUrl.origin)throw new Error("Unexpected external fixture request");
    if(!navigator.onLine)throw new TypeError("Fixture backend is offline");
    const path=url.pathname.slice(apiUrl.pathname.replace(/\/$/, "").length);
    const body=init.body ? JSON.parse(init.body) : undefined;
    const method=init.method || "GET";
    fixture.requests.push({path,method,body,url:url.href,headers:Object.fromEntries(new Headers(init.headers))});
    const ok=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{"content-type":"application/json"}});
    if(path==="/app/provider/capabilities")return ok({ok:true,contract_version:1,web_sessions:{default_provider:"api",provider_immutable:true,providers:{api:{create:true},codex:{create:fixture.enabled,text_only:true}}}});
    if(path==="/app/sessions")return ok({active_session:fixture.active,legacy_available:false,legacy_delete_allowed:false,sessions:[{id:"api-one",title:"API 会话",provider:"api",delete_allowed:true},{id:"api-codex",title:"Codex 会话",provider:"codex",delete_allowed:false}]});
    if(path==="/app/sessions/api-one" || path==="/app/sessions/api-codex"){fixture.active=path.split("/").pop();return ok({ok:true});}
    if(path==="/app/history")return ok({messages:fixture.history.filter(m=>m.id>Number(url.searchParams.get("since")||0) && (!url.searchParams.get("session_id") || m.meta?.api_session===url.searchParams.get("session_id"))).slice(0,Math.min(500,Number(url.searchParams.get("limit")||200)))});
    if(path==="/app/brain")return ok({target:"loop"});
    if(path==="/app/provider/api/config"){
      if(method==="POST"){
        if(body.url!==fixture.api.url && !body.key)return ok({detail:"provider_key_required"},400);
        fixture.api={url:body.url,model:body.model,has_key:!!body.key || fixture.api.has_key,scope:"all_api_sessions"};
      }
      return ok(fixture.api);
    }
    if(path==="/app/provider/api/models")return fixture.modelsUnavailable ? ok({detail:"provider_models_unavailable"},503) : ok({models:["api-model-a","api-model-b"]});
    if(path==="/provider/status")return ok({connected:fixture.connected,plan_type:fixture.connected?"plus":null,login_status:fixture.connected?"succeeded":fixture.loginStatus || (fixture.pending?"pending":"idle")});
    if(path==="/provider/login/start"){fixture.pending=true;return ok({verification_url:"https://auth.openai.com/codex/device",user_code:"TEST-CODE",status:"pending"});}
    if(path==="/provider/login/cancel"){fixture.pending=false;fixture.loginStatus=null;return ok({cancelled:true});}
    if(path==="/provider/logout"){fixture.connected=false;fixture.pending=false;fixture.loginStatus=null;return ok({logged_out:true});}
    if(path==="/provider/models")return ok({models:[{model:"codex-model-a",display_name:"Codex A",is_default:true,default_reasoning_effort:"high",reasoning_efforts:["low","high"]},{model:"codex-model-b",display_name:"Codex B",default_reasoning_effort:"medium",reasoning_efforts:["medium","high"]}]});
    if(path==="/app/sessions/api-codex/model"){
      if(method==="POST"){
        if(fixture.busy)return ok({detail:"codex_generation_busy"},409);
        fixture.selection={...fixture.selection,...body};
      }
      return ok(fixture.selection);
    }
    return ok({ok:true});
  };
})();
