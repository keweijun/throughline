// The course plan's operations compared with the Python app's: the same requests on the same old-format course give the
// same results, error codes and messages (times normalised).
import { describe, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Db } from '../core/platform/db';
import { Course } from '../core/course/course';
import { pyResolve } from '../core/ops/sources';
import { fixtureCourse } from './fixtures';
import { compare, hasPython, R, ref, runPort, S } from './ops';
import { writePdf } from './sample-pdf';

const exercise = { ...ref('line-4'), question: 'Find the probability for equal amplitudes.', required_concepts: ['paths'] };

type Concept = Record<string, unknown>;
const paths = (extra: Concept = {}): Concept => ({
  id: 'paths',
  title: 'Adding path amplitudes',
  objective: 'Predict interference from two amplitudes',
  links: [ref('line-2'), ref('line-3'), ref('line-4')],
  exercises: [exercise],
  ...extra,
});
const states = (extra: Concept = {}): Concept => ({ id: 'states', title: 'States and global phase', prerequisites: ['paths'], links: [ref('line-6')], ...extra });
const outcomes = (extra: Concept = {}): Concept => ({ id: 'outcomes', title: 'Measurement outcomes', prerequisites: ['states'], links: [ref('line-8')], ...extra });
const ROUTE = ['paths', 'states', 'outcomes'];
const CHAPTERS = [
  { id: 'superposition', title: 'Superposition', concept_ids: ['paths', 'states'] },
  { id: 'measurement', title: 'Measurement', concept_ids: ['outcomes'] },
];
const plan = (fields: Record<string, unknown> = {}) => ({ op: 'curriculum.save', concepts: [paths(), states(), outcomes()], route: ROUTE, coverage: [], chapters: CHAPTERS, ...fields });
const mapped = (unit: string, ids: string[], extra: Record<string, unknown> = {}) => ({ ...ref(unit), disposition: 'mapped', concept_ids: ids, ...extra });

const sourceId = (path: string) => 'src-' + createHash('sha256').update(pyResolve(path)).digest('hex').slice(0, 24);
const sha = (text: string) => createHash('sha256').update(text).digest('hex');

describe('curriculum operations', () => {
  test.skipIf(!hasPython)('reads, saves and their errors match the Python app', async () => {
    const results = await compare(fixtureCourse(7), () => [
      [
        { op: 'curriculum.view' },
        { op: 'curriculum.check' },
        { op: 'curriculum.coverage' },
        { op: 'curriculum.context' },
        { op: 'curriculum.context', concept_id: 'outcomes' },
        { op: 'curriculum.context', concept_id: 'nope' },
        { op: 'curriculum.context', concept_id: 3 },
        { op: 'curriculum.chapter.view', chapter_id: 'superposition' },
        { op: 'curriculum.chapter.view', chapter_id: 'nope' },
        { op: 'curriculum.chapter.view' },
      ],
      [
        // Validation, in the order the Python app checks.
        plan({ concepts: 'x' }),
        plan({ concepts: [{ id: 'a' }] }),
        plan({ concepts: [paths(), paths()] }),
        plan({ concepts: [paths({ prerequisites: 'x' }), states(), outcomes()] }),
        plan({ concepts: [paths({ prerequisites: [1] }), states(), outcomes()] }),
        plan({ concepts: [paths({ core_question: 5 }), states(), outcomes()] }),
        plan({ concepts: [paths({ overview: 'x' }), states(), outcomes()] }),
        plan({ concepts: [paths({ overview: { prior: 3 } }), states(), outcomes()] }),
        plan({ concepts: [paths({ overview: { steps: [1] } }), states(), outcomes()] }),
        plan({ concepts: [paths({ links: [{ source_id: S }] }), states(), outcomes()] }),
        plan({ concepts: [paths({ links: [ref('line-99')] }), states(), outcomes()] }),
        plan({ concepts: [paths({ exercises: [{ ...ref('line-4'), question: 'q' }] }), states(), outcomes()] }),
        plan({ concepts: [paths({ exercises: [{ ...exercise, part_of: 3 }] }), states(), outcomes()] }),
        plan({ concepts: [paths({ exercises: [{ ...exercise, other_parts: [{}] }] }), states(), outcomes()] }),
        plan({ concepts: [paths({ prerequisites: ['ghost'] }), states(), outcomes()] }),
        plan({ concepts: [paths({ prerequisites: ['outcomes'] }), states(), outcomes()] }),
        plan({ route: ['paths', 'states'] }),
        plan({ route: ['states', 'paths', 'outcomes'] }),
        plan({ concepts: [paths(), states()], route: ['paths', 'states'], chapters: [CHAPTERS[0]] }),
        plan({ concepts: [paths({ exercises: [{ ...exercise, required_concepts: ['states', 'ghost'] }] }), states(), outcomes()] }),
        plan({ chapters: [{ id: 'a', title: ' ', concept_ids: ROUTE }] }),
        plan({ chapters: [{ id: 'a', title: 'A', summary: 3, concept_ids: ROUTE }] }),
        plan({ chapters: [{ id: 'a', title: 'A', concept_ids: 'x' }] }),
        plan({ chapters: [CHAPTERS[0], { ...CHAPTERS[1], id: 'superposition' }] }),
        plan({ chapters: [{ ...CHAPTERS[0], concept_ids: ['states', 'paths'] }, CHAPTERS[1]] }),
        plan({ framing: true, concepts: [paths({ core_question: 'Why add?', overview: { prior: 'p', steps: ['a', 'b'] }, teaching_plan: { x: 1 } }), states(), outcomes()] }),
      ],
      [
        // Coverage rules.
        plan({ coverage: [mapped('line-2', ['paths']), mapped('line-2', ['paths'])] }),
        plan({ coverage: [{ ...ref('line-2'), disposition: 'x' }] }),
        plan({ coverage: [{ ...ref('line-2'), disposition: 'mapped' }] }),
        plan({ coverage: [{ ...ref('line-1'), disposition: 'deferred', reason: '  ' }] }),
        plan({ coverage: [mapped('line-2', ['paths'], { verification: 'done' })] }),
        plan({ coverage: [mapped('line-2', ['paths'], { verification: 'verified' })] }),
        plan({ coverage: [mapped('line-2', ['ghost'])] }),
        plan({ coverage: [mapped('line-2', 'x' as never)] }),
        plan({ coverage: [mapped('line-2', ['states'])] }),
        plan({ coverage: [mapped('line-99', ['paths'])] }),
        plan({
          coverage: [
            mapped('line-2', ['paths'], { verification: 'verified', verification_note: 'checked' }),
            mapped('line-3', ['paths']),
            { ...ref('line-1'), disposition: 'deferred', reason: 'A heading' },
            { ...ref('line-5'), disposition: 'needs_review', reason: 'Unclear', concept_ids: ['states'] },
          ],
        }),
        { op: 'curriculum.coverage' },
        { op: 'curriculum.chapter.view', chapter_id: 'superposition' },
        // A save that shrinks every list: links, exercises and coverage.
        plan({
          concepts: [paths({ links: [ref('line-2')], exercises: [] }), states(), outcomes()],
          coverage: [mapped('line-2', ['paths'], { verification: 'verified', verification_note: 'checked' })],
        }),
        { op: 'curriculum.view' },
        { op: 'curriculum.context', concept_id: 'paths' },
        { op: 'curriculum.check' },
      ],
      [
        // Order: a new section, then moving it, which needs the learner's confirmation.
        plan({
          concepts: [paths({ links: [ref('line-2')], exercises: [] }), states(), outcomes(), { id: 'aside', title: 'An aside', links: [ref('line-1')] }],
          route: [...ROUTE, 'aside'],
          coverage: [mapped('line-2', ['paths'], { verification: 'verified', verification_note: 'checked' })],
          chapters: [CHAPTERS[0], { ...CHAPTERS[1], concept_ids: ['outcomes', 'aside'] }],
        }),
        ...[false, true].map((confirm) =>
          plan({
            concepts: [paths({ links: [ref('line-2')], exercises: [] }), states(), outcomes(), { id: 'aside', title: 'An aside', links: [ref('line-1')] }],
            route: ['aside', ...ROUTE],
            coverage: [mapped('line-2', ['paths'], { verification: 'verified', verification_note: 'checked' })],
            chapters: [{ ...CHAPTERS[0], concept_ids: ['aside', 'paths', 'states'] }, CHAPTERS[1]],
            confirm_reorder: confirm,
          }),
        ),
        { op: 'curriculum.view' },
        // Without chapters of its own the route is one chapter after the course, however it changes.
        plan({
          concepts: [paths({ links: [ref('line-2')], exercises: [] }), states(), outcomes(), { id: 'aside', title: 'An aside', links: [ref('line-1')] }],
          route: ['aside', ...ROUTE],
          chapters: [],
        }),
        {
          op: 'curriculum.save',
          concepts: [paths(), states(), outcomes(), { id: 'aside', title: 'An aside' }, { id: 'late', title: 'Late', prerequisites: ['outcomes'] }],
          route: ['aside', ...ROUTE, 'late'],
        },
        { op: 'curriculum.view' },
        // Without chapters, a grouping of the stored chapters is kept, and a new section has none.
        { op: 'curriculum.outline', chapters: [{ id: 'one', title: 'One', concept_ids: ['aside', 'paths', 'states'] }, { id: 'two', title: 'Two', concept_ids: ['outcomes', 'late'] }] },
        { op: 'curriculum.save', concepts: [paths(), states(), outcomes(), { id: 'aside', title: 'An aside' }, { id: 'late', title: 'Late' }, { id: 'new', title: 'New' }], route: ['aside', ...ROUTE, 'late', 'new'] },
        { op: 'curriculum.view' },
      ],
    ]);
    // The shrinking save left no rows behind.
    const shrunk = (results[50] as { ok: { concepts: Concept[]; coverage: unknown[] } }).ok;
    expect(shrunk.concepts[0].links).toEqual([ref('line-2')]);
    expect(shrunk.concepts[0].exercises).toEqual([]);
    expect(shrunk.coverage.length).toBe(1);
  });

  test.skipIf(!hasPython)('outline and chapter saves match the Python app', async () => {
    await compare(fixtureCourse(7), () => [
      [
        { op: 'curriculum.outline' },
        { op: 'curriculum.outline', chapters: ['x'] },
        { op: 'curriculum.outline', chapters: [{ id: 'superposition' }] },
        { op: 'curriculum.outline', chapters: [{ id: 'superposition' }, { id: 'measurement' }, { id: 'x' }] },
        { op: 'curriculum.outline', chapters: [{ id: 'superposition', title: 'Superposition and states' }, { id: 'measurement' }, { id: 'later', title: 'Later', summary: 'Interference' }] },
        { op: 'curriculum.outline', chapters: [{ id: 'superposition' }, { id: 'later' }, { id: 'measurement' }] },
        { op: 'curriculum.outline', chapters: [{ id: 'superposition' }, { id: 'later' }, { id: 'measurement' }], confirm_reorder: true },
        { op: 'curriculum.view' },
        { op: 'curriculum.chapter.save', chapter_id: 'nope', concepts: [] },
        { op: 'curriculum.chapter.save', chapter_id: 'later', concepts: 'x' },
        { op: 'curriculum.chapter.save', chapter_id: 'later', concepts: [], coverage: ['x'] },
        {
          op: 'curriculum.chapter.save',
          chapter_id: 'later',
          concepts: [{ id: 'interference', title: 'Interference', prerequisites: ['paths'], links: [ref('line-2')], exercises: [{ ...ref('line-3'), question: 'q', required_concepts: ['outcomes'] }] }],
        },
        plan({
          concepts: [paths(), states(), outcomes()],
          chapters: [{ ...CHAPTERS[0], title: 'Superposition and states' }, { id: 'later', title: 'Later', summary: 'Interference', concept_ids: [] }, CHAPTERS[1]],
          coverage: [mapped('line-2', ['paths'], { verification: 'verified', verification_note: 'checked' }), mapped('line-6', ['states'], { verification: 'verified', verification_note: 'one' })],
        }),
        // A unit two chapters map: the concepts merge, and so do the notes when both are verified.
        {
          op: 'curriculum.chapter.save',
          chapter_id: 'later',
          title: 'Interference',
          summary: 'Two paths',
          concepts: [{ id: 'interference', title: 'Interference', prerequisites: ['paths'], links: [ref('line-2'), ref('line-6')] }],
          coverage: [
            mapped('line-2', ['interference'], { verification: 'verified', verification_note: 'second' }),
            { ...ref('line-6'), disposition: 'deferred', reason: 'Later', concept_ids: ['interference'] },
            { ...ref('line-7'), disposition: 'deferred', reason: 'Not needed' },
          ],
        },
        { op: 'curriculum.chapter.view', chapter_id: 'later' },
        // Listing a section of another chapter moves it here: a reorder.
        ...[false, true].map((confirm) => ({
          op: 'curriculum.chapter.save',
          chapter_id: 'measurement',
          concepts: [states(), outcomes()],
          coverage: [mapped('line-6', ['states'], { verification: 'verified', verification_note: 'moved' })],
          confirm_reorder: confirm,
        })),
        { op: 'curriculum.view' },
        { op: 'curriculum.chapter.view', chapter_id: 'measurement' },
        { op: 'curriculum.chapter.view', chapter_id: 'superposition' },
        { op: 'curriculum.check' },
      ],
    ]);
  });

  test.skipIf(!hasPython)('placement violations stored earlier are reported, kept, and refused when sent again', async () => {
    const pristine = fixtureCourse(7);
    // A plan from before the placement rule: an exercise requiring a later and an unknown section, one requiring none.
    const db = new Db(join(pristine, 'course.sqlite3'));
    const model = JSON.parse(db.get<{ value: string }>("SELECT value FROM documents WHERE namespace = 'curriculum' AND key = 'model'")!.value);
    model.concepts[0].exercises.push({ ...ref('line-3'), question: 'Combine with phase.', required_concepts: ['outcomes', 'ghost'] });
    model.concepts[1].exercises = [{ ...ref('line-6'), question: 'Old homework' }];
    db.run("UPDATE documents SET value = ? WHERE namespace = 'curriculum' AND key = 'model'", JSON.stringify(model));
    db.close();
    await compare(pristine, () => [
      [
        { op: 'curriculum.check' },
        { op: 'curriculum.outline', chapters: [{ id: 'superposition' }, { id: 'measurement', title: 'Measuring' }] },
        { op: 'curriculum.save', concepts: model.concepts, route: model.route, coverage: [], chapters: model.chapters },
        { op: 'curriculum.chapter.save', chapter_id: 'superposition', concepts: model.concepts.slice(0, 2) },
        { op: 'curriculum.chapter.save', chapter_id: 'measurement', concepts: [outcomes({ title: 'Outcomes' })] },
        { op: 'curriculum.check' },
      ],
    ]);
  });

  test.skipIf(!hasPython)('coverage after a source changes and after pages are read matches the Python app', async () => {
    const pristine = fixtureCourse(7);
    writeFileSync(join(pristine, 'inputs/extra.md'), 'Alpha\nBeta\nGamma\n');
    writePdf(join(pristine, 'inputs/lecture.pdf'), [['Interference of two paths'], []]);
    const v1 = sha('Alpha\nBeta\nGamma\n');
    const v2 = sha('Alpha\nBeta again\nGamma\nDelta\n');
    await compare(pristine, (folder) => {
      const E = sourceId(join(folder, 'inputs/extra.md'));
      const P = sourceId(join(folder, 'inputs/lecture.pdf'));
      const e = (unit: string, revision = v1) => ref(unit, E, revision);
      const concepts = (link = e('line-2')) => [paths({ links: [ref('line-2'), link] }), states(), outcomes()];
      const coverage = [
        { ...e('line-2'), disposition: 'mapped', concept_ids: ['paths'], verification: 'verified', verification_note: 'read' },
        { ...e('line-1'), disposition: 'deferred', reason: 'Title' },
      ];
      return [
        [
          { op: 'source.register', path: join(folder, 'inputs/extra.md') },
          { op: 'source.register', path: join(folder, 'inputs/lecture.pdf') },
          { op: 'source.register', path: join(folder, 'inputs/gone.md') },
          plan({ concepts: concepts(), coverage }),
          { op: 'curriculum.coverage' },
        ],
        (f) => writeFileSync(join(f, 'inputs/extra.md'), 'Alpha\nBeta again\nGamma\nDelta\n'),
        [
          { op: 'source.register', path: join(folder, 'inputs/extra.md') },
          { op: 'curriculum.coverage' },
          { op: 'curriculum.context', concept_id: 'paths' },
          // A stale mapping kept as it was is accepted; one changed is not.
          plan({ concepts: concepts(), coverage }),
          plan({ concepts: concepts(), coverage: [{ ...coverage[0], verification_note: 'changed' }, coverage[1]] }),
          plan({ concepts: concepts(), coverage: [{ ...coverage[0], concept_ids: ['paths', 'states'] }, coverage[1]] }),
          // Mapping the unit at the new revision replaces the chapter's mapping at the old one.
          {
            op: 'curriculum.chapter.save',
            chapter_id: 'superposition',
            concepts: [paths({ links: [ref('line-2'), e('line-2', v2)] }), states()],
            coverage: [{ ...e('line-2', v2), disposition: 'mapped', concept_ids: ['paths'] }],
          },
          { op: 'curriculum.view' },
          { op: 'curriculum.coverage' },
          { op: 'source.readings.save', source_id: P, readings: [{ page: 2, text: 'A diagram of two slits' }] },
          { op: 'curriculum.coverage' },
        ],
      ];
    });
  });

  test('a plan write invalidates the cached plan and replaces the rows the plan no longer has', async () => {
    const folder = fixtureCourse(7);
    await runPort(folder, [{ op: 'curriculum.view' }]);
    const course = new Course('test', folder);
    try {
      const before = course.plan();
      const stamps = () => new Map(course.db.all<{ id: string; updated_at: number }>('SELECT id, updated_at FROM sections').map((r) => [r.id, r.updated_at]));
      const old = stamps();
      await Bun.sleep(5);
      const { executeOn } = await import('../core/ops/registry');
      // Only the coverage changes, then only an exercise list shrinks.
      await executeOn(course, plan({ coverage: [{ ...ref('line-1'), disposition: 'deferred', reason: 'Title' }] }));
      const covered = course.plan();
      expect(covered).not.toBe(before);
      expect(covered.coverage.length).toBe(1);
      expect(stamps().get('paths')).toBe(old.get('paths'));
      await executeOn(course, plan({ concepts: [paths({ exercises: [], links: [ref('line-2')] }), states(), outcomes()] }));
      const shrunk = course.plan();
      expect(shrunk.coverage).toEqual([]);
      expect(shrunk.concepts[0].exercises).toEqual([]);
      expect(shrunk.concepts[0].links).toEqual([ref('line-2')]);
      expect(stamps().get('paths')).toBeGreaterThan(old.get('paths')!);
      expect(stamps().get('outcomes')).toBe(old.get('outcomes'));
      expect(course.db.get<{ n: number }>('SELECT count(*) AS n FROM section_exercises')!.n).toBe(0);
      expect(course.db.get<{ n: number }>('SELECT count(*) AS n FROM coverage')!.n).toBe(0);
      // A plan saved twice unchanged hands out copies, not the cached objects.
      const viewed = (await executeOn(course, { op: 'curriculum.view' })) as { concepts: Concept[] };
      viewed.concepts[0].title = 'changed';
      expect(course.plan().concepts[0].title).toBe('Adding path amplitudes');
    } finally {
      course.close();
    }
  });
});
