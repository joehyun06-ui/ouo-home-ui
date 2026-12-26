/* Work with the stored reply, using the textarea only to select a range. */
((root,factory)=>{
  const rewrite=factory();
  if(typeof module==='object'&&module.exports)module.exports=rewrite;
  else root.GuitingRewrite=rewrite;
})(globalThis,()=>{
  'use strict';
  const splitsPair=(text,index)=>text.charCodeAt(index-1)>=0xd800&&text.charCodeAt(index-1)<=0xdbff&&text.charCodeAt(index)>=0xdc00&&text.charCodeAt(index)<=0xdfff;
  function selectionParts(text,start,end){
    if(typeof text!=='string'||!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start<0||end<=start||end>text.length)return null;
    // The textarea collapses CRLF to LF. Translate its UTF-16 offsets
    // before slicing so all line endings outside the selection are kept.
    let first=0,last=0;
    for(let offset=0;offset<end;offset++){
      if(last===text.length)return null;
      if(text[last]==='\r'&&text[last+1]==='\n')last++;
      last++;
      if(offset+1===start)first=last;
    }
    if(splitsPair(text,first)||splitsPair(text,last))return null;
    return {before:text.slice(0,first),selected:text.slice(first,last),after:text.slice(last)};
  }
  function create(document){
    const $=id=>document.getElementById('message-rewrite-'+id);
    const dialog=$('dialog'),source=$('source'),replacement=$('replacement'),preview=$('preview');
    const selectionStep=$('selection'),editStep=$('edit'),useSelection=$('use'),copy=$('copy'),feedback=$('feedback');
    const instructions=$('instructions'),generate=$('generate'),save=$('save'),reselect=$('reselect');
    let editor=null;
    function reset(){
      editor=null;
      source.value=replacement.value=preview.value=instructions.value='';
      feedback.textContent='';
    }
    function close(){reset();if(dialog.open)dialog.close();}
    function reconcile(){
      if(editor&&!editor.isCurrent())close();
      return editor;
    }
    function choose(){
      if(!reconcile()||editor.busy)return;
      editor.parts=null;
      editor.generated=null;
      editor.output='';
      selectionStep.hidden=false;editStep.hidden=true;
      feedback.textContent='';
      replacement.value=preview.value='';
      useSelection.disabled=source.selectionStart===source.selectionEnd;
      source.focus({preventScroll:true});
    }
    function replacementText(){
      const {generated,initialValue,parts}=editor;
      if(generated?.display===replacement.value)return generated.text;
      return replacement.value===initialValue?parts.selected:replacement.value;
    }
    function update(){
      if(!reconcile()?.parts)return;
      const {before,after}=editor.parts;
      editor.output=before+replacementText()+after;
      preview.value=editor.output;
      buttons();
      feedback.textContent='';
    }
    function buttons(){
      const {parts,busy,output,text,saved}=editor;
      const eligible=!!parts&&parts.selected.length<=6000;
      const changed=output!==text;
      replacement.readOnly=instructions.readOnly=busy;
      reselect.disabled=busy;
      copy.disabled=busy||!changed;
      generate.disabled=busy||!eligible||!parts.selected.trim();
      save.disabled=busy||!eligible||!changed||!output.trim()||
        [...replacementText()].length>6000||[...output].length>64000||
        (saved?.parts===parts&&saved.output===output);
    }
    function onSelect(){
      if(editor&&!selectionStep.hidden)useSelection.disabled=source.selectionStart===source.selectionEnd;
    }
    for(const event of ['select','pointerup','keyup'])source.addEventListener(event,onSelect);
    document.addEventListener('selectionchange',onSelect);
    useSelection.onclick=()=>{
      if(!reconcile())return;
      const parts=selectionParts(editor.text,source.selectionStart,source.selectionEnd);
      if(!parts){feedback.textContent='请重新选择一段完整文字。';return;}
      editor.parts=parts;
      replacement.value=parts.selected;
      editor.initialValue=replacement.value;
      selectionStep.hidden=true;editStep.hidden=false;
      update();
      replacement.focus({preventScroll:true});replacement.select();
    };
    reselect.onclick=choose;
    replacement.addEventListener('input',()=>{
      if(editor?.generated&&editor.generated.display!==replacement.value)editor.generated=null;
      update();
    });
    async function submit(saving){
      const current=reconcile(),button=saving?save:generate;
      if(!current?.remote||!current.parts||button.disabled)return;
      const {parts,output}=current,previous=current.saveAttempt;
      const value=replacementText();
      const id=saving&&previous?.parts===parts&&previous.output===output
        ?previous.id:document.defaultView.crypto.randomUUID();
      if(saving)current.saveAttempt={parts,output,id};
      current.busy=true;buttons();
      feedback.textContent=saving?'正在保存新回答…':'正在生成选区的替换文字…';
      try{
        const digest=await current.remote.hash(current.text);
        if(reconcile()!==current)return;
        const body={request_id:id,source_sha256:digest,start:parts.before.length,
          end:parts.before.length+parts.selected.length};
        const result=await current.remote.request(saving?{...body,replacement:value}:{...body,instructions:instructions.value},saving);
        if(reconcile()!==current)return;
        if(saving){
          current.saved={parts,output};
          feedback.textContent='已保存新回答，关闭后可用回答版本箭头切换。';
        }else{
          replacement.value=result;
          current.generated={display:replacement.value,text:result};
          update();
          feedback.textContent='已生成替换文字。核对全文后可保存为新回答。';
        }
      }catch(error){
        if(reconcile()!==current)return;
        if(['rewrite_source_changed','rewrite_source_not_found','rewrite_source_unavailable'].includes(error?.message))
          feedback.textContent='源回复已变化，请关闭后从最新原文重选。';
        else if(error?.message==='session_busy'||error?.message==='generation_busy'||error?.message==='codex_generation_busy')
          feedback.textContent='当前会话还有正在处理的回复，完成后再试。';
        else if(error?.message==='rewrite_output_incomplete')
          feedback.textContent='模型未返回完整替换文字。可缩小选区后重新生成，或手动改写。';
        else if(error?.message==='rewrite_unavailable')
          feedback.textContent='当前连接暂时不能生成或保存，可继续手动改写并复制全文。';
        else if(error?.message==='codex_fork_history_unavailable')
          feedback.textContent='这段对话缺少对应的 Codex 轮次记录。原回答已保留，可复制改写预览。';
        else if(error?.message==='rewrite_voice_transcript_unavailable')
          feedback.textContent='无法核对这条语音当时发送的转写。原回答已保留，可复制改写预览。';
        else if(error?.message==='rewrite_voice_recording_unavailable')
          feedback.textContent='原录音暂不可读取。可复制改写预览，或在录音恢复后再次保存。';
        else if(error?.message==='fork_history_attachment_unavailable')
          feedback.textContent='原图暂不可读取，已保留原回答。可复制预览全文。';
        else if(error?.message==='fork_attachment_resend_unavailable')
          feedback.textContent='这条提问的原始输入暂无法保留。可复制预览全文。';
        else if(saving)feedback.textContent='保存尚未确认。可保持替换文字并再次点击核对。';
        else feedback.textContent='生成未确认。可手动填写，或再次点击发起新请求。';
      }finally{
        if(editor===current){current.busy=false;buttons();}
      }
    }
    generate.onclick=()=>void submit(false);
    save.onclick=()=>void submit(true);
    copy.onclick=async()=>{
      const current=reconcile();
      if(!current?.parts||copy.disabled)return;
      const output=current.output;
      try{
        await document.defaultView.navigator.clipboard.writeText(output);
        if(editor===current&&current.output===output)feedback.textContent='已复制改写后的全文。';
      }catch{
        if(editor!==current||current.output!==output)return;
        feedback.textContent='复制受浏览器限制，请手动选择预览文字。';
        preview.focus({preventScroll:true});preview.select();
      }
    };
    dialog.addEventListener('close',()=>{if(!dialog.open)reset();});
    return {open(text,isCurrent,remote=null){
      if(dialog.open||!isCurrent())return;
      editor={text,isCurrent,remote,parts:null,generated:null,initialValue:'',output:'',busy:false};
      $('model').hidden=save.hidden=!remote;
      source.value=text;
      source.setSelectionRange(0,0);
      selectionStep.hidden=false;editStep.hidden=true;useSelection.disabled=true;feedback.textContent='';
      dialog.showModal();
      source.focus({preventScroll:true});
    },close,reconcile};
  }
  return {selectionParts,create};
});
