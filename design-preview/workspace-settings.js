/* Local MCP configuration drafts and shared accessible confirmation UI.
   No endpoint probes, credentials, microphone access or tool execution here. */
(() => {
  'use strict';
  const $=s=>document.querySelector(s), ui=window.GuitingPreview;
  const dialog=$('#delete-dialog'), confirm=$('#delete-confirm'), cancel=$('#delete-cancel');
  let action=null, returnFocus=null;
  function askDelete({title='删除会话？',description,onDelete}) {
    if(dialog.open)return;
    returnFocus=document.activeElement;action=onDelete;dialog.dataset.busy='false';
    $('#delete-title').textContent=title;$('#delete-description').textContent=description;
    $('#delete-feedback').hidden=true;confirm.disabled=false;cancel.disabled=false;confirm.textContent='删除';
    dialog.showModal();cancel.focus();
  }
  cancel.onclick=()=>dialog.close();
  dialog.addEventListener('cancel',event=>{if(dialog.dataset.busy==='true')event.preventDefault();});
  dialog.addEventListener('close',()=>{action=null;if(returnFocus?.isConnected)returnFocus.focus();else {const heading=document.querySelector('.page:not([hidden]) h1');heading?.focus({preventScroll:true});}});
  confirm.onclick=async()=>{
    if(!action || dialog.dataset.busy==='true')return;
    dialog.dataset.busy='true';confirm.disabled=true;cancel.disabled=true;confirm.textContent='正在删除…';
    try {await action();dialog.close();}
    catch(error){$('#delete-feedback').textContent=error?.message || '未能完成删除，请稍后再试。';$('#delete-feedback').hidden=false;
      // Any retry must start with a new explicit confirmation and a fresh read.
      confirm.disabled=true;}
    finally {dialog.dataset.busy='false';cancel.disabled=false;confirm.textContent='删除';}
  };
  window.GuitingDialogs=Object.freeze({askDelete});
  $('#call-button').onclick=()=>$('#call-dialog').showModal();

  const KEY='guiting_mcp_drafts_v1';let entries=[],editing='',loadFailed=false;
  const feedback=(text,error=false)=>{$('#mcp-feedback').textContent=text;$('#mcp-feedback').dataset.error=String(error);};
  function validate(value) {
    const name=String(value.name || '').trim(), transport=value.transport;
    if(!name || name.length>60)throw new Error('请填写 1–60 字的插件名称。');
    if(!['streamable-http','sse'].includes(transport))throw new Error('请选择有效的连接方式。');
    let url;try{url=new URL(String(value.url || '').trim());}catch{throw new Error('请填写完整的 HTTPS 服务地址。');}
    const local=['localhost','127.0.0.1','[::1]'].includes(url.hostname);
    if(url.protocol!=='https:' && !(url.protocol==='http:' && local))throw new Error('请使用 HTTPS 地址；本机调试可用 localhost HTTP。');
    if(url.username || url.password || url.search || url.hash || url.href.length>2048)throw new Error('地址不能包含账号、密码、查询参数或片段。请填写不带密钥的服务地址。');
    return {id:String(value.id || crypto.randomUUID()),name,url:url.href,transport,enabled:value.enabled!==false};
  }
  function load() {
    try {const saved=JSON.parse(localStorage.getItem(KEY) || '{"version":1,"plugins":[]}');
      if(saved.version!==1 || !Array.isArray(saved.plugins) || saved.plugins.length>50)throw new Error('invalid');
      entries=saved.plugins.map(validate);loadFailed=false;
    }catch{loadFailed=true;feedback('本机插件配置读取失败，暂时无法保存。请先保留网站数据并稍后重试。',true);}
    $('#mcp-save').disabled=loadFailed;
  }
  function save(next) {
    if(loadFailed)throw new Error('本机配置尚未读取成功。');
    try{localStorage.setItem(KEY,JSON.stringify({version:1,plugins:next}));}
    catch{throw new Error('本机存储不可用，配置尚未保存。');}
    entries=next;render();
  }
  function resetForm() {
    editing='';$('#mcp-form').reset();$('#mcp-form-title').textContent='添加插件';$('#mcp-save').textContent='保存配置';$('#mcp-cancel-edit').hidden=true;
  }
  function render() {
    const list=$('#mcp-list');list.replaceChildren();
    if(!entries.length){const empty=document.createElement('p');empty.className='live-empty';empty.textContent=loadFailed?'插件配置暂时无法读取':'还没有插件，添加一个喜欢的服务吧。';list.append(empty);return;}
    for(const item of entries) {
      const row=document.createElement('div');row.className='mcp-card';row.dataset.pluginId=item.id;
      const title=document.createElement('strong');title.textContent=item.name;
      const status=document.createElement('span');status.className='mcp-status';status.textContent=item.enabled?'待接入 · 计划启用':'待接入 · 计划停用';
      const url=document.createElement('p');url.className='mcp-address';url.textContent=item.url;
      const transport=document.createElement('small');transport.textContent=item.transport==='sse'?'SSE':'Streamable HTTP';
      const actions=document.createElement('div');actions.className='dialog-actions';
      const edit=document.createElement('button');edit.type='button';edit.textContent='编辑';edit.setAttribute('aria-label',`编辑 ${item.name}`);
      edit.onclick=()=>{editing=item.id;$('#mcp-name').value=item.name;$('#mcp-url').value=item.url;$('#mcp-transport').value=item.transport;$('#mcp-enabled').checked=item.enabled;
        $('#mcp-form-title').textContent='编辑插件';$('#mcp-save').textContent='保存修改';$('#mcp-cancel-edit').hidden=false;feedback('');$('#mcp-name').focus();};
      const remove=document.createElement('button');remove.type='button';remove.textContent='移除';remove.setAttribute('aria-label',`移除 ${item.name}`);
      remove.onclick=()=>askDelete({title:'移除插件配置？',description:`将从本机移除“${item.name}”的配置。`,onDelete:()=>{save(entries.filter(value=>value.id!==item.id));if(editing===item.id)resetForm();feedback('已移除插件配置。');}});
      actions.append(edit,remove);row.append(title,status,url,transport,actions);list.append(row);
    }
  }
  document.querySelectorAll('[data-open-mcp]').forEach(button=>button.addEventListener('click',()=>{feedback('');load();render();$('#mcp-dialog').showModal();}));
  $('#mcp-cancel-edit').onclick=()=>{resetForm();feedback('');};
  $('#mcp-form').onsubmit=event=>{
    event.preventDefault();
    try {
      if(!editing && entries.length>=50)throw new Error('最多保存 50 个插件配置。');
      const value=validate({id:editing,name:$('#mcp-name').value,url:$('#mcp-url').value,transport:$('#mcp-transport').value,enabled:$('#mcp-enabled').checked});
      if(entries.some(item=>item.id!==editing && item.url===value.url))throw new Error('这个服务地址已经添加，可以直接编辑已有配置。');
      if(editing && !entries.some(item=>item.id===editing))throw new Error('此配置已在其他页面移除，请取消编辑后重新添加。');
      save(editing ? entries.map(item=>item.id===editing?value:item) : [...entries,value]);resetForm();feedback('配置已保存在本机，待后端接入后生效。');
    }catch(error){feedback(error.message,true);}
  };
  window.addEventListener('storage',event=>{if(event.key===KEY || event.key===null){load();render();}});
})();
