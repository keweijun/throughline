// Old formats 1-6, brought to format 7 in memory before conversion: ports of the six migrations in
// throughline/migrations.py (ADR 0007), applied to the parsed documents instead of the database. Each step does what
// its Python original does, in the same order, so a course converted from format N holds what the Python app would
// have made of it by opening it: tests/upgrades.test.ts runs both on every fixture in tests/fixtures/courses and
// compares every document, key order included.
//
// Python's truthiness (`a or b`, `if x`) and dict order are kept: new keys go last, an existing key keeps its place.

import { pyDumps, type Doc } from '../db/record';

/** The documents of an old course: parsed ones by namespace, and the namespaces stored as text (frozen payloads). */
export interface OldCourse {
  docs: Map<string, Map<string, unknown>>;
  /** Namespaces the converter keeps as their original text (stream_snapshots, preparation_payloads). */
  text: Map<string, Map<string, string>>;
  /** Namespaces stored as text, so a step writing one stores its text. */
  textual: Set<string>;
}

const isDoc = (v: unknown): v is Doc => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Python's truthiness. */
function truthy(v: unknown): boolean {
  if (v === null || v === undefined || v === false || v === 0 || v === '') return false;
  if (Array.isArray(v)) return v.length > 0;
  if (isDoc(v)) return Object.keys(v).length > 0;
  return true;
}
const or = (a: unknown, b: unknown) => (truthy(a) ? a : b);
/** `isinstance(v, (int, float))`: bool counts, as in Python. */
const isNumber = (v: unknown) => typeof v === 'number' || typeof v === 'boolean';
const byteOrder = (a: string, b: string) => Buffer.compare(Buffer.from(a), Buffer.from(b));

/** The Store operations the migrations use, over the in-memory documents. */
class Store {
  constructor(private course: OldCourse) {}
  get(namespace: string, key: string): Doc | undefined {
    if (this.course.textual.has(namespace)) {
      const text = this.course.text.get(namespace)?.get(key);
      return text === undefined ? undefined : (JSON.parse(text) as Doc);
    }
    return this.course.docs.get(namespace)?.get(key) as Doc | undefined;
  }
  put(namespace: string, key: string, value: unknown): void {
    if (this.course.textual.has(namespace)) {
      let space = this.course.text.get(namespace);
      if (!space) this.course.text.set(namespace, (space = new Map()));
      space.set(key, pyDumps(value));
      return;
    }
    let space = this.course.docs.get(namespace);
    if (!space) this.course.docs.set(namespace, (space = new Map()));
    space.set(key, value);
  }
  /** The namespace's documents ordered by key (SQLite's binary order), as copies, like decoded rows. */
  list(namespace: string): Doc[] {
    const space = this.course.docs.get(namespace);
    if (!space) return [];
    return [...space.keys()].sort(byteOrder).map((k) => structuredClone(space.get(k)) as Doc);
  }
  delete(namespace: string, key: string): void {
    this.course.docs.get(namespace)?.delete(key);
  }
}

// ---- 1 → 2: slim_selected_lectures ----------------------------------------------------------------------------

/** What a side question keeps of the lesson its passage came from (migrations.lecture_excerpt). */
function lectureExcerpt(turn: Doc): Doc {
  const snapshot = or(turn.prompt_snapshot, {}) as Doc;
  const context = or(snapshot.context, {}) as Doc;
  const concept = or(context.concept, {}) as Doc;
  return {
    id: turn.id,
    concept_id: or(turn.concept_id, concept.id) ?? null,
    title: or(turn.title, concept.title) ?? null,
    status: turn.status ?? null,
    text: or(or(turn.final_text, turn.text), ''),
    source_refs: 'source_refs' in turn ? turn.source_refs : [],
  };
}

function slimSelectedLectures(store: Store): void {
  const slim = (branch: Doc) => {
    const selected = branch.selected_lecture;
    if (isDoc(selected) && 'prompt_snapshot' in selected) {
      branch.selected_lecture = lectureExcerpt(selected);
      return true;
    }
    return false;
  };
  for (const branch of store.list('web_branches')) if (slim(branch)) store.put('web_branches', branch.id as string, branch);
  for (const turn of store.list('streams')) {
    const branch = (or(turn.prompt_snapshot, {}) as Doc).branch;
    if (isDoc(branch) && slim(branch)) store.put('streams', turn.id as string, turn);
  }
}

// ---- 2 → 3: group_flat_routes -----------------------------------------------------------------------------------

/** curriculum.whole_course_chapter: a route saved without chapters is one chapter titled after the course. */
function wholeCourseChapter(store: Store, route: unknown): Doc {
  const metadata = or(store.get('course', 'metadata'), {}) as Doc;
  return { id: 'course', title: or(metadata.title, 'Course'), concept_ids: typeof route === 'string' ? [...route] : [...(route as unknown[])] };
}

function groupFlatRoutes(store: Store): void {
  const model = store.get('curriculum', 'model');
  if (isDoc(model) && truthy(model.route) && !truthy(model.chapters)) {
    model.chapters = [wholeCourseChapter(store, model.route)];
    store.put('curriculum', 'model', model);
  }
}

// ---- 3 → 4: date_assessments ------------------------------------------------------------------------------------

function dateAssessments(store: Store): void {
  for (const item of store.list('evidence')) {
    if (!('assessment_id' in item) || 'assessed_at' in item || !String(item.id).startsWith('practice-evidence:')) continue;
    const turn = store.get('streams', String(item.id).slice('practice-evidence:'.length));
    if (turn && isNumber(turn.started_at)) {
      item.assessed_at = turn.started_at;
      store.put('evidence', item.id as string, item);
    }
  }
}

// ---- 4 → 5: chapter_owned_recaps --------------------------------------------------------------------------------

function chapterOwnedRecaps(store: Store): void {
  const chapters = (or((or(store.get('curriculum', 'model'), {}) as Doc).chapters, []) as Doc[]) ?? [];
  const owner = (conceptId: unknown) => {
    const found = chapters.find((c) => ((c.concept_ids as unknown[] | undefined) ?? []).includes(conceptId));
    return found ? (found.id as string) : null;
  };
  for (const turn of store.list('streams')) {
    if (!String(turn.id).startsWith('recap:') || truthy(turn.chapter_id)) continue;
    const chapter = owner(turn.concept_id);
    const snapshot = or(turn.prompt_snapshot, {}) as Doc;
    const frozen = (or((or(snapshot.context, {}) as Doc).chapter, {}) as Doc).id ?? null;
    if (chapter && (frozen === null || frozen === chapter)) {
      turn.chapter_id = chapter;
      store.put('streams', turn.id as string, turn);
    }
  }
  for (const job of store.list('practice_jobs')) {
    if (job.purpose !== 'recap') continue;
    job.purpose = 'chapter_quiz';
    const chapter = owner(job.concept_id);
    if (chapter) Object.assign(job, { chapter_id: chapter, quiz_id: job.id, earlier: [] });
    store.put('practice_jobs', job.id as string, job);
  }
  for (const task of store.list('practice_tasks')) {
    if (task.origin !== 'recap') continue;
    task.origin = 'chapter_quiz';
    const chapter = owner(task.concept_id);
    if (chapter) Object.assign(task, { chapter_id: chapter, quiz_id: beforeLastColon(task.id as string) });
    store.put('practice_tasks', task.id as string, task);
  }
}

/** `text.rsplit(':', 1)[0]` */
function beforeLastColon(text: string): string {
  const index = text.lastIndexOf(':');
  return index < 0 ? text : text.slice(0, index);
}

// ---- 5 → 6: review_sets -----------------------------------------------------------------------------------------

/** `datetime.fromtimestamp(seconds).date().isoformat()`: the local calendar day, as the Python app computed it. */
function localDay(seconds: number): string {
  const at = new Date(seconds * 1000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${String(at.getFullYear()).padStart(4, '0')}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`;
}

function reviewSets(store: Store): void {
  const dayOf = new Map<string, string>();
  for (const job of store.list('practice_jobs')) {
    if (job.purpose !== 'review' || truthy(job.set_id)) continue;
    const turn = (store.get('streams', job.id as string) ?? {}) as Doc;
    const started = isNumber(turn.started_at) ? Number(turn.started_at) : 0;
    const id = 'migrated-review:' + localDay(started);
    const found = store.get('review_sets', id);
    if (!found || started < (found.created_at as number)) store.put('review_sets', id, { id, kind: 'for_me', created_at: started === 0 && turn.started_at === false ? false : turn.started_at === true ? true : started });
    job.set_id = id;
    store.put('practice_jobs', job.id as string, job);
    dayOf.set(job.id as string, id);
  }
  for (const task of store.list('practice_tasks')) {
    if (truthy(task.set_id)) continue;
    if (task.origin === 'review') {
      let id = dayOf.get(beforeLastColon(task.id as string));
      if (!id) {
        id = 'migrated-review:' + localDay(0);
        if (!store.get('review_sets', id)) store.put('review_sets', id, { id, kind: 'for_me', created_at: 0 });
      }
      Object.assign(task, { set_id: id, tests_concept_ids: or(task.tests_concept_ids, [task.concept_id]), kind: 'apply' });
      store.put('practice_tasks', task.id as string, task);
    } else if (task.origin === 'chapter_quiz' && truthy(task.chapter_id) && truthy(task.quiz_id)) {
      const quiz = task.quiz_id as string;
      if (!store.get('review_sets', quiz))
        store.put('review_sets', quiz, {
          id: quiz,
          kind: 'chapter_quiz',
          chapter_id: task.chapter_id,
          scope: { chapter_ids: [task.chapter_id] },
          created_at: 'created_at' in task ? task.created_at : 0,
        });
      task.set_id = quiz;
      store.put('practice_tasks', task.id as string, task);
    }
  }
  for (const item of store.list('review_postponements')) store.delete('review_postponements', item.concept_id as string);
  const preferences = store.get('course', 'preferences');
  if (truthy(preferences) && 'daily_reviews' in preferences!)
    store.put('course', 'preferences', Object.fromEntries(Object.entries(preferences!).filter(([k]) => k !== 'daily_reviews')));
}

// ---- 6 → 7: separate_frozen_payloads ----------------------------------------------------------------------------

/** streaming.title: the title of the section a turn teaches, as its snapshot froze it. */
function turnTitle(turn: Doc): unknown {
  const snapshot = or(turn.prompt_snapshot, {}) as Doc;
  return (or((or(snapshot.context, {}) as Doc).concept, {}) as Doc).title;
}

function separateFrozenPayloads(store: Store): void {
  for (const turn of store.list('streams')) {
    const attempts = ((turn.attempts as Doc[] | undefined) ?? []) as Doc[];
    if (!('prompt_snapshot' in turn) && !attempts.some((a) => 'prompt_snapshot' in a)) continue;
    if (truthy(turnTitle(turn)) && !('title' in turn)) turn.title = turnTitle(turn);
    // streaming.save
    const slim: Doc = {};
    for (const [k, v] of Object.entries(turn)) if (k !== 'prompt_snapshot') slim[k] = v;
    if ('attempts' in turn) slim.attempts = attempts.map((a) => Object.fromEntries(Object.entries(a).filter(([k]) => k !== 'prompt_snapshot')));
    const cold: Doc = { id: turn.id, attempts: attempts.map((a) => ('prompt_snapshot' in a ? a.prompt_snapshot : null)) };
    if ('prompt_snapshot' in turn) cold.prompt_snapshot = turn.prompt_snapshot;
    store.put('stream_snapshots', turn.id as string, cold);
    store.put('streams', turn.id as string, slim);
  }
  for (const job of store.list('preparation_jobs')) {
    if (!('snapshot' in job) && !('content' in job)) continue;
    // preparation.save
    const slim: Doc = {};
    for (const [k, v] of Object.entries(job)) if (k !== 'snapshot' && k !== 'content') slim[k] = v;
    if ('snapshot' in job) {
      const snapshot = job.snapshot as Doc;
      if (!isDoc(snapshot) || !('fingerprint' in snapshot)) throw new Error(`preparation_jobs/${job.id}: a snapshot without a fingerprint`);
      slim.fingerprint = snapshot.fingerprint;
      slim.language = 'language' in snapshot ? snapshot.language : 'en';
    }
    const payload: Doc = { id: job.id };
    for (const k of ['snapshot', 'content']) if (k in job) payload[k] = job[k];
    store.put('preparation_payloads', job.id as string, payload);
    store.put('preparation_jobs', job.id as string, slim);
  }
}

/** One step per old format: STEPS[n] brings a course from format n to n + 1. */
const STEPS: Record<number, (store: Store) => void> = {
  1: slimSelectedLectures,
  2: groupFlatRoutes,
  3: dateAssessments,
  4: chapterOwnedRecaps,
  5: reviewSets,
  6: separateFrozenPayloads,
};

/** Brings an old course from `format` to format 7 in place, as migrations.upgrade would, and marks it format 7. */
export function upgrade(course: OldCourse, format: number): void {
  const store = new Store(course);
  for (let step = format; step < 7; step++) STEPS[step](store);
  if (format < 7) store.put('course', 'schema', { version: 7 });
}
