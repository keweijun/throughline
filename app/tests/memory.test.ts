import { describe, expect, test } from 'bun:test';
import { fixtureCourse } from './fixtures';
import { bothAt, hasPython, runPython } from './ops';

/** Timestamps differ between the Python and port runs. */
function normalise(value: unknown): unknown {
  return JSON.parse(JSON.stringify(value).replace(/"(created_at|updated_at|answered_at|started_at|revealed_at)":[0-9.e+-]+/g, '"$1":0'));
}

function compareOutcomes(expected: unknown[], actual: unknown[]) {
  expect(actual.length).toBe(expected.length);
  for (let i = 0; i < expected.length; i++) {
    const a = normalise(actual[i]);
    const e = normalise(expected[i]);
    expect([i, a]).toEqual([i, e]);
    expect([i, JSON.stringify(a)]).toEqual([i, JSON.stringify(e)]);
  }
}

describe('memory operations', () => {
  test.skipIf(!hasPython)('note, save, confirm, delete, view and prompt match Python', async () => {
    const pristine = fixtureCourse(7);
    const [status] = runPython(pristine, [{ op: 'course.status' }]) as { ok: { position: { concept_id: string } } }[];
    const concept = status.ok.position.concept_id;

    const requests = () => [
      { op: 'memory.view' },
      { op: 'memory.prompt' },
      // Record interactions to cite
      { op: 'interaction.record', id: 'ix-1', role: 'user', text: 'Prefer concrete examples first', concept_id: concept },
      { op: 'interaction.record', id: 'ix-2', role: 'assistant', text: 'Sure, concrete examples first', concept_id: concept },
      { op: 'interaction.record', id: 'ix-3', role: 'user', text: 'Mixed up phase and amplitude', concept_id: concept },
      { op: 'interaction.record', id: 'ix-4', role: 'user', text: 'Got it now', concept_id: concept },
      // memory.note: valid with all 3 kinds + unknown kind + duplicate/casefold merge + unknown interaction ignored
      {
        op: 'memory.note',
        turn_id: 'turn-note-1',
        concept_id: concept,
        interaction_ids: ['ix-1', 'missing-ix', 42],
        note: {
          entries: [
            { kind: 'preference', text: '  Start   with concrete\texamples  ', interaction_ids: ['ix-2', 'ix-1'] },
            { kind: 'taught_term', text: 'Straße amplitude', interaction_ids: [] },
            { kind: 'difficulty', text: 'Confuses global phase with relative phase', interaction_ids: ['ix-3'] },
            { kind: 'not_a_kind', text: 'Should be skipped' },
            { kind: 'preference', text: 'start with concrete examples', interaction_ids: ['ix-2'] },
          ],
          cleared: [],
        },
      },
      // Replay same turn_id
      {
        op: 'memory.note',
        turn_id: 'turn-note-1',
        concept_id: concept,
        interaction_ids: ['ix-1'],
        note: { entries: [{ kind: 'difficulty', text: 'Ignored on replay' }] },
      },
      { op: 'memory.view' },
      { op: 'memory.prompt' },
      // Malformed memory.note refused whole
      { op: 'memory.note', turn_id: 'turn-bad-1', concept_id: 'no-such-concept', note: { entries: [] } },
      { op: 'memory.note', turn_id: 'turn-bad-2', concept_id: concept, note: 'not-an-object' },
      { op: 'memory.note', turn_id: 'turn-bad-3', concept_id: concept, note: { entries: 'nope' } },
      { op: 'memory.note', turn_id: 'turn-bad-4', concept_id: concept, note: { cleared: 'nope' } },
      { op: 'memory.note', turn_id: 'turn-bad-5', concept_id: concept, note: { entries: ['not-a-dict'] } },
      { op: 'memory.note', turn_id: 'turn-bad-6', concept_id: concept, note: { entries: [{ kind: 'difficulty', text: '   ' }] } },
      { op: 'memory.note', turn_id: 'turn-bad-7', concept_id: concept, note: { entries: [{ kind: 'difficulty', text: 'x'.repeat(301) }] } },
      { op: 'memory.note', turn_id: 'turn-bad-8', concept_id: concept, note: { entries: [{ kind: 'difficulty', text: 'ok', interaction_ids: 'bad' }] } },
      { op: 'memory.note', turn_id: 'turn-bad-9', concept_id: concept, interaction_ids: 'bad', note: { entries: [] } },
      // Confirm preference (and reject non-preference / unknown)
      { op: 'memory.confirm', id: 'turn-note-1:0' },
      { op: 'memory.confirm', id: 'turn-note-1:1' },
      { op: 'memory.confirm', id: 'missing-id' },
      { op: 'memory.prompt' },
      // memory.save: edit text, add preference without concept_id, add difficulty with concept_id, errors
      { op: 'memory.save', id: 'turn-note-1:0', text: '  Start with concrete examples first ' },
      { op: 'memory.save', id: 'pref-global', kind: 'preference', text: 'Short derivations' },
      { op: 'memory.save', id: 'diff-manual', kind: 'difficulty', text: 'Sign of interference cross term', concept_id: concept, interaction_ids: ['ix-3'] },
      { op: 'memory.save', id: 'term-no-concept', kind: 'taught_term', text: 'Amplitude' },
      { op: 'memory.save', id: 'bad-kind', kind: 'other', text: 'Hello', concept_id: concept },
      { op: 'memory.save', id: 'dup-casefold', kind: 'taught_term', text: 'STRASSE AMPLITUDE', concept_id: concept, interaction_ids: ['ix-4'] },
      // Delete an entry -> tombstone refuses re-add from same interaction or teacher note with same text
      { op: 'memory.delete', id: 'diff-manual' },
      { op: 'memory.delete', id: 'diff-manual' },
      { op: 'memory.save', id: 'diff-manual', text: 'Cannot edit deleted' },
      { op: 'memory.save', id: 'diff-readd-same-ix', kind: 'difficulty', text: 'Brand new text', concept_id: concept, interaction_ids: ['ix-3'] },
      {
        op: 'memory.note',
        turn_id: 'turn-note-2',
        concept_id: concept,
        interaction_ids: ['ix-4'],
        note: {
          entries: [
            { kind: 'difficulty', text: 'sign of interference cross term' },
            { kind: 'taught_term', text: 'strasse amplitude', interaction_ids: ['ix-4'] },
          ],
          cleared: ['turn-note-1:2', 'turn-note-1:0', 'missing-id'],
        },
      },
      { op: 'memory.view' },
      { op: 'memory.prompt' },
    ];

    const [expected, actual] = await bothAt(pristine, requests);
    compareOutcomes(expected, actual);
  });

  test.skipIf(!hasPython)('request, requests and answer (well-formed and malformed) match Python', async () => {
    const pristine = fixtureCourse(7);
    const [status] = runPython(pristine, [{ op: 'course.status' }]) as { ok: { position: { concept_id: string } } }[];
    const concept = status.ok.position.concept_id;

    const requests = () => [
      { op: 'memory.save', id: 'pref-1', kind: 'preference', text: 'Use plots often' },
      { op: 'memory.save', id: 'pref-2', kind: 'preference', text: 'Keep proofs brief' },
      { op: 'memory.save', id: 'pref-del', kind: 'preference', text: 'Never use analogies' },
      { op: 'memory.delete', id: 'pref-del' },
      { op: 'memory.save', id: 'term-1', kind: 'taught_term', text: 'Superposition', concept_id: concept },
      // Create memory request + replay
      { op: 'memory.request', id: 'req-1', concept_id: concept, text: '  More examples, drop brief proofs  ' },
      { op: 'memory.request', id: 'req-1', concept_id: concept, text: 'Different text ignored on replay' },
      { op: 'memory.request', id: 'req-bad', concept_id: 'nope', text: 'Hi' },
      { op: 'memory.requests' },
      // Unknown request
      { op: 'memory.answer', id: 'no-such-req', reply: { reply: 'ok', remember: [], forget: [] } },
      // Malformed answers refused whole with error saved on request
      { op: 'memory.answer', id: 'req-1', reply: 'not-a-dict' },
      { op: 'memory.answer', id: 'req-1', reply: { reply: 'ok', extra: 1 } },
      { op: 'memory.answer', id: 'req-1', reply: { reply: '   ' } },
      { op: 'memory.answer', id: 'req-1', reply: { reply: 'ok', remember: 'not-a-list' } },
      { op: 'memory.answer', id: 'req-1', reply: { reply: 'ok', remember: [123] } },
      { op: 'memory.answer', id: 'req-1', reply: { reply: 'ok', remember: ['   '] } },
      { op: 'memory.answer', id: 'req-1', reply: { reply: 'ok', forget: ['term-1'] } },
      { op: 'memory.answer', id: 'req-1', reply: { reply: 'ok', forget: ['pref-del'] } },
      { op: 'memory.view' },
      // Valid answer: remember new + merge/confirm existing suggested + skip deleted + forget pref-2
      {
        op: 'memory.answer',
        id: 'req-1',
        reply: {
          reply: '  Updated your preferences. ',
          remember: ['Give worked examples', 'use plots often', 'never use analogies'],
          forget: ['pref-2', 'pref-2'],
        },
      },
      // Replay after answered
      {
        op: 'memory.answer',
        id: 'req-1',
        reply: { reply: 'Ignored', remember: ['Ignored'], forget: [] },
      },
      { op: 'memory.requests' },
      { op: 'memory.view' },
      { op: 'memory.prompt' },
    ];

    const [expected, actual] = await bothAt(pristine, requests);
    compareOutcomes(expected, actual);
  });

  test.skipIf(!hasPython)('consolidate (valid and every refusal reason) and consolidations match Python', async () => {
    const pristine = fixtureCourse(7);
    const [status] = runPython(pristine, [{ op: 'course.status' }]) as { ok: { position: { concept_id: string } } }[];
    const concept = status.ok.position.concept_id;

    const requests = () => [
      { op: 'interaction.record', id: 'c-1', role: 'user', text: 'First', concept_id: concept },
      { op: 'interaction.record', id: 'c-2', role: 'user', text: 'Second', concept_id: concept },
      { op: 'memory.save', id: 'd-1', kind: 'difficulty', text: 'Phase vs amplitude', concept_id: concept, interaction_ids: ['c-1'] },
      { op: 'memory.save', id: 'd-2', kind: 'difficulty', text: 'Mixing phase and amplitude', concept_id: concept, interaction_ids: ['c-2'] },
      { op: 'memory.save', id: 'p-sug', kind: 'preference', text: 'More diagrams' },
      { op: 'memory.save', id: 'p-conf', kind: 'preference', text: 'Step by step proofs' },
      { op: 'memory.confirm', id: 'p-conf' },
      { op: 'memory.save', id: 'p-del', kind: 'preference', text: 'Deleted pref' },
      { op: 'memory.delete', id: 'p-del' },
      { op: 'memory.save', id: 't-1', kind: 'taught_term', text: 'Ket vector', concept_id: concept },
      // Every way consolidate is refused whole (invalid_consolidation)
      { op: 'memory.consolidate', turn_id: 'cons-1', concept_id: 'no-such', reply: {} },
      { op: 'memory.consolidate', turn_id: 'cons-1', concept_id: concept, reply: 'bad' },
      { op: 'memory.consolidate', turn_id: 'cons-1', concept_id: concept, reply: { merge: [], prune: [], add: [] } },
      { op: 'memory.consolidate', turn_id: 'cons-1', concept_id: concept, reply: { merge: 'bad' } },
      { op: 'memory.consolidate', turn_id: 'cons-1', concept_id: concept, reply: { prune: 'bad' } },
      { op: 'memory.consolidate', turn_id: 'cons-1', concept_id: concept, reply: { merge: [{ into: 'd-1', entries: [] }] } },
      { op: 'memory.consolidate', turn_id: 'cons-1', concept_id: concept, reply: { merge: [{ into: 'd-1', entries: ['d-2'], extra: 1 }] } },
      { op: 'memory.consolidate', turn_id: 'cons-1', concept_id: concept, reply: { merge: [{ into: 'missing', entries: ['d-2'] }] } },
      { op: 'memory.consolidate', turn_id: 'cons-1', concept_id: concept, reply: { merge: [{ into: 'p-del', entries: ['p-sug'] }] } },
      { op: 'memory.consolidate', turn_id: 'cons-1', concept_id: concept, reply: { merge: [{ into: 'd-1', entries: ['d-1'] }] } },
      { op: 'memory.consolidate', turn_id: 'cons-1', concept_id: concept, reply: { merge: [{ into: 'p-conf', entries: ['p-sug'] }] } },
      { op: 'memory.consolidate', turn_id: 'cons-1', concept_id: concept, reply: { merge: [{ into: 'd-1', entries: ['t-1'] }] } },
      { op: 'memory.consolidate', turn_id: 'cons-1', concept_id: concept, reply: { prune: [{ id: 'p-sug', reason: '   ' }] } },
      { op: 'memory.consolidate', turn_id: 'cons-1', concept_id: concept, reply: { prune: [{ reason: 'missing id' }] } },
      { op: 'memory.consolidate', turn_id: 'cons-1', concept_id: concept, reply: { prune: [{ id: 'p-conf', reason: 'trying to prune confirmed' }] } },
      {
        op: 'memory.consolidate',
        turn_id: 'cons-1',
        concept_id: concept,
        reply: { merge: [{ into: 'd-1', entries: ['d-2'] }], prune: [{ id: 'd-2', reason: 'touched twice' }] },
      },
      // Valid consolidation (merge d-2 into d-1, prune p-sug with long reason truncated to 300 chars)
      {
        op: 'memory.consolidate',
        turn_id: 'cons-1',
        concept_id: concept,
        reply: {
          merge: [{ into: 'd-1', entries: ['d-2'] }],
          prune: [{ id: 'p-sug', reason: '  Stale   ' + 'a'.repeat(320) }],
        },
      },
      // Replay same turn_id
      { op: 'memory.consolidate', turn_id: 'cons-1', concept_id: concept, reply: { bad: true } },
      { op: 'memory.consolidations' },
      { op: 'memory.view' },
      { op: 'memory.prompt' },
    ];

    const [expected, actual] = await bothAt(pristine, requests);
    compareOutcomes(expected, actual);
  });

  test.skipIf(!hasPython)('reads match Python across fixture formats 1 to 7', async () => {
    for (let format = 1; format <= 7; format++) {
      const pristine = fixtureCourse(format);
      const [expected, actual] = await bothAt(pristine, () => [
        { op: 'memory.view' },
        { op: 'memory.prompt' },
        { op: 'memory.consolidations' },
        { op: 'memory.requests' },
      ]);
      compareOutcomes(expected, actual);
    }
  });
});
