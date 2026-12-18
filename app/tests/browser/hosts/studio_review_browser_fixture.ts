// A course where Studio has answered a drill's hand-off with a mock exam and written a sheet (issue #229).
// Port of tests/studio_review_browser_fixture.py.
import { join } from 'node:path';
import { execute, fakeModel, reply, scratch, serve } from '../host';

const root = scratch();
await execute(root, { op: 'course.init', title: 'Quantum · Studio in Review' });
await execute(root, { op: 'curriculum.outline', chapters: [{ id: 'states', title: 'States' }] });
await execute(root, {
  op: 'curriculum.chapter.save',
  chapter_id: 'states',
  concepts: [
    { id: 'state', title: 'What a state represents' },
    { id: 'superposition', title: 'Superposition' },
  ],
});
await execute(root, { op: 'mainline.enter', request_id: 'enter', concept_id: 'superposition', goal: 'Superposition', next_step: 'Start the lesson' });

for (const [turn, cid] of [['lesson-state', 'state']]) {
  await execute(root, { op: 'stream.start', id: turn, concept_id: cid, prompt: 'Teach', record_user: false });
  await execute(root, { op: 'stream.event', id: turn, attempt: 1, sequence: 1, kind: 'final', text: '## States\n\nA state is a unit vector.' });
  await execute(root, { op: 'stream.event', id: turn, attempt: 1, sequence: 2, kind: 'complete' });
}

// A drill whose reply offered Studio a mock exam, sent, and answered.
await execute(root, { op: 'drill.create', id: 'session-1', kind: 'drill' });
await execute(root, { op: 'drill.add_turn', id: 'session-1', turn_id: 't-1', message: 'Can you make me a mock exam on states?' });
await execute(root, { op: 'stream.start', id: 't-1', concept_id: 'state', channel: 'drill', prompt: 'Can you make me a mock exam on states?', record_user: true });
await execute(root, { op: 'stream.event', id: 't-1', attempt: 1, sequence: 1, kind: 'final', text: 'Studio can write you one from the course exercises.' });
await execute(root, { op: 'stream.event', id: 't-1', attempt: 1, sequence: 2, kind: 'complete' });
await execute(root, {
  op: 'drill.offer',
  id: 'session-1',
  turn_id: 't-1',
  label: 'A mock exam on States',
  request: 'Write me a mock exam on the chapter States.',
});
await execute(root, {
  op: 'handoff.save',
  id: 'drill:t-1',
  place: { kind: 'drill', session: 'session-1', turn: 't-1' },
  label: 'A mock exam on States',
  request: 'Write me a mock exam on the chapter States.',
  thread_id: 'thread-done',
});
await execute(root, {
  op: 'drill.write',
  id: 'mock-states',
  title: 'Mock exam: States',
  exam: true,
  note: 'Two questions; about twenty minutes.',
  handoff_id: 'drill:t-1',
  questions: [
    {
      kind: 'apply',
      question: 'Normalise $(1, i)$ and give each probability.',
      parts: ['(a) the norm', '(b) the probabilities'],
      tests_concept_ids: ['state'],
      marks: 6,
    },
    {
      kind: 'recall',
      question: 'A state is multiplied by $-1$. Does any probability change?',
      idea: 'global phase',
      tests_concept_ids: ['state'],
      marks: 2,
      options: [
        { text: 'No', explanation: 'Probabilities are squared magnitudes.' },
        { text: 'Yes', explanation: 'A global sign cancels.' },
      ],
      correct: 0,
    },
  ],
});
await execute(root, {
  op: 'sheet.save',
  id: 'formulas-states',
  title: 'Formula sheet: States',
  scope: { chapter_ids: ['states'] },
  markdown: '## Normalisation\n\n$$\\langle\\psi|\\psi\\rangle = 1$$\n\n## Probabilities\n\n$P_i = |c_i|^2$, unchanged by a global phase.',
});

serve({
  folders: [root],
  settings: join(root, 'settings.json'),
  models: fakeModel((prompt, turn) => {
    const text = prompt.includes('Question and help history') ? JSON.stringify({ feedback: 'Right.', outcome: 'passed' }) : 'Fine.';
    reply(turn, text);
  }),
});
