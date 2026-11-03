"""Disposable real action routes/factories with a synthetic native transport."""
import asyncio
import contextlib
import copy
from datetime import datetime,timezone
import hashlib
import json
from pathlib import Path
import socket
import sqlite3
import sys
import tempfile
from threading import RLock
from types import SimpleNamespace

sys.path.insert(0,str(Path(sys.argv[1]).resolve()))
from fastapi import FastAPI,HTTPException,Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
import uvicorn
import httpx
from backend import codex_generation_store as store
from backend.codex_canary_loop_integration import CodexCanaryLoopIntegration
from backend.codex_generation_protocol import CodexProcessActivityGate
from backend.web_session_provider_authority import WebSessionProviderAuthority
from backend.web_codex_compaction import Compactions
from backend.web_context_actions_routes import install_loop
from backend.web_context_budget import read as budget_read
from backend.web_session_context_routes import install_loop as install_context_loop
from backend import web_session_context as session_context
from backend.usage_ledger_entrypoint import load_loop as load_ledger_services, install_relay as install_ledger_relay
from backend.usage_ledger_preflight import mock_plan
from backend.usage_ledger_journal import CollectionJournal
from backend.usage_ledger_storage import maintain


with tempfile.TemporaryDirectory(prefix='guiting-actions-offline-') as tmp:
    root=Path(tmp);relay=root/'relay.sqlite';native=root/'native.sqlite'
    cfg={'active_session':'actions-api','sessions':[{'id':sid,'title':'离线 Mock · 合成数据','provider':mode,'since_id':0,'created_at':''} for sid,mode in [('actions-api','api'),('actions-codex','codex'),('storage-api','api')]]}
    def auth(request):
        if request.headers.get('authorization')!='Bearer actions-offline-fixture':raise HTTPException(401)
    legacy=SimpleNamespace(load_config=lambda:copy.deepcopy(cfg),save_config=lambda value:cfg.update(copy.deepcopy(value)),now_iso=lambda:datetime.now(timezone.utc).isoformat(),RELAY_DB=relay,check_internal_auth=auth)
    async def internal_json(request):return await request.json()
    legacy.read_internal_json=internal_json
    authority=WebSessionProviderAuthority(legacy);lock=RLock();persona='synthetic offline persona'
    store.initialize(native)
    def pin(sid):store.pin_session(native,api_session=sid,model='mock-native',model_provider='openai',reasoning_effort=None,persona_hash=hashlib.sha256(persona.encode()).hexdigest())
    pin('actions-codex')
    with contextlib.closing(store.connect(native)) as conn:
        conn.execute("UPDATE codex_sessions SET thread_id='actions-thread',thread_attempt_id='mock-attempt',cwd=? WHERE api_session='actions-codex'",(str(root),))
    with sqlite3.connect(relay) as conn:
        conn.executescript('''CREATE TABLE messages(id INTEGER PRIMARY KEY,ts TEXT,direction TEXT,kind TEXT,text TEXT,meta TEXT);
            CREATE TABLE web_context_observations(session_id TEXT PRIMARY KEY,payload TEXT);''')
        conn.execute('INSERT INTO messages VALUES (1,?,?,?,?,?)',(datetime.now(timezone.utc).isoformat(),'in','user','synthetic source message',json.dumps({'api_session':'actions-codex'})))
        conn.execute('INSERT INTO web_context_observations VALUES (?,?)',('actions-codex',json.dumps({'model':'mock-native','canonical_message_id':1,'context_tokens':180000,'context_window':200000,'usage':{},'observed_at':datetime.now(timezone.utc).isoformat()})))
    for sid in ('actions-api','actions-codex'):
        value=session_context.defaults();value.update(user_name='合成称呼',tone='合成继承语气',state_enabled=False,project='fixture-disabled-secret',time_enabled=False,timezone='Asia/Singapore')
        session_context.save(relay,sid,{'revision':0,'config':value})
    plan=mock_plan();plan['storage']={'persistent_root':str(root),'ledger_db':str(root/'ledger.sqlite'),
                                    'relay_db':str(relay),'codex_db':str(native)}
    plan_path=root/'ledger-plan.json';plan_path.write_text(json.dumps(plan))
    ledger_env={'GUITING_LEDGER_MODE':'history','GUITING_LEDGER_PLAN':str(plan_path),
                'GUITING_LEDGER_ACTIVATION_ID':'11111111-1111-4111-8111-111111111111',
                'GUITING_LEDGER_CONTINUATION_KEY':'synthetic-only-actions-fixture-hmac-key'}
    services=load_ledger_services(ledger_env,persistent_root=root,relay_db=relay,native_db=native)
    ledger=services.ledger;compaction_receipts=services.manual_compactions
    calls=[]
    async def resume(**kwargs):return {'data':[]}
    async def compact_request(method,params):
        calls.append(method)
        manager.receive('turn/started',{'threadId':'actions-thread','turn':{'id':'actions-compact-turn','status':'inProgress'}})
        manager.receive('item/completed',{'threadId':'actions-thread','turnId':'actions-compact-turn','item':{'type':'contextCompaction'}})
        manager.receive('thread/tokenUsage/updated',{'threadId':'actions-thread','turnId':'actions-compact-turn','tokenUsage':{'last':{'totalTokens':6000},'total':{'totalTokens':990000},'modelContextWindow':200000}})
        manager.receive('turn/completed',{'threadId':'actions-thread','turn':{'id':'actions-compact-turn','status':'completed'}})
        return {}
    async def pin_mock(sid):pin(sid)
    runtime=SimpleNamespace(config=SimpleNamespace(store_path=native),relay_db=relay,persona_loader=lambda:persona,generation_enabled=True,
        controller=SimpleNamespace(pin_session=pin_mock,retire_session=lambda sid:None),
        foundation=SimpleNamespace(runtime=SimpleNamespace(scope=lambda **kw:SimpleNamespace(request=compact_request)),generation=SimpleNamespace(resume_thread=resume),activity_gate=CodexProcessActivityGate()))
    manager=Compactions(runtime,usage_collector=compaction_receipts);manager.initialize();runtime.compactions=manager
    job=store.enqueue_job(native,api_session='actions-codex',canonical_message_id=1,input_digest='a'*64,generation_id='mock-seed-generation',client_message_id='mock-seed-client',callback_identity='mock-seed-callback')
    with contextlib.closing(store.connect(native)) as conn:
        conn.execute("UPDATE codex_generation_jobs SET status='completed',thread_id='actions-thread',turn_id='mock-seed-turn' WHERE id=?",(job['id'],))
    integration=object.__new__(CodexCanaryLoopIntegration);integration.session_authority=authority;integration._session_lock=lock;integration.runtime=runtime
    services.bind_authority(authority,lock,create_session=integration.create_web_session)
    # Explicit history mode records the intentional unobserved interval; the
    # loop remains authoritative while the public app only forwards ledger calls.
    reader=load_ledger_services(ledger_env,persistent_root=root,relay_db=relay,native_db=native)
    reader.bind_authority(authority,lock)
    storage_base={'mode':'api','provider_id':'mock-storage','session_id':'storage-api','model':'mock-storage','dialect':'openai_responses','usage_complete':True,'status':'completed',
        'raw_usage':{'input_tokens':10,'output_tokens':2,'total_tokens':12,'input_tokens_details':{'cached_tokens':8}},
        'price':{'currency':'USD','price_id':'synthetic-only','per_million':{'input':'1','output':'2','cache_read':'0.1'},'write_in_input_rate':True}}
    for i in range(27):ledger.append({**storage_base,'request_id':'storage-'+str(i),'turn_id':'storage-turn-'+str(i),'at':'2026-10-22T02:00:00Z' if i<8 else '2026-10-24T02:00:00Z'})
    journal=CollectionJournal(ledger,'api');journal.start({**storage_base,'request_id':'pending-storage','at':'2026-10-24T02:00:00Z'})
    maintain(ledger,'api',raw_before='2026-10-23T00:00:00Z')
    sock=socket.socket();sock.bind(('127.0.0.1',0));sock.listen(128);port=sock.getsockname()[1]
    @contextlib.asynccontextmanager
    async def lifespan(app):
        async def work():
            while True:
                await manager.run_once();await asyncio.sleep(.01)
        task=asyncio.create_task(work());print(json.dumps({'port':port,'fixture':'offline_mock'}),flush=True)
        try:yield
        finally:
            task.cancel()
            with contextlib.suppress(asyncio.CancelledError):await task
    app=FastAPI(lifespan=lifespan);app.add_middleware(CORSMiddleware,allow_origins=[sys.argv[2]],allow_methods=['GET','POST','PUT','PATCH'],allow_headers=['Authorization','Content-Type'])
    install_loop(app,legacy,integration,runtime,**services.action_kwargs())
    install_context_loop(app,legacy,integration)
    loop_app=FastAPI();internal_token='synthetic-only-ledger-internal-token-12345'
    def internal_auth(request):
        if request.headers.get('x-api-loop-internal-token')!=internal_token:raise HTTPException(401)
    reader.install_reader(loop_app,check_auth=internal_auth,prefix='/loop')
    def proxy_client(**kwargs):return httpx.AsyncClient(transport=httpx.ASGITransport(app=loop_app),**kwargs)
    relay_side=SimpleNamespace(app=app,check_auth=auth,loop_base_url=lambda:'http://127.0.0.1:3020',
                               API_LOOP_INTERNAL_TOKEN=internal_token)
    install_ledger_relay(relay_side,ledger_env,client_factory=proxy_client)
    # Aliases only for this fixture: same real action endpoint functions, no
    # additional relay/SDK process or production entrypoint is started.
    for route in list(app.routes):
        if getattr(route,'path','').startswith('/loop/'):
            app.add_api_route(route.path.replace('/loop/','/app/',1),route.endpoint,methods=list(route.methods))
    @app.get('/app/sessions')
    def sessions(request:Request):auth(request);return authority.sessions_public()
    @app.get('/app/provider/capabilities')
    def capabilities(request:Request):
        auth(request);return {'contract_version':1,'web_sessions':{'provider_immutable':True,'providers':{'api':{'create':True},'codex':{'create':True}}}}
    @app.get('/app/stream')
    async def foreground_stream(request:Request):
        if request.query_params.get('token')!='actions-offline-fixture':auth(request)
        async def events():
            while True:
                yield ': synthetic foreground fixture\n\n'
                await asyncio.sleep(5)
        return StreamingResponse(events(),media_type='text/event-stream',headers={'Cache-Control':'private, no-store'})
    @app.get('/app/history')
    def history(request:Request):
        auth(request)
        with sqlite3.connect(relay) as conn:
            rows=conn.execute("SELECT id,ts,direction,kind,text,meta FROM messages WHERE json_extract(meta,'$.api_session')=? AND id>? ORDER BY id LIMIT 500",
                              (request.query_params.get('session_id'),int(request.query_params.get('since','0')))).fetchall()
        return {'messages':[{'id':r[0],'ts':r[1],'from':'human' if r[2]=='in' else 'ai','kind':r[3],'text':r[4],'meta':json.loads(r[5])} for r in rows]}
    @app.get('/app/sessions/{sid}/context-budget')
    def budget(sid:str,request:Request):auth(request);return budget_read(relay,sid,authority.provider_for_session(sid))
    @app.post('/fixture/prepare-eligible')
    def prepare_eligible(request:Request):
        auth(request)
        observed=datetime.now(timezone.utc).isoformat()
        with sqlite3.connect(relay) as conn:
            conn.execute('INSERT INTO messages VALUES (2,?,?,?,?,?)',(observed,'out','reply','synthetic completed reply',json.dumps({'api_session':'actions-codex'})))
            conn.execute('INSERT OR REPLACE INTO web_context_observations VALUES (?,?)',('actions-codex',json.dumps({'model':'mock-native','canonical_message_id':1,'context_tokens':500000,'context_window':1000000,'usage':{},'observed_at':observed})))
        return {'ok':True}
    @app.post('/fixture/rollover-eligible')
    def rollover_eligible(request:Request):
        auth(request)
        sid=request.query_params.get('sid')
        if authority.provider_for_session(sid)!='codex':raise HTTPException(400)
        observed=datetime.now(timezone.utc).isoformat()
        with sqlite3.connect(relay) as conn:
            conn.execute('INSERT INTO messages VALUES (3,?,?,?,?,?)',(observed,'in','user','synthetic continuation source',json.dumps({'api_session':sid})))
            conn.execute('INSERT INTO messages VALUES (4,?,?,?,?,?)',(observed,'out','reply','synthetic continuation complete',json.dumps({'api_session':sid})))
            conn.execute('INSERT OR REPLACE INTO web_context_observations VALUES (?,?)',(sid,json.dumps({'model':'mock-native','canonical_message_id':3,'context_tokens':600000,'context_window':1000000,'usage':{},'observed_at':observed})))
        return {'ok':True}
    @app.post('/fixture/priority-observation')
    def priority_observation(request:Request):
        auth(request)
        sid=request.query_params.get('sid');used=int(request.query_params.get('tokens','0'))
        if authority.provider_for_session(sid)!='codex' or used not in (700000,800000):raise HTTPException(400)
        with sqlite3.connect(relay) as conn:
            row=conn.execute('SELECT payload FROM web_context_observations WHERE session_id=?',(sid,)).fetchone()
            if not row:raise HTTPException(400)
            value=json.loads(row[0]);value.update(context_tokens=used,observed_at=datetime.now(timezone.utc).isoformat())
            conn.execute('UPDATE web_context_observations SET payload=? WHERE session_id=?',(json.dumps(value),sid))
        return {'ok':True}
    @app.get('/fixture/stats')
    def stats(request:Request):
        auth(request)
        with sqlite3.connect(relay) as conn:messages=conn.execute('SELECT COUNT(*) FROM messages').fetchone()[0]
        with contextlib.closing(ledger.connect()) as conn:registrations=conn.execute('SELECT COUNT(*) FROM usage_ledger_continuations').fetchone()[0]
        return {'messages':messages,'registrations':registrations,'calls':calls,'storage_records':len(ledger.records('api','storage-api'))}
    @app.post('/fixture/delete-storage')
    def delete_storage(request:Request):
        auth(request)
        return reader.delete_session('storage-api')
    @app.post('/fixture/late-storage')
    def late_storage(request:Request):
        auth(request)
        return {'inserted':ledger.append({**storage_base,'request_id':'late-storage','turn_id':'late-turn','at':datetime.now(timezone.utc).isoformat()})}
    def forbidden(*args,**kwargs):raise AssertionError('fixture forbids outbound networking')
    socket.create_connection=forbidden;socket.socket.connect=forbidden;socket.getaddrinfo=forbidden
    uvicorn.Server(uvicorn.Config(app,log_level='critical',access_log=False,loop='asyncio')).run(sockets=[sock])
