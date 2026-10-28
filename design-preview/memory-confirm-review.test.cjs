const test=require('node:test'),assert=require('node:assert/strict');
const {isEnabled,validateContent}=require('./memory-confirm-review.js');
test('default OFF outside explicit localhost review query',()=>{
  assert.equal(isEnabled({hostname:'example.com',search:'?memory_confirm_review=1'}),false);
  assert.equal(isEnabled({hostname:'localhost.evil.test',search:'?memory_confirm_review=1'}),false);
  assert.equal(isEnabled({hostname:'localhost',search:''}),false);
  assert.equal(isEnabled({hostname:'127.0.0.1',search:'?memory_confirm_review=0'}),false);
  assert.equal(isEnabled({hostname:'localhost',search:'?memory_confirm_review=1'}),true);
  assert.equal(isEnabled({hostname:'127.0.0.1',search:'?memory_confirm_review=1'}),true);
  assert.equal(isEnabled(),false);
});
test('normal text 1 to 1000, no control chars, no leading or trailing whitespace',()=>{
  assert.equal(validateContent('Synthetic memory rehearsal'),true);
  assert.equal(validateContent('<img src=x onerror=alert(1)>'),true);
  for(const value of ['', ' ',' x','x ','x\n','x'.repeat(1001),'\u0000x',42,null])assert.equal(validateContent(value),false);
  assert.equal(validateContent('x'.repeat(1000)),true);
});
