/* One conversation, one revision. The header never shows arbitrary private text. */
(() => {
  'use strict';
  const $=s=>document.querySelector(s), ui=window.GuitingPreview;
  const paths={
    natural:'M3 12c2-8 5 8 9 0s7 8 9 0',
    comfort:'M12 20S2 14 2 8.5C2 3 9 2 12 7c3-5 10-4 10 1.5C22 14 12 20 12 20Z',
    talk:'M4 5h16v12H9l-5 4V5Zm4 4h8m-8 4h5',
    work:'m8 7-5 5 5 5m8-10 5 5-5 5m-2-14-4 18',
    play:'m10 3 2 6 6 2-6 2-2 6-2-6-6-2 6-2 2-6Zm9 12v6m-3-3h6M18 3v4m-2-2h4',
    quiet:'M20 15.5A9 9 0 0 1 8.5 4 9 9 0 1 0 20 15.5ZM17 3v6m-3-3h6',
    write:'M3 21 17 7M7 17c0-6 3-12 14-14 0 10-6 14-14 14Zm5-5 1-5m2 2 5-1'
  };
  const presetIds=Object.keys(paths).slice(1);
  const aliases=new Map([['安慰 / 抱抱','安慰'],['安静陪着','安静陪伴'],['写作/AU','写作 / AU']]);
  const canonical=s=>aliases.get(s)??s;
  const valid=(s,max)=>typeof s==='string'&&[...s].length<=max&&!/[\x00-\x08\x0b-\x1f\ud800-\udfff]/u.test(s);
  let catalog=[];
  const cue=name=>catalog.find(p=>p.name===canonical(name))?.cue||'';
  function checked(v,target){
    if(v?.ok!==true||v.contract_version!==1||v.api_session!==target.id||v.root_id!==target.root||
       !Number.isSafeInteger(v.revision)||v.revision<0||typeof v.state_enabled!=='boolean'||
       typeof v.capsule_enabled!=='boolean'||!valid(v.mode,80)||canonical(v.mode)!==v.selected||
       (!v.revision&&(v.mode||!v.state_enabled||!v.capsule_enabled))||
       !Array.isArray(v.presets)||v.presets.length!==presetIds.length||
       !v.presets.every((p,i)=>p?.id===presetIds[i]&&valid(p.name,12)&&p.name.trim()&&valid(p.cue,80)&&p.cue.trim())||
       new Set(v.presets.map(p=>p.name)).size!==presetIds.length)throw Error('invalid');
    return v;
  }
  function symbol(id){
    const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
    const path=document.createElementNS(svg.namespaceURI,'path');
    svg.setAttribute('aria-hidden','true');svg.setAttribute('viewBox','0 0 24 24');
    path.setAttribute('d',paths[id]);svg.append(path);return svg;
  }
  function create(resolve){
    const trigger=$('#chat-mode'),tool=$('#mode-tool'),dialog=$('#mode-dialog'),list=$('#mode-options');
    const alert=$('#mode-alert'),retry=$('#mode-refresh'),close=$('#mode-close'),pause=$('#mode-paused');
    const other=$('#mode-other'),custom=$('#mode-text'),save=$('#mode-save');
    const active=v=>v.capsule_enabled&&v.state_enabled;
    const customMode=v=>!!v.selected&&!v.presets.some(p=>p.name===v.selected);
    const same=(a,b)=>!!a&&!!b&&a.owner===b.owner&&a.id===b.id&&a.root===b.root;
    const channel=(()=>{try{return new BroadcastChannel('guiting-mode-change-v1');}catch{return null;}})();
    let current=null,confirmed=null,seq=0,scheduled,pending=null,writing=false,firstValue='',stale=false,paused=false;
    function dirty(){return dialog.open&&custom.value!==firstValue;}
    function locked(){
      dialog.dataset.busy=String(writing||dirty());
      close.disabled=writing;save.disabled=!!pending||!confirmed||!custom.value.trim()||!valid(custom.value.trim(),80);
      custom.readOnly=writing;list.inert=!!pending||!confirmed;
      $('#mode-settings').disabled=writing;
      $('#mode-count').textContent=[...custom.value.trim()].length+' / 80';
      $('#mode-count').dataset.invalid=String(!valid(custom.value.trim(),80));
    }
    function header(){
      const v=confirmed;
      trigger.hidden=tool.hidden=!current;
      const label=!v?'会话温度':!active(v)?'已暂停':customMode(v)?'自定义':v.selected||'自然聊天';
      trigger.querySelector('span').textContent=label;tool.querySelector('small').textContent=v?label:'';
      trigger.title=v?'会话温度 · '+label:'会话温度';
      trigger.setAttribute('aria-label',trigger.title);
      trigger.dataset.chosen=String(!!v?.mode&&active(v));
    }
    function clearSheet(){
      list.replaceChildren();custom.value=firstValue='';other.open=false;
      other.hidden=pause.hidden=retry.hidden=true;
      alert.textContent=$('#mode-session').textContent=$('#mode-paused span').textContent='';
      locked();
    }
    function reset(){
      clearTimeout(scheduled);++seq;pending?.abort();pending=null;writing=stale=false;
      current=confirmed=null;catalog=[];dialog.close();clearSheet();header();
    }
    function item(id,name,description,value,chosen){
      const b=document.createElement('button'),line=document.createElement('span');
      const strong=document.createElement('strong'),text=document.createElement('small');
      b.type='button';b.dataset.mode=id;b.setAttribute('aria-pressed',String(chosen));
      strong.textContent=name;text.textContent=description;line.append(symbol(id),strong);
      if(chosen)line.append(ui.icon('check'));
      b.append(line,text);b.onclick=()=>void choose(value);list.append(b);
    }
    function paint(v,keepText=false){
      if(!dialog.open)return;
      list.replaceChildren();alert.textContent='';retry.hidden=true;
      pause.hidden=active(v);$('#mode-paused span').textContent=active(v)?'':
        (v.capsule_enabled?'本窗状态':'状态胶囊')+'已关闭。可以保存选择，重新开启后才生效。';
      item('natural','自然聊天','跟着话题走，不指定互动方式。','',!v.mode);
      for(const p of v.presets)item(p.id,p.name,p.cue,p.name,p.name===v.selected);
      const own=customMode(v);
      other.hidden=false;other.querySelector('summary').textContent=own?'自定义 · 已选择':'自定义';
      firstValue=own?v.mode:'';
      if(!keepText){custom.value=firstValue;other.open=own;}
      else if(custom.value!==firstValue){
        other.open=true;alert.textContent='已核对最新设置。输入的内容仍在，确认后再保存。';
      }
      locked();
    }
    function failed(message){
      confirmed=null;header();list.replaceChildren();pause.hidden=true;
      if(dialog.open){alert.textContent=message;retry.hidden=false;}
      locked();
    }
    async function exchange(value){
      const t=current;
      if(!t||!same(t,resolve())||writing)return;
      const before=confirmed,write=value!==undefined;
      if(write&&(!before||pending))return;
      clearTimeout(scheduled);
      const stamp=++seq;
      pending?.abort();pending=null;
      if(!t.online||!navigator.onLine){failed('离线时不能更改会话温度。联网后请重新核对。');return;}
      const controller=pending=new AbortController();
      const timeout=setTimeout(()=>controller.abort(),15000);
      writing=write;locked();
      if(dialog.open){alert.textContent=write?'正在保存…':'正在读取这段对话的设置…';retry.hidden=true;}
      try{
        const r=await t.request('/app/sessions/'+encodeURIComponent(t.id)+'/context/mode',{
          signal:controller.signal,cache:'no-store',redirect:'error',
          ...(write?{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({
            root_id:t.root,revision:before.revision,mode:value
          })}:{})
        });
        if(!r.ok)throw Error(String(r.status));
        const result=checked(await r.json(),t);
        if(stamp!==seq||!same(t,resolve()))return;
        if(write&&(result.mode!==value||result.revision!==before.revision+1||
            result.state_enabled!==before.state_enabled||result.capsule_enabled!==before.capsule_enabled))throw Error('unconfirmed');
        catalog=result.presets;confirmed=result;header();stale=false;
        if(!write){paint(result,dirty());return;}
        dialog.close();clearSheet();
        try{channel?.postMessage('refresh');}catch{}
        ui.toast(!active(result)?'已保存，当前仍暂停':!result.mode?'已恢复自然聊天':
          '下条消息起 · '+(customMode(result)?'自定义':result.selected));
      }catch(e){
        if(stamp!==seq||!same(t,resolve()))return;
        failed(e.message==='409'?'本窗设置已在别处更新。请重新核对后再选择。':
          write?'暂时不能确认是否保存成功。请先核对，避免重复提交。':'暂时读不到会话温度，请联网后重试。');
      }finally{
        clearTimeout(timeout);
        if(stamp===seq){pending=null;writing=false;locked();}
      }
    }
    // Login, session selection and the first render can arrive together. Coalesce
    // passive reads. An explicit open always reads immediately and cancels this one.
    function refreshHeader(){
      clearTimeout(scheduled);
      if(paused)return;
      if(!current.online){void exchange();return;}
      scheduled=setTimeout(()=>{
        if(!paused&&!document.hidden&&!dialog.open&&!writing)void exchange();
      },120);
    }
    function sync(force=false){
      const next=resolve();
      if(!same(next,current)){
        if(current||confirmed)reset();
        if(!next)return;
        current=next;header();refreshHeader();return;
      }
      const changed=next.online!==current.online;
      current=next;
      if(!changed&&!force)return;
      if(writing||dialog.open){stale=true;return;}
      refreshHeader();
    }
    async function choose(value){
      if(!confirmed||writing||pending||!dialog.open||!same(resolve(),current))return;
      if(dirty()&&value!==custom.value.trim()&&!confirm('放弃尚未保存的自定义内容吗？'))return;
      if(value===confirmed.mode){dialog.close();return;}
      await exchange(value);
    }
    function open(){
      sync();
      if(!current||dialog.open||writing)return;
      clearSheet();$('#mode-session').textContent=current.title;
      dialog.showModal();$('#mode-scroll').scrollTop=0;$('#mode-heading').focus({preventScroll:true});
      void exchange();
    }
    function dismiss(){
      if(writing||dirty()&&!confirm('放弃尚未保存的自定义内容吗？'))return false;
      dialog.close();return true;
    }
    trigger.onclick=tool.onclick=open;close.onclick=dismiss;
    retry.onclick=()=>void exchange();
    $('#mode-settings').onclick=()=>{if(same(resolve(),current)&&dismiss())current.settings();};
    custom.addEventListener('input',locked);
    $('#mode-form').onsubmit=e=>{e.preventDefault();if(!save.disabled)void choose(custom.value.trim());};
    dialog.addEventListener('cancel',e=>{e.preventDefault();dismiss();});
    dialog.addEventListener('close',()=>{if(dialog.open)return;clearSheet();if(stale){stale=false;sync(true);}});
    $('#context-dialog').addEventListener('close',()=>sync(true));
    window.addEventListener('guiting:auth-change',e=>{if(!e.detail?.connected)reset();else sync();});
    window.addEventListener('guiting:page-change',()=>sync());
    document.addEventListener('visibilitychange',()=>{if(!document.hidden)sync(true);});
    window.addEventListener('guiting:pause-background-reads',event=>{
      paused=event.detail;
      if(!paused){
        sync(true);
        if(dialog.open&&!writing&&!pending)void exchange();
        return;
      }
      clearTimeout(scheduled);
      if(!writing&&pending){++seq;pending.abort();pending=null;locked();}
    });
    if(channel)channel.onmessage=()=>sync(true);
    header();
    return {sync,prepareUpdate(){if(writing||dirty())throw Error('mode_busy');}};
  }
  window.GuitingMood=Object.freeze({create,cue});
})();
