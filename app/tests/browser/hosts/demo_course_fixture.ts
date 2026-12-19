// A realistic course for browsing the interface: bun tests/browser/hosts/demo_course_fixture.ts [port]. Port of
// tests/demo_course_fixture.py.
import { writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { Db } from '../../../core/platform/db';
import { Records } from '../../../core/course/records';
import { now } from '../../../core/course/operations';
import { pyDumps } from '../../../core/db/record';
import { CodexAgent } from '../../../core/studio/codex-agent';
import { localStudio } from '../../../local/seams';
import { writePdf } from '../../sample-pdf';
import { execute, fakeModel, reply, scratch, serve, sleep } from '../host';

const root = scratch();
await execute(root, { op: 'course.init', title: 'Introductory Quantum Mechanics' });
const notes = join(root, 'notes.md');
writeFileSync(notes, '# Probability\nThe wavefunction must satisfy the normalization condition.\nAmplitudes add before squaring.');
const lecture = join(root, 'lecture-2.pdf');
writePdf(lecture, [
  ['Lecture 2: Superposition', '', 'Two paths reach the same detector.', 'Each path carries a complex amplitude a or b.'],
  ['2.1 Adding amplitudes', '', 'The total amplitude is a + b.', 'The probability is the squared magnitude |a + b|^2.', 'Expanding gives |a|^2 + |b|^2 + 2 Re(a* b).', 'The last term is the interference term.'],
  ['2.2 Phase', '', 'When the phases differ by pi the paths cancel.', 'Exercise 2.3: find P(phi) for equal amplitudes.'],
]);
type Source = { id: string; revision: string };
const md = (await execute(root, { op: 'source.register', path: notes })).source as Source;
// The lecture PDF was exported from a slide deck (ADR 0015).
const deck = join(root, 'lecture-2.pptx');
writeFileSync(deck, Buffer.from('PK\x03\x04 slides', 'latin1'));
const pdf = (await execute(root, { op: 'source.register', path: lecture, converted_from: deck })).source as Source;
const md_ref = { source_id: md.id, revision: md.revision, unit_id: 'line-2' };
const pdf_ref = { source_id: pdf.id, revision: pdf.revision, unit_id: 'page-2' };
const exercise_ref = { source_id: pdf.id, revision: pdf.revision, unit_id: 'page-3' };
const concepts = [
  {
    id: 'wave',
    title: 'Wave superposition',
    links: [md_ref, pdf_ref],
    exercises: [{ ...exercise_ref, required_concepts: ['wave'] }],
    overview: {
      core_problem: 'Why do two paths sometimes cancel instead of adding up?',
      steps: ['Represent each path by a complex amplitude', 'Add amplitudes, not probabilities', 'Square the magnitude to get a probability'],
      prior: 'Builds on classical waves and complex numbers',
      next: 'leads into quantum states and measurement',
      target_ability: 'Predict an interference pattern from two path amplitudes.',
    },
  },
  { id: 'state', title: 'Quantum states and measurement', prerequisites: ['wave'] },
  { id: 'operators', title: 'Operators and observables', prerequisites: ['state'] },
  { id: 'schrodinger', title: 'The Schrödinger equation', prerequisites: ['operators'] },
  { id: 'well', title: 'Particle in a box', prerequisites: ['schrodinger'] },
];
await execute(root, { op: 'curriculum.save', concepts, route: concepts.map((c) => c.id), coverage: [] });
await execute(root, {
  op: 'mainline.enter',
  concept_id: 'wave',
  goal: 'Understand amplitudes through wave superposition',
  next_step: 'Explain interference through superposition of two paths.',
  request_id: 'w',
});
const LESSON =
  '## Unit overview\n\nTwo paths reach the same detector. Classically we would add the *intensities*; quantum mechanically we add ' +
  '**probability amplitudes** first. [Source ' + pdf.id + ' / page-2]\n\n' +
  '1. Each path contributes a complex amplitude $a$ or $b$.\n2. The total amplitude is $a+b$.\n3. The probability is the squared magnitude:\n\n' +
  '$$P=|a+b|^2=|a|^2+|b|^2+2\\,\\mathrm{Re}(a^*b)$$\n\nThe last term is the **interference term**. [Source ' + md.id + ' / line-2]\n\n' +
  '> When the phases differ by $\\pi$, the interference term is negative and the paths cancel.\n\n' +
  '| Phase difference | Interference |\n| --- | --- |\n| $0$ | Constructive |\n| $\\pi$ | Destructive |\n\n### Worked example\n\n' +
  'Let $a=b=\\tfrac{1}{2}$. Then $P=1$. If instead $b=-\\tfrac12$, then $P=0$ even though each path alone gives $\\tfrac14$.\n\n' +
  'This is the core reason quantum probabilities behave differently from classical ones.';

async function complete(identifier: string, channel: string, text: string, concept = 'wave', record_user = true) {
  await execute(root, { op: 'stream.start', id: identifier, concept_id: concept, prompt: 'Teach', channel, record_user });
  await execute(root, { op: 'stream.event', id: identifier, attempt: 1, sequence: 1, kind: 'final', text });
  await execute(root, { op: 'stream.event', id: identifier, attempt: 1, sequence: 2, kind: 'complete' });
}

/** Writes old-format records directly, for operations no lane has ported yet. */
function put(writes: (r: Records) => void) {
  const db = new Db(join(root, 'course.sqlite3'));
  try {
    db.write(() => writes(new Records(db)));
  } finally {
    db.close();
  }
}

await complete('lesson1', 'mainline', LESSON);
// practice.job and practice.complete are not ported yet (another lane's): the job, its completed questions and the
// exercises they make, as practice.py writes them.
const job = { id: 'questions', concept_id: 'wave', action: 'generate' };
await complete(
  'questions',
  'practice',
  pyDumps({
    questions: [
      { question: 'Two paths have amplitudes $a=\\tfrac{1}{\\sqrt2}$ and $b=\\tfrac{1}{\\sqrt2}e^{i\\phi}$. Find $P(\\phi)$.', origin: 'source', source_refs: [exercise_ref] },
      { question: 'For which $\\phi$ is the detector completely dark?', origin: 'self_created', source_refs: [] },
    ],
  }),
  'wave',
  false,
);
put((r) => {
  const questions = [
    { question: 'Two paths have amplitudes $a=\\tfrac{1}{\\sqrt2}$ and $b=\\tfrac{1}{\\sqrt2}e^{i\\phi}$. Find $P(\\phi)$.', origin: 'source', source_refs: [exercise_ref] },
    { question: 'For which $\\phi$ is the detector completely dark?', origin: 'self_created', source_refs: [] },
  ];
  questions.forEach((q, index) =>
    r.put('practice_tasks', `questions:${index}`, { id: `questions:${index}`, concept_id: 'wave', question: q.question, origin: q.origin, source_refs: q.source_refs, status: 'pending', history: [], created_at: now() }),
  );
  r.put('practice_jobs', 'questions', { ...job, processed: true });
});
// branch.begin and branch.decide are not ported yet (another lane's): the side question as branches.py writes it.
const question = 'Why is the cross term $2\\,\\mathrm{Re}(a^*b)$ and not $2ab$?';
const selection = 'The last term is the interference term.';
put((r) => {
  const position = r.setting('position');
  const selected = r.turn('lesson1')!;
  r.put('web_branches', 'br1', {
    id: 'br1',
    question,
    selection,
    anchor: {},
    restore_point: position,
    main_turn_id: 'lesson1',
    selected_turn_id: 'lesson1',
    selected_lecture: { id: 'lesson1', concept_id: 'wave', title: selected.title ?? 'Wave superposition', status: selected.status, text: selected.final_text ?? selected.text ?? '', source_refs: selected.source_refs ?? [] },
    turn_id: 'branch:br1',
    status: 'unanswered',
    decision: null,
    choice: null,
    created_at: now(),
    replies: [],
  });
});
await complete(
  'branch:br1',
  'sidequestion',
  'Because $|z|^2=z^*z$. Expanding $(a+b)^*(a+b)$ gives $a^*b+ab^*=2\\,\\mathrm{Re}(a^*b)$.\n' +
    '<teaching-decision>{"depth":"short","category":"local","rationale":"Local algebra; no route change needed","suggest_supplement":false,"supplement_goal":""}</teaching-decision>',
);
put((r) => {
  const branch = r.all('web_branches').get('br1') as Record<string, unknown>;
  r.put('web_branches', 'br1', { ...branch, decision: { depth: 'short', category: 'local', rationale: 'Local algebra; no route change needed', suggest_supplement: false }, status: 'answered' });
});

serve({
  folders: [root],
  settings: join(root, 'settings.json'),
  // Studio talks to the scripted App Server, so the page is the same whether or not this computer has Codex.
  studio: localStudio(null, new CodexAgent(['bun', resolve(import.meta.dir, '../../fake-studio.ts'), join(root, 'studio.log')]), join(root, 'studio.json')),
  models: fakeModel(async (prompt, turn) => {
    if (prompt.includes('Practice only')) {
      reply(turn, pyDumps({ feedback: 'Expand $|a+b|^2$ using $|z|^2=z^*z$.', outcome: 'needs_work' }));
      return;
    }
    let text = '';
    for (let i = 0; i < 12; i++) {
      if (turn.cancel.isSet()) return;
      const piece = `Streaming paragraph ${i} explaining the idea with $x_${i}$.\n\n`;
      text += piece;
      turn.emit({ kind: 'delta', text: piece });
      await sleep(0.15);
    }
    if (prompt.includes('This reply teaches step')) text += '\n<lesson-step>{"remaining": []}</lesson-step>'; // a one-step lesson
    reply(turn, text);
  }),
});
