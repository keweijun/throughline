// A long course for judging the route at real scale: bun tests/browser/hosts/long_course_browser_fixture.ts [port].
// Port of tests/long_course_browser_fixture.py.
//
// Twelve built chapters of uneven length (130 sections, one chapter of 30) and an outlined chapter not built yet; the
// first 40 sections have completed lessons and the learner is at section 41.
import { join } from 'node:path';
import { execute, fakeModel, reply, scratch, serve } from '../host';

const root = scratch();
await execute(root, { op: 'course.init', title: 'Mathematical Methods for Physics' });

const SIZES = [6, 9, 14, 8, 30, 10, 12, 7, 15, 11, 5, 3];
const TITLES = [
  'Vectors', 'Complex numbers', 'Calculus of several variables', 'Matrices', 'Linear algebra',
  'Fourier series', 'Fourier transforms', 'Ordinary differential equations', 'Partial differential equations',
  'Special functions', 'Probability', 'Tensors',
];
const chapters = [...TITLES.map((title, i) => ({ id: `ch${i + 1}`, title })), { id: 'ch13', title: 'Group theory' }];
await execute(root, { op: 'curriculum.outline', chapters });
const route: string[] = [];
for (const [i, size] of SIZES.entries()) {
  const n = i + 1;
  const concepts = Array.from({ length: size }, (_, k) => ({ id: `c${n}-${k + 1}`, title: `${TITLES[n - 1]} ${k + 1}` }));
  await execute(root, { op: 'curriculum.chapter.save', chapter_id: `ch${n}`, concepts });
  route.push(...concepts.map((c) => c.id));
}

for (const [i, cid] of route.slice(0, 41).entries()) {
  await execute(root, { op: 'mainline.enter', concept_id: cid, goal: 'Study', next_step: 'Read', request_id: `enter-${i}` });
  if (i === 40) break;
  const turn = `lesson-${i}`;
  await execute(root, { op: 'stream.start', id: turn, concept_id: cid, prompt: 'Teach', channel: 'mainline' });
  await execute(root, { op: 'stream.event', id: turn, attempt: 1, sequence: 1, kind: 'final', text: '## Lesson\n\nA short lesson.' });
  await execute(root, { op: 'stream.event', id: turn, attempt: 1, sequence: 2, kind: 'complete' });
}

serve({
  folders: [root],
  settings: join(root, 'settings.json'),
  models: fakeModel((prompt, turn) => {
    let text = prompt.includes('Practice only') ? '{"questions": []}' : '## Lesson\n\nA short lesson.';
    if (prompt.includes('This reply teaches step')) text += '\n<lesson-step>{"remaining": []}</lesson-step>';
    reply(turn, text);
  }),
});
