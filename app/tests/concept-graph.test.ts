// The concept graph (concept links): its operations match the Python reference, and a lesson's prompt offers the
// concepts to link only when the course has a graph.
import { describe, expect, test } from 'bun:test';
import { convert } from '../core/convert/convert';
import { Course } from '../core/course/course';
import { executeOn } from '../core/ops/registry';
import { linkable, readGraph, taughtInSteps } from '../core/ops/concept-graph';
import { readModel } from '../core/course/operations';
import { execute } from '../core/ops/registry';
import '../core/ops/modules';
import { Teacher } from '../core/teach/teacher';
import type { Prompt, RunOptions } from '../core/model/runner';
import { join } from 'node:path';
import { fixtureCourse, tempDir } from './fixtures';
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

describe('what lesson steps have taught', () => {
  /** A course whose only lesson has three steps; `replies` are their texts and step blocks. Returns what counts as
   * taught, and each step's prompt, after the first two are shown. */
  async function taughtAfterTwo(replies: [string, Record<string, unknown>][]) {
    const folder = join(tempDir(), 'course');
    await execute(folder, { op: 'course.init', title: 'Gases' });
    await execute(folder, { op: 'curriculum.save', route: ['collisions', 'later'], coverage: [], concepts: [{ id: 'collisions', title: 'Collisions' }, { id: 'later', title: 'Later' }] });
    await execute(folder, { op: 'concept_graph.save', nodes: [node('free-path', 'collisions', 'core'), node('rate', 'collisions'), node('viscosity', 'later')], edges: [{ from: 'viscosity', to: 'rate', kind: 'builds_on' }] });
    const prompts: string[] = [];
    const runner = {
      async run(prompt: Prompt, { emit }: RunOptions) {
        const step = Number(/This reply teaches step (\d+)/.exec(prompt.text())?.[1] ?? 0);
        if (step) prompts[step] = prompt.text();
        const [text, block] = replies[step - 1] ?? ['Reply.', {}];
        emit({ kind: 'final', text: `${text}\n<lesson-step>${JSON.stringify(block)}</lesson-step>` });
        emit({ kind: 'complete' });
      },
    };
    const course = new Course('test', folder);
    const teacher = new Teacher(course, { runner: () => runner });
    teacher.settleMs = 0;
    const taught = () => [...taughtInSteps({ records: course.records })].sort();
    try {
      teacher.startLesson({ id: 'one' });
      await teacher.idle();
      const first = taught(); // the second step is written by now, but hidden
      teacher.continueLesson(course.records.lessons()[0].id as string, { id: 'two' });
      await teacher.idle();
      return { first, second: taught(), prompts };
    } finally {
      await teacher.close();
      course.close();
    }
  }
  const left = (...titles: string[]) => ({ remaining: titles.map((title) => ({ title })) });

  test('a concept counts once the step that names it is shown, for the next step too', async () => {
    const { first, second, prompts } = await taughtAfterTwo([
      ['The mean free path.', { ...left('Rate', 'End'), concepts: ['free-path', 'unknown'] }],
      ['The rate.', { ...left('End'), concepts: ['rate'] }],
      ['The end.', { ...left(), concepts: [] }],
    ]);
    expect(first).toEqual(['free-path']);
    expect(second).toEqual(['free-path', 'rate']);
    const flag = (step: number, id: string) => new RegExp(`"id": "${id}"[^}]*"taught": (true|false)`).exec(prompts[step])?.[1];
    expect([flag(1, 'free-path'), flag(2, 'free-path'), flag(2, 'rate'), flag(3, 'rate')]).toEqual(['false', 'true', 'false', 'true']);
    expect(prompts[1]).toContain('JSON also carries "concepts"');
  });

  test('in a lesson whose steps name none, those of its section a later step links count', async () => {
    const { first, second } = await taughtAfterTwo([
      ['The [rate](concept:rate) comes later.', left('Rate', 'End')],
      ['From the [free path](concept:free-path), towards [viscosity](concept:viscosity).', left('End')],
      ['The end.', left()],
    ]);
    expect(first).toEqual([]);
    expect(second).toEqual(['free-path']);
  });
});
