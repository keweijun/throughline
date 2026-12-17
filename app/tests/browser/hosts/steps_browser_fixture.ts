// A section taught in lesson steps (ADR 0009), after a section whose lesson was saved as one reply before steps and
// before a section not studied yet. Port of tests/steps_browser_fixture.py.
import { execute, fakeModel, reply, scratch, serve } from '../host';

const root = scratch();
await execute(root, { op: 'course.init', title: 'Quantum · Steps acceptance' });
await execute(root, {
  op: 'curriculum.save',
  route: ['old', 'wave', 'state'],
  coverage: [],
  concepts: [
    { id: 'old', title: 'Classical waves' },
    {
      id: 'wave',
      title: 'Wave superposition',
      prerequisites: ['old'],
      overview: { core_problem: 'Why do two paths sometimes cancel?', steps: ['Path amplitudes', 'Adding amplitudes', 'Probability'], prior: 'Classical waves', next: 'States', target_ability: 'Predict interference' },
    },
    { id: 'state', title: 'Quantum states' },
  ],
});
await execute(root, { op: 'mainline.enter', concept_id: 'old', goal: 'Waves', next_step: 'Read', request_id: 'o' });
await execute(root, { op: 'stream.start', id: 'old-lesson', concept_id: 'old', prompt: 'Teach', channel: 'mainline' });
await execute(root, { op: 'stream.event', id: 'old-lesson', attempt: 1, sequence: 1, kind: 'final', text: '## Classical waves\n\nA long lesson saved as one reply.' });
await execute(root, { op: 'stream.event', id: 'old-lesson', attempt: 1, sequence: 2, kind: 'complete' });
await execute(root, { op: 'mainline.enter', concept_id: 'wave', goal: 'Interference', next_step: 'Begin', request_id: 'w' });

const check = (question: string, right: [string, string], wrong: [string, string]) => ({
  idea: question,
  question,
  correct: 0,
  options: [
    { text: right[0], explanation: right[1] },
    { text: wrong[0], explanation: wrong[1] },
  ],
});

const STEPS: Record<number, [string, object]> = {
  1: [
    'Each path carries a complex amplitude.',
    {
      title: 'Path amplitudes',
      remaining: [{ title: 'Complex numbers refresher', added: true }, { title: 'Adding amplitudes' }, { title: 'Probability' }],
      check: check('What does a path carry?', ['A complex amplitude', 'Each path contributes an amplitude, not a probability.'], ['A probability', 'Probabilities come only after the amplitudes are added.']),
    },
  ],
  2: [
    'Recall that $|z|^2 = z^* z$.',
    { remaining: [{ title: 'Adding amplitudes and squaring' }], check: check('What is $|i|^2$?', ['$1$', 'Since $i^* i = 1$.'], ['$-1$', 'That is $i^2$, not $|i|^2$.']) },
  ],
  3: [
    'Add the amplitudes, then square: $P = |a+b|^2$.',
    { remaining: [], check: check('What is added first?', ['The amplitudes', 'Interference comes from adding amplitudes.'], ['The probabilities', 'Adding probabilities loses interference.']) },
  ],
};

serve({
  folders: [root],
  models: fakeModel(async (prompt, turn) => {
    let text: string;
    if (prompt.includes('Practice only')) {
      text = JSON.stringify({ questions: [{ question: 'Find $P$ for $a=b=1/2$.', origin: 'self_created', source_refs: [] }] });
    } else {
      const number = Number(/This reply teaches step (\d+)/.exec(prompt)![1]);
      if (number === 2 && !prompt.includes('previous lesson was interrupted')) {
        turn.emit({ kind: 'delta', text: 'A step that is still being written' });
        await turn.cancel.wait(30);
        return;
      }
      let [body, block] = STEPS[number];
      if (prompt.includes('aimed at that gap')) body = 'First, a quick fix: a path carries an amplitude. ' + body;
      text = body + '\n<lesson-step>' + JSON.stringify(block) + '</lesson-step>';
    }
    reply(turn, text);
  }),
});
