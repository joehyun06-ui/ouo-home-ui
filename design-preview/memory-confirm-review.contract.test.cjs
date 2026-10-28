const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const manifest=require('./memory-confirm-review.contract.json');
const ui=require('./memory-confirm-review.js');

test('review manifest MUST forbid real network write and keep auth fields server only',()=>{
  assert.equal(manifest.schema,'guitting-memory-confirmation-review-contract-v1');
  assert.equal(manifest.status,'design_only_not_transport');
  assert.equal(manifest.memory_write_http_route,null);
  assert.equal(manifest.preflight_would_write,false);
  assert.equal(manifest.backend_internal.ticket_transport_available,false);
  assert.equal(manifest.backend_internal.actual_human_consent_verified,false);
  assert.equal(manifest.backend_internal.ticket_multi_worker_durable,false);
  assert.equal(manifest.backend_internal.principal_or_epoch_from_client_forbidden,true);
  assert.deepEqual(manifest.backend_internal.auth_provider_fields_server_only,
    ['principal_id','auth_epoch','session_id','canonical_sessions']);
  assert.equal(manifest.frontend_offline_review.enabled_by_default,false);
  assert.equal(manifest.frontend_offline_review.writes_memory,false);
  assert.equal(manifest.frontend_offline_review.sends_memory_content_to_server,false);
  assert.equal(manifest.frontend_offline_review.generates_real_confirmation_ticket,false);
});
test('frontend offline review matches documented timing, content and phrase',()=>{
  const documented=manifest.frontend_offline_review;
  assert.equal(ui.reviewContract.reviewPhrase,documented.review_phrase);
  assert.equal(ui.reviewContract.previewTtlSeconds,documented.preview_ttl_seconds);
  assert.equal(ui.reviewContract.previewMaxChars,documented.preview_max_chars);
  assert.equal(ui.reviewContract.writesMemory,documented.writes_memory);
  assert.equal(ui.reviewContract.sendsMemoryContentToServer,documented.sends_memory_content_to_server);
  assert.equal(ui.reviewContract.generatesRealTicket,documented.generates_real_confirmation_ticket);
  assert.notEqual(ui.reviewContract.reviewPhrase,manifest.backend_internal.confirm_phrase,
    'offline rehearsal MUST NOT be confused with a real server confirmation');
});
test('verified checkout has identical JSON contract; no untrusted network source',()=>{
  const root=process.env.GUITTING_CONFIRMATION_BACKEND_ROOT;
  if(!root)return;
  const source=path.join(root,'backend','contracts','memory_confirmation_review_v1.json');
  const backend=JSON.parse(fs.readFileSync(source,'utf8'));
  assert.deepEqual(manifest,backend);
});
