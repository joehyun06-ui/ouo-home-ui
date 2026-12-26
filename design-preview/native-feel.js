/* Mobile presentation only. Navigation, prompts and data stay with their owners. */
(()=>{
  'use strict';
  const el=id=>document.getElementById(id);
  const small=matchMedia('(max-width:760px)');
  const quiet=matchMedia('(prefers-reduced-motion: reduce)');
  const enabled=()=>!quiet.matches&&!document.hidden&&typeof Element.prototype.animate==='function';
  const ease='cubic-bezier(.2,.75,.22,1)';
  const effects=new Map();
  function stop(node){
    const old=effects.get(node);
    if(old){effects.delete(node);old.cancel();}
  }
  function play(node,frames,ms,curve=ease){
    if(!node)return Promise.resolve(false);
    stop(node);
    if(!enabled()||!node.isConnected)return Promise.resolve(true);
    let a;
    try{a=node.animate(frames,{duration:ms,easing:curve});}
    catch{return Promise.resolve(true);}
    effects.set(node,a);
    return a.finished.then(()=>true,()=>false).then(done=>{
      if(effects.get(node)!==a)return false;
      effects.delete(node);return done;
    });
  }

  // Leave the input and selection to the IME. Even a background render
  // (e.g. arriving chat history) should filter by the last committed text.
  const searches=new WeakMap();
  function searchValue(field){
    const s=searches.get(field);
    return s?.composing?s.value:field.value;
  }
  function clearSearch(field){
    const s=searches.get(field);
    if(s){s.value='';s.composing=s.started=false;}
    field.value='';
  }
  function bindSearch(field,apply){
    const s={value:field.value,composing:false,started:false};
    searches.set(field,s);
    const commit=()=>{
      s.composing=s.started=false;
      if(s.value===field.value)return;
      s.value=field.value;apply(s.value);
    };
    field.addEventListener('compositionstart',()=>{
      if(!s.composing)s.value=field.value;
      s.composing=s.started=true;
    });
    field.addEventListener('compositionend',commit);
    field.addEventListener('input',event=>{
      if(event.isComposing)s.composing=true;
      else if(!s.started)commit();
    });
    field.addEventListener('blur',()=>{if(s.composing)commit();});
    field.addEventListener('keydown',event=>{
      if(event.key==='Escape'&&(s.composing||event.isComposing))event.stopImmediatePropagation();
    });
  }

  // Never shrink the focused field to zero just to measure a shorter line.
  // The measuring field has no id, name, events or lifetime outside this call.
  function sizeInput(field){
    if(!field.offsetWidth)return;
    const m=document.createElement('textarea'),css=getComputedStyle(field);
    m.rows=1;m.tabIndex=-1;m.inert=true;m.setAttribute('aria-hidden','true');m.dir=field.dir;
    m.style.cssText='position:fixed;visibility:hidden;pointer-events:none;inset:0 auto auto 0;resize:none;height:0;min-height:0;max-height:none;overflow:hidden;margin:0;box-sizing:border-box;';
    for(const prop of ['fontFamily','fontSize','fontWeight','fontStyle','lineHeight','letterSpacing','wordSpacing',
      'whiteSpace','overflowWrap','wordBreak','tabSize','padding','border','textIndent','textTransform','direction'])m.style[prop]=css[prop];
    m.style.width=field.offsetWidth+'px';m.value=field.value;
    document.body.append(m);
    const h=Math.min(126,m.scrollHeight);
    m.remove();m.value='';
    if(h>0&&field.style.height!==h+'px')field.style.height=h+'px';
  }
  function holdChat(){
    const box=el('message-scroll');
    if(!box.clientHeight||el('page-chat').hidden)return null;
    const top=box.scrollTop,atEnd=box.scrollHeight-box.clientHeight-top<3;
    return ()=>{
      if(!box.clientHeight||el('page-chat').hidden)return;
      const next=atEnd?Math.max(0,box.scrollHeight-box.clientHeight):top;
      if(Math.abs(box.scrollTop-next)>.5)box.scrollTop=next;
      if(atEnd)window.GuitingLive?.followLayout?.();
    };
  }
  function pageIn(previous,next){
    if(!small.matches||!previous||previous===next||finishing)return;
    const back=next==='desktop'||previous==='chat'&&next==='list'||previous==='saved'&&next==='profile';
    const page=el('page-'+next);
    play(page,[{translate:back?'-7% 0':'16% 0',opacity:.77},{translate:'0 0',opacity:1}],back?180:220);
  }
  function unfold(node){
    return play(node,[
      {transformOrigin:'50% 0',transform:'perspective(850px) rotateX(-35deg) translateY(8px)',opacity:.45},
      {transformOrigin:'50% 0',transform:'perspective(850px) rotateX(0deg) translateY(0)',opacity:1}
    ],380);
  }
  function stick(node){
    return play(node,[{scale:1.08,translate:'0 -12px',opacity:0},{scale:.985,translate:'0 1px',opacity:1,offset:.76},
      {scale:1,translate:'0 0',opacity:1}],290);
  }
  function paper(node,direction=1){
    if(!node)return;
    const spine=direction>0?'0% 50%':'100% 50%';
    const frame=(deg,opacity)=>({transformOrigin:spine,transform:'perspective(1150px) rotateY('+deg*direction+'deg)',opacity});
    return play(node,[frame(63,.34),frame(14,.97),frame(0,1)],350);
  }
  async function collapse(node,flat=false){
    if(!node?.isConnected||!enabled())return;
    const h=node.offsetHeight;
    if(!h)return;
    const css=getComputedStyle(node);
    const frames=flat?[{scale:1,opacity:1},{scale:.68,opacity:0}]:[
      {height:h+'px',minHeight:0,overflow:'hidden',marginBottom:css.marginBottom,
        paddingBlockStart:css.paddingBlockStart,paddingBlockEnd:css.paddingBlockEnd,opacity:1},
      {height:'0px',minHeight:0,overflow:'hidden',marginBottom:'0px',paddingBlockStart:0,paddingBlockEnd:0,opacity:0}];
    await play(node,frames,180);
  }
  // Only geometry survives a confirmed deletion, never a copy of the message.
  function rows(parent,attr,id){
    if(!enabled()||!parent.clientHeight)return ()=>{};
    const positions=new Map(),items=()=>parent.querySelectorAll('['+attr+']');
    for(const row of items()){
      const rect=row.getBoundingClientRect();
      if(rect.bottom>0&&rect.top<innerHeight)positions.set(row.getAttribute(attr),rect.top);
    }
    if(!positions.has(String(id)))return ()=>{};
    // A confirmed reply may paint before the following history sync resolves.
    // Settle once, in the same frame in which the real row leaves the list.
    const watch=new MutationObserver(()=>{
      const remaining=items();
      if([...remaining].some(row=>row.getAttribute(attr)===String(id)))return;
      watch.disconnect();
      if(!enabled()||!parent.clientHeight||locked())return;
      const changes=[];
      for(const row of remaining){
        const y=positions.get(row.getAttribute(attr));if(y==null)continue;
        const dy=y-row.getBoundingClientRect().top;
        if(Math.abs(dy)>1)changes.push([row.closest('.session-row')||row,dy]);
      }
      for(const [row,dy] of changes)play(row,[{translate:'0 '+Math.sign(dy)*Math.min(200,Math.abs(dy))+'px'},{translate:'0 0'}],215);
    });
    watch.observe(parent,{childList:true});
    return ()=>queueMicrotask(()=>watch.disconnect());
  }

  const panels='.chat-sheet';
  const books=new WeakMap();
  function book(node,next,canTurn){
    node.dataset.feelBook='';books.set(node,{next,canTurn});
    // Dragging a collage uses paper coordinates, never a tilted bounding box.
    node.addEventListener('pointerdown',()=>stop(node),{capture:true,passive:true});
  }
  function slide(dialog){
    // Reveal the sheet without ever moving its scrollport or hit targets.
    const dy=small.matches?Math.min(320,dialog.clientHeight*.7):14;
    const radius=getComputedStyle(dialog).borderTopLeftRadius;
    const surface=(y,opacity)=>({clipPath:'inset('+y+'px 0 0 0 round '+radius+' '+radius+' 0 0)',opacity});
    play(dialog,[surface(dy,.38),surface(0,1)],225);
  }
  function enter(dialog){
    if(!enabled()||finishing)return;
    if(dialog.matches(panels)){
      slide(dialog);
    }else if(dialog.matches('#message-action-dialog,#message-rewrite-dialog,#delete-dialog,#rename-dialog,#favorite-dialog,#share-dialog')){
      play(dialog,[{scale:.976,opacity:.45},{scale:1,opacity:1}],150);
    }else if(small.matches&&dialog.matches('#shared-pages,#nest-dialog,#keepsake-dialog,#moment-dialog,#mirror-dialog,#core-dialog,#appearance-dialog')){
      play(dialog,[{clipPath:'inset(0 0 0 16%)',opacity:.64},{clipPath:'inset(0 0 0 0)',opacity:1}],225);
    }
  }
  // Restore focus and close the native modal immediately. Animate only
  // an empty surface, never a duplicate of the controls or message excerpt.
  function dismiss(dialog){
    if(!dialog.open)return;
    if(!enabled()||!dialog.matches(panels)){dialog.close();return;}
    const card=document.createElement('div'),rect=dialog.getBoundingClientRect(),style=getComputedStyle(dialog);
    card.inert=true;card.setAttribute('aria-hidden','true');
    Object.assign(card.style,{
      position:'fixed',zIndex:'70',pointerEvents:'none',left:rect.left+'px',top:rect.top+'px',
      width:rect.width+'px',height:rect.height+'px',backgroundColor:style.backgroundColor,
      boxShadow:style.boxShadow,borderRadius:style.borderRadius,clipPath:style.clipPath
    });
    dialog.close();
    document.body.append(card);
    play(card,[{translate:'0 0',opacity:.84},{translate:small.matches?'0 100%':'0 14px',opacity:0}],155,'ease-in')
      .finally(()=>card.remove());
  }
  const observer=new MutationObserver(records=>{
    for(const dialog of new Set(records.map(r=>r.target))){
      stop(dialog);
      if(dialog.open)enter(dialog);
      if(gesture?.panel===dialog)reset();
    }
  });
  document.querySelectorAll('dialog').forEach(d=>observer.observe(d,{attributes:true,attributeFilter:['open']}));
  for(const dialog of document.querySelectorAll('.chat-sheet')){
    dialog.addEventListener('cancel',e=>{if(enabled()){e.preventDefault();dismiss(dialog);}});
  }

  const backs={
    'shared-pages':'shared-back','nest-dialog':'nest-close','keepsake-dialog':'keep-back',
    'moment-dialog':'moment-back','mirror-dialog':'mirror-back','core-dialog':'core-back',
    'listen-dialog':'ls-back','appearance-dialog':'','private-room':'pr-back'
  };
  let gesture=null,finishing=false,blockClick=null;
  const locked=()=>document.hidden||window.GuitingPrivacy?.locked||window.GuitingPrivacy?.busy;
  function panelsOpen(){return document.querySelectorAll('dialog[open]');}
  function canBack(button){
    return button?.isConnected&&!button.disabled&&button.offsetWidth>0&&!button.closest('[inert],[hidden]');
  }
  function panelBack(panel){
    if(panel.id==='nest-dialog'){
      const reader=panel.querySelector('.nest-reader[aria-pressed="true"],#nest-body[data-shelf="home"] > .nest-source');
      if(reader)return reader;
    }
    return el(backs[panel.id])||panel.querySelector('[data-close-dialog]');
  }
  function start(target,x,y,id,touch){
    if(gesture||!small.matches||locked()||Math.abs((window.visualViewport?.scale||1)-1)>.01)return;
    if(!target?.closest||target.closest('input,select,textarea,button,a,video,audio,label,[contenteditable],summary,[role=slider],.md-code,.md-table,.jr-piece,[inert]'))return;
    if(!window.getSelection()?.isCollapsed)return;
    const dialogs=panelsOpen(),panel=target.closest('dialog[open]');
    if(dialogs.length>(panel?1:0)||panel?.dataset.busy==='true')return;
    const page=panel||target.closest('.page');
    if(!page||page.hidden)return;
    // The finger can arrive before the push transition finishes.
    if(!page.matches(panels))stop(page);
    const box=page.getBoundingClientRect(),left=x-box.left;
    if(left<0||left>box.width||y<box.top||y>box.bottom)return;
    let button,under,binding,node=page;
    if(left>34){
      node=target.closest('[data-feel-book]');
      binding=books.get(node);
      if(!binding||!binding.canTurn())return;
    }else{
      if(panel){
        if(!Object.hasOwn(backs,panel.id)||panel.dataset.viewer)return;
        button=panelBack(panel);
        if(button?.matches('.nest-reader'))node=panel.querySelector('.nest-entries[data-reading]')||panel;
        if(panel.id==='shared-pages'&&panel.dataset.page==='journal'&&panel.querySelector('.jr-form'))return;
      }else{
        button=page.querySelector('#chat-back, .workspace-header .workspace-back[data-page]');
        if(button?.dataset.page)under=el('page-'+button.dataset.page);
        if(!under?.hidden||under.inert)return;
      }
      if(!canBack(button))return;
    }
    gesture={node,panel,button,binding,under,x,y,id,touch,dx:0,active:false,
      width:Math.max(1,box.width),lastX:x,lastTime:performance.now(),speed:0};
  }
  function valid(g){
    if(locked()||!small.matches||!g.node.isConnected||g.node.hidden||g.panel?.dataset.busy==='true')return false;
    if(g.panel?!g.panel.open||panelsOpen().length!==1:panelsOpen().length!==0)return false;
    if(g.binding)return g.binding.canTurn();
    return canBack(g.button)&&(!g.panel||panelBack(g.panel)===g.button);
  }
  function reset(){
    const g=gesture;if(!g)return;
    gesture=null;
    if(g.touch)document.removeEventListener('touchmove',touchMove,true);
    if(!g.active)return;
    stop(g.node);
    if(g.binding){
      g.node.style.removeProperty('transform');g.node.style.removeProperty('transform-origin');
    }else g.node.style.removeProperty('translate');
    delete g.node.dataset.feelDrag;
    if(g.revealed){
      stop(g.under);
      g.under.hidden=true;g.under.inert=false;
      g.under.style.removeProperty('translate');delete g.under.dataset.feelUnder;
    }
  }
  function move(e,x,y,id){
    const g=gesture;
    if(!g||g.id!==id||g.settling)return;
    const dx=x-g.x,dy=y-g.y;
    if(!g.active){
      if(Math.max(Math.abs(dx),Math.abs(dy))<8)return;
      if(Math.abs(dx)<Math.abs(dy)*1.4||(!g.binding&&dx<0)||!valid(g)||!e.cancelable)return reset();
      g.active=true;
      stop(g.node);
      if(enabled()){
        g.node.dataset.feelDrag=g.binding?'paper':'back';
        if(g.under){
          // Use the existing destination only while dragging. Keep it inert,
          // and do not emit a second navigation, event subscription or fetch.
          g.under.dataset.feelUnder='';g.under.inert=true;g.under.hidden=false;g.revealed=true;
        }
      }
    }
    if(e.cancelable)e.preventDefault();
    const t=performance.now();
    g.speed=(x-g.lastX)/Math.max(8,t-g.lastTime);g.lastX=x;g.lastTime=t;
    g.dx=Math.max(g.binding?-g.width:0,Math.min(g.width,dx));
    if(!enabled())return;
    const fraction=g.dx/g.width;
    if(g.binding){
      g.node.style.transformOrigin=fraction<0?'0% 50%':'100% 50%';
      g.node.style.transform='perspective(1150px) rotateY('+(-fraction*47)+'deg)';
    }else{
      g.node.style.translate=g.dx+'px 0';
      if(g.revealed)g.under.style.translate=(-12*(1-fraction))+'% 0';
    }
  }
  async function finish(id){
    const g=gesture;
    if(!g||g.id!==id||g.settling)return;
    if(!g.active||!valid(g))return reset();
    g.settling=true;
    const block=blockClick={node:g.node};
    setTimeout(()=>{if(blockClick===block)blockClick=null;},380);
    const dx=g.dx,fast=performance.now()-g.lastTime<100&&Math.sign(dx)*g.speed>.5;
    const go=Math.abs(dx)>g.width*(g.binding ? .21 : .33)||(fast&&Math.abs(dx)>38);
    if(g.binding){
      const {node,binding}=g;
      const from=node.style.transform||'none',dir=dx<0?1:-1;
      if(!go&&enabled())await play(node,[{transform:from},{transform:'perspective(1150px) rotateY(0deg)'}],165);
      if(gesture!==g)return;
      const proceed=go&&valid(g);
      reset();
      if(proceed)binding.next(dir);
      return;
    }
    if(enabled()){
      const ms=go?Math.max(90,Math.round(195*(1-dx/g.width))):175;
      if(g.revealed)play(g.under,[{translate:g.under.style.translate},{translate:go?'0 0':'-12% 0'}],ms);
      await play(g.node,[{translate:dx+'px 0'},{translate:go?'100% 0':'0 0'}],ms);
    }
    if(gesture!==g)return;
    const proceed=go&&valid(g);
    reset();
    if(proceed){
      finishing=true;
      try{
        g.button.click();
        // Keep the semantic focus transfer without a keyboard ring on the
        // non-interactive heading after a swipe. Leave keyboard entry alone.
        const heading=g.under?.querySelector('h1');
        if(heading&&document.activeElement===heading){
          heading.dataset.feelReturn='';
          heading.addEventListener('blur',()=>{delete heading.dataset.feelReturn;},{once:true});
        }
      }finally{finishing=false;}
    }
  }
  document.addEventListener('click',e=>{
    if(e.detail&&blockClick?.node.contains(e.target)){
      e.preventDefault();e.stopImmediatePropagation();
    }
    blockClick=null;
  },true);
  document.addEventListener('touchstart',e=>{
    blockClick=null;
    if(e.touches.length!==1){reset();return;}
    const p=e.touches[0];start(e.target,p.clientX,p.clientY,p.identifier,true);
    if(gesture?.touch)document.addEventListener('touchmove',touchMove,{passive:false,capture:true});
  },{passive:true,capture:true});
  function touchMove(e){
    if(!gesture?.touch)return;
    if(e.touches.length!==1)return reset();
    const p=e.touches[0];move(e,p.clientX,p.clientY,p.identifier);
  }
  document.addEventListener('touchend',e=>{if(gesture?.touch)void finish(e.changedTouches[0]?.identifier);},true);
  document.addEventListener('touchcancel',reset,true);
  document.addEventListener('pointerdown',e=>{
    if(e.pointerType!=='mouse'||e.button!==0)return;
    blockClick=null;start(e.target,e.clientX,e.clientY,e.pointerId,false);
  },true);
  document.addEventListener('pointermove',e=>{if(gesture&&!gesture.touch)move(e,e.clientX,e.clientY,e.pointerId);},true);
  document.addEventListener('pointerup',e=>{if(gesture&&!gesture.touch)void finish(e.pointerId);},true);
  document.addEventListener('pointercancel',()=>{if(gesture&&!gesture.touch)reset();},true);
  function release(){
    reset();blockClick=null;
    for(const node of effects.keys())stop(node);
  }
  for(const event of ['pagehide','guiting:auth-change','guiting:privacy-change'])window.addEventListener(event,release);
  window.addEventListener('blur',reset);
  window.addEventListener('orientationchange',reset);
  document.addEventListener('visibilitychange',()=>{if(document.hidden)release();});
  quiet.addEventListener('change',release);
  window.GuitingFeel=Object.freeze({bindSearch,searchValue,clearSearch,sizeInput,holdChat,pageIn,reset,dismiss,book,unfold,paper,stick,collapse,rows});
})();
