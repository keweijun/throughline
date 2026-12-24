// A library with one course whose first section's lesson and key points are written, for sharing it as a course package
// (ADR 0020). Port of tests/packages_browser_fixture.py.
import { join } from 'node:path';
import { CodexAgent } from '../../../core/studio/codex-agent';
import { CodexStatus } from '../../../local/checks';
import { Launcher } from '../../../local/launcher';
import { localStudio } from '../../../local/seams';
import { execute, fakeModel, reply, scratch, serve } from '../host';

const root = scratch();
const library = join(root, 'library');
const course = join(library, 'quantum-v1');
await execute(course, { op: 'course.init', title: 'Introductory Quantum Mechanics' });
await execute(course, {
  op: 'curriculum.save',
  route: ['wave', 'state'],
  coverage: [],
  concepts: [
    { id: 'wave', title: 'Wave superposition' },
    { id: 'state', title: 'Quantum states', prerequisites: ['wave'] },
  ],
});
await execute(course, { op: 'course.profile.save', profile: { goal: 'Pass the midterm', depth: 'standard' } });
await execute(course, { op: 'mainline.enter', concept_id: 'wave', goal: 'Interference', next_step: 'Begin', request_id: 'w' });
await execute(course, { op: 'lesson.begin', id: 'one', concept_id: 'wave', steps: ['Path amplitudes', 'Adding amplitudes'] });
for (const [id, text] of [
  ['one', 'Each path carries a complex amplitude.'],
  ['two', 'Add the amplitudes, then square them.'],
]) {
  await execute(course, { op: 'stream.start', id, concept_id: 'wave', prompt: 'Teach', channel: 'mainline' });
  await execute(course, { op: 'stream.event', id, attempt: 1, sequence: 1, kind: 'final', text });
  await execute(course, { op: 'stream.event', id, attempt: 1, sequence: 2, kind: 'complete' });
  await execute(course, { op: 'lesson.step', id: 'one', turn_id: id });
  await execute(course, { op: 'lesson.reply', id: 'one', turn_id: id });
}
// The lesson's last step wrote the section's key points (ADR 0024), which travel with the lessons (ADR 0020).
await execute(course, {
  op: 'key_points.save',
  concept_id: 'wave',
  turn_id: 'two',
  origin: 'lesson',
  points: [{ statement: 'Add the amplitudes before squaring.', step: 2 }],
});

const fakeStudio = join(import.meta.dir, '../../fake-studio.ts');

serve({
  library,
  models: fakeModel((_prompt, turn) => reply(turn, 'Written by the teacher.')),
  settings: join(root, 'config', 'settings.json'),
  launcher: new Launcher({ path: join(root, 'none', 'throughline.desktop'), kind: 'linux' }),
  checks: new CodexStatus(async () => [], async () => null as never),
  studio: localStudio(library, new CodexAgent([process.execPath, fakeStudio, join(root, 'studio.log'), 'old']), join(root, 'config', 'studio.json')),
});
