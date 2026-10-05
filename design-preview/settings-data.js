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
    return result;
  }
  function toml(entries) {
    const literal=v=>Array.isArray(v)?`[${v.map(literal).join(', ')}]`:JSON.stringify(v);
    return entries.map(value=>{
      const p=plugin(value);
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
