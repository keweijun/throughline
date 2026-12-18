import { describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import { Db } from '../core/platform/db';
import { fixtureCourse } from './fixtures';
import { bothAt, hasPython, runPython } from './ops';

/** Timestamps differ between the Python and port runs. */
function normalise(value: unknown): unknown {
  return JSON.parse(
    JSON.stringify(value).replace(
      /"(created_at|updated_at|closed_at|dismissed_at|answered_at|assessed_at|missed_at|last_missed_at|right_at|at|started_at|revealed_at)":[0-9.e+-]+/g,
      '"$1":0',
    ),
  );
}

function compareOutcomes(expected: unknown[], actual: unknown[], raw = false) {
  expect(actual.length).toBe(expected.length);
  for (let i = 0; i < expected.length; i++) {
    const a = raw ? actual[i] : normalise(actual[i]);
    const e = raw ? expected[i] : normalise(expected[i]);
    expect([i, a]).toEqual([i, e]);
    expect([i, JSON.stringify(a)]).toEqual([i, JSON.stringify(e)]);
  }
}

const VALID_RECALL = (question = 'Does a global phase change probabilities?', idea?: string) => ({
  kind: 'recall',
  ...(idea !== undefined ? { idea } : {}),
  question,
  tests_concept_ids: ['states', 'states'],
  options: [
    { text: 'No', explanation: 'Global phase cancels in squared magnitudes.' },
    { text: 'Yes', explanation: 'Only relative phases interfere.' },
  ],
  correct: 0,
});

const INVALID_RECALL = {
  kind: 'recall',
  question: 'Broken recall question with duplicate options',
  tests_concept_ids: ['paths'],
  options: [
    { text: 'Same', explanation: 'First.' },
    { text: 'Same', explanation: 'Second.' },
  ],
  correct: 0,
};

const VALID_APPLY = {
  kind: 'apply',
  question: 'Compute interference for equal amplitudes.',
  tests_concept_ids: ['paths', 'states'],
  parts: [
    { label: '(a)', text: 'Find the total amplitude.', concept_ids: ['paths'] },
    { label: '(b)', text: 'Show a global phase drops out.', concept_ids: ['states'] },
  ],
};

describe('review, drills, sheets and mistakes operations', () => {
  test.skipIf(!hasPython)('review sets: create, take_prepared, answer, close, warm_ups, context and errors match Python', async () => {
    const pristine = fixtureCourse(7);

    // Inspect fixture tasks so we can target existing recall/apply tasks as well as newly created ones.
    const [listed] = runPython(pristine, [{ op: 'practice.list' }]) as { ok: { tasks: Record<string, any>[] } }[];
    const recallTask = listed.ok.tasks.find((t) => t.kind === 'recall')!;
    const applyTask = listed.ok.tasks.find((t) => t.kind !== 'recall')!;
    expect(recallTask).toBeTruthy();
    expect(applyTask).toBeTruthy();

    // Seed two additional unanswered recall tasks (for wrong and unsure answers) and one deferred exercise on pristine.
    const db = new Db(join(pristine, 'course.sqlite3'));
    const mkRecall = (id: string, setId: string, correct: number) => ({
      id,
      concept_id: 'paths',
      origin: 'review',
      set_id: setId,
      kind: 'recall',
      idea: `idea-${id}`,
      question: `Recall question ${id}?`,
      options: [
        { text: 'Alpha', explanation: 'Alpha explanation.' },
        { text: 'Beta', explanation: 'Beta explanation.' },
      ],
      correct,
      tests_concept_ids: ['paths'],
      status: 'pending',
      history: [],
      source_refs: [],
      created_at: 1700000100,
    });
    db.run(
      "INSERT INTO documents (namespace, key, value) VALUES ('practice_tasks', 'rc-right', ?)",
      JSON.stringify(mkRecall('rc-right', 'set-for-me', 0)),
    );
    db.run(
      "INSERT INTO documents (namespace, key, value) VALUES ('practice_tasks', 'rc-wrong', ?)",
      JSON.stringify(mkRecall('rc-wrong', 'set-for-me', 0)),
    );
    db.run(
      "INSERT INTO documents (namespace, key, value) VALUES ('practice_tasks', 'rc-unsure', ?)",
      JSON.stringify(mkRecall('rc-unsure', 'set-for-me', 1)),
    );
    db.run(
      "INSERT INTO documents (namespace, key, value) VALUES ('practice_tasks', 'def-1', ?)",
      JSON.stringify({
        id: 'def-1',
        concept_id: 'paths',
        origin: 'self_created',
        question: 'Deferred path question',
        status: 'deferred',
        history: [],
        source_refs: [],
        created_at: 1700000050,
      }),
    );
    db.close();

    const farFuture = 2_000_000_000;
    const recentNow = 1_700_000_000;

    const [expected, actual] = await bothAt(pristine, () => [
      // Context: default, explicit sections, unknown set_id
      { op: 'review.context', now: farFuture },
      { op: 'review.context', now: farFuture, sections: ['states'] },
      { op: 'review.context', now: farFuture, set_id: 'no-such-set' },
      // Warm-ups: recent (none stale yet) vs farFuture (outcomes offered because states is stale)
      { op: 'review.warm_ups', now: recentNow },
      { op: 'review.warm_ups', now: farFuture },
      // Create review sets: for_me, request (text + scope), prepared, warm_up, replay
      { op: 'review.create', id: 'set-for-me', kind: 'for_me' },
      { op: 'review.create', id: 'set-for-me', kind: 'request', request: 'ignored replay' },
      {
        op: 'review.create',
        id: 'set-req',
        kind: 'request',
        request: '  Focus on phase  ',
        scope: { chapter_ids: ['superposition', 'superposition'], concept_ids: ['paths', 'paths'] },
      },
      { op: 'review.create', id: 'set-prep', kind: 'for_me', prepared: true },
      { op: 'review.create', id: 'set-wu', kind: 'warm_up', concept_id: 'outcomes' },
      // Context scoped to set-req and set-wu
      { op: 'review.context', now: farFuture, set_id: 'set-req' },
      { op: 'review.context', now: farFuture, set_id: 'set-wu' },
      // After warm_up set exists for outcomes, warm_ups no longer offers outcomes
      { op: 'review.warm_ups', now: farFuture },
      // take_prepared: succeeds once, then fails on second attempt & on non-prepared & on unknown
      { op: 'review.take_prepared', id: 'set-prep' },
      { op: 'review.take_prepared', id: 'set-prep' },
      { op: 'review.take_prepared', id: 'set-for-me' },
      { op: 'review.take_prepared', id: 'missing-set' },
      // sets before answering recall tasks
      { op: 'review.sets' },
      // Answer recall questions: right, wrong, unsure, already answered (returns unchanged even with different choice)
      { op: 'review.answer', task_id: 'rc-right', choice: 0 },
      { op: 'review.answer', task_id: 'rc-right', choice: 1 },
      { op: 'review.answer', task_id: 'rc-wrong', choice: 1 },
      { op: 'review.answer', task_id: 'rc-unsure', choice: 'unsure' },
      // Recall answer errors
      { op: 'review.answer', task_id: 'missing-task', choice: 0 },
      { op: 'review.answer', task_id: applyTask.id, choice: 0 },
      { op: 'review.answer', task_id: recallTask.id, choice: -1 },
      { op: 'review.answer', task_id: recallTask.id, choice: 99 },
      { op: 'review.answer', task_id: recallTask.id, choice: true },
      { op: 'review.answer', task_id: recallTask.id, choice: 'maybe' },
      // Close sets (open, already closed, unknown)
      { op: 'review.close', id: 'set-for-me' },
      { op: 'review.close', id: 'set-for-me' },
      { op: 'review.close', id: 'no-such-set' },
      { op: 'review.sets' },
      // Dismiss warm-up and error
      { op: 'review.dismiss_warm_up', concept_id: 'outcomes' },
      { op: 'review.dismiss_warm_up', concept_id: '   ' },
      // review.create error cases
      { op: 'review.create', id: '', kind: 'for_me' },
      { op: 'review.create', id: 'err-kind-quiz', kind: 'chapter_quiz' },
      { op: 'review.create', id: 'err-kind-bad', kind: 'bogus' },
      { op: 'review.create', id: 'err-empty-req', kind: 'request' },
      { op: 'review.create', id: 'err-ws-req', kind: 'request', request: '   ' },
      { op: 'review.create', id: 'err-long-req', kind: 'request', request: 'a'.repeat(1001) },
      { op: 'review.create', id: 'err-bad-scope-1', kind: 'request', scope: 'paths' },
      { op: 'review.create', id: 'err-bad-scope-2', kind: 'request', scope: { extra: ['paths'] } },
      { op: 'review.create', id: 'err-bad-scope-3', kind: 'request', scope: { concept_ids: [123] } },
      { op: 'review.create', id: 'err-wu-no-cid', kind: 'warm_up' },
      { op: 'review.create', id: 'err-nothing-ch', kind: 'request', scope: { chapter_ids: ['measurement'] } },
      { op: 'review.create', id: 'err-nothing-wu', kind: 'warm_up', concept_id: 'paths' },
      // Final context reflects recall misses and earlier review tasks
      { op: 'review.context', now: farFuture },
    ]);
    compareOutcomes(expected, actual);
  });

  test.skipIf(!hasPython)('review.warm_ups dismissed removes offer once', async () => {
    const pristine = fixtureCourse(7);
    const farFuture = 2_000_000_000;
    const [expected, actual] = await bothAt(pristine, () => [
      { op: 'review.warm_ups', now: farFuture },
      { op: 'review.dismiss_warm_up', concept_id: 'outcomes' },
      { op: 'review.warm_ups', now: farFuture },
    ]);
    compareOutcomes(expected, actual);
  });

  test.skipIf(!hasPython)('drills: create (all kinds & ways), add_turn, questions, offer, write, list and errors match Python', async () => {
    const pristine = fixtureCourse(7);

    // Seed a handoff so drill.write can link handoff_id to an existing handoff too.
    const setup = runPython(pristine, [
      {
        op: 'handoff.save',
        id: 'ho-drill',
        place: { kind: 'review' },
        label: 'Make mock exam',
        request: 'Write a short mock exam on superposition',
        thread_id: 'thread-1',
      },
    ]);
    expect(setup[0]).toHaveProperty('ok');

    const [expected, actual] = await bothAt(pristine, () => [
      // Initial list
      { op: 'drill.list' },
      // Create each kind and way
      { op: 'drill.create', id: 'd-default' },
      { op: 'drill.create', id: 'd-default', kind: 'chapter', chapter_id: 'superposition' }, // replay
      { op: 'drill.create', id: 'd-walk', kind: 'drill', way: 'walkthrough', scope: { concept_ids: ['paths', 'paths'] } },
      { op: 'drill.create', id: 'd-explain', kind: 'drill', way: 'explain', scope: { chapter_ids: ['superposition'] } },
      { op: 'drill.create', id: 'd-oral', kind: 'drill', way: 'oral' },
      { op: 'drill.create', id: 'd-conf', kind: 'drill', way: 'confusable' },
      { op: 'drill.create', id: 'd-chap', kind: 'chapter', chapter_id: 'superposition' },
      { op: 'drill.create', id: 'd-wu', kind: 'warm_up', concept_id: 'outcomes' },
      // After warm_up drill session, warm_ups no longer offers outcomes
      { op: 'review.warm_ups', now: 2_000_000_000 },
      // drill.create error cases
      { op: 'drill.create', id: 'err-kind', kind: 'quiz' },
      { op: 'drill.create', id: 'err-way', way: 'flashcards' },
      { op: 'drill.create', id: 'err-ch-missing', kind: 'chapter', chapter_id: 'no-such' },
      { op: 'drill.create', id: 'err-ch-unstudied', kind: 'chapter', chapter_id: 'measurement' },
      { op: 'drill.create', id: 'err-scope', scope: { bogus: [] } },
      { op: 'drill.create', id: 'err-nothing', scope: { concept_ids: ['outcomes'] } },
      // add_turn: with message, without message, replay, errors
      { op: 'drill.add_turn', id: 'd-default', turn_id: 'dt-1', message: '  Quiz me on paths  ' },
      { op: 'drill.add_turn', id: 'd-default', turn_id: 'dt-1', message: 'different message ignored' },
      { op: 'drill.add_turn', id: 'd-default', turn_id: 'dt-2' },
      { op: 'drill.add_turn', id: 'd-default', turn_id: 'dt-3', message: '   ' },
      { op: 'drill.add_turn', id: 'no-session', turn_id: 'dt-1' },
      { op: 'drill.add_turn', id: 'd-default', turn_id: 'dt-err', message: 'x'.repeat(4001) },
      { op: 'drill.add_turn', id: 'd-default', turn_id: 'dt-err2', message: 123 },
      // drill.questions: invalid recall dropped while valid recall + apply kept; deterministic shuffle; replay
      {
        op: 'drill.questions',
        id: 'd-default',
        turn_id: 'dt-1',
        questions: [INVALID_RECALL, VALID_RECALL(), VALID_APPLY, VALID_RECALL('Implicit idea recall?', undefined)],
      },
      // Replay returns existing task_ids without re-validating
      { op: 'drill.questions', id: 'd-default', turn_id: 'dt-1', questions: [] },
      // Only an invalid recall question -> dropped -> No usable question
      { op: 'drill.questions', id: 'd-default', turn_id: 'dt-2', questions: [INVALID_RECALL] },
      // Another invalid question (apply with unknown section / bad parts / bad kind / part outside tested) refuses all
      {
        op: 'drill.questions',
        id: 'd-default',
        turn_id: 'dt-2',
        questions: [VALID_APPLY, { kind: 'apply', question: 'Unstudied?', tests_concept_ids: ['outcomes'] }],
      },
      {
        op: 'drill.questions',
        id: 'd-default',
        turn_id: 'dt-2',
        questions: [{ kind: 'apply', question: 'Bad part cid', tests_concept_ids: ['paths'], parts: [{ label: '(a)', text: 'Do it', concept_ids: ['states'] }] }],
      },
      {
        op: 'drill.questions',
        id: 'd-default',
        turn_id: 'dt-2',
        questions: [{ kind: 'apply', question: 'Bad parts', tests_concept_ids: ['paths'], parts: [{ text: 'ok', extra: 1 }] }],
      },
      {
        op: 'drill.questions',
        id: 'd-default',
        turn_id: 'dt-2',
        questions: [{ kind: 'essay', question: 'Bad kind', tests_concept_ids: ['paths'] }],
      },
      { op: 'drill.questions', id: 'd-default', turn_id: 'dt-2', questions: [] },
      { op: 'drill.questions', id: 'd-default', turn_id: 'not-a-turn', questions: [VALID_APPLY] },
      { op: 'drill.questions', id: 'no-session', turn_id: 'dt-1', questions: [VALID_APPLY] },
      // Valid string parts on dt-2
      {
        op: 'drill.questions',
        id: 'd-default',
        turn_id: 'dt-2',
        questions: [{ kind: 'apply', question: 'Two plain parts', tests_concept_ids: ['paths'], parts: ['Part one', 'Part two'] }],
      },
      // drill.offer: valid, replay keeps first, errors
      { op: 'drill.offer', id: 'd-default', turn_id: 'dt-1', label: '  Write cheat sheet  ', request: '  Summarize interference  ' },
      { op: 'drill.offer', id: 'd-default', turn_id: 'dt-1', label: 'Second label', request: 'Second request' },
      { op: 'drill.offer', id: 'd-default', turn_id: 'not-a-turn', label: 'x', request: 'y' },
      { op: 'drill.offer', id: 'd-default', turn_id: 'dt-2', label: '   ', request: 'y' },
      { op: 'drill.offer', id: 'd-default', turn_id: 'dt-2', label: 'a'.repeat(121), request: 'y' },
      { op: 'drill.offer', id: 'd-default', turn_id: 'dt-2', label: 'ok', request: '   ' },
      { op: 'drill.offer', id: 'd-default', turn_id: 'dt-2', label: 'ok', request: 'a'.repeat(4001) },
      { op: 'drill.offer', id: 'no-session', turn_id: 'dt-1', label: 'ok', request: 'ok' },
      // drill.write: strict valid with exam, note, marks, handoff_id, then add a turn after written questions, replay
      {
        op: 'drill.write',
        id: 'dw-1',
        title: '  Superposition Mock Exam  ',
        note: '  60 minutes, closed book  ',
        exam: true,
        scope: { chapter_ids: ['superposition'] },
        handoff_id: 'ho-drill',
        questions: [
          { ...VALID_RECALL('Written recall?'), marks: 5 },
          { ...VALID_APPLY, marks: 15 },
        ],
      },
      { op: 'drill.write', id: 'dw-1', title: 'Ignored replay', questions: [] },
      { op: 'drill.add_turn', id: 'dw-1', turn_id: 'dw-turn-1', message: 'Follow-up' },
      { op: 'drill.questions', id: 'dw-1', turn_id: 'dw-turn-1', questions: [VALID_RECALL('Follow-up recall?')] },
      // drill.write strict errors: invalid recall refuses all; marks errors; title/note/exam/cap/scope errors
      { op: 'drill.write', id: 'dw-err-recall', title: 'Bad recall', questions: [VALID_APPLY, INVALID_RECALL] },
      { op: 'drill.write', id: 'dw-err-marks-0', title: 'Bad marks', questions: [{ ...VALID_APPLY, marks: 0 }] },
      { op: 'drill.write', id: 'dw-err-marks-101', title: 'Bad marks', questions: [{ ...VALID_APPLY, marks: 101 }] },
      { op: 'drill.write', id: 'dw-err-marks-bool', title: 'Bad marks', questions: [{ ...VALID_APPLY, marks: true }] },
      { op: 'drill.write', id: 'dw-err-title', title: '   ', questions: [VALID_APPLY] },
      { op: 'drill.write', id: 'dw-err-title-long', title: 't'.repeat(201), questions: [VALID_APPLY] },
      { op: 'drill.write', id: 'dw-err-note', title: 'Ok', note: 'n'.repeat(1001), questions: [VALID_APPLY] },
      { op: 'drill.write', id: 'dw-err-exam', title: 'Ok', exam: 'yes', questions: [VALID_APPLY] },
      { op: 'drill.write', id: 'dw-err-nothing', title: 'Ok', scope: { chapter_ids: ['measurement'] }, questions: [VALID_APPLY] },
      { op: 'drill.write', id: 'dw-err-cap', title: 'Too many', questions: Array.from({ length: 31 }, () => VALID_APPLY) },
      { op: 'drill.write', id: 'dw-err-handoff', title: 'Bad handoff', handoff_id: '   ', questions: [VALID_APPLY] },
      // Final listings
      { op: 'drill.list' },
      { op: 'handoff.list' },
    ]);
    compareOutcomes(expected, actual);
  });

  test.skipIf(!hasPython)('sheets: save, replace by id, list, delete, handoff_id and errors match Python', async () => {
    const pristine = fixtureCourse(7);
    const setup = runPython(pristine, [
      {
        op: 'handoff.save',
        id: 'ho-sheet',
        place: { kind: 'chapter', chapter_id: 'superposition' },
        label: 'Formula sheet',
        request: 'Write a formula sheet',
        thread_id: 'thread-2',
      },
    ]);
    expect(setup[0]).toHaveProperty('ok');

    const [expected, actual] = await bothAt(pristine, () => [
      { op: 'sheet.list' },
      {
        op: 'sheet.save',
        id: 'sh-1',
        title: '  Whole Course Sheet  ',
        markdown: '  # Formulas\n$P = |a+b|^2$  ',
      },
      {
        op: 'sheet.save',
        id: 'sh-2',
        title: 'Superposition Sheet',
        markdown: '## Superposition',
        scope: { chapter_ids: ['superposition', 'superposition'], concept_ids: ['paths', 'states', 'paths'] },
        handoff_id: 'ho-sheet',
      },
      { op: 'sheet.list' },
      // Replace sh-1 by id: keeps created_at, updates updated_at and moves to top of sheet.list
      {
        op: 'sheet.save',
        id: 'sh-1',
        title: 'Updated Whole Course Sheet',
        markdown: '# Updated',
        scope: { concept_ids: ['outcomes'] },
      },
      { op: 'sheet.list' },
      { op: 'handoff.list' },
      // Validation errors
      { op: 'sheet.save', id: '', title: 'x', markdown: 'y' },
      { op: 'sheet.save', id: 'err-title', title: '   ', markdown: 'y' },
      { op: 'sheet.save', id: 'err-title-long', title: 'a'.repeat(201), markdown: 'y' },
      { op: 'sheet.save', id: 'err-md-empty', title: 'ok', markdown: '   ' },
      { op: 'sheet.save', id: 'err-md-long', title: 'ok', markdown: 'm'.repeat(60001) },
      { op: 'sheet.save', id: 'err-scope-type', title: 'ok', markdown: 'ok', scope: ['paths'] },
      { op: 'sheet.save', id: 'err-scope-key', title: 'ok', markdown: 'ok', scope: { unknown: ['paths'] } },
      { op: 'sheet.save', id: 'err-scope-ch', title: 'ok', markdown: 'ok', scope: { chapter_ids: ['nope'] } },
      { op: 'sheet.save', id: 'err-scope-cid', title: 'ok', markdown: 'ok', scope: { concept_ids: ['nope'] } },
      // Delete and delete again
      { op: 'sheet.delete', id: 'sh-2' },
      { op: 'sheet.delete', id: 'sh-2' },
      { op: 'sheet.delete', id: '' },
      { op: 'sheet.list' },
    ]);
    compareOutcomes(expected, actual);
  });

  test.skipIf(!hasPython)('mistakes.list: exercise parts (new & legacy), recall misses, repeated checks and later right answers match Python', async () => {
    const pristine = fixtureCourse(7);

    // Seed rich edge cases in pristine old-format DB:
    // 1. Multi-part task with `attempt` array: missed then part 0 got right, part 1 stayed missed, part has concept_ids.
    // 2. Legacy multi-part task using `parts` without `attempt` (repeated status becomes not_attempted).
    // 3. Legacy single-part task with outcome-only assessment (no `parts` or `attempt`).
    // 4. Replaced and retired tasks (must be ignored).
    // 5. Recall miss (wrong) + later recall right on same idea -> right_at set.
    // 6. Recall miss (unsure) with no later right -> stays open.
    // 7. Lesson check idea missed twice (one unsure, one wrong) -> appears in mistakes, plus another idea missed once (excluded),
    //    plus a twice-missed idea later answered right in a recall question -> right_at set!
    const db = new Db(join(pristine, 'course.sqlite3'));

    const putDoc = (ns: string, key: string, value: unknown) => {
      db.run('INSERT OR REPLACE INTO documents (namespace, key, value) VALUES (?, ?, ?)', ns, key, JSON.stringify(value));
    };

    putDoc('evidence', 'ev-1', { id: 'ev-1', concept_id: 'paths', assessment_id: 'a-1', assessed_at: 1000 });
    putDoc('evidence', 'ev-2', { id: 'ev-2', concept_id: 'paths', assessment_id: 'a-2', assessed_at: 2000 });
    putDoc('evidence', 'ev-3', { id: 'ev-3', concept_id: 'states', assessment_id: 'a-3', assessed_at: 1500 });
    putDoc('evidence', 'ev-4', { id: 'ev-4', concept_id: 'states', assessment_id: 'a-4', assessed_at: 2500 });
    putDoc('evidence', 'ev-5', { id: 'ev-5', concept_id: 'paths', assessment_id: 'a-5', assessed_at: 1200 });

    putDoc('practice_tasks', 'quiz-mp', {
      id: 'quiz-mp',
      concept_id: 'paths',
      chapter_id: 'superposition',
      origin: 'chapter_quiz',
      question: 'Multi-part quiz',
      tests_concept_ids: ['paths', 'states'],
      parts: [
        { label: '(a)', text: 'Amplitudes', concept_ids: ['paths'] },
        { label: '(b)', text: 'Global phase', concept_ids: ['states'] },
      ],
      status: 'attempted',
      history: [
        { action: 'assess', attempt: ['not_yet', 'partly_correct'], parts: ['not_yet', 'partly_correct'], outcome: 'needs_work', evidence_id: 'ev-1', answer: 'first try', feedback: 'check both' },
        { action: 'assess', attempt: ['correct', 'not_attempted'], parts: ['correct', 'partly_correct'], outcome: 'needs_work', evidence_id: 'ev-2', answer: 'second try', feedback: 'a is right' },
      ],
      source_refs: [],
      created_at: 900,
    });

    putDoc('practice_tasks', 'legacy-parts', {
      id: 'legacy-parts',
      concept_id: 'states',
      origin: 'self_created',
      question: 'Legacy multi-part',
      parts: ['Part one text', 'Part two text'],
      status: 'attempted',
      history: [
        { action: 'assess', parts: ['not_yet', 'correct'], outcome: 'needs_work', evidence_id: 'ev-3', answer: 'leg 1', feedback: 'fix 1' },
        { action: 'assess', parts: ['not_yet', 'correct'], outcome: 'needs_work', evidence_id: 'ev-4', answer: 'leg 2', feedback: 'unchanged' },
      ],
      source_refs: [],
      created_at: 910,
    });

    putDoc('practice_tasks', 'legacy-single', {
      id: 'legacy-single',
      concept_id: 'paths',
      origin: 'self_created',
      question: 'Legacy single part',
      status: 'attempted',
      history: [{ action: 'assess', outcome: 'needs_work', evidence_id: 'ev-5', answer: 'wrong', feedback: 'try again' }],
      source_refs: [],
      created_at: 920,
    });

    putDoc('practice_tasks', 'retired-task', {
      id: 'retired-task',
      concept_id: 'paths',
      origin: 'self_created',
      question: 'Retired task',
      status: 'retired',
      history: [{ action: 'assess', outcome: 'needs_work', evidence_id: 'ev-5', answer: 'x', feedback: 'y' }],
      source_refs: [],
      created_at: 930,
    });

    putDoc('practice_tasks', 'rec-miss-fixed', {
      id: 'rec-miss-fixed',
      concept_id: 'states',
      origin: 'review',
      kind: 'recall',
      idea: 'Global Phase!',
      question: 'Recall 1 on global phase',
      options: [
        { text: 'No effect', explanation: 'Squared norm drops phase.' },
        { text: 'Changes probability', explanation: 'Only relative phase matters.' },
      ],
      correct: 0,
      tests_concept_ids: ['states'],
      status: 'attempted',
      answer: { choice: 1, correct: false, interaction_id: 'i-1', at: 1800 },
      history: [],
      source_refs: [],
      created_at: 940,
    });

    putDoc('practice_tasks', 'rec-fix', {
      id: 'rec-fix',
      concept_id: 'states',
      origin: 'review',
      kind: 'recall',
      idea: 'global phase',
      question: 'Recall 2 on global phase',
      options: [
        { text: 'No effect', explanation: 'Right.' },
        { text: 'Changes it', explanation: 'Wrong.' },
      ],
      correct: 0,
      tests_concept_ids: ['states'],
      status: 'attempted',
      answer: { choice: 0, correct: true, interaction_id: 'i-2', at: 3000 },
      history: [],
      source_refs: [],
      created_at: 950,
    });

    putDoc('practice_tasks', 'rec-unsure', {
      id: 'rec-unsure',
      concept_id: 'paths',
      origin: 'review',
      kind: 'recall',
      idea: 'Cross term sign',
      question: 'Sign of cross term?',
      options: [
        { text: 'Plus', explanation: 'Comes from |a+b|^2.' },
        { text: 'Minus', explanation: 'Only for |a-b|^2.' },
      ],
      correct: 0,
      tests_concept_ids: ['paths'],
      status: 'attempted',
      answer: { choice: 'unsure', correct: false, interaction_id: 'i-3', at: 2200 },
      history: [],
      source_refs: [],
      created_at: 960,
    });

    putDoc('lessons', 'lesson-checks-test', {
      id: 'lesson-checks-test',
      concept_id: 'states',
      created_at: 500,
      steps: [
        {
          title: 'Step A',
          turn_id: 'chk-t1',
          check: {
            idea: 'Normalization',
            question: 'What must sum to 1?',
            options: [
              { text: 'Squared magnitudes', explanation: 'Born rule.' },
              { text: 'Amplitudes', explanation: 'Amplitudes are complex.' },
            ],
            correct: 0,
          },
          answer: { choice: 1, unsure: false, correct: false, interaction_id: 'ci-1', answered_at: 1100 },
        },
        {
          title: 'Step B',
          turn_id: 'chk-t2',
          check: {
            idea: 'normalization!',
            question: 'Again: what sums to 1?',
            options: [
              { text: 'Squared magnitudes', explanation: 'Born rule holds always.' },
              { text: 'Amplitudes', explanation: 'Not amplitudes.' },
            ],
            correct: 0,
          },
          answer: { choice: 'unsure', unsure: true, correct: false, interaction_id: 'ci-2', answered_at: 2600 },
        },
        {
          title: 'Step C',
          turn_id: 'chk-t3',
          check: {
            idea: 'Single slip only',
            question: 'Slip once?',
            options: [
              { text: 'Yes', explanation: 'Right.' },
              { text: 'No', explanation: 'Wrong.' },
            ],
            correct: 0,
          },
          answer: { choice: 1, unsure: false, correct: false, interaction_id: 'ci-3', answered_at: 1300 },
        },
        {
          title: 'Step D',
          turn_id: 'chk-t4',
          check: {
            idea: 'Global phase',
            question: 'Check 1 global phase',
            options: [
              { text: 'No', explanation: 'Right.' },
              { text: 'Yes', explanation: 'Wrong.' },
            ],
            correct: 0,
          },
          answer: { choice: 1, unsure: false, correct: false, interaction_id: 'ci-4', answered_at: 1400 },
        },
        {
          title: 'Step E',
          turn_id: 'chk-t5',
          check: {
            idea: 'global phase',
            question: 'Check 2 global phase',
            options: [
              { text: 'No', explanation: 'Right.' },
              { text: 'Yes', explanation: 'Wrong.' },
            ],
            correct: 0,
          },
          answer: { choice: 1, unsure: false, correct: false, interaction_id: 'ci-5', answered_at: 1900 },
        },
      ],
    });
    db.close();

    const [expected, actual] = await bothAt(pristine, () => [{ op: 'mistakes.list' }]);
    compareOutcomes(expected, actual, true);
    const entries = (actual[0] as { ok: { entries: Record<string, any>[] } }).ok.entries;
    expect(entries.map((e) => e.id)).toContain('part:quiz-mp:0');
    expect(entries.map((e) => e.id)).toContain('part:quiz-mp:1');
    expect(entries.map((e) => e.id)).toContain('part:legacy-parts:0');
    expect(entries.map((e) => e.id)).toContain('part:legacy-single:0');
    expect(entries.map((e) => e.id)).not.toContain('part:retired-task:0');
    expect(entries.map((e) => e.id)).toContain('recall:rec-miss-fixed');
    expect(entries.map((e) => e.id)).toContain('recall:rec-unsure');
    expect(entries.map((e) => e.id)).toContain('check:normalization');
    expect(entries.map((e) => e.id)).toContain('check:global phase');
    expect(entries.map((e) => e.id)).not.toContain('check:single slip only');
  });

  test.skipIf(!hasPython)('review.context edge cases: partial outcomes, per-part concept_ids, RECENT_MISSES cap, EARLIER_QUESTIONS cap and warm_up prerequisite_ids', async () => {
    const pristine = fixtureCourse(7);
    const db = new Db(join(pristine, 'course.sqlite3'));
    const putDoc = (ns: string, key: string, value: unknown) => {
      db.run('INSERT OR REPLACE INTO documents (namespace, key, value) VALUES (?, ?, ?)', ns, key, JSON.stringify(value));
    };

    // Multi-part task where part 0 (paths) is correct and part 1 (states) is not_yet -> counts against states only.
    putDoc('evidence', 'ev-part-only', { id: 'ev-part-only', concept_id: 'paths', assessment_id: 'a-po', assessed_at: 1700001000 });
    putDoc('practice_tasks', 'mp-split', {
      id: 'mp-split',
      concept_id: 'paths',
      origin: 'review',
      set_id: 'set-partly',
      question: 'Split section miss',
      tests_concept_ids: ['paths', 'states'],
      parts: [
        { label: '(a)', text: 'Paths part', concept_ids: ['paths'] },
        { label: '(b)', text: 'States part', concept_ids: ['states'] },
      ],
      status: 'attempted',
      history: [
        {
          action: 'assess',
          attempt: ['correct', 'not_yet'],
          parts: ['correct', 'not_yet'],
          outcome: 'needs_work',
          evidence_id: 'ev-part-only',
          answer: 'a right, b wrong',
          feedback: 'fix b',
        },
      ],
      source_refs: [],
      created_at: 1700000100,
    });

    // Partly-answered task (part 0 correct, part 1 not_attempted -> outcome is 'partly', still counts in missedSections).
    putDoc('practice_tasks', 'mp-partly', {
      id: 'mp-partly',
      concept_id: 'paths',
      origin: 'review',
      set_id: 'set-partly',
      question: 'Partly answered question',
      tests_concept_ids: ['paths', 'states'],
      parts: [
        { label: '(a)', text: 'Done', concept_ids: ['paths'] },
        { label: '(b)', text: 'Left open' }, // no concept_ids -> stands for all tested sections
      ],
      status: 'attempted',
      history: [
        {
          action: 'assess',
          attempt: ['correct', 'not_attempted'],
          parts: ['correct', 'not_attempted'],
          outcome: 'needs_work',
          evidence_id: 'ev-part-only',
          answer: 'only a',
          feedback: 'finish b',
        },
      ],
      source_refs: [],
      created_at: 1700000110,
    });
    putDoc('review_sets', 'set-partly', { id: 'set-partly', kind: 'for_me', created_at: 1700000090 });

    // 22 review questions on paths (all missed) to test RECENT_MISSES=3 and EARLIER_QUESTIONS=20 caps.
    for (let i = 0; i < 22; i++) {
      const id = `bulk-${String(i).padStart(2, '0')}`;
      putDoc('practice_tasks', id, {
        id,
        concept_id: 'paths',
        origin: 'review',
        kind: 'recall',
        idea: `bulk idea ${i}`,
        question: `Bulk question ${i}?`,
        options: [
          { text: 'Yes', explanation: 'Yes.' },
          { text: 'No', explanation: 'No.' },
        ],
        correct: 0,
        tests_concept_ids: ['paths'],
        status: 'attempted',
        answer: { choice: 1, correct: false, interaction_id: `bi-${i}`, at: 1700000200 + i },
        history: [],
        source_refs: [],
        created_at: 1700000200 + i,
      });
    }
    db.close();

    const [expected, actual] = await bothAt(pristine, () => [
      { op: 'review.context', now: 2_000_000_000 },
      { op: 'review.sets' },
      // Non-strict drill.questions with 10 questions truncates to MAX_QUESTIONS (8)
      { op: 'drill.create', id: 'd-cap' },
      { op: 'drill.add_turn', id: 'd-cap', turn_id: 'dt-cap' },
      {
        op: 'drill.questions',
        id: 'd-cap',
        turn_id: 'dt-cap',
        questions: Array.from({ length: 10 }, (_, i) => ({ kind: 'apply', question: `Cap Q${i}`, tests_concept_ids: ['paths'] })),
      },
      // drill.write with whitespace-only note (omitted) and unknown handoff_id (creates stub)
      {
        op: 'drill.write',
        id: 'dw-stub',
        title: 'Blank note paper',
        note: '   ',
        handoff_id: 'ho-later',
        questions: [VALID_APPLY],
      },
      { op: 'drill.list' },
      { op: 'handoff.list' },
    ]);
    compareOutcomes(expected, actual);
  });

  test.skipIf(!hasPython)('reads match Python across fixture formats 1 to 7', async () => {
    const fixedNow = 2_000_000_000;
    // Review set ids migrated from format 5 use local calendar days (datetime.fromtimestamp): match Bun's TZ (UTC).
    const prevTz = process.env.TZ;
    process.env.TZ = Intl.DateTimeFormat().resolvedOptions().timeZone;
    try {
      for (let format = 1; format <= 7; format++) {
        const pristine = fixtureCourse(format);
        const [expected, actual] = await bothAt(pristine, () => [
          { op: 'review.context', now: fixedNow },
          { op: 'review.sets' },
          { op: 'review.warm_ups', now: fixedNow },
          { op: 'drill.list' },
          { op: 'sheet.list' },
          { op: 'mistakes.list' },
        ]);
        compareOutcomes(expected, actual, true);
      }
    } finally {
      if (prevTz === undefined) delete process.env.TZ;
      else process.env.TZ = prevTz;
    }
  });
});
