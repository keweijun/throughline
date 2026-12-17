// A fake model for tests: replies from tests/fixtures/lesson-replies.json by the step a prompt asks for, as the
// Python scenario script (scripts/python-prompts.py) replies.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ModelAccess, ModelRunner, Prompt, RunOptions } from '../core/model/runner';

const REPLIES = JSON.parse(readFileSync(join(import.meta.dir, 'fixtures/lesson-replies.json'), 'utf8')) as Record<string, string>;

export class Scripted implements ModelAccess, ModelRunner {
  prompts: Prompt[] = [];
  /** Milliseconds between deltas; a test can hold a turn running. */
  delay = 0;
  runner() {
    return this;
  }
  async run(prompt: Prompt, { emit, signal }: RunOptions): Promise<void> {
    this.prompts.push(prompt);
    const text = prompt.text();
    const step = /This reply teaches step (\d+)/.exec(text)?.[1] ?? '1';
    const reply = /first lesson for this section|first lesson of the chapter/.test(text) ? REPLIES.first : REPLIES[step];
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
