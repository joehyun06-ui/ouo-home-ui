const {test}=require('node:test');
const assert=require('node:assert/strict');
const {selectionParts}=require('./message-rewrite.js');

test('partial rewrites use the selected occurrence and preserve source outside it',()=>{
  const source='**相同**\r\n段落 🙂\r\n**相同**\r尾声';
  const display=source.replace(/\r\n?/g,'\n');
  const start=display.lastIndexOf('相同');
  const parts=selectionParts(source,start,start+2);
  assert.deepEqual(parts,{before:'**相同**\r\n段落 🙂\r\n**',selected:'相同',after:'**\r尾声'});
  assert.equal(parts.before+'改写'+parts.after,'**相同**\r\n段落 🙂\r\n**改写**\r尾声');
  assert.equal(parts.before+parts.after,'**相同**\r\n段落 🙂\r\n****\r尾声');
});

test('partial rewrites translate textarea offsets at both document boundaries',()=>{
  assert.deepEqual(selectionParts('A\r\n🙂\rB',0,6),{before:'',selected:'A\r\n🙂\rB',after:''});
  assert.deepEqual(selectionParts('A\r\n🙂\rB',2,4),{before:'A\r\n',selected:'🙂',after:'\rB'});
  assert.deepEqual(selectionParts('A\r\n🙂\rB',1,2),{before:'A',selected:'\r\n',after:'🙂\rB'});
});

test('invalid, collapsed or split-surrogate selections cannot produce a replacement',()=>{
  for(const [start,end] of [[0,0],[-1,2],[2,1],[2,3],[0,2],[0,7],[1,1.5]]){
    assert.equal(selectionParts('A🙂\r\nB',start,end),null);
  }
});
