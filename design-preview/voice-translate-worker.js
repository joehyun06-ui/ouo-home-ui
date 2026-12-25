/* Local translation. The only network requests are for static files on this origin.
 * The engine runs in a dedicated worker with the page's normal script policy intact. */
'use strict';
importScripts('./voice-translate-assets.js','./vendor/bergamot-translator.js');
const assetURL=sha=>new URL('./vendor/en-zh/'+sha+'.bin',self.location.href).href;
const chunks=([,size,sha,parts])=>parts||[[size,sha]];
const storage='guiting-en-zh-v1';
let translate,cache,ephemeral=false;
// Store only hash-keyed ArrayBuffers. WebKit may discard Cache API responses
// when the worker is torn down even if its cache name survives the reload.
function openCache(){
  return new Promise((resolve,reject)=>{
    const request=indexedDB.open(storage,1);
    request.onupgradeneeded=()=>request.result.createObjectStore('assets');
    request.onerror=request.onblocked=()=>reject(Error('storage'));
    request.onsuccess=()=>resolve(request.result);
  });
}
function asset(action,...args){
  return new Promise((resolve,reject)=>{
    const read=action==='get'||action==='getAllKeys';
    const tx=cache.transaction('assets',read?'readonly':'readwrite');
    const op=tx.objectStore('assets')[action](...args);
    tx.oncomplete=()=>resolve(op.result);
    tx.onabort=()=>reject(Error('storage'));
  });
}
const total=Object.values(files).reduce((sum,[,size])=>sum+size,0);
let loaded=0,last=-1;
function progress(count){
  const percent=Math.floor((loaded+count)*100/total);
  if(percent!==last){last=percent;postMessage({phase:'download',percent});}
}

async function downloadBody(response,size){
  if(!response.body?.getReader)return response.arrayBuffer();
  const reader=response.body.getReader(),bytes=new Uint8Array(size);
  let offset=0;
  for(;;){
    const {done,value}=await reader.read();
    if(done)break;
    if(offset+value.length>size){await reader.cancel();throw Error('integrity');}
    bytes.set(value,offset);offset+=value.length;progress(offset);
  }
  if(offset!==size)throw Error('integrity');
  return bytes.buffer;
}

async function readChunk([size,sha],permitted){
  const url=assetURL(sha);
  const cached=cache&&await asset('get',sha).catch(()=>null);
  if(!cached&&!permitted)throw Error('consent');
  let body=cached;
  if(!cached){
    const controller=new AbortController();
    const timeout=setTimeout(()=>controller.abort(),300000);
    try{
      progress(0);
      const response=await fetch(url,{mode:'same-origin',credentials:'omit',redirect:'error',
        referrerPolicy:'no-referrer',cache:'no-store',signal:controller.signal});
      if(!response.ok)throw Error('offline');
      body=await downloadBody(response,size);
    }finally{clearTimeout(timeout);}
  }
  const digest=body instanceof ArrayBuffer&&body.byteLength===size?await crypto.subtle.digest('SHA-256',body):null;
  const actual=digest?Array.from(new Uint8Array(digest),x=>x.toString(16).padStart(2,'0')).join(''):'';
  if(sha!==actual){
    if(cached)await asset('delete',sha).catch(()=>{});
    throw Error('integrity');
  }
  if(!cached&&cache){
    try{await asset('put',body,sha);}catch{ephemeral=true;}
  }
  loaded+=size;
  return body;
}

async function createEngine(wasmBinary,read){
  const engine=await new Promise((resolve,reject)=>{
    const module=loadBergamot({
      wasmBinary, INITIAL_MEMORY:41943040,print(){},printErr(){},onAbort:reject,
      onRuntimeInitialized:()=>queueMicrotask(()=>resolve(module))
    });
  });
  async function buffer(name){
    const file=files[name],block=new engine.AlignedMemory(file[1],name==='model'?256:64);
    let offset=0;
    // Place verified chunks directly in model memory. No second 44 MB copy.
    for(const part of chunks(file)){
      const bytes=await read(part);
      block.getByteArrayView().set(new Uint8Array(bytes),offset);
      offset+=bytes.byteLength;
    }
    if(offset!==file[1])throw Error('integrity');
    return block;
  }
  const dict=new engine.AlignedMemoryList();
  dict.push_back(await buffer('srcvocab'));
  dict.push_back(await buffer('trgvocab'));
  const config=`
beam-size: 1
normalize: 1
max-length-break: 100
mini-batch-words: 256
workspace: 48
max-length-factor: 2
skip-cost: true
cpu-threads: 0
quiet: true
quiet-translation: true
gemm-precision: int8shiftAlphaAll
alignment: soft
`;
  const model=new engine.TranslationModel('en','zh-Hans',config,await buffer('model'),await buffer('lex'),dict,null);
  const service=new engine.BlockingService({cacheSize:0});
  return text=>{
    const messages=new engine.VectorString(),options=new engine.VectorResponseOptions();
    let results,first;
    try{
      messages.push_back(text);
      options.push_back({qualityScores:false,alignment:true,html:false});
      results=service.translate(model,messages,options);
      first=results.get(0);
      return first.getTranslatedText();
    }finally{
      first?.delete();results?.delete();messages.delete();options.delete();
    }
  };
}

// Translate English spans separately so code-switching never rewrites the Chinese.
function gloss(word){
  if(!word)return '';
  const result=translate(word+'.').trim().replace(/[。.]+$/u,'');
  return /[\u3400-\u9fff]/u.test(result)?result:'';
}
function localText(text){
  const parts=text.split(/([\u3400-\u9fff\u3000-\u303f，：！；？\n]+)/u);
  let changed=false;
  const output=parts.map(part=>{
    if(!/[a-z]{2}/i.test(part))return part;
    const source=part.trim();
    const value=/^[a-z]+$/i.test(source)?gloss(source):translate(source).trim();
    if(value&&value!==source)changed=true;
    return value||part;
  }).join('');
  return changed?output:'';
}
self.onmessage=async({data})=>{
  try{
    if(data.action==='prepare'){
      if(!self.crypto?.subtle||!self.WebAssembly||!Intl.Segmenter)throw Error('unsupported');
      try{cache=await openCache();}catch{ephemeral=true;}
      if(!data.download){
        const keys=new Set(cache?await asset('getAllKeys').catch(()=>[]):[]);
        if(Object.values(files).flatMap(chunks).some(([,sha])=>!keys.has(sha))){
          postMessage({phase:'consent'});return;
        }
      }
      const read=part=>readChunk(part,data.download===true);
      translate=await createEngine(await read(chunks(files.wasm)[0]),read);
      cache?.close();cache=null;
      postMessage({phase:'ready',ephemeral});return;
    }
    if(data.action==='text'&&translate&&typeof data.text==='string'&&data.text.length<=6000){
      const word=typeof data.word==='string'&&data.word.length<=64?data.word:'';
      const value=localText(data.text);
      postMessage({id:data.id,value,gloss:gloss(word)});return;
    }
    throw Error('input');
  }catch(e){
    const reason=['integrity','unsupported','input','consent'].includes(e?.message)?e.message:
      data.action==='text'?'engine':'offline';
    postMessage({phase:reason==='consent'?'consent':'error',reason});
  }
};
