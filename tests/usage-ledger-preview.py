"""Disposable offline ledger ASGI fixture. No real chats, memory, SDK or keys."""
import asyncio
import contextlib
import json
from pathlib import Path
import socket
import sqlite3
import sys
import tempfile

sys.path.insert(0,str(Path(sys.argv[1]).resolve()))
from backend.usage_ledger import Ledger
from backend.usage_ledger_codex import CodexCollector
from backend.usage_ledger_routes import install
from fastapi import FastAPI,HTTPException
from fastapi.middleware.cors import CORSMiddleware
import uvicorn

with tempfile.TemporaryDirectory(prefix='guiting-ledger-offline-') as tmp:
    ledger=Ledger(Path(tmp)/'usage.sqlite')
    price={'currency':'USD','price_id':'synthetic-not-current-prices','per_million':{'input':'1','output':'2','cache_read':'0.1','cache_write':'1.25'}}
    base={'mode':'api','provider_id':'mock-api','request_id':'request-1','turn_id':'turn-1','session_id':'mock-session','at':'2026-10-23T02:00:00Z','model':'mock-a','dialect':'openai_responses','usage_complete':True,'status':'completed','latency_ms':680,'retry_count':0,'price':price,
          'raw_usage':{'input_tokens':7000,'output_tokens':1800,'total_tokens':8800,'input_tokens_details':{'cached_tokens':6692,'cache_write_tokens':308},'output_tokens_details':{'reasoning_tokens':300}},
          'context':{'tokens':98100,'limit':200000,'source':'offline_mock','observed_at':'2026-10-23T02:00:00Z','stale':False},'prefix_fingerprint':'a'*64}
    ledger.append(base)
    # Actual passive collector -> native identities -> SQLite -> browser contract.
    # Every event and database below is synthetic and disposable.
    relay,native=Path(tmp)/'native-relay.sqlite',Path(tmp)/'native-jobs.sqlite'
    with sqlite3.connect(relay) as conn:
        conn.execute('CREATE TABLE messages(id INTEGER PRIMARY KEY,direction TEXT,kind TEXT,meta TEXT)')
    with sqlite3.connect(native) as conn:
        conn.execute('CREATE TABLE codex_sessions(api_session TEXT PRIMARY KEY,thread_id TEXT,model TEXT)')
        conn.execute('CREATE TABLE codex_generation_jobs(id INTEGER PRIMARY KEY,api_session TEXT,canonical_message_id INTEGER,thread_id TEXT,turn_id TEXT,status TEXT)')
        conn.execute("INSERT INTO codex_sessions VALUES ('mock-session','mock-thread','mock-codex')")
    collector=CodexCollector(ledger,relay_db=relay,store_path=native,provider_id='mock-subscription',exclusive_threads=True)
    def counters(inp,out,reasoning):return {'inputTokens':inp,'outputTokens':out,'totalTokens':inp+out,'reasoningOutputTokens':reasoning,'cachedInputTokens':0}
    for n,inp,out,reasoning in [(1,1000,200,50),(2,6000,1400,250)]:
        turn='mock-turn-'+str(n)
        with sqlite3.connect(native) as conn:conn.execute('INSERT INTO codex_generation_jobs VALUES (?,?,?,?,?,?)',(n,'mock-session',n,'mock-thread',turn,'completed'))
        with sqlite3.connect(relay) as conn:conn.execute('INSERT INTO messages VALUES (?,?,?,?)',(n,'in','user',json.dumps({'api_session':'mock-session'})))
        collector.receive('turn/started',{'threadId':'mock-thread','turn':{'id':turn,'status':'inProgress'}},epoch=1)
        raw={'total':counters(inp,out,reasoning),'last':counters(5000,1200,200) if n==2 else counters(inp,out,reasoning),'modelContextWindow':200000}
        collector.receive('thread/tokenUsage/updated',{'threadId':'mock-thread','turnId':turn,'tokenUsage':raw},epoch=1)
        collector.receive('turn/completed',{'threadId':'mock-thread','turn':{'id':turn,'status':'completed'}},epoch=1)
        collector.reconcile(epoch=1)
    ledger.append({**base,'session_id':'other-session','request_id':'other-1','model':'mock-b','raw_usage':None,'usage_complete':False,'status':'timeout','at':'2026-10-23T03:00:00Z'})
    ledger.save_settings('api',0,{'threshold_tokens':130000,'warning_margin_tokens':32000,'timezone':'Asia/Shanghai','budgets':[{'period':'day','currency':'USD','limit':'5'},{'period':'month','currency':'USD','limit':'50'}]})
    ledger.event({'event_id':'counts','session_id':'mock-session','mode':'api','at':'2026-10-23T02:00:00Z','kind':'message_counts','status':'observed','snapshot':{'total':7171,'visible':50,'folded':7121,'archived':0,'turns':3000}})
    ledger.event({'event_id':'compact','session_id':'mock-session','mode':'api','at':'2026-10-23T01:30:00Z','kind':'compaction','status':'completed','before_tokens':150000,'after_tokens':98100})
    sock=socket.socket();sock.bind(('127.0.0.1',0));sock.listen(128)
    port=sock.getsockname()[1]
    @contextlib.asynccontextmanager
    async def lifespan(app):
        print(json.dumps({'port':port,'fixture':'offline_mock'}),flush=True)
        yield
    app=FastAPI(lifespan=lifespan)
    app.add_middleware(CORSMiddleware,allow_origins=[sys.argv[2]],allow_methods=['GET','PUT'],allow_headers=['Authorization','Content-Type'])
    def auth(request):
        if request.headers.get('authorization')!='Bearer ledger-offline-fixture':raise HTTPException(401)
    install(app,ledger=ledger,check_auth=auth,session_provider=lambda sid:'api' if sid=='mock-session' else None)
    def forbidden(*args,**kwargs):raise AssertionError('fixture forbids outbound networking')
    socket.create_connection=forbidden;socket.socket.connect=forbidden;socket.getaddrinfo=forbidden
    uvicorn.Server(uvicorn.Config(app,log_level='critical',access_log=False,loop='asyncio')).run(sockets=[sock])
