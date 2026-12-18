// Exercises from a homework question split across sections, and one from an unsplit question (ADR 0012).
// Port of tests/homework_parts_browser_fixture.py.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { execute, fakeModel, reply, scratch, serve } from '../host';

const root = scratch();
await execute(root, { op: 'course.init', title: 'Homework parts' });
const file = join(root, 'homework.md');
writeFileSync(file, 'PS02-Q4 (1) Normalize. (2) Measure. (3) Evolve.\nPS02-Q5 Measure again.', 'utf-8');
const source = (await execute(root, { op: 'source.register', path: file })).source as { id: string; revision: string };
const ref = (unit: string) => ({ source_id: source.id, revision: source.revision, unit_id: unit });
const part = {
  ...ref('line-1'),
  question: 'PS02-Q4 (2)',
  required_concepts: ['state', 'measure'],
  part_of: 'PS02-Q4',
  other_parts: [{ question: 'PS02-Q4 (1)', concept_id: 'state' }, { question: 'PS02-Q4 (3)' }],
};
const first = {
  ...ref('line-1'),
  question: 'PS02-Q4 (1)',
  required_concepts: ['state'],
  part_of: 'PS02-Q4',
  other_parts: [{ question: 'PS02-Q4 (2)', concept_id: 'measure' }, { question: 'PS02-Q4 (3)' }],
};
await execute(root, {
  op: 'curriculum.save',
  concepts: [
    { id: 'state', title: 'States', exercises: [first] },
    { id: 'measure', title: 'Measurement', exercises: [part, { ...ref('line-2'), question: 'PS02-Q5', required_concepts: ['measure'] }] },
  ],
  route: ['state', 'measure'],
  coverage: [],
});
await execute(root, { op: 'mainline.enter', concept_id: 'measure', goal: 'Measure', next_step: 'practice', request_id: 'measure' });
const job = { id: 'questions', concept_id: 'measure', action: 'generate' };
await execute(root, { op: 'practice.job', job });
await execute(root, { op: 'stream.start', id: job.id, concept_id: 'measure', prompt: 'Exercise service', channel: 'practice', record_user: false });
await execute(root, {
  op: 'stream.event',
  id: job.id,
  attempt: 1,
  sequence: 1,
  kind: 'final',
  text: JSON.stringify({
    questions: [
      { question: 'Measure the state.', origin: 'source', source_refs: [ref('line-1')], exercise: 'PS02-Q4 (2)' },
      { question: 'Measure again.', origin: 'source', source_refs: [ref('line-2')], exercise: 'PS02-Q5' },
    ],
  }),
});
await execute(root, { op: 'stream.event', id: job.id, attempt: 1, sequence: 2, kind: 'complete' });
await execute(root, { op: 'practice.complete', id: job.id });

serve({
  folders: [root],
  settings: join(root, 'settings.json'),
  models: fakeModel((_prompt, turn) => {
    reply(turn, 'Lesson.');
  }),
});
