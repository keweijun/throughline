// A new course nobody has started, with a teacher that takes a few seconds over the first step: it is written while the
// learner looks at the course, before Start (ADR 0009).
import { execute, fakeModel, reply, scratch, serve } from '../host';

const root = scratch();
await execute(root, { op: 'course.init', title: 'Quantum · First step' });
await execute(root, {
  op: 'curriculum.save',
  route: ['wave', 'state'],
  coverage: [],
  concepts: [
    { id: 'wave', title: 'Wave superposition' },
    { id: 'state', title: 'Quantum states' },
  ],
});

serve({
  folders: [root],
  models: fakeModel(async (prompt, turn) => {
    if (prompt.includes('Practice only')) return reply(turn, JSON.stringify({ questions: [{ question: 'Find $P$.', origin: 'self_created', source_refs: [] }] }));
    const number = /This reply teaches step (\d+)/.exec(prompt)?.[1];
    if (!number) return;
    const own = prompt.includes('Only the phase');
    const opening = own ? 'A lesson on the phase.' : number === '1' ? 'Each path carries a complex amplitude.' : 'Add the amplitudes.';
    turn.emit({ kind: 'delta', text: opening });
    if (number === '1' && !own && (await turn.cancel.wait(3))) return;
    turn.emit({ kind: 'delta', text: ' Written to the end.' });
    const check = { idea: 'adding amplitudes', question: 'What is added?', options: [{ text: 'Amplitudes', explanation: 'They add first.' }, { text: 'Probabilities', explanation: 'They come after.' }], correct: 0 };
    const block = number === '1' ? { title: 'Path amplitudes', remaining: [{ title: 'Adding amplitudes' }] } : { title: 'Adding amplitudes', remaining: [], check };
    reply(turn, `${opening} Written to the end.\n<lesson-step>${JSON.stringify(block)}</lesson-step>`);
  }),
});
