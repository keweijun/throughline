import { describe, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Db } from '../core/platform/db';
import { fixtureCourse } from './fixtures';
import { bothAt, hasPython, runPython } from './ops';

/** Timestamps differ between the Python and port runs. */
function normalise(value: unknown): unknown {
  return JSON.parse(
    JSON.stringify(value)
      .replace(/"(created_at|updated_at|written_at|at|started_at|revealed_at)":[0-9.e+-]+/g, '"$1":0')
      .replace(/"basis":\{[^}]*\}/g, (match) => match.replace(/:[0-9.e+-]+/g, ':0')),
  );
}

function compareOutcomes(expected: unknown[], actual: unknown[], rawBasis = false) {
  expect(actual.length).toBe(expected.length);
  for (let i = 0; i < expected.length; i++) {
    const norm = (v: unknown) =>
      rawBasis
        ? JSON.parse(JSON.stringify(v).replace(/"(created_at|updated_at|written_at|at|started_at|revealed_at)":[0-9.e+-]+/g, '"$1":0'))
        : normalise(v);
    const a = norm(actual[i]);
    const e = norm(expected[i]);
    expect([i, a]).toEqual([i, e]);
    expect([i, JSON.stringify(a)]).toEqual([i, JSON.stringify(e)]);
  }
}

const TINY_PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);

describe('preferences, widgets, annotations and key points', () => {
  test.skipIf(!hasPython)('preferences.view and preferences.save match Python (keeping unknown stored keys)', async () => {
    const pristine = fixtureCourse(7);
    // Add an unknown preference key (as from a newer/older version) directly to the old-format course.
    const db = new Db(join(pristine, 'course.sqlite3'));
    db.run(
      "INSERT OR REPLACE INTO documents (namespace, key, value) VALUES ('course', 'preferences', ?)",
      JSON.stringify({ language: 'en', daily_limit: 5, future_option: 'keep-me' }),
    );
    db.close();

    const [expected, actual, portFolder] = await bothAt(pristine, () => [
      { op: 'preferences.view' },
      { op: 'preferences.save', language: 'zh-CN' },
      { op: 'preferences.view' },
      { op: 'preferences.save', language: 'en' },
      { op: 'preferences.save', language: 'fr' },
      { op: 'preferences.save', language: 123 },
      { op: 'preferences.save' },
    ]);
    compareOutcomes(expected, actual);

    // Unknown keys must remain stored in course_settings.
    const portDb = new Db(join(portFolder, 'course.sqlite3'));
    const stored = JSON.parse(portDb.get<{ value: string }>("SELECT value FROM course_settings WHERE key = 'preferences'")!.value);
    portDb.close();
    expect(stored).toEqual({ language: 'en', daily_limit: 5, future_option: 'keep-me' });
  });

  test.skipIf(!hasPython)('widgets.list and widgets.save match Python', async () => {
    const pristine = fixtureCourse(7);
    const [expected, actual] = await bothAt(pristine, () => [
      { op: 'widgets.list' },
      { op: 'widgets.save', ids: ['figure', 'plot', 'python', 'plot'] },
      { op: 'widgets.list' },
      { op: 'widgets.save', ids: ['chemistry'] },
      { op: 'widgets.save', ids: [] },
      { op: 'widgets.list' },
      { op: 'widgets.save', ids: 'plot' },
      { op: 'widgets.save', ids: [123] },
      { op: 'widgets.save', ids: ['plot', 'unknown_one', 'unknown_two'] },
      { op: 'widgets.save' },
    ]);
    compareOutcomes(expected, actual);
  });

  test.skipIf(!hasPython)('annotations.list, save and delete (highlights, notes, bookmarks, sources, images, read_only) match Python', async () => {
    const pristine = fixtureCourse(7);
    // Prepare a valid attached image, a sheet, key points on paths, and a read-only sender note on pristine.
    const imageName = createHash('sha256').update(TINY_PNG).digest('hex') + '.png';
    mkdirSync(join(pristine, 'answer_images'), { recursive: true });
    writeFileSync(join(pristine, 'answer_images', imageName), TINY_PNG);

    const [cur, streams, tasks] = runPython(pristine, [
      { op: 'curriculum.view' },
      { op: 'stream.summaries' },
      { op: 'practice.list' },
    ]) as { ok: Record<string, any> }[];

    const pathsLink = cur.ok.concepts.find((c: any) => c.id === 'paths').links[0];
    const lessonTurn = streams.ok.turns.find((t: any) => t.channel === 'mainline' && t.concept_id === 'paths').id as string;
    const preparedTurn = streams.ok.turns.find((t: any) => t.channel === 'prepared_step').id as string;
    const pathsTask = tasks.ok.tasks.find((t: any) => t.concept_id === 'paths').id as string;

    const setup = runPython(pristine, [
      { op: 'sheet.save', id: 'sheet-1', title: 'Formulas', markdown: '# Formulas\n$P = |a+b|^2$', scope: { concept_ids: ['paths'] } },
      {
        op: 'key_points.save',
        concept_id: 'paths',
        turn_id: lessonTurn,
        origin: 'lesson',
        points: [{ statement: 'Amplitudes add before squaring.' }],
      },
    ]);
    for (const r of setup) expect(r).toHaveProperty('ok');

    // Insert a from_sender annotation directly into pristine old-format DB.
    const db = new Db(join(pristine, 'course.sqlite3'));
    db.run(
      "INSERT INTO documents (namespace, key, value) VALUES ('annotations', 'sender-note', ?)",
      JSON.stringify({
        id: 'sender-note',
        kind: 'note',
        concept_id: 'paths',
        turn_id: null,
        task_id: null,
        source: null,
        passage: '',
        occurrence: 0,
        note: 'From course author',
        from_sender: true,
        created_at: 1000,
        updated_at: 1000,
      }),
    );
    db.close();

    const sourceRef = { ...pathsLink, label: 'Notes p. 1', page: 1 };
    const requests = () => [
      { op: 'annotations.list' },
      { op: 'annotations.list', concept_id: 'paths' },
      { op: 'annotations.list', concept_id: 'states' },
      // Highlight on a lesson turn (turn's concept_id overrides request's concept_id)
      {
        op: 'annotations.save',
        id: 'ann-hl-turn',
        kind: 'highlight',
        concept_id: 'states',
        turn_id: lessonTurn,
        passage: '  complex amplitude  ',
        occurrence: 1,
        note: '  key idea  ',
      },
      // Highlight on a source (with label + page)
      { op: 'annotations.save', id: 'ann-hl-source', kind: 'highlight', concept_id: 'paths', source: sourceRef, passage: 'Two paths' },
      // Highlight on an exercise (task's concept_id overrides)
      { op: 'annotations.save', id: 'ann-hl-task', kind: 'highlight', concept_id: 'states', task_id: pathsTask, passage: 'Two paths' },
      // Highlight on key points and on a sheet
      { op: 'annotations.save', id: 'ann-hl-kp', kind: 'highlight', concept_id: 'paths', key_points: true, passage: 'Amplitudes add' },
      { op: 'annotations.save', id: 'ann-hl-sheet', kind: 'highlight', concept_id: 'paths', sheet_id: 'sheet-1', passage: 'Formulas' },
      // Note with text, note with image only, update note to add/remove images
      { op: 'annotations.save', id: 'ann-note-1', kind: 'note', concept_id: 'states', note: 'Check global phase' },
      { op: 'annotations.save', id: 'ann-note-img', kind: 'note', concept_id: 'paths', images: [imageName] },
      { op: 'annotations.save', id: 'ann-note-img', note: 'Now with text too' },
      { op: 'annotations.save', id: 'ann-note-img', note: 'Without image now', images: [] },
      { op: 'annotations.save', id: 'ann-note-img', note: '', images: [] },
      // Bookmark on section and on source
      { op: 'annotations.save', id: 'ann-bm-1', kind: 'bookmark', concept_id: 'states' },
      { op: 'annotations.save', id: 'ann-bm-src', kind: 'bookmark', concept_id: 'paths', source: { ...pathsLink, page: 0, label: 42 } },
      // Update highlight's note (anchor stays fixed even if request omits/changes it)
      { op: 'annotations.save', id: 'ann-hl-turn', note: 'Updated note', images: [imageName] },
      // Read-only sender note: cannot edit, can delete
      { op: 'annotations.save', id: 'sender-note', note: 'Trying to edit' },
      { op: 'annotations.delete', id: 'sender-note' },
      // Validation errors
      { op: 'annotations.save', id: 'err-kind', kind: 'pin', concept_id: 'paths' },
      { op: 'annotations.save', id: 'err-hl-no-passage', kind: 'highlight', concept_id: 'paths', turn_id: lessonTurn },
      { op: 'annotations.save', id: 'err-hl-no-anchor', kind: 'highlight', concept_id: 'paths', passage: 'hello' },
      { op: 'annotations.save', id: 'err-two-anchors', kind: 'note', concept_id: 'paths', turn_id: lessonTurn, source: sourceRef, note: 'x' },
      { op: 'annotations.save', id: 'err-empty-note', kind: 'note', concept_id: 'paths' },
      { op: 'annotations.save', id: 'err-bm-passage', kind: 'bookmark', concept_id: 'paths', passage: 'x' },
      { op: 'annotations.save', id: 'err-bm-img', kind: 'bookmark', concept_id: 'paths', images: [imageName] },
      { op: 'annotations.save', id: 'err-occ-neg', kind: 'highlight', concept_id: 'paths', turn_id: lessonTurn, passage: 'x', occurrence: -1 },
      { op: 'annotations.save', id: 'err-occ-nopass', kind: 'bookmark', concept_id: 'paths', occurrence: 1 },
      { op: 'annotations.save', id: 'err-bad-turn', kind: 'note', concept_id: 'paths', turn_id: preparedTurn, note: 'x' },
      { op: 'annotations.save', id: 'err-bad-task', kind: 'note', concept_id: 'paths', task_id: 'no-task', note: 'x' },
      { op: 'annotations.save', id: 'err-bad-sheet', kind: 'note', concept_id: 'paths', sheet_id: 'no-sheet', note: 'x' },
      { op: 'annotations.save', id: 'err-bad-kp', kind: 'note', concept_id: 'paths', key_points: 'yes', note: 'x' },
      { op: 'annotations.save', id: 'err-kp-missing', kind: 'note', concept_id: 'states', key_points: true, note: 'x' },
      { op: 'annotations.save', id: 'err-bad-src', kind: 'note', concept_id: 'paths', source: 'bad', note: 'x' },
      { op: 'annotations.save', id: 'err-bad-img', kind: 'note', concept_id: 'paths', images: ['not-a-valid-image.png'] },
      { op: 'annotations.save', id: 'err-dup-img', kind: 'note', concept_id: 'paths', images: [imageName, imageName] },
      { op: 'annotations.save', id: 'err-long-note', kind: 'note', concept_id: 'paths', note: 'a'.repeat(4001) },
      // Delete and unknown delete
      { op: 'annotations.delete', id: 'ann-bm-1' },
      { op: 'annotations.delete', id: 'ann-bm-1' },
      { op: 'annotations.list' },
      { op: 'annotations.list', concept_id: 'paths' },
    ];

    const [expected, actual] = await bothAt(pristine, requests);
    compareOutcomes(expected, actual);
  });

  test.skipIf(!hasPython)('key_points save, revise, save_sheet, view and pending match Python', async () => {
    const pristine = fixtureCourse(7);
    const [cur, streams] = runPython(pristine, [{ op: 'curriculum.view' }, { op: 'stream.summaries' }]) as { ok: Record<string, any> }[];
    const pathsRef = cur.ok.concepts.find((c: any) => c.id === 'paths').links[0];
    const statesRef = cur.ok.concepts.find((c: any) => c.id === 'states').links[0];
    const pathsTurn = streams.ok.turns.find((t: any) => t.channel === 'mainline' && t.concept_id === 'paths').id as string;
    const statesTurn = streams.ok.turns.find((t: any) => t.channel === 'mainline' && t.concept_id === 'states').id as string;

    const requests = () => [
      { op: 'key_points.view' },
      { op: 'key_points.view', concept_id: 'paths' },
      { op: 'key_points.view', concept_id: 'no-such' },
      { op: 'key_points.pending' },
      { op: 'key_points.pending', exclude: ['paths'] },
      // Unstudied section -> not_studied
      { op: 'key_points.save', concept_id: 'outcomes', turn_id: 't-out', origin: 'lesson', points: [{ statement: 'Born rule' }] },
      { op: 'key_points.revise', concept_id: 'outcomes', request: 'Add Born rule', points: [{ statement: 'Born rule' }] },
      // Validation errors on key_points.save
      { op: 'key_points.save', concept_id: 'paths', turn_id: pathsTurn, origin: 'codex', points: [{ statement: 'x' }] },
      { op: 'key_points.save', concept_id: 'paths', turn_id: pathsTurn, origin: 'lesson', points: [] },
      { op: 'key_points.save', concept_id: 'paths', turn_id: pathsTurn, origin: 'lesson', points: ['not-an-object'] },
      { op: 'key_points.save', concept_id: 'paths', turn_id: pathsTurn, origin: 'lesson', points: [{ statement: '   ' }] },
      { op: 'key_points.save', concept_id: 'paths', turn_id: pathsTurn, origin: 'lesson', points: [{ statement: 'ok', holds_when: '   ' }] },
      { op: 'key_points.save', concept_id: 'paths', turn_id: pathsTurn, origin: 'lesson', points: [{ statement: 'ok', turn_id: statesTurn }] },
      { op: 'key_points.save', concept_id: 'paths', turn_id: pathsTurn, origin: 'lesson', points: [{ statement: 'ok', source_refs: 'bad' }] },
      { op: 'key_points.save', concept_id: 'paths', turn_id: pathsTurn, origin: 'lesson', points: [{ statement: 'ok', source_refs: [statesRef] }] },
      { op: 'key_points.save', concept_id: 'paths', turn_id: pathsTurn, origin: 'lesson', points: [{ statement: 'dup' }, { statement: 'dup' }] },
      // Save from lesson on paths (with holds_when, common_mistake, turn_id, duplicate source_refs deduplicated)
      {
        op: 'key_points.save',
        concept_id: 'paths',
        turn_id: pathsTurn,
        origin: 'lesson',
        points: [
          {
            statement: '  Amplitudes add before squaring.  ',
            holds_when: '  Two paths reach the same detector  ',
            common_mistake: '',
            turn_id: pathsTurn,
            source_refs: [pathsRef, pathsRef],
          },
          { statement: 'Cross term gives interference.', common_mistake: 'Adding probabilities directly.' },
        ],
      },
      // Replay same turn_id -> changed: false
      {
        op: 'key_points.save',
        concept_id: 'paths',
        turn_id: pathsTurn,
        origin: 'lesson',
        points: [{ statement: 'Ignored' }],
      },
      // Save from backfill on states
      {
        op: 'key_points.save',
        concept_id: 'states',
        turn_id: 'backfill-states',
        origin: 'backfill',
        points: [{ statement: 'Global phase changes no probability.', source_refs: [statesRef] }],
      },
      // Pending now shows chapter superposition ready for a sheet
      { op: 'key_points.pending' },
      // Revise paths -> origin: codex, appends to requests, drops turn_id
      {
        op: 'key_points.revise',
        concept_id: 'paths',
        request: '  Keep it concise  ',
        points: [{ statement: 'Sum amplitudes, then take squared magnitude.', source_refs: [pathsRef] }],
      },
      // Subsequent save with a new turn_id keeps the earlier requests
      {
        op: 'key_points.save',
        concept_id: 'paths',
        turn_id: 'lesson-paths-2',
        origin: 'lesson',
        points: [{ statement: 'Sum amplitudes, then take squared magnitude.', holds_when: 'Always for coherent paths.' }],
      },
      // save_sheet errors
      { op: 'key_points.save_sheet', chapter_id: 'no-chapter', turn_id: 'sh-1', connection: 'Connected.', basis: { paths: 1, states: 2 } },
      { op: 'key_points.save_sheet', chapter_id: 'superposition', turn_id: 'sh-1', connection: 'Connected.', basis: { paths: 1 } },
      { op: 'key_points.save_sheet', chapter_id: 'superposition', turn_id: 'sh-1', connection: 'Connected.', basis: { paths: 1, outcomes: 2 } },
      { op: 'key_points.save_sheet', chapter_id: 'superposition', turn_id: 'sh-1', connection: '   ', basis: { paths: 1, states: 2 } },
      // Valid save_sheet (basis won't match live written_at -> current: false)
      { op: 'key_points.save_sheet', chapter_id: 'superposition', turn_id: 'sh-1', connection: '  Paths generalize to normalized state vectors.  ', basis: { paths: 1, states: 2 } },
      { op: 'key_points.view' },
      { op: 'key_points.view', concept_id: 'paths' },
      { op: 'key_points.pending' },
    ];

    const [expected, actual] = await bothAt(pristine, requests);
    compareOutcomes(expected, actual);
  });

  test.skipIf(!hasPython)('chapter_sheet current: true -> false and replaced-lesson stale pending match Python', async () => {
    const pristine = fixtureCourse(7);
    const [streams] = runPython(pristine, [{ op: 'stream.summaries' }]) as { ok: { turns: any[] } }[];
    const pathsTurn = streams.ok.turns.find((t) => t.channel === 'mainline' && t.concept_id === 'paths').id as string;

    // Seed both sections' key points on pristine so both Python and Port share identical written_at values.
    const [kp1, kp2] = runPython(pristine, [
      { op: 'key_points.save', concept_id: 'paths', turn_id: pathsTurn, origin: 'lesson', points: [{ statement: 'Path amplitudes add.' }] },
      { op: 'key_points.save', concept_id: 'states', turn_id: 'backfill-states', origin: 'backfill', points: [{ statement: 'States are normalized.' }] },
    ]) as { ok: { key_points: { written_at: number } } }[];

    const liveBasis = { paths: kp1.ok.key_points.written_at, states: kp2.ok.key_points.written_at };

    // Also mark paths's old lesson replaced by a newer finished lesson (created_at > written_at) to test _stale.
    const db = new Db(join(pristine, 'course.sqlite3'));
    const oldRow = db.get<{ key: string; value: string }>("SELECT key, value FROM documents WHERE namespace = 'lessons' AND json_extract(value, '$.concept_id') = 'paths'")!;
    const oldLesson = JSON.parse(oldRow.value);
    db.run("UPDATE documents SET value = ? WHERE namespace = 'lessons' AND key = ?", JSON.stringify({ ...oldLesson, replaced_by: 'lesson-new' }), oldRow.key);
    db.run(
      "INSERT INTO documents (namespace, key, value) VALUES ('lessons', 'lesson-new', ?)",
      JSON.stringify({
        id: 'lesson-new',
        concept_id: 'paths',
        created_at: kp1.ok.key_points.written_at + 10,
        steps: [{ title: 'Step 1', turn_id: pathsTurn }],
      }),
    );
    db.close();

    const [expected, actual] = await bothAt(pristine, () => [
      // paths is stale due to replaced lesson; chapter sheet not yet written
      { op: 'key_points.pending' },
      // Save chapter sheet with exact live basis -> current: true, chapter no longer pending
      { op: 'key_points.save_sheet', chapter_id: 'superposition', turn_id: 'sheet-turn-1', connection: 'Paths and states share superposition.', basis: liveBasis },
      { op: 'key_points.view' },
      { op: 'key_points.pending' },
      // Revise states -> chapter sheet becomes current: false and chapter re-appears in pending
      { op: 'key_points.revise', concept_id: 'states', request: 'Mention global phase', points: [{ statement: 'Global phase has no effect.' }] },
      { op: 'key_points.view' },
      { op: 'key_points.pending' },
    ]);
    compareOutcomes(expected, actual);
  });

  test.skipIf(!hasPython)('reads match Python across fixture formats 1 to 7', async () => {
    for (let format = 1; format <= 7; format++) {
      const pristine = fixtureCourse(format);
      const [expected, actual] = await bothAt(pristine, () => [
        { op: 'preferences.view' },
        { op: 'widgets.list' },
        { op: 'annotations.list' },
        { op: 'key_points.view' },
        { op: 'key_points.pending' },
      ]);
      compareOutcomes(expected, actual, true);
    }
  });
});
