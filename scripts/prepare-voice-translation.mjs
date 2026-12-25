// Serve pinned translation assets as first-party static files. No translation service
// or account credentials are involved. The PWA shell never precaches these binaries.
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import files from '../design-preview/voice-translate-assets.js';

const directory=new URL('../design-preview/vendor/en-zh/',import.meta.url);
const remote='https://firefox-settings-attachments.cdn.mozilla.net/main-workspace/translations-';
const previous='https://www.ouoalways.com/design-preview/vendor/en-zh/';
await mkdir(directory,{recursive:true});

async function install([key,[path,size,hash]]){
  const name=hash+'.bin',target=new URL(name,directory);
  const valid=bytes=>bytes?.length===size&&createHash('sha256').update(bytes).digest('hex')===hash;
  if(valid(await readFile(target).catch(()=>null)))return;
  // A previous release can supply the exact same bytes if the upstream is down.
  for(const url of [remote+path,previous+name,remote+path]){
    try{
      const response=await fetch(url,{redirect:'error',signal:AbortSignal.timeout(60000)});
      if(!response.ok)throw Error('HTTP '+response.status);
      const bytes=Buffer.from(await response.arrayBuffer());
      if(!valid(bytes))throw Error('integrity mismatch');
      await writeFile(target,bytes);
      console.log('Verified',key,bytes.length);
      return;
    }catch(e){console.warn(key,e.message);}
  }
  throw Error('Could not prepare verified en-zh asset '+key);
}
await Promise.all(Object.entries(files).map(install));
