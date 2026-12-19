// The seam "how the model is reached". The core hands a runner a prompt and receives events; locally the runner is
// the Codex app server (core/model/codex.ts), a host with many accounts supplies its own.

/** A teaching prompt: `instructions` (teacher instructions and stable course data, sent as developer instructions so
 * the model's prompt cache can reuse them) and `request` (the course state and the request, the turn's input). A
 * background prompt has no instructions. `text()` is the whole prompt, as one string. */
export class Prompt {
  constructor(
    readonly instructions: string | null,
    readonly request: string,
  ) {}
  text(): string {
    return this.instructions === null ? this.request : this.instructions + '\n' + this.request;
  }
}

/** What a runner reports while a turn runs. `final` carries the authoritative reply text; `complete` ends the turn. */
export type ModelEvent =
  | { kind: 'delta'; text: string }
  | { kind: 'final'; text: string }
  | { kind: 'complete'; usage?: Record<string, number> };

/** Which model a turn needs: the teacher, or the small model for background work. `channel` is the turn's channel, so a
 * host that records each call can tell background work from the learner's own requests. */
export type ModelChoice = { small?: boolean; fast?: boolean; channel?: string };

export interface RunOptions {
  /** The course folder the model may read. */
  cwd: string;
  emit: (event: ModelEvent) => void;
  /** Aborted when the learner pauses the turn: the runner stops quietly (no error), after interrupting the model. */
  signal: AbortSignal;
  /** Local image files sent with the prompt. */
  images?: string[];
}

export interface ModelRunner {
  /** Runs one turn. Resolves when the turn completed (after emitting `complete`) or was cancelled; rejects with an Error
   * whose message the learner can act on when the model failed. */
  run(prompt: Prompt, options: RunOptions): Promise<void>;
}

/** Chooses the runner for a turn. */
export interface ModelAccess {
  runner(choice: ModelChoice): ModelRunner;
}
