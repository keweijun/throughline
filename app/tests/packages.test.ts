// Course packages (local/packages.ts): every committed fixture package imports in every mode its level allows, as
// tests/test_package_fixtures.py checks with the Python app; an export from a converted course matches the Python app's
// export of the same old-format course, manifest and every packaged document; a round trip keeps every document; and
// damaged, newer or tampered packages are refused.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { convert } from '../core/convert/convert';
import { Course } from '../core/course/course';
import { pyDumps } from '../core/db/record';
import { Db } from '../core/platform/db';
import { ZipReader, ZipWriter } from '../core/platform/zip';
import { OperationError } from '../core/course/records';
import { execute } from '../core/ops/registry';
import '../core/ops/modules';
import { sourceView } from '../core/server/sources';
import { LEVELS, MODES, exportCourse, importPackage, inspectPackage, oldDocuments, share, stripMemory, type Row } from '../local/packages';
import { main } from '../local/cli';
import { REPO, fixtureCourse, tempDir } from './fixtures';
import { PYTHON, hasPython } from './ops';
import { Scripted } from './scripted';
import { Teacher } from '../core/teach/teacher';
import { writePdf } from './sample-pdf';

const PACKAGES = join(REPO, 'tests/fixtures/packages');
const TITLES = ['Adding path amplitudes', 'States and global phase', 'Measurement outcomes'];
const BUILT_FOR = { goal: 'Understand interference and measurement', depth: 'standard', focus: 'Problem solving' };
const SENDERS = ['interactions', 'evidence', 'evidence_deferred', 'memory', 'memory_notes', 'memory_consolidations', 'annotations', 'web_branches',
  'review_sets', 'practice_jobs', 'preparation_jobs', 'preparation_payloads', 'checkpoint_receipts', 'stream_snapshots'];
const KEPT = ['sources', 'source_revisions', 'curriculum', 'streams', 'lessons', 'practice_tasks', ...SENDERS];

type Doc = Record<string, any>;

// The tests never touch the learner's own folders.
const saved = { home: process.env.THROUGHLINE_HOME, config: process.env.XDG_CONFIG_HOME };
beforeAll(() => {
  const scratch = tempDir('throughline-packages-');
  process.env.THROUGHLINE_HOME = join(scratch, 'library');
  process.env.XDG_CONFIG_HOME = join(scratch, 'config');
  mkdirSync(process.env.THROUGHLINE_HOME, { recursive: true });
});
afterAll(() => {
  for (const [name, value] of [['THROUGHLINE_HOME', saved.home], ['XDG_CONFIG_HOME', saved.config]] as const) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
});

/** A course's old documents, by namespace then key, parsed. */
function documents(course: string): Map<string, Map<string, Doc>> {
  const db = new Db(join(course, 'course.sqlite3'), { readonly: true });
  try {
    return grouped(oldDocuments(db));
  } finally {
    db.close();
  }
}

function grouped(rows: Row[]): Map<string, Map<string, Doc>> {
  const out = new Map<string, Map<string, Doc>>();
  for (const [namespace, key, value] of rows) {
    if (!out.has(namespace)) out.set(namespace, new Map());
    out.get(namespace)!.set(key, JSON.parse(value));
  }
  return out;
}

const count = (docs: Map<string, Map<string, Doc>>, namespace: string) => docs.get(namespace)?.size;
const records = (docs: Map<string, Map<string, Doc>>, namespace: string) => docs.get(namespace) ?? new Map<string, Doc>();
const op = async (course: string, request: Doc) => (await execute(course, request)) as Doc;

function stripPaths(doc: Doc): Doc {
  const base = (p: string) => p.replace(/[/\\]+$/, '').split(/[/\\]/).pop() ?? p;
  const out: Doc = { ...doc };
  if (typeof out.path === 'string') out.path = base(out.path);
  if (out.converted_from && typeof out.converted_from === 'object' && typeof out.converted_from.path === 'string') {
    out.converted_from = { ...out.converted_from, path: base(out.converted_from.path) };
  }
  return out;
}

/** Every `path` string (including nested `converted_from.path`) in a parsed JSON record. */
function pathValues(value: unknown, out: string[] = []): string[] {
  if (Array.isArray(value)) {
    for (const item of value) pathValues(item, out);
  } else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value as Doc)) {
      if (k === 'path' && typeof v === 'string') out.push(v);
      else pathValues(v, out);
    }
  }
  return out;
}

/** The rows of a package's course.sqlite3, as stored. */
function packagedRows(file: string): { manifest: Doc; rows: Row[]; names: string[] } {
  const zip = new ZipReader(file);
  try {
    const manifest = JSON.parse(zip.read(zip.entries.find((e) => e.filename === 'manifest.json')!).toString('utf8'));
    const db = join(tempDir(), 'packaged.sqlite3');
    writeFileSync(db, zip.read(zip.entries.find((e) => e.filename === 'course.sqlite3')!));
    const opened = new Db(db, { readonly: true });
    try {
      const rows = opened.all<{ namespace: string; key: string; value: string }>('SELECT namespace, key, value FROM documents ORDER BY namespace, key');
      return { manifest, rows: rows.map((r) => [r.namespace, r.key, r.value] as Row), names: zip.entries.map((e) => e.filename) };
    } finally {
      opened.close();
    }
  } finally {
    zip.close();
  }
}

/** The fixture course as a converted course, at this version: what the packages were made from. */
let reference: Map<string, Map<string, Doc>> | null = null;
function senderDocuments() {
  if (!reference) {
    const folder = fixtureCourse(7);
    convert(folder);
    reference = documents(folder);
  }
  return reference;
}

async function check(file: string, level: string, mode: string, name: string, library: string) {
  const result = await importPackage(file, library, { name, mode });
  expect([result.name, result.level, result.mode, result.title, result.sources]).toEqual([name, level, mode, 'Introductory Quantum Mechanics', 1]);
  const course = result.path;
  const taken = mode === 'continue' ? level : level === 'route' ? 'route' : 'lessons';

  // Every level: the route as built, the sources as read, the add-ons.
  const status = await op(course, { op: 'course.status' });
  expect(status.course.title).toBe('Introductory Quantum Mechanics');
  const docs = documents(course);
  const plan = records(docs, 'curriculum').get('model')!;
  const titles = new Map(plan.concepts.map((c: Doc) => [c.id, c.title]));
  expect(plan.route.map((id: string) => titles.get(id))).toEqual(TITLES);
  expect(plan.chapters.map((c: Doc) => [c.id, c.concept_ids])).toEqual([['superposition', ['paths', 'states']], ['measurement', ['outcomes']]]);
  expect(plan.concepts.find((c: Doc) => c.id === 'paths').exercises[0].question).toBe('Find the probability for equal amplitudes.');
  const [source] = status.sources;
  const units = new Map(((await op(course, { op: 'source.read', source_id: source.id })).units as Doc[]).map((u) => [u.id, u.text]));
  expect(units.get('line-2')).toBe('Two paths reach the same detector, each with a complex amplitude.');
  expect(existsSync(join(course, 'sources', source.id, source.revision))).toBe(true);
  expect(records(docs, 'course').get('widgets')?.ids).toEqual(['plot']); // what widgets.list calls selected
  expect(existsSync(join(course, 'backups'))).toBe(false);
  const tasks = records(docs, 'practice_tasks');
  const lessons = records(docs, 'lessons');
  const streams = records(docs, 'streams');

  if (taken === 'everything') {
    const sender = senderDocuments();
    expect(Object.fromEntries(KEPT.map((n) => [n, count(docs, n)]))).toEqual(Object.fromEntries(KEPT.map((n) => [n, count(sender, n)])));
    expect(status.position.concept_id).toBe('states');
    expect(status.profile.goal).toBe(BUILT_FOR.goal);
    expect('imported' in status).toBe(false);
    expect([...tasks.values()].some((t) => (t.history ?? []).some((h: Doc) => h.action === 'assess'))).toBe(true);
    expect([...records(docs, 'memory').values()].some((e) => e.status === 'confirmed')).toBe(true);
    return;
  }

  // Started fresh: marked as shared, with the sender's goal as a note and nothing of their own learning.
  expect(status.imported).toBeTruthy();
  expect(status.built_for).toEqual(BUILT_FOR);
  expect(status.profile).toBeFalsy();
  expect(status.position).toBeFalsy();
  const notes = mode === 'fresh-with-notes';
  for (const namespace of SENDERS) {
    if (notes && (namespace === 'annotations' || namespace === 'web_branches')) continue;
    expect([namespace, count(docs, namespace) ?? 0]).toEqual([namespace, 0]);
  }
  if (notes) {
    const kept = [...records(docs, 'annotations').values()];
    expect(kept.map((a) => a.note || '').sort()).toEqual(['', '', 'Compare with classical intensities.']);
    expect(kept.every((a) => a.from_sender)).toBe(true);
    const [question] = [...records(docs, 'web_branches').values()];
    expect(question.question).toBe('Why is the cross term 2 Re(a* b)?');
    expect(question.from_sender).toBe(true);
  }

  if (taken === 'route') {
    expect([lessons.size, tasks.size, streams.size]).toEqual([0, 0, 0]);
    return;
  }

  expect([...lessons.values()].map((l) => l.concept_id).sort()).toEqual(['paths', 'states']);
  const stepped = [...lessons.values()].find((l) => l.concept_id === 'paths')!;
  expect(stepped.steps.length).toBe(2);
  expect(stepped.steps[0].check).toBeTruthy();
  expect([...streams.values()].some((t) => (t.text ?? '').includes('Each path carries a complex amplitude'))).toBe(true);
  const sendersAnswers = notes ? ['branch:', 'reply:'] : [];
  for (const turn of streams.values()) {
    expect('prompt_snapshot' in turn).toBe(false);
    if (sendersAnswers.some((p) => turn.id.startsWith(p))) continue;
    expect(['recap:', 'preparation-', 'practice-', 'branch:', 'reply:'].some((p) => turn.id.startsWith(p))).toBe(false);
    expect((turn.text ?? '').includes('<course-memory>')).toBe(false);
  }
  expect(tasks.size).toBeGreaterThan(0);
  for (const task of tasks.values()) {
    expect(['chapter_quiz', 'review']).not.toContain(task.origin);
    expect(task.history ?? []).toEqual([]);
    expect(task.status ?? 'pending').toBe('pending');
    expect('answer' in task).toBe(false);
  }
}

const modes = (level: string) => (level === 'everything' ? [...MODES] : ['fresh']);

describe('committed fixture packages', () => {
  for (const level of LEVELS) {
    for (const mode of modes(level)) {
      test(`package-1-${level} imports as ${mode}`, async () => {
        const library = tempDir('throughline-library-');
        await check(join(PACKAGES, `package-1-${level}.throughline`), level, mode, `1-${level}-${mode}`, library);
      });
    }
  }

  test('a package of an older course schema converts on import, keeping a backup of the old format', async () => {
    const old = fixtureCourse(5, join(tempDir(), 'quantum'));
    const file = join(tempDir(), 'old.throughline');
    const zip = new ZipWriter(file);
    const sources = new Db(join(old, 'course.sqlite3'), { readonly: true }).all<{ value: string }>("SELECT value FROM documents WHERE namespace = 'sources'").map((r) => JSON.parse(r.value));
    zip.add('manifest.json', Buffer.from(JSON.stringify({ format: 1, level: 'everything', schema: 5, name: 'quantum', title: 'Introductory Quantum Mechanics' })));
    zip.add('course.sqlite3', readFileSync(join(old, 'course.sqlite3')));
    for (const s of sources) zip.add(`sources/${s.id}/${s.revision}`, readFileSync(join(old, 'sources', s.id, s.revision)));
    zip.close();
    const imported = await importPackage(file, tempDir('throughline-library-'));
    expect([imported.mode, imported.title, imported.sources]).toEqual(['continue', 'Introductory Quantum Mechanics', 1]);
    expect(existsSync(join(imported.path, 'backups/course-format-5.sqlite3'))).toBe(true);
    expect((await op(imported.path, { op: 'course.status' })).course.title).toBe('Introductory Quantum Mechanics');
  });

  test('inspect shows what a package holds and how it may be taken', () => {
    expect(inspectPackage(join(PACKAGES, 'package-1-everything.throughline'))).toEqual({
      level: 'everything',
      title: 'Introductory Quantum Mechanics',
      name: 'quantum',
      language: null,
      contents: { lessons: 2, exercises: 4, notes: 3, questions: 1, evidence: 4 },
      built_for: null,
      sources: 1,
      modes: ['continue', 'fresh', 'fresh-with-notes'],
    });
    expect(inspectPackage(join(PACKAGES, 'package-1-route.throughline')).modes).toEqual(['fresh']);
  });

  test("an import without a name takes the package's, made unique; a taken name is refused", async () => {
    const library = tempDir('throughline-library-');
    const file = join(PACKAGES, 'package-1-route.throughline');
    expect((await importPackage(file, library)).name).toBe('quantum');
    expect((await importPackage(file, library)).name).toBe('quantum-2');
    await expect(importPackage(file, library, { name: 'quantum' })).rejects.toMatchObject({ code: 'course_exists' });
    await expect(importPackage(file, library, { mode: 'continue' })).rejects.toMatchObject({ code: 'invalid_request' });
    expect(existsSync(join(library, '.throughline/imports')) ? require('node:fs').readdirSync(join(library, '.throughline/imports')) : []).toEqual([]);
  });
});

describe('exporting a converted course', () => {
  test('each level imports at its level', async () => {
    const sender = join(tempDir(), 'quantum');
    fixtureCourse(7, sender);
    convert(sender);
    for (const level of LEVELS) {
      const file = join(tempDir(), `${level}.throughline`);
      const exported = await exportCourse(sender, file, level);
      expect([exported.level, exported.title, exported.sources]).toEqual([level, 'Introductory Quantum Mechanics', 1]);
      const library = tempDir('throughline-library-');
      for (const mode of modes(level)) await check(file, level, mode, `now-${level}-${mode}`, library);
    }
  });

  test('everything, imported to continue, gives back every document (with source paths stripped)', async () => {
    const sender = join(tempDir(), 'quantum');
    fixtureCourse(7, sender);
    convert(sender);
    const before = documents(sender);
    for (const ns of ['sources', 'source_revisions']) {
      for (const [key, doc] of before.get(ns) ?? []) before.get(ns)!.set(key, stripPaths(doc));
    }
    const file = join(tempDir(), 'everything.throughline');
    await exportCourse(sender, file, 'everything');
    const library = tempDir('throughline-library-');
    const imported = await importPackage(file, library, { mode: 'continue' });
    const after = documents(imported.path);
    const metadata = (docs: Map<string, Map<string, Doc>>) => docs.get('course')!.get('metadata')!;
    expect(metadata(after).id).not.toBe(metadata(before).id);
    metadata(after).id = metadata(before).id;
    expect(after).toEqual(before);
    for (const [namespace, docs] of before)
      for (const [key, doc] of docs) expect([namespace, key, JSON.stringify(after.get(namespace)!.get(key))]).toEqual([namespace, key, JSON.stringify(doc)]);
  });

  test('export strips source paths at every share level, and imported sources still open', async () => {
    const sender = join(tempDir(), 'quantum');
    fixtureCourse(7, sender);
    convert(sender);
    // Add a PDF registered with `converted_from` so both `path` and `converted_from.path` are checked.
    const extraDir = tempDir('throughline-sender-files-');
    const deck = join(extraDir, 'lecture-2.pptx');
    writeFileSync(deck, Buffer.from('PK\x03\x04 slides', 'latin1'));
    const pdf = join(extraDir, 'lecture-2.pdf');
    writePdf(pdf, [['Lecture 2: Superposition', 'Two paths reach the detector.']]);
    const registered = (await op(sender, { op: 'source.register', path: pdf, converted_from: deck })).source as Doc;

    for (const level of LEVELS) {
      const file = join(tempDir(), `${level}.throughline`);
      await exportCourse(sender, file, level);
      const { rows } = packagedRows(file);
      const seenPaths: string[] = [];
      for (const [namespace, key, value] of rows) {
        const paths = pathValues(JSON.parse(value));
        for (const p of paths) {
          expect([level, namespace, key, p.includes('/') || p.includes('\\')]).toEqual([level, namespace, key, false]);
          seenPaths.push(p);
        }
      }
      expect(seenPaths).toContain('notes.md');
      expect(seenPaths).toContain('lecture-2.pdf');
      expect(seenPaths).toContain('lecture-2.pptx');

      const library = tempDir('throughline-library-');
      const imported = await importPackage(file, library, { name: `imported-${level}` });
      const status = await op(imported.path, { op: 'course.status' });
      expect(status.sources.length).toBe(2);
      for (const source of status.sources as Doc[]) {
        expect(source.path.includes('/') || source.path.includes('\\')).toBe(false);
        const read = await op(imported.path, { op: 'source.read', source_id: source.id });
        expect((read.units as Doc[]).length).toBeGreaterThan(0);
      }
      const opened = new Course('test', imported.path);
      try {
        const view = await sourceView(opened, 'test', registered.id, registered.revision, 'page-1');
        expect(view.title).toBe('lecture-2.pdf');
        expect(view.converted_from).toBe('lecture-2.pptx');
        expect(view.pages).toBe(1);
      } finally {
        opened.close();
      }
    }
  });

  test.skipIf(!hasPython)("matches the Python app's export of the same course: manifest and every packaged document", async () => {
    // Both export a course at the same path, so the stored source paths agree: Python from the old-format fixture, the
    // port from it converted.
    const pristine = fixtureCourse(7, join(tempDir(), 'quantum'));
    const copy = join(tempDir(), 'pristine');
    cpSync(pristine, copy, { recursive: true });
    const pythonOut = tempDir('throughline-python-export-');
    const run = spawnSync(PYTHON, [join(REPO, 'app/scripts/python-export.py'), pristine, pythonOut], {
      encoding: 'utf8',
      env: { ...process.env, TZ: Intl.DateTimeFormat().resolvedOptions().timeZone },
    });
    if (run.status !== 0) throw new Error(run.stderr);
    const python = JSON.parse(run.stdout) as Record<string, Doc>;
    rmSync(pristine, { recursive: true, force: true });
    cpSync(copy, pristine, { recursive: true });
    convert(pristine);
    for (const level of LEVELS) {
      const file = join(tempDir(), `${level}.throughline`);
      const ours = await exportCourse(pristine, file, level);
      const { path: _a, size: _b, ...portResult } = ours as Doc;
      const { path: _c, size: _d, ...pythonResult } = python[level];
      expect(portResult).toEqual(pythonResult);
      const theirs = packagedRows(join(pythonOut, `${level}.throughline`));
      const mine = packagedRows(file);
      expect(mine.names).toEqual(theirs.names);
      const { throughline: _e, ...manifest } = mine.manifest;
      const { throughline: _f, ...expected } = theirs.manifest;
      expect(JSON.stringify(manifest)).toBe(JSON.stringify(expected));
      // Every document, parsed and as text.
      // The 0.x Python reference still keeps full source paths in packages, whereas 1.0 strips source paths to their
      // file names at every share level (ADR 0020); normalise Python's source records the same way before comparing.
      expect(mine.rows.map(([n, k]) => `${n}/${k}`)).toEqual(theirs.rows.map(([n, k]) => `${n}/${k}`));
      const text = new Map(theirs.rows.map(([n, k, v]) => [`${n}/${k}`, v]));
      for (const [namespace, key, value] of mine.rows) {
        let other = text.get(`${namespace}/${key}`)!;
        if (namespace === 'course' && key === 'imported') continue;
        if (namespace === 'sources' || namespace === 'source_revisions') other = pyDumps(stripPaths(JSON.parse(other)));
        expect([level, namespace, key, JSON.parse(value)]).toEqual([level, namespace, key, JSON.parse(other)]);
        expect([level, namespace, key, value]).toEqual([level, namespace, key, other]);
      }
    }
  });
});

describe('sharing', () => {
  test("strip removes the teacher's blocks as throughline/memory.py does", () => {
    expect(stripMemory('Text.\n\n<course-memory>{"entries": []}</course-memory>')).toBe('Text.');
    expect(stripMemory('A <course-change>{"request": "x"}</course-change> B')).toBe('A B');
    expect(stripMemory('Cut <key-points>{"points": [')).toBe('Cut');
    expect(stripMemory('Cut <key-points>open\n')).toBe('Cut\n');
  });

  test('sharing a shared course again changes nothing', () => {
    const folder = fixtureCourse(7);
    convert(folder);
    const db = new Db(join(folder, 'course.sqlite3'), { readonly: true });
    const rows = oldDocuments(db);
    db.close();
    for (const level of LEVELS) {
      const once = share(rows, level);
      expect(share(once, level).sort()).toEqual([...once].sort());
    }
  });

  test('share strips Unix and Windows source paths in sources and source_revisions at every level', () => {
    const rows: Row[] = [
      ['sources', 'src-unix', pyDumps({ id: 'src-unix', path: '/Users/alice/Documents/lecture.pdf', revision: 'rev1', converted_from: { path: '/Users/alice/Slides/lecture.pptx', revision: 'orig1' } })],
      ['source_revisions', 'src-unix:rev1', pyDumps({ source_id: 'src-unix', revision: 'rev1', path: '/Users/alice/Documents/lecture.pdf', converted_from: { path: '/Users/alice/Slides/lecture.pptx', revision: 'orig1' }, units: [] })],
      ['sources', 'src-win', pyDumps({ id: 'src-win', path: 'C:\\Users\\alice\\Documents\\notes.pdf', revision: 'rev2', converted_from: { path: 'C:\\Users\\alice\\Slides\\deck.pptx', revision: 'orig2' } })],
      ['source_revisions', 'src-win:rev2', pyDumps({ source_id: 'src-win', revision: 'rev2', path: 'C:\\Users\\alice\\Documents\\notes.pdf', converted_from: { path: 'C:\\Users\\alice\\Slides\\deck.pptx', revision: 'orig2' }, units: [] })],
    ];
    for (const level of LEVELS) {
      const shared = grouped(share(rows, level));
      expect(shared.get('sources')!.get('src-unix')).toMatchObject({ path: 'lecture.pdf', converted_from: { path: 'lecture.pptx', revision: 'orig1' } });
      expect(shared.get('source_revisions')!.get('src-unix:rev1')).toMatchObject({ path: 'lecture.pdf', converted_from: { path: 'lecture.pptx', revision: 'orig1' } });
      expect(shared.get('sources')!.get('src-win')).toMatchObject({ path: 'notes.pdf', converted_from: { path: 'deck.pptx', revision: 'orig2' } });
      expect(shared.get('source_revisions')!.get('src-win:rev2')).toMatchObject({ path: 'notes.pdf', converted_from: { path: 'deck.pptx', revision: 'orig2' } });
    }
  });
});

describe('a lesson a package brought written (ADR 0020)', () => {
  /** The fixture course at Route and lessons, exported and imported again, open with a fake teacher. */
  async function shared() {
    const sender = fixtureCourse(7, join(tempDir(), 'quantum'));
    convert(sender);
    const file = join(tempDir(), 'lessons.throughline');
    await exportCourse(sender, file, 'lessons');
    const imported = await importPackage(file, tempDir('throughline-library-'));
    const course = new Course('test', imported.path);
    const model = new Scripted();
    const teacher = new Teacher(course, model);
    const lesson = course.records.lessons('paths')[0] as Doc;
    const written = lesson.steps.map((s: Doc) => s.written) as string[];
    expect(written.length).toBe(2);
    const close = async () => {
      await teacher.close();
      course.close();
    };
    return { course, model, teacher, lesson, written, close };
  }
  const mainline = (course: Course) => course.records.briefTurns().filter((t) => t.channel === 'mainline').map((t) => t.id);

  test('Start and Continue reveal its steps with no model call, and a retried request returns the same step', async () => {
    const { course, model, teacher, lesson, written, close } = await shared();
    expect(mainline(course)).toEqual([]);
    const first = teacher.startLesson({ id: 'start' }) as Doc;
    expect([first.turn.id, first.turn.status, first.created, first.prepared]).toEqual([written[0], 'completed', true, true]);
    expect(course.records.setting<Doc>('position')!.concept_id).toBe('paths');
    const again = teacher.startLesson({ id: 'start' }) as Doc;
    expect([again.turn.id, again.created]).toEqual([written[0], false]);
    const second = teacher.continueLesson(lesson.id, { id: 'continue' }) as Doc;
    expect([second.turn.id, second.prepared]).toEqual([written[1], true]);
    expect((teacher.continueLesson(lesson.id, { id: 'continue' }) as Doc).turn.id).toBe(written[1]);
    await teacher.idle();
    expect(model.prompts.length).toBe(0);
    expect(mainline(course).sort()).toEqual([...written].sort());
    // Each reveal records the learner's request and the teacher's reply, as a revealed prepared step does.
    for (const id of written) for (const role of ['stream-user:', 'stream:']) expect(course.records.interaction(role + id)).toBeTruthy();
    const after = course.records.lessons('paths') as Doc[];
    expect(after.map((l) => [l.id, l.replaced_by])).toEqual([[lesson.id, undefined]]);
    expect(after[0].steps.every((s: Doc) => s.turn_id && !('written' in s))).toBe(true);
    await close();
  });

  test('after the last written step, the teacher writes the next one ahead', async () => {
    const { course, model, teacher, lesson, written, close } = await shared();
    course.write((r) => r.saveLesson({ ...lesson, steps: [...lesson.steps, { title: 'Probability', added: false }] }));
    teacher.startLesson({ id: 'start' });
    await teacher.idle();
    expect(model.prompts.length).toBe(0);
    teacher.continueLesson(lesson.id, { id: 'continue' });
    await teacher.idle();
    expect(model.prompts.length).toBe(1);
    expect(model.prompts[0].request).toContain('This reply teaches step 3');
    expect(course.records.lesson(lesson.id)!.prepared).toBeTruthy();
    expect(mainline(course).sort()).toEqual([...written].sort());
    await close();
  });

  test('a request of the learner gets a new lesson that replaces the written one', async () => {
    const { course, model, teacher, lesson, close } = await shared();
    const started = teacher.startLesson({ id: 'mine', prompt: 'Only the interference term' }) as Doc;
    expect([started.turn.id, started.turn.status]).toEqual(['mine', 'running']);
    await teacher.idle();
    expect(course.records.lesson(lesson.id)!.replaced_by).toBe('mine');
    expect(model.prompts[0].request).toContain('Only the interference term');
    // Nothing of the written lesson was shown, so this is the learner's first lesson here.
    expect(model.prompts[0].request).toContain('This is the first lesson of the chapter');
    expect(model.prompts[0].request).not.toContain('which they have studied before');
    await close();
  });
});

describe('refused packages', () => {
  const library = () => tempDir('throughline-library-');

  /** A copy of a fixture package with its entries changed. */
  function remade(change: (entries: Map<string, Buffer>) => void): string {
    const zip = new ZipReader(join(PACKAGES, 'package-1-route.throughline'));
    const entries = new Map(zip.entries.map((e) => [e.filename, zip.read(e)]));
    zip.close();
    change(entries);
    const file = join(tempDir(), 'remade.throughline');
    const out = new ZipWriter(file);
    for (const [name, data] of entries) out.add(name, data);
    out.close();
    return file;
  }
  const manifestOf = (entries: Map<string, Buffer>) => JSON.parse(entries.get('manifest.json')!.toString('utf8'));

  async function refused(file: string, code: string) {
    const root = library();
    let error: unknown;
    try {
      await importPackage(file, root, { name: 'refused' });
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(OperationError);
    expect((error as OperationError).code).toBe(code);
    expect(existsSync(join(root, 'refused'))).toBe(false);
    const imports = join(root, '.throughline/imports');
    expect(existsSync(imports) ? require('node:fs').readdirSync(imports) : []).toEqual([]);
  }

  test('a source whose bytes do not match its hash', async () => {
    await refused(remade((entries) => {
      const name = [...entries.keys()].find((n) => n.startsWith('sources/'))!;
      entries.set(name, Buffer.from('tampered'));
    }), 'invalid_package');
  });

  test('an entry outside what a package may hold', async () => {
    await refused(remade((entries) => entries.set('../escape.txt', Buffer.from('x'))), 'invalid_package');
    await refused(remade((entries) => entries.set('notes.txt', Buffer.from('x'))), 'invalid_package');
  });

  test('a missing source file', async () => {
    await refused(remade((entries) => {
      for (const name of [...entries.keys()]) if (name.startsWith('sources/')) entries.delete(name);
    }), 'invalid_package');
  });

  test('a newer package format', async () => {
    await refused(remade((entries) => entries.set('manifest.json', Buffer.from(JSON.stringify({ ...manifestOf(entries), format: 2 })))), 'package_too_new');
    await refused(remade((entries) => entries.set('manifest.json', Buffer.from(JSON.stringify({ ...manifestOf(entries), level: 'all' })))), 'package_too_new');
  });

  test('a newer course schema', async () => {
    await refused(remade((entries) => entries.set('manifest.json', Buffer.from(JSON.stringify({ ...manifestOf(entries), schema: 8 })))), 'course_too_new');
  });

  test('an unreadable manifest or database, and a file that is no zip', async () => {
    await refused(remade((entries) => entries.set('manifest.json', Buffer.from('{"format": "1"}'))), 'invalid_package');
    await refused(remade((entries) => entries.set('course.sqlite3', Buffer.from('not a database'))), 'invalid_package');
    const file = join(tempDir(), 'plain.throughline');
    writeFileSync(file, 'not a zip');
    await refused(file, 'invalid_package');
  });

  test('a database whose course has no title', async () => {
    await refused(remade((entries) => {
      const db = join(tempDir(), 'c.sqlite3');
      writeFileSync(db, entries.get('course.sqlite3')!);
      const opened = new Db(db);
      opened.run("DELETE FROM documents WHERE namespace = 'course' AND key = 'metadata'");
      opened.exec('PRAGMA journal_mode = DELETE');
      opened.close();
      entries.set('course.sqlite3', readFileSync(db));
    }), 'invalid_package');
  });
});

describe('the commands', () => {
  function capture() {
    const lines: string[] = [];
    const errors: string[] = [];
    return { io: { out: (t: string) => lines.push(t), err: (t: string) => errors.push(t), stdin: () => '' }, lines, errors };
  }

  test('export and import print the results the Python commands printed', async () => {
    const root = process.env.THROUGHLINE_HOME!;
    const first = capture();
    expect(await main(['import', join(PACKAGES, 'package-1-everything.throughline'), '--name', 'shared', '--keep-notes'], first.io)).toBe(0);
    const imported = JSON.parse(first.lines[0]);
    expect(imported).toEqual({ ok: true, result: { name: 'shared', path: join(root, 'shared'), title: 'Introductory Quantum Mechanics', level: 'everything', mode: 'fresh-with-notes', sources: 1 } });

    const out = join(tempDir(), 'shared.throughline');
    const second = capture();
    expect(await main(['export', 'shared', '--out', out, '--level=lessons'], second.io)).toBe(0);
    expect(second.lines[0]).toMatch(/^\{"ok": true, "result": \{"path": .*, "size": \d+, "level": "lessons", "title": "Introductory Quantum Mechanics", "sources": 1, "contents": \{"lessons": 2, "exercises": 2, "notes": 0, "questions": 0, "evidence": 0\}\}\}$/);

    const third = capture();
    expect(await main(['import', out, '--name', 'shared'], third.io)).toBe(1);
    expect(JSON.parse(third.lines[0]).error.code).toBe('course_exists');

    const fourth = capture();
    expect(await main(['export', 'shared', '--level', 'all'], fourth.io)).toBe(2);
    expect(fourth.errors.join('\n')).toContain("invalid choice: 'all'");

    const fifth = capture();
    expect(await main(['export', 'missing-course', '--out', join(tempDir(), 'x.throughline')], fifth.io)).toBe(1);
    expect(JSON.parse(fifth.lines[0]).error.code).toBe('unknown_course');
  });
});

describe('the package routes', () => {
  test('upload, inspect, import and drop a package; share a course at each level', async () => {
    const { CourseServer } = await import('../core/server/server');
    const { localSeams } = await import('../local/seams');
    const { LibraryCourses } = await import('../local/library/routes');
    const { packageRoutes } = await import('../local/library/package-routes');
    const { Scripted } = await import('./scripted');
    const root = tempDir('throughline-library-');
    fixtureCourse(4, join(root, 'old-course')); // shared from the library: converted first
    const courses = new LibraryCourses([], root);
    const server = new CourseServer(localSeams(courses, new Scripted()));
    packageRoutes(server.app as any, courses);
    const call = (path: string, init?: RequestInit) => server.app.fetch(new Request('http://127.0.0.1' + path, init));
    const json = (method: string, body: unknown) => ({ method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

    const uploaded = await call('/api/library/packages', { method: 'POST', body: readFileSync(join(PACKAGES, 'package-1-everything.throughline')) });
    const view = (await uploaded.json()) as Doc;
    expect(view).toMatchObject({ level: 'everything', title: 'Introductory Quantum Mechanics', name: 'quantum', sources: 1, modes: ['continue', 'fresh', 'fresh-with-notes'] });
    expect(view.token).toMatch(/^[0-9a-f]{32}$/);
    expect(existsSync(join(root, '.throughline/packages', view.token + '.throughline'))).toBe(true);
    const made = await call(`/api/library/packages/${view.token}`, json('POST', { mode: 'fresh', name: null }));
    expect(await made.json()).toEqual({ name: 'quantum', title: 'Introductory Quantum Mechanics' });
    expect(existsSync(join(root, '.throughline/packages', view.token + '.throughline'))).toBe(false);
    expect((await call(`/api/library/packages/${view.token}`, json('POST', { mode: 'fresh' }))).status).toBe(404);

    const again = (await (await call('/api/library/packages', { method: 'POST', body: readFileSync(join(PACKAGES, 'package-1-route.throughline')) })).json()) as Doc;
    expect(again.name).toBe('quantum-2');
    expect(await (await call(`/api/library/packages/${again.token}`, { method: 'DELETE' })).json()).toEqual({ dropped: true });
    const bad = await call('/api/library/packages', { method: 'POST', body: 'not a zip' });
    expect([bad.status, ((await bad.json()) as Doc).error.code]).toEqual([409, 'invalid_package']);

    const levels = (await (await call('/api/library/courses/old-course/package')).json()) as Doc;
    expect(levels.name).toBe('old-course');
    expect(Object.keys(levels.levels)).toEqual(['route', 'lessons', 'everything']);
    expect(levels.levels.route).toEqual({ lessons: 0, exercises: 0, notes: 0, questions: 0, evidence: 0 });
    const download = await call('/api/library/courses/old-course/package/lessons');
    expect(download.headers.get('content-disposition')).toBe('attachment; filename="old-course.throughline"');
    const file = join(tempDir(), 'downloaded.throughline');
    writeFileSync(file, Buffer.from(await download.arrayBuffer()));
    expect(inspectPackage(file)).toMatchObject({ level: 'lessons', name: 'old-course', modes: ['fresh'] });
    await server.close();
  });
});
