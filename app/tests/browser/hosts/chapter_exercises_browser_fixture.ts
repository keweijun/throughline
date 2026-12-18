// Open exercises in two sections of the first chapter, with the learner in its second section.
// Port of tests/chapter_exercises_browser_fixture.py.
import { join } from 'node:path';
import { execute, fakeModel, reply, scratch, serve } from '../host';

const root = scratch();
await execute(root, { op: 'course.init', title: 'Chapter exercises' });
await execute(root, {
  op: 'curriculum.outline',
  chapters: [
    { id: 'one', title: 'Chapter one' },
    { id: 'two', title: 'Chapter two' },
  ],
});
await execute(root, {
  op: 'curriculum.chapter.save',
  chapter_id: 'one',
  concepts: [
    { id: 'a', title: 'First section' },
    { id: 'b', title: 'Second section' },
  ],
});
await execute(root, {
  op: 'curriculum.chapter.save',
  chapter_id: 'two',
  concepts: [{ id: 'c', title: 'Third section' }],
});

async function exercises(cid: string, questions: string[]): Promise<void> {
  const job = { id: `questions-${cid}`, concept_id: cid, action: 'generate' };
  await execute(root, { op: 'mainline.enter', concept_id: cid, goal: cid, next_step: 'practice', request_id: cid });
  await execute(root, { op: 'practice.job', job });
  await execute(root, { op: 'stream.start', id: job.id, concept_id: cid, prompt: 'Exercise service', channel: 'practice', record_user: false });
  await execute(root, {
    op: 'stream.event',
    id: job.id,
    attempt: 1,
    sequence: 1,
    kind: 'final',
    text: JSON.stringify({ questions: questions.map((q) => ({ question: q, origin: 'self_created', source_refs: [] })) }),
  });
  await execute(root, { op: 'stream.event', id: job.id, attempt: 1, sequence: 2, kind: 'complete' });
  await execute(root, { op: 'practice.complete', id: job.id });
}

await exercises('a', ['First section exercise']);
await exercises('b', ['Second section exercise']);

serve({
  folders: [root],
  settings: join(root, 'settings.json'),
  models: fakeModel((_prompt, turn) => {
    reply(turn, 'A lesson.');
  }),
});
