// Course states for prompt comparisons that the fixture course lacks, made on the old-format course with the Python
// app's own operations, so both apps start from the same state.
import { join } from 'node:path';
import { runPython } from './ops';
import { writePdf } from './sample-pdf';

/** The section after the position links page 1 of a PDF whose reading lists a figure and a problem. */
export function withReadPage(folder: string): void {
  const pdf = join(folder, 'inputs/lecture.pdf');
  writePdf(pdf, [['Interference of two paths'], ['Second page']]);
  const [registered, status, model] = runPython(folder, [{ op: 'source.register', path: pdf }, { op: 'course.status' }, { op: 'curriculum.view' }]) as {
    ok: Record<string, any>;
  }[];
  const source = registered.ok.source;
  const position = status.ok.position.concept_id as string;
  const plan = model.ok;
  const next = plan.route[plan.route.indexOf(position) + 1] as string;
  const ref = { source_id: source.id, revision: source.revision, unit_id: 'page-1' };
  for (const concept of plan.concepts) if (concept.id === next) concept.links = [...(concept.links ?? []), ref];
  const results = runPython(folder, [
    {
      op: 'source.readings.save',
      source_id: source.id,
      readings: [
        {
          page: 1,
          text: 'Two paths $A$ and $B$ reach the detector.',
          figures: [{ label: 'Figure 1', caption: 'Two paths', description: 'A source, two slits and a screen.', box: [0.1, 0.1, 0.9, 0.5] }],
          problems: ['The equation at the foot of the page is cut off'],
        },
      ],
    },
    { op: 'curriculum.save', concepts: plan.concepts, route: plan.route, coverage: plan.coverage, chapters: plan.chapters },
    // The plan changed, so the next section's preparation is stale. The Python app marks it so before a lesson starts;
    // the port does not reconcile preparation yet (lane A), so the starting state has it marked already.
    { op: 'preparation.reconcile' },
  ]);
  for (const result of results) if (!('ok' in result)) throw new Error(JSON.stringify(result));
}
