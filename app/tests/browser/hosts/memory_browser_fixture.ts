// Port of tests/memory_browser_fixture.py.
import { join } from 'node:path';
import { execute, fakeModel, reply, scratch, serve } from '../host';

const root = scratch();
await execute(root, { op: 'course.init', title: 'Quantum · Course memory' });
await execute(root, { op: 'curriculum.save', concepts: [{ id: 'wave', title: 'Wave superposition' }], route: ['wave'], coverage: [] });

serve({
  folders: [root],
  settings: join(root, 'settings.json'),
  models: fakeModel((prompt, turn) => {
    let text: string;
    if (prompt.includes('Practice only')) {
      text = '{"questions":[{"question":"Add two amplitudes.","origin":"self_created","source_refs":[]}]}';
    } else if (prompt.includes('is telling their teacher how they like to be taught')) {
      text = '{"reply":"I will keep my answers short.","remember":["Keep answers short"],"forget":[]}';
    } else {
      text =
        'A plane wave $e^{ikx}$ has one wavelength.\n<course-memory>{"entries":[{"kind":"taught_term","text":"plane wave"},' +
        '{"kind":"difficulty","text":"Adding probabilities instead of amplitudes"},{"kind":"preference","text":"One step at a time"}],"cleared":[]}</course-memory>';
    }
    reply(turn, text, true);
  }),
});
