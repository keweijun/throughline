// A real Codex side question on a copy of a real course: asks about the current lesson, waits for the answer and its
// decision, and prints timings and the recorded decision (no course text). Uses the owner's teacher settings.
//
//   bun scripts/real-question.ts <converted course copy> [--model <id>] [--tier <id>]
import { Course } from '../core/course/course';
import { Teacher } from '../core/teach/teacher';
import { codexModels, localSeams, FolderCourses } from '../local/seams';

const folder = process.argv[2];
const flag = (name: string) => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : undefined);
const seams = localSeams(new FolderCourses([folder]), codexModels({ model: flag('--model'), serviceTier: flag('--tier') }));
const entry = (await seams.courses.list({ id: 'local' } as never))[0];
const course = new Course(entry.key, folder);
const teacher = new Teacher(course, seams.models({ id: 'local' } as never, entry));
const position = course.records.setting<Record<string, string>>('position')!.concept_id;
const main = course.records.briefTurns().filter((t) => t.channel === 'mainline' && t.concept_id === position && !t.chapter_id).at(-1)!;
let first = 0;
const started = Date.now();
course.subscribe((e) => {
  if (e.type === 'delta' && !first) first = Date.now() - started;
});
teacher.learning.ask({ id: 'real-q1', question: 'Could you say again, briefly, what the key idea of this lesson is?', main_turn_id: main.id, anchor: { concept_id: position } });
await teacher.idle();
const turn = course.records.turn('branch:real-q1')!;
const branch = course.records.all('web_branches').get('real-q1') as Record<string, unknown>;
console.log(
  JSON.stringify({
    status: turn.status,
    error: turn.error ?? null,
    first_delta_ms: first,
    total_ms: Date.now() - started,
    reply_chars: ((turn.final_text as string) ?? '').length,
    branch_status: branch.status,
    decision: branch.decision ? { depth: (branch.decision as Record<string, unknown>).depth, category: (branch.decision as Record<string, unknown>).category } : null,
  }),
);
await teacher.close();
course.close();
