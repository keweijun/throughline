// Saved course after a host crash, with two selectable lectures and a partial supplement.
// Port of tests/branch_recovery_browser_fixture.py.
import { join } from 'node:path';
import { execute, fakeModel, reply, scratch, serve } from '../host';

const root = scratch();
await execute(root, { op: 'course.init', title: 'Recovery regression' });
await execute(root, {
  op: 'curriculum.save',
  concepts: [
    { id: 'a', title: 'Older lesson' },
    { id: 'b', title: 'Current lesson' },
  ],
  route: ['a', 'b'],
  coverage: [],
});

for (const cid of ['a', 'b']) {
  await execute(root, { op: 'mainline.enter', concept_id: cid, goal: cid, next_step: 'practice', request_id: cid });
  await execute(root, { op: 'stream.start', id: cid, concept_id: cid, prompt: `Explain ${cid}` });
  await execute(root, {
    op: 'stream.event',
    id: cid,
    attempt: 1,
    sequence: 1,
    kind: 'final',
    text: cid === 'a' ? 'Older selectable lecture explains amplitudes.' : 'Current lecture explains measurement.',
  });
  await execute(root, { op: 'stream.event', id: cid, attempt: 1, sequence: 2, kind: 'complete' });
}

await execute(root, { op: 'branch.begin', id: 'recovery', question: 'Need foundations', main_turn_id: 'b' });
await execute(root, { op: 'stream.start', id: 'branch:recovery', concept_id: 'b', prompt: 'Need foundations', channel: 'sidequestion' });
await execute(root, { op: 'stream.event', id: 'branch:recovery', attempt: 1, sequence: 1, kind: 'final', text: 'Please accept a supplement.' });
await execute(root, { op: 'stream.event', id: 'branch:recovery', attempt: 1, sequence: 2, kind: 'complete' });
await execute(root, {
  op: 'branch.decide',
  id: 'recovery',
  decision: { depth: 'short', category: 'prerequisite', rationale: 'Required foundation', suggest_supplement: true, supplement_goal: 'Amplitude' },
});
await execute(root, { op: 'branch.choose', id: 'recovery', choice: 'accept' });
await execute(root, { op: 'stream.start', id: 'supplement:recovery', concept_id: 'b', prompt: 'Explain amplitude', channel: 'sidequestion', record_user: false });
await execute(root, { op: 'stream.event', id: 'supplement:recovery', attempt: 1, sequence: 1, kind: 'delta', text: 'Partial supplement before host crash.' });

serve({
  folders: [root],
  settings: join(root, 'settings.json'),
  models: fakeModel(async (prompt, turn) => {
    if (prompt.includes('The learner accepted the supplement')) {
      turn.emit({ kind: 'delta', text: 'Regenerated supplement is still running.' });
      await turn.cancel.wait(20);
      return;
    }
    reply(turn, 'Answer about the selected passage.');
  }),
});
