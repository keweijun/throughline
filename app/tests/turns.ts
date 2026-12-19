// The turn scenarios of scripts/python-turns.py, run through the port with the same canned replies, to compare every
// prompt with the Python app's (tests/turns.test.ts).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ModelAccess, ModelRunner, Prompt, RunOptions } from '../core/model/runner';
import type { Course } from '../core/course/course';
import type { Teacher } from '../core/teach/teacher';
import type { Learning } from '../core/teach/learning';

const REPLIES = JSON.parse(readFileSync(join(import.meta.dir, 'fixtures/turn-replies.json'), 'utf8')) as Record<string, string>;
const LESSONS = JSON.parse(readFileSync(join(import.meta.dir, 'fixtures/lesson-replies.json'), 'utf8')) as Record<string, string>;

/** The canned reply for a prompt, by what it asks (python-turns.py reply_for). */
export function replyFor(text: string): string {
  if (text.includes('Branch decision protocol')) return REPLIES.sidequestion;
  if (text.includes('Continue this same side-question conversation') || text.includes('The learner accepted the supplement')) return REPLIES.followup;
  if (text.includes('Practice only')) {
    if (text.includes('Practice only: return JSON {"questions"')) return REPLIES['practice-generate'];
    if (text.includes('"parts":["correct, partly_correct')) return REPLIES['practice-assess'];
    return REPLIES['practice-help'];
  }
  if (text.includes('Internal preparation task (not a learner question')) return REPLIES.preparation;
  if (text.includes('telling their teacher how they like to be taught')) return REPLIES.memory;
  if (text.includes('Consolidate the course memory')) return REPLIES.consolidation;
  if (text.includes('Write its key points from the lessons taught')) return REPLIES.key_points;
  if (text.includes('opens with one short paragraph on how its sections connect')) return REPLIES.chapter_sheet;
  if (text.includes('You are drilling the learner')) return REPLIES.drill;
  const step = /This reply teaches step (\d+)/.exec(text)?.[1];
  return step ? (LESSONS[step] ?? LESSONS['3']) : LESSONS['3'];
}

export class TurnScripted implements ModelAccess, ModelRunner {
  prompts: Prompt[] = [];
  runner() {
    return this;
  }
  async run(prompt: Prompt, { emit, signal }: RunOptions): Promise<void> {
    this.prompts.push(prompt);
    const reply = replyFor(prompt.text());
    for (const part of [reply.slice(0, 20), reply.slice(20)]) {
      if (signal.aborted) return;
      emit({ kind: 'delta', text: part });
    }
    emit({ kind: 'final', text: reply });
    emit({ kind: 'complete' });
  }
}

type Doc = Record<string, unknown>;

export async function runTurns(scenario: string, teacher: Teacher, learning: Learning, course: Course): Promise<void> {
  const position = course.records.setting<Doc>('position')!.concept_id as string;
  const main = course.records.briefTurns().filter((t) => t.channel === 'mainline' && t.concept_id === position && !t.chapter_id).at(-1)!;
  if (scenario === 'questions') {
    learning.ask({ id: 'q1', question: 'Why does the phase not matter?', selection: 'global phase', selected_turn_id: main.id, main_turn_id: main.id, anchor: { concept_id: position } });
    await teacher.idle();
    learning.reply('q1', { id: 'r1', question: 'Any unit number?' });
  } else if (scenario === 'practice') {
    learning.replace(position);
    await teacher.idle();
    const task = (learning.practiceState().tasks as Doc[]).filter((t) => t.concept_id === position && t.status === 'pending').at(-1)!;
    learning.act(task.id as string, 'assess', { answer: 'Probabilities are squared magnitudes.' });
    await teacher.idle();
    learning.act(task.id as string, 'hint');
    await teacher.idle();
    learning.act(task.id as string, 'ask', { question: 'What does (b) ask?' });
  } else if (scenario === 'background') {
    learning.askMemory('m1', 'Keep examples short', position);
    await teacher.idle();
    const plan = course.plan();
    const following = plan.route[plan.route.indexOf(position) + 1];
    learning.schedule();
    await teacher.idle();
    learning.enter(following, 'enter-1');
    await teacher.idle();
    for (let i = 0; i < 6; i++) {
      if (!learning.idleKeyPoints()) break;
      await teacher.idle();
    }
  } else if (scenario === 'drill') {
    learning.startDrill({ id: 'd1' });
    await teacher.idle();
    learning.sendDrill('d1');
  } else throw new Error(`unknown scenario ${scenario}`);
  await teacher.idle();
}
