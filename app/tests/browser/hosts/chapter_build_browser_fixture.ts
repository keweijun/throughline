// A course whose later chapters the app builds. Port of tests/chapter_build_browser_fixture.py.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { execute, fakeModel, reply, scratch, serve, sleep } from '../host';

const library = scratch();
const root = join(library, 'quantum');
await execute(root, { op: 'course.init', title: 'Quantum · Build acceptance' });
const p = join(root, 'lecture.md');
writeFileSync(p, 'A state assigns amplitudes\nOutcomes are eigenvalues\nStates evolve unitarily');
const s = (await execute(root, { op: 'source.register', path: p })).source as { id: string; revision: string };
const ref = (unit: string) => ({ source_id: s.id, revision: s.revision, unit_id: unit });
await execute(root, {
  op: 'curriculum.outline',
  chapters: [
    { id: 'states', title: 'States' },
    { id: 'measurement', title: 'Measurement' },
    { id: 'dynamics', title: 'Time evolution' },
  ],
});
await execute(root, {
  op: 'curriculum.chapter.save',
  chapter_id: 'states',
  concepts: [{ id: 'state', title: 'What a state represents', links: [ref('line-1')] }],
  coverage: [{ ...ref('line-1'), disposition: 'mapped', concept_ids: ['state'] }],
});

const MEASUREMENT = JSON.stringify({
  concepts: [
    { id: 'outcomes', title: 'Possible outcomes', core_question: 'What can a measurement return?', objective: 'List the outcomes of a measurement', prerequisites: ['state'], links: [ref('line-2')] },
  ],
  coverage: [{ ...ref('line-2'), disposition: 'mapped', concept_ids: ['outcomes'] }],
});

// Builds Measurement after a moment; every reply for Time evolution is rejected.
serve({
  folders: [root],
  library,
  models: fakeModel(async (prompt, turn) => {
    let text: string;
    if (prompt.includes('You build one chapter')) {
      await sleep(1.5);
      text = prompt.includes('(id measurement)') ? MEASUREMENT : '{"concepts": []}';
    } else text = prompt.includes('Practice only') ? '{"questions": []}' : '## Lesson\n\nA short lesson.';
    reply(turn, text);
  }),
});
