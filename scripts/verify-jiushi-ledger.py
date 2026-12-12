#!/usr/bin/env python3
"""Replay synthetic evidence against pinned backend code without network or SQLite.

No credentials, live response, runtime configuration, database or application
entrypoint is loaded. The fixture's OpenAI field names and explicit-zero case
are hypotheses, never observations about the provider's actual response.
"""
from __future__ import annotations

import argparse
import copy
import hashlib
import importlib
import json
import socket
import sqlite3
import sys
import types
from contextlib import ExitStack
from decimal import Decimal, localcontext
from pathlib import Path
from unittest.mock import patch

BACKEND_COMMIT = 'c19f5fa0d4ec2ff3a92f503207698ddd892f6ca4'
BLOBS = {
    'usage_ledger.py': '53d27e6fa32773b1360b2df7fcd7778da2f39c92',
    'usage_ledger_capture.py': '04976ced1fb10f9940992051aa8f5b760d25fa3d',
    'usage_ledger_journal.py': '41c75cc8e4c6fb1a8220051c4f9734891999c667',
    'usage_ledger_paths.py': 'be2e450a94262de526e1d640b8751b4a572fc906',
    'usage_ledger_preflight.py': 'f045a5566773eec477a63e5e5de44f786c690bfd',
}
ROOT = Path(__file__).resolve().parents[1]
DOCS = ROOT / 'docs' / 'api-ledger-jiushi'


def require(condition, label):
    if not condition:
        raise ValueError(label)


def read_json(name):
    return json.loads((DOCS / name).read_text(encoding='utf-8'))


def replay(backend_root):
    folder = backend_root.resolve() / 'backend'
    for name, expected in BLOBS.items():
        data = (folder / name).read_bytes()
        blob = hashlib.sha1(b'blob ' + str(len(data)).encode() + b'\0' + data).hexdigest()
        require(blob == expected, 'backend_blob_mismatch:' + name)

    # A namespace package imports only these verified ledger modules; no backend
    # application __init__, environment loader, SDK or worker is executed.
    namespace = '_jiushi_offline_ledger_review'
    require(namespace not in sys.modules, 'review_namespace_already_loaded')
    package = types.ModuleType(namespace)
    package.__path__ = [str(folder)]
    sys.modules[namespace] = package
    sys.dont_write_bytecode = True
    checks = []

    def checked(label, condition):
        require(condition, label)
        checks.append(label)

    with ExitStack() as stack:
        guards = [stack.enter_context(patch.object(owner, name,
                  side_effect=AssertionError('offline_io_blocked')))
                  for owner, name in [(socket, 'create_connection'),
                                      (socket, 'getaddrinfo'),
                                      (socket.socket, 'connect'),
                                      (socket.socket, 'connect_ex'),
                                      (sqlite3, 'connect')]]
        ledger = importlib.import_module(namespace + '.usage_ledger')
        capture = importlib.import_module(namespace + '.usage_ledger_capture')
        preflight = importlib.import_module(namespace + '.usage_ledger_preflight')
        # Imports may define socket subclasses (for example ssl); block socket
        # construction after importing, as well as DNS/connect throughout.
        guards.append(stack.enter_context(patch.object(socket, 'socket',
                      side_effect=AssertionError('offline_io_blocked'))))
        fragment = read_json('api-fragment.json')
        history = read_json('historical-log-evidence.json')
        fixture = read_json('synthetic-usage-fixture.json')
        profile_data = copy.deepcopy(fragment['profiles'][0])
        checked('candidate_keeps_unknown_dialect_and_no_price',
                profile_data['dialect'] == 'unknown' and profile_data['price'] is None
                and profile_data['cache'] == {'kind': 'provider_default', 'ttl': None})
        checked('fixture_is_explicitly_synthetic', fixture['is_provider_response'] is False
                and fixture['basis'] == 'synthetic_mapping_of_historical_console_counts'
                and fixture['authorizes_production'] is False)
        raw = fixture['usage']
        observed = history['observed']
        checked('synthetic_counts_match_historical_observations',
                raw['prompt_tokens'] == observed['input_tokens']
                and raw['completion_tokens'] == observed['output_tokens']
                and raw['prompt_tokens_details']['cached_tokens'] == observed['cache_read_tokens'])

        plan = {'schema_version': 1,
                'storage': {'persistent_root': '/offline-only',
                            'ledger_db': '/offline-only/ledger.sqlite',
                            'relay_db': '/offline-only/relay.sqlite'},
                'hooks': {key: False for key in preflight.HOOKS},
                'api': fragment, 'codex': None}
        report = preflight.review_plan(plan)
        saved = read_json('preflight-report.json')
        checked('recorded_preflight_is_reproducible',
                report == {key: value for key, value in saved.items() if key != 'verification_scope'})

        unknown = ledger.normalize(raw, 'unknown')
        checked('unknown_dialect_never_guesses_fields',
                unknown['raw'] == raw and all(value is None for value in unknown['metrics'].values())
                and unknown['cache_hit_rate'] is None)

        hypothesis = ledger.normalize(raw, fixture['dialect_hypothesis'])
        metrics = hypothesis['metrics']
        checked('hypothetical_mapping_keeps_missing_metrics_unknown',
                metrics['input'] == 4725 and metrics['output'] == 38
                and metrics['cache_read'] == 4224 and metrics['cache_miss'] == 501
                and metrics['reasoning'] is None and metrics['cache_write'] is None
                and metrics['ordinary_input'] is None
                and hypothesis['paths']['total'] == 'derived:input+output')
        price = fixture['hypothetical_price']
        checked('missing_write_quantity_cannot_produce_complete_cost',
                ledger.estimate(hypothesis, price)['amount'] is None)

        # Deliberately counterfactual: this zero has NOT been supplied by the
        # provider. Matching a console cost cannot prove the assumption correct.
        explicit_zero = copy.deepcopy(raw)
        explicit_zero['prompt_tokens_details']['cache_write_tokens'] = fixture['counterfactual_only']['cache_write_tokens']
        estimated = ledger.estimate(ledger.normalize(explicit_zero, 'openai_chat'), price)
        checked('counterfactual_zero_reproduces_arithmetic_only',
                Decimal(estimated['amount']) == Decimal(history['derived']['recalculated_cost_cny'])
                and Decimal(estimated['savings']) == Decimal(history['derived']['cache_saving_estimate_cny'])
                and estimated['basis'] == 'estimated_price_snapshot')
        with localcontext() as precision:
            precision.prec = 60
            displayed_delta = Decimal(observed['displayed_charge_cny']) - Decimal(estimated['amount'])
        checked('displayed_charge_difference_is_preserved', displayed_delta == Decimal('0.00000075'))

        # An in-memory collector shell exercises the real Attempt without a
        # database, request send, async runtime or application composition.
        collector = types.SimpleNamespace(
            journal=types.SimpleNamespace(start=lambda record: None), journal_failed=0,
            configuration_errors=0, _key=b'synthetic-offline-fingerprint-only',
            note=lambda *args, **kwargs: None)
        profile_data['cache'] = capture.CachePolicy(**profile_data['cache'])
        profile_data['dialect'] = 'openai_chat'
        profile_data['price'] = price
        profile = capture.RouteProfile(**profile_data)
        attempt = capture.Attempt(collector, profile, 'synthetic-session', 'synthetic-turn')
        body = {'messages': [{'role': 'system', 'content': 'synthetic stable prefix'}]}
        checked('provider_default_preserves_request_body', attempt.body(body, False) is body)
        attempt.usage(raw)
        raw_copy = copy.deepcopy(raw)
        attempt.usage(raw_copy)
        raw_copy['prompt_tokens'] = 1
        checked('usage_snapshots_replace_and_detach', attempt.raw == raw and attempt.raw['prompt_tokens'] == 4725)
        attempt.model(history['actual_model_displayed'])
        checked('actual_model_alias_withdraws_requested_price',
                attempt.record['requested_model'] == history['requested_and_billed_model']
                and attempt.record['model'] == history['actual_model_displayed']
                and attempt.record['model_source'] == 'provider' and attempt.record['price'] is None)
        attempt.usage({'authorization': 'synthetic-invalid-not-a-real-secret'})
        checked('credential_shaped_usage_is_rejected', attempt.raw is None and attempt.invalid is True)
        checked('network_and_sqlite_were_not_used', all(guard.call_count == 0 for guard in guards))

    return {'ok': True, 'backend_commit': BACKEND_COMMIT,
            'backend_module_blobs_verified': len(BLOBS),
            'basis': 'synthetic_offline_replay_not_provider_response',
            'checks': checks, 'passed': len(checks),
            'network_calls': 0, 'sqlite_connections': 0,
            'raw_provider_usage_verified': False, 'production_verified': False,
            'enables_production': False, 'billing_complete': None}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--backend-root', required=True, type=Path)
    args = parser.parse_args()
    try:
        result = replay(args.backend_root)
    except (AssertionError, ValueError, OSError, KeyError, ImportError, TypeError) as exc:
        # Never print exception bodies, which may contain a path or caller data.
        print(json.dumps({'ok': False, 'error': type(exc).__name__, 'enables_production': False}))
        return 1
    print(json.dumps(result, ensure_ascii=False, indent=2, sort_keys=True))
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
