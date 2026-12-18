// The concept graph (concept links): its operations match the Python reference, and a lesson's prompt offers the
// concepts to link only when the course has a graph.
import { describe, expect, test } from 'bun:test';
import { convert } from '../core/convert/convert';
import { Course } from '../core/course/course';
import { executeOn } from '../core/ops/registry';
import { linkable, readGraph } from '../core/ops/concept-graph';
import { readModel } from '../core/course/operations';
import { fixtureCourse } from './fixtures';
import { compare, hasPython } from './ops';

// The fixture course's route: chapter superposition (paths, states), chapter measurement (outcomes).
const node = (id: string, section: string, level = 'supporting', extra: Record<string, unknown> = {}) => ({ id, name: id.replace(/-/g, ' '), section, level, ...extra });

describe('concept graph operations', () => {
  test.skipIf(!hasPython)('save by chapter and whole, view and refusals match the Python app', async () => {
    await compare(fixtureCourse(7), () => [
      [
        { op: 'concept_graph.view' },
        { op: 'curriculum.view' },
        {
          op: 'concept_graph.save',
          chapter_id: 'superposition',
          nodes: [node('path', 'paths', 'core', { summary: 'One way the particle can go.' }), node('amplitude', 'states', 'core', { aliases: ['probability amplitude', 'probability amplitude'] })],
          edges: [{ from: 'amplitude', to: 'path', kind: 'builds_on' }],
        },
        { op: 'concept_graph.save', chapter_id: 'measurement', nodes: [node('born-rule', 'outcomes', 'core')], edges: [{ from: 'born-rule', to: 'amplitude', kind: 'builds_on' }] },
        // Saving the first chapter again without amplitude drops the edge into it from the other chapter.
        { op: 'concept_graph.save', chapter_id: 'superposition', nodes: [node('path', 'paths')], edges: [] },
        { op: 'concept_graph.view' },
        { op: 'concept_graph.save', nodes: [node('a', 'paths'), node('b', 'paths')], edges: [{ from: 'a', to: 'b', kind: 'contrasts' }, { from: 'b', to: 'a', kind: 'contrasts' }], handoff_id: 'graph:1' },
        { op: 'concept_graph.save', nodes: [node('Bad Id', 'paths')] },
        { op: 'concept_graph.save', nodes: [node('x', 'nowhere')] },
        { op: 'concept_graph.save', nodes: [node('x', 'paths', 'major')] },
        { op: 'concept_graph.save', nodes: [node('x', 'paths'), node('x', 'outcomes')] },
        { op: 'concept_graph.save', nodes: [node('x', 'paths')], edges: [{ from: 'x', to: 'y', kind: 'builds_on' }] },
        { op: 'concept_graph.save', nodes: [node('x', 'paths'), node('y', 'paths')], edges: [{ from: 'x', to: 'y', kind: 'related' }] },
        { op: 'concept_graph.save', nodes: [node('x', 'paths')], edges: [{ from: 'x', to: 'x', kind: 'builds_on' }] },
        { op: 'concept_graph.save', chapter_id: 'measurement', nodes: [node('x', 'paths')] },
        { op: 'concept_graph.save', chapter_id: 'nope', nodes: [] },
        { op: 'concept_graph.save', nodes: 'all' },
      ],
    ]);
  });
});

describe('what a lesson may link', () => {
  test('the chapter, what it connects to and earlier core ideas, with taught by route order', async () => {
    const folder = fixtureCourse(7);
    convert(folder);
    const course = new Course('test', folder);
    try {
      await executeOn(course, {
        op: 'concept_graph.save',
        nodes: [node('path', 'paths', 'core'), node('detail', 'paths'), node('amplitude', 'states', 'core'), node('born-rule', 'outcomes', 'core'), node('later-detail', 'outcomes')],
        edges: [{ from: 'born-rule', to: 'amplitude', kind: 'builds_on' }],
      });
      const r = course.records;
      const list = linkable(readGraph({ records: r }), readModel(r), 'outcomes')!;
      // Earlier core ideas come along; an earlier supporting one only when an edge reaches it.
      expect(list.map((n) => n.id)).toEqual(['path', 'amplitude', 'born-rule', 'later-detail']);
      expect(list.find((n) => n.id === 'path')!.taught).toBe(true);
      expect(list.find((n) => n.id === 'born-rule')!.taught).toBe(false);
      expect(linkable({ nodes: [], edges: [] }, readModel(r), 'outcomes')).toBeNull();
    } finally {
      course.close();
    }
  });
});
