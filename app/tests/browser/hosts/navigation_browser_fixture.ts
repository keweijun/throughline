// Port of tests/navigation_browser_fixture.py.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { execute, fakeModel, scratch, serve } from '../host';

const root = scratch();
await execute(root, { op: 'course.init', title: 'Quantum mechanics · Navigation acceptance' });
const p = join(root, 'source.md');
writeFileSync(p, '# Probability\nNormalization condition');
const s = (await execute(root, { op: 'source.register', path: p })).source as { id: string; revision: string };
const ref = { source_id: s.id, revision: s.revision, unit_id: 'line-2' };
await execute(root, {
  op: 'curriculum.save',
  concepts: [
    { id: 'wave', title: 'Wave superposition', links: [ref] },
    { id: 'state', title: 'Quantum states and measurement', prerequisites: ['wave'] },
  ],
  route: ['wave', 'state'],
  coverage: [],
});
await execute(root, {
  op: 'position.save',
  request_id: 'setup',
  position: {
    concept_id: 'wave',
    goal: 'Understand amplitudes through wave superposition',
    progress: 'We have seen how a crest and a trough cancel.',
    next_step: 'Explain interference through superposition of two paths.',
  },
});

serve({
  folders: [root],
  settings: join(root, 'settings.json'),
  models: fakeModel((prompt, turn) => {
    let text =
      '## Unit overview\n\nUnderstand interference through superposition of two paths.\n\nAdd **probability amplitudes**, then take the squared magnitude:\n\n$$\nP=|a+b|^2\n$$\n\n| Path | Amplitude |\n| --- | --- |\n| First | $a$ |\n\n[Source ' +
      s.id +
      ' / line-2]\n\nEarlier records cite like this: [来源 ' +
      s.id +
      ' / line-2]\n\n<img src=x onerror="window.pwned=true"><script>window.pwned=true</script>\n\n' +
      '\n\nThis is a complete lesson paragraph, preserving the reading position.'.repeat(60);
    text += prompt.includes('This reply teaches step') ? '\n<lesson-step>{"remaining": []}</lesson-step>' : ''; // a one-step lesson
    turn.emit({ kind: 'delta', text });
    turn.emit({ kind: 'final', text });
    turn.emit({ kind: 'complete' });
  }),
});
