// One exercise, and a teacher that reports the images it was sent with an answer or a question.
// Port of tests/answer_images_browser_fixture.py.
import { statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { execute, fakeModel, reply, scratch, serve } from '../host';

const root = scratch();
await execute(root, { op: 'course.init', title: 'Handwritten answers' });
await execute(root, { op: 'curriculum.save', concepts: [{ id: 'a', title: 'Integrals' }], route: ['a'], coverage: [] });
await execute(root, { op: 'mainline.enter', concept_id: 'a', goal: 'Integrate', next_step: 'practice', request_id: 'a' });
const job = { id: 'questions', concept_id: 'a', action: 'generate' };
await execute(root, { op: 'practice.job', job });
await execute(root, { op: 'stream.start', id: job.id, concept_id: 'a', prompt: 'Exercise service', channel: 'practice', record_user: false });
await execute(root, {
  op: 'stream.event',
  id: job.id,
  attempt: 1,
  sequence: 1,
  kind: 'final',
  text: JSON.stringify({ questions: [{ question: 'Integrate x by hand.', origin: 'self_created', source_refs: [] }] }),
});
await execute(root, { op: 'stream.event', id: job.id, attempt: 1, sequence: 2, kind: 'complete' });
await execute(root, { op: 'practice.complete', id: job.id });

const imagesDir = resolve(join(root, 'answer_images'));

serve({
  folders: [root],
  settings: join(root, 'settings.json'),
  models: fakeModel((prompt, turn) => {
    const seen = turn.images.filter((p) => {
      try {
        return statSync(p).isFile() && resolve(dirname(p)) === imagesDir;
      } catch {
        return false;
      }
    });
    const report = `I read ${seen.length} images in the course workspace.`;
    reply(turn, prompt.includes('Practice only') ? JSON.stringify({ feedback: report, outcome: 'passed' }) : report);
  }),
});
