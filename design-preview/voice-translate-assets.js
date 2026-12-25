/* Firefox Translations en → zh-Hans v2.2 and Bergamot WASM v3.0.
 * The model files, engine and glue are unmodified Mozilla releases (MPL 2.0).
 * License: vendor/bergamot-LICENSE.txt
 * Models: https://github.com/mozilla/translations
 * WASM source: https://github.com/mozilla/translations/tree/1de4a085d3a7afb625c51a60aabb5ad298e4059f
 * JS source: https://github.com/mozilla-firefox/firefox/tree/FIREFOX_141_0_RELEASE/toolkit/components/translations/bergamot-translator
 * Each record gives the Mozilla Remote Settings attachment suffix, byte count and SHA-256.
 */
'use strict';
const files={
  model:['models/a7ff7d5e-e67e-406c-a34b-a7edea35b10e.bin',43849787,
    '4e5accc141373565ddc8fa1565bceaa8d0c3482a82cab8131c719ebcc6c2157c'],
  srcvocab:['models/ea98c52c-58dc-45d5-af23-38f2b029d020.spm',806952,
    'bd9b65504acc6d9726dd281f7defc2adb7c2c22d0688fe2f84697de25197c8c5'],
  trgvocab:['models/bddbda68-d4d2-4317-a0a1-119caa47525e.spm',772004,
    'aded6993c36e440284d11cec3f6b8aef9c0e43188a772d80be342a713adf223d'],
  lex:['models/da8fccc0-31df-4665-9703-96d36606e019.bin',6506248,
    '4a5e5827788060f1d718a8132b69440929387514a045796e9b77f935db68c055'],
  wasm:['wasm/05082c31-aee8-4249-9e01-c1865afd7520.wasm',4960506,
    'a3a89d9ad0a4ed8f27bf3e403701b23f5709816f6376438503f2fa5b0182c2dc'],
};

if(typeof module!=='undefined')module.exports=files;
