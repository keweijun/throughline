// Bodies: what the page fetches when it opens a section or a turn (notes/data.md 4.2). Section bodies are the texts of
// the section's lesson turns, its check questions and its overview; a turn body is one turn's text and citations.

import type { Doc } from '../db/record';
import type { Records } from '../course/records';
import { OperationError } from '../course/records';
import { context, deferredList, language, type Plan } from '../course/operations';
import { STEP_BLOCK } from '../teach/prompts';

/** What the learner sees of a reply: without the host's blocks (lesson-step, memory note, course change, key points). */
export function shown(text: string): string {
  return text.replace(STEP_BLOCK, '').replace(/\s*<(course-memory|course-change|key-points|teaching-decision)>[\s\S]*?(<\/\1>|$)/g, '');
}

export function turnBody(r: Records, id: string): { id: string; text: string; source_refs: unknown[]; attempts: { attempt: number | null; status: string | null; text: string }[] } {
  const row = r.db.get<{ text: string; source_refs: string | null }>('SELECT text, source_refs FROM turn_texts WHERE turn_id = ?', id);
  if (!row) throw new OperationError('unknown_turn', id);
  const attempts = r.db
    .all<{ attempt: number | null; status: string | null; text: string | null }>('SELECT attempt, status, text FROM turn_attempts WHERE turn_id = ? ORDER BY position', id)
    .map((a) => ({ attempt: a.attempt, status: a.status, text: a.text ? shown(a.text) : '' }));
  return { id, text: shown(row.text), source_refs: row.source_refs ? JSON.parse(row.source_refs) : [], attempts };
}

const OVERVIEW_FALLBACK = {
  en: {
    builds_on: 'Builds on {}',
    separator: ', ',
    continues: 'Continues from {}',
    start: 'Start with the fundamental questions of this course',
    core_problem: 'How can we understand {} and what problem does it solve?',
    steps: ['Develop an intuitive picture of {}', 'Identify key relationships, notation, and conditions', 'Check understanding with an example, then try exercises'],
    prepares: 'Prepares for {}',
    review: 'Review this section and apply the concepts to combined problems',
    target_ability: 'Explain {} and apply it to related problems',
  },
  'zh-CN': {
    builds_on: '建立在{}之上',
    separator: '、',
    continues: '承接{}',
    start: '从本课程最基本的问题开始',
    core_problem: '如何理解{}？它解决什么问题？',
    steps: ['建立对{}的直观理解', '弄清关键关系、记号和适用条件', '用例题检验理解，然后做练习'],
    prepares: '为{}做准备',
    review: '复习本小节，并把这些概念用于综合问题',
    target_ability: '能够解释{}并用它解决相关问题',
  },
};
const fill = (template: string, value: string) => template.replace('{}', value);

/** The section's overview as Navigation.preview builds it. */
function overview(r: Records, plan: Plan, ctx: Doc): Doc {
  const concept = ctx.concept as Doc;
  const index = plan.route.indexOf(concept.id as string);
  const previous = index > 0 ? plan.concepts.find((c) => c.id === plan.route[index - 1]) : undefined;
  const following = plan.concepts.find((c) => c.id === ctx.next_concept_id);
  const given = typeof concept.overview === 'object' && concept.overview !== null && !Array.isArray(concept.overview) ? (concept.overview as Doc) : {};
  const text = OVERVIEW_FALLBACK[language(r) === 'zh-CN' ? 'zh-CN' : 'en'];
  const title = concept.title as string;
  const prerequisites = ctx.prerequisites as Doc[];
  const prior = prerequisites.length
    ? fill(text.builds_on, prerequisites.map((c) => c.title).join(text.separator))
    : previous
      ? fill(text.continues, previous.title as string)
      : text.start;
  return {
    core_problem: given.core_problem || concept.core_question || fill(text.core_problem, title),
    steps: given.steps || text.steps.map((s) => fill(s, title)),
    prior: given.prior || prior,
    next: given.next || (following ? fill(text.prepares, following.title as string) : text.review),
    target_ability: given.target_ability || concept.objective || concept.goal || fill(text.target_ability, title),
    origin: Object.keys(given).length ? 'teacher' : 'route_summary',
  };
}

const matchingRef = (a: Doc, b: Doc) => a.source_id === b.source_id && a.revision === b.revision && a.unit_id === b.unit_id;

export function sectionBodies(r: Records, plan: Plan, sectionId: string): Doc {
  if (!plan.concepts.some((c) => c.id === sectionId)) throw new OperationError('unknown_concept', sectionId);
  const turns: Record<string, string> = {};
  // Each lesson's cited source locations, which its citations open in the reader.
  const refs: Record<string, unknown[]> = {};
  for (const row of r.db.all<{ id: string; text: string; source_refs: string | null }>(
    "SELECT t.id, x.text, x.source_refs FROM turns t JOIN turn_texts x ON x.turn_id = t.id WHERE t.section_id = ? AND t.channel = 'mainline'",
    sectionId,
  )) {
    turns[row.id] = shown(row.text);
    if (row.source_refs) refs[row.id] = JSON.parse(row.source_refs);
  }
  const attempts: Record<string, { attempt: number | null; status: string | null; text: string }[]> = {};
  for (const row of r.db.all<{ turn_id: string; attempt: number | null; status: string | null; text: string | null }>(
    "SELECT a.turn_id, a.attempt, a.status, a.text FROM turn_attempts a JOIN turns t ON t.id = a.turn_id WHERE t.section_id = ? AND t.channel = 'mainline' ORDER BY a.turn_id, a.position",
    sectionId,
  )) {
    (attempts[row.turn_id] ??= []).push({ attempt: row.attempt, status: row.status, text: row.text ? shown(row.text) : '' });
  }
  const checks: Record<string, unknown> = {};
  for (const row of r.db.all<{ lesson_id: string; position: number; check_q: string }>(
    'SELECT c.lesson_id, c.position, c.check_q FROM lesson_step_checks c JOIN lessons l ON l.id = c.lesson_id WHERE l.section_id = ?',
    sectionId,
  ))
    checks[`${row.lesson_id}/${row.position}`] = JSON.parse(row.check_q);
  const ctx = context(r, plan, sectionId);
  const concept = ctx.concept as Doc;
  // The section's course exercises as the plan lists them (a homework part names its question and other parts).
  const exercises = (concept.exercises as Doc[] | undefined) ?? [];
  const links = ((concept.links as Doc[] | undefined) ?? []).map((ref) => {
    const mapping = plan.coverage.find((m) => matchingRef(m, ref));
    return {
      source_id: ref.source_id,
      revision: ref.revision,
      unit_id: ref.unit_id,
      ...(typeof ref.detail === 'string' && ref.detail ? { detail: ref.detail } : {}),
      verification: (mapping?.verification as string | undefined) ?? 'pending',
    };
  });
  const set_aside = plan.coverage
    .filter((m) => (m.disposition === 'deferred' || m.disposition === 'needs_review') && ((m.concept_ids as string[] | undefined) ?? []).includes(sectionId))
    .map((m) => ({
      source_id: m.source_id,
      revision: m.revision,
      unit_id: m.unit_id,
      disposition: m.disposition,
      reason: (m.reason as string | undefined) ?? '',
    }));
  return { section_id: sectionId, turns, refs, attempts, checks, overview: overview(r, plan, ctx), exercises, links, set_aside, ...learningBodies(r, sectionId, turns) };
}

/** What the section's learning views read beyond its lessons (lane A): its exercises as the practice view shows them
 * (question, parts, history: practice.list's tasks), its side questions with their answers' texts, and its key points.
 * A section's are a few kilobytes; the whole course's are hundreds, so they come with the section, not the first load. */
function learningBodies(r: Records, sectionId: string, turns: Record<string, string>): Doc {
  const tasks = r
    .list<Doc>('practice_tasks')
    .filter((t) => t.concept_id === sectionId || ((t.tests_concept_ids as string[] | undefined) ?? []).includes(sectionId));
  const questions = r.list<Doc>('web_branches').filter((b) => ((b.anchor as Doc | undefined)?.concept_id ?? (b.restore_point as Doc | undefined)?.concept_id) === sectionId);
  for (const branch of questions) {
    const ids = [branch.turn_id, branch.supplement_turn_id, ...((branch.replies as Doc[] | undefined) ?? []).map((x) => x.turn_id)].filter((x): x is string => typeof x === 'string');
    for (const id of ids) {
      if (id in turns) continue;
      const row = r.db.get<{ text: string }>('SELECT text FROM turn_texts WHERE turn_id = ?', id);
      if (row) turns[id] = shown(row.text);
    }
  }
  const points = r.db.get<{ points: string }>('SELECT points FROM key_point_bodies WHERE section_id = ?', sectionId);
  const deferred_explanations = deferredList(r).filter((e) => e.target_concept_id === sectionId);
  return { tasks, questions, key_points: points ? JSON.parse(points.points) : null, deferred_explanations };
}
