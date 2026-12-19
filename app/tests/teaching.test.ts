// The teaching, streaming and lessons operations compared with the Python app's: the same requests run through both
// apps from the same fixture course, results identical apart from times.
import { describe, expect, test } from 'bun:test';
import { fixtureCourse } from './fixtures';
import { bothAt, hasPython } from './ops';

const TIMES = /"(created_at|updated_at|started_at|revealed_at|answered_at|first_delta_s|first_200_chars_s|full_s|save_s|used_at)":[0-9.e+-]+/g;
const normalise = (value: unknown) => JSON.parse(JSON.stringify(value).replace(TIMES, '"$1":0'));

function compare(expected: unknown[], actual: unknown[]) {
  expect(actual.length).toBe(expected.length);
  for (let i = 0; i < expected.length; i++) {
    const [e, a] = [normalise(expected[i]), normalise(actual[i])];
    expect([i, a]).toEqual([i, e]);
    expect([i, JSON.stringify(a)]).toEqual([i, JSON.stringify(e)]);
  }
}

describe('teaching, streaming and lessons operations', () => {
  test.skipIf(!hasPython)('the chat-era side questions, interactions and pending explanations match Python', async () => {
    const [expected, actual] = await bothAt(fixtureCourse(7), () => {
      return [
        { op: 'session.resume' },
        { op: 'deferred.list' },
        { op: 'interaction.record', id: 'q1', role: 'user', text: 'Why a global phase?' },
        { op: 'interaction.record', id: 'q1', role: 'user', text: 'Different' },
        { op: 'interaction.record', id: 'q1', role: 'user', text: 'Why a global phase?' },
        { op: 'interaction.record', id: 'a1', role: 'assistant', text: 'Short answer.' },
        { op: 'interaction.read', id: 'q1' },
        { op: 'interaction.read', id: 'nope' },
        { op: 'sidequestion.open', id: 's1', interaction_id: 'a1', category: 'local', depth: 'short', rationale: 'r', strategy: 's' },
        { op: 'sidequestion.open', id: 's1', interaction_id: 'q1', category: 'nope', depth: 'short', rationale: 'r', strategy: 's' },
        { op: 'sidequestion.open', id: 's1', interaction_id: 'q1', category: 'repeated', depth: 'short', rationale: 'r', strategy: 'other' },
        { op: 'sidequestion.open', id: 's1', interaction_id: 'q1', category: 'future', depth: 'short', rationale: 'r', strategy: 's', target_concept_id: 'nope' },
        { op: 'sidequestion.open', id: 's1', interaction_id: 'q1', category: 'local', depth: 'long', rationale: 'r', strategy: 's' },
        { op: 'sidequestion.open', id: 's1', interaction_id: 'q1', category: 'local', depth: 'long', rationale: 'r', strategy: 's' },
        { op: 'sidequestion.open', id: 's1', interaction_id: 'q1', category: 'local', depth: 'short', rationale: 'r', strategy: 's' },
        { op: 'sidequestion.open', id: 's2', interaction_id: 'q1', category: 'local', depth: 'long', rationale: 'r', strategy: 's' },
        { op: 'session.resume' },
        { op: 'mainline.enter', request_id: 'm1', concept_id: 'states', goal: 'g', next_step: 'n' },
        { op: 'sidequestion.answer', id: 's1', answer_interaction_id: 'q1' },
        { op: 'sidequestion.answer', id: 's1', answer_interaction_id: 'a1' },
        { op: 'sidequestion.answer', id: 's1', answer_interaction_id: 'a1' },
        { op: 'sidequestion.continue', id: 's1' },
        { op: 'sidequestion.continue', id: 's1' },
        { op: 'sidequestion.continue', id: 'nope' },
        { op: 'interaction.record', id: 'q2', role: 'user', text: 'Later topic?' },
        { op: 'interaction.record', id: 'a2', role: 'assistant', text: 'Later.' },
        { op: 'sidequestion.open', id: 's3', interaction_id: 'q2', category: 'future', depth: 'short', rationale: 'r', strategy: 's', target_concept_id: 'measurement' },
        { op: 'sidequestion.answer', id: 's3', answer_interaction_id: 'a2' },
        { op: 'deferred.list' },
        { op: 'deferred.create', id: 'd2', interaction_id: 'q2', provisional_answer_interaction_id: 'a2', target_concept_id: 'measurement' },
        { op: 'deferred.create', id: 'd2', interaction_id: 'q2', provisional_answer_interaction_id: 'a2', target_concept_id: 'measurement' },
        { op: 'deferred.create', id: 'd2', interaction_id: 'q1', provisional_answer_interaction_id: 'a2', target_concept_id: 'measurement' },
        { op: 'deferred.create', id: 'd3', interaction_id: 'q2', provisional_answer_interaction_id: 'a1', target_concept_id: 'measurement' },
        { op: 'interaction.record', id: 'a3', role: 'assistant', text: 'Full.' },
        { op: 'deferred.resolve', id: 'd2', answer_interaction_id: 'a1' },
        { op: 'deferred.resolve', id: 'd2', answer_interaction_id: 'a3' },
        { op: 'deferred.resolve', id: 'd2', answer_interaction_id: 'a3' },
        { op: 'deferred.resolve', id: 'nope', answer_interaction_id: 'a3' },
        { op: 'mainline.enter', request_id: 'm2', concept_id: 'measurement', goal: 'g', next_step: 'n' },
        { op: 'session.resume', recent_limit: 3 },
      ];
    });
    compare(expected, actual);
  });

  test.skipIf(!hasPython)('streams: start, events, pause, resume, summaries and list match Python', async () => {
    const [expected, actual] = await bothAt(fixtureCourse(7), () => [
      { op: 'stream.summaries' },
      { op: 'stream.summaries', brief: true },
      { op: 'stream.start', id: 't1', concept_id: 'states', prompt: 'Teach it', channel: 'practice', record_user: false },
      { op: 'stream.start', id: 't1', concept_id: 'states', prompt: 'Other', channel: 'practice', record_user: false },
      { op: 'stream.start', id: 't2', concept_id: 'states', prompt: 'x', channel: 'nope' },
      { op: 'stream.events', id: 't1', attempt: 1, events: [{ kind: 'delta', sequence: 1, text: 'Hel' }, { kind: 'delta', sequence: 2, text: 'lo' }] },
      { op: 'stream.event', id: 't1', attempt: 1, kind: 'delta', sequence: 4, text: 'gap' },
      { op: 'stream.pause', id: 't1' },
      { op: 'stream.resume', id: 't1', request_id: 'r1' },
      { op: 'stream.resume', id: 't1', request_id: 'r1' },
      { op: 'stream.resume', id: 't1', request_id: 'r2' },
      { op: 'stream.events', id: 't1', attempt: 2, events: [{ kind: 'delta', sequence: 1, text: 'Hi' }, { kind: 'final', sequence: 2, text: 'Hi' }, { kind: 'complete', sequence: 3 }] },
      { op: 'stream.events', id: 't1', attempt: 1, events: [{ kind: 'delta', sequence: 3, text: 'late' }] },
      { op: 'stream.resume', id: 't1', request_id: 'r3' },
      { op: 'stream.read', id: 't1' },
      { op: 'stream.read', id: 'nope' },
      { op: 'stream.start', id: 't3', concept_id: 'states', prompt: 'Left running', channel: 'mainline' },
      { op: 'stream.recover' },
      { op: 'stream.resume', id: 't3', request_id: 'r4', language: 'zh-CN' },
      { op: 'stream.resume', id: 't3', request_id: 'r5' },
      { op: 'stream.summaries' },
      { op: 'stream.summaries', brief: true },
      { op: 'stream.list' },
    ]);
    compare(expected, actual);
  });

  test.skipIf(!hasPython)('lessons are read alike on every fixture format', async () => {
    for (let format = 1; format <= 7; format++) {
      const [expected, actual] = await bothAt(fixtureCourse(format), () => [{ op: 'lesson.list' }, { op: 'stream.summaries', brief: true }, { op: 'deferred.list' }, { op: 'session.resume' }]);
      compare(expected, actual);
    }
  }, 60000);
});
