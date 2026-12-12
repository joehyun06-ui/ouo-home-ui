const {test}=require('node:test');
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const path=require('node:path');
const {normalize}=require('./memory-evidence.js');

const backendRoot=process.env.GUITTING_MEMORY_BACKEND_ROOT;
const python=process.env.TEST_PYTHON||'python';
const script=String.raw`
import json
import sqlite3
from backend.memory_evidence_readonly import build_snapshot
c=sqlite3.connect(':memory:')
c.executescript("""
CREATE TABLE memory_items(id INTEGER PRIMARY KEY, memory_key TEXT, normalized_content TEXT,
 last_confirmed_at TEXT, scope_type TEXT, scope_ref TEXT, status TEXT, sensitivity TEXT);
CREATE TABLE memory_sources(id INTEGER PRIMARY KEY, memory_id INTEGER,
 evidence_event_id INTEGER, canonical_message_id INTEGER, evidence_type TEXT, evidence_role TEXT);
CREATE TABLE memory_evidence_events(id INTEGER PRIMARY KEY, canonical_message_id INTEGER,
 evidence_type TEXT, reality_scope TEXT, subject_scope TEXT);
CREATE TABLE messages(id INTEGER PRIMARY KEY, meta TEXT, direction TEXT, kind TEXT);
""")
c.execute("INSERT INTO memory_items VALUES (1,?,?,?,?,?,?,?)",
('m'*32,'Friday at 16:30','2026-10-24T10:00:00Z','session','s1','active','normal'))
c.execute("INSERT INTO messages VALUES(1,?,'in','user')",('{"api_session":"s1"}',))
c.execute("INSERT INTO memory_evidence_events VALUES (1,1,'confirmed_user_fact','real','user')")
c.execute("INSERT INTO memory_sources VALUES (1,1,1,1,'confirmed_user_fact','user')")
safe=build_snapshot(c,session_id='s1',allowed_sessions=('s1','s2'))
c.execute("UPDATE messages SET meta=?",('{"api_session":"s2"}',))
isolation=build_snapshot(c,session_id='s1',allowed_sessions=('s1','s2'))
c.execute("UPDATE messages SET meta=?",('{"api_session":"s1"}',))
c.execute("INSERT INTO messages VALUES(2,?,'in','user')",('{"api_session":"s2"}',))
c.execute("INSERT INTO memory_evidence_events VALUES (2,2,'confirmed_user_fact','real','user')")
c.execute("INSERT INTO memory_sources VALUES (2,1,2,2,'confirmed_user_fact','user')")
mixed_foreign=build_snapshot(c,session_id='s1',allowed_sessions=('s1','s2'))
c.execute("UPDATE messages SET meta=? WHERE id=2",('{"channel":"web"}',))
mixed_unbound=build_snapshot(c,session_id='s1',allowed_sessions=('s1','s2'))
c.execute("DELETE FROM memory_sources WHERE id=2")
c.execute("UPDATE messages SET direction='out',kind='reply' WHERE id=1")
role_forged=build_snapshot(c,session_id='s1',allowed_sessions=('s1','s2'))
c.execute("UPDATE messages SET direction='in',kind='user' WHERE id=1")
c.execute("UPDATE memory_items SET sensitivity='sensitive'")
sensitive=build_snapshot(c,session_id='s1',allowed_sessions=('s1','s2'))
print(json.dumps({"safe":safe,"isolated":isolation,"sensitive":sensitive,"mixed_foreign":mixed_foreign,"mixed_unbound":mixed_unbound,"role_forged":role_forged},sort_keys=True))
c.close()
`;

test('PR #133 real backend projection matches PR #32 UI schema without any network',()=>{
  assert.ok(backendRoot,'GUITTING_MEMORY_BACKEND_ROOT must name the pinned review checkout');
  const raw=execFileSync(python,['-c',script],{
    cwd:path.resolve(backendRoot),encoding:'utf8',timeout:15000,
    env:{...process.env,PYTHONDONTWRITEBYTECODE:'1'},
  });
  const data=JSON.parse(raw);
  const selected=normalize(data.safe,'s1');
  assert.equal(selected.length,1);
  assert.equal(selected[0].answer,'Friday at 16:30');
  assert.equal(selected[0].sources[0],'memory-source-1');
  assert.throws(()=>normalize(data.safe,'s2'));
  assert.deepEqual(normalize(data.isolated,'s1'),[]);
  assert.deepEqual(normalize(data.sensitive,'s1'),[]);
  assert.deepEqual(normalize(data.mixed_foreign,'s1'),[]);
  assert.deepEqual(normalize(data.mixed_unbound,'s1'),[]);
  assert.deepEqual(normalize(data.role_forged,'s1'),[]);
});
