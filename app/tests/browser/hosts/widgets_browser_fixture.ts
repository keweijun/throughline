// A course whose lesson uses every teaching widget, a broken diagram and a broken plot (ADR 0013).
// Port of tests/widgets_browser_fixture.py.
import { join } from 'node:path';
import { execute, fakeModel, reply, scratch, serve, sleep } from '../host';

const LESSON = [
  'Water forms from hydrogen and oxygen: $\\ce{2H2 + O2 -> 2H2O}$.',
  '',
  '> [!CAUTION]',
  '> Amplitudes add before squaring.',
  '>',
  '> $$',
  '> P = |a_1 + a_2|^2',
  '> $$',
  '',
  '> A plain quotation stays a quotation.',
  '',
  '```python',
  'def probability(a, b):',
  '    return abs(a + b) ** 2  # interference',
  '```',
  '',
  '```mermaid',
  'flowchart LR',
  '  A[Two paths] --> B{Same phase?}',
  '  B -->|yes| C[Bright]',
  '  B -->|no| D[Dark]',
  '```',
  '',
  '```mermaid',
  'flowchart LR',
  '  A -->',
  '```',
  '',
  '```mermaid',
  '---',
  'config:',
  '  layout: elk',
  '---',
  'flowchart LR',
  '  P[Elk asked] --> Q[Dagre drew]',
  '```',
  '',
  '```plot',
  'x: -3, 3',
  'f: x^2 - 1',
  'f: 2*sin(x)',
  'point: 1, 0, root',
  '```',
  '',
  '```plot',
  'f: y^2',
  '```',
  '',
].join('\n');

const root = scratch();
await execute(root, { op: 'course.init', title: 'Widgets' });
await execute(root, { op: 'curriculum.save', concepts: [{ id: 'wave', title: 'Wave superposition' }], route: ['wave'], coverage: [] });
await execute(root, { op: 'widgets.save', ids: ['plot', 'chemistry'] });

serve({
  folders: [root],
  settings: join(root, 'settings.json'),
  models: fakeModel(async (prompt, turn) => {
    // Stream in pieces so a fence is open part of the time, as with a real teacher.
    for (let start = 0; start < LESSON.length; start += 40) {
      turn.emit({ kind: 'delta', text: LESSON.slice(start, start + 40) });
      await sleep(0.01);
    }
    const text = LESSON + (prompt.includes('This reply teaches step') ? '\n<lesson-step>{"remaining": []}</lesson-step>' : '');
    reply(turn, text);
  }),
});
