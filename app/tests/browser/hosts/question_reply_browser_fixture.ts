// A durable follow-up whose host stopped before creating the answer stream.
// Port of tests/question_reply_browser_fixture.py.
import { join } from 'node:path';
import { execute, fakeModel, reply, scratch, serve } from '../host';

const root = scratch();
await execute(root, { op: 'course.init', title: 'Follow-up recovery' });
await execute(root, { op: 'curriculum.save', concepts: [{ id: 'a', title: 'Section A' }], route: ['a'], coverage: [] });
await execute(root, { op: 'mainline.enter', concept_id: 'a', goal: 'Understand', next_step: 'Practice', request_id: 'p' });
await execute(root, { op: 'branch.begin', id: 'q', question: 'Original question' });
await execute(root, { op: 'stream.start', id: 'branch:q', concept_id: 'a', channel: 'sidequestion', prompt: 'Original question' });
await execute(root, { op: 'stream.event', id: 'branch:q', attempt: 1, sequence: 1, kind: 'final', text: 'Original answer' });
await execute(root, { op: 'stream.event', id: 'branch:q', attempt: 1, sequence: 2, kind: 'complete' });
await execute(root, { op: 'branch.reply', id: 'q', reply_id: 'r', question: 'Explain more', selection: 'Original answer' });

serve({
  folders: [root],
  settings: join(root, 'settings.json'),
  models: fakeModel((_prompt, turn) => {
    reply(turn, 'Recovered answer');
  }),
});
