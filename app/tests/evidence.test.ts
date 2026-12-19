// Evidence operations compared with the Python app's.
import { describe, expect, test } from 'bun:test';
import { fixtureCourse } from './fixtures';
import { bothAt, hasPython } from './ops';

const TIMES = /"(created_at|updated_at|assessed_at)":[0-9.e+-]+/g;
const normalise = (value: unknown) => JSON.parse(JSON.stringify(value).replace(TIMES, '"$1":0'));

function compare(expected: unknown[], actual: unknown[]) {
  expect(actual.length).toBe(expected.length);
  for (let i = 0; i < expected.length; i++) {
    const [e, a] = [normalise(expected[i]), normalise(actual[i])];
    expect([i, a]).toEqual([i, e]);
    expect([i, JSON.stringify(a)]).toEqual([i, JSON.stringify(e)]);
  }
}

const say = (id: string, role: string, concept = 'states') => ({ op: 'interaction.record', id, role, text: id, concept_id: concept });

describe('evidence', () => {
  test.skipIf(!hasPython)('record, assess, defer, review, resolve, unresolved and view match Python', async () => {
    const [expected, actual] = await bothAt(fixtureCourse(7), () => [
      { op: 'evidence.view', concept_id: 'states' },
      { op: 'evidence.view', concept_id: 'nope' },
      say('t1', 'assistant'),
      { op: 'evidence.record', id: 'e1', concept_id: 'states', kind: 'taught', interaction_id: 't1' },
      { op: 'evidence.record', id: 'e1', concept_id: 'states', kind: 'taught', interaction_id: 't1' },
      { op: 'evidence.record', id: 'e1', concept_id: 'states', kind: 'self_report', interaction_id: 't1' },
      { op: 'evidence.record', id: 'e2', concept_id: 'states', kind: 'weird', interaction_id: 't1' },
      say('h1', 'assistant'),
      { op: 'evidence.record', id: 'e3', concept_id: 'states', kind: 'hint', interaction_id: 'h1', session_id: 's1', exercise_id: 'x1' },
      { op: 'evidence.record', id: 'e3', concept_id: 'states', kind: 'hint', interaction_id: 'h1', session_id: 's1', exercise_id: 'x1', level: 'hint' },
      say('a1', 'user'),
      say('f1', 'assistant'),
      { op: 'evidence.assess', id: 'v1', concept_id: 'states', session_id: 's1', exercise_id: 'x1', answer_id: 'a1', assessment_id: 'f1', outcome: 'maybe' },
      { op: 'evidence.assess', id: 'v1', concept_id: 'states', session_id: 's1', exercise_id: 'x1', answer_id: 'a1', assessment_id: 'f1', outcome: 'passed', parts: ['correct', 'not_yet'] },
      { op: 'evidence.assess', id: 'v1', concept_id: 'states', session_id: 's1', exercise_id: 'x1', answer_id: 'f1', assessment_id: 'a1', outcome: 'passed' },
      { op: 'evidence.assess', id: 'v1', concept_id: 'states', session_id: 's1', exercise_id: 'x1', answer_id: 'a1', assessment_id: 'f1', outcome: 'passed', parts: ['correct'] },
      { op: 'evidence.assess', id: 'v1', concept_id: 'states', session_id: 's1', exercise_id: 'x1', answer_id: 'a1', assessment_id: 'f1', outcome: 'passed', parts: ['correct'] },
      { op: 'evidence.assess', id: 'v9', concept_id: 'states', session_id: 's1', exercise_id: 'x1', answer_id: 'a1', assessment_id: 'f1', outcome: 'passed' },
      say('h2', 'assistant'),
      { op: 'evidence.record', id: 'e4', concept_id: 'states', kind: 'demonstrated', interaction_id: 'h2', session_id: 's1', exercise_id: 'x1' },
      say('a2', 'user'),
      say('f2', 'assistant'),
      { op: 'evidence.assess', id: 'v2', concept_id: 'states', session_id: 's2', exercise_id: 'x2', answer_id: 'a2', assessment_id: 'f2', outcome: 'passed' },
      say('a3', 'user'),
      say('f3', 'assistant'),
      { op: 'evidence.assess', id: 'v3', concept_id: 'states', session_id: 's3', exercise_id: 'x3', answer_id: 'a3', assessment_id: 'f3', outcome: 'passed', retest_of: 'v1' },
      { op: 'evidence.assess', id: 'v3', concept_id: 'states', session_id: 's3', exercise_id: 'x3', answer_id: 'a3', assessment_id: 'f3', outcome: 'passed', retest_of: 'v2' },
      { op: 'evidence.defer', id: 'd1', concept_id: 'states', reason: 'later' },
      { op: 'evidence.defer', id: 'd1', concept_id: 'states', reason: 'later', target_concept_id: 'measurement' },
      { op: 'evidence.defer', id: 'd2', concept_id: 'states', reason: 'recap', section_id: 'states' },
      { op: 'evidence.review', concept_id: 'measurement' },
      { op: 'evidence.review', concept_id: 'states', recap: true, section_id: 'states' },
      { op: 'evidence.unresolved' },
      { op: 'evidence.resolve', id: 'z1', deferred_id: 'd1', interaction_id: 'f3' },
      say('ok', 'user', 'measurement'),
      { op: 'evidence.resolve', id: 'z1', deferred_id: 'd1', interaction_id: 'ok' },
      { op: 'evidence.resolve', id: 'z2', deferred_id: 'nope', interaction_id: 'ok' },
      { op: 'evidence.unresolved' },
      { op: 'evidence.view', concept_id: 'states' },
    ]);
    compare(expected, actual);
  });

  test.skipIf(!hasPython)('evidence is read alike on every fixture format', async () => {
    for (let format = 1; format <= 7; format++) {
      const [expected, actual] = await bothAt(fixtureCourse(format), () =>
        ['paths', 'states', 'superposition', 'measurement', 'outcomes'].map((c) => ({ op: 'evidence.view', concept_id: c })).concat([{ op: 'evidence.unresolved' } as never]),
      );
      compare(expected, actual);
    }
  }, 60000);
});
