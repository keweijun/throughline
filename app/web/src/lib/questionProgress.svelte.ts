/** One question as the pager shows it: `title` and options may hold formulas; an option's `label` is what is sent. */
export type PagedQuestion = {
  id: string;
  title: string;
  header?: string;
  options: { label: string; description?: string }[];
  /** Whether the learner may answer in their own words besides the options; without options that is the only way. */
  other: boolean;
  secret?: boolean;
};

export const OTHER = '__other';

/** Where the learner is in a set of questions, and what they have picked and written so far. */
export class QuestionProgress {
  at = $state(0);
  sent = $state(false);
  chosen = $state<Record<string, string>>({});
  own = $state<Record<string, string>>({});

  answer(question: PagedQuestion) {
    const picked = this.chosen[question.id];
    return (!question.options.length || picked === OTHER ? this.own[question.id]?.trim() : picked) ?? '';
  }
}

// The transcript redraws a message elsewhere once its turn ends, so what is picked is kept by message, not by card.
const kept = new Map<string, QuestionProgress>();
export function progressFor(message: string) {
  let progress = kept.get(message);
  if (!progress) kept.set(message, (progress = new QuestionProgress()));
  return progress;
}
