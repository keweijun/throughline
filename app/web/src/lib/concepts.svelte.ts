/**
 * The course's concept graph, for concept links: a lesson links a concept as `[words](concept:<id>)`, and pointing at
 * the link shows the concept's card. Loaded from the course when it opens, and again when a sections' or chapters' row
 * changes, since Codex saves the graph with the route it builds, or a lesson step's, since a step teaches concepts.
 */
import { api, courseApi } from './api';
import { live } from './live.svelte';
import { course } from './course.svelte';

export type ConceptNode = { id: string; name: string; section: string; level: 'core' | 'supporting'; summary?: string; aliases?: string[] };
export type ConceptEdge = { from: string; to: string; kind: 'builds_on' | 'part_of' | 'contrasts' };
type Graph = { nodes: ConceptNode[]; edges: ConceptEdge[]; updated_at?: number };

class Concepts {
  graph = $state<Graph | null>(null);
  /** The concepts lesson steps have taught, which count before their section's lesson is finished. */
  #inSteps = $state<Set<string>>(new Set());
  #byId = $derived(new Map((this.graph?.nodes ?? []).map((n) => [n.id, n])));
  #loadedFor: string | null = null;
  #timer: ReturnType<typeof setTimeout> | undefined;

  constructor() {
    live.onRow((table) => {
      if (table === 'sections' || table === 'chapters' || table === 'lesson_steps') {
        clearTimeout(this.#timer);
        this.#timer = setTimeout(() => void this.load(true), 400);
      }
    });
  }

  /** Loads the open course's graph once (or again with `fresh`). */
  async load(fresh = false) {
    const key = live.key;
    if (!key || (!fresh && this.#loadedFor === key)) return;
    this.#loadedFor = key;
    try {
      const { graph, taught } = await api.get<{ graph: Graph; taught: string[] }>(courseApi('/concept-graph'));
      if (live.key !== key) return;
      this.graph = graph.nodes.length ? graph : null;
      this.#inSteps = new Set(taught);
    } catch {
      if (live.key === key) this.graph = null;
    }
  }

  node(id: string) {
    return this.#byId.get(id);
  }

  /** A concept counts as taught once a lesson step taught it or its section has a completed lesson. */
  taught(node: ConceptNode) {
    return this.#inSteps.has(node.id) || course.studied(node.section);
  }

  /** What a concept rests on, what uses it, and what it is easily confused with. */
  around(id: string) {
    const needs: ConceptNode[] = [];
    const leads: ConceptNode[] = [];
    const confused: ConceptNode[] = [];
    for (const e of this.graph?.edges ?? []) {
      if (e.from !== id && e.to !== id) continue;
      const other = this.#byId.get(e.from === id ? e.to : e.from);
      if (!other) continue;
      if (e.kind === 'contrasts') confused.push(other);
      else if (e.from === id) needs.push(other);
      else leads.push(other);
    }
    return { needs, leads, confused };
  }
}

export const concepts = new Concepts();
