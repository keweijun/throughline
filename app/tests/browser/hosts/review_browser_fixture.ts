// Two studied sections, practised ten days ago; Superposition, the current section, builds on the first (ADR 0014).
// Port of tests/review_browser_fixture.py.
import { join } from 'node:path';
import { Records } from '../../../core/course/records';
import type { Doc } from '../../../core/db/record';
import { Db } from '../../../core/platform/db';
import { execute, fakeModel, reply, scratch, serve } from '../host';

const root = scratch();
await execute(root, { op: 'course.init', title: 'Quantum · Review acceptance' });
await execute(root, { op: 'curriculum.outline', chapters: [{ id: 'states', title: 'States' }] });
await execute(root, {
  op: 'curriculum.chapter.save',
  chapter_id: 'states',
  concepts: [
    { id: 'state', title: 'What a state represents' },
    { id: 'superposition', title: 'Superposition', prerequisites: ['state'] },
  ],
});
await execute(root, { op: 'mainline.enter', request_id: 'enter', concept_id: 'superposition', goal: 'Superposition', next_step: 'Start the lesson' });

// Each section has one exercise solved on its own, as an earlier session in Codex would have recorded it.
for (const cid of ['state', 'superposition']) {
  await execute(root, { op: 'interaction.record', id: `answer-${cid}`, role: 'user', text: 'My answer.', concept_id: cid });
  await execute(root, { op: 'interaction.record', id: `feedback-${cid}`, role: 'assistant', text: 'Correct.', concept_id: cid });
  await execute(root, {
    op: 'evidence.assess',
    id: `pass-${cid}`,
    concept_id: cid,
    session_id: 'earlier',
    exercise_id: `exercise-${cid}`,
    answer_id: `answer-${cid}`,
    assessment_id: `feedback-${cid}`,
    outcome: 'passed',
  });
}

// The first section was taught in a lesson too, which ended with its key points (ADR 0024).
await execute(root, { op: 'stream.start', id: 'lesson-state', concept_id: 'state', prompt: 'Teach', record_user: false });
await execute(root, { op: 'stream.event', id: 'lesson-state', attempt: 1, sequence: 1, kind: 'final', text: '## States\n\nA state is a unit vector.' });
await execute(root, { op: 'stream.event', id: 'lesson-state', attempt: 1, sequence: 2, kind: 'complete' });
await execute(root, {
  op: 'key_points.save',
  concept_id: 'state',
  turn_id: 'lesson-state',
  origin: 'lesson',
  points: [
    {
      statement: 'A state is a unit vector; multiplying it by a phase changes no probability.',
      holds_when: 'The phase is global.',
      common_mistake: 'Treating a relative phase as global.',
      turn_id: 'lesson-state',
    },
  ],
});

const db = new Db(join(root, 'course.sqlite3'));
const records = new Records(db);
const tenDaysAgo = Date.now() / 1000 - 10 * 86400;
db.write(() => {
  for (const cid of ['state', 'superposition']) {
    const item = records.all('evidence').get(`pass-${cid}`) as Doc;
    records.put('evidence', String(item.id), { ...item, assessed_at: tenDaysAgo });
  }
  const turn = records.turn('lesson-state')!;
  records.put('streams', 'lesson-state', { ...turn, started_at: tenDaysAgo });
});
db.close();

const RECALL = {
  kind: 'recall',
  idea: 'global phase',
  question: 'A state is multiplied by $-1$. Does any probability change?',
  options: [
    { text: 'No', explanation: 'Every probability is a squared magnitude, so the sign cancels.' },
    { text: 'Yes, they all flip sign', explanation: 'Probabilities are never negative.' },
  ],
  correct: 0,
  tests_concept_ids: ['state'],
};
const APPLY = {
  kind: 'apply',
  question: 'Normalize $(1, i)$ and say what each probability is.',
  tests_concept_ids: ['state', 'superposition'],
};
const EARLIER = {
  kind: 'apply',
  question: 'Asked again from Superposition: normalize (1, 1).',
  tests_concept_ids: ['superposition'],
};

serve({
  folders: [root],
  settings: join(root, 'settings.json'),
  models: fakeModel((prompt, turn) => {
    let text: string;
    if (prompt.includes('drilling the learner')) {
      const marker = 'The learner now says:\n';
      const idx = prompt.lastIndexOf(marker);
      const said = idx >= 0 ? prompt.slice(idx + marker.length) : prompt;
      let questions: object[];
      // A warm-up tests only the prerequisites of the section it comes before; a chapter drill asks an earlier
      // exercise again first.
      if (prompt.includes('warm-up before the learner starts')) {
        text = 'A quick warm-up.';
        questions = [RECALL];
      } else if (prompt.includes('drills one chapter')) {
        text = 'One you have seen before, then a new one.';
        questions = [EARLIER, APPLY];
      } else if (said.toLowerCase().includes('cheat sheet')) {
        text = 'Studio can make that.\n<studio-request>{"label": "A cheat sheet for States", "request": "Make me a one-page cheat sheet for the chapter States."}</studio-request>';
        questions = [];
      } else if (prompt.includes('This session is a walkthrough')) {
        // Going over it again: a section at a time, and no questions.
        text = prompt.includes('"teacher":')
          ? '## Superposition\n\nAdding two states gives another state; normalize the sum.'
          : '## What a state represents\n\nA state is a unit vector, and a global phase changes no probability.';
        questions = [];
      } else if (said.toLowerCase().includes('measurement')) {
        text = 'Measurement is not studied yet, so here is one on phases instead.';
        questions = [RECALL];
      } else if (said.includes('Drill me.') && prompt.includes('"teacher":')) {
        text = 'Two more.';
        questions = [{ ...RECALL, question: 'Two states differ by a phase $e^{i\\pi/3}$. Same probabilities?' }, APPLY];
      } else {
        text = 'Two quick ones.';
        questions = [RECALL, APPLY];
      }
      if (questions.length) text += '\n<drill-questions>' + JSON.stringify({ questions }) + '</drill-questions>';
    } else if (prompt.includes('Question and help history')) {
      text = JSON.stringify({ feedback: 'Right: each probability is 1/2.', outcome: 'passed' });
    } else if (prompt.includes('Practice only')) {
      text = JSON.stringify({ questions: [{ question: 'Normalize (1, 1).', origin: 'self_created', source_refs: [] }] });
    } else {
      text = '## Lesson\n\nA short lesson.';
    }
    if (prompt.includes('This reply teaches step')) {
      text += '\n<lesson-step>{"remaining": []}</lesson-step>'; // a one-step lesson
    }
    reply(turn, text);
  }),
});
