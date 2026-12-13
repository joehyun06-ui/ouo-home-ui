/* A scoped conversation tree. Only an explicitly reviewed selection is writable. */
((root,factory)=>{
  const api=factory();
  if(typeof module==='object'&&module.exports)module.exports=api;
  else root.GuitingBranches=api.mount();
})(globalThis,()=>{
  'use strict';
  const kinds={main:'主线',unknown:'来源待核对',branch:'独立分支',edit:'编辑版本',regenerate:'回答版本'};
  const fields={recent:['结论','最近的事'],agreements:['设定','临时约定'],project:['项目进展','项目进度']};
  const keys=Object.keys(fields);
  const id=v=>typeof v==='string'&&/^[A-Za-z0-9][A-Za-z0-9._:-]{0,159}$/.test(v);
  const integer=v=>Number.isSafeInteger(v)&&v>=0;
  const text=(v,n)=>typeof v==='string'&&v.length<=2*n&&[...v].length<=n&&!/[\u0000-\u0008\u000b-\u001f\ud800-\udfff]/u.test(v);
  const point=v=>integer(v?.message_id)&&v.message_id>0&&['user','assistant'].includes(v.role);
  const contract=(v,provider)=>v?.ok===true&&v.contract_version===1&&['api','codex'].includes(provider)&&v.provider===provider;
  function check(ok){if(!ok)throw Error('branch_invalid');}
  function normalize(value,owner){
    check(contract(value,owner.provider)&&value.api_session===owner.id&&typeof value.partial==='boolean'&&
      Array.isArray(value.nodes)&&value.nodes.length>0&&value.nodes.length<=256);
    const nodes=new Map();
    for(const n of value.nodes){
      check(typeof n?.kind==='string'&&id(n.id)&&!nodes.has(n.id)&&id(n.root_id)&&text(n.title,1024)&&Object.hasOwn(kinds,n.kind));
      const parent=nodes.get(n.parent_id);
      if(!nodes.size)check(n.parent_id===null&&n.point===null&&['main','unknown'].includes(n.kind)&&n.id===n.root_id);
      else{
        check(parent&&(n.point===null||point(n.point)));
        check(n.kind==='branch'?n.root_id===n.id:['edit','regenerate'].includes(n.kind)&&n.root_id===parent.root_id);
      }
      nodes.set(n.id,{...n,number:nodes.size+1,depth:parent?parent.depth+1:0});
    }
    check(nodes.get(owner.id)?.root_id===owner.root);
    return {nodes,partial:value.partial};
  }
  function same(a,b){
    return !!a&&!!b&&['id','root_id','kind','parent_id','title'].every(k=>a[k]===b[k])&&
      (a.point===null?b.point===null:point(a.point)&&a.point.message_id===b.point?.message_id&&a.point.role===b.point?.role);
  }
  function review(v,provider,source,target){
    const notes=x=>x===null||x&&typeof x==='object'&&Object.keys(x).length===3&&keys.every(k=>text(x[k],1000));
    check(contract(v,provider)&&same(v.source,source)&&same(v.target,target)&&source.id!==target.id&&
      integer(v.source_revision)&&integer(v.target_revision)&&notes(v.suggestions)&&notes(v.current)&&
      typeof v.proof==='string'&&/^[a-f0-9]{64}$/.test(v.proof)&&Array.isArray(v.excerpts)&&v.excerpts.length<=12);
    if(source.root_id===target.root_id)check(v.suggestions===null&&v.source_revision===v.target_revision);
    let last=Infinity;
    for(const item of v.excerpts){
      check(point(item)&&item.message_id<last&&text(item.text,600)&&item.text.trim()&&typeof item.truncated==='boolean');
      last=item.message_id;
    }
    return v;
  }
  function preview(current,entries){
    check(current&&Object.keys(entries).every(k=>keys.includes(k)));
    const plan={entries:{},after:{},errors:{}};
    for(const [key,raw] of Object.entries(entries)){
      const value=raw.trim(),previous=current[key],after=[previous,value].filter(Boolean).join('\n');
      plan.after[key]=after;
      if(!value)plan.errors[key]='请填写要追加的内容';
      else if(('\n'+previous+'\n').includes('\n'+value+'\n'))plan.errors[key]='目标里已有这段内容';
      else if(!text(after,1000))plan.errors[key]=[...after].length>1000?'合并后超过 1,000 字，请缩短':'请去掉无效字符';
      else plan.entries[key]=value;
    }
    plan.ready=Object.keys(plan.entries).length>0&&!Object.keys(plan.errors).length;
    return plan;
  }
  function receipt(v,r,entries){
    check(v?.ok===true&&v.contract_version===1&&v.proof===r.proof&&v.target_id===r.target.id&&
      v.source_id===r.source.id&&v.root_id===r.target.root_id&&v.revision===r.target_revision+1&&
      Array.isArray(v.applied)&&JSON.stringify(v.applied)===JSON.stringify(Object.keys(entries).sort()));
  }
  function mount(){
    const $=s=>document.querySelector(s),dialog=$('#branch-dialog'),body=$('#branch-body'),status=$('#branch-status');
    const el=(tag,cls='',value='')=>{
      const n=document.createElement(tag);if(cls)n.className=cls;n.textContent=value;return n;
    };
    const action=(label,fn,cls='')=>{
      const b=el('button','branch-act '+cls,label);b.type='button';b.onclick=fn;return b;
    };
    const note=value=>el('p','branch-note',value);
    const strip=(...items)=>{const row=el('div','branch-strip');row.append(...items);return row;};
    const path=sid=>'/app/sessions/'+encodeURIComponent(sid);
    const title=n=>n.title||'新的日常';
    const short=n=>n.number+' · '+title(n);
    const role=p=>p.role==='user'?'提问':'回答';
    let ticket=0,owner,graph,timer;
    const valid=t=>t===ticket&&dialog.open&&owner?.isCurrent();
    function reset(){
      ++ticket;clearTimeout(timer);owner=null;graph=null;
      body.replaceChildren();status.textContent='';$('#branch-name').textContent='';
    }
    function close(){dialog.close();reset();}
    dialog.addEventListener('close',()=>{if(!dialog.open)reset();});
    window.addEventListener('guiting:auth-change',close);
    window.addEventListener('pagehide',close);
    function screen(label,s=''){
      ++ticket;clearTimeout(timer);body.inert=false;body.replaceChildren();status.textContent=s;
      $('#branch-title').textContent=label;dialog.scrollTop=0;
      return ticket;
    }
    function failed(t,reason){
      if(t!==ticket||!dialog.open)return;
      if(!owner.isCurrent()){close();return;}
      screen('分支与版本',reason);
      body.append(action('重新查看分支',load));
    }
    async function load(){
      const t=screen('分支与版本','正在核对分支起点…');
      if(!owner.isCurrent()){status.textContent='请联网后重新打开。';return;}
      try{
        const data=await owner.request(path(owner.id)+'/branch-map');
        if(!valid(t))return;
        graph=normalize(data,owner);
        render();
      }catch{failed(t,'暂时无法读取分支关系，请稍后再试。');}
    }
    async function budget(t,container){
      const line=note('正在读取上下文用量…');container.append(line);
      try{
        const v=await owner.request(path(owner.id)+'/context-budget');
        const update=()=>{
          if(!valid(t))return;
          const plan=window.GuitingContextStages.analyze(v,owner);
          container.replaceChildren();
          if(!plan.available){container.append(note(plan.reason));return;}
          const meter=el('progress','branch-meter');
          meter.max=v.context_window;meter.value=v.context_tokens;meter.setAttribute('aria-label','当前版本上下文占用');
          const fmt=n=>n.toLocaleString('zh-CN');
          container.append(note('已用 '+fmt(v.context_tokens)+' / '+fmt(v.context_window)+' Token'),meter,note(plan.reason));
          timer=setTimeout(update,Math.max(50,Date.parse(v.observed_at)+window.GuitingContextStages.MAX_AGE_MS+50-Date.now()));
        };
        update();
      }catch{if(valid(t))line.textContent='暂时无法确认上下文用量。';}
    }
    function render(message=''){
      const t=screen('分支与版本'),here=graph.nodes.get(owner.id);
      $('#branch-name').textContent=title(here);
      const header=el('div','branch-top'),stats=el('div','branch-stats');
      const jump=fn=>()=>{if(valid(t)){close();fn();}};
      header.append(strip(action('上下文用量',jump(owner.budget)),action('整理续窗包',jump(owner.continuation))),stats);
      body.append(header);void budget(t,stats);
      if(message){const success=el('p','branch-done',message);success.setAttribute('role','status');body.append(success);}
      if(graph.partial)body.append(note('这里只显示部分分支，已保留本次查看位置。'));
      if(here.root_id!==here.id)body.append(note('用量对应这里的消息版本，续窗包归属原对话。'));
      const list=el('ol','branch-list');list.setAttribute('aria-label','会话分支与版本');
      let depth=0;
      for(const n of graph.nodes.values()){
        const row=el('li','branch-row'),parent=graph.nodes.get(n.parent_id);
        const indent=Math.min(3,n.depth);
        if(indent>depth){row.classList.add('branch-deeper');row.append(el('span','branch-elbow'));}
        depth=indent;
        row.style.setProperty('--depth',indent);
        const head=el('div','branch-head'),badge=el('span','branch-kind',n.number+' · '+kinds[n.kind]);
        head.append(badge);
        if(n.id===owner.id){
          row.classList.add('branch-here');row.setAttribute('aria-current','location');
          head.append(el('span','branch-badge',owner.activeId===n.id?'当前位置':'本次查看'));
        }else if(n.id===owner.activeId)head.append(el('span','branch-badge','当前聊天'));
        row.append(head,el('h3','',title(n)));
        if(parent){
          const from='起点 · '+kinds[parent.kind]+' '+parent.number+' 的';
          if(n.point){
            const b=action(from+role(n.point)+' #'+n.point.message_id,()=>navigate(t,n,true),'branch-origin');
            b.title='定位到「'+title(parent)+'」的原消息';row.append(b);
          }else row.append(note(from+'原消息不可用'));
        }else if(n.kind==='unknown')row.append(note('原会话已移除或创建记录不足。'));
        const actions=strip();
        if(n.id!==owner.activeId)actions.append(action('切换到这里',()=>navigate(t,n,false)));
        if(n!==here)actions.append(action('选择合并',()=>inspect(t,n,here)));
        if(actions.childElementCount)row.append(actions);
        list.append(row);
      }
      body.append(list);
      if(graph.nodes.size===1)body.append(note('还没有可关联的分支或版本。可以在聊天里从一条消息创建分支。'));
      const current=list.querySelector('.branch-here');
      if(!message&&current.getBoundingClientRect().top>dialog.getBoundingClientRect().bottom-108)
        current.scrollIntoView({block:'center'});
    }
    async function navigate(t,n,locate){
      if(!valid(t))return;
      const token=++ticket;clearTimeout(timer);body.inert=true;status.textContent='正在核对位置…';
      try{
        const fresh=normalize(await owner.request(path(owner.id)+'/branch-map'),owner);
        if(!valid(token)){if(token===ticket)close();return;}
        check(same(fresh.nodes.get(n.id),n));
        const destination=locate?graph.nodes.get(n.parent_id):n;
        check(same(fresh.nodes.get(destination.id),destination));
        await owner.navigate(destination,locate?n.point.message_id:null,()=>token===ticket&&dialog.open);
        if(token===ticket)close();
      }catch(e){
        failed(token,e.message==='busy'?'有消息正在处理，结束后再切换。':'位置有变化或暂时无法打开，请重新核对。');
      }finally{if(ticket===token||!dialog.open)body.inert=false;}
    }
    async function inspect(t,source,target){
      if(!valid(t))return;
      const token=screen('选择合并','正在读取可选内容…');
      const url=path(target.id)+'/branch-merge/'+encodeURIComponent(source.id);
      try{
        const data=await owner.request(url);
        if(!valid(token)){if(token===ticket)close();return;}
        const r=review(data,owner.provider,source,target);
        const from=el('div','branch-route');
        from.append(note('从 · '+kinds[source.kind]),el('strong','',short(source)),
          note('追加到 · '+kinds[target.kind]),el('strong','',short(target)));
        status.textContent='';$('#branch-name').textContent='追加到「'+short(target)+'」 · '+kinds[target.kind];
        const back=action('返回分支',()=>{if(valid(token))render();});
        const swap=action('交换方向',()=>inspect(token,target,source));
        body.append(strip(back,swap),from);
        if(source.root_id===target.root_id)body.append(note('两个版本共用本窗状态。合并后的内容对这些版本都生效。'));
        if(!r.current){body.append(note('目标的本窗状态已关闭。请先在目标会话里开启。'));return;}
        const help='只追加勾选的内容，原消息不变。下次聊天时，模型会收到已启用的本窗状态。';
        body.append(note(help));
        if(r.excerpts.length)body.append(note('可选最近 12 条新消息中的文字，每条最多显示前 600 字。'));
        const form=el('div','branch-form context-form'),inputs=new Map();
        const submit=action('确认合并',save,'branch-submit');
        const banner=el('p','branch-result');banner.setAttribute('role','status');
        let frozen=false;
        function update(){
          const chosen={};
          for(const [key,x] of inputs){
            x.panel.hidden=!x.toggle.checked;
            if(x.toggle.checked)chosen[key]=x.area.value;
          }
          const plan=preview(r.current,chosen);
          for(const [key,x] of inputs){
            const after=plan.after[key]||'',error=plan.errors[key];
            const mark=x.panel.querySelector('.branch-mark');
            if(mark)mark.disabled=!x.area.value.trim()||/^【(关键决定|下一步)】/.test(x.area.value.trim());
            x.after.textContent=after||'尚未填写';
            x.count.textContent=error||[...after].length+' / 1,000 字';
            x.area.setAttribute('aria-invalid',String(!!error));
          }
          submit.disabled=!plan.ready||frozen;
          swap.disabled=Object.keys(chosen).length>0||frozen;
          return plan;
        }
        for(const key of keys){
          const [label,to]=fields[key],section=el('section','branch-field');
          const checkLabel=el('label','context-toggle'),toggle=el('input');
          toggle.type='checkbox';toggle.name=key;toggle.onchange=update;
          checkLabel.append(toggle,el('strong','',label),el('span','branch-note','追加到「'+to+'」'));
          const panel=el('div','branch-edit'),area=el('textarea');
          area.rows=2;area.spellcheck=false;area.autocomplete='off';
          area.placeholder='写下要追加的'+label;area.setAttribute('aria-label',label+'内容');area.oninput=update;
          const options=[];
          if(r.suggestions?.[key])options.push({label:'来源的'+to,text:r.suggestions[key]});
          for(const x of r.excerpts)options.push({label:role(x)+' #'+x.message_id+(x.truncated?'（仅前 600 字）':''),text:x.text});
          if(options.length){
            const picker=el('select'),quote=el('blockquote','branch-quote');
            picker.setAttribute('aria-label','为'+label+'选择来源');
            picker.append(el('option','','从来源中选取…'));
            for(const x of options)picker.append(el('option','',x.label+' · '+[...x.text].slice(0,16).join('')));
            const add=action('加入编辑框',()=>{
              area.value=[area.value.trim(),quote.textContent].filter(Boolean).join('\n');
              picker.selectedIndex=0;picker.onchange();update();area.focus();
            });
            picker.onchange=()=>{
              const item=options[picker.selectedIndex-1];
              quote.hidden=add.hidden=!item;quote.textContent=item?.text||'';
            };
            picker.onchange();panel.append(picker,quote,add);
          }
          const after=el('p','branch-after'),count=note('');
          panel.append(area);
          const marker={recent:'关键决定',project:'下一步'}[key];
          if(marker){
            const prefix='【'+marker+'】';
            const mark=action('标为'+marker,()=>{
              area.value=prefix+area.value.trim();update();area.focus();
            },'branch-mark');
            panel.append(mark);
          }
          panel.append(note('合并后的「'+to+'」'),after,count);
          section.append(checkLabel,panel);form.append(section);
          inputs.set(key,{toggle,panel,area,after,count});
        }
        body.append(form,submit,banner);update();
        async function save(){
          if(frozen||!valid(token))return;
          const plan=update();if(!plan.ready)return;
          frozen=true;form.inert=true;back.disabled=swap.disabled=submit.disabled=true;
          banner.textContent='正在保存…';
          try{
            const result=await owner.request(url,{method:'POST',headers:{'Content-Type':'application/json'},
              body:JSON.stringify({proof:r.proof,entries:plan.entries})});
            if(!valid(token)){if(token===ticket)close();return;}
            receipt(result,r,plan.entries);
            render('已将'+result.applied.map(k=>fields[k][0]).join('、')+'追加到「'+short(target)+'」。');
          }catch(e){
            if(!valid(token)){if(token===ticket)close();return;}
            back.disabled=false;form.inert=false;
            for(const control of form.querySelectorAll('button,input,select'))control.disabled=true;
            for(const control of form.querySelectorAll('textarea'))control.readOnly=true;
            banner.textContent=e.message==='409'?'内容已变化或有重复，这次没有追加。请复制需要的文字，返回后重新核对。':
              '保存结果未确认。请先核对目标的本窗状态，再决定是否重新合并。';
            banner.scrollIntoView({block:'nearest'});
          }
        }
      }catch{failed(token,'暂时无法核对两边的内容，请重新查看分支。');}
    }
    function open(target){
      reset();owner=target;$('#branch-name').textContent=target.title||'新的日常';
      if(!dialog.open)dialog.showModal();
      void load();
    }
    return Object.freeze({open,close});
  }
  return {normalize,review,preview,receipt,mount};
});
