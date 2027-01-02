// A lesson of long paragraphs, each with its own words: opening the side panel narrows the reading column, so they wrap
// to more lines and everything below them moves.
import { execute, fakeModel, scratch, serve } from '../host';

const root = scratch();
await execute(root, { op: 'course.init', title: 'Long paragraphs' });
await execute(root, {
  op: 'curriculum.save',
  concepts: [{ id: 'wave', title: 'Wave superposition' }],
  route: ['wave'],
  coverage: [],
});
await execute(root, {
  op: 'position.save',
  request_id: 'setup',
  position: { concept_id: 'wave', goal: 'Understand interference', progress: '', next_step: 'Add two amplitudes.' },
});

const paragraphs = Array.from(
  { length: 40 },
  (_, i) =>
    `Passage ${i + 1} begins here. ` +
    'Two paths reach the same detector, and each contributes an amplitude with a size and a phase. Add the amplitudes first and square afterwards, because squaring first throws away the phase that decides whether the paths reinforce or cancel. '.repeat(2 + (i % 2)),
).join('\n\n');

serve({
  folders: [root],
  models: fakeModel((prompt, turn) => {
    const text = prompt.includes('This reply teaches step') ? `${paragraphs}\n<lesson-step>{"remaining": []}</lesson-step>` : 'The phase decides whether the paths reinforce or cancel.';
    turn.emit({ kind: 'delta', text });
    turn.emit({ kind: 'final', text });
    turn.emit({ kind: 'complete' });
  }),
});
