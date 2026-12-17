import { locale, t, type MessageKey } from './i18n.svelte';
import type { EvidenceKind, PartStatus, PracticeAction, Question, Task, TurnStatus } from './types';

type Tone = 'good' | 'caution' | 'danger' | 'accent' | 'plain';

// Labels are message keys, so a label without a translation fails the type check.

export const lessonStatus: Record<TurnStatus, { label: MessageKey; tone: Tone }> = {
  running: { label: 'Writing', tone: 'accent' },
  completed: { label: 'Saved', tone: 'plain' },
  paused: { label: 'Stopped · unfinished', tone: 'caution' },
  interrupted: { label: 'Interrupted · unfinished', tone: 'caution' },
  failed: { label: 'Failed · unfinished', tone: 'danger' },
};

export const verification = (value: string | undefined): { label: MessageKey; tone: Tone } =>
  value === 'verified' ? { label: 'Checked', tone: 'good' } : { label: 'Not checked yet', tone: 'caution' };

export const helpLabels: Record<PracticeAction, MessageKey> = {
  hint: 'Hint',
  steps: 'Key steps',
  solution: 'Full solution',
  assess: 'Teacher feedback',
  ask: 'Question',
};

const evidenceLabels: Record<EvidenceKind, MessageKey> = {
  independent: 'Solved independently',
  retest_passed: 'Remembered on your own',
  hinted: 'Solved with help',
  needs_work: 'Needs another try',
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

export const partLabels: Record<PartStatus, { label: MessageKey; tone: Tone }> = {
  correct: { label: 'Correct', tone: 'good' },
  partly_correct: { label: 'Partly correct', tone: 'accent' },
  not_yet: { label: 'Not yet', tone: 'caution' },
  not_attempted: { label: 'Not attempted', tone: 'plain' },
};

/** Open until solved; a skipped exercise is closed without an outcome (ADR 0011). */
export const open = (task: Task) => task.status !== 'skipped' && !solved(task);

/** Every turn that answers a side question: the answer, a foundation supplement and follow-up replies. */
export const questionTurnIds = (question: Question) =>
  [question.turn_id, question.supplement_turn_id, ...(question.replies ?? []).map((r) => r.turn_id)].filter((id): id is string => !!id);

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
