// Practice operations (throughline/practice.py) compared with the Python app's.
import { describe, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { inferParts } from '../core/ops/practice';
import { Db } from '../core/platform/db';
import { fixtureCourse, REPO } from './fixtures';
import { bothAt, hasPython, PYTHON, ref } from './ops';

const TIMES =
  /"(created_at|updated_at|assessed_at|started_at|revealed_at|replaced_at|revised_at|retired_at|skipped_at|withdrawn_at|at|first_delta_s|first_200_chars_s|full_s|save_s)":[0-9.e+-]+/g;
// A format failure stores the json module's message, whose wording differs between Python versions (3.12 locally, 3.13
// in CI); the port keeps 3.12's. What follows "no mastery recorded: " is compared only as present.
const JSON_DETAIL = /(no mastery recorded: )(Expecting|Illegal|Extra data|Unterminated|Invalid)[^"]*/g;
const normalise = (value: unknown) => JSON.parse(JSON.stringify(value).replace(TIMES, '"$1":0').replace(JSON_DETAIL, '$1<json error>'));

function compare(expected: unknown[], actual: unknown[]) {
  expect(actual.length).toBe(expected.length);
  for (let i = 0; i < expected.length; i++) {
    const [e, a] = [normalise(expected[i]), normalise(actual[i])];
    expect([i, a]).toEqual([i, e]);
    expect([i, JSON.stringify(a)]).toEqual([i, JSON.stringify(e)]);
  }
}

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const IMAGE = createHash('sha256').update(PNG).digest('hex') + '.png';

// Fixture 7's existing tasks and course exercise on `paths`
const ASSESSED_TASK = 'practice-d601cd6f-4d18-41a9-9681-b8bc8014f1dd:0';
const DEFERRED_TASK = 'practice-66ad9217-a9a9-4841-a218-2853ec1a9981:0';
const REVIEW_RECALL = 'practice-272d73e8-40f3-4b16-bef7-fbc210e85210:0';
const SOURCE_EX_NAME = 'Find the probability for equal amplitudes.';

/** Stream a practice turn to completion with `reply`, then call `practice.complete`. */
const completeTurn = (id: string, concept: string, reply: string) => [
  { op: 'stream.start', id, concept_id: concept, prompt: 'practice prompt', channel: 'practice', record_user: false },
  {
    op: 'stream.events',
    id,
    attempt: 1,
    events: [
      { kind: 'delta', sequence: 1, text: reply },
      { kind: 'final', sequence: 2, text: reply },
      { kind: 'complete', sequence: 3 },
    ],
  },
  { op: 'practice.complete', id },
];

describe('practice', () => {
  test.skipIf(!hasPython)('add, revise and retire match Python', async () => {
    const [expected, actual] = await bothAt(fixtureCourse(7), () => [
      // practice.add: with parts (string + {label, text}), without parts, origin source naming exercise + handoff
      {
        op: 'practice.add',
        id: 'add-1',
        concept_id: 'paths',
        handoff_id: 'ho-ex-1',
        exercises: [
          {
            question: 'Two paths interfere with phase difference phi.',
            parts: [{ label: '(a)', text: 'Write the total amplitude.' }, 'Compute the probability.'],
            origin: 'self_created',
            source_refs: [ref('line-2')],
          },
          {
            question: 'Explain why constructive interference doubles the amplitude.',
            origin: 'self_created',
          },
          {
            question: 'Compute the detection probability when both paths have equal amplitudes $a$.',
            origin: 'source',
            source_refs: [ref('line-4')],
            exercise: SOURCE_EX_NAME,
          },
        ],
      },
      // Replay returns same tasks
      {
        op: 'practice.add',
        id: 'add-1',
        concept_id: 'paths',
        exercises: [{ question: 'ignored', origin: 'self_created' }],
      },
      // Duplicate source exercise already shown -> exercise_exists
      {
        op: 'practice.add',
        id: 'add-dup',
        concept_id: 'paths',
        exercises: [
          {
            question: 'Duplicate of the course exercise.',
            origin: 'source',
            source_refs: [ref('line-4')],
            exercise: SOURCE_EX_NAME,
          },
        ],
      },
      // Duplicate within the same batch
      {
        op: 'practice.add',
        id: 'add-dup-in-batch',
        concept_id: 'states',
        exercises: [{ question: 'Ok.', origin: 'self_created' }],
      },
      // Invalid add requests
      { op: 'practice.add', id: '', concept_id: 'paths', exercises: [{ question: 'q', origin: 'self_created' }] },
      { op: 'practice.add', id: 'bad-cid', concept_id: 'nope', exercises: [{ question: 'q', origin: 'self_created' }] },
      { op: 'practice.add', id: 'bad-empty', concept_id: 'paths', exercises: [] },
      { op: 'practice.add', id: 'bad-q', concept_id: 'paths', exercises: [{ question: '   ', origin: 'self_created' }] },
      { op: 'practice.add', id: 'bad-parts', concept_id: 'paths', exercises: [{ question: 'q', origin: 'self_created', parts: [] }] },
      {
        op: 'practice.add',
        id: 'bad-label',
        concept_id: 'paths',
        exercises: [{ question: 'q', origin: 'self_created', parts: [{ label: 'x'.repeat(41), text: 'p' }] }],
      },
      { op: 'practice.add', id: 'bad-origin', concept_id: 'paths', exercises: [{ question: 'q', origin: 'other' }] },
      { op: 'practice.add', id: 'bad-src-refs', concept_id: 'paths', exercises: [{ question: 'q', origin: 'source' }] },
      {
        op: 'practice.add',
        id: 'bad-unrelated',
        concept_id: 'paths',
        exercises: [{ question: 'q', origin: 'source', source_refs: [ref('line-6')], exercise: SOURCE_EX_NAME }],
      },
      {
        op: 'practice.add',
        id: 'bad-unit',
        concept_id: 'paths',
        exercises: [{ question: 'q', origin: 'source', source_refs: [ref('line-999')], exercise: SOURCE_EX_NAME }],
      },
      {
        op: 'practice.add',
        id: 'bad-ex-name',
        concept_id: 'paths',
        exercises: [{ question: 'q', origin: 'source', source_refs: [ref('line-4')], exercise: 'Not listed' }],
      },
      {
        op: 'practice.add',
        id: 'bad-self-ex',
        concept_id: 'paths',
        exercises: [{ question: 'q', origin: 'self_created', exercise: SOURCE_EX_NAME }],
      },
      {
        op: 'practice.add',
        id: 'bad-missing-ex',
        concept_id: 'paths',
        exercises: [{ question: 'q', origin: 'source', source_refs: [ref('line-2')] }],
      },
      // practice.revise: text, parts, source_refs, no-op
      { op: 'practice.revise', id: 'add-1:1', question: 'Explain why constructive interference doubles the amplitude $A$.' },
      // No-op revise leaves task untouched (no extra revision)
      { op: 'practice.revise', id: 'add-1:1', question: 'Explain why constructive interference doubles the amplitude $A$.' },
      // Revise parts on untouched task (adding parts is allowed before assessment)
      { op: 'practice.revise', id: 'add-1:1', parts: [{ label: '(a)', text: 'Sum the amplitudes.' }, { label: '(b)', text: 'Square the magnitude.' }] },
      // Revise assessed task: same part count succeeds, different part count refused
      { op: 'practice.revise', id: ASSESSED_TASK, question: 'Updated wording for the two-part task.' },
      { op: 'practice.revise', id: ASSESSED_TASK, parts: [{ label: '(a)', text: 'Only one part now.' }] },
      {
        op: 'practice.revise',
        id: ASSESSED_TASK,
        parts: [{ label: '(a)', text: 'Find $P(\\phi)$ cleanly.' }, { label: '(b)', text: 'Find the zeros.' }],
      },
      // Invalid revise
      { op: 'practice.revise', id: 'add-1:1' },
      { op: 'practice.revise', id: REVIEW_RECALL, question: 'cannot revise review task' },
      { op: 'practice.revise', id: 'missing-task', question: 'nope' },
      { op: 'practice.revise', id: 'add-1:1', question: '   ' },
      // practice.retire: busy, answered, deferred, ok (with & without reason), skipped
      { op: 'practice.job', job: { id: 'busy-hint', concept_id: 'paths', action: 'hint', task_id: 'add-1:0' } },
      { op: 'practice.retire', id: 'add-1:0' }, // exercise_busy
      { op: 'practice.withdraw', id: 'busy-hint' },
      { op: 'practice.retire', id: ASSESSED_TASK }, // exercise_answered (has history)
      { op: 'practice.retire', id: DEFERRED_TASK }, // exercise_answered (status deferred)
      { op: 'practice.retire', id: 'add-1:0', reason: 'x'.repeat(301) }, // invalid_request
      { op: 'practice.retire', id: 'add-1:0', reason: '  Superseded by problem set  ' }, // ok with reason
      { op: 'practice.retire', id: 'add-1:0' }, // already retired -> unknown_exercise
      // Retire a skipped untouched exercise without reason -> ok
      { op: 'practice.skip', id: 'add-1:1' },
      { op: 'practice.retire', id: 'add-1:1' },
      // Retire the source exercise, then re-adding that same course exercise succeeds
      { op: 'practice.retire', id: 'add-1:2', reason: 'Rewriting' },
      {
        op: 'practice.add',
        id: 'add-readd',
        concept_id: 'paths',
        exercises: [
          {
            question: 'Re-added course exercise.',
            origin: 'source',
            source_refs: [ref('line-4')],
            exercise: SOURCE_EX_NAME,
          },
        ],
      },
      { op: 'practice.list' },
    ]);
    compare(expected, actual);
  });

  test.skipIf(!hasPython)('job and complete: generate, replace, variant, format failures, assess, help, ask, chapter_quiz and review match Python', async () => {
    const pristine = fixtureCourse(7);
    mkdirSync(join(pristine, 'answer_images'), { recursive: true });
    writeFileSync(join(pristine, 'answer_images', IMAGE), PNG);

    // Seed an old-format task without `parts` whose text numbers "(a) ... (b) ..." to test inferred parts on assess.
    const db = new Db(join(pristine, 'course.sqlite3'));
    db.run(
      "INSERT INTO documents (namespace, key, value) VALUES ('practice_tasks', 'legacy-parts:0', ?)",
      JSON.stringify({
        id: 'legacy-parts:0',
        concept_id: 'paths',
        question: 'Consider two paths:\n(a) Add their complex amplitudes.\n(b) Compute the squared magnitude.',
        origin: 'self_created',
        source_refs: [],
        status: 'pending',
        history: [],
        created_at: 1700000001,
      }),
    );
    db.close();

    const genReply =
      '```json\n' +
      JSON.stringify({
        questions: [
          {
            question: 'Equal-amplitude detection probability.',
            origin: 'source',
            source_refs: [ref('line-4')],
          },
          {
            question: 'Relative phase shift on a two-path interferometer.',
            origin: 'self_created',
            source_refs: [ref('line-2')],
            parts: [{ label: '(a)', text: 'Sum the two amplitudes.' }, { label: '(b)', text: 'Find when $P=0$.' }],
          },
        ],
      }) +
      '\n```';

    const replaceReply = JSON.stringify({
      questions: [
        {
          question: 'Harder two-path interference problem.',
          origin: 'self_created',
          source_refs: [ref('line-3')],
        },
      ],
    });

    const variantReply = JSON.stringify({
      questions: [
        {
          question: 'Variant: three equal paths reaching the detector.',
          origin: 'self_created',
          source_refs: [ref('line-4')],
        },
      ],
    });

    const quizReply = JSON.stringify({
      questions: [
        {
          question: 'Relate global phase invariance to two-path interference.',
          tests_concept_ids: ['paths', 'states', 'paths'],
          parts: [{ label: '(a)', text: 'Show global phase cancels.' }, { label: '(b)', text: 'Show relative phase stays.' }],
        },
        {
          question: 'Why does normalization hold under a global phase factor?',
          tests_concept_ids: ['states'],
        },
      ],
    });

    const reviewReply = JSON.stringify({
      note: '  Focused on paths and states.  ',
      questions: [
        {
          kind: 'apply',
          question: 'Combine amplitude addition with global phase invariance.',
          tests_concept_ids: ['paths', 'states'],
          parts: [
            { label: '(a)', text: 'Add path amplitudes.', concept_ids: ['paths'] },
            { label: '(b)', text: 'Multiply both by $e^{i\\theta}$.', concept_ids: ['states'] },
          ],
        },
        {
          kind: 'recall',
          question: 'Does a global phase change any probability?',
          tests_concept_ids: ['states'],
          options: [
            { text: 'No', explanation: 'Squared magnitude drops $e^{i\\theta}$.' },
            { text: 'Yes', explanation: 'Only relative phases matter.' },
          ],
          correct: 0,
        },
        // Malformed recall question (duplicate options) is dropped in non-strict review mode
        {
          kind: 'recall',
          question: 'Broken recall to drop.',
          tests_concept_ids: ['paths'],
          options: [
            { text: 'Dup', explanation: 'a' },
            { text: 'Dup', explanation: 'b' },
          ],
          correct: 0,
        },
      ],
    });

    const [expected, actual] = await bothAt(pristine, () => [
      // 1. Generate (fenced JSON, 2 questions, inferred `exercise` on source question)
      { op: 'practice.job', job: { id: 'j-gen', concept_id: 'paths', action: 'generate' } },
      // Replay returns same job
      { op: 'practice.job', job: { id: 'j-gen', concept_id: 'paths', action: 'generate' } },
      // Complete before turn exists -> {}
      { op: 'practice.complete', id: 'j-gen' },
      ...completeTurn('j-gen', 'paths', genReply),
      // Complete replay -> {}
      { op: 'practice.complete', id: 'j-gen' },

      // 2. Replace untouched self_created exercise (`j-gen:1`) with a note
      {
        op: 'practice.job',
        job: { id: 'j-rep', concept_id: 'paths', action: 'generate', replaces: ['j-gen:1'], note: 'Prefer conceptual questions' },
      },
      ...completeTurn('j-rep', 'paths', replaceReply),

      // 3. Variant of a source exercise (`j-gen:0`)
      { op: 'practice.job', job: { id: 'j-var', concept_id: 'paths', action: 'generate', variant_of: 'j-gen:0' } },
      ...completeTurn('j-var', 'paths', variantReply),

      // 4. Format failures (bad JSON & wrong shapes) — stored job's error text compared verbatim
      { op: 'practice.job', job: { id: 'j-bad-1', concept_id: 'paths', action: 'generate' } },
      ...completeTurn('j-bad-1', 'paths', 'not json at all'),
      { op: 'practice.job', job: { id: 'j-bad-2', concept_id: 'paths', action: 'generate' } },
      ...completeTurn('j-bad-2', 'paths', '{"questions": [1,]}'),
      { op: 'practice.job', job: { id: 'j-bad-3', concept_id: 'paths', action: 'generate' } },
      ...completeTurn('j-bad-3', 'paths', '{"questions": "\\q"}'),
      { op: 'practice.job', job: { id: 'j-bad-4', concept_id: 'paths', action: 'generate' } },
      ...completeTurn('j-bad-4', 'paths', '{"questions": "\\u123"}'),
      { op: 'practice.job', job: { id: 'j-bad-5', concept_id: 'paths', action: 'generate' } },
      ...completeTurn('j-bad-5', 'paths', '{"questions": "a\nb"}'),
      { op: 'practice.job', job: { id: 'j-bad-6', concept_id: 'paths', action: 'generate' } },
      ...completeTurn('j-bad-6', 'paths', '{"questions": []} trailing'),
      { op: 'practice.job', job: { id: 'j-bad-7', concept_id: 'paths', action: 'generate' } },
      ...completeTurn('j-bad-7', 'paths', '```json'),
      { op: 'practice.job', job: { id: 'j-bad-8', concept_id: 'paths', action: 'generate' } },
      ...completeTurn('j-bad-8', 'paths', '[1, 2, 3]'),
      { op: 'practice.job', job: { id: 'j-bad-9', concept_id: 'paths', action: 'generate' } },
      ...completeTurn('j-bad-9', 'paths', JSON.stringify({ questions: [] })),
      { op: 'practice.job', job: { id: 'j-bad-10', concept_id: 'paths', action: 'generate', variant_of: 'j-gen:0' } },
      ...completeTurn(
        'j-bad-10',
        'paths',
        JSON.stringify({ questions: [{ question: 'From source.', origin: 'source', source_refs: [ref('line-4')] }] }),
      ),

      // 5. Assess: outcome-only reply on a 1-part task (`j-rep:0`), then another outcome-only pass
      { op: 'practice.job', job: { id: 'j-a1', concept_id: 'paths', action: 'assess', task_id: 'j-rep:0', answer: 'First try' } },
      ...completeTurn('j-a1', 'paths', JSON.stringify({ feedback: 'Missing the phase factor.', outcome: 'needs_work' })),
      { op: 'practice.job', job: { id: 'j-a2', concept_id: 'paths', action: 'assess', task_id: 'j-rep:0', answer: 'With phase factor' } },
      ...completeTurn('j-a2', 'paths', JSON.stringify({ feedback: 'Spot on.', outcome: 'passed' })),

      // 6. Assess: every part not_attempted becomes an ask (no evidence recorded)
      { op: 'practice.job', job: { id: 'j-a-ask', concept_id: 'paths', action: 'assess', task_id: 'j-var:0', answer: 'What does relative phase mean?' } },
      ...completeTurn('j-a-ask', 'paths', JSON.stringify({ feedback: 'Relative phase is the difference between path phases.', parts: ['not_attempted'] })),

      // 7. Assess: answer given only in images (empty written text -> IMAGE_ANSWER)
      { op: 'practice.job', job: { id: 'j-a-img', concept_id: 'paths', action: 'assess', task_id: 'j-var:0', answer: '   ', images: [IMAGE] } },
      ...completeTurn('j-a-img', 'paths', JSON.stringify({ feedback: 'Nice handwritten derivation!', parts: ['correct'] })),

      // 8. Assess: inferred parts on legacy task without `parts`, assessed across 2 answers (carry-forward)
      { op: 'practice.job', job: { id: 'j-leg-1', concept_id: 'paths', action: 'assess', task_id: 'legacy-parts:0', answer: '(a) a1 + a2' } },
      ...completeTurn('j-leg-1', 'paths', JSON.stringify({ feedback: 'Part (a) is right; try part (b).', parts: ['correct', 'not_attempted'] })),
      { op: 'practice.job', job: { id: 'j-leg-2', concept_id: 'paths', action: 'assess', task_id: 'legacy-parts:0', answer: '(b) |a1+a2|^2' } },
      ...completeTurn('j-leg-2', 'paths', JSON.stringify({ feedback: 'Both parts are now correct!', parts: ['not_attempted', 'correct'] })),

      // 9. Wrong assess shape (wrong parts count)
      { op: 'practice.job', job: { id: 'j-a-bad', concept_id: 'paths', action: 'assess', task_id: 'legacy-parts:0', answer: 'x' } },
      ...completeTurn('j-a-bad', 'paths', JSON.stringify({ feedback: 'Only one status.', parts: ['correct'] })),

      // 10. Help actions: hint, steps, solution, and ask (with images)
      { op: 'practice.job', job: { id: 'j-hint', concept_id: 'paths', action: 'hint', task_id: 'j-gen:0' } },
      ...completeTurn('j-hint', 'paths', JSON.stringify({ feedback: 'Start by adding the two equal amplitudes.' })),
      { op: 'practice.job', job: { id: 'j-steps', concept_id: 'paths', action: 'steps', task_id: 'j-gen:0' } },
      ...completeTurn('j-steps', 'paths', JSON.stringify({ feedback: 'Step 1: sum. Step 2: take modulus squared.' })),
      { op: 'practice.job', job: { id: 'j-sol', concept_id: 'paths', action: 'solution', task_id: 'j-gen:0' } },
      ...completeTurn('j-sol', 'paths', JSON.stringify({ feedback: 'Full solution: $|a + a|^2 = 4|a|^2$.' })),
      { op: 'practice.job', job: { id: 'j-ask', concept_id: 'paths', action: 'ask', task_id: 'j-gen:0', question: 'Why square?', images: [IMAGE] } },
      ...completeTurn('j-ask', 'paths', JSON.stringify({ feedback: 'Born rule relates amplitude to probability.' })),

      // 11. Chapter quiz: quiz_sections + job + complete + retake quiz (varies earlier) + assess single-section quiz task (retest)
      { op: 'practice.quiz_sections', chapter_id: 'superposition' },
      { op: 'practice.quiz_sections', chapter_id: 'measurement' },
      { op: 'practice.quiz_sections', chapter_id: 'no-such-chapter' },
      { op: 'practice.job', job: { id: 'j-quiz', concept_id: 'states', action: 'generate', purpose: 'chapter_quiz', chapter_id: 'superposition' } },
      // Replay quiz job keeps same earlier list
      { op: 'practice.job', job: { id: 'j-quiz', concept_id: 'states', action: 'generate', purpose: 'chapter_quiz', chapter_id: 'superposition' } },
      ...completeTurn('j-quiz', 'states', quizReply),
      // Second chapter quiz varies earlier exercises because asked count increased
      { op: 'practice.job', job: { id: 'j-quiz-2', concept_id: 'states', action: 'generate', purpose: 'chapter_quiz', chapter_id: 'superposition' } },
      // Bad chapter quiz format: only 1 question, and unstudied section
      { op: 'practice.job', job: { id: 'j-quiz-bad1', concept_id: 'states', action: 'generate', purpose: 'chapter_quiz', chapter_id: 'superposition' } },
      ...completeTurn('j-quiz-bad1', 'states', JSON.stringify({ questions: [{ question: 'Only one', tests_concept_ids: ['paths'] }] })),
      { op: 'practice.job', job: { id: 'j-quiz-bad2', concept_id: 'states', action: 'generate', purpose: 'chapter_quiz', chapter_id: 'superposition' } },
      ...completeTurn(
        'j-quiz-bad2',
        'states',
        JSON.stringify({
          questions: [
            { question: 'Q1', tests_concept_ids: ['outcomes'] },
            { question: 'Q2', tests_concept_ids: ['states'] },
          ],
        }),
      ),
      // Assess the last task of the quiz (single-section `states` question)
      { op: 'practice.job', job: { id: 'j-quiz-ans', concept_id: 'states', action: 'assess', task_id: 'j-quiz:4', answer: '|e^{it} v|^2 = |v|^2' } },
      ...completeTurn('j-quiz-ans', 'states', JSON.stringify({ feedback: 'Correct!', parts: ['correct'] })),

      // 12. Review purpose: create set + job + complete + assess apply task (retest) + format errors
      { op: 'review.create', id: 'rev-1', kind: 'for_me' },
      { op: 'practice.job', job: { id: 'j-rev', concept_id: 'paths', action: 'generate', purpose: 'review', set_id: 'rev-1' } },
      ...completeTurn('j-rev', 'paths', reviewReply),
      { op: 'practice.job', job: { id: 'j-rev-bad-note', concept_id: 'paths', action: 'generate', purpose: 'review', set_id: 'rev-1' } },
      ...completeTurn(
        'j-rev-bad-note',
        'paths',
        JSON.stringify({
          note: 'n'.repeat(601),
          questions: [{ kind: 'apply', question: 'Q', tests_concept_ids: ['paths'] }],
        }),
      ),
      { op: 'practice.job', job: { id: 'j-rev-ans', concept_id: 'paths', action: 'assess', task_id: 'j-rev:0', answer: 'a1+a2 and phase cancels' } },
      ...completeTurn('j-rev-ans', 'paths', JSON.stringify({ feedback: 'Both parts right.', parts: ['correct', 'correct'] })),

      // 12b. Assess partly_correct -> records feedback help -> later pass becomes hinted
      { op: 'practice.job', job: { id: 'j-hinted-1', concept_id: 'paths', action: 'assess', task_id: 'j-rev:0', answer: 'partly right' } },
      // Create a fresh self_created 2-part task to test partly_correct -> feedback help -> hinted pass
      {
        op: 'practice.add',
        id: 'fb-help',
        concept_id: 'paths',
        exercises: [{ question: 'Two-part interference.', origin: 'self_created', parts: ['Part 1', 'Part 2'] }],
      },
      { op: 'practice.job', job: { id: 'j-fb1', concept_id: 'paths', action: 'assess', task_id: 'fb-help:0', answer: 'Part 1 rough' } },
      ...completeTurn('j-fb1', 'paths', JSON.stringify({ feedback: 'Close on part 1, fix the sign.', parts: ['partly_correct', 'not_attempted'] })),
      { op: 'practice.job', job: { id: 'j-fb2', concept_id: 'paths', action: 'assess', task_id: 'fb-help:0', answer: 'Both fixed' } },
      ...completeTurn('j-fb2', 'paths', JSON.stringify({ feedback: 'Both correct now.', parts: ['correct', 'correct'] })),

      // 13. Job validation errors
      { op: 'practice.job', job: 'not-obj' },
      { op: 'practice.job', job: { id: 'e1', concept_id: 'paths', action: 'bogus' } },
      { op: 'practice.job', job: { id: 'e2', concept_id: 'paths', action: 'hint' } },
      { op: 'practice.job', job: { id: 'e3', concept_id: 'paths', action: 'generate', images: [IMAGE] } },
      { op: 'practice.job', job: { id: 'e4', concept_id: 'paths', action: 'assess', task_id: 'j-gen:0', answer: '   ' } },
      { op: 'practice.job', job: { id: 'e5', concept_id: 'paths', action: 'ask', task_id: 'j-gen:0' } },
      { op: 'practice.job', job: { id: 'e6', concept_id: 'paths', action: 'hint', task_id: 'j-gen:0', purpose: 'review' } },
      { op: 'practice.job', job: { id: 'e7', concept_id: 'paths', action: 'generate', purpose: 'review', note: 'hi' } },
      { op: 'practice.job', job: { id: 'e8', concept_id: 'paths', action: 'generate', note: 'a'.repeat(1001) } },
      { op: 'practice.job', job: { id: 'e9', concept_id: 'paths', action: 'generate', replaces: ['j-gen:0'], variant_of: 'j-gen:0' } },
      { op: 'practice.job', job: { id: 'e10', concept_id: 'paths', action: 'generate', replaces: ['j-gen:0', 'j-gen:0'] } },
      { op: 'practice.job', job: { id: 'e11', concept_id: 'paths', action: 'generate', replaces: ['j-gen:0'] } }, // source, not replaceable
      { op: 'practice.job', job: { id: 'e12', concept_id: 'paths', action: 'generate', variant_of: REVIEW_RECALL } },
      { op: 'practice.job', job: { id: 'e13', concept_id: 'paths', action: 'generate', purpose: 'chapter_quiz', chapter_id: 'superposition' } }, // not last section
      { op: 'practice.job', job: { id: 'e14', concept_id: 'paths', action: 'generate', purpose: 'review', set_id: 'no-set' } },
      { op: 'practice.job', job: { id: 'e15', concept_id: 'paths', action: 'hint', task_id: 'no-task' } },

      // Inspect resulting state
      { op: 'review.sets' },
      { op: 'evidence.view', concept_id: 'paths' },
      { op: 'evidence.view', concept_id: 'states' },
      { op: 'practice.list' },
    ]);
    compare(expected, actual);
  }, 60000); // Replaying the full sequence in Python can exceed Bun's five-second default on CI.

  test.skipIf(!hasPython)('defer, skip (with preference suggestion), withdraw and list match Python', async () => {
    const [expected, actual] = await bothAt(fixtureCourse(7), () => [
      // Add three section exercises to test defer, skip (twice with same reason -> suggest), and withdraw
      {
        op: 'practice.add',
        id: 'ds-1',
        concept_id: 'paths',
        exercises: [
          { question: 'Exercise A', origin: 'self_created' },
          { question: 'Exercise B', origin: 'self_created' },
          { question: 'Exercise C', origin: 'self_created' },
        ],
      },
      // practice.defer
      { op: 'practice.defer', id: 'ds-1:0' },
      { op: 'practice.defer', id: 'no-such-task' },
      // practice.skip: without reason, invalid reason, review task refused, unknown task
      { op: 'practice.skip', id: 'ds-1:0' },
      { op: 'practice.skip', id: 'ds-1:0', reason: 'not_a_reason' },
      { op: 'practice.skip', id: REVIEW_RECALL, reason: 'too_easy' },
      { op: 'practice.skip', id: 'no-such-task' },
      // Skipping two exercises with the same reason suggests a preference on the second
      { op: 'practice.skip', id: 'ds-1:1', reason: 'too_easy' },
      { op: 'practice.skip', id: 'ds-1:2', reason: 'too_easy' },
      // Re-skipping without reason clears skip_reason
      { op: 'practice.skip', id: 'ds-1:1' },
      // practice.withdraw: assess, ask, generate with note (each deletes its interaction)
      { op: 'practice.job', job: { id: 'w-assess', concept_id: 'paths', action: 'assess', task_id: 'ds-1:0', answer: 'Sent too soon' } },
      { op: 'practice.withdraw', id: 'w-assess' },
      // Replay withdraw returns same job
      { op: 'practice.withdraw', id: 'w-assess' },
      { op: 'interaction.read', id: 'practice-answer:w-assess' },
      { op: 'practice.job', job: { id: 'w-ask', concept_id: 'paths', action: 'ask', task_id: 'ds-1:0', question: 'Never mind' } },
      { op: 'practice.withdraw', id: 'w-ask' },
      { op: 'interaction.read', id: 'practice-question:w-ask' },
      { op: 'practice.job', job: { id: 'w-gen', concept_id: 'paths', action: 'generate', note: 'Cancel note' } },
      { op: 'practice.withdraw', id: 'w-gen' },
      { op: 'interaction.read', id: 'practice-request:w-gen' },
      // Withdraw errors: unknown job, already completed turn (even before practice.complete), already processed job
      { op: 'practice.withdraw', id: 'no-such-job' },
      { op: 'practice.job', job: { id: 'w-done', concept_id: 'paths', action: 'hint', task_id: 'ds-1:0' } },
      { op: 'stream.start', id: 'w-done', concept_id: 'paths', prompt: 'p', channel: 'practice', record_user: false },
      {
        op: 'stream.events',
        id: 'w-done',
        attempt: 1,
        events: [
          { kind: 'delta', sequence: 1, text: '{"feedback":"Here is a hint."}' },
          { kind: 'final', sequence: 2, text: '{"feedback":"Here is a hint."}' },
          { kind: 'complete', sequence: 3 },
        ],
      },
      { op: 'practice.withdraw', id: 'w-done' }, // already_answered (turn completed)
      { op: 'practice.complete', id: 'w-done' },
      { op: 'practice.withdraw', id: 'w-done' }, // already_answered (job processed)
      { op: 'evidence.unresolved' },
      { op: 'memory.view' },
      { op: 'practice.list' },
    ]);
    compare(expected, actual);
  });

  test.skipIf(!hasPython)('practice.list matches Python on fixture formats 1 to 7', async () => {
    // Review set ids migrated from format 5 use local calendar days (datetime.fromtimestamp): match Bun's TZ.
    const prevTz = process.env.TZ;
    process.env.TZ = Intl.DateTimeFormat().resolvedOptions().timeZone;
    try {
      for (let format = 1; format <= 7; format++) {
        const [expected, actual] = await bothAt(fixtureCourse(format), () => [{ op: 'practice.list' }]);
        compare(expected, actual);
      }
    } finally {
      if (prevTz === undefined) delete process.env.TZ;
      else process.env.TZ = prevTz;
    }
  }, 60000);

  test.skipIf(!hasPython)('inferParts matches Python practice.infer_parts on edge cases', () => {
    const samples = [
      'Compute f(1) and f(2).',
      '(a) First part. (b) Second part.',
      'Intro:（1）求振幅（2）求概率',
      '1. First line\n  2. Second line\n3、Third line\twith tab',
      'Text\r(a) after cr\n(b) second',
      '(1) Only one part.',
      '(a) First. (c) Skipped b.',
      '(1) \n(2) Nonempty',
      '(a) ' + 'x'.repeat(250) + ' (b) ' + '😀'.repeat(205),
    ];
    const run = spawnSync(
      PYTHON,
      ['-c', 'import json, sys; from throughline import practice; print(json.dumps([practice.infer_parts(s) for s in json.loads(sys.argv[1])]))', JSON.stringify(samples)],
      { cwd: REPO, encoding: 'utf8' },
    );
    expect(run.status).toBe(0);
    const expected = JSON.parse(run.stdout) as unknown[];
    const actual: unknown[] = samples.map((s) => inferParts(s));
    expect(actual).toEqual(expected);
  });
});
