// A two-section course whose teacher defers side questions to the next section.
// Port of tests/continuity_browser_fixture.py.
import { join } from 'node:path';
import { execute, fakeModel, reply, scratch, serve } from '../host';

const root = scratch();
await execute(root, { op: 'course.init', title: 'Continuity acceptance' });
await execute(root, {
  op: 'curriculum.save',
  concepts: [
    { id: 'wave', title: 'Wave superposition', objective: 'Add amplitudes from two paths' },
    { id: 'state', title: 'Quantum states', objective: 'Explain why phase changes probabilities' },
  ],
  route: ['wave', 'state'],
  coverage: [],
});

serve({
  folders: [root],
  settings: join(root, 'settings.json'),
  models: fakeModel((prompt, turn) => {
    let text: string;
    if (prompt.includes('Branch decision protocol')) {
      text =
        'Briefly: the relative phase decides whether paths reinforce or cancel.\n<teaching-decision>' +
        JSON.stringify({
          depth: 'short',
          category: 'future',
          rationale: 'Quantum states develops phase',
          suggest_supplement: false,
          supplement_goal: '',
          target_concept_id: 'state',
        }) +
        '</teaching-decision>';
    } else if (prompt.includes('Practice only')) {
      text = JSON.stringify({ questions: [{ question: 'Add two equal amplitudes with opposite sign.', origin: 'self_created', source_refs: [] }] });
    } else if (prompt.includes('Pending explanations')) {
      text = '## Unit overview\n\nStates carry phase.\n\nThis answers your earlier question about phase in full.';
    } else {
      text = '## Unit overview\n\nTwo paths add.\n\nAmplitudes add before squaring.';
    }
    if (prompt.includes('This reply teaches step')) {
      text += '\n<lesson-step>{"remaining": []}</lesson-step>'; // a one-step lesson
    }
    reply(turn, text);
  }),
});
