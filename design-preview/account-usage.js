/* Foreground-only polling of the authenticated relay. Never stores account data. */
(() => {
  'use strict';
  const $=s=>document.querySelector(s), usage=window.GuitingUsage;
  let timer=null,controller=null,generation=0,lastAt=0,usageAt=0,status=null,tokens=null,error='',usageError='';
  const reveal=$('#quota-reveal'),card=$('#quota-card');
  const cozy=()=>document.documentElement.dataset.homeMode==='cozy';
  const allowed=()=>document.documentElement.dataset.nest!=='on'&&!window.GuitingPrivacy?.locked;
  const visible=()=>!document.hidden&&!$('#app-shell').hidden&&!$('#page-profile').hidden&&allowed()&&
    (!cozy()||card.hasAttribute('data-revealed'));
  const authenticated=()=>window.GuiTingProviderHost?.authenticated();
  const time=n=>new Date(n).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false});
  function clear(){generation++;controller?.abort();controller=null;clearTimeout(timer);status=tokens=null;lastAt=usageAt=0;error=usageError='';render();}
  function render(){
    $('#quota-refresh').disabled=!!controller||!authenticated()||!navigator.onLine;
    $('#quota-status').textContent=!authenticated()?'连接归汀后同步':error || (status?.connected===false?'尚未登录 Codex 账户':status?.connected?`Codex · ${status.plan_type || '已登录'}`:'等待同步');
    $('#quota-windows').replaceChildren();const rows=status?.connected===true?usage.windows(status):[];
    for(const row of rows){const card=document.createElement('div');card.className='quota-window';
      const title=document.createElement('strong');title.textContent=`${row.label} · ${row.name}`;
      const value=document.createElement('span');value.textContent=`已用 ${row.used}% · 剩余 ${Math.round((100-row.used)*100)/100}%`;
      const progress=document.createElement('progress');progress.max=100;progress.value=row.used;progress.setAttribute('aria-label',`${row.label}已用 ${row.used}%`);
      const reset=document.createElement('small');reset.textContent=row.resetsAt?`${time(row.resetsAt*1000)} 重置`:'重置时间未提供';card.append(title,value,progress,reset);$('#quota-windows').append(card);
    }
    $('#quota-weekly').hidden=rows.some(r=>r.weekly);$('#quota-weekly').textContent='每周额度 · 官方或当前后端尚未提供';
    $('#quota-tokens').replaceChildren();
    for(const [key,label]of [['lifetime_tokens','累计 Token'],['peak_daily_tokens','单日最高 Token'],['current_streak_days','连续使用天数']]){const term=document.createElement('dt'),value=document.createElement('dd');term.textContent=label;const n=usage.count(tokens?.[key]);value.textContent=n===null?'未提供':usage.format(n);$('#quota-tokens').append(term,value);}
    $('#quota-updated').textContent=[lastAt?`额度同步：${time(lastAt)}`:'额度尚未同步',usageAt?`用量同步：${time(usageAt)}`:'用量尚未同步',usageError].filter(Boolean).join(' · ');
  }
  async function get(path,signal){const response=await window.GuiTingProviderHost.request(path,{signal,cache:'no-store'});if(!response.ok)throw new Error('unavailable');const data=await response.json();if(!data||typeof data!=='object')throw new Error('invalid');return data;}
  async function refresh(){
    clearTimeout(timer);if(!visible()||!authenticated()||!navigator.onLine){render();return;}
    if(controller)return;
    const own=controller=new AbortController(),epoch=generation,timeout=setTimeout(()=>own.abort(),18000);render();
    try{
      const current=await get('/provider/status',own.signal);if(epoch!==generation)return;
      if(typeof current.connected!=='boolean')throw new Error('invalid_status');
      status=current;lastAt=current.connected&&usage.windows(current).length?Date.now():0;error=current.connected&&!lastAt?'已登录 Codex，官方暂未返回有效额度窗口':'';
      if(current.connected){try{const nextTokens=await get('/provider/usage',own.signal);if(epoch!==generation)return;tokens=nextTokens;usageAt=Date.now();usageError='';}catch{if(epoch===generation)usageError=usageAt?'用量同步失败，显示上次结果':'用量暂不可用';}}
      else{tokens=null;usageAt=0;usageError='';}
    }catch{if(epoch===generation)error='暂时无法同步，已有数值为上次结果';}
    finally{clearTimeout(timeout);if(epoch===generation){controller=null;render();if(visible()&&authenticated())timer=setTimeout(refresh,30000);}}
  }
  function visibility(){if(!visible()){clearTimeout(timer);generation++;controller?.abort();controller=null;}else void refresh();}
  $('#quota-refresh').onclick=()=>void refresh();
  // A one-visit disclosure never changes the saved quiet preference.
  function collapse(){
    card.removeAttribute('data-revealed');
    reveal.setAttribute('aria-expanded','false');
    reveal.hidden=!cozy()||!allowed();
    if(cozy())clear();
  }
  reveal.onclick=()=>{
    if(reveal.hidden||!allowed()||!cozy())return;
    if(card.hasAttribute('data-revealed')){collapse();return;}
    card.setAttribute('data-revealed','');
    reveal.setAttribute('aria-expanded','true');
    void refresh();
    reveal.scrollIntoView({block:'start'});
  };
  for(const event of ['guiting:page-change','guiting:home-mode','guiting:privacy-change'])
    window.addEventListener(event,()=>{collapse();visibility();});
  window.addEventListener('guiting:auth-change',()=>{collapse();if(!cozy())clear();void refresh();});
  window.addEventListener('guiting:profile-close',()=>{clear();void refresh();});
  window.addEventListener('guiting:reply-complete',()=>{if(visible()&&Date.now()-lastAt>5000)void refresh();});
  window.addEventListener('online',()=>void refresh());
  window.addEventListener('offline',()=>{generation++;controller?.abort();controller=null;clearTimeout(timer);error='当前离线，显示上次同步结果';render();});
  document.addEventListener('visibilitychange',()=>{if(document.hidden)collapse();visibility();});
  window.addEventListener('pagehide',()=>{collapse();generation++;controller?.abort();controller=null;clearTimeout(timer);});
  window.addEventListener('pageshow',visibility);collapse();render();void refresh();
})();
