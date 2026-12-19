// A two-part exercise the teacher assesses part by part, and an exercise assessed before exercises had parts (ADR 0011).
// Port of tests/parts_browser_fixture.py.
import { join } from 'node:path';
import type { Doc } from '../../../core/db/record';
import { Db } from '../../../core/platform/db';
import { Records } from '../../../core/course/records';
import { execute, fakeModel, reply, scratch, serve } from '../host';

const root = scratch();
await execute(root, { op: 'course.init', title: 'Exercise parts' });
await execute(root, {
  op: 'curriculum.save',
  concepts: [
    { id: 'a', title: 'Rules' },
    { id: 'b', title: 'Next section' },
  ],
  route: ['a', 'b'],
  coverage: [],
});
await execute(root, { op: 'mainline.enter', concept_id: 'a', goal: 'Use the rule', next_step: 'practice', request_id: 'a' });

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
      { question: 'Two parts:\n1. State the rule.\n2. Apply it.', parts: ['State the rule.', 'Apply it.'], origin: 'self_created', source_refs: [] },
      { question: 'An exercise from before parts', origin: 'self_created', source_refs: [] },
      {
        question: 'Labelled parts:\n- (a) State the rule.\n- (b) Apply it.',
        parts: [
          { label: '(a)', text: 'State the rule.' },
          { label: '(b)', text: 'Apply it.' },
        ],
        origin: 'self_created',
        source_refs: [],
      },
    ],
  },
);

// The old exercise's assessment has an outcome and no part statuses, as every assessment did before parts.
const task = ((await execute(root, { op: 'practice.list' })).tasks as Doc[])[1];
await complete(
  { id: 'old', concept_id: 'a', action: 'assess', task_id: task.id, answer: 'An old answer' },
  { feedback: 'Correct.', outcome: 'passed' },
);
const db = new Db(join(root, 'course.sqlite3'));
const records = new Records(db);
db.write(() => {
  const stored = records.all('practice_tasks').get(task.id as string) as Doc;
  for (const entry of (stored.history as Doc[]) ?? []) delete entry.parts;
  records.put('practice_tasks', task.id as string, stored);
});
db.close();

serve({
  folders: [root],
  settings: join(root, 'settings.json'),
  models: fakeModel((prompt, turn) => {
    const answer = prompt.split('Actual learner answer:').at(-1) ?? '';
    const parts = [
      answer.includes('rule is') ? 'correct' : 'not_attempted',
      answer.includes('applied') ? 'correct' : answer.includes('apply') ? 'partly_correct' : 'not_attempted',
    ];
    reply(turn, JSON.stringify({ feedback: 'Checked part by part.', parts }));
  }),
});
