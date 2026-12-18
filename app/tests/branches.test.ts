// In-app side questions (branch.*) compared with the Python app's, and the snapshot a side question's turn freezes.
import { describe, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fixtureCourse } from './fixtures';
import { bothAt, hasPython } from './ops';

const TIMES = /"(created_at|updated_at|started_at|revealed_at|first_delta_s|first_200_chars_s|full_s|save_s)":[0-9.e+-]+/g;
const normalise = (value: unknown) => JSON.parse(JSON.stringify(value).replace(TIMES, '"$1":0'));

function compare(expected: unknown[], actual: unknown[]) {
  expect(actual.length).toBe(expected.length);
  for (let i = 0; i < expected.length; i++) {
    const [e, a] = [normalise(expected[i]), normalise(actual[i])];
    expect([i, a]).toEqual([i, e]);
    expect([i, JSON.stringify(a)]).toEqual([i, JSON.stringify(e)]);
  }
}

const MAIN = 'd9e97976-f24c-4ce6-96b8-656a9817fb54'; // the fixture's lesson at the position (states)
const TASK = 'practice-272d73e8-40f3-4b16-bef7-fbc210e85210:0';
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const IMAGE = createHash('sha256').update(PNG).digest('hex') + '.png';

/** A side question's answer turn, streamed to completion with the given reply. */
const answered = (id: string, concept: string, prompt: string, reply: string) => [
  { op: 'stream.start', id, concept_id: concept, prompt, channel: 'sidequestion' },
  { op: 'stream.events', id, attempt: 1, events: [{ kind: 'delta', sequence: 1, text: reply }, { kind: 'final', sequence: 2, text: reply }, { kind: 'complete', sequence: 3 }] },
];

describe('side questions', () => {
  test.skipIf(!hasPython)('branch operations and the side-question turn snapshot match Python', async () => {
    const pristine = fixtureCourse(7);
    mkdirSync(join(pristine, 'answer_images'), { recursive: true });
    writeFileSync(join(pristine, 'answer_images', IMAGE), PNG);
    const [expected, actual] = await bothAt(pristine, () => [
      { op: 'branch.list' },
      { op: 'branch.begin', id: 'b1', question: 'Why?', selection: 'a passage', selected_turn_id: MAIN, main_turn_id: MAIN, anchor: { concept_id: 'states' } },
      { op: 'branch.begin', id: 'b1', question: 'Why?', selection: 'a passage', selected_turn_id: MAIN, main_turn_id: MAIN, anchor: { concept_id: 'states' } },
      { op: 'branch.begin', id: 'b1', question: 'Other', selection: 'a passage', selected_turn_id: MAIN },
      { op: 'branch.begin', id: 'b2', question: 'q', main_turn_id: 'old' },
      { op: 'branch.begin', id: 'b2', question: 'q', selected_turn_id: 'nope' },
      { op: 'branch.begin', id: 'b2', question: 'q', selected_task_id: 'nope' },
      { op: 'branch.begin', id: 'b2', question: 'q', anchor: [] },
      { op: 'branch.begin', id: 'b2', question: 'q', images: ['nope.png'] },
      { op: 'branch.begin', id: 'b2', question: 'About this exercise', selected_task_id: TASK, images: [IMAGE] },
      { op: 'branch.decide', id: 'b1', decision: { depth: 'short' } },
      ...answered('branch:b1', 'states', 'Why?', 'Because. <teaching-decision>{}</teaching-decision>'),
      { op: 'stream.read', id: 'branch:b1' },
      { op: 'branch.decide', id: 'b1', decision: [] },
      { op: 'branch.decide', id: 'b1', decision: { depth: 'short', category: 'local', rationale: 'r', suggest_supplement: true } },
      { op: 'branch.decide', id: 'b1', decision: { depth: 'long', category: 'prerequisite', rationale: 'r', suggest_supplement: true, supplement_goal: 'basics' } },
      { op: 'branch.decide', id: 'b1', decision: { depth: 'short', category: 'local', rationale: 'r', suggest_supplement: false } },
      { op: 'branch.reply', id: 'b1', reply_id: 'r1', question: 'More?' },
      { op: 'branch.choose', id: 'b1', choice: 'maybe' },
      { op: 'branch.choose', id: 'b1', choice: 'accept' },
      { op: 'branch.choose', id: 'b1', choice: 'decline' },
      { op: 'branch.choose', id: 'b1', choice: 'accept' },
      ...answered('supplement:b1', 'states', 'Please teach the supplement: basics', 'The basics.'),
      { op: 'branch.reply', id: 'b1', reply_id: 'r1', question: 'More?', selection: 'x' },
      { op: 'branch.reply', id: 'b1', reply_id: 'r1', question: 'More?', selection: 'x' },
      { op: 'branch.reply', id: 'b1', reply_id: 'r1', question: 'Changed', selection: 'x' },
      { op: 'branch.reply', id: 'b1', reply_id: 'r2', question: 'Too soon' },
      { op: 'branch.reply', id: 'b1', reply_id: 'r3', question: 'q', selection: 5 },
      ...answered('reply:b1:r1', 'states', 'More?', 'More.'),
      { op: 'stream.read', id: 'reply:b1:r1' },
      { op: 'branch.return', id: 'b1' },
      ...answered('branch:b2', 'states', 'About this exercise', 'Later. <teaching-decision>{}</teaching-decision>'),
      { op: 'branch.decide', id: 'b2', decision: { depth: 'short', category: 'future', rationale: 'r', suggest_supplement: false, target_concept_id: 'measurement' } },
      { op: 'branch.begin', id: 'b3', question: 'q3' },
      ...answered('branch:b3', 'states', 'q3', 'x'),
      { op: 'branch.decide', id: 'b3', decision: { depth: 'short', category: 'future', rationale: 'r', suggest_supplement: false, target_concept_id: 'nowhere' } },
      { op: 'branch.choose', id: 'b3', choice: 'accept' },
      { op: 'branch.read', id: 'b2' },
      { op: 'branch.read', id: 'nope' },
      { op: 'deferred.list' },
      { op: 'branch.list' },
      { op: 'session.resume' },
    ]);
    compare(expected, actual);
  });

  test.skipIf(!hasPython)('branches are read alike on every fixture format', async () => {
    for (let format = 1; format <= 7; format++) {
      const [expected, actual] = await bothAt(fixtureCourse(format), () => [{ op: 'branch.list' }]);
      compare(expected, actual);
    }
  }, 60000);
});
