/* Separate consent for sound checks and one-turn voice replies. No local credential storage. */
(() => {
  'use strict';
  const $=id=>document.getElementById('el-'+id);
  const panel=$('panel'), audio=$('audio'), host=()=>window.GuiTingProviderHost;
  const defaults={speed:100,stability:50,similarity:75};
  const sliders=Object.keys(defaults);
  const initial='我把灯调暗了一点。慢慢说，我在听。';
  const models=[...$('model').options].map(option=>option.value);
  const errors={
    access:'请核对密钥和「用户」读取权限。',
    key:'请粘贴完整的 ElevenLabs API Key。',
    voice_required:'先选一个声音并保存，再打开按需语音回复。',
    voice:'请核对 Voice ID、声音权限和语音模型。',
    text:'试听文本限 1–120 字，请用一行普通文字。',
    disabled:'请先启用试听。',
    tts_denied:'请检查密钥的文字转语音权限、所选声音的使用权限和账号额度。',
    limit:'ElevenLabs 请求受限或额度不足，请稍后再试。',
    duplicate:'这次试听已经提交过了，不会重复生成。',
    busy:'已有试听请求，请稍等片刻。',
    network:'暂时连不上 ElevenLabs。',
    upstream:'没有收到可用的 ElevenLabs 响应。',
    storage:'暂时无法读取或保存声音设置，请核对连接。',
    changed:'声音设置有变化，请重新读取后再操作。',
    disconnected:'账号已经断开，请重新读取设置。',
    offline:'请联网后再试。',
    invalid:'请检查输入内容。',
  };
  let state=null, owner=null, active=null, cursor='', media='', audioEpoch=0;
  const allowed=()=>!document.hidden&&!window.GuitingPrivacy?.locked&&!window.GuitingPrivacy?.busy;
  const signedIn=()=>allowed()&&owner&&owner===host()&&owner.authenticated();
  const goodId=id=>typeof id==='string'&&/^[A-Za-z0-9_-]{8,80}$/.test(id)&&!/^sk_/i.test(id);
  const languages=['en','zh'];
  const config=(preview=false)=>({voice_id:$('id').value.trim(),model_id:$('model').value,
    ...Object.fromEntries(sliders.map(k=>[k,Number($(k).value)])),
    ...(!preview&&state?.language_voices?Object.fromEntries(languages.map(k=>['voice_'+k,$(k).value])):{})});
  function checked(data){
    const p=data?.profile;
    if(data?.ok!==true||data.contract_version!==1||!Number.isSafeInteger(data.revision)||data.revision<0||
        typeof data.connected!=='boolean'||typeof data.enabled!=='boolean'||data.enabled&&!data.connected||
        (data.chat_enabled!==undefined&&typeof data.chat_enabled!=='boolean')||
        (data.chat_enabled&&(!data.connected||!goodId(p?.voice_id)))||
        !Number.isSafeInteger(data.verified)||data.verified<0||data.verified>8640000000000||
        data.connected!==(data.verified>0)||!p||!models.includes(p.model_id)||
        !(p.voice_id===''||goodId(p.voice_id))||
        (data.language_voices!==undefined&&typeof data.language_voices!=='boolean')||
        languages.some(k=>p['voice_'+k]!=null&&p['voice_'+k]!==''&&!goodId(p['voice_'+k]))||
        !sliders.every(k=>Number.isInteger(p[k])&&p[k]>=Number($(k).min)&&p[k]<=Number($(k).max)))throw Error('response');
    return data;
  }
  function say(message='',error=false){
    $('notice').textContent=message;
    $('notice').dataset.error=String(error);
  }
  function dropAudio(){
    ++audioEpoch;
    audio.pause();
    if(media){
      audio.removeAttribute('src');
      audio.load();
      URL.revokeObjectURL(media);
      media='';
    }
    panel.dataset.playing='false';
  }
  function forget(){
    active?.abort();active=owner=state=null;
    dropAudio();cursor='';
    $('voices').replaceChildren();
    $('routing').open=false;$('routing').hidden=true;
    for(const k of languages)$(k).replaceChildren();
    for(const k of ['key','id','sample'])$(k).value='';
    $('model').selectedIndex=0;
    for(const k of sliders)$(k).value=defaults[k];
    for(const k of ['verified','count','brief','hint'])$(k).textContent='';
    $('tune').open=false;
    $('switch').setAttribute('aria-checked','false');
    $('chat').setAttribute('aria-checked','false');
    $('chat-hint').textContent='';
    $('disconnect').hidden=false;
    for(const k of ['connect','account','confirm','picker','more','retry'])$(k).hidden=true;
    say();busy(false);
  }
  function leave(){
    forget();
    if(panel.open)panel.close();
  }
  function busy(value){
    panel.dataset.busy=String(value);
    for(const k of ['account','connect']){
      $(k).inert=value;
      $(k).setAttribute('aria-busy',String(value));
    }
  }
  function sync(){
    $('link').disabled=!$('key').value.trim();
    if(!state?.connected)return;
    $('switch').setAttribute('aria-checked',String(state.enabled));
    for(const k of sliders){
      const v=Number($(k).value);
      $(k).previousElementSibling.querySelector('output').value=k==='speed'?(v/100).toFixed(2)+'×':v+'%';
    }
    const p=config(), text=$('sample').value;
    const dirty=Object.keys(p).some(k=>(state.profile[k]??'')!==p[k]);
    $('count').textContent=[...text].length+' / 120';
    const v4=p.model_id==='eleven_v4';
    $('speed-row').hidden=v4;
    $('v4-hint').hidden=!v4;
    $('brief').textContent=(v4?'':(p.speed/100).toFixed(2)+'× · ')+p.stability+'% · '+p.similarity+'%';
    $('play').textContent=!media?'生成试听':!audio.paused?'暂停播放':audio.currentTime&&!audio.ended?'继续播放':'再听一次';
    const valid=goodId(p.voice_id);
    $('save').disabled=!valid||!dirty;
    $('chat').setAttribute('aria-checked',String(state.chat_enabled===true));
    $('chat').disabled=state.chat_enabled===undefined||(!state.chat_enabled&&(!state.profile.voice_id||dirty));
    $('chat-hint').textContent=state.chat_enabled===undefined?'请先更新归汀服务端。':
      state.chat_enabled?(dirty?'正在使用之前保存的声音。':'已开启，普通消息仍然用文字回复。'):
      $('chat').disabled?errors.voice_required:'默认关闭。此开关与试听相互独立。';
    $('play').disabled=!state.enabled||!valid||!text.trim()||/[\r\n<>]/.test(text);
    $('hint').textContent=!valid?'请先选择声音或填写 Voice ID。':!state.enabled?'打开上方「启用试听」即可试音。':
      !text.trim()||/[\r\n<>]/.test(text)?errors.text:dirty?'试听使用当前参数，保存后下次继续使用。':'当前声音已保存。';
  }
  function languageChoices(reload){
    $('routing').hidden=!state.language_voices;
    if(!state.language_voices)return;
    const options=new Map();
    for(const k of languages){
      const key='voice_'+k,id=state.profile[key],label=state.voice_labels?.[key];
      if(id)options.set(id,typeof label==='string'&&label?label:'已保存 · '+id.slice(-5));
    }
    for(const option of $('voices').options)if(option.value)options.set(option.value,option.textContent);
    const base=$('id').value.trim();
    if(goodId(base)&&!options.has(base))options.set(base,'当前试听 · '+base.slice(-5));
    for(const k of languages){
      const field=$(k),value=reload?state.profile['voice_'+k]||'':field.value;
      if(value&&!options.has(value))options.set(value,'已选择 · '+value.slice(-5));
      field.replaceChildren(new Option('跟随试听声音',''));
      for(const [id,name] of options)field.add(new Option(name,id));
      field.value=value;
    }
  }
  function render(value,reload){
    state=value;
    $('connect').hidden=value.connected;
    $('account').hidden=!value.connected;
    if(value.connected){
      const chatV4=value.chat_model_id==='eleven_v4';
      $('model-label').textContent=chatV4?'试听模型':'语音模型';
      $('model').querySelector('[value="eleven_v4"]').hidden=!chatV4;
      $('chat-model').textContent=chatV4?
        '聊天使用 Eleven v4。归汀会把加了语气和停顿的朗读稿发给 ElevenLabs，按用量扣费。转文字只显示原文。':
        '生成时会把这条回复的正文发给 ElevenLabs 并消耗额度。';
      $('verified').textContent='已连接 · '+new Date(value.verified*1000).toLocaleDateString('zh-CN')+' 验证';
      if(reload){
        $('sample').value=initial;
        $('id').value=value.profile.voice_id;
        languageChoices(true);
        $('model').value=value.profile.model_id;
        for(const k of sliders)$(k).value=value.profile[k];
      }
    }
    if(!value.enabled)dropAudio();
    sync();
  }
  function showVoices(data,append){
    if(data?.ok!==true||!Array.isArray(data.voices)||data.voices.length>500||typeof data.cursor!=='string'||
       data.cursor.length>1024||!data.voices.every(v=>goodId(v?.id)&&typeof v.name==='string'&&v.name.length<=180))throw Error('response');
    if(!append)$('voices').replaceChildren(new Option('选择声音…',''));
    const ids=new Set([...$('voices').options].map(o=>o.value));
    for(const v of data.voices){
      if(ids.has(v.id))continue;
      $('voices').add(new Option(v.name+' · '+v.id.slice(-5),v.id));ids.add(v.id);
    }
    cursor=data.cursor;$('more').hidden=!cursor;
    $('picker').hidden=ids.size===1&&!cursor;
    $('voices').value=ids.has($('id').value)?$('id').value:'';
    languageChoices(false);
    if($('picker').hidden)say('账号里没有可显示的声音，也可以手填 Voice ID。');
  }
  async function play(){
    if(!media||!signedIn()||!panel.open)return;
    if(!audio.paused){audio.pause();return;}
    const stamp=audioEpoch;
    try{
      if(audio.ended)audio.currentTime=0;
      await audio.play();
      if(stamp===audioEpoch)say();
    }catch{
      if(stamp===audioEpoch)say('音频已生成。请点「再听一次」播放，不会重复生成。');
    }
    if(stamp===audioEpoch)sync();
  }
  async function request(action, fields={}){
    if(active||!panel.open)return;
    if(!signedIn()){leave();return;}
    if(!navigator.onLine){say(errors.offline,true);$('retry').hidden=!!state;return;}
    const job=active=new AbortController(), previous=state;
    const timer=setTimeout(()=>job.abort(),38000);
    $('retry').hidden=true;
    busy(true);
    say(({preview:'正在生成试听…',connect:'正在验证账号…',verify:'正在验证账号…',voices:'正在读取声音…'})[action]||
      (action?'正在保存…':'正在读取设置…'));
    try{
      const options={signal:job.signal,cache:'no-store',redirect:'error',referrerPolicy:'no-referrer'};
      if(action)Object.assign(options,{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({action,revision:previous.revision,...fields})});
      const response=await owner.request('/app/elevenlabs',options);
      if(job!==active||!panel.open)return;
      if(!response.ok)throw Error((await response.json().catch(()=>null))?.error||'response');
      const result=action==='preview'?await response.blob():await response.json();
      if(job!==active||!panel.open)return;
      if(!signedIn()){leave();return;}
      if(job.signal.aborted)throw Error('response');
      say();
      if(action==='voices'){
        showVoices(result,!!fields.cursor);
      }else if(action==='preview'){
        if(result.type!=='audio/mpeg'||result.size<=16||result.size>3145728)throw Error('upstream');
        dropAudio();
        media=URL.createObjectURL(result);
        audio.src=media;
        sync();void play();
      }else{
        const value=checked(result);
        if(action&&(value.revision!==previous.revision+1||value.connected!==(action!=='disconnect')||
           action==='enable'&&value.enabled!==fields.enabled||action==='enable_chat'&&value.chat_enabled!==fields.enabled||
           action==='connect'&&(value.enabled||value.chat_enabled)||
           action==='save'&&Object.keys(fields.profile).some(k=>value.profile[k]!==fields.profile[k])))throw Error('response');
        if(action==='disconnect'){
          const old=owner;forget();owner=old;panel.scrollTop=0;
        }
        render(value,!action||action==='connect');
        if(action==='enable_chat'||action==='disconnect')window.dispatchEvent(new Event('guiting:voice-change'));
        say(({enable_chat:value.chat_enabled?'已开启。试着说「我想听语音」。':'已关闭按需语音回复。',connect:'账号已连接，试听和语音回复默认关闭。',verify:'账号验证成功。',disconnect:'已断开并移除密钥。',save:'声音已保存。'})[action]);
      }
    }catch(e){
      if(job!==active||!panel.open)return;
      if(!signedIn()){leave();return;}
      const known=Object.hasOwn(errors,e.message);
      let message=known?errors[e.message]:'暂时无法确认结果，请重新读取设置。';
      if(action==='voices'&&e.message==='access')message='请核对「声音」读取权限，也可以直接填写 Voice ID。';
      if(action==='preview'&&(!known||['network','upstream'].includes(e.message)))
        message='没有收到可播放的音频。请求可能已消耗额度，归汀不会自动重试。';
      if(!action||['changed','disconnected'].includes(e.message)||(!known&&action!=='preview'&&action!=='voices')){
        dropAudio();$('connect').hidden=$('account').hidden=true;$('retry').hidden=false;
      }
      say(message,true);
    }finally{
      clearTimeout(timer);
      if(job===active){active=null;busy(false);}
    }
  }
  function open(){
    if(!allowed())return;
    forget();owner=host();
    if(!panel.open)panel.showModal();
    panel.scrollTop=0;
    if(!signedIn()){say('请先在「模型与连接」登录归汀。');return;}
    void request();
  }
  $('open').onclick=open;
  $('close').onclick=leave;
  $('retry').onclick=open;
  $('key').oninput=sync;
  $('link').onclick=()=>{
    const key=$('key').value.trim();$('key').value='';sync();
    void request('connect',{key});
  };
  $('verify').onclick=()=>request('verify');
  $('switch').onclick=()=>{
    if(state.enabled)dropAudio();
    void request('enable',{enabled:!state.enabled});
  };
  $('chat').onclick=()=>request('enable_chat',{enabled:!state.chat_enabled});
  $('list').onclick=()=>request('voices',{cursor:''});
  $('more').onclick=()=>request('voices',{cursor});
  function edit(){dropAudio();say();sync();}
  $('voices').onchange=()=>{if($('voices').value){$('id').value=$('voices').value;edit();}};
  $('id').oninput=()=>{$('voices').value='';languageChoices(false);edit();};
  for(const k of languages)$(k).onchange=()=>{say();sync();};
  $('sample').oninput=edit;
  $('model').onchange=edit;
  for(const k of sliders)$(k).oninput=edit;
  $('defaults').onclick=()=>{for(const k of sliders)if(k!=='speed'||!$('speed-row').hidden)$(k).value=defaults[k];edit();};
  $('save').onclick=()=>request('save',{profile:config()});
  $('play').onclick=()=>{
    if(media)return play();
    const bytes=crypto.getRandomValues(new Uint8Array(16));
    const attempt=[...bytes].map(n=>n.toString(16).padStart(2,'0')).join('');
    void request('preview',{profile:config(true),text:$('sample').value.trim(),attempt});
  };
  for(const type of ['play','pause','ended'])audio.addEventListener(type,()=>{
    if(!media)return;
    panel.dataset.playing=String(!audio.paused&&!audio.ended);
    sync();
  });
  audio.onerror=()=>{if(media&&audio.src===media)say('此设备无法播放这段音频。',true);};
  $('disconnect').onclick=()=>{
    audio.pause();$('disconnect').hidden=true;$('confirm').hidden=false;$('cancel').focus();
  };
  $('cancel').onclick=()=>{$('confirm').hidden=true;$('disconnect').hidden=false;$('disconnect').focus();};
  $('remove').onclick=()=>request('disconnect');
  panel.addEventListener('close',()=>{if(!panel.open)forget();});
  panel.addEventListener('cancel',leave);
  for(const event of ['guiting:auth-change','guiting:privacy-change','guiting:page-change','pagehide'])
    window.addEventListener(event,()=>{if(panel.open)leave();},true);
  document.addEventListener('visibilitychange',()=>{if(document.hidden&&panel.open)leave();},true);
})();
