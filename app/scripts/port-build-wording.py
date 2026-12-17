"""Regenerates app/core/studio/build-wording.ts from the Python app's chapter build prompts, character for character.
Run from the repository root:
    .venv/bin/python app/scripts/port-build-wording.py > app/core/studio/build-wording.ts
"""
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from throughline.server import prompts as p  # noqa: E402

print('// Generated from throughline/server/prompts.py by app/scripts/port-build-wording.py: the chapter build prompts the')
print('// Python app sends. Do not edit by hand. Python format strings keep their {placeholders} and doubled braces.')
print()
for name in ['CHAPTER_BUILD', 'BUILD_TRUNCATED', 'BUILD_REQUEST']:
    print(f'export const {name} = {json.dumps(getattr(p, name), ensure_ascii=False)};')
