"""Exports a course through the Python app at each share level, for comparison with the port's export.

    .venv/bin/python app/scripts/python-export.py <old-format course folder> <output folder>

Writes <output folder>/<level>.throughline for route, lessons and everything and prints the export results as JSON.
The course folder is migrated if it is older than the current format (use a copy).
"""
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
from throughline import packages  # noqa: E402

course, out = Path(sys.argv[1]), Path(sys.argv[2])
out.mkdir(parents=True, exist_ok=True)
print(json.dumps({level: packages.export(course, out / f'{level}.throughline', level) for level in packages.LEVELS}, ensure_ascii=False))
