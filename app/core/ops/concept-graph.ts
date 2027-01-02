// The concept graph (concept links): the ideas a course teaches and how they connect, so a word a lesson links can show,
// when the learner points at it, what the idea is, where it is taught, what it builds on and what uses it. Codex saves
// it in Studio, a chapter at a time or whole (`concept_graph.save`); lessons link its concepts as `[words](concept:<id>)`.
// It is never drawn as a map: it is the data behind the links and their cards.
//
// A concept (a node; a learning section is stored as a "concept" for historical reasons) is one idea a learner can
// point at in a sentence, owned by the section that first teaches it. Edges: `builds_on` (from needs to first),
// `part_of` (from is a part of to) and `contrasts` (easily confused; no direction).

import type { Doc } from '../db/record';
import { OperationError } from '../course/records';
import type { Plan } from '../course/operations';
import { pyLen, pyRepr, pyStrip } from '../course/pystr';
import { stepReply } from '../teach/reply';
import { recordResult } from './handoffs';
import { get, isDoc, now, pyStr } from './python';
import type { OpContext, Operations } from './registry';

export const GRAPH = 'concept_graph';
const ID = /^[a-z0-9][a-z0-9-]{0,79}$/;
const LEVELS = ['core', 'supporting'];
const KINDS = ['builds_on', 'part_of', 'contrasts'];
const MAX_NODES = 1000;
const MAX_EDGES = 4000;
const MAX_NAME = 80;
const MAX_SUMMARY = 400;
const MAX_ALIASES = 6;

export type ConceptGraph = { nodes: Doc[]; edges: Doc[]; updated_at?: number };

/** The course's concept graph, or an empty one. */
export function readGraph(ctx: Pick<OpContext, 'records'>): ConceptGraph {
  return ctx.records.record<ConceptGraph>(GRAPH, 'graph') ?? { nodes: [], edges: [] };
}

function text(value: unknown, field: string, limit: number, required = false): string | null {
  if ((value === null || value === undefined || value === '') && !required) return null;
  if (typeof value !== 'string' || !pyStrip(value) || pyLen(pyStrip(value)) > limit)
    throw new OperationError('invalid_graph', `${field} is nonempty text of at most ${limit} characters`);
  return pyStrip(value);
}

function node(value: unknown, route: Set<string>): Doc {
  if (!isDoc(value)) throw new OperationError('invalid_graph', 'Each concept is {id, name, section, level, summary?, aliases?}');
  const id = value.id;
  if (typeof id !== 'string' || !ID.test(id)) throw new OperationError('invalid_graph', `Concept id ${pyRepr(id ?? null)} uses lowercase letters, digits and hyphens`);
  const section = value.section;
  if (typeof section !== 'string' || !route.has(section)) throw new OperationError('unknown_concept', `Concept ${id}: section ${pyRepr(section ?? null)} is not on the route`);
  const level = get(value, 'level', 'supporting');
  if (!LEVELS.includes(level as string)) throw new OperationError('invalid_graph', `Concept ${id}: level is core or supporting`);
  const out: Doc = { id, name: text(value.name, 'name', MAX_NAME, true), section, level };
  const summary = text(value.summary, 'summary', MAX_SUMMARY);
  if (summary) out.summary = summary;
  const aliases = get(value, 'aliases', []);
  if (!Array.isArray(aliases) || aliases.length > MAX_ALIASES) throw new OperationError('invalid_graph', `Concept ${id}: aliases is a list of at most ${MAX_ALIASES} names`);
  const names = [...new Set(aliases.map((a) => text(a, 'alias', MAX_NAME, true)!))];
  if (names.length) out.aliases = names;
  return out;
}

function edge(value: unknown, known: Set<string>): Doc {
  if (!isDoc(value)) throw new OperationError('invalid_graph', 'Each edge is {from, to, kind}');
  const { from, to, kind } = value;
  if (!KINDS.includes(kind as string)) throw new OperationError('invalid_graph', 'An edge kind is builds_on, part_of or contrasts');
  for (const end of [from, to]) if (typeof end !== 'string' || !known.has(end)) throw new OperationError('unknown_node', `Edge ${pyStr(from ?? null)} -> ${pyStr(to ?? null)}: no concept ${pyRepr(end ?? null)} in the graph`);
  if (from === to) throw new OperationError('invalid_graph', `Edge ${from} -> ${to} joins a concept to itself`);
  return { from, to, kind };
}

/** A contrast has no direction, so it is the same edge either way round. */
const edgeKey = (e: Doc) => (e.kind === 'contrasts' ? [e.kind, ...[e.from as string, e.to as string].sort()] : [e.kind, e.from, e.to]).join('\u0000');

/** Save the graph: `nodes` and `edges`. With `chapter_id` they replace that chapter's concepts and the edges leaving
 * them, and the rest stays (edges into a concept the save removed are dropped); without it they replace the whole
 * graph. `handoff_id` links the save to the hand-off that asked for it. */
function save({ records: r, plan }: OpContext, request: Doc): Doc {
  const route = new Set(plan.route);
  const nodes = get(request, 'nodes');
  const edges = get(request, 'edges', []);
  if (!Array.isArray(nodes) || !Array.isArray(edges)) throw new OperationError('invalid_graph', 'nodes and edges are lists');
  const chapterId = get(request, 'chapter_id');
  let sections = route;
  if (chapterId !== null && chapterId !== undefined) {
    const chapter = plan.chapters.find((c) => c.id === chapterId);
    if (!chapter) throw new OperationError('unknown_chapter', String(chapterId));
    sections = new Set(chapter.concept_ids as string[]);
  }
  const fresh = nodes.map((n) => node(n, route));
  const outside = fresh.find((n) => !sections.has(n.section as string));
  if (outside) throw new OperationError('invalid_graph', `Concept ${outside.id} belongs to a section outside chapter ${chapterId}`);
  const old = readGraph({ records: r });
  const kept = chapterId ? old.nodes.filter((n) => !sections.has(n.section as string)) : [];
  const ids = [...kept, ...fresh].map((n) => n.id as string);
  const twice = ids.find((id, i) => ids.indexOf(id) !== i);
  if (twice) throw new OperationError('invalid_graph', `Concept id ${twice} is used twice`);
  if (ids.length > MAX_NODES) throw new OperationError('invalid_graph', `A course graph has at most ${MAX_NODES} concepts`);
  const known = new Set(ids);
  const replaced = new Set(old.nodes.filter((n) => sections.has(n.section as string)).map((n) => n.id as string));
  const merged = new Map<string, Doc>();
  let dropped = 0;
  if (chapterId) {
    for (const e of old.edges) {
      if (replaced.has(e.from as string)) continue; // this save sends its own concepts' edges again
      if (known.has(e.from as string) && known.has(e.to as string)) merged.set(edgeKey(e), e);
      else dropped++;
    }
  }
  const own = new Set(fresh.map((n) => n.id as string));
  for (const value of edges) {
    const e = edge(value, known);
    if (chapterId && !own.has(e.from as string)) throw new OperationError('invalid_graph', `Edge ${e.from} -> ${e.to}: a chapter's save sends only edges from its own concepts`);
    merged.set(edgeKey(e), e);
  }
  if (merged.size > MAX_EDGES) throw new OperationError('invalid_graph', `A course graph has at most ${MAX_EDGES} edges`);
  const order = new Map(plan.route.map((id, i) => [id, i]));
  const value: ConceptGraph = {
    nodes: [...kept, ...fresh].sort((a, b) => (order.get(a.section as string) ?? 1e9) - (order.get(b.section as string) ?? 1e9)),
    edges: [...merged.values()],
    updated_at: now(),
  };
  r.putRecord(GRAPH, 'graph', value);
  recordResult(r, get(request, 'handoff_id'), { kind: 'concept_graph', chapter_id: chapterId ?? null });
  return { graph: value, dropped_edges: dropped };
}

/** The course's concept graph. */
function view(ctx: OpContext): Doc {
  return { graph: readGraph(ctx) };
}

/** The concepts the lesson steps shown so far have taught, so one counts before its section's lesson is finished: those
 * each step's reply names (`concepts` in its <lesson-step> block), and those of the lesson's own section that a later
 * step links, since a step links only what it relies on: replies written before steps named their concepts have none. */
export function taughtInSteps({ records: r }: Pick<OpContext, 'records'>): Set<string> {
  const taught = new Set<string>();
  const { nodes } = readGraph({ records: r });
  if (!nodes.length) return taught;
  const sectionOf = new Map(nodes.map((n) => [n.id as string, n.section as string]));
  const steps = r.db.all<{ position: number; section_id: string; text: string }>(
    `SELECT s.position, t.section_id, x.text FROM lesson_steps s JOIN turns t ON t.id = s.turn_id JOIN turn_texts x ON x.turn_id = t.id
     WHERE t.status = 'completed' AND (x.text LIKE '%"concepts"%' OR x.text LIKE '%](concept:%')`,
  );
  for (const step of steps) {
    const named = stepReply(step.text)?.concepts;
    if (Array.isArray(named)) for (const id of named) if (sectionOf.has(id)) taught.add(id);
    if (step.position > 0) for (const [, id] of step.text.matchAll(/\]\(concept:([a-z0-9-]+)\)/g)) if (sectionOf.get(id) === step.section_id) taught.add(id);
  }
  return taught;
}

/** What a lesson's teacher may link: the concepts of the section's chapter, the concepts they connect to, and every core
 * concept of an earlier section, each {id, name, level, section, taught}; `taught` means its section comes before this
 * one on the route or a lesson step taught it (`inSteps`, taughtInSteps). Null when the course has no graph. */
export function linkable(graph: ConceptGraph, plan: Plan, sectionId: string, inSteps: Set<string> = new Set()): Doc[] | null {
  if (!graph.nodes.length) return null;
  const chapter = plan.chapters.find((c) => (c.concept_ids as string[]).includes(sectionId));
  const sections = new Set<string>((chapter?.concept_ids as string[] | undefined) ?? [sectionId]);
  const own = new Set(graph.nodes.filter((n) => sections.has(n.section as string)).map((n) => n.id as string));
  const reached = new Set(own);
  for (const e of graph.edges) {
    if (own.has(e.from as string)) reached.add(e.to as string);
    if (own.has(e.to as string)) reached.add(e.from as string);
  }
  const here = plan.route.indexOf(sectionId);
  const before = (n: Doc) => {
    const at = plan.route.indexOf(n.section as string);
    return at >= 0 && at < here;
  };
  return graph.nodes
    .filter((n) => reached.has(n.id as string) || (n.level === 'core' && before(n)))
    .map((n) => ({ id: n.id, name: n.name, level: n.level, section: n.section, taught: before(n) || inSteps.has(n.id as string) }));
}

export const OPERATIONS: Operations = {
  'concept_graph.save': { run: save },
  'concept_graph.view': { run: view, read: true },
};
