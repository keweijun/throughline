// A section with three exercises the teacher wrote, one of them attempted; the teacher writes different ones on request.
// Port of tests/different_exercises_browser_fixture.py.
import { join } from 'node:path';
import type { Doc } from '../../../core/db/record';
import { execute, fakeModel, reply, scratch, serve } from '../host';

const root = scratch();
await execute(root, { op: 'course.init', title: 'Different exercises' });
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
  { questions: ['First exercise', 'Second exercise', 'Attempted exercise'].map((q) => ({ question: q, origin: 'self_created', source_refs: [] })) },
);
await complete(
  { id: 'assess', concept_id: 'a', action: 'assess', task_id: 'questions:2', answer: 'An attempt' },
  { feedback: 'Not yet.', outcome: 'needs_work' },
);

const question = (text: string) => JSON.stringify({ questions: [{ question: text, origin: 'self_created', source_refs: [] }] });

serve({
  folders: [root],
  settings: join(root, 'settings.json'),
  models: fakeModel((prompt, turn) => {
    let text: string;
    if (prompt.includes('another exercise like this one')) text = question('Another one like the first');
    // The learner's note reaches the teacher, which writes to it.
    else if (prompt.includes('asked for different exercises')) text = question(prompt.includes('Less arithmetic') ? 'Fresh exercise with little arithmetic' : 'Fresh exercise');
    else text = 'New section explanation';
    reply(turn, text);
  }),
});
