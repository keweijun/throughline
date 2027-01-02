// A lesson whose second step links the concept its first step taught, before the lesson is finished (ADR 0033).
import { execute, fakeModel, reply, scratch, serve } from '../host';

const root = scratch();
await execute(root, { op: 'course.init', title: 'Kinetic theory' });
await execute(root, { op: 'curriculum.save', route: ['collisions'], coverage: [], concepts: [{ id: 'collisions', title: 'Molecular collisions' }] });
await execute(root, {
  op: 'concept_graph.save',
  nodes: [
    { id: 'free-path', name: 'Mean free path', section: 'collisions', level: 'core', summary: 'The average distance between two collisions.' },
    { id: 'viscosity', name: 'Viscosity', section: 'collisions', level: 'supporting' },
  ],
  edges: [{ from: 'viscosity', to: 'free-path', kind: 'builds_on' }],
});

const STEPS: Record<string, [string, object]> = {
  1: ['A molecule travels some distance between collisions.', { title: 'Mean free path', remaining: [{ title: 'Collision rate' }, { title: 'Viscosity' }], concepts: ['free-path'] }],
  2: ['Divide the speed by the [mean free path](concept:free-path).', { remaining: [{ title: 'Viscosity' }], concepts: [] }],
  3: ['Viscosity follows.', { remaining: [], concepts: ['viscosity'] }],
};

serve({
  folders: [root],
  models: fakeModel(async (prompt, turn) => {
    const step = STEPS[/This reply teaches step (\d+)/.exec(prompt)?.[1] ?? ''];
    if (step) reply(turn, `${step[0]}\n<lesson-step>${JSON.stringify(step[1])}</lesson-step>`);
  }),
});
