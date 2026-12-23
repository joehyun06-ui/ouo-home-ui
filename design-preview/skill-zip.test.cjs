const {test} = require('node:test');
const assert = require('node:assert/strict');
const zip = require('./skill-zip.js');
const {bundle} = require('./skill-zip.fixture.cjs');
const asZip = buf => new File([buf],'book.zip',{type:'application/zip'});
const open = files => zip.open(asZip(bundle(files)));
async function read(files) {
  const a = await open(files);
  return a.select(a.paths[0]);
}

test('ZIP reads stored and streamed deflate, retains Markdown and its chosen references', async()=>{
  const main = '---\nname: "写作"\n---\n# 我的书\n参阅 notes/补充.txt';
  const f = await read([['__MACOSX/._SKILL.md','ignored'],['my-skill/',''],
    ['my-skill/SKILL.md','\ufeff'+main.replaceAll('\n','\r\n'),{descriptor:true}],
    ['my-skill/README.md','手动选择'], ['my-skill/references/章一.md','内容甲',{stored:true}],
    ['my-skill/notes/补充.txt','内容乙'],['my-skill/script.js','blocked'],['my-skill/image.png',Buffer.from([255])],
    ['my-skill/.hidden.md','blocked'],['outside.md','blocked']]);
  assert.equal(f.title,'写作');
  assert.equal(f.choices.length,3);
  const picks = f.choices.filter(x=>x.checked).map(x=>x.name);
  assert.deepEqual(picks,['references/章一.md','notes/补充.txt']);
  const doc = await f.compose(picks);
  assert.equal(Buffer.byteLength(doc.body),f.estimate(picks));
  assert.ok(doc.body.startsWith(main));
  assert.match(doc.body,/references\/章一.md[\s\S]*内容甲[\s\S]*内容乙/);
  assert.doesNotMatch(doc.body,/blocked|手动选择/);
  assert.equal((await f.compose([])).body,main);
  assert.match((await f.compose(['README.md'])).body,/手动选择/);
  await assert.rejects(f.compose(['script.js']),/zipInvalid/);
});

test('ZIP accepts root folder markers and legacy Chinese paths without selecting partial matches', async()=>{
  const gbk = Buffer.concat([Buffer.from([0xd6,0xd0,0xce,0xc4]), Buffer.from('.txt')]);
  const f = await read([['./',''], ['./SKILL.md','参阅 ./old-notes.md 和 中文.txt'],
    ['./notes.md','private'], ['./old-notes.md','chosen'], [gbk,'中文说明',{legacy:true}]]);
  assert.deepEqual(f.choices.filter(x=>x.checked).map(x=>x.name),['old-notes.md','中文.txt']);
  assert.match((await f.compose(['中文.txt'])).body,/中文说明/);
});

test('ZIP nested skills do not absorb siblings, children or parent files', async()=>{
  const a = await open([['SKILL.md','parent'], ['references/a.md','one'],
    ['nested/skill.MD','# A'],['nested/references/child.md','child'],
    ['second/SKILL.md','other'],['second/README.md','notes']]);
  assert.deepEqual(a.paths,['SKILL.md','nested/skill.MD','second/SKILL.md']);
  const root = await a.select(a.paths[0]), child = await a.select(a.paths[1]);
  assert.equal(root.title,'book');
  assert.equal(child.title,'A');
  assert.equal((await a.select(a.paths[2])).title,'second');
  assert.deepEqual(root.choices.map(x=>x.name),['references/a.md']);
  assert.deepEqual(child.choices.map(x=>x.name),['references/child.md']);
  await assert.rejects(root.compose(['nested/skill.MD']),/zipInvalid/);
});

test('ZIP rejects invalid paths, duplicate names, symlinks, encryption and missing main', async()=>{
  const base = ['SKILL.md','main'];
  for (const path of ['../notes.md','x/../SKILL.md','/abs.md','C:\\abs.md','skill.md','a\0.md'])
    await assert.rejects(open([base,[path,'x']]),/zipPath/);
  await assert.rejects(open([base,['link.md','x',{link:true}]]),/zipPath/);
  await assert.rejects(open([['SKILL.md','x',{locked:true}]]),/zipLocked/);
  await assert.rejects(open([['README.md','only']]),/zipMissing/);
  await assert.rejects(read([['SKILL.md','  ']]),/body/);
  await assert.rejects(read([['SKILL.md',Buffer.from([255])]]),/utf8/);
  await assert.rejects(read([['SKILL.md','a\0b']]),/utf8/);
});

test('ZIP checks lengths and CRC then limits input, expansion and the merged UTF-8 text', async()=>{
  const buf = bundle([['SKILL.md','Hello',{stored:true}]]);
  const invalid = Buffer.from(buf); invalid[invalid.indexOf('Hello')] ^= 1;
  const damaged = await zip.open(asZip(invalid));
  await assert.rejects(damaged.select('SKILL.md'),/zipInvalid/);
  for (const b of [Buffer.from('not a ZIP'),buf.subarray(0,-3)]) await assert.rejects(zip.open(asZip(b)),/zipInvalid/);
  await assert.rejects(zip.open({size:10485761}),/zipLarge/);
  await assert.rejects(open(Array.from({length:513},(_,n)=>[n+'.md','a',{stored:true}])),/zipCount/);
  await assert.rejects(read([['SKILL.md','a'.repeat(65537)]]),/large/);
  await assert.rejects(read([['SKILL.md','a'.repeat(200000),{declared:15}]]),/zipInvalid/);
  const f = await read([['SKILL.md','甲'.repeat(21000)],['references/test.md','乙'.repeat(1000)]]);
  await assert.rejects(f.compose(['references/test.md']),/zipBudget/);
  assert.equal(Buffer.byteLength((await f.compose([])).body),63000);
  const exact = await read([['SKILL.md','x'.repeat(65536)]]);
  assert.equal((await exact.compose([])).body.length,65536);
});
