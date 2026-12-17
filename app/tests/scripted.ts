// A fake model for tests: replies from tests/fixtures/lesson-replies.json by the step a prompt asks for, as the
// Python scenario script (scripts/python-prompts.py) replies.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ModelAccess, ModelRunner, Prompt, RunOptions } from '../core/model/runner';

const REPLIES = JSON.parse(readFileSync(join(import.meta.dir, 'fixtures/lesson-replies.json'), 'utf8')) as Record<string, string>;

export class Scripted implements ModelAccess, ModelRunner {
  prompts: Prompt[] = [];
  /** The image files sent with each prompt, by name. */
  images: string[][] = [];
  /** Milliseconds between deltas; a test can hold a turn running. */
  delay = 0;
  runner() {
    return this;
  }
  async run(prompt: Prompt, { emit, signal, images = [] }: RunOptions): Promise<void> {
    this.prompts.push(prompt);
    this.images.push(images.map((path) => path.split(/[\\/]/).pop()!));
    const text = prompt.text();
    const step = /This reply teaches step (\d+)/.exec(text)?.[1] ?? '1';
    const reply = /first lesson for this section|first lesson of the chapter/.test(text) ? REPLIES.first : (REPLIES[step] ?? REPLIES['3']);
    for (const part of [reply.slice(0, 20), reply.slice(20)]) {
      if (this.delay) await new Promise((resolve) => setTimeout(resolve, this.delay));
      if (signal.aborted) return;
      emit({ kind: 'delta', text: part });
    }
    emit({ kind: 'final', text: reply });
    emit({ kind: 'complete' });
  }
}

/** Gives prepared-step ids (random) the names step:1, step:2... in order of appearance, in every prompt alike. */
export function normalise(prompts: string[]): string[] {
  const names = new Map<string, string>();
  return prompts.map((p) =>
    p.replace(/step:[0-9a-f-]{36}/g, (id) => {
      if (!names.has(id)) names.set(id, `step:${names.size + 1}`);
      return names.get(id)!;
    }),
  );
}

/** The scenarios of scripts/python-prompts.py, run through the port. */
export async function runScenario(scenario: string, teacher: import('../core/teach/teacher').Teacher, course: import('../core/course/course').Course) {
  type Doc = Record<string, unknown>;
  const position = course.records.setting<Doc>('position')!.concept_id as string;
  if (scenario === 'new-lesson') {
    teacher.startLesson({ id: 'lesson-new', kind: 'new' });
    await teacher.idle();
    const lesson = course.records.lesson('lesson-new')!;
    const check = (lesson.steps as Doc[])[0].check as Doc;
    const wrong = [...(check.options as Doc[]).keys()].find((i) => i !== check.correct)!;
    teacher.answerCheck('lesson-new', 'lesson-new', wrong);
    await teacher.idle();
    teacher.continueLesson('lesson-new', { id: 'continue-1' });
    await teacher.idle();
    teacher.continueLesson('lesson-new', { id: 'continue-2' });
  } else if (scenario === 'first-lesson' || scenario === 'first-lesson-images') {
    const plan = course.plan();
    teacher.enterSection(plan.route[plan.route.indexOf(position) + 1], 'enter-1');
    await teacher.idle();
    teacher.startLesson({ id: 'lesson-first' });
  } else if (scenario === 'continue') {
    const lesson = course.records.lessons(position).find((l) => !l.replaced_by && (l.steps as Doc[]).some((s) => !s.turn_id))!;
    teacher.discardPrepared();
    teacher.continueLesson(lesson.id as string, { id: 'continue-1' });
  } else throw new Error(`unknown scenario ${scenario}`);
  await teacher.idle();
}
