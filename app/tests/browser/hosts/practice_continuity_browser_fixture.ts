// Four exercises in the original section, including successful and incomplete attempts.
// Port of tests/practice_continuity_browser_fixture.py.
import { join } from 'node:path';
import type { Doc } from '../../../core/db/record';
import { execute, fakeModel, reply, scratch, serve } from '../host';

const root = scratch();
await execute(root, { op: 'course.init', title: 'Practice continuity' });
await execute(root, {
  op: 'curriculum.save',
  concepts: [
    { id: 'a', title: 'Original section' },
    { id: 'b', title: 'Next section' },
  ],
  route: ['a', 'b'],
  coverage: [],
});
await execute(root, { op: 'mainline.enter', concept_id: 'a', goal: 'Original goal', next_step: 'practice', request_id: 'a' });

async function complete(job: Doc, result: Doc): Promise<void> {
  await execute(root, { op: 'practice.job', job });
  await execute(root, { op: 'stream.start', id: job.id, concept_id: 'a', prompt: 'Exercise service', channel: 'practice', record_user: false });
  await execute(root, { op: 'stream.event', id: job.id, attempt: 1, sequence: 1, kind: 'final', text: JSON.stringify(result) });
  await execute(root, { op: 'stream.event', id: job.id, attempt: 1, sequence: 2, kind: 'complete' });
  await execute(root, { op: 'practice.complete', id: job.id });
}

await complete(
  { id: 'questions', concept_id: 'a', action: 'generate' },
  {
    questions: [
      'First exercise',
      'Second exercise, in two parts:\nUse the rule from the lesson.\n1. State the rule.\n2. Apply it to $x=2$.',
      'Needs work exercise',
      'Passed exercise',
    ].map((q) => ({ question: q, origin: 'self_created', source_refs: [] })),
  },
);

for (const [index, outcome] of [
  [2, 'needs_work'],
  [3, 'passed'],
] as const) {
  await complete(
    { id: `assess${index}`, concept_id: 'a', action: 'assess', task_id: `questions:${index}`, answer: 'An attempt: \\(E=mc^2\\)' },
    { feedback: 'Teacher feedback: \\[E=mc^2\\]', outcome },
  );
}

serve({
  folders: [root],
  settings: join(root, 'settings.json'),
  models: fakeModel(async (prompt, turn) => {
    // A request saying "wait for Stop" waits until the learner stops it; an ask gets a valid answer; any other practice
    // request gets prose, which fails format validation.
    if (prompt.includes('wait for Stop')) {
      await turn.cancel.wait(20);
      return;
    }
    reply(turn, prompt.includes('Learner question:') ? '{"feedback":"It means: apply the rule to a new case."}' : 'New section explanation');
  }),
});
