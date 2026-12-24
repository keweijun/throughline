// A lesson still being written after a source figure, a citation and a concept link, for what the learner looks at in
// it while more text arrives.
import { join } from 'node:path';
import { execute, fakeModel, scratch, serve } from '../host';
import { writePdf } from '../../sample-pdf';

const root = scratch();
const course = join(root, 'course');
await execute(course, { op: 'course.init', title: 'Optics' });
const pdf = join(root, 'lecture.pdf');
writePdf(pdf, [['A thin lens focuses parallel rays.'], ['Mirrors']]);
const source = (await execute(course, { op: 'source.register', path: pdf })).source as { id: string; revision: string };
const ref = { source_id: source.id, revision: source.revision };
await execute(course, {
  op: 'source.readings.save',
  ...ref,
  readings: [
    {
      page: 1,
      text: 'A thin lens focuses parallel rays.',
      figures: [{ label: 'Figure 1.1', caption: 'Rays through a thin lens', description: 'Parallel rays meet at the focus.', box: [0, 0, 1, 0.3] }],
    },
  ],
});
const figure = (((await execute(course, { op: 'source.read', source_id: source.id })).units as { figures: { id: string }[] }[])[0].figures[0]).id;
await execute(course, {
  op: 'curriculum.save',
  concepts: [{ id: 'lens', title: 'Thin lenses', links: [{ ...ref, unit_id: 'page-1', detail: 'Lens' }] }],
  route: ['lens'],
  coverage: [{ ...ref, unit_id: 'page-1', disposition: 'mapped', concept_ids: ['lens'] }],
});
await execute(course, {
  op: 'concept_graph.save',
  nodes: [{ id: 'focus', name: 'Focus', section: 'lens', level: 'core', summary: 'Where parallel rays meet.' }],
  edges: [],
});

const FENCE = '```';
// The last paragraph keeps growing after its own citation and concept link.
const OPENING = `Parallel rays meet at one point.

${FENCE}figure
${figure}
${FENCE}

The rays cross at the [focus](concept:focus) [Source ${source.id} / page-1], and`;

serve({
  folders: [course],
  models: fakeModel(async (_prompt, turn) => {
    turn.emit({ kind: 'delta', text: OPENING });
    // Until the learner stops it, so a test takes as long as it needs.
    for (let n = 1; !(await turn.cancel.wait(0.05)); n++) turn.emit({ kind: 'delta', text: ` ray${n}` });
  }),
});
