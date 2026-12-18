// A course whose lesson and exercise carry runnable Python cells (the python add-on, ADR 0013). The browser test serves
// a fake Pyodide in place of the CDN. Port of tests/python_browser_fixture.py.
import { join, resolve } from 'node:path';
import { CodexAgent } from '../../../core/studio/codex-agent';
import { TIMEOUTS } from '../../../core/studio/studio';
import { localStudio } from '../../../local/seams';
import { execute, fakeModel, reply, scratch, serve } from '../host';

const LESSON = ['Squares of a few numbers:', '', '```python-run', "print('hello')", '```', ''].join('\n');
const EXERCISE = {
  question: "Print the square of 7.\n\n```python-run\n# your code here\nprint('fortynine')\n```",
  parts: ['Print the square of 7.'],
  origin: 'self_created',
  source_refs: [],
};

const root = scratch();
await execute(root, { op: 'course.init', title: 'Python' });
await execute(root, { op: 'curriculum.save', concepts: [{ id: 'a', title: 'Squares' }], route: ['a'], coverage: [] });
await execute(root, { op: 'widgets.save', ids: ['python'] });
await execute(root, { op: 'mainline.enter', concept_id: 'a', goal: 'Square numbers', next_step: 'practice', request_id: 'a' });

const job = { id: 'questions', concept_id: 'a', action: 'generate' };
await execute(root, { op: 'practice.job', job });
await execute(root, { op: 'stream.start', id: job.id, concept_id: 'a', prompt: 'Exercise service', channel: 'practice', record_user: false });
await execute(root, { op: 'stream.event', id: job.id, attempt: 1, sequence: 1, kind: 'final', text: JSON.stringify({ questions: [EXERCISE] }) });
await execute(root, { op: 'stream.event', id: job.id, attempt: 1, sequence: 2, kind: 'complete' });
await execute(root, { op: 'practice.complete', id: job.id });

TIMEOUTS.stop = 1; // a hung fake Codex is restarted without a long wait
const fake = ['bun', resolve(import.meta.dir, '../../fake-studio.ts'), join(root, 'studio.log')];

serve({
  folders: [root],
  settings: join(root, 'settings.json'),
  // Enable the loopback Origin/Sec-Fetch-Site guard (as `throughline open` does) so sandboxed cell probes are refused.
  host: { signIn: null, onStop: null },
  // Provide the fake Studio so /api/studio/access answers (python.spec.ts checks sandboxed cells cannot change it).
  studio: localStudio(null, new CodexAgent(fake), join(root, 'studio.json')),
  models: fakeModel((prompt, turn) => {
    const text = prompt.includes('Practice only') ? JSON.stringify({ questions: [EXERCISE] }) : LESSON;
    reply(turn, text);
  }),
});
