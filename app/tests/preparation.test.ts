// Background preparation operations compared with the Python app's.
import { describe, expect, test } from 'bun:test';
import { fixtureCourse } from './fixtures';
import { bothAt, hasPython } from './ops';

const TIMES = /"(created_at|updated_at|started_at|used_at|first_delta_s|first_200_chars_s|full_s|save_s)":[0-9.e+-]+/g;
const normalise = (value: unknown) => JSON.parse(JSON.stringify(value).replace(TIMES, '"$1":0'));

function compare(expected: unknown[], actual: unknown[]) {
  expect(actual.length).toBe(expected.length);
  for (let i = 0; i < expected.length; i++) {
    const [e, a] = [normalise(expected[i]), normalise(actual[i])];
    expect([i, a]).toEqual([i, e]);
    expect([i, JSON.stringify(a)]).toEqual([i, JSON.stringify(e)]);
  }
}

const done = (id: string, text: string) => ({
  op: 'stream.events',
  id,
  attempt: 1,
  events: [{ kind: 'delta', sequence: 1, text }, { kind: 'final', sequence: 2, text }, { kind: 'complete', sequence: 3 }],
});

describe('preparation', () => {
  test.skipIf(!hasPython)('enqueue, use, reconcile, recover and view match Python', async () => {
    const [expected, actual] = await bothAt(fixtureCourse(7), () => [
      { op: 'preparation.view' },
      { op: 'preparation.view', brief: true, concept_id: 'outcomes' },
      { op: 'preparation.enqueue', id: 'p1' },
      // A lesson starts in the current section, so the next one can be prepared.
      { op: 'stream.start', id: 'lesson-1', concept_id: 'states', prompt: 'Teach' },
      done('lesson-1', 'Lesson.'),
      { op: 'preparation.enqueue', id: 'p1' },
      { op: 'preparation.enqueue', id: 'p1' },
      { op: 'preparation.enqueue', id: 'p2' },
      { op: 'preparation.recover' },
      { op: 'preparation.enqueue', id: 'p3' },
      { op: 'stream.start', id: 'p3', concept_id: 'measurement', prompt: 'Prepare', channel: 'preparation', record_user: false },
      done('p3', 'Prepared material.'),
      { op: 'preparation.reconcile', brief: true },
      { op: 'preparation.view', concept_id: 'measurement' },
      { op: 'preparation.use', id: 'p3', turn_id: 'lesson-1' },
      { op: 'preparation.use', id: 'p3', turn_id: 'other' },
      { op: 'preparation.use', id: 'nope', turn_id: 'x' },
      { op: 'preferences.save', language: 'zh-CN' },
      { op: 'preparation.reconcile' },
      { op: 'preparation.view' },
    ]);
    compare(expected, actual);
  });

  test.skipIf(!hasPython)('preparation is read alike on every fixture format', async () => {
    for (let format = 1; format <= 7; format++) {
      const [expected, actual] = await bothAt(fixtureCourse(format), () => [{ op: 'preparation.view', brief: true }, { op: 'preparation.view' }]);
      compare(expected, actual);
    }
  }, 60000);
});
