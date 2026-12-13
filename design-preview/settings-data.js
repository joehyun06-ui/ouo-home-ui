/* Serializable connection drafts. Credentials and execution belong to the server. */
((root,factory)=>{const value=factory();if(typeof module==='object'&&module.exports)module.exports=value;else root.GuitingSettingsData=value;})(globalThis,()=>{
  'use strict';
  function address(value) {
    let url;try{url=new URL(String(value || '').trim());}catch{throw new Error('请填写完整的 HTTPS 服务地址。');}
    if(url.protocol!=='https:' && !(url.protocol==='http:'&&['localhost','127.0.0.1','[::1]'].includes(url.hostname)))throw new Error('请使用 HTTPS 地址；本机调试可用 localhost HTTP。');
    if(url.username||url.password||url.search||url.hash||url.href.length>2048)throw new Error('地址不能包含账号、密码、查询参数或片段。请填写不带密钥的服务地址。');
    return url.href;
  }
  function name(value) {const n=String(value||'').trim();if(!n||n.length>60)throw new Error('请填写 1–60 字的名称。');return n;}
  function env(value) {if(typeof value!=='string'||!/^[A-Za-z_][A-Za-z0-9_]{0,119}$/.test(value))throw new Error('请填写环境变量名称，例如 MEMORY_API_KEY；不要填写真实密钥。');return value;}
  function options(raw,transport) {
    if(!raw||typeof raw!=='object'||Array.isArray(raw))throw new Error('高级配置必须是 JSON 对象。');
    const out={},common=['startup_timeout_sec','tool_timeout_sec','required','enabled_tools','disabled_tools'];
    const keys=common.concat(transport==='stdio'?['env_vars','cwd']:['bearer_token_env_var','env_http_headers']);
    for(const [key,value] of Object.entries(raw)) {
      if(!keys.includes(key))throw new Error(`暂不支持字段 ${key}；密钥请改用服务端环境变量。`);
      if(key.endsWith('_timeout_sec')){if(typeof value!=='number'||!Number.isFinite(value)||value<=0||value>3600)throw new Error('超时时间须在 0–3600 秒之间。');out[key]=value;}
      else if(key==='required'){if(typeof value!=='boolean')throw new Error('required 必须为 true 或 false。');out[key]=value;}
      else if(key==='bearer_token_env_var')out[key]=env(value);
      else if(key==='env_http_headers'){
        if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).length>30)throw new Error('env_http_headers 必须为请求头到环境变量名的对象。');
        out[key]=Object.fromEntries(Object.entries(value).map(([header,variable])=>{if(!/^[A-Za-z0-9-]{1,80}$/.test(header))throw new Error('请求头名称无效。');return [header,env(variable)];}));
      }else if(key==='cwd'){if(typeof value!=='string'||!value.trim()||value.length>1000||/[\x00-\x1f]/.test(value))throw new Error('工作目录无效。');out[key]=value;}
      else {if(!Array.isArray(value)||value.length>100||value.some(v=>typeof v!=='string'||!v||v.length>160||/[\x00-\x1f]/.test(v)))throw new Error(`${key} 必须为字符串数组。`);out[key]=key==='env_vars'?value.map(env):value;}
    }
    return out;
  }
  const secret=/(?:\bbearer\s+\S+|\b(?:sk-|ghp_|xox[baprs]-)[a-z0-9_-]{8,}|-----BEGIN [A-Z ]*PRIVATE KEY|\beyJ[\w-]+\.[\w-]+\.[\w-]+|(?:api[-_]?key|token|authorization|passwd|password|client[-_]?secret|cookie)\s*["']?\s*[=:]\s*\S+)/i;
  function permissions(value){
    const actions=['read','write','delete','other'],names=new Set();
    const invalid=()=>{throw new Error('工具权限格式有误，请刷新配置后再试。');};
    if(!value||Object.keys(value).sort().join()!=='blocked,tools'||!Array.isArray(value.blocked)||!Array.isArray(value.tools)||value.tools.length>100||
       new Set(value.blocked).size!==value.blocked.length||value.blocked.some(a=>!actions.includes(a)))invalid();
    const tools=value.tools.map(rule=>{
      if(!rule||Object.keys(rule).sort().join()!=='action,digest,enabled,name'||typeof rule.name!=='string'||!rule.name||rule.name.trim()!==rule.name||
         [...rule.name].length>160||/[\x00-\x1f\x7f]/.test(rule.name)||secret.test(rule.name)||names.has(rule.name)||!actions.includes(rule.action)||
         typeof rule.enabled!=='boolean'||typeof rule.digest!=='string'||!/^[a-f0-9]{64}$/.test(rule.digest))invalid();
      names.add(rule.name);
      return {...rule};
    });
    return {blocked:[...value.blocked],tools};
  }
  function plugin(value) {
    const id=String(value.id||crypto.randomUUID()),transport=value.transport;
    if(!['streamable-http','sse','stdio'].includes(transport))throw new Error('请选择有效的连接方式。');
    const serverId=String(value.serverId||`plugin_${id.replace(/[^A-Za-z0-9]/g,'').slice(0,20)}`);
    if(!/^[A-Za-z0-9_-]{1,64}$/.test(serverId))throw new Error('配置 ID 仅支持 1–64 位英文、数字、下划线和短横线。');
    const result={id,name:name(value.name),serverId,transport,enabled:value.enabled!==false,options:options(value.options||{},transport)};
    if(transport==='stdio') {
      if(typeof value.command!=='string'||!value.command.trim()||value.command.length>300||/[\x00-\x1f]/.test(value.command))throw new Error('请填写有效的启动命令。');
      if(!Array.isArray(value.args)||value.args.length>100||value.args.some(v=>typeof v!=='string'||v.length>1000||/[\x00-\x1f]/.test(v)))throw new Error('参数须为 JSON 字符串数组。');
      result.command=value.command.trim();result.args=value.args;
    }else result.url=address(value.url);
    if([result.name,serverId,result.command,result.url,result.options.cwd,...(result.args||[]),
        ...(result.options.enabled_tools||[]),...(result.options.disabled_tools||[])].some(v=>v&&secret.test(v))||
        result.args?.some(v=>/^-+(?:x[-_])?(?:api[-_]?key|authorization|cookie|(?:(?:access|refresh|id|auth|bearer)[-_]?)?token|secret|private[-_]?key|client[-_]?secret|password|passwd)$/i.test(v)))
      throw new Error('配置里疑似有密钥，请移除并在「密钥」中单独保存。');
    if(Object.hasOwn(value,'permissions'))result.permissions=permissions(value.permissions);
    return result;
  }
  function toml(entries) {
    const literal=v=>Array.isArray(v)?`[${v.map(literal).join(', ')}]`:JSON.stringify(v);
    return entries.map(value=>{
      const p=plugin(value);
      if(p.permissions)throw new Error('Codex 配置不支持归汀的逐项权限。为保留这些限制，已停止导出。');
      if(p.transport==='sse')throw new Error('Codex 官方配置使用 STDIO 或 Streamable HTTP；请先将 SSE 插件改为服务支持的连接方式。');
      const values=p.transport==='stdio'?{command:p.command,args:p.args}:{url:p.url};
      const headers=p.options.env_http_headers;
      const lines=[`[mcp_servers.${p.serverId}]`];
      for(const [k,v] of Object.entries({...values,enabled:p.enabled,...p.options}))if(k!=='env_http_headers')lines.push(`${k} = ${literal(v)}`);
      if(headers){lines.push(`[mcp_servers.${p.serverId}.env_http_headers]`);for(const [k,v]of Object.entries(headers))lines.push(`${literal(k)} = ${literal(v)}`);}
      return lines.join('\n');
    }).join('\n\n')+'\n';
  }
  function memory(value) {
    if(!['http','mcp'].includes(value.kind))throw new Error('请选择连接协议。');
    const namespace=String(value.namespace||'').trim();if(namespace.length>120||/[\x00-\x1f]/.test(namespace))throw new Error('记忆空间名称无效。');
    return {name:name(value.name),url:address(value.url),kind:value.kind,namespace,authEnv:value.authEnv?env(value.authEnv.trim()):'',enabled:value.enabled!==false};
  }
  return {address,plugin,toml,memory};
});
