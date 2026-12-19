/* The page holds one authenticated view in memory. Never cache these responses or drafts. */
(()=>{
  'use strict';
  const $=id=>document.getElementById('moment-'+id);
  const dialog=$('dialog'),body=$('body'),labels={desire:'性欲',arousal:'生理兴奋',receive_touch:'想被触碰',give_touch:'想主动触碰',thought:'想法',masturbation:'自慰状态'};
  const scales=Object.keys(labels).slice(0,4),states={none:'没有',thinking:'想过',wanting:'想要',active:'进行中',finished:'已结束'};
  const sides={user:'我的自报',ai:'对方自报',xinchao:'心潮推测'},ns='http://www.w3.org/2000/svg';
  let host,receipt,request,screen,draft,busy=false,conflict=false,days=1,metric='desire';
  const node=(tag,text='',cls='')=>{const e=document.createElement(tag);e.textContent=text;if(cls)e.className=cls;return e;};
  const row=(...items)=>{const e=node('div','','mo-row');e.append(...items);return e;};
  const button=(text,fn,id)=>{const e=node('button',text);e.type='button';if(id)e.id='moment-'+id;e.onclick=fn;return e;};
  function svg(tag,attrs){
    const el=document.createElementNS(ns,tag);
    for(const [key,v] of Object.entries(attrs))el.setAttribute(key,v);
    return el;
  }
  const paths={
    lock:'M6 10v-3a6 6 0 0 1 12 0v3M4 10h16v12H4ZM12 15v3',
    edit:'M15 5l4 4M4 20l5-1L21 7l-4-4L5 15Z',
    wave:'M0 14Q6 4 12 14T24 14T36 14M0 20Q6 10 12 20T24 20T36 20M0 8Q6 -2 12 8T24 8T36 8',
    user:'M28 1Q30 24 54 28Q30 30 28 55Q26 30 2 28Q26 25 28 1ZM9 9Q28 25 47 9Q31 28 47 47Q28 31 9 47Q25 28 9 9Z',
    ai:'M36 6a22 22 0 1 0 13 30A20 20 0 0 1 36 6ZM42 7Q43 18 53 19Q43 20 42 31Q41 20 31 19Q41 18 42 7Z'
  };
  function icon(type){
    const imgMap={user:'relic-assets/moment_me_wings.jpg',ai:'relic-assets/moment_ai_statue.png',wave:'relic-assets/moment_xinchao_hands.jpg'};
    if(imgMap[type]){
      const im=document.createElement('img');
      im.src=imgMap[type];im.alt='';im.setAttribute('aria-hidden','true');im.className='mo-'+type;
      return im;
    }
    const art=['user','ai'].includes(type);
    const s=svg('svg',{viewBox:art?'0 0 56 56':type==='wave'?'0 0 36 26':'0 0 24 24','aria-hidden':true,class:'mo-'+type});
    if(art){
      s.append(svg('circle',{cx:28,cy:28,r:26,'stroke-dasharray':'0.6 3.5',opacity:.8}));
      if(type==='user')s.append(svg('circle',{cx:28,cy:28,r:19,opacity:.75}));
      else s.append(svg('path',{d:'M24 7Q1 27 24 48M18 11Q5 28 18 44',opacity:.65}));
    }
    s.append(svg('path',{d:paths[type]}));return s;
  }
  const say=text=>{$('status').textContent=text;};
  const caption=text=>node('p',text,'mo-caption');
  const time=t=>new Date(t).toLocaleString('zh-CN',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false});
  const empty=()=>({value:null,visibility:'shared'});
  const validTime=t=>Number.isSafeInteger(t)&&t>0&&Number.isFinite(+new Date(t));
  function valid(r){
    if(!r?.ok||r.contract_version!==1||!validTime(r.now)||!/^[0-9a-f]{32}$/.test(r.relationship_id)||
       receipt&&receipt.relationship_id!==r.relationship_id||!['received','unavailable','ready','disabled'].includes(r.xinchao))return false;
    for(const side of ['user','ai']){
      const card=r.cards[side];
      if(side==='user'&&(!Number.isSafeInteger(card.revision)||card.revision<0))return false;
      if(card.updated_at!==null&&(!validTime(card.updated_at)||card.updated_by!==side))return false;
      for(const [key,f] of Object.entries(card.fields)){
        if(!Object.hasOwn(labels,key)||!validTime(f.at)||!['shared','private'].includes(f.visibility)||
            side==='ai'&&(f.visibility!=='shared'||f.value===null))return false;
        if(f.value===null)continue;
        if(scales.includes(key)?!Number.isInteger(f.value)||f.value<0||f.value>10:
          key==='thought'?typeof f.value!=='string'||[...f.value].length>160:!Object.hasOwn(states,f.value))return false;
      }
    }
    for(const side of Object.keys(sides))for(const [key,points] of Object.entries(r.series[side])){
      if(!scales.includes(key)||side==='xinchao'&&key!=='desire'||side==='ai'&&!r.cards.ai.fields[key]||
         !Array.isArray(points)||points.length>256||points.some(([t,v])=>!validTime(t)||v!==null&&!(Number.isFinite(v)&&v>=0&&v<=10)))return false;
    }
    return true;
  }
  function show(next){
    screen=next;body.replaceChildren();body.scrollTop=0;say('');
    $('title').textContent={main:'此刻',edit:'我的此刻',history:'回看',load:'此刻'}[next];
    $('actions').hidden=next!=='edit';$('history').hidden=next!=='main';
    $('title').focus({preventScroll:true});
  }
  function decorate(el,item){
    if(item?.visibility==='private'){
      el.append(icon('lock'),node('span','仅自己','sr-only'));
      el.title='仅自己';
    }
    return el;
  }
  function card(side){
    const mine=side==='user',v=receipt.cards[side],fields=v.fields;
    const panel=node('section','','mo-card'),info=node('div'),by=node('div','','mo-by');
    panel.dataset.side=side;
    info.append(node('h3',mine?'我':'对方'),node('small',v.updated_at?
      (mine?'我':'AI')+' 自报 · '+time(v.updated_at):mine?'自己填写':'AI 自报'));
    by.append(icon(side),info);
    const top=row(by);
    if(mine){
      const b=button(v.updated_at?'编辑':'记录',edit,'edit');b.prepend(icon('edit'));top.append(b);
    }
    panel.append(top);
    if(!Object.values(fields).some(f=>f.value!==null)){
      panel.append(node('p',mine?'还没写下什么。想记的时候，写一两句就好。':'还没有可以分享的状态。','mo-empty'));
      return panel;
    }
    if(fields.thought?.value)panel.append(decorate(node('p',fields.thought.value,'mo-thought'),fields.thought));
    const grid=node('div','','mo-scales');
    for(const key of scales){
      const f=fields[key],val=f?.value;
      if(!mine&&val==null)continue;
      const cell=node('div','','mo-scale'),bar=node('div','','mo-bar'),ink=node('i');
      const number=node('b',val??'—');
      number.setAttribute('aria-label',val==null?'未记录':val+' / 10');
      cell.append(row(decorate(node('span',labels[key]),f),number));
      ink.style.width=(val??0)*10+'%';bar.append(ink);cell.append(bar);grid.append(cell);
    }
    if(grid.childElementCount)panel.append(grid);
    const f=fields.masturbation;
    if(mine||f){
      const sub=row(decorate(node('span',labels.masturbation),f),node('strong',states[f?.value]??'未记录'));
      sub.classList.add('mo-state');panel.append(sub);
    }
    return panel;
  }
  function main(message=''){
    draft=null;conflict=false;show('main');
    body.append(card('user'),card('ai'));
    const source=node('section','','mo-source'),h=node('h3','心潮推测'),last=receipt.series.xinchao.desire?.at(-1);
    h.prepend(icon('wave'));
    const title=row(h);
    if(receipt.xinchao!=='disabled')title.append(button('读取心潮',()=>load('POST'),'sample'));
    source.append(title);
    if(last)source.append(node('p','情欲驱力  '+Number(last[1].toFixed(2))+' / 10  ·  '+time(last[0])));
    source.append(caption(({disabled:'还没连接心潮。你们仍可以各自记录。',unavailable:'暂时读不到心潮。已保留之前的记录。',
      ready:'只在你点按时读取情欲驱力。',received:'只显示模拟的情欲驱力，和自报分开。'})[receipt.xinchao]));
    body.append(source,row(caption('自报范围 0–10。状态不代表同意。'),button('刷新',()=>load(),'refresh')));
    say(message);
  }

  function edit(){
    if(busy)return;
    show('edit');
    draft={};
    body.append(caption('只填想记的部分。默认双方可见，点每项右侧可改为仅自己。'));
    for(const key of [...scales,'thought','masturbation']){
      const original=receipt.cards.user.fields[key]||empty();
      const f=draft[key]={field:key,value:original.value,visibility:original.visibility};
      const item=node('div','','mo-record'),title=node('label',labels[key]);
      title.htmlFor='moment-'+key;
      const visibility=button('',()=>{
        f.visibility=f.visibility==='shared'?'private':'shared';paint();controls();
      },key+'-privacy');
      function paint(){
        const priv=f.visibility==='private';
        visibility.textContent=priv?'仅自己':'双方可见';
        visibility.setAttribute('aria-label',labels[key]+' · '+visibility.textContent);
        visibility.setAttribute('aria-pressed',priv);
        if(priv)visibility.prepend(icon('lock'));
      }
      paint();item.append(row(title,visibility));
      let input;
      if(scales.includes(key)){
        input=node('input');input.type='range';input.min='0';input.max='10';input.step='1';
        const readout=node('output'),clear=button('清空',()=>{f.value=null;draw();controls();});
        clear.setAttribute('aria-label','清空'+labels[key]);
        function draw(){
          input.value=f.value??0;readout.textContent=f.value??'—';clear.disabled=f.value===null;
          input.dataset.empty=String(f.value===null);
          input.setAttribute('aria-valuetext',f.value===null?'未记录':f.value+' / 10');
        }
        input.oninput=()=>{f.value=Number(input.value);draw();controls();};
        input.onclick=()=>{if(f.value===null)input.oninput();};
        draw();item.append(row(readout,input,clear));
      }else if(key==='thought'){
        input=node('textarea');input.rows=2;input.value=f.value??'';input.placeholder='此刻在想什么？写一两句。';
        input.autocomplete='off';input.spellcheck=false;
        const count=node('small');
        function changed(){
          f.value=input.value.trim()||null;
          count.textContent=[...input.value].length+' / 160';
          controls();
        }
        input.oninput=changed;changed();item.append(input,count);
      }else{
        input=node('select');
        for(const [id,name] of Object.entries({'':'未记录',...states}))input.add(new Option(name,id));
        input.value=f.value??'';input.onchange=()=>{f.value=input.value||null;controls();};item.append(input);
      }
      input.id=title.htmlFor;body.append(item);
    }
    if(scales.some(key=>receipt.cards.user.fields[key]?.value!=null)){
      const label=node('label','数值没变的项目，也记一次','mo-repeat'),check=node('input');
      check.id='moment-repeat';check.type='checkbox';check.onchange=controls;
      label.prepend(check);body.append(label);
    }
    body.append(caption('改为仅自己后，对方也看不到这一项过去的曲线。已被读过的内容无法撤回。'));
    controls();
  }
  function changes(){
    return Object.values(draft||{}).filter(f=>{
      const old=receipt.cards.user.fields[f.field]||empty();
      return old.value!==f.value||old.visibility!==f.visibility||
        (scales.includes(f.field)&&f.value!==null&&$('repeat')?.checked);
    });
  }
  function controls(){
    $('back').disabled=$('cancel').disabled=busy;
    $('history').disabled=busy;
    $('save').disabled=busy||!host?.online||!draft||conflict||!changes().length;
    dialog.dataset.busy=String(busy||!!changes().length);
  }
  $('save').onclick=()=>{
    const text=draft.thought.value||'';
    if([...text].length>160||text.split(/[。？！!?\n]+|(?<!\d)\.+(?!\d)/u).filter(p=>p.trim()).length>2){
      say('请把想法写成一两句，最多 160 个字。');$('thought').focus();return;
    }
    void load('PATCH');
  };

  function history(){
    show('history');
    const tabs=node('div','','mo-tabs'),select=node('select'),chart=node('div');
    for(const n of [1,7]){
      const b=button(n===1?'24 小时':'7 天',()=>{days=n;plot();});
      tabs.append(b);
    }
    select.setAttribute('aria-label','回看项目');
    for(const key of scales)select.add(new Option(labels[key],key));
    select.value=metric;select.onchange=()=>{metric=select.value;plot();};
    body.append(tabs,select,chart);
    function plot(){
      [...tabs.children].forEach((b,i)=>b.setAttribute('aria-pressed',days===[1,7][i]));
      const end=receipt.now,span=days*86400000,start=end-span;
      const x=t=>32+Math.min(1,(t-start)/span)*292,y=v=>174-15.8*v;
      const picture=svg('svg',{viewBox:'0 0 340 214',class:'mo-plot',role:'img',
        'aria-label':labels[metric]+'变化，具体时间和数值见下方记录'});
      const key=node('div','','mo-key'),all=[];
      function label(px,py,v,anchor){
        const t=svg('text',{x:px,y:py,'text-anchor':anchor});t.textContent=v;picture.append(t);
      }
      for(const n of [0,2,4,6,8,10]){
        picture.append(svg('path',{d:'M32 '+y(n)+'H324',class:'mo-grid'}));label(19,y(n)+4,n,'end');
      }
      for(let i=0;i<=4;i++){
        const t=start+i*span/4;
        label(x(t),200,i===4?'现在':time(t).slice(...(days===1?[-5]:[0,5])),i===4?'end':i?'middle':'start');
      }
      for(const [side,name] of Object.entries(sides)){
        const points=(receipt.series[side][metric]||[]).filter(([t])=>t>=start);
        if(!points.some(([,v])=>v!==null))continue;
        const series=svg('g',{'data-side':side}),legend=node('span',name);
        legend.dataset.side=side;key.append(legend);
        const dotted={user:'none',ai:'6 4',xinchao:'1 5'}[side];
        let segment=[];
        const flush=()=>{
          if(segment.length>=2)series.append(svg('polyline',{points:segment.join(' '),'stroke-dasharray':dotted}));
          segment=[];
        };
        for(const [t,v] of points){
          if(v===null){flush();continue;}
          segment.push(x(t)+','+y(v));all.push({side,t,v});
        }
        flush();
        for(const [t,v] of points)if(v!==null){
          const point=svg('circle',{cx:x(t),cy:y(v),r:3.5}),title=svg('title',{});
          title.textContent=name+' · '+time(t)+' · '+v;point.append(title);series.append(point);
        }
        picture.append(series);
      }
      chart.replaceChildren();
      if(!all.length){
        chart.append(node('p','这段时间还没有可看的记录。','mo-empty'));return;
      }
      chart.append(key,picture,caption('圆点是记录时间，连线只帮助阅读。'+
        (metric==='desire'&&receipt.series.xinchao.desire?.length?'心潮情欲驱力按 0–10 显示，独立于双方自报。':'')));
      const detail=node('details'),list=node('ul');
      detail.append(node('summary','查看记录（'+all.length+'）'),list);
      for(const {side,t,v} of all.sort((a,b)=>b.t-a.t)){
        const item=node('li');item.dataset.side=side;
        item.append(row(node('time',time(t)),node('span',sides[side]),node('b',String(v))));
        list.append(item);
      }
      chart.append(detail);
    }
    plot();
  }
  $('history').onclick=history;
  async function load(method='GET'){
    if(!dialog.open||busy||!host)return;
    const save=method==='PATCH',read=method==='GET',h=host,controller=new AbortController();
    const timer=setTimeout(()=>controller.abort(),12000);
    busy=true;request=controller;
    if(!receipt)show('load');
    say(save?'正在保存…':read?'正在读取…':'正在读取心潮…');
    body.inert=true;controls();
    try{
      if(!host.online||!navigator.onLine)throw Error('offline');
      const payload=read?null:{relationship_id:receipt.relationship_id,...(save?
        {revision:receipt.cards.user.revision,changes:changes()}:{})};
      const response=await h.request('/app/moment'+(method==='POST'?'/xinchao':''),
        {method,cache:'no-store',redirect:'error',signal:controller.signal,...(payload?
          {headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)}:{})});
      if(!response.ok)throw Error(String(response.status));
      const value=await response.json();
      if(request!==controller)return;
      if(!valid(value)||save&&value.cards.user.revision!==payload.revision+1)throw Error('invalid');
      receipt=value;
      if(screen==='history')history();else main(save?'已保存。':'');
    }catch(error){
      if(request!==controller)return;
      if(save){
        conflict=error.message!=='400'&&error.message!=='offline';
        say(error.message==='409'?'另一端已更新。请先核对最新记录。':
          error.message==='400'?'请核对数值和想法是否符合要求。':
          error.message==='offline'?'离线中，修改留在当前页面。':'未确认保存结果，请先核对记录。');
        if(conflict)$('status').append(button('重新核对',()=>{
          if(!confirm('重新读取会放弃当前编辑。继续吗？'))return;
          draft=null;receipt=null;void load();
        },'reload'));
      }else{
        receipt=null;show('load');say(error.message==='offline'?'连上网络后再查看此刻。':'暂时读不到此刻。');
        body.append(button('重新读取',()=>load(),'retry'));
      }
    }finally{
      clearTimeout(timer);
      if(request===controller){request=null;busy=false;body.inert=false;controls();}
    }
  }
  function clear(){
    request?.abort();request=null;receipt=draft=null;busy=conflict=false;
    body.inert=false;body.replaceChildren();say('');dialog.close();controls();
  }
  function back(){
    if(busy||changes().length&&!confirm('放弃还没保存的修改？'))return;
    if(screen==='edit'||screen==='history'){
      const stale=conflict;main();controls();if(stale)void load();
    }else clear();
  }
  function open(){
    if(!host||dialog.open)return false;
    dialog.showModal();void load();return true;
  }
  $('open').onclick=open;
  $('back').onclick=$('cancel').onclick=back;
  dialog.addEventListener('cancel',e=>{e.preventDefault();back();});
  dialog.addEventListener('close',()=>{if(!dialog.open&&receipt)clear();});
  function reset(){host=null;clear();$('open').hidden=true;}
  function refresh(){
    if(dialog.open&&!draft&&!busy&&host?.online)void load();
  }
  function sync(next){
    if(host&&host.owner!==next.owner)reset();
    const reconnected=host&&!host.online&&next.online;
    host=next;$('open').hidden=false;controls();
    if(reconnected)refresh();
  }
  window.addEventListener('guiting:auth-change',e=>{if(!e.detail?.connected)reset();});
  window.addEventListener('guiting:reply-complete',refresh);
  window.addEventListener('pagehide',clear);
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)refresh();});
  window.GuitingMoment=Object.freeze({sync,open,prepareUpdate(){if(busy||changes().length)throw Error('moment_busy');}});
})();
