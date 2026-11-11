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
    let editor=null;
    function reset(){
      editor=null;
      source.value=replacement.value=preview.value='';
      feedback.textContent='';
    }
    function close(){reset();if(dialog.open)dialog.close();}
    function reconcile(){
      if(editor&&!editor.isCurrent())close();
      return editor;
    }
    function choose(){
      if(!reconcile())return;
      editor.parts=null;
      editor.output='';
      selectionStep.hidden=false;editStep.hidden=true;
      feedback.textContent='';
      replacement.value=preview.value='';
      useSelection.disabled=source.selectionStart===source.selectionEnd;
      source.focus();
    }
    function update(){
      if(!reconcile()?.parts)return;
      const {before,selected,after}=editor.parts;
      const value=replacement.value===editor.initialValue?selected:replacement.value;
      editor.output=before+value+after;
      preview.value=editor.output;
      copy.disabled=editor.output===editor.text;
      feedback.textContent='';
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
      replacement.focus();replacement.select();
    };
    $('reselect').onclick=choose;
    replacement.addEventListener('input',update);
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
        preview.focus();preview.select();
      }
    };
    dialog.addEventListener('close',()=>{if(!dialog.open)reset();});
    return {open(text,isCurrent){
      if(dialog.open||!isCurrent())return;
      editor={text,isCurrent,parts:null,initialValue:'',output:''};
      source.value=text;
      source.setSelectionRange(0,0);
      selectionStep.hidden=false;editStep.hidden=true;useSelection.disabled=true;feedback.textContent='';
      dialog.showModal();
      source.focus();
    },close,reconcile};
  }
  return {selectionParts,create};
});
