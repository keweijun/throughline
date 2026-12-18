// Port of tests/bilingual_browser_fixture.py.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { execute, fakeModel, reply, scratch, serve } from '../host';

const root = scratch();
await execute(root, { op: 'course.init', title: 'Quantum mechanics · Navigation acceptance' });
const p = join(root, 'source.md');
writeFileSync(p, '# Probability\nNormalization condition', 'utf8');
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
  models: fakeModel(async (prompt, turn) => {
    const chinese = prompt.includes('selected teaching language: Simplified Chinese');
    let text = chinese ? '## 单元导览\n\n中文讲解：先合成概率幅。' : '## Unit overview\n\nEnglish lesson: combine amplitudes first.';
    turn.emit({ kind: 'delta', text });
    if (await turn.cancel.wait(2)) return;
    text += chinese ? '\n\n讲解完成。' : '\n\nLesson complete.';
    if (prompt.includes('This reply teaches step')) text += '\n<lesson-step>{"remaining": []}</lesson-step>'; // a one-step lesson
    reply(turn, text);
  }),
});
