/* API settings and Codex CLI device login. The relay owns keys and model state. */
(() => {
  "use strict";
  const root = document.getElementById("providerSettings");
  if (!root || window.GuiTingProviderSettings) return;
  // A small host interface also serves the new PWA shell; legacy globals stay
  // behind this default adapter instead of spreading into the new UI.
  const host = window.GuiTingProviderHost || {
    request: (...args) => appFetch(...args),
    authenticated: () => !!secret,
    sessionId: () => activeApiSession,
  };
  const style = document.createElement("style");
  style.textContent = `
    #providerSettings{display:grid;gap:14px}#providerSettings *{box-sizing:border-box}
    #providerSettings [hidden]{display:none!important}
    .provider-heading{display:flex;justify-content:space-between;align-items:center;gap:12px}
    .provider-heading .settings-label{margin:0}.provider-badge{font-size:11px;color:var(--text-soft)}
    .provider-form{display:grid;gap:12px}.provider-form label{display:grid;gap:6px;font-size:12px;color:var(--text-soft)}
    .provider-form input,.provider-form select{width:100%;min-width:0;padding:11px 12px;border:1px solid var(--line,rgba(120,140,150,.24));border-radius:10px;background:var(--seg-track);color:var(--text);font:inherit;font-size:13px}
    .provider-actions{display:flex;gap:8px;flex-wrap:wrap}.provider-actions button,.provider-link{border:0;border-radius:10px;padding:10px 13px;font:inherit;font-size:12px;background:var(--seg-track);color:var(--text);cursor:pointer;min-height:38px}
    .provider-actions .provider-primary{background:var(--seg-thumb);box-shadow:var(--seg-thumb-shadow)}
    #providerSettings button:disabled{opacity:.45;cursor:default}#providerSettings :focus-visible{outline:2px solid var(--text-soft);outline-offset:3px}
    .provider-note,.provider-status{margin:0;font-size:12px;line-height:1.7;color:var(--text-soft);overflow-wrap:anywhere}
    .provider-status[data-error=true]{color:var(--danger,#b46464)}
    .provider-device{display:grid;gap:10px;padding:14px;border:1px solid var(--line,rgba(120,140,150,.24));border-radius:12px}
    .provider-code{font-size:23px;letter-spacing:3px;color:var(--text);font-family:ui-monospace,monospace;user-select:all}
    .provider-link{display:inline-block;text-decoration:none;text-align:center}.provider-divider{height:1px;background:var(--line,rgba(120,140,150,.15));margin:3px 0}
  `;
  document.head.append(style);
  root.innerHTML = `
    <div class="provider-heading"><div class="settings-label">连接与模型</div><span class="provider-badge" id="providerCurrent"></span></div>
    <div class="segmented" role="group" aria-label="连接设置">
      <button type="button" id="providerApiTab" aria-pressed="true" class="active">API</button>
      <button type="button" id="providerCodexTab" aria-pressed="false">Codex CLI</button>
    </div>
    <form class="provider-form" id="providerApiForm" autocomplete="off">
      <p class="provider-note">连接 OpenAI 兼容 API。配置应用于所有 API 会话。</p>
      <label>API 地址<input id="providerApiUrl" type="url" placeholder="https://api.example.com/v1" required maxlength="2048" spellcheck="false" autocapitalize="none"></label>
      <label>API Key<input id="providerApiKey" type="password" placeholder="输入密钥" autocomplete="new-password" maxlength="8192" spellcheck="false" autocapitalize="none"></label>
      <label>模型<input id="providerApiModel" list="providerApiModels" placeholder="输入模型 ID，或获取列表后选择" required maxlength="512" spellcheck="false" autocapitalize="none"></label>
      <datalist id="providerApiModels"></datalist>
      <div class="provider-actions"><button type="submit" class="provider-primary" id="providerApiSave">保存 API 配置</button><button type="button" id="providerApiRefresh">获取模型列表</button><button type="button" id="providerUseApi">使用 API</button></div>
      <p class="provider-status" id="providerApiStatus" role="status" aria-live="polite"></p>
    </form>
    <div class="provider-form" id="providerCodexPanel" hidden>
      <p class="provider-note">用你的 ChatGPT 账号登录服务器上的 Codex CLI。</p>
      <p class="provider-status" id="providerAccountStatus" role="status" aria-live="polite">正在读取登录状态…</p>
      <div class="provider-actions"><button type="button" class="provider-primary" id="providerLogin">登录 Codex CLI</button><button type="button" id="providerCancelLogin" hidden>取消登录</button><button type="button" id="providerLogout" hidden>退出 Codex</button><button type="button" id="providerStatusRefresh">刷新状态</button></div>
      <div class="provider-device" id="providerDevice" hidden>
        <p class="provider-note">复制设备码，打开授权页完成登录。</p><code class="provider-code" id="providerUserCode"></code>
        <div class="provider-actions"><button type="button" id="providerCopyCode">复制设备码</button><a class="provider-link" id="providerVerify" target="_blank" rel="noopener noreferrer" referrerpolicy="no-referrer">打开授权页 ↗</a></div>
      </div>
      <div class="provider-divider"></div>
      <label>Codex 模型<select id="providerCodexModel" disabled><option value="">登录后获取模型</option></select></label>
      <label>推理强度<select id="providerCodexEffort" disabled><option value="">模型默认</option></select></label>
      <div class="provider-actions"><button type="button" id="providerCodexModelsRefresh">刷新模型</button><button type="button" class="provider-primary" id="providerModelSave">应用到当前 Codex 会话</button><button type="button" id="providerUseCodex">使用 Codex</button></div>
      <p class="provider-status" id="providerModelStatus" role="status" aria-live="polite"></p>
      <p class="provider-note">更改本会话的默认模型和推理强度，保留聊天历史。</p>
    </div>`;
  const el = (id) => document.getElementById(id);
  const state = {busy:false, open:false, tab:"api", connected:false, pending:false, canCodex:false, models:[], selection:null, config:null, poll:null, deadline:0};
  const errors = {
    provider_key_required:"更换 API 地址时，请重新输入对应的密钥。",
    provider_settings_invalid:"请检查 API 地址、模型和密钥格式。",
    provider_settings_unavailable:"连接设置暂不可用，请确认后端已更新后重试。",
    provider_auth_rejected:"API 密钥未通过验证，请检查密钥和地址。",
    provider_models_unavailable:"未能获取模型列表；服务商可能不支持此接口，可直接填写模型 ID。",
    codex_control_disabled:"服务器尚未开启 Codex 登录。",
    codex_generation_disabled:"服务器尚未开启 Codex 聊天。",
    codex_generation_busy:"Codex 正在处理消息，请等回复完成后再操作。",
    codex_login_in_progress:"已有登录正在等待授权，可继续完成或先取消。",
    codex_login_unavailable:"这次登录未能完成，请刷新状态后重新登录。",
    codex_models_unavailable:"暂时无法读取 Codex 模型列表，请稍后刷新。",
    codex_app_server_unavailable:"Codex CLI 暂不可用，请稍后刷新。",
    codex_model_invalid:"所选模型或推理强度不可用，请刷新模型列表。",
    codex_session_unavailable:"请先切换到一个可用的 Codex 会话。",
    session_changed:"会话已变化，请刷新后重新选择模型。",
    unsafe_verification_url:"授权地址异常，请重新发起登录。",
    "401":"归汀登录已过期，请重新登录。",
  };
  function message(id, value, error=false){ const node=el(id); node.textContent=value; node.dataset.error=String(error); }
  function report(id, error){ message(id, errors[error.message] || "请求未完成，请刷新确认当前状态后重试。", true); }
  async function request(path, body){
    const response=await host.request(path, {cache:"no-store", ...(body === undefined ? {} : {method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)})});
    const data=await response.json();
    if(!response.ok) throw new Error(typeof data.detail === "string" ? data.detail : data.error || "request_failed");
    return data;
  }
  function current(){ return window.GuiTingSessionProvider?.activeProvider() || "invalid"; }
  function render(){
    const provider=current();
    el("providerCurrent").textContent=provider === "invalid" ? "读取会话中" : `本会话 · ${provider === "api" ? "API" : "Codex"}`;
    el("providerApiForm").hidden=state.tab !== "api"; el("providerCodexPanel").hidden=state.tab !== "codex";
    ["api","codex"].forEach(tab=>{ const b=el(tab === "api" ? "providerApiTab" : "providerCodexTab"); b.classList.toggle("active",state.tab===tab);b.setAttribute("aria-pressed",String(state.tab===tab)); });
    root.querySelectorAll("button,input,select").forEach(node=>{node.disabled=state.busy;});
    el("providerLogin").hidden=state.connected || state.pending;
    el("providerCancelLogin").hidden=!state.pending;
    el("providerLogout").hidden=!state.connected;
    el("providerUseApi").disabled=state.busy || provider === "api";
    el("providerUseCodex").disabled=state.busy || !state.connected || !state.canCodex || provider === "codex";
    el("providerCodexModelsRefresh").disabled=state.busy || !state.connected;
    el("providerCodexModel").disabled=state.busy || !state.connected || !state.models.length;
    el("providerCodexEffort").disabled=el("providerCodexModel").disabled;
    el("providerModelSave").disabled=state.busy || !state.connected || !state.canCodex || !state.models.some(m=>m.model===el("providerCodexModel").value) || provider!=="codex" || !state.selection;
  }
  async function action(statusId, task){
    if(state.busy || !host.authenticated()) return;
    state.busy=true; render();
    try{ await task(); }catch(error){ report(statusId,error); }
    finally{ state.busy=false; render(); }
  }
  function clearDevice(){ el("providerDevice").hidden=true; el("providerUserCode").textContent=""; el("providerVerify").removeAttribute("href"); }
  function stopPoll(){ clearTimeout(state.poll); state.poll=null; }
  function poll(){
    stopPoll();
    if(!state.open || !state.pending) return;
    if(Date.now()>state.deadline){ message("providerAccountStatus","授权尚未完成，可刷新状态，或取消后重新登录。",true);return; }
    state.poll=setTimeout(async()=>{
      if(state.busy){poll();return;}
      await action("providerAccountStatus",async()=>{await account();if(state.connected) await models();});
      poll();
    },3000);
  }
  async function account(){
    let data;
    try{data=await request("/provider/status");}
    catch(error){state.connected=false;throw error;}
    state.connected=data.connected===true;
    state.pending=!state.connected && ["pending","succeeded"].includes(data.login_status);
    if(!state.pending){stopPoll();clearDevice();}
    const status=state.connected ? `已登录${data.plan_type ? " · "+data.plan_type : ""}` : state.pending ? "等待你在授权页完成登录…" : data.login_status==="failed" ? "登录未完成，请重新发起登录。" : "尚未登录 Codex CLI";
    message("providerAccountStatus",status,data.login_status==="failed");
  }
  async function selection(){
    state.selection=null;
    if(current()!=="codex") {message("providerModelStatus",state.canCodex ? "先点击「使用 Codex」，再为会话选择模型。" : "服务器尚未开启 Codex 聊天。");return;}
    const sid=host.sessionId();
    const data=await request(`/app/sessions/${encodeURIComponent(sid)}/model`);
    if(sid!==host.sessionId()) throw new Error("session_changed");
    state.selection=data;
    message("providerModelStatus",`${host.hasModelRouting?.()?"本窗默认模型":"当前模型"}：${data.model}${data.reasoning_effort ? " · "+data.reasoning_effort : ""}`);
  }
  function options(select, rows){select.replaceChildren();for(const [value,label] of rows){const o=document.createElement("option");o.value=value;o.textContent=label;select.append(o);}}
  function efforts(preferred){
    const row=state.models.find(m=>m.model===el("providerCodexModel").value);
    const values=row?.reasoning_efforts || [];
    options(el("providerCodexEffort"),values.length ? values.map(v=>[v,v]) : [["","模型默认"]]);
    el("providerCodexEffort").value=values.includes(preferred) ? preferred : row?.default_reasoning_effort || values[0] || "";
  }
  async function models(){
    const data=await request("/provider/models");
    state.models=Array.isArray(data.models) ? data.models : [];
    await selection();
    options(el("providerCodexModel"),state.models.map(m=>[m.model,m.display_name || m.model]));
    const desired=state.selection?.model || state.models.find(m=>m.is_default)?.model || state.models[0]?.model;
    if(desired && !state.models.some(m=>m.model===desired)){
      const o=document.createElement("option");o.value=desired;o.textContent=desired+"（当前配置，列表中不可选）";el("providerCodexModel").append(o);
    }
    if(desired)el("providerCodexModel").value=desired;
    efforts(state.selection?.reasoning_effort);
  }
  async function config(){
    state.config=await request("/app/provider/api/config");
    el("providerApiUrl").value=state.config.url;el("providerApiModel").value=state.config.model;
    el("providerApiKey").value="";
    el("providerApiKey").placeholder=state.config.has_key ? "已保存；留空保留原密钥" : "输入密钥";
    message("providerApiStatus",state.config.has_key ? "已读取服务器配置。密钥保存在服务器。" : "请填写 API 地址、密钥和模型。");
  }
  async function capabilities(){
    state.canCodex=false;
    const api=window.GuiTingSessionProvider;
    if(api){await api.refreshCapabilities();state.canCodex=api.canCreate("codex");}
  }
  async function refresh(){
    state.open=true;
    if(!host.authenticated() || state.busy)return;
    state.tab=current()==="codex" ? "codex" : "api";
    await action("providerAccountStatus",async()=>{
      const results=await Promise.allSettled([config(),account(),capabilities()]);
      results.forEach((r,i)=>{if(r.status==="rejected")report(i===0?"providerApiStatus":"providerAccountStatus",r.reason);});
      if(state.connected){try{await models();}catch(e){report("providerModelStatus",e);}}
      else message("providerModelStatus",state.canCodex ? "登录后可选择 Codex 模型。" : "服务器尚未开启 Codex 聊天。");
    });
    if(state.pending){state.deadline=Date.now()+15*60*1000;poll();}
  }
  el("providerApiTab").onclick=()=>{state.tab="api";render();};
  el("providerCodexTab").onclick=()=>{state.tab="codex";render();};
  el("providerApiForm").onsubmit=(event)=>{event.preventDefault();void action("providerApiStatus",async()=>{
    const body={url:el("providerApiUrl").value.trim(),model:el("providerApiModel").value.trim()};
    const key=el("providerApiKey").value.trim();if(key)body.key=key;
    await request("/app/provider/api/config",body);await config();
    message("providerApiStatus",host.hasModelRouting?.()?"已保存 API 默认配置。本窗规则优先，更换连接后请重新核对规则。":"已保存，API 会话的下一条消息使用此配置。");
  });};
  el("providerApiRefresh").onclick=()=>void action("providerApiStatus",async()=>{
    const data=await request("/app/provider/api/models");options(el("providerApiModels"),(data.models||[]).map(m=>[m,m]));
    message("providerApiStatus",`已从保存的 API 配置获取 ${data.models.length} 个模型。选择后点击保存。`);
  });
  el("providerLogin").onclick=()=>void action("providerAccountStatus",async()=>{
    const data=await request("/provider/login/start",{});
    let url;try{url=new URL(data.verification_url);}catch(_){throw new Error("unsafe_verification_url");}
    if(url.protocol!=="https:" || url.hostname!=="auth.openai.com" || url.username || url.password)throw new Error("unsafe_verification_url");
    state.pending=true;state.deadline=Date.now()+15*60*1000;
    el("providerUserCode").textContent=data.user_code;el("providerVerify").href=url.href;el("providerDevice").hidden=false;
    message("providerAccountStatus","等待你在授权页完成登录…");poll();
  });
  el("providerCancelLogin").onclick=()=>void action("providerAccountStatus",async()=>{
    await request("/provider/login/cancel",{});state.pending=false;stopPoll();clearDevice();await account();
  });
  el("providerLogout").onclick=()=>void action("providerAccountStatus",async()=>{
    await request("/provider/logout",{});state.connected=false;state.pending=false;state.models=[];state.selection=null;stopPoll();clearDevice();
    options(el("providerCodexModel"),[["","登录后获取模型"]]);efforts();await account();message("providerModelStatus","已退出 Codex，原有会话历史仍保留。");
  });
  el("providerCopyCode").onclick=async()=>{try{await navigator.clipboard.writeText(el("providerUserCode").textContent);message("providerAccountStatus","设备码已复制，等待授权完成…");}catch(_){message("providerAccountStatus","请长按上方设备码复制。");}};
  el("providerStatusRefresh").onclick=()=>void action("providerAccountStatus",async()=>{await account();await capabilities();if(state.connected)await models();if(state.pending){state.deadline=Date.now()+15*60*1000;poll();}});
  el("providerCodexModelsRefresh").onclick=()=>void action("providerModelStatus",models);
  el("providerCodexModel").onchange=()=>{efforts();render();};
  el("providerModelSave").onclick=()=>void action("providerModelStatus",async()=>{
    const sid=host.sessionId();
    if(!state.selection || state.selection.session_id!==sid)throw new Error("session_changed");
    const data=await request(`/app/sessions/${encodeURIComponent(sid)}/model`,{model:el("providerCodexModel").value,reasoning_effort:el("providerCodexEffort").value || null});
    if(sid!==host.sessionId())throw new Error("session_changed");
    state.selection=data;message("providerModelStatus",host.hasModelRouting?.()?`本窗默认模型已设为 ${data.model}，单次选择和本窗规则优先。`:`已切换为 ${data.model}，从下一条消息生效。`);
  });
  ["api","codex"].forEach(provider=>{el(provider==="api"?"providerUseApi":"providerUseCodex").onclick=()=>void action(provider==="api"?"providerApiStatus":"providerModelStatus",async()=>{
    const sid=await window.GuiTingProviderSwitch?.switchProvider(provider);
    if(!sid || current()!==provider)throw new Error("codex_session_unavailable");
    if(provider==="codex")await models();else message("providerApiStatus","当前已使用 API 会话。");
  });});
  window.addEventListener("guiting:profile-open",()=>void refresh());
  window.addEventListener("guiting:profile-close",()=>{state.open=false;stopPoll();el("providerApiKey").value="";});
  document.addEventListener("visibilitychange",()=>{if(document.hidden)stopPoll();else if(state.open)poll();});
  window.GuiTingProviderSettings=Object.freeze({refresh});
  render();
})();
