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
  let renameAction=null, renameFocus=null;
  const rename=$('#rename-dialog');
  function askRename({value,onSave}) {
    if(rename.open)return;renameFocus=document.activeElement;renameAction=onSave;rename.dataset.busy='false';
    $('#rename-input').value=value;$('#rename-feedback').textContent='';$('#rename-save').disabled=false;$('#rename-cancel').disabled=false;
    rename.showModal();$('#rename-input').focus();$('#rename-input').select();
  }
  $('#rename-cancel').onclick=()=>rename.close();
  rename.addEventListener('cancel',e=>{if(rename.dataset.busy==='true')e.preventDefault();});
  rename.addEventListener('close',()=>{renameAction=null;if(renameFocus?.isConnected)renameFocus.focus();});
  $('#rename-form').onsubmit=async event=>{
    event.preventDefault();if(!renameAction||rename.dataset.busy==='true')return;
    const title=$('#rename-input').value.trim();if(!title||[...title].length>120){$('#rename-feedback').textContent='请填写 1–120 字的会话名称。';return;}
    rename.dataset.busy='true';$('#rename-save').disabled=true;$('#rename-cancel').disabled=true;
    try{await renameAction(title);rename.close();}catch(error){$('#rename-feedback').textContent=error.message;}
    finally{rename.dataset.busy='false';$('#rename-save').disabled=false;$('#rename-cancel').disabled=false;}
  };
  function sessionActions({rename:renameSession,remove,context,budget,continuation}) {
    $('#session-context').disabled=!context;$('#session-context').onclick=()=>{$('#session-actions-dialog').close();context?.();};
    $('#session-budget').disabled=!budget;$('#session-budget').onclick=()=>{$('#session-actions-dialog').close();budget?.();};
    $('#session-continuation').disabled=!continuation;$('#session-continuation').onclick=()=>{$('#session-actions-dialog').close();continuation?.();};
    $('#session-rename').disabled=!renameSession;$('#session-remove').disabled=!remove;
    $('#session-rename').onclick=()=>{$('#session-actions-dialog').close();renameSession?.();};
    $('#session-remove').onclick=()=>{$('#session-actions-dialog').close();remove?.();};
    $('#session-actions-dialog').showModal();
  }
  $('#session-settings').onclick=()=>{$('#session-actions-dialog').close();ui.showPage('profile');};
  function download(text,name,type='text/plain') {const url=URL.createObjectURL(new Blob([text],{type})),a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
  async function copy(text) {try{await navigator.clipboard.writeText(text);ui.toast('已复制');}catch{ui.toast('复制受浏览器限制，可以在分享预览中手动选择文字。');}}
  function share(text){$('#share-text').value=text;$('#share-system').hidden=!navigator.share;$('#share-dialog').showModal();}
  $('#share-copy').onclick=()=>copy($('#share-text').value);
  $('#share-download').onclick=()=>download($('#share-text').value,'归汀-分享.txt');
  $('#share-system').onclick=async()=>{try{await navigator.share({title:'归汀',text:$('#share-text').value});}catch(error){if(error.name!=='AbortError')ui.toast('暂时无法打开系统分享，可以复制或下载。');}};
  window.GuitingDialogs=Object.freeze({askDelete,askRename,sessionActions,copy,share});
  $('#call-button').onclick=()=>$('#call-dialog').showModal();

  const KEY='guiting_mcp_drafts_v1';let entries=[],editing='',loadFailed=false;
  const feedback=(text,error=false)=>{$('#mcp-feedback').textContent=text;$('#mcp-feedback').dataset.error=String(error);};
  const validate=window.GuitingSettingsData.plugin;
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
    editing='';$('#mcp-form').reset();transportFields();$('#mcp-form-title').textContent='添加插件';$('#mcp-save').textContent='保存配置';$('#mcp-cancel-edit').hidden=true;
  }
  function render() {
    const list=$('#mcp-list');list.replaceChildren();
    if(!entries.length){const empty=document.createElement('p');empty.className='live-empty';empty.textContent=loadFailed?'插件配置暂时无法读取':'还没有插件，添加一个喜欢的服务吧。';list.append(empty);return;}
    for(const item of entries) {
      const row=document.createElement('div');row.className='mcp-card';row.dataset.pluginId=item.id;
      const title=document.createElement('strong');title.textContent=item.name;
      const status=document.createElement('span');status.className='mcp-status';status.textContent=item.enabled?'待接入 · 计划启用':'待接入 · 计划停用';
      const url=document.createElement('p');url.className='mcp-address';url.textContent=item.url || [item.command,...item.args].join(' ');
      const transport=document.createElement('small');transport.textContent=item.transport==='sse'?'SSE':item.transport==='stdio'?'STDIO':'Streamable HTTP';
      const actions=document.createElement('div');actions.className='dialog-actions';
      const edit=document.createElement('button');edit.type='button';edit.textContent='编辑';edit.setAttribute('aria-label',`编辑 ${item.name}`);
      edit.onclick=()=>{editing=item.id;$('#mcp-name').value=item.name;$('#mcp-url').value=item.url || '';$('#mcp-server-id').value=item.serverId;$('#mcp-command').value=item.command||'';$('#mcp-args').value=JSON.stringify(item.args||[]);$('#mcp-options').value=JSON.stringify(item.options||{},null,2);$('#mcp-transport').value=item.transport;$('#mcp-enabled').checked=item.enabled;transportFields();
        $('#mcp-form-title').textContent='编辑插件';$('#mcp-save').textContent='保存修改';$('#mcp-cancel-edit').hidden=false;feedback('');$('#mcp-name').focus();};
      const remove=document.createElement('button');remove.type='button';remove.textContent='移除';remove.setAttribute('aria-label',`移除 ${item.name}`);
      remove.onclick=()=>askDelete({title:'移除插件配置？',description:`将从本机移除“${item.name}”的配置。`,onDelete:()=>{save(entries.filter(value=>value.id!==item.id));if(editing===item.id)resetForm();feedback('已移除插件配置。');}});
      actions.append(edit,remove);row.append(title,status,url,transport,actions);list.append(row);
    }
  }
  document.querySelectorAll('[data-open-mcp]').forEach(button=>button.addEventListener('click',()=>{feedback('');load();render();$('#mcp-dialog').showModal();}));
  function transportFields(){const stdio=$('#mcp-transport').value==='stdio';$('#mcp-http-fields').hidden=stdio;$('#mcp-stdio-fields').hidden=!stdio;$('#mcp-url').required=!stdio;$('#mcp-command').required=stdio;}
  $('#mcp-transport').onchange=transportFields;
  $('#mcp-refresh').onclick=()=>{load();render();if(!loadFailed)feedback('已刷新本机配置；后端工具连接尚未接入。');};
  $('#mcp-export').onclick=()=>{try{if(loadFailed)throw new Error('请先成功读取配置。');download(window.GuitingSettingsData.toml(entries),'guiting-mcp.toml');feedback('已导出。请在服务端核对并部署后使用。');}catch(error){feedback(error.message,true);}};
  $('#mcp-cancel-edit').onclick=()=>{resetForm();feedback('');};
  $('#mcp-form').onsubmit=event=>{
    event.preventDefault();
    try {
      if(!editing && entries.length>=50)throw new Error('最多保存 50 个插件配置。');
      const value=validate({id:editing,name:$('#mcp-name').value,url:$('#mcp-url').value,transport:$('#mcp-transport').value,enabled:$('#mcp-enabled').checked,serverId:$('#mcp-server-id').value.trim(),command:$('#mcp-command').value,args:JSON.parse($('#mcp-args').value||'[]'),options:JSON.parse($('#mcp-options').value||'{}')});
      if(entries.some(item=>item.id!==editing && (item.serverId===value.serverId || (value.url && item.url===value.url))))throw new Error('这个服务地址已经添加，可以直接编辑已有配置。');
      if(editing && !entries.some(item=>item.id===editing))throw new Error('此配置已在其他页面移除，请取消编辑后重新添加。');
      save(editing ? entries.map(item=>item.id===editing?value:item) : [...entries,value]);resetForm();feedback('配置已保存在本机，待后端接入后生效。');
    }catch(error){feedback(error instanceof SyntaxError?'JSON 格式有误，请检查括号和引号。':error.message,true);}
  };
  window.addEventListener('storage',event=>{if(event.key===KEY || event.key===null){load();render();}});
  const MEMORY='guiting_memory_connection_v1';let memorySaved=null,memoryFailed=false;
  function memoryFeedback(message,error=false){$('#memory-feedback').textContent=message;$('#memory-feedback').dataset.error=String(error);}
  function loadMemory(){try{const raw=JSON.parse(localStorage.getItem(MEMORY)||'null');if(raw&&raw.version!==1)throw new Error();memorySaved=raw?window.GuitingSettingsData.memory(raw.connection):null;memoryFailed=false;
    $('#memory-form').reset();for(const [id,key] of [['name','name'],['url','url'],['kind','kind'],['namespace','namespace'],['auth','authEnv']])$('#memory-'+id).value=memorySaved?.[key]|| (id==='kind'?'http':'');$('#memory-enabled').checked=memorySaved?.enabled!==false;
    $('#memory-delete').disabled=!memorySaved;$('#memory-save').disabled=false;
  }catch{memoryFailed=true;$('#memory-save').disabled=true;$('#memory-delete').disabled=true;memoryFeedback('本机配置读取失败，请保留网站数据并稍后重试。',true);}}
  document.querySelectorAll('[data-open-memory]').forEach(button=>button.onclick=()=>{memoryFeedback('');loadMemory();$('#memory-dialog').showModal();});
  $('#memory-refresh').onclick=()=>{loadMemory();if(!memoryFailed)memoryFeedback('已刷新本机连接配置。');};
  $('#memory-form').onsubmit=event=>{event.preventDefault();if(memoryFailed)return;try{const value=window.GuitingSettingsData.memory({name:$('#memory-name').value,url:$('#memory-url').value,kind:$('#memory-kind').value,namespace:$('#memory-namespace').value,authEnv:$('#memory-auth').value,enabled:$('#memory-enabled').checked});localStorage.setItem(MEMORY,JSON.stringify({version:1,connection:value}));loadMemory();memoryFeedback('连接配置已保存，待记忆库完成后接入。');}catch(error){memoryFeedback(error.message||'保存失败',true);}};
  $('#memory-delete').onclick=()=>askDelete({title:'删除记忆库连接配置？',description:'只删除此浏览器保存的连接信息。记忆库中的内容不会删除。',onDelete:()=>{localStorage.removeItem(MEMORY);loadMemory();memoryFeedback('已删除连接配置。');}});
  window.addEventListener('storage',event=>{if((event.key===MEMORY||event.key===null)&&$('#memory-dialog').open){loadMemory();if(!memoryFailed)memoryFeedback('配置已在其他页面更新。');}});
})();
