// A lesson step with a code line and a table wider than the page, whose plan and check the teacher wrote as a plain
// JSON code block instead of in <lesson-step>.
import { execute, fakeModel, reply, scratch, serve } from '../host';

const root = scratch();
await execute(root, { op: 'course.init', title: 'Big Data Systems' });
await execute(root, { op: 'curriculum.save', route: ['sharding'], coverage: [], concepts: [{ id: 'sharding', title: 'Sharding costs' }] });

const FENCE = '```';
const columns = Array.from({ length: 16 }, (_, i) => `throughput_${i + 1}`);
const LESSON = `Each stage runs on its own machine.

${FENCE}python
plan = search(${Array.from({ length: 30 }, (_, i) => `operator_${i + 1}=devices[${i}]`).join(', ')})
${FENCE}

| ${columns.join(' | ')} |
|${columns.map(() => '---').join('|')}|
| ${columns.map((_, i) => i * 100).join(' | ')} |

Only the boundary tensor crosses machines.`;
const PLAN = {
  title: 'Stages and shards',
  remaining: [{ title: 'The device mesh', added: false }],
  check: {
    idea: 'an inter-operator cut communicates less',
    question: 'Which cut crosses the slow link?',
    options: [
      { text: 'Between operators', explanation: 'It sends only the boundary tensor.' },
      { text: 'Inside every operator', explanation: 'That needs a collective per operator.' },
    ],
    correct: 0,
  },
};

serve({
  folders: [root],
  models: fakeModel(async (prompt, turn) => {
    const number = /This reply teaches step (\d+)/.exec(prompt)?.[1];
    if (number !== '1') return reply(turn, 'The mesh has two axes.\n<lesson-step>{"remaining": []}</lesson-step>');
    const text = `${LESSON}\n\n${FENCE}json\n${JSON.stringify(PLAN, null, 2)}\n${FENCE}`;
    // In pieces, so the plan is there unfinished for a while.
    for (let at = 0; at < text.length; at += 60) {
      turn.emit({ kind: 'delta', text: text.slice(at, at + 60) });
      await turn.cancel.wait(0.02);
    }
    reply(turn, text);
  }),
});
