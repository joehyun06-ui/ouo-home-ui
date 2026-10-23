"""Disposable offline ledger ASGI fixture. No real chats, memory, SDK or keys."""
import asyncio
import contextlib
import json
from pathlib import Path
import socket
import sys
import tempfile

sys.path.insert(0,str(Path(sys.argv[1]).resolve()))
from backend.usage_ledger import Ledger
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
    ledger.append({**base,'mode':'codex','dialect':'codex','provider_id':'mock-subscription','request_id':'codex-1','price':None,'raw_usage':{'inputTokens':5000,'outputTokens':1200,'reasoningOutputTokens':200,'cachedInputTokens':4500,'totalTokens':6200},'model':'mock-codex'})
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
