// A stepped lesson whose second step takes a few seconds to write (ADR 0009): it is written while the learner reads the
// first, so Continue shows it at once. Port of tests/prepared_steps_browser_fixture.py.
import { execute, fakeModel, reply, scratch, serve } from '../host';

const WRITING = 3; // seconds the teacher takes over step 2

const root = scratch();
await execute(root, { op: 'course.init', title: 'Quantum · Prepared steps' });
await execute(root, {
  op: 'curriculum.save',
  route: ['wave'],
  coverage: [],
  concepts: [
    {
      id: 'wave',
      title: 'Wave superposition',
      overview: { core_problem: 'Why do two paths sometimes cancel?', steps: ['Path amplitudes', 'Probability'], prior: 'Classical waves', next: 'States', target_ability: 'Predict interference' },
    },
  ],
});

const STEPS: Record<number, [string, object]> = {
  1: ['Each path carries a complex amplitude.', { title: 'Path amplitudes', remaining: [{ title: 'Probability' }] }],
  2: ['Written while you read: add the amplitudes, then square.', { remaining: [] }],
};

serve({
  folders: [root],
  models: fakeModel(async (prompt, turn) => {
    let text: string;
    if (prompt.includes('Practice only')) {
      text = JSON.stringify({ questions: [{ question: 'Find $P$ for $a=b=1/2$.', origin: 'self_created', source_refs: [] }] });
    } else {
      const match = /This reply teaches step (\d+)/.exec(prompt);
      if (!match) return;
      const number = Number(match[1]);
      if (number === 2 && (await turn.cancel.wait(WRITING))) return;
      const [body, block] = STEPS[number];
      text = body + '\n<lesson-step>' + JSON.stringify(block) + '</lesson-step>';
    }
    reply(turn, text);
  }),
});
