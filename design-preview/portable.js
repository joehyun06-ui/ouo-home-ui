/* A file exists only for this visible dialog and the account that generated it. */
(()=>{
  'use strict';
  const $=id=>document.getElementById('portable-'+id);
  const api=window.GuitingPortableData,privacy=window.GuitingPrivacy;
  const panel=$('panel'),save=$('save'),types={
    zip:'包含结构化 JSON 和分类 Markdown，适合备份。',
    json:'一个结构化文件，保留会话、版本和来源标识，便于迁移。',
    md:'一份适合阅读和搜索的 Markdown 文档。'
  };
  let owner=null,job=null,file=null,format='zip',expiry;
  const inputs=Object.entries(api.labels).map(([key,text])=>{
    const label=document.createElement('label'),box=document.createElement('input');
    box.type='checkbox';box.value=key;label.append(box,document.createTextNode(text));$('choices').append(label);
    box.onchange=count;return box;
  });
  const selected=()=>inputs.filter(box=>box.checked&&!box.disabled).map(box=>box.value);
  const statusText=text=>{$('status').textContent=text;};
  function count(){
    const n=selected().length;
    $('count').textContent='导出内容 · '+n+' 项';
    $('select').textContent=n===inputs.filter(b=>!b.disabled).length?'取消全选':'全选';
    $('generate').disabled=!n||!!job;
  }
  function choose(value){
    format=value;
    for(const el of panel.querySelectorAll('[data-format]'))el.setAttribute('aria-pressed',String(el.dataset.format===format));
    $('hint').textContent=types[format];
  }
  for(const el of panel.querySelectorAll('[data-format]'))el.onclick=()=>choose(el.dataset.format);
  $('select').onclick=()=>{
    const enable=inputs.some(b=>!b.disabled&&!b.checked);
    for(const b of inputs)b.checked=enable&&!b.disabled;
    count();
  };
  function invalidate(){
    const old=job;job=null;old?.abort();
    if(file)URL.revokeObjectURL(file.url);
    file=null;clearTimeout(expiry);
    save.removeAttribute('href');save.removeAttribute('download');
    $('totals').replaceChildren();$('issues').replaceChildren();$('filter').textContent='';
  }
  function stage(state){
    $('form').hidden=$('generate').hidden=state!=='select';
    $('result').hidden=$('again').hidden=state!=='ready';
    save.hidden=state!=='ready'||!file;
    $('cancel').hidden=state!=='busy';
    $('body').scrollTop=0;
    statusText('');
  }
  function select(reset){
    invalidate();stage('select');
    if(reset){
      for(const b of inputs){
        b.disabled=!owner&&b.value!=='settings';b.checked=!b.disabled;
      }
      choose('zip');$('private').checked=false;
    }
    $('private-row').hidden=!owner||!privacy.hasSensitive;
    $('scope').textContent=!owner?'当前只可导出本机设置。连接归汀后可选其他内容。':
      '仅整理当前账号的已保存内容，收藏包含本机收藏和小窝星标。长期记忆仅含已生效的普通条目。';
    $('lead').textContent='把归汀收进一个文件';
    $('description').textContent='在本机整理，生成后由你选择保存位置。';
    count();
  }
  function close(){invalidate();if(panel.open)panel.close();}
  $('open').onclick=()=>{
    if(privacy.busy||privacy.locked)return;
    select(true);panel.showModal();
  };
  $('close').onclick=close;
  panel.addEventListener('close',()=>{if(!panel.open)invalidate();});
  $('again').onclick=()=>select(false);
  $('cancel').onclick=()=>{select(false);statusText('已取消，未保存文件。');};
  for(const event of ['guiting:auth-change','guiting:privacy-change','pagehide'])
    window.addEventListener(event,close);
  document.addEventListener('visibilitychange',()=>{if(document.hidden)close();},true);
  window.addEventListener('guiting:page-change',()=>{if(panel.open)close();});
  async function settings(){
    await window.GuitingAppearance.ready;
    const root=document.documentElement.dataset;
    return {...window.GuitingAppearance.preferences(),theme:root.relicTheme==='clean'?'clean':'hannibal',
      cozy:root.homeMode==='cozy',nest:root.nest==='on',notificationMode:privacy.notificationMode,
      processMode:document.getElementById('process-mode').value==='technical'?'technical':'light',
      processTone:document.getElementById('process-tone').value==='on'?'on':'off'};
  }
  function ready(archive,blob,account){
    const partial=archive.issues.length>0;
    const any=Object.values(archive.counts).some(Boolean);
    const stamp=archive.createdAt.slice(0,19).replace(/[-:]/g,'').replace('T','-');
    const filename='guiting-'+stamp+'Z'+(partial?'-partial':'')+'.'+format;
    if(any||!partial){
      file={url:URL.createObjectURL(blob),account};
      save.href=file.url;save.download=filename;
      save.textContent=(partial?'保存已整理的部分':'保存到设备')+' · '+format.toUpperCase();
      expiry=setTimeout(()=>{if(file){select(false);statusText('下载已过期，请重新生成。');}},300000);
    }
    stage('ready');
    $('lead').textContent=partial?(any?'部分内容未能整理':'未能生成文件'):'文件已准备好';
    $('description').textContent=file?(blob.size<1048576?Math.ceil(blob.size/1024)+' KB':(blob.size/1048576).toFixed(1)+' MB')+
      ' · 5 分钟内可保存，关闭或离开页面后需重新生成。':'请确认连接后重试，或更改范围。';
    for(const [key,n] of Object.entries(archive.counts)){
      const row=document.createElement('div'),num=document.createElement('b');
      num.textContent=n;row.append(document.createTextNode(api.labels[key]),num);$('totals').append(row);
    }
    const details=Object.entries(archive.omitted).map(([k,n])=>api.labels[k]+' '+n+' 项');
    $('filter').textContent=(archive.sensitiveIncluded?'已选择包含敏感会话。':'未选择敏感会话。')+
      (details.length?'按保护规则过滤了'+details.join('、')+'。':'');
    for(const message of archive.issues){
      const li=document.createElement('li');li.textContent=message;$('issues').append(li);
    }
    if(file)save.focus({preventScroll:true});else $('again').focus();
  }
  save.onclick=event=>{
    if(!file||file.account!==owner||privacy.locked||privacy.busy||document.hidden||!panel.open){
      event.preventDefault();close();
    }
  };
  $('generate').onclick=async()=>{
    const keys=selected(),account=owner;
    if(!keys.length||job||file||!panel.open)return;
    const includeSensitive=!$('private-row').hidden&&$('private').checked;
    const controller=new AbortController();job=controller;
    const check=()=>{
      if(job!==controller||!panel.open||controller.signal.aborted||document.hidden||
         privacy.locked||privacy.busy)throw Error('cancelled');
      if(account!==owner)throw Error('account_changed');
    };
    async function read(path){
      check();
      const abort=new AbortController(),stop=()=>abort.abort();
      controller.signal.addEventListener('abort',stop,{once:true});
      const timer=setTimeout(stop,25000);
      try{
        const response=await account.request(path,{method:'GET',cache:'no-store',redirect:'error',signal:abort.signal});
        if([401,403].includes(response.status))throw Error('unauthorized');
        if(!response.ok)throw Error('unavailable');
        return await response.json();
      }catch(err){
        if(err.message==='401')throw Error('unauthorized');
        if(abort.signal.aborted&&!controller.signal.aborted)throw Error('timeout');
        throw err;
      }finally{clearTimeout(timer);controller.signal.removeEventListener('abort',stop);}
    }
    try{
      stage('busy');$('lead').textContent='正在整理';$('description').textContent='请保持页面打开。随时可以取消。';
      if(!await privacy.authorizeExport(includeSensitive)){
        if(job===controller)select(false);return;
      }
      check();
      const result=await api.collect({keys,includeSensitive},{
        read,check,settings,progress:statusText,sensitive:privacy.sensitive,hasSensitive:privacy.hasSensitive,
        favorites:()=>account.storage.loadFavorites(),validFavorite:window.GuitingHomeData.isFavorite
      });
      check();statusText('正在生成文件…');
      await new Promise(resolve=>setTimeout(resolve,20));check();
      const blob=api.encode(result,format);
      check();ready(result,blob,account);job=null;
    }catch(err){
      if(job!==controller)return;
      select(false);
      statusText(err.message==='too_large'?'内容较多，请分批勾选后导出。':
        err.message==='unauthorized'?'连接已失效，请重新登录。':'本次未生成文件，请重新核对设置和连接。');
    }
  };
  window.GuitingPortable=Object.freeze({bind(next){if(next!==owner){close();owner=next;}}});
})();
