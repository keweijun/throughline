// Durable exercises and provenance-backed teacher assessments (throughline/practice.py).

import type { Doc } from '../db/record';
import { OperationError, type Records } from '../course/records';
import { context as curriculumContext, recordInteraction, sourceUnit, validateConcept, type Plan } from '../course/operations';
import { partCount, partStatuses } from '../course/exercises';
import { SKIP_PREFERENCES, suggestFromSkips } from '../course/memory';
import { pyShuffle } from '../course/pyrandom';
import { pyLen, pySlice, pyStrip } from '../course/pystr';
import { validateImages } from './branches';
import { OPERATIONS as EVIDENCE_OPS, PART_STATUSES, assess as evidenceAssess, record as evidenceRecord } from './evidence';
import { recordResult } from './handoffs';
import { get, isDoc, now, pyEq, requireText, truthy } from './python';
import type { OpContext, Operations } from './registry';
import { MAX_NOTE as REVIEW_MAX_NOTE, MAX_QUESTIONS as REVIEW_MAX_QUESTIONS, chapterQuizSet, reviewable, scopeSections } from './review';

export const ACTIONS = ['generate', 'hint', 'steps', 'solution', 'assess', 'ask'] as const;
export const PURPOSES = ['review', 'chapter_quiz'] as const;
/** Earlier exercises a chapter quiz asks again, at most. */
const QUIZ_EARLIER = 3;
/** A request for different exercises may carry the learner's note on what should change (ADR 0011), at most this long. */
const MAX_NOTE = 1000;

/** An answer given only in attached images (images.py) is recorded with this text. */
export const IMAGE_ANSWER = '(Answer given in the attached images)';

export function sectionExercise(task: Doc): boolean {
  const origin = get(task, 'origin');
  return origin === 'source' || origin === 'self_created';
}

/** Statuses kept for the record only: never shown, counted or asked again. The teacher replaces exercises the learner
 * asked to swap; Codex retires ones it added that the learner never touched (ADR 0011). */
export const HIDDEN = ['replaced', 'retired'] as const;
/** Exercises Codex adds to a section in one request, at most: a sanity cap, not a target. */
const MAX_ADDED = 100;
const MAX_RETIRE_REASON = 300;

/** An exercise the teacher wrote that the learner has not touched: no answer, ask or help, not set aside or skipped.
 * Asking for different exercises replaces these; the course's own exercises are never replaced (ADR 0011). */
export function replaceable(task: Doc): boolean {
  return get(task, 'origin') === 'self_created' && get(task, 'status') === 'pending' && !truthy(get(task, 'history'));
}

/** The teacher's reply is not the JSON the practice prompt asked for; a model problem, not a course error. */
export class FormatError extends Error {}

const MAX_PART_LABEL = 40;
const MAX_CHECK_OPTIONS = 5;
const MAX_CHECK_TEXT = 1000;
const MAX_CHECK_TITLE = 200;

/** Each reason has the preference it suggests (ADR 0011). */
export const SKIP_REASONS: readonly string[] = Object.keys(SKIP_PREFERENCES.en);

const taskOf = (r: Records, id: string): Doc | null => (r.all('practice_tasks').get(id) as Doc | undefined) ?? null;
const jobOf = (r: Records, id: string): Doc | null => (r.all('practice_jobs').get(id) as Doc | undefined) ?? null;

// ---- parts, check questions and review questions (shared with drills.ts) -------------------------------------------

function checkText(value: unknown, limit = MAX_CHECK_TEXT): string {
  if (typeof value !== 'string' || !pyStrip(value) || pyLen(pyStrip(value)) > limit)
    throw new OperationError('invalid_check', `Check question text must be nonempty and at most ${limit} characters`);
  return pyStrip(value);
}

/** lessons._check (throughline/lessons.py): {idea, question, options: [{text, explanation}], correct}, options shuffled
 * once with Python's random.Random(seed). */
export function validateCheck(value: unknown, seed: string): Doc {
  if (!isDoc(value)) throw new OperationError('invalid_check', 'A check question is {idea, question, options, correct}');
  const options = get(value, 'options');
  const correct = get(value, 'correct');
  if (!Array.isArray(options) || options.length < 2 || options.length > MAX_CHECK_OPTIONS)
    throw new OperationError('invalid_check', `A check question has 2 to ${MAX_CHECK_OPTIONS} options`);
  if (typeof correct !== 'number' || !Number.isInteger(correct) || correct < 0 || correct >= options.length)
    throw new OperationError('invalid_check', 'correct must be the index of an option');
  const cleaned = options.map((option) => {
    if (!isDoc(option)) throw new OperationError('invalid_check', 'Each option is {text, explanation}');
    return { text: checkText(get(option, 'text'), MAX_CHECK_TITLE * 2), explanation: checkText(get(option, 'explanation')) };
  });
  if (new Set(cleaned.map((o) => o.text)).size < cleaned.length) throw new OperationError('invalid_check', 'Options repeat a text');
  const order = pyShuffle([...cleaned.keys()], seed);
  return {
    idea: checkText(get(value, 'idea'), MAX_CHECK_TITLE),
    question: checkText(get(value, 'question')),
    options: order.map((i) => cleaned[i]),
    correct: order.indexOf(correct),
  };
}

/** practice._part: a part is the text of what it asks, or {label?, text, concept_ids?} with a short label such as "(a)"
 * and, in a review question, the sections the part tests (ADR 0014). */
export function isValidPart(p: unknown): boolean {
  if (typeof p === 'string') return Boolean(pyStrip(p));
  if (!isDoc(p)) return false;
  if (Object.keys(p).some((k) => k !== 'label' && k !== 'text' && k !== 'concept_ids')) return false;
  const text = get(p, 'text');
  if (typeof text !== 'string' || !pyStrip(text)) return false;
  if ('label' in p) {
    const label = p.label;
    if (typeof label !== 'string') return false;
    const trimmed = pyStrip(label);
    if (!trimmed || pyLen(trimmed) > MAX_PART_LABEL) return false;
  }
  if ('concept_ids' in p) {
    const cids = p.concept_ids;
    if (!Array.isArray(cids) || !cids.every((c) => typeof c === 'string')) return false;
  }
  return true;
}

/** practice._check_parts. */
export function checkParts(q: Doc): void {
  if ('parts' in q && (!Array.isArray(q.parts) || !q.parts.length || !q.parts.every(isValidPart))) {
    throw new FormatError(`parts must list each part as nonempty text or {label, text} with a label of at most ${MAX_PART_LABEL} characters`);
  }
}

// Subquestion markers in an exercise written before exercises carried parts: （1） or （a） anywhere; (1) or (a) at a
// line start or after whitespace or punctuation, so that f(1) is not one; or "1." at a line start.
// Python's re uses Unicode \p{Nd} for \d, str.isspace() for \s, and only \n for re.M ^.
const PY_SPACE = '\\t\\n\\v\\f\\r\\x1c\\x1d\\x1e\\x1f \\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000';
const PART_MARK = new RegExp(
  `（(\\p{Nd}{1,2}|[a-h])）|(?:(?<=[${PY_SPACE}。；;，,：:])|^|(?<=\\n))\\((\\p{Nd}{1,2}|[a-h])\\)|(?:^|(?<=\\n))[ \\t]*(\\p{Nd}{1,2})[.、][ \\t]`,
  'gu',
);

/** The parts of a question that numbers its subquestions (1, 2, 3, ... or a, b, c, ...), else null. */
export function inferParts(question: string): Doc[] | null {
  const marks = [...question.matchAll(PART_MARK)];
  const keys = marks.map((m) => m[1] || m[2] || m[3]);
  const expected = keys.length && keys[0] === '1' ? keys.map((_, i) => String(i + 1)) : keys.map((_, i) => String.fromCharCode(97 + i));
  if (keys.length < 2 || keys.some((k, i) => k !== expected[i])) return null;
  const parts: Doc[] = [];
  for (let i = 0; i < marks.length; i++) {
    const m = marks[i];
    const start = m.index! + m[0].length;
    const end = i + 1 < marks.length ? marks[i + 1].index! : question.length;
    const text = pyStrip(question.slice(start, end));
    if (!text) return null;
    parts.push({ label: pyStrip(m[0]), text: pySlice(text, 200) });
  }
  return parts;
}

/** practice._review_questions: validates review questions over `allowed` sections; drops malformed recall questions
 * unless `strict` is true. */
export function reviewQuestions(
  r: Records,
  plan: Plan,
  value: Doc,
  result: Doc,
  opts: { strict?: boolean; allowed?: string[]; cap?: number } = {},
): Doc[] {
  const strict = opts.strict ?? false;
  const questions = get(result, 'questions');
  if (!Array.isArray(questions) || !questions.length) throw new FormatError('Expected a list of questions');
  const cap = opts.cap || REVIEW_MAX_QUESTIONS;
  if (strict && questions.length > cap) throw new FormatError(`At most ${cap} questions`);
  const allowed = opts.allowed ?? scopeSections(r, plan, (r.all('review_sets').get(value.set_id as string) as Doc | undefined) ?? {});
  const allowedSet = new Set(allowed);
  const kept: Doc[] = [];
  const slice = questions.slice(0, cap);
  for (let index = 0; index < slice.length; index++) {
    const q = slice[index];
    if (!isDoc(q) || typeof get(q, 'question') !== 'string' || !pyStrip(q.question as string)) throw new FormatError('question must be nonempty text');
    const rawTested = get(q, 'tests_concept_ids');
    if (!Array.isArray(rawTested) || !rawTested.length || rawTested.some((c) => typeof c !== 'string' || !allowedSet.has(c))) {
      throw new FormatError('tests_concept_ids must list sections this review may test: ' + allowed.join(', '));
    }
    const tested = [...new Set(rawTested as string[])];
    const kind = get(q, 'kind', 'apply');
    if (kind === 'recall') {
      let check: Doc;
      try {
        const idea = truthy(get(q, 'idea')) ? q.idea : pySlice(q.question as string, 200);
        check = validateCheck({ ...q, idea }, `${value.id}:${index}`);
      } catch (exc) {
        if (!(exc instanceof OperationError)) throw exc;
        if (strict) throw new FormatError(`Question ${index + 1}: ${exc.message}`);
        continue;
      }
      kept.push({
        kind: 'recall',
        question: check.question,
        idea: check.idea,
        options: check.options,
        correct: check.correct,
        tests_concept_ids: tested,
      });
      continue;
    }
    if (kind !== 'apply') throw new FormatError('kind must be apply or recall');
    checkParts(q);
    const parts = get(q, 'parts');
    if (
      truthy(parts) &&
      (parts as unknown[]).some(
        (p) => isDoc(p) && ((get(p, 'concept_ids', []) as string[]) ?? []).some((c) => !tested.includes(c)),
      )
    ) {
      throw new FormatError('A part may test only sections its question tests');
    }
    kept.push({
      kind: 'apply',
      question: q.question,
      tests_concept_ids: tested,
      ...(truthy(parts) ? { parts } : {}),
    });
  }
  if (strict) {
    // A paper's marks, as Codex gives them: kept with the question, shown beside it.
    for (let i = 0; i < Math.min(slice.length, kept.length); i++) {
      const q = slice[i] as Doc;
      const marks = get(q, 'marks');
      if (marks !== null && marks !== undefined) {
        if (typeof marks !== 'number' || !Number.isInteger(marks) || marks < 1 || marks > 100)
          throw new FormatError('marks is a whole number from 1 to 100');
        kept[i].marks = marks;
      }
    }
  }
  if (!kept.length) throw new FormatError('No usable question');
  return kept;
}

// ---- Python json.loads with matching JSONDecodeError messages ------------------------------------------------------

const HEX = /^[0-9a-fA-F]{4}$/;
const NUMBER_RE = /^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][-+]?[0-9]+)?/;
const ESCAPES: Record<string, string> = { '"': '"', '\\': '\\', '/': '/', b: '\b', f: '\f', n: '\n', r: '\r', t: '\t' };

/** Plain json.loads with CPython's JSONDecodeError messages (thrown as FormatError). Fast path uses JSON.parse. */
function pyJsonLoads(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    // Fall through to reproduce CPython's exact JSONDecodeError message (and NaN/Infinity if present).
  }
  const chars = [...text];
  const n = chars.length;
  let pos = 0;

  function fail(msg: string, at: number): never {
    let lineno = 1;
    let lastNl = -1;
    for (let i = 0; i < at; i++) {
      if (chars[i] === '\n') {
        lineno++;
        lastNl = i;
      }
    }
    const colno = at - lastNl;
    throw new FormatError(`${msg}: line ${lineno} column ${colno} (char ${at})`);
  }

  const skipWs = () => {
    while (pos < n && (chars[pos] === ' ' || chars[pos] === '\t' || chars[pos] === '\n' || chars[pos] === '\r')) pos++;
  };

  const startsWith = (literal: string): boolean => {
    if (pos + literal.length > n) return false;
    for (let i = 0; i < literal.length; i++) if (chars[pos + i] !== literal[i]) return false;
    return true;
  };

  const readU4 = (uPos: number): number => {
    const hex = chars.slice(uPos + 1, uPos + 5).join('');
    if (!HEX.test(hex)) fail('Invalid \\uXXXX escape', uPos);
    return parseInt(hex, 16);
  };

  const parseString = (): string => {
    const begin = pos;
    pos++; // skip opening "
    let out = '';
    while (pos < n) {
      const ch = chars[pos];
      if (ch === '"') {
        pos++;
        return out;
      }
      if (ch === '\\') {
        if (pos + 1 >= n) fail('Unterminated string starting at', begin);
        const esc = chars[pos + 1];
        if (esc === 'u') {
          let uni = readU4(pos + 1);
          pos += 6;
          if (uni >= 0xd800 && uni <= 0xdbff && pos + 1 < n && chars[pos] === '\\' && chars[pos + 1] === 'u') {
            const uni2 = readU4(pos + 1);
            if (uni2 >= 0xdc00 && uni2 <= 0xdfff) {
              uni = 0x10000 + (((uni - 0xd800) << 10) | (uni2 - 0xdc00));
              pos += 6;
            }
          }
          out += String.fromCodePoint(uni);
        } else if (esc in ESCAPES) {
          out += ESCAPES[esc];
          pos += 2;
        } else {
          fail('Invalid \\escape', pos);
        }
      } else if (ch.codePointAt(0)! < 0x20) {
        fail('Invalid control character at', pos);
      } else {
        out += ch;
        pos++;
      }
    }
    fail('Unterminated string starting at', begin);
  };

  const parseArray = (): unknown[] => {
    pos++; // skip [
    skipWs();
    const values: unknown[] = [];
    if (pos < n && chars[pos] === ']') {
      pos++;
      return values;
    }
    while (true) {
      values.push(parseValue());
      skipWs();
      if (pos < n && chars[pos] === ']') {
        pos++;
        return values;
      }
      if (pos >= n || chars[pos] !== ',') fail("Expecting ',' delimiter", pos);
      pos++;
      skipWs();
    }
  };

  const parseObject = (): Doc => {
    pos++; // skip {
    skipWs();
    const obj: Doc = {};
    if (pos < n && chars[pos] === '}') {
      pos++;
      return obj;
    }
    while (true) {
      if (pos >= n || chars[pos] !== '"') fail('Expecting property name enclosed in double quotes', pos);
      const key = parseString();
      skipWs();
      if (pos >= n || chars[pos] !== ':') fail("Expecting ':' delimiter", pos);
      pos++;
      skipWs();
      obj[key] = parseValue();
      skipWs();
      if (pos < n && chars[pos] === '}') {
        pos++;
        return obj;
      }
      if (pos >= n || chars[pos] !== ',') fail("Expecting ',' delimiter", pos);
      pos++;
      skipWs();
    }
  };

  const parseValue = (): unknown => {
    if (pos >= n) fail('Expecting value', pos);
    const ch = chars[pos];
    if (ch === '"') return parseString();
    if (ch === '{') return parseObject();
    if (ch === '[') return parseArray();
    if (ch === 'n' && startsWith('null')) {
      pos += 4;
      return null;
    }
    if (ch === 't' && startsWith('true')) {
      pos += 4;
      return true;
    }
    if (ch === 'f' && startsWith('false')) {
      pos += 5;
      return false;
    }
    if (ch === 'N' && startsWith('NaN')) {
      pos += 3;
      return NaN;
    }
    if (ch === 'I' && startsWith('Infinity')) {
      pos += 8;
      return Infinity;
    }
    if (ch === '-' && startsWith('-Infinity')) {
      pos += 9;
      return -Infinity;
    }
    if (ch === '-' || (ch >= '0' && ch <= '9')) {
      const m = NUMBER_RE.exec(chars.slice(pos).join(''));
      if (m) {
        pos += m[0].length;
        return Number(m[0]);
      }
    }
    fail('Expecting value', pos);
  };

  if (n > 0 && chars[0] === '\ufeff') fail('Unexpected UTF-8 BOM (decode using utf-8-sig)', 0);
  skipWs();
  const value = parseValue();
  skipWs();
  if (pos !== n) fail('Extra data', pos);
  return value;
}

// ---- section & quiz helpers ----------------------------------------------------------------------------------------

function sameUnit(ref: Doc, other: Doc): boolean {
  return (['source_id', 'revision', 'unit_id'] as const).every((k) => pyEq(get(ref, k), get(other, k)));
}

/** One exercise written for a section: its text, parts, origin and sources, which must be the section's own.
 * Raises FormatError; a course exercise it uses is named in `exercise`. */
function sectionQuestion(r: Records, ctx: Doc, q: unknown): void {
  if (!isDoc(q) || typeof get(q, 'question') !== 'string' || !pyStrip(q.question as string)) {
    throw new FormatError('question must be nonempty text');
  }
  checkParts(q);
  const origin = get(q, 'origin');
  if (origin !== 'source' && origin !== 'self_created') throw new FormatError('Missing question origin');
  const refs = get(q, 'source_refs', []);
  if (!Array.isArray(refs) || (origin === 'source' && !refs.length)) throw new FormatError('Missing exercise source');
  const concept = ctx.concept as Doc;
  const exercises = (get(concept, 'exercises', []) as Doc[]) ?? [];
  const links = (get(concept, 'links', []) as Doc[]) ?? [];
  const allowed = [...exercises, ...links];
  for (const ref of refs) {
    try {
      sourceUnit(r, ref);
    } catch (exc) {
      if (exc instanceof OperationError) throw new FormatError(exc.message);
      throw exc;
    }
    if (!allowed.some((a) => sameUnit(ref as Doc, a))) throw new FormatError('Unrelated question source');
  }
  if ('exercise' in q) {
    if (origin !== 'source' || !exercises.some((e) => pyEq(get(e, 'question'), q.exercise))) {
      throw new FormatError("exercise must name one of the section's exercises");
    }
  } else {
    // A task from the only exercise of its source unit uses that exercise.
    const used = exercises.filter((e) => (refs as Doc[]).some((ref) => sameUnit(ref, e)));
    if (origin === 'source' && used.length === 1 && typeof get(used[0], 'question') === 'string') {
      q.exercise = used[0].question;
    }
  }
}

export function quizChapter(plan: Plan, value: Doc): Doc | null {
  const chapterId = get(value, 'chapter_id');
  if (typeof chapterId !== 'string') return null;
  return plan.chapters.find((c) => c.id === chapterId && truthy(c.concept_ids)) ?? null;
}

/** The chapter's sections a quiz may test: the studied ones. */
export function quizSections(r: Records, plan: Plan, chapter: Doc): string[] {
  const allowed = new Set(reviewable(r, plan));
  return (chapter.concept_ids as string[]).filter((c) => allowed.has(c));
}

/** Which earlier exercises a chapter quiz asks first: ones solved with help or needing another try, then ones set
 * aside, then ones solved independently. An exercise never answered nor set aside is still open, so it is not asked;
 * a skipped one is closed for good (ADR 0011). */
function quizTier(task: Doc): number | null {
  if (get(task, 'status') === 'skipped') return null;
  const history = (get(task, 'history', []) as Doc[] | null) ?? [];
  let last: Doc | null = null;
  for (let i = history.length - 1; i >= 0; i--) {
    if (get(history[i], 'action') === 'assess') {
      last = history[i];
      break;
    }
  }
  const kind = last ? get(last, 'kind') : null;
  if (kind === 'hinted' || kind === 'needs_work') return 0;
  if (get(task, 'status') === 'deferred') return 1;
  if (kind === 'independent' || kind === 'retest_passed') return 2;
  return null;
}

/** Up to QUIZ_EARLIER of the chapter's own exercises to ask again, best first by quiz_tier and spread across sections,
 * from studied sections; never review or quiz questions. Among equals, ones asked in fewer earlier quizzes come first,
 * so retaking the quiz varies it. */
export function quizEarlier(r: Records, plan: Plan, chapter: Doc): string[] {
  const sections = chapter.concept_ids as string[];
  const allowed = new Set(quizSections(r, plan, chapter));
  const tasks = r.list<Doc>('practice_tasks');
  const asked = new Map<string, number>();
  for (const t of tasks) {
    const fromId = get(t, 'from_task_id');
    if (truthy(fromId)) asked.set(fromId as string, (asked.get(fromId as string) ?? 0) + 1);
  }
  const candidates = tasks.filter(
    (t) => sectionExercise(t) && !truthy(get(t, 'chapter_id')) && allowed.has(t.concept_id as string) && quizTier(t) !== null,
  );
  candidates.sort(
    (a, b) =>
      quizTier(a)! - quizTier(b)! ||
      (asked.get(a.id as string) ?? 0) - (asked.get(b.id as string) ?? 0) ||
      sections.indexOf(a.concept_id as string) - sections.indexOf(b.concept_id as string),
  );
  const picked: Doc[] = [];
  for (const spread of [true, false]) {
    for (const task of candidates) {
      if (picked.length < QUIZ_EARLIER && !picked.includes(task) && !(spread && picked.some((p) => p.concept_id === task.concept_id))) {
        picked.push(task);
      }
    }
  }
  return [...picked]
    .sort((a, b) => sections.indexOf(a.concept_id as string) - sections.indexOf(b.concept_id as string))
    .map((t) => t.id as string);
}

/** Check the teacher's reply completely before anything is written; raises FormatError (= practice._parse). */
export function parsePracticeReply(r: Records, plan: Plan, value: Doc, text: string): Doc {
  let raw = pyStrip(text);
  if (raw.startsWith('```')) {
    const nl = raw.indexOf('\n');
    if (nl < 0) throw new FormatError('list index out of range');
    raw = raw.slice(nl + 1);
    const close = raw.lastIndexOf('```');
    if (close >= 0) raw = raw.slice(0, close);
  }
  const parsed = pyJsonLoads(raw);
  if (!isDoc(parsed)) throw new FormatError('Expected a JSON object');
  const result = parsed;
  if (value.action === 'generate' && get(value, 'purpose') === 'review') {
    result.questions = reviewQuestions(r, plan, value, result);
    const note = get(result, 'note');
    if (note !== null && note !== undefined && (typeof note !== 'string' || pyLen(note) > REVIEW_MAX_NOTE)) {
      throw new FormatError(`note must be text of at most ${REVIEW_MAX_NOTE} characters`);
    }
  } else if (value.action === 'generate' && truthy(get(value, 'purpose'))) {
    const questions = get(result, 'questions');
    if (!Array.isArray(questions) || questions.length < 2 || questions.length > 3) throw new FormatError('Expected 2 to 3 questions');
    const chapter = quizChapter(plan, value);
    if (!chapter) throw new FormatError('The chapter of this quiz is no longer in the course');
    const sections = quizSections(r, plan, chapter);
    for (const q of questions) {
      if (!isDoc(q) || typeof get(q, 'question') !== 'string' || !pyStrip(q.question as string)) throw new FormatError('question must be nonempty text');
      checkParts(q);
      const tested = get(q, 'tests_concept_ids');
      if (!Array.isArray(tested) || !tested.length || tested.some((c) => typeof c !== 'string' || !sections.includes(c))) {
        throw new FormatError('tests_concept_ids must list studied sections of this chapter');
      }
    }
  } else if (value.action === 'generate') {
    const questions = get(result, 'questions');
    if (!Array.isArray(questions) || questions.length < 1 || questions.length > 4) throw new FormatError('Expected one to four questions');
    if (truthy(get(value, 'variant_of')) && (questions.length !== 1 || !isDoc(questions[0]) || get(questions[0], 'origin') !== 'self_created')) {
      throw new FormatError('A variant is exactly one question with origin self_created');
    }
    const ctx = curriculumContext(r, plan, value.concept_id as string);
    for (const q of questions) sectionQuestion(r, ctx, q);
  } else {
    const feedback = get(result, 'feedback');
    if (typeof feedback !== 'string' || !pyStrip(feedback)) throw new FormatError('feedback must be nonempty text');
    if (value.action === 'assess') {
      const task = taskOf(r, value.task_id as string);
      const count = task ? partCount(task) : 1;
      let parts = get(result, 'parts');
      // A reply giving only an outcome still assesses a single-part exercise.
      const outcome = get(result, 'outcome');
      if ((parts === null || parts === undefined) && count === 1 && (outcome === 'passed' || outcome === 'needs_work')) {
        parts = [outcome === 'passed' ? 'correct' : 'not_yet'];
      }
      if (!Array.isArray(parts) || parts.length !== count || parts.some((p) => typeof p !== 'string' || !PART_STATUSES.includes(p))) {
        throw new FormatError(`Assessment must give the status of each of the ${count} parts`);
      }
      result.parts = parts;
    }
  }
  return result;
}

// ---- operations ----------------------------------------------------------------------------------------------------

function listing({ records: r }: OpContext): Doc {
  return { tasks: r.list<Doc>('practice_tasks'), jobs: r.list<Doc>('practice_jobs') };
}

function checkRequest(r: Records, value: Doc): void {
  if (!('note' in value || 'replaces' in value || 'variant_of' in value)) return;
  if (value.action !== 'generate' || truthy(get(value, 'purpose'))) {
    throw new OperationError('invalid_request', 'note, replaces and variant_of go with a request for section exercises');
  }
  if ('note' in value && (typeof value.note !== 'string' || pyLen(value.note) > MAX_NOTE)) {
    throw new OperationError('invalid_request', `note must be text of at most ${MAX_NOTE} characters`);
  }
  if ('replaces' in value && 'variant_of' in value) {
    throw new OperationError('invalid_request', 'A request replaces exercises or asks for a variant, not both');
  }
  if ('replaces' in value) {
    const ids = value.replaces;
    if (!Array.isArray(ids) || !ids.length || ids.some((x, i) => ids.findIndex((y) => pyEq(x, y)) !== i)) {
      throw new OperationError('invalid_request', 'replaces must list exercise ids');
    }
    for (const i of ids) {
      const task = typeof i === 'string' ? taskOf(r, i) : null;
      if (!task || task.concept_id !== value.concept_id || !replaceable(task)) {
        throw new OperationError('not_replaceable', 'Only untouched exercises the teacher wrote for this section can be replaced');
      }
    }
  }
  if ('variant_of' in value) {
    const task = typeof value.variant_of === 'string' ? taskOf(r, value.variant_of) : null;
    if (!task || task.concept_id !== value.concept_id || !sectionExercise(task)) {
      throw new OperationError('unknown_exercise', "A variant is written from one of this section's exercises");
    }
  }
}

function job({ records: r, plan, folder }: OpContext, request: Doc): Doc {
  const raw = get(request, 'job');
  if (!isDoc(raw)) throw new OperationError('invalid_request', 'job must be an object');
  let value: Doc = { ...raw };
  requireText(value, 'id');
  requireText(value, 'concept_id');
  const action = get(value, 'action');
  if (typeof action !== 'string' || !(ACTIONS as readonly string[]).includes(action)) {
    throw new OperationError('invalid_request', 'action must be one of ' + ACTIONS.join(', '));
  }
  if (action !== 'generate') requireText(value, 'task_id');
  if ('images' in value && action !== 'assess' && action !== 'ask') {
    throw new OperationError('invalid_request', 'images go with an answer or a question');
  }
  validateImages(folder, value);
  if (action === 'assess') {
    // With images attached, the written part of the answer may be empty.
    if (!(truthy(get(value, 'images')) && typeof get(value, 'answer') === 'string')) requireText(value, 'answer');
  }
  if (action === 'ask') requireText(value, 'question');
  if ('purpose' in value && (action !== 'generate' || typeof value.purpose !== 'string' || !(PURPOSES as readonly string[]).includes(value.purpose))) {
    throw new OperationError('invalid_request', 'purpose must be review or chapter_quiz, on a generate job');
  }
  validateConcept(plan, value.concept_id);
  checkRequest(r, value);
  let chapter: Doc | null = null;
  if (get(value, 'purpose') === 'chapter_quiz') {
    chapter = quizChapter(plan, value);
    if (!chapter || (chapter.concept_ids as string[]).at(-1) !== value.concept_id) {
      throw new OperationError('invalid_request', 'A chapter quiz is anchored to the last section of its chapter');
    }
  }
  if (get(value, 'purpose') === 'review') {
    const sid = typeof get(value, 'set_id') === 'string' ? (value.set_id as string) : '';
    if (!r.all('review_sets').get(sid)) throw new OperationError('unknown_review_set', 'A review job writes the questions of a review set');
  }
  const previous = jobOf(r, value.id as string);
  if (previous) return { job: previous };
  if (chapter) {
    // The earlier exercises are chosen once, when the quiz is requested, so a replay asks the same ones.
    value = { ...value, quiz_id: value.id, earlier: quizEarlier(r, plan, chapter) };
    chapterQuizSet(r, value.id as string, chapter.id as string);
  }
  if (truthy(get(value, 'task_id')) && !taskOf(r, value.task_id as string)) {
    throw new OperationError('unknown_exercise', 'Unknown exercise');
  }
  if (action === 'assess') {
    const task = taskOf(r, value.task_id as string)!;
    // An exercise from before parts is assessed by the subquestions its text numbers, from its next answer on.
    if (!('parts' in task)) {
      const inferred = inferParts(task.question as string);
      if (inferred) r.put('practice_tasks', task.id as string, { ...task, parts: inferred });
    }
    const answer = recordInteraction(r, plan, {
      id: 'practice-answer:' + (value.id as string),
      role: 'user',
      concept_id: value.concept_id,
      text: pyStrip(value.answer as string) ? value.answer : IMAGE_ANSWER,
    });
    if (truthy(get(value, 'images'))) r.put('interactions', answer.id as string, { ...answer, images: value.images });
  }
  if (truthy(get(value, 'note'))) {
    // The note is the learner's words, which a memory note may cite when it suggests a preference (ADR 0010).
    recordInteraction(r, plan, { id: 'practice-request:' + (value.id as string), role: 'user', concept_id: value.concept_id, text: value.note });
  }
  if (action === 'ask') {
    const question = recordInteraction(r, plan, {
      id: 'practice-question:' + (value.id as string),
      role: 'user',
      concept_id: value.concept_id,
      text: value.question,
    });
    if (truthy(get(value, 'images'))) r.put('interactions', question.id as string, { ...question, images: value.images });
  }
  r.put('practice_jobs', value.id as string, value);
  return { job: value };
}

function quizTasks(r: Records, value: Doc, questions: Doc[]): void {
  const quizId = get(value, 'quiz_id', value.id);
  const createdAt = now();
  const common: Doc = {
    concept_id: value.concept_id,
    chapter_id: value.chapter_id,
    quiz_id: quizId,
    set_id: quizId,
    origin: 'chapter_quiz',
    status: 'pending',
    history: [],
    created_at: createdAt,
  };
  const items: Doc[] = [];
  for (const taskId of (get(value, 'earlier', []) as string[]) ?? []) {
    const original = taskOf(r, taskId);
    if (original) {
      items.push({
        question: original.question,
        source_refs: get(original, 'source_refs', []),
        from_task_id: taskId,
        tests_concept_ids: [original.concept_id],
        ...('parts' in original ? { parts: original.parts } : {}),
      });
    }
  }
  for (const q of questions) {
    items.push({
      question: q.question,
      source_refs: [],
      tests_concept_ids: [...new Set(q.tests_concept_ids as string[])],
      ...('parts' in q ? { parts: q.parts } : {}),
    });
  }
  for (let index = 0; index < items.length; index++) {
    const identifier = `${value.id}:${index}`;
    r.put('practice_tasks', identifier, { id: identifier, ...common, history: [], ...items[index] });
  }
}

function reviewTasks(r: Records, value: Doc, result: Doc): void {
  const questions = result.questions as Doc[];
  for (let index = 0; index < questions.length; index++) {
    const q = questions[index];
    const identifier = `${value.id}:${index}`;
    r.put('practice_tasks', identifier, {
      id: identifier,
      concept_id: (q.tests_concept_ids as string[])[0],
      origin: 'review',
      set_id: value.set_id,
      status: 'pending',
      history: [],
      source_refs: [],
      created_at: now(),
      ...q,
    });
  }
  const note = get(result, 'note');
  if (typeof note === 'string' && pyStrip(note)) {
    const found = r.all('review_sets').get(value.set_id as string) as Doc | undefined;
    if (found) r.put('review_sets', found.id as string, { ...found, note: pyStrip(note) });
  }
}

/** The section's latest independent pass from another session, so an unaided review pass is a retest (evidence.assess). */
function retestTarget(r: Records, task: Doc, cid: string): string | null {
  const session = 'practice:' + (task.id as string);
  let latest: Doc | null = null;
  let bestSeq = -Infinity;
  for (const e of r.list<Doc>('evidence')) {
    if (e.concept_id !== cid || (e.kind !== 'independent' && e.kind !== 'retest_passed') || get(e, 'session_id') === session) continue;
    const interaction = r.interaction(e.assessment_id as string);
    if (!interaction) continue;
    const seq = interaction.sequence as number;
    if (latest === null || seq > bestSeq) {
      latest = e;
      bestSeq = seq;
    }
  }
  return latest ? (latest.id as string) : null;
}

function complete({ records: r, plan }: OpContext, request: Doc): Doc {
  const id = requireText(request, 'id');
  const value = jobOf(r, id);
  if (!value || truthy(get(value, 'processed'))) return {};
  const turn = r.turn(id);
  if (!turn || turn.status !== 'completed') return {};
  let result: Doc;
  try {
    result = parsePracticeReply(r, plan, value, (turn.final_text as string) || '');
  } catch (exc) {
    if (!(exc instanceof FormatError)) throw exc;
    value.error = 'Teacher output failed format validation; no mastery recorded: ' + exc.message;
    value.processed = true;
    r.put('practice_jobs', value.id as string, value);
    return { job: value };
  }
  // Course errors from here on propagate, so the whole operation rolls back and nothing is half-recorded.
  if (value.action === 'generate' && get(value, 'purpose') === 'chapter_quiz') {
    quizTasks(r, value, result.questions as Doc[]);
  } else if (value.action === 'generate' && get(value, 'purpose') === 'review') {
    reviewTasks(r, value, result);
  } else if (value.action === 'generate') {
    const questions = result.questions as Doc[];
    for (let index = 0; index < questions.length; index++) {
      const q = questions[index];
      const task: Doc = {
        id: `${value.id}:${index}`,
        concept_id: value.concept_id,
        question: q.question,
        origin: q.origin,
        source_refs: get(q, 'source_refs', []),
        status: 'pending',
        history: [],
        created_at: now(),
      };
      if ('parts' in q) task.parts = q.parts;
      if ('exercise' in q) task.exercise = q.exercise;
      if (truthy(get(value, 'variant_of'))) task.variant_of = value.variant_of;
      r.put('practice_tasks', task.id as string, task);
    }
    // Replaced only once the new exercises exist, and only those the learner still has not touched (ADR 0011).
    for (const taskId of (get(value, 'replaces', []) as string[]) ?? []) {
      const task = taskOf(r, taskId);
      if (task && replaceable(task)) {
        r.put('practice_tasks', taskId, { ...task, status: 'replaced', replaced_by: value.id, replaced_at: now() });
      }
    }
  } else {
    const task = taskOf(r, value.task_id as string);
    if (task === null) throw new OperationError('unknown_exercise', 'Unknown exercise');
    const feedback = result.feedback as string;
    const iid = 'practice-feedback:' + (value.id as string);
    // The job names the section the evidence is for: the task's own or, for a chapter quiz question, the section it tests.
    const cid = value.concept_id as string;
    recordInteraction(r, plan, { id: iid, role: 'assistant', text: feedback, concept_id: cid, source_refs: task.source_refs });
    const base: Doc = { id: 'practice-evidence:' + (value.id as string), concept_id: cid, session_id: 'practice:' + (task.id as string), exercise_id: task.id };
    const resultParts = result.parts as string[] | undefined;
    // An answer that addresses no part, such as a question typed into the answer box, is kept as an ask: it is never
    // assessed and records no evidence (ADR 0011, issue #178).
    const asked = value.action === 'ask' || (value.action === 'assess' && resultParts!.every((p) => p === 'not_attempted'));
    const history = task.history as Doc[];
    if (asked) {
      const question = 'question' in value ? value.question : 'answer' in value ? value.answer : null;
      history.push({
        action: 'ask',
        question,
        feedback,
        ...(truthy(get(value, 'images')) ? { images: value.images } : {}),
      });
    } else if (value.action === 'assess') {
      const oldStatuses = partStatuses(task);
      const parts = oldStatuses.map((old, i) => (resultParts![i] === 'not_attempted' ? old : resultParts![i]));
      const outcome = parts.every((p) => p === 'correct') ? 'passed' : 'needs_work';
      const assessReq: Doc = { ...base, answer_id: 'practice-answer:' + (value.id as string), assessment_id: iid, outcome, parts };
      const retest =
        get(task, 'origin') === 'review' || (get(task, 'origin') === 'chapter_quiz' && pyEq(get(task, 'tests_concept_ids'), [cid]));
      const prior = retest ? retestTarget(r, task, cid) : null;
      if (prior) assessReq.retest_of = prior;
      const item = evidenceAssess(r, plan, assessReq).evidence as Doc;
      // Feedback correcting a part may reveal a method/answer, so later answers are assisted; confirming a correct part is no help.
      if (resultParts!.some((p) => p === 'partly_correct' || p === 'not_yet')) {
        evidenceRecord(r, plan, { ...base, id: 'practice-feedback-help:' + (value.id as string), interaction_id: iid, kind: 'hint', level: 'assessment_feedback' });
      }
      task.status = 'attempted';
      // `parts` carries each part's latest status forward; `attempt` is what this answer itself got (the mistakes book).
      history.push({
        action: 'assess',
        feedback,
        outcome,
        parts,
        attempt: [...resultParts!],
        evidence_id: item.id,
        kind: item.kind,
        answer: value.answer,
        ...(truthy(get(value, 'images')) ? { images: value.images } : {}),
      });
    } else {
      evidenceRecord(r, plan, {
        ...base,
        interaction_id: iid,
        kind: value.action === 'solution' ? 'demonstrated' : 'hint',
        level: value.action,
      });
      history.push({ action: value.action, feedback });
    }
    r.put('practice_tasks', task.id as string, task);
  }
  value.processed = true;
  r.put('practice_jobs', value.id as string, value);
  return { job: value };
}

function defer(ctx: OpContext, request: Doc): Doc {
  const taskId = request.id;
  const task = typeof taskId === 'string' ? taskOf(ctx.records, taskId) : null;
  if (!task) throw new OperationError('unknown_exercise', 'Unknown exercise');
  EVIDENCE_OPS['evidence.defer'].run(ctx, {
    id: 'practice-defer:' + (task.id as string),
    concept_id: task.concept_id,
    reason: 'Learner chose to practice later',
    section_id: task.concept_id,
  });
  task.status = 'deferred';
  ctx.records.put('practice_tasks', task.id as string, task);
  return { task };
}

export function requireSkippable(task: Doc): void {
  if (!sectionExercise(task)) {
    throw new OperationError('invalid_action', 'Only a section exercise can be skipped; a review or quiz question can simply stay unanswered');
  }
}

/** Close a section exercise for good, with an optional reason (ADR 0011). It records no outcome, evidence or deferral;
 * answering it later reopens it like any attempt. */
function skip({ records: r }: OpContext, request: Doc): Doc {
  const id = get(request, 'id');
  const task = typeof id === 'string' ? taskOf(r, id) : null;
  if (!task) throw new OperationError('unknown_exercise', 'Unknown exercise');
  requireSkippable(task);
  const reason = get(request, 'reason');
  if (reason !== null && reason !== undefined && (typeof reason !== 'string' || !SKIP_REASONS.includes(reason))) {
    throw new OperationError('invalid_request', 'reason must be one of ' + SKIP_REASONS.join(', '));
  }
  task.status = 'skipped';
  delete task.skip_reason;
  if (truthy(reason)) task.skip_reason = reason;
  task.skipped_at = now();
  r.put('practice_tasks', task.id as string, task);
  const suggested = truthy(reason) ? suggestFromSkips(r, reason as string, task.concept_id as string) : null;
  return { task, ...(suggested ? { suggested } : {}) };
}

function sectionsForQuiz({ records: r, plan }: OpContext, request: Doc): Doc {
  const chapter = quizChapter(plan, { chapter_id: get(request, 'chapter_id') });
  if (!chapter) throw new OperationError('unknown_chapter', 'Unknown chapter');
  return { sections: quizSections(r, plan, chapter) };
}

/** Exercises Codex adds to a section as the learner should see them, such as a problem set's questions with their
 * formulas set in LaTeX (issue #172). They meet the rules for exercises the teacher writes, and a course exercise
 * already shown in the section is revised rather than added again. */
function add({ records: r, plan }: OpContext, request: Doc): Doc {
  const identifier = requireText(request, 'id');
  const cid = requireText(request, 'concept_id');
  validateConcept(plan, cid);
  const existing = r.all('practice_tasks');
  if (existing.has(identifier + ':0')) {
    const tasks: Doc[] = [];
    for (let i = 0; i < MAX_ADDED; i++) {
      const t = existing.get(`${identifier}:${i}`);
      if (t) tasks.push(t as Doc);
    }
    return { tasks };
  }
  const exercises = get(request, 'exercises');
  if (!Array.isArray(exercises) || exercises.length < 1 || exercises.length > MAX_ADDED) {
    throw new OperationError('invalid_request', `exercises must list 1 to ${MAX_ADDED} exercises`);
  }
  const ctx = curriculumContext(r, plan, cid);
  const shown = new Set<string>();
  for (const t of r.list<Doc>('practice_tasks')) {
    if (t.concept_id === cid && sectionExercise(t) && truthy(get(t, 'exercise')) && !(HIDDEN as readonly unknown[]).includes(t.status)) {
      shown.add(t.exercise as string);
    }
  }
  const tasks: Doc[] = [];
  for (let index = 0; index < exercises.length; index++) {
    const given = exercises[index];
    const q: unknown = isDoc(given)
      ? Object.fromEntries((['question', 'parts', 'origin', 'source_refs', 'exercise'] as const).filter((k) => k in given).map((k) => [k, given[k]]))
      : given;
    try {
      sectionQuestion(r, ctx, q);
    } catch (exc) {
      if (exc instanceof FormatError) throw new OperationError('invalid_exercise', `Exercise ${index + 1}: ${exc.message}`);
      throw exc;
    }
    const qDoc = q as Doc;
    if (qDoc.origin === 'source' && !('exercise' in qDoc)) {
      throw new OperationError('invalid_exercise', `Exercise ${index + 1}: name the section exercise it asks in exercise`);
    }
    const ex = get(qDoc, 'exercise');
    if (typeof ex === 'string' && shown.has(ex)) {
      throw new OperationError('exercise_exists', `Exercise ${index + 1}: ${ex} is already shown in this section; revise that exercise instead`);
    }
    if (truthy(ex)) shown.add(ex as string);
    tasks.push({
      id: `${identifier}:${index}`,
      concept_id: cid,
      question: qDoc.question,
      origin: qDoc.origin,
      source_refs: get(qDoc, 'source_refs', []),
      status: 'pending',
      history: [],
      created_at: now(),
      ...('parts' in qDoc ? { parts: qDoc.parts } : {}),
      ...('exercise' in qDoc ? { exercise: qDoc.exercise } : {}),
    });
  }
  for (const task of tasks) r.put('practice_tasks', task.id as string, task);
  recordResult(r, get(request, 'handoff_id'), { kind: 'exercises', concept_id: cid, task_ids: tasks.map((t) => t.id) });
  return { tasks };
}

function codexTask(r: Records, request: Doc): Doc {
  const task = taskOf(r, requireText(request, 'id'));
  if (!task || !sectionExercise(task) || (HIDDEN as readonly unknown[]).includes(task.status)) {
    throw new OperationError('unknown_exercise', "Unknown exercise: name one of a section's exercises still shown");
  }
  return task;
}

/** Change how an exercise is worded (its text, parts or sources) while keeping what the learner did on it. Earlier
 * wordings are kept in `revisions`. A change in the number of parts is refused once an answer was assessed, since the
 * part statuses would no longer fit. */
function revise({ records: r, plan }: OpContext, request: Doc): Doc {
  const task = codexTask(r, request);
  const changeKeys = (['question', 'parts', 'source_refs'] as const).filter((k) => k in request);
  if (!changeKeys.length) throw new OperationError('invalid_request', 'Give question, parts or source_refs to change');
  const candidate: Doc = {};
  for (const k of ['question', 'parts', 'origin', 'source_refs', 'exercise'] as const) {
    if (k in task) candidate[k] = task[k];
  }
  for (const k of changeKeys) candidate[k] = request[k];
  try {
    sectionQuestion(r, curriculumContext(r, plan, task.concept_id as string), candidate);
  } catch (exc) {
    if (exc instanceof FormatError) throw new OperationError('invalid_exercise', exc.message);
    throw exc;
  }
  if (partCount(candidate) !== partCount(task) && ((get(task, 'history', []) as Doc[] | null) ?? []).some((h) => get(h, 'action') === 'assess')) {
    throw new OperationError('exercise_answered', 'The learner has answered this exercise; keep its number of parts');
  }
  if (changeKeys.every((k) => pyEq(get(task, k), get(candidate, k)))) return { task };
  const earlier: Doc = {};
  for (const k of ['question', 'parts', 'source_refs'] as const) {
    if (k in task) earlier[k] = task[k];
  }
  const changedFields: Doc = {};
  for (const k of changeKeys) changedFields[k] = candidate[k];
  const updated: Doc = {
    ...task,
    ...changedFields,
    revisions: [...((get(task, 'revisions', []) as Doc[]) ?? []), { ...earlier, revised_at: now() }],
  };
  return { task: r.put('practice_tasks', updated.id as string, updated) };
}

/** Take an exercise the learner never touched out of the section, such as a duplicate or one added by mistake. It is
 * kept for the record but never shown, counted or asked again. One the learner worked on stays: revise it instead, or
 * leave skipping it to the learner, since a skip means the learner closed it (ADR 0011). */
function retire({ records: r }: OpContext, request: Doc): Doc {
  const task = codexTask(r, request);
  if (truthy(get(task, 'history')) || (task.status !== 'pending' && task.status !== 'skipped')) {
    throw new OperationError('exercise_answered', 'The learner has worked on this exercise; revise it instead');
  }
  if (r.list<Doc>('practice_jobs').some((j) => get(j, 'task_id') === task.id && !truthy(get(j, 'processed')))) {
    throw new OperationError('exercise_busy', 'The learner has a request running on this exercise');
  }
  const reason = get(request, 'reason');
  if (reason !== null && reason !== undefined && (typeof reason !== 'string' || pyLen(reason) > MAX_RETIRE_REASON)) {
    throw new OperationError('invalid_request', `reason must be text of at most ${MAX_RETIRE_REASON} characters`);
  }
  const trimmed = typeof reason === 'string' ? pyStrip(reason) : '';
  const updated: Doc = {
    ...task,
    status: 'retired',
    retired_at: now(),
    ...(trimmed ? { retire_reason: trimmed } : {}),
  };
  return { task: r.put('practice_tasks', updated.id as string, updated) };
}

/** Take back a request the learner stopped before the teacher's reply was recorded, such as an answer sent too soon:
 * the job closes with nothing recorded, and the learner's words saved when it was sent are removed, so neither the
 * teacher nor Codex reads an answer the learner took back. Once the reply is in, it stands. */
function withdraw({ records: r }: OpContext, request: Doc): Doc {
  const value = jobOf(r, requireText(request, 'id'));
  if (!value) throw new OperationError('unknown_job', 'Unknown practice request');
  if (truthy(get(value, 'withdrawn_at'))) return { job: value };
  const turn = r.turn(value.id as string);
  if (truthy(get(value, 'processed')) || (turn && turn.status === 'completed')) {
    throw new OperationError('already_answered', 'The teacher has already replied');
  }
  for (const prefix of ['practice-answer:', 'practice-question:', 'practice-request:']) {
    const iid = prefix + (value.id as string);
    if (r.interaction(iid)) r.db.run('DELETE FROM interactions WHERE id = ?', iid);
  }
  const updated: Doc = { ...value, processed: true, withdrawn_at: now() };
  r.put('practice_jobs', updated.id as string, updated);
  return { job: updated };
}

export const OPERATIONS: Operations = {
  'practice.add': { run: add },
  'practice.revise': { run: revise },
  'practice.retire': { run: retire },
  'practice.list': { run: listing, read: true },
  'practice.quiz_sections': { run: sectionsForQuiz },
  'practice.job': { run: job },
  'practice.complete': { run: complete },
  'practice.defer': { run: defer },
  'practice.skip': { run: skip },
  'practice.withdraw': { run: withdraw },
};
