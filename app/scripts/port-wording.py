"""Regenerates app/core/teach/wording.ts from the Python app's prompts, so the port's wording is the Python app's,
character for character. Run from the repository root:
    .venv/bin/python app/scripts/port-wording.py > app/core/teach/wording.ts
"""
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from throughline.server import prompts as p  # noqa: E402
from throughline import widgets  # noqa: E402

# Every module-level string, number and table of strings in prompts.py, in the order it defines them (lane A ported the
# rest of the turn engine, which uses most of them; generating them all keeps one rule: no wording is typed by hand).
def wording(value):
    if isinstance(value, (str, int)) and not isinstance(value, bool):
        return True
    return isinstance(value, dict) and all(isinstance(k, str) and (isinstance(v, str) or (isinstance(v, dict) and all(isinstance(x, str) for x in v.values()))) for k, v in value.items())


NAMES = [name for name, value in vars(p).items() if name.isupper() and not name.startswith('_') and name != 'WIDGETS' and wording(value)]

print('// Generated from throughline/server/prompts.py and throughline/widgets.py by app/scripts/port-wording.py: the exact')
print('// wording the Python app sends. Do not edit by hand; wording changes alter teaching behaviour. Python format')
print('// strings keep their {placeholders} and doubled braces; core/teach/prompts.ts fills them with pyFormat.')
print()
for name in NAMES:
    value = getattr(p, name)
    if isinstance(value, dict):
        print(f'export const {name}: Record<string, any> = {json.dumps(value, ensure_ascii=False, indent=2)};')
    else:
        print(f'export const {name} = {json.dumps(value, ensure_ascii=False)};')
guides = {k: v['guide'] for k, v in widgets.LIBRARY.items()}
print('export const WIDGET_GUIDES: Record<string, string> = ' + json.dumps(guides, ensure_ascii=False, indent=2) + ';')
library = {k: {'summary': v['summary'], 'subjects': v['subjects'], 'guide': v['guide']} for k, v in widgets.LIBRARY.items()}
print('export const WIDGET_LIBRARY: Record<string, { summary: string; subjects: string; guide: string }> = ' + json.dumps(library, ensure_ascii=False, indent=2) + ';')
