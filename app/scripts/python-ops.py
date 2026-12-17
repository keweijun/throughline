"""Runs operation requests through the Python app and prints each result as JSON, for comparison with the port.

    .venv/bin/python app/scripts/python-ops.py <course folder> <requests.json>

The course folder holds an old-format course (it is changed: use a copy). requests.json is a list of requests
({op, ...}); the output is a list of {"ok": result} or {"error": code} in the same order. The port runs the same list
(app/tests/ops.ts `comparePython`) and must give the same results.
"""
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
from throughline.api import execute  # noqa: E402
from throughline.store import OperationError  # noqa: E402

course, requests = sys.argv[1], json.loads(Path(sys.argv[2]).read_text(encoding='utf-8'))
out = []
for request in requests:
    try:
        out.append({'ok': execute(course, request, announce=False)})
    except OperationError as exc:
        out.append({'error': exc.code, 'message': str(exc)})
print(json.dumps(out, ensure_ascii=False))
