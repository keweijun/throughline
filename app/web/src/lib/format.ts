// Today's formatting helpers (web/src/lib/format.ts).
import { locale, t, type MessageKey } from './i18n.svelte';
import type { Turn, TurnStatus } from './course.svelte';
import type { EvidenceKind, PartStatus, PracticeAction, Task } from './learning.svelte';

type Tone = 'good' | 'caution' | 'danger' | 'accent' | 'plain';

// Labels are message keys, so a label without a translation fails the type check.

export const lessonStatus: Record<TurnStatus, { label: MessageKey; tone: Tone }> = {
  running: { label: 'Writing', tone: 'accent' },
  completed: { label: 'Saved', tone: 'plain' },
  paused: { label: 'Stopped · unfinished', tone: 'caution' },
  interrupted: { label: 'Interrupted · unfinished', tone: 'caution' },
  failed: { label: 'Failed · unfinished', tone: 'danger' },
};

export const helpLabels: Record<PracticeAction, MessageKey> = {
  hint: 'Hint' as MessageKey,
  steps: 'Key steps' as MessageKey,
  solution: 'Full solution' as MessageKey,
  assess: 'Teacher feedback' as MessageKey,
  ask: 'Question' as MessageKey,
};

const evidenceLabels: Record<EvidenceKind, MessageKey> = {
  independent: 'Solved independently' as MessageKey,
  retest_passed: 'Remembered on your own' as MessageKey,
  hinted: 'Solved with help' as MessageKey,
  needs_work: 'Needs another try' as MessageKey,
};

/** The learner-facing name of an evidence kind; an unknown kind from a newer host shows as is. */
export const evidenceLabel = (kind: string) => (Object.hasOwn(evidenceLabels, kind) ? t(evidenceLabels[kind as EvidenceKind]) : kind);

/** Each part's status after the latest assessment; an assessment from before parts gave its one part's status (ADR 0011). */
export const partStatuses = (task: Task): PartStatus[] => {
  const count = task.parts?.length || 1;
  const last = task.history.filter((h) => h.action === 'assess').at(-1);
  if (last?.parts?.length === count) return last.parts;
  if (last && count === 1) return [last.outcome === 'passed' ? 'correct' : 'not_yet'];
  return Array(count).fill('not_attempted');
};

/** An exercise is solved when every part is correct. */
export const solved = (task: Task) => partStatuses(task).every((s) => s === 'correct');

/** Whether some part was answered and is not right yet; parts simply left for later are not a miss (ADR 0011). */
export const missedPart = (task: Task) => partStatuses(task).some((s) => s === 'partly_correct' || s === 'not_yet');

/** Whether several parts are open and the question shows them. A drill question may keep its parts out of the question,
 * as a checklist for assessing an explanation (ADR 0025), so there each part's label must appear in it. */
export const severalPartsOpen = (task: Task) =>
  partStatuses(task).filter((s) => s !== 'correct').length > 1 &&
  (!task.session_id ||
    task.parts!.every((part) => {
      const label = typeof part === 'object' ? part.label : /^\s*([(（]?\w{1,3}[)）.、])/.exec(part)?.[1];
      return !!label && task.question.includes(label);
    }));

export const partLabels: Record<PartStatus, { label: MessageKey; tone: Tone }> = {
  correct: { label: 'Correct', tone: 'good' },
  partly_correct: { label: 'Partly correct', tone: 'accent' },
  not_yet: { label: 'Not yet', tone: 'caution' },
  not_attempted: { label: 'Not attempted', tone: 'plain' },
};

/** Open until solved; a skipped exercise is closed without an outcome (ADR 0011). */
export const open = (task: Task) => task.status !== 'skipped' && !solved(task);

/** A wait says how long it has taken once it passes this (ms). */
export const NOTICEABLE_WAIT = 2_000;

/** When the learner began waiting for a turn, in milliseconds: a step written ahead starts before it is asked for. */
export const waitingSince = (turn: Turn) => Math.max(turn.started_at, turn.revealed_at ?? 0) * 1000;

/** How long something has taken: "12s", "1m 5s". */
export function elapsed(ms: number) {
  const seconds = Math.max(1, Math.round(ms / 1000));
  const minutes = Math.floor(seconds / 60);
  return minutes ? `${minutes}m ${seconds % 60}s` : `${seconds}s`;
}

/** How long ago a time in seconds was, as a list of chats or sessions says it: "5 min. ago", "yesterday", "3 days ago". */
export function ago(seconds: number | null | undefined, now = Date.now()) {
  if (!seconds) return '';
  const minutes = Math.round((seconds * 1000 - now) / 60_000);
  const format = new Intl.RelativeTimeFormat(locale.language, { numeric: 'auto', style: 'narrow' });
  // "this minute" reads oddly in a list; under a minute is just now.
  if (minutes > -1) return t('just now');
  if (Math.abs(minutes) < 60) return format.format(minutes, 'minute');
  if (Math.abs(minutes) < 60 * 24) return format.format(Math.round(minutes / 60), 'hour');
  return format.format(Math.round(minutes / (60 * 24)), 'day');
}
