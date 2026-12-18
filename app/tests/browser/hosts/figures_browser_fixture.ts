// A course whose PDF is partly read as pages (ADR 0019), with a lesson that shows a source figure, an unknown one and a
// malformed one. Port of tests/figures_browser_fixture.py.
import { join } from 'node:path';
import { Db } from '../../../core/platform/db';
import { execute, fakeModel, reply, scratch, serve } from '../host';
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
      figures: [{ label: 'Figure 1.1', caption: 'Rays through a thin lens', description: 'Parallel rays bend through a convex lens and meet at its focus.', box: [0, 0, 1, 0.3] }],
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
// widgets.save is lane A's (not ported yet): the course setting it writes, directly. The page draws every widget anyway.
const db = new Db(join(course, 'course.sqlite3'));
db.run("INSERT INTO course_settings (key, value) VALUES ('widgets', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value", JSON.stringify({ ids: ['figure'] }));
db.close();

const FENCE = '```';
const LESSON = `Parallel rays meet at the focus.

${FENCE}figure
${figure}
${FENCE}

Look where the rays cross.

${FENCE}figure
fig-0000000000
${FENCE}

${FENCE}figure
not a figure
${FENCE}
`;

serve({
  folders: [course],
  models: fakeModel((prompt, turn) => reply(turn, LESSON + (prompt.includes('This reply teaches step') ? '\n<lesson-step>{"remaining": []}</lesson-step>' : ''))),
});
