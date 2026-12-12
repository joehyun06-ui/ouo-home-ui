"""Run the real P3 supervisor on loopback with disposable data and no account.

The model upstream is a local test server supplied by the browser test. Codex
uses an empty CODEX_HOME; this helper never starts device login or inference.
"""
import json
import os
from pathlib import Path
import signal
import socket
import subprocess
import sys
import tempfile
import time
import urllib.request


def reserve_port():
    sock = socket.socket()
    sock.bind(("127.0.0.1", 0))
    return sock


def main():
    backend = Path(sys.argv[1]).resolve()
    frontend_origin, upstream = sys.argv[2:4]
    if not (backend / "scripts/render_start_p3.py").is_file():
        raise RuntimeError("GUITING_BACKEND_ROOT must point to Tidal_Echo")
    with tempfile.TemporaryDirectory(prefix="guiting-pwa-integration-") as temporary:
        root = Path(temporary)
        relay_socket, loop_socket = reserve_port(), reserve_port()
        relay_port, loop_port = relay_socket.getsockname()[1], loop_socket.getsockname()[1]
        relay_socket.close()
        loop_socket.close()
        env = {key: value for key, value in os.environ.items() if key in {"PATH", "LANG", "SYSTEMROOT", "TMPDIR"}}
        # setup-python's container binary needs its own shared library directory.
        # Derive it from this interpreter; do not inherit arbitrary host settings.
        if sys.platform.startswith("linux"):
            env["LD_LIBRARY_PATH"] = str(Path(sys.base_prefix) / "lib")
        env.update({
            "PYTHONPATH": str(backend), "PYTHONUNBUFFERED": "1",
            "RENDER_TELEGRAM_MVP": "false", "RENDER_PERSISTENT_ROOT": str(root),
            "PORT": str(relay_port), "LOOP_PORT": str(loop_port),
            "RELAY_SECRET": "integration-relay-secret", "RELAY_DB": str(root / "relay.db"),
            "LEGACY_CHAT_BRIDGE_TOKEN": "integration-legacy-bridge-token-1234567890",
            "RELAY_UPLOAD_DIR": str(root / "uploads"), "RELAY_BRAIN_FILE": str(root / "brain"),
            "RELAY_BRAIN_TARGET": "loop", "RELAY_PUBLIC_PREFIX": "",
            "RELAY_LOOP_INGEST_URL": f"http://127.0.0.1:{loop_port}/loop/ingest",
            "RELAY_ALLOW_ORIGINS": "https://www.ouoalways.com",
            "RELAY_CORS_DEV_ENABLED": "true", "RELAY_DEV_ALLOW_ORIGINS": frontend_origin,
            "LOOP_CONFIG": str(root / "loop.json"), "LOOP_STREAM": "1",
            "LLM_API_BASE": upstream, "LLM_API_KEY": "integration-upstream-key", "LLM_MODEL": "integration-model-a",
            "CODEX_CONTROL_ENABLED": "true", "CODEX_CANARY_ENTRYPOINTS_ENABLED": "true",
            "CODEX_GENERATION_ENABLED": "true", "CODEX_HOME": str(root / "codex-home"),
            "CODEX_WORKSPACE": str(root / "codex-workspace"),
            "CODEX_GENERATION_WORKSPACE": str(root / "codex-workspace"),
            "CODEX_GENERATION_DB": str(root / "codex-generation.db"),
            "TELEGRAM_ENABLED": "false", "KELIVO_ENABLED": "false", "OPERIT_SHARE_ENABLED": "false",
            "HEARTBEAT_ENABLED": "false", "AUTONOMOUS_WAKE_ENABLED": "false", "MEMORY_CORE_ENABLED": "false",
            "SUPERVISOR_SHUTDOWN_GRACE_SECONDS": "2",
        })
        if "--trace-state" in sys.argv[4:]:
            env["GUITING_TRACE_ENGINE"] = "full"
        codex_session = None
        if "--seed-codex-delete" in sys.argv[4:]:
            # Public creation requires an authenticated Codex account. Seed only
            # this disposable fixture's idle authority/store rows so retirement
            # and deletion use real routes without logging into a real account.
            sys.path.insert(0, str(backend))
            from backend import codex_generation_store
            codex_session = "integration-codex-delete"
            codex_generation_store.initialize(root / "codex-generation.db")
            codex_generation_store.pin_session(
                root / "codex-generation.db", api_session=codex_session,
                model="integration-codex", model_provider="openai",
                reasoning_effort="low", persona_hash="0" * 64,
            )
            (root / "loop.json").write_text(json.dumps({
                "active_session": "integration-api-seed",
                "sessions": [
                    {"id": "integration-api-seed", "title": "隔离 API 会话", "provider": "api", "since_id": 0, "created_at": "2026-10-04T00:00:00+00:00"},
                    {"id": codex_session, "title": "删除验收 Codex", "provider": "codex", "since_id": 0, "created_at": "2026-10-04T00:00:00+00:00"},
                ],
            }), encoding="utf-8")
        relay = f"http://127.0.0.1:{relay_port}"
        stopping = False
        def stop(_signum, _frame):
            nonlocal stopping
            stopping = True
        signal.signal(signal.SIGTERM, stop)
        signal.signal(signal.SIGINT, stop)
        with (root / "server.log").open("w+") as log:
            process = subprocess.Popen([sys.executable, "scripts/render_start_p3.py"], cwd=backend, env=env,
                                       stdout=log, stderr=log, start_new_session=True)
            try:
                deadline = time.monotonic() + 30
                while time.monotonic() < deadline and process.poll() is None:
                    try:
                        with urllib.request.urlopen(relay + "/healthz", timeout=1) as response:
                            if response.status == 200:
                                break
                    except Exception:
                        time.sleep(0.1)
                else:
                    log.seek(0)
                    raise RuntimeError("isolated backend startup failed:\n" + log.read()[-12000:])
                print(json.dumps({"relay": relay, "configPath": str(root / "loop.json"), "codexSession": codex_session}), flush=True)
                while not stopping and process.poll() is None:
                    time.sleep(0.1)
            finally:
                try:
                    os.killpg(process.pid, signal.SIGTERM)
                except ProcessLookupError:
                    pass
                try:
                    process.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    os.killpg(process.pid, signal.SIGKILL)
                    process.wait(timeout=5)


if __name__ == "__main__":
    main()

