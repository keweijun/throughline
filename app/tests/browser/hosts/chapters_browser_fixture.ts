// Port of tests/chapters_browser_fixture.py.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pyDumps } from '../../../core/db/record';
import { execute, fakeModel, reply, scratch, serve } from '../host';

const root = scratch();
await execute(root, { op: 'course.init', title: 'Quantum · Chapters acceptance' });
const p = join(root, 'lecture.md');
writeFileSync(p, '# States\nA state assigns amplitudes\n# Measurement\nOutcomes are eigenvalues');
const s = (await execute(root, { op: 'source.register', path: p })).source as { id: string; revision: string };
const ref = (unit: string) => ({ source_id: s.id, revision: s.revision, unit_id: unit });
await execute(root, {
  op: 'curriculum.outline',
  chapters: [
    { id: 'states', title: 'States', summary: 'What a quantum state represents and how amplitudes combine.' },
    { id: 'measurement', title: 'Measurement' },
    { id: 'dynamics', title: 'Time evolution' },
  ],
});
await execute(root, {
  op: 'curriculum.chapter.save',
  chapter_id: 'states',
  concepts: [
    { id: 'state', title: 'What a state represents', links: [ref('line-2')] },
    { id: 'superposition', title: 'Superposition', prerequisites: ['state'] },
  ],
  coverage: [
    { ...ref('line-2'), disposition: 'mapped', concept_ids: ['state'] },
    { ...ref('line-1'), disposition: 'needs_review', reason: 'Heading only', concept_ids: ['state'] },
  ],
});
await execute(root, {
  op: 'curriculum.chapter.save',
  chapter_id: 'measurement',
  concepts: [{ id: 'outcomes', title: 'Possible outcomes', prerequisites: ['superposition'], links: [ref('line-4')] }],
});

// Each one-step lesson ends with its section's key points (ADR 0024); the first cites the page its section links to.
const POINTS: Record<string, object[]> = {
  'What a state represents': [
    {
      statement: 'A state assigns an amplitude $c_i$ to each outcome.',
      holds_when: 'The outcomes form a complete set.',
      common_mistake: 'Reading $c_i$ as a probability; the probability is $|c_i|^2$.',
      step: 1,
      sources: [{ source_id: s.id, unit_id: 'line-2' }],
    },
  ],
  Superposition: [{ statement: 'A sum of states is again a state, once normalised.', common_mistake: 'Forgetting to normalise the sum.', step: 1 }],
};

serve({
  folders: [root],
  settings: join(root, 'settings.json'),
  models: fakeModel((prompt, turn) => {
    let text: string;
    if (prompt.includes("Write how this chapter's key points connect.")) {
      text = '<chapter-sheet>{"connection": "Amplitudes describe one state; superposition combines states into new ones."}</chapter-sheet>';
    } else if (prompt.includes('Practice only')) text = '{"questions": []}';
    else text = '## Lesson\n\nA short lesson.';
    if (prompt.includes('This reply teaches step')) {
      const plan = prompt.split('Lesson plan (data):').at(-1)!.split('\n')[0]; // its first step is named after the section
      const title = Object.keys(POINTS).find((t) => plan.includes(t))!;
      text += '\n<lesson-step>' + pyDumps({ remaining: [], key_points: POINTS[title] }) + '</lesson-step>'; // a one-step lesson
    }
    reply(turn, text);
  }),
});
