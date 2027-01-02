// The learner's own work in a course beyond lessons, as the page holds it (today's store.svelte.ts: questions,
// practice, annotations, memory, key points, review, drills, the side panel's Questions and Notes): views derived from
// the live copy where the rows are there (side questions, annotations, memory, exercises' outcomes, key points' rows,
// review sets, drills, sheets), bodies loaded with a section (lib/course `sectionHooks`: exercises with their history,
// side questions as stored, key points), and the actions, which POST to core/server/learning.ts.
//
// Conventions follow lib/course.svelte.ts: views are getters over `live.rows(...)`, actions are clicks first (an
// optimistic Edit where the copy holds the row), confirmed by the seq their answer names.
import { SvelteMap } from 'svelte/reactivity';
import { tick } from 'svelte';
import { live, Edit, type Row } from './live.svelte';
import { course, sectionHooks, type CheckChoice, type Turn } from './course.svelte';
import { reader } from './reader.svelte';
import { api } from './api';
import { host } from './host.svelte';
import { t } from './i18n.svelte';
import { drafts } from './drafts.svelte';
import { letGo, placeIs } from './keep-place';
import { scrollStage, stageHeight, stageOffset, stageScroll } from './stage';
import { flash, locate, occurrences } from './highlight';
import type { Ref } from './reader.svelte';
import { panelCoversLesson } from './media';
import { passagesOf, sameQuote, type AskedPassage, type Quote } from './quotes';

const rows = <T>(table: string) => [...live.rows(table).values()] as unknown as T[];
export const newId = () => crypto.randomUUID();

// ---- types (today's web/src/lib/types.ts, the fields the views read) ----

export type PartStatus = 'correct' | 'partly_correct' | 'not_yet' | 'not_attempted';
export type PracticeAction = 'hint' | 'steps' | 'solution' | 'assess' | 'ask';
export type EvidenceKind = 'independent' | 'retest_passed' | 'hinted' | 'needs_work';
export type SkipReason = 'too_easy' | 'too_tedious' | 'not_relevant';
export type Decision = { depth: 'short' | 'long'; category: string; rationale: string; suggest_supplement: boolean; supplement_goal?: string; target_concept_id?: string | null };
export type QuestionReply = { id: string; question: string; selection: string; passages?: AskedPassage[] | null; turn_id: string; created_at?: number; images?: string[] };
export type Question = {
  id: string;
  question: string;
  /** The first passage quoted; `passages` lists them all when there is more to say than that. */
  selection: string;
  passages?: AskedPassage[] | null;
  images?: string[];
  anchor: { scroll_y?: number; concept_id?: string | null };
  restore_point: { concept_id?: string };
  main_turn_id: string | null;
  selected_turn_id: string | null;
  selected_task_id?: string | null;
  turn_id: string;
  status: 'unanswered' | 'answered' | 'suggested' | 'supplement';
  decision: Decision | null;
  choice: 'accept' | 'decline' | null;
  supplement_turn_id?: string;
  returned?: boolean;
  from_sender?: boolean;
  created_at?: number;
  replies?: QuestionReply[];
};
export type PracticeHistory = {
  action: PracticeAction;
  feedback: string;
  outcome?: 'passed' | 'needs_work';
  parts?: PartStatus[];
  attempt?: PartStatus[];
  kind?: EvidenceKind;
  answer?: string;
  images?: string[];
  question?: string;
};
export type Task = {
  id: string;
  concept_id: string;
  question: string;
  parts?: (string | { label?: string; text: string; concept_ids?: string[] })[];
  origin: 'source' | 'self_created' | 'review' | 'chapter_quiz';
  tests_concept_ids?: string[];
  set_id?: string;
  session_id?: string;
  drill_turn_id?: string;
  marks?: number;
  kind?: 'apply' | 'recall';
  idea?: string;
  options?: { text: string; explanation: string }[];
  correct?: number;
  answer?: { choice: CheckChoice; correct: boolean; at: number };
  chapter_id?: string;
  quiz_id?: string;
  from_task_id?: string;
  exercise?: string;
  variant_of?: string;
  created_at?: number;
  source_refs: Ref[];
  status: 'pending' | 'attempted' | 'deferred' | 'skipped';
  skip_reason?: SkipReason;
  history: PracticeHistory[];
  part_of?: string;
};
/** An exercise's live row: what lists show without its body (core/course/exercises.ts). */
export type ExerciseRow = {
  id: string;
  section_id: string;
  origin: string;
  kind: string | null;
  status: string;
  set_id: string | null;
  session_id: string | null;
  chapter_id: string | null;
  part_count: number;
  part_statuses: PartStatus[] | null;
  attempt_count: number;
  outcome: 'right' | 'missed' | 'partly' | 'unanswered';
  created_at: number | null;
  updated_at: number;
};
export type PracticeJobRow = { id: string; action: string; section_id: string | null; exercise_id: string | null; purpose: string | null; set_id: string | null; processed: number | null; error: string | null; withdrawn_at: number | null; answer: string | null; question: string | null; images: string[] | null; variant_of: string | null; note: string | null; replaces: string[] | null };
export type KeyPoint = { statement: string; holds_when?: string; common_mistake?: string; turn_id?: string; source_refs: Ref[] };
export type SectionKeyPoints = { concept_id: string; points: KeyPoint[] };
export type KeyPointsRow = { section_id: string; origin: string; turn_id: string | null; point_count: number; written_at: number; requests: { text: string; at: number }[] | null };
export type ChapterSheetRow = { chapter_id: string; connection: string; basis: Record<string, number>; turn_id: string | null; written_at: number };
export type AnnotationSource = Ref & { label?: string; page?: number };
export type Annotation = {
  id: string;
  kind: 'highlight' | 'note' | 'bookmark';
  section_id: string;
  turn_id: string | null;
  task_id: string | null;
  sheet_id: string | null;
  passage: string;
  occurrence: number | null;
  note: string;
  source: AnnotationSource | null;
  key_points?: boolean;
  from_sender?: boolean;
  images?: string[];
  created_at: number;
  updated_at: number;
};
export type NoteQuote = {
  concept_id: string;
  passage: string;
  occurrence?: number;
  turn_id?: string | null;
  task_id?: string | null;
  source?: AnnotationSource | null;
  key_points?: boolean;
  sheet_id?: string | null;
};
export type MemoryEntry = { id: string; kind: 'preference' | 'taught_term' | 'difficulty'; status: string; section_id: string | null; text: string; created_at: number; updated_at: number | null };
export type MemoryRequestRow = { id: string; text: string; section_id: string; turn_id: string; created_at: number };
export type DrillSessionRow = { id: string; kind: string; way: string | null; section_id: string | null; chapter_id: string | null; created_at: number; updated_at: number | null };
export type SheetRow = { id: string; title: string; scope: { chapter_ids?: string[]; concept_ids?: string[] } | null; created_at: number; updated_at: number | null };
export type ReviewSetRow = { id: string; kind: string; section_id: string | null; chapter_id: string | null; prepared: number | null; closed_at: number | null; created_at: number };
export type DrillWay = 'questions' | 'walkthrough' | 'explain' | 'oral' | 'confusable';
export type DrillStart = { kind?: DrillSession['kind']; way?: DrillWay; scope?: { chapter_ids?: string[]; concept_ids?: string[] }; chapter_id?: string; concept_id?: string; message?: string };
export type DrillSession = {
  id: string;
  kind: 'drill' | 'chapter' | 'warm_up';
  scope?: { chapter_ids?: string[]; concept_ids?: string[] };
  chapter_id?: string;
  concept_id?: string;
  created_at: number;
  updated_at?: number;
  turn_ids: string[];
  messages?: Record<string, string>;
  way?: DrillWay;
  origin?: 'studio';
  title?: string;
  note?: string;
  exam?: boolean;
  handoffs?: Record<string, { label: string; request: string }>;
  sections: string[];
  task_ids: string[];
};
export type ReviewSet = {
  id: string;
  kind: 'for_me' | 'request' | 'warm_up' | 'chapter_quiz';
  request?: string;
  scope?: { chapter_ids?: string[]; concept_ids?: string[] };
  concept_id?: string;
  chapter_id?: string;
  note?: string;
  created_at: number;
  closed_at?: number;
  task_ids: string[];
  answered: number;
  right: number;
  open: boolean;
};
export type ReviewState = {
  sets: ReviewSet[];
  reviewable: number;
  sections: string[];
  warm_ups: Record<string, string[]>;
  tasks: Task[];
  jobs: Record<string, unknown>[];
};
export type Mistake = {
  id: string;
  kind: 'exercise' | 'quiz' | 'review' | 'check';
  concept_id: string;
  concept_ids: string[];
  task_id?: string;
  chapter_id?: string;
  turn_id?: string;
  question: string;
  part?: string;
  answer?: string;
  feedback?: string;
  idea?: string;
  chosen?: string | null;
  correct_answer?: string;
  why?: string;
  missed_at: number | null;
  last_missed_at: number | null;
  right_at: number | null;
};
export type Sheet = {
  id: string;
  title: string;
  markdown: string;
  scope: { chapter_ids?: string[]; concept_ids?: string[] };
  created_at: number;
  updated_at: number;
};
export const REVIEW_TABS = ['home', 'points', 'mistakes', 'sheets', 'sets'] as const;
export type ReviewTab = (typeof REVIEW_TABS)[number];
const REVIEW_TABLES = new Set(['exercises', 'review_sets', 'drill_sessions', 'drill_turns', 'sheets', 'practice_jobs', 'lesson_steps', 'review_warm_ups']);
export type PreparationJobRow = { id: string; section_id: string; status: string; reason: string | null; language: string | null; used_by: string | null; created_at: number };
export type DeferredExplanation = { id: string; interaction_id: string | null; target_section_id: string | null; status: 'pending' | 'resolved'; provisional_answer_interaction_id: string | null; answer_interaction_id: string | null };
export type TurnAttempt = { attempt: number | null; status: string | null; text: string };
export type SectionSource = Ref & { verification?: string };
export type SetAsideSource = Ref & { disposition: 'deferred' | 'needs_review'; reason?: string };

/** An exercise is solved when every part is correct (live row version of format.solved). */
export const exerciseSolved = (e: ExerciseRow) => (e.part_statuses?.length ? e.part_statuses.every((s) => s === 'correct') : e.outcome === 'right');
/** Open until solved; a skipped exercise is closed without an outcome (live row version of format.open). */
export const exerciseOpen = (e: ExerciseRow) => e.status !== 'skipped' && !exerciseSolved(e);

class Learning {
  /** Exercises as the practice view shows them (practice.list's tasks), by id: loaded with their section. */
  tasks = new SvelteMap<string, Task>();
  /** Side questions as stored (with replies and images), by id: loaded with their section, else built from rows. */
  #questions = new SvelteMap<string, Question>();
  /** Annotations as stored (with key_points, images and from_sender, which live rows omit), by id. */
  #annotations = new SvelteMap<string, Annotation>();
  #annotationsLoading = false;
  #annotationsQueued = false;
  #annotationsLoadedFor: string | null = null;
  /** Each section's key points, loaded with it. */
  keyPoints = new SvelteMap<string, KeyPoint[]>();
  /** Earlier unfinished attempts of regenerated turns, by turn id. */
  attempts = new SvelteMap<string, TurnAttempt[]>();
  /** Each loaded section's linked sources and set-aside coverage entries (About this section). */
  sectionSources = new SvelteMap<string, SectionSource[]>();
  sectionSetAside = new SvelteMap<string, SetAsideSource[]>();
  /** Question texts of deferred explanations, by id: loaded with their target section. */
  deferredQuestions = new SvelteMap<string, string>();

  // ---- the side panel's Questions and Notes (today's store) ----
  /** The passages waiting in each question box: a thread's follow-up box by its question's id, the new question's as ''. */
  #quotes = $state<Record<string, Quote[]>>({});
  openQuestion = $state<string | null>(null);
  focusThread = $state<string | null>(null);
  /** A follow-up just sent, brought into view once its row is here. */
  focusReply: string | null = null;
  noteQuote = $state<NoteQuote | null>(null);
  focusAnnotation = $state<string | null>(null);
  editAnnotation = $state(false);
  /** A pause request for the next question asked. */
  pause = $state(false);
  /** Section whose menu asked for a New lesson (ADR 0031); LessonRequest consumes it. */
  lessonRequest = $state<string | null>(null);

  // ---- the Review place (today's store) ----
  reviewOpen = $state(false);
  drillOpen = $state<string | null>(null);
  reviewTab = $state<ReviewTab>('home');
  sheetOpen = $state<string | null>(null);
  reviewFor = $state<string | null>(null);
  review = $state<ReviewState | null>(null);
  mistakes = $state<Mistake[]>([]);
  drillSessions = $state<DrillSession[]>([]);
  sheetList = $state<Sheet[]>([]);
  #reviewLoading = false;
  #reviewQueued = false;
  #reviewScheduled = false;
  #reviewLoadedFor: string | null = null;
  #fetchingTurnTexts = new Set<string>();

  constructor() {
    sectionHooks.body.push((id, body) => this.#body(id, body as never));
    sectionHooks.clear.push(() => {
      this.tasks.clear();
      this.#questions.clear();
      this.#annotations.clear();
      this.#annotationsLoadedFor = null;
      this.keyPoints.clear();
      this.attempts.clear();
      this.sectionSources.clear();
      this.sectionSetAside.clear();
      this.deferredQuestions.clear();
      this.courseExercises.clear();
      this.openQuestion = null;
      this.#quotes = {};
      this.focusThread = null;
      this.reviewOpen = false;
      this.drillOpen = null;
      this.sheetOpen = null;
      this.reviewTab = 'home';
      this.reviewFor = null;
      this.review = null;
      this.mistakes = [];
      this.drillSessions = [];
      this.sheetList = [];
      this.#reviewLoadedFor = null;
    });
    reader.tabs = ['source', 'questions', 'notes'];
    reader.bookmarks = { find: (section, ref) => this.bookmark(section, ref), toggle: (section, ref) => void this.toggleBookmark(section, ref) };
    // A changed exercise or side question reloads its section's bodies (history and replies are bodies).
    live.onRow((table, row) => {
      if (REVIEW_TABLES.has(table) || (table === 'turns' && row?.channel === 'drill')) {
        if (this.reviewOpen || (live.key && this.#reviewLoadedFor === live.key)) this.#scheduleReview();
      }
      if (!row) return;
      if (table === 'exercises') {
        const ex = row as unknown as ExerciseRow;
        if (ex.origin !== 'review' && (this.tasks.has(ex.id) || course.overviews.has(ex.section_id))) void course.reloadSection(ex.section_id);
      } else if (table === 'side_questions' || table === 'side_question_replies') {
        const id = (table === 'side_questions' ? row.id : row.question_id) as string;
        const section = (live.get('side_questions', id)?.section_id as string | undefined) ?? null;
        if (section && this.#questions.has(id)) void course.reloadSection(section);
      } else if (table === 'key_points') {
        const section = (row as unknown as KeyPointsRow).section_id;
        if (course.overviews.has(section) || course.viewingId === section || course.viewingChapter !== null || this.reviewOpen) void course.reloadSection(section);
      } else if (table === 'turns') {
        const turn = row as unknown as Turn;
        if (turn.attempt > 1 && (this.attempts.get(turn.id)?.length ?? 0) < turn.attempt - 1) void this.#fetchTurnAttempts(turn.id);
      } else if (table === 'annotations') {
        if (row && !this.#annotations.has(row.id as string)) void this.loadAnnotations();
      } else if (table === 'deferred_explanations') {
        const id = row.id as string;
        const target = row.target_section_id as string | null;
        if (target && !id.startsWith('web:') && !this.deferredQuestions.has(id) && (course.overviews.has(target) || course.viewingId === target)) {
          void course.reloadSection(target);
        }
      }
    });
  }

  async #fetchTurnAttempts(turnId: string) {
    const key = live.key;
    if (!key) return;
    try {
      const body = await api.get<{ attempts?: TurnAttempt[] }>(`/api/courses/${encodeURIComponent(key)}/turns/${encodeURIComponent(turnId)}`);
      if (live.key === key && body.attempts) this.attempts.set(turnId, body.attempts);
    } catch {
      // Turn may not be stored yet.
    }
  }

  /** Each loaded section's course exercises as the plan lists them (a homework part's question and other parts). */
  courseExercises = new SvelteMap<string, { question?: string; part_of?: string; other_parts?: { question: string; concept_id?: string }[] }[]>();

  #body(
    sectionId: string,
    body: {
      tasks?: Task[];
      questions?: Question[];
      key_points?: KeyPoint[] | null;
      exercises?: { question?: string; part_of?: string }[];
      attempts?: Record<string, TurnAttempt[]>;
      links?: SectionSource[];
      set_aside?: SetAsideSource[];
      deferred_explanations?: { id: string; question?: string }[];
    },
  ) {
    this.courseExercises.set(sectionId, body.exercises ?? []);
    this.sectionSources.set(sectionId, body.links ?? []);
    this.sectionSetAside.set(sectionId, body.set_aside ?? []);
    for (const item of body.deferred_explanations ?? []) if (item.question) this.deferredQuestions.set(item.id, item.question);
    for (const [turnId, list] of Object.entries(body.attempts ?? {})) this.attempts.set(turnId, list);
    for (const task of body.tasks ?? []) this.tasks.set(task.id, task);
    for (const question of body.questions ?? []) this.#questions.set(question.id, question);
    if (body.key_points) this.keyPoints.set(sectionId, body.key_points);
    else this.keyPoints.delete(sectionId);
    if (live.key && this.#annotationsLoadedFor !== live.key) void this.loadAnnotations();
  }

  // ---- side questions ----

  /** Every side question, oldest first: the stored one when its section is loaded, else built from its rows. */
  get questions(): Question[] {
    const replies = new Map<string, QuestionReply[]>();
    for (const r of rows<QuestionReply & { question_id: string; position: number }>('side_question_replies').sort((a, b) => a.position - b.position)) {
      const list = replies.get(r.question_id) ?? [];
      list.push(r);
      replies.set(r.question_id, list);
    }
    return rows<Question & { section_id: string | null }>('side_questions')
      .map((row) => {
        const stored = this.#questions.get(row.id);
        return { ...row, ...stored, restore_point: stored?.restore_point ?? row.restore_point ?? {}, replies: stored?.replies ?? replies.get(row.id) ?? [] } as Question;
      })
      .sort((a, b) => (a.created_at ?? course.turn(a.turn_id)?.started_at ?? 0) - (b.created_at ?? course.turn(b.turn_id)?.started_at ?? 0));
  }

  question(id: string | null | undefined) {
    return id ? this.questions.find((q) => q.id === id) : undefined;
  }

  /** Every turn that answers a side question: the answer, a foundation supplement and follow-up replies. */
  questionTurnIds(question: Question) {
    return [question.turn_id, question.supplement_turn_id, ...(question.replies ?? []).map((r) => r.turn_id)].filter((id): id is string => !!id);
  }

  /** Every deferred explanation saved for a later section (`deferred_explanations` rows). */
  get deferredExplanations(): DeferredExplanation[] {
    return rows<DeferredExplanation>('deferred_explanations');
  }

  /** A deferred explanation saved for a later section (`deferred_explanations` row). */
  deferredExplanation(id: string): DeferredExplanation | undefined {
    return live.get('deferred_explanations', id) as DeferredExplanation | undefined;
  }

  /** Deferred explanations saved for a section, with their question text. */
  explanationsFor(sectionId: string | null): (DeferredExplanation & { question: string })[] {
    if (!sectionId) return [];
    return this.deferredExplanations
      .filter((e) => e.target_section_id === sectionId)
      .map((e) => ({
        ...e,
        question:
          this.deferredQuestions.get(e.id) ??
          (e.id.startsWith('web:') ? this.question(e.id.slice(4))?.question : undefined) ??
          '',
      }));
  }

  async #act<T>(path: string, body: unknown, method: 'post' | 'put' | 'delete' = 'post', edit?: Edit): Promise<T | null> {
    const url = `/api/courses/${encodeURIComponent(live.key ?? '')}${path}`;
    try {
      const answer = method === 'delete' ? await api.delete<{ result: T; seq: number }>(url) : await api[method]<{ result: T; seq: number }>(url, body);
      await live.waitFor(answer.seq);
      edit?.settle();
      return answer.result;
    } catch (e) {
      edit?.settle();
      course.error = (e as Error).message;
      return null;
    }
  }

  ask(body: Record<string, unknown>) {
    return this.#act<{ branch: Question }>('/questions', body);
  }
  reply(questionId: string, body: Record<string, unknown>) {
    return this.#act<{ reply: QuestionReply }>(`/questions/${encodeURIComponent(questionId)}/replies`, body);
  }
  choose(questionId: string, choice: 'accept' | 'decline') {
    return this.#act(`/questions/${encodeURIComponent(questionId)}/choice`, { choice });
  }
  returnToMainline(questionId: string) {
    return this.#act(`/questions/${encodeURIComponent(questionId)}/return`, {});
  }

  /** The passages quoted in a question box; null is the new question's. */
  quotes(thread: string | null): Quote[] {
    return this.#quotes[thread ?? ''] ?? [];
  }
  setQuotes(thread: string | null, quotes: Quote[]) {
    this.#quotes[thread ?? ''] = quotes;
  }

  /** The question whose follow-up box is open; one from a shared course takes no follow-ups (ADR 0020). */
  get followingUp(): string | null {
    const open = this.question(this.openQuestion);
    return open && !open.from_sender ? open.id : null;
  }

  /** Whether a question box has something in it already. */
  #started(thread: string | null) {
    const key = thread ? `followup:${thread}` : 'question';
    return this.quotes(thread).length > 0 || !!drafts.get(key).trim() || drafts.images(key).length > 0;
  }

  /** The box a passage goes to: an answer's to its own thread; any other to the follow-up being written, else a new question. */
  #boxFor(quote: { questionId?: string | null }): string | null {
    if (quote.questionId) return quote.questionId;
    const open = this.followingUp;
    return open && this.#started(open) ? open : null;
  }

  /** Whether asking about a passage adds it to a question already being written. */
  addsTo(quote: { questionId?: string | null }) {
    return this.#started(this.#boxFor(quote));
  }

  /** Ask about this passage: Questions opens with it quoted, beside any passage quoted there before. */
  askAbout(quote: Quote) {
    const box = this.#boxFor(quote);
    this.openQuestion = box;
    if (!this.quotes(box).some((q) => sameQuote(q, quote))) this.setQuotes(box, [...this.quotes(box), quote]);
    reader.openPanel('questions');
  }

  // ---- annotations (today's store: annotate, editNote, removeAnnotation, bookmarks) ----

  async loadAnnotations() {
    const key = live.key;
    if (!key) return;
    if (this.#annotationsLoading) {
      this.#annotationsQueued = true;
      return;
    }
    this.#annotationsLoading = true;
    try {
      const body = await api.get<{ annotations: (Annotation & { concept_id?: string })[] }>(`/api/courses/${encodeURIComponent(key)}/annotations`);
      if (live.key !== key) return;
      this.#annotations.clear();
      for (const item of body.annotations ?? []) {
        this.#annotations.set(item.id, { ...item, section_id: item.section_id ?? item.concept_id ?? '' });
      }
      this.#annotationsLoadedFor = key;
    } catch {
      // Live rows remain readable without extra fields.
    } finally {
      this.#annotationsLoading = false;
      if (this.#annotationsQueued) {
        this.#annotationsQueued = false;
        void this.loadAnnotations();
      }
    }
  }

  get annotations(): Annotation[] {
    return rows<Annotation>('annotations')
      .map((row) => {
        const stored = this.#annotations.get(row.id);
        return stored ? { ...stored, ...row } : row;
      })
      .sort((a, b) => a.created_at - b.created_at);
  }

  annotationsFor(sectionId: string | null): Annotation[] {
    return this.annotations.filter((a) => a.section_id === sectionId);
  }

  bookmark(sectionId: string | null, source?: AnnotationSource | null): Annotation | undefined {
    return this.annotationsFor(sectionId).find(
      (a) =>
        a.kind === 'bookmark' &&
        (source ? a.source?.source_id === source.source_id && a.source.revision === source.revision && a.source.unit_id === source.unit_id : !a.source),
    );
  }

  /** Shows the annotation at once; the server's row replaces it, or an error takes it back. */
  async annotate(annotation: { kind: Annotation['kind']; concept_id: string } & Partial<{ passage: string; occurrence: number; note: string; images: string[]; turn_id: string | null; task_id: string | null; source: AnnotationSource | null; key_points: boolean; sheet_id: string | null }>) {
    const now = Date.now() / 1000;
    const id = newId();
    const edit = new Edit(live);
    edit.put('annotations', {
      id,
      kind: annotation.kind,
      section_id: annotation.concept_id,
      turn_id: annotation.turn_id ?? null,
      task_id: annotation.task_id ?? null,
      sheet_id: annotation.sheet_id ?? null,
      passage: annotation.passage ?? '',
      occurrence: annotation.occurrence ?? 0,
      note: (annotation.note ?? '').trim(),
      source: annotation.source ?? null,
      ...(annotation.key_points ? { key_points: true } : {}),
      ...(annotation.images?.length ? { images: annotation.images } : {}),
      created_at: now,
      updated_at: now,
    } as Row);
    const result = await this.#act<{ annotation: Annotation & { concept_id?: string } }>('/annotations', { ...annotation, id }, 'post', edit);
    if (result?.annotation) {
      this.#annotations.set(result.annotation.id, { ...result.annotation, section_id: result.annotation.section_id ?? result.annotation.concept_id ?? annotation.concept_id });
    }
    return result;
  }

  async editNote(id: string, note: string, images?: string[]) {
    const edit = new Edit(live);
    edit.update('annotations', live.get('annotations', id), {
      note: note.trim(),
      ...(images ? { images } : {}),
    });
    const result = await this.#act<{ annotation?: Annotation & { concept_id?: string } }>(`/annotations/${encodeURIComponent(id)}`, images ? { note, images } : { note }, 'put', edit);
    if (result?.annotation) {
      this.#annotations.set(result.annotation.id, { ...result.annotation, section_id: result.annotation.section_id ?? result.annotation.concept_id ?? '' });
    }
    return result;
  }

  /** Removed at once; put back if the server refuses. */
  async removeAnnotation(id: string) {
    const row = live.get('annotations', id);
    const stored = this.#annotations.get(id);
    const all = live.rows('annotations');
    const key = row ? live.keyOf('annotations', row) : null;
    if (key) all.delete(key);
    this.#annotations.delete(id);
    const result = await this.#act(`/annotations/${encodeURIComponent(id)}`, undefined, 'delete');
    if (result === null && row && key && !all.has(key)) {
      all.set(key, row);
      if (stored) this.#annotations.set(id, stored);
    }
    return result;
  }

  toggleBookmark(sectionId: string, source?: AnnotationSource | null) {
    const existing = this.bookmark(sectionId, source);
    if (existing) return this.removeAnnotation(existing.id);
    return this.annotate({ kind: 'bookmark', concept_id: sectionId, ...(source ? { source } : {}) });
  }

  showAnnotation(id: string, { edit = false } = {}) {
    this.focusAnnotation = id;
    this.editAnnotation = edit;
    reader.openPanel('notes');
  }

  /** Puts a selected passage in the Notes box, to be saved as a highlight with the note written there. */
  notePassage(quote: NoteQuote) {
    this.noteQuote = quote;
    reader.openPanel('notes');
  }

  /** The chapter owning a lesson or exercise an annotation or question points at, when it is a recap or quiz question. */
  ownerChapter(item: { turn_id?: string | null; task_id?: string | null }): string | undefined {
    if (item.turn_id) return course.turn(item.turn_id)?.chapter_id ?? undefined;
    if (item.task_id) return (this.exercise(item.task_id)?.chapter_id ?? this.tasks.get(item.task_id)?.chapter_id) ?? undefined;
    return undefined;
  }

  /** Brings an annotation's lesson passage or source back into view, or a passage a search found (`flash` marks it). */
  async goTo(
    annotation: Pick<Annotation, 'section_id' | 'turn_id' | 'passage'> & Partial<Pick<Annotation, 'task_id' | 'occurrence' | 'source' | 'key_points' | 'sheet_id'>>,
    { flash: marked = false } = {},
  ) {
    if (annotation.source) {
      void reader.openSource({ ...annotation.source });
      return;
    }
    const scrollOptions = { occurrence: annotation.occurrence ?? 0, flash: marked };
    if (annotation.sheet_id) {
      this.showReview();
      this.showReviewView('sheets', annotation.sheet_id);
      await this.#scrollToPassage(`[data-sheet="${CSS.escape(annotation.sheet_id)}"] .body`, annotation.passage, scrollOptions);
      return;
    }
    const turn = course.turn(annotation.turn_id);
    if (turn?.channel === 'drill') {
      const session = this.drillSessions.find((s) => s.turn_ids.includes(turn.id));
      if (session) this.drillOpen = session.id;
      this.showReview();
      await this.#scrollToPassage(`[data-turn-id="${CSS.escape(turn.id)}"]`, annotation.passage, scrollOptions);
      return;
    }
    if (turn?.channel === 'sidequestion') {
      const question = this.questions.find((q) => this.questionTurnIds(q).includes(turn.id));
      if (question) {
        this.focusThread = question.id;
        reader.openPanel('questions');
      }
      return;
    }
    this.reviewOpen = false;
    const chapter = this.ownerChapter(annotation);
    if (chapter) course.viewChapter(chapter);
    else course.view(annotation.section_id);
    if (annotation.key_points) {
      await this.#scrollToPassage(`[data-key-points="${CSS.escape(annotation.section_id)}"]`, annotation.passage, scrollOptions);
      return;
    }
    if (annotation.task_id) {
      await this.#scrollToTask(annotation.task_id, annotation.passage, scrollOptions);
      return;
    }
    if (annotation.turn_id) await this.#scrollToLesson(annotation.turn_id, annotation.passage, scrollOptions);
  }

  async #scrollToLesson(
    turnId: string | null | undefined,
    passage: string | null | undefined,
    options: { near?: number; fallback?: number; occurrence?: number; flash?: boolean } = {},
  ) {
    await tick();
    const run = (attempt = 0) => {
      const lesson = turnId ? document.getElementById(`turn-${turnId}`) : null;
      // A lesson a New lesson replaced rests folded (ADR 0023); unfold what holds it so the passage shows.
      for (let fold = lesson?.closest('details'); fold; fold = fold.parentElement?.closest('details')) fold.open = true;
      // A passage may be in the lesson's text or in the check question that ends it.
      const blocks = lesson ? [...lesson.querySelectorAll<HTMLElement>('.lesson-body, [data-check]')] : [];
      let range: Range | null = null;
      for (const block of passage ? blocks : []) {
        range =
          options.occurrence !== undefined
            ? (occurrences(block, passage!)[options.occurrence] ?? locate(block, passage!))
            : locate(block, passage!, options.near);
        if (range) break;
      }
      if (lesson && passage && !range && !lesson.querySelector('.lesson-body') && attempt < 60) {
        if (attempt === 0) scrollStage(Math.max(0, stageOffset(lesson.getBoundingClientRect().top) - 24));
        requestAnimationFrame(() => run(attempt + 1));
        return;
      }
      let top: number | null = null;
      if (range) top = stageOffset(range.getBoundingClientRect().top) - stageHeight() / 3;
      else if (options.fallback !== undefined) top = options.fallback;
      else if (lesson) top = stageOffset(lesson.getBoundingClientRect().top) - 24;
      letGo();
      if (top !== null) scrollStage(Math.max(0, top));
      if (range) placeIs(range);
      if (range && options.flash) flash(range);
    };
    requestAnimationFrame(() => run());
  }

  async #scrollToTask(taskId: string, passage: string | null | undefined, options: { occurrence?: number; flash?: boolean } = {}) {
    await tick();
    const run = (attempt = 0) => {
      const exercise = document.getElementById(`exercise-${taskId}`);
      if (!exercise) {
        if (attempt < 60) requestAnimationFrame(() => run(attempt + 1));
        return;
      }
      const range = passage
        ? [...exercise.querySelectorAll<HTMLElement>('[data-exercise], [data-check]')].map((block) => occurrences(block, passage)[options.occurrence ?? 0]).find(Boolean)
        : undefined;
      letGo();
      if (range) scrollStage(Math.max(0, stageOffset(range.getBoundingClientRect().top) - stageHeight() / 3));
      else exercise.scrollIntoView({ block: 'center', behavior: 'instant' });
      if (range) placeIs(range);
      if (range && options.flash) flash(range);
    };
    requestAnimationFrame(() => run());
  }

  async #scrollToPassage(selector: string, passage: string | null | undefined, options: { occurrence?: number; flash?: boolean } = {}) {
    await tick();
    requestAnimationFrame(() => {
      const area = document.querySelector<HTMLElement>(selector);
      if (!area) return;
      const range = passage ? occurrences(area, passage)[options.occurrence ?? 0] : undefined;
      letGo();
      if (range) scrollStage(Math.max(0, stageOffset(range.getBoundingClientRect().top) - stageHeight() / 3));
      else area.scrollIntoView({ block: 'center', behavior: 'instant' });
      if (range) placeIs(range);
      if (range && options.flash) flash(range);
    });
  }

  // ---- memory ----

  get memory(): MemoryEntry[] {
    return rows<MemoryEntry>('memory_entries')
      .filter((e) => ['active', 'suggested', 'confirmed', 'cleared'].includes(e.status))
      .sort((a, b) => a.created_at - b.created_at);
  }

  /** Preferences the teacher suggested in these turns' memory notes, whose entries are named `<turn id>:<index>`. */
  suggestedBy(turnIds: string[]) {
    return this.memory.filter((e) => e.status === 'suggested' && turnIds.includes(e.id.slice(0, e.id.lastIndexOf(':'))));
  }
  askMemory(text: string, conceptId: string) {
    return this.#act('/memory', { id: newId(), text, concept_id: conceptId });
  }
  confirmMemory(id: string) {
    const edit = new Edit(live);
    edit.update('memory_entries', live.get('memory_entries', id), { status: 'confirmed' });
    return this.#act(`/memory/${encodeURIComponent(id)}/confirm`, {}, 'post', edit);
  }
  removeMemory(id: string) {
    const edit = new Edit(live);
    edit.update('memory_entries', live.get('memory_entries', id), { status: 'deleted' });
    return this.#act(`/memory/${encodeURIComponent(id)}`, undefined, 'delete', edit);
  }

  // ---- practice ----

  #exercises = $derived(rows<ExerciseRow>('exercises'));

  /** A section's own exercises from the live copy (same filter as sectionTasks, without waiting for bodies). */
  sectionExercises(sectionId: string | null): ExerciseRow[] {
    return this.#exercises.filter((e) => e.section_id === sectionId && !e.chapter_id && !['replaced', 'retired'].includes(e.status) && e.origin !== 'review');
  }

  /** A section's own exercises, oldest first, each variant right after the one it was written like; hidden ones left
   * out. Bodies come with the section; until then the list is empty. */
  sectionTasks(sectionId: string | null): Task[] {
    const shown = new Set(this.#exercises.filter((e) => e.section_id === sectionId && !e.chapter_id && !['replaced', 'retired'].includes(e.status) && e.origin !== 'review').map((e) => e.id));
    const own = [...this.tasks.values()].filter((t) => shown.has(t.id)).sort((a, b) => (a.created_at ?? 0) - (b.created_at ?? 0));
    const ids = new Set(own.map((t) => t.id));
    const ordered: Task[] = [];
    const place = (task: Task) => {
      ordered.push(task);
      own.filter((t) => t.variant_of === task.id).forEach(place);
    };
    own.filter((t) => !t.variant_of || !ids.has(t.variant_of)).forEach(place);
    return ordered;
  }

  /** Open exercises from the chapter's other sections (live rows), oldest first. */
  earlierExercises(sectionId: string): ExerciseRow[] {
    const chapter = course.chapterOf(sectionId)?.id;
    if (!chapter) return [];
    return this.#exercises
      .filter(
        (e) =>
          e.section_id !== sectionId &&
          !e.chapter_id &&
          e.origin !== 'review' &&
          !['replaced', 'retired', 'skipped'].includes(e.status) &&
          course.chapterOf(e.section_id)?.id === chapter &&
          !(e.part_statuses?.length && e.part_statuses.every((s) => s === 'correct')),
      )
      .sort((a, b) => (a.created_at ?? 0) - (b.created_at ?? 0));
  }

  exercise(id: string): ExerciseRow | undefined {
    return live.get('exercises', id) as ExerciseRow | undefined;
  }

  get jobs(): PracticeJobRow[] {
    return rows<PracticeJobRow>('practice_jobs');
  }

  /** A practice request as it was sent: its answer, question, images, and what it replaces or is a variant of. */
  jobMeta(jobId: string): { answer?: string; question?: string; images?: string[]; variant_of?: string; replaces?: boolean; note?: string } | undefined {
    const job = live.get('practice_jobs', jobId) as PracticeJobRow | undefined;
    if (!job) return undefined;
    return {
      ...(job.answer !== null ? { answer: job.answer } : {}),
      ...(job.question !== null ? { question: job.question } : {}),
      ...(job.images ? { images: job.images } : {}),
      ...(job.variant_of ? { variant_of: job.variant_of } : {}),
      ...(job.replaces ? { replaces: true } : {}),
      ...(job.note ? { note: job.note } : {}),
    };
  }

  jobAnswer(jobId: string): string {
    return this.jobMeta(jobId)?.answer ?? '';
  }

  jobQuestion(jobId: string): string {
    return this.jobMeta(jobId)?.question ?? '';
  }

  jobImages(jobId: string): string[] {
    return this.jobMeta(jobId)?.images ?? [];
  }

  generate(conceptId: string) {
    return this.#act('/practice/generate', { concept_id: conceptId });
  }
  replaceExercises(conceptId: string, note?: string) {
    return this.#act<{ turn?: { id?: string } }>('/practice/replace', { concept_id: conceptId, ...(note ? { note } : {}) });
  }
  async practice(taskId: string, action: string, body: Record<string, unknown> = {}) {
    const result = await this.#act<Record<string, unknown>>(`/practice/tasks/${encodeURIComponent(taskId)}/${action}`, body);
    if (result?.task && typeof result.task === 'object') this.tasks.set(taskId, result.task as Task);
    // A host hears what learners ask of an exercise (help, answers, skips), as it hears hand-offs (lib/host).
    if (result) host.events.track?.('practice', { action, task: taskId });
    return result;
  }
  stopPractice(jobId: string) {
    return this.#act<{ job?: { id: string; action?: string; answer?: string; question?: string; images?: string[] } }>(`/practice/jobs/${encodeURIComponent(jobId)}/stop`, {});
  }

  /** Revisit a missed review question: a new side question quoting it, ready to send (ADR 0014). */
  revisit(task: Task) {
    this.openQuestion = null;
    if (!drafts.get('question').trim()) {
      this.setQuotes(null, []);
      drafts.set('question', t("I missed this in review. Can you go over the idea again?"));
    }
    this.askAbout({ text: task.question, turnId: null, taskId: task.id, conceptId: task.concept_id, scrollY: stageScroll() });
    reader.openPanel('questions');
    requestAnimationFrame(() => document.getElementById('question-input')?.focus());
  }

  // ---- key points ----

  sectionKeyPoints(sectionId: string | null | undefined): SectionKeyPoints | undefined {
    // A package can include the sender's key points before the learner has taken the lesson (ADR 0024).
    if (!sectionId || !course.studied(sectionId)) return undefined;
    const points = this.keyPoints.get(sectionId);
    return points ? { concept_id: sectionId, points } : undefined;
  }
  keyPointsRow(sectionId: string | null | undefined): KeyPointsRow | undefined {
    return sectionId ? (live.get('key_points', sectionId) as KeyPointsRow | undefined) : undefined;
  }
  chapterSheet(chapterId: string | null | undefined): ChapterSheetRow | undefined {
    return chapterId ? (live.get('chapter_sheets', chapterId) as ChapterSheetRow | undefined) : undefined;
  }
  /** Chapter recaps from before key points replaced them (ADR 0024); they stay readable on the chapter page. */
  recaps(chapterId: string | null | undefined): Turn[] {
    return rows<Turn>('turns')
      .filter((t) => t.channel === 'mainline' && !!chapterId && t.chapter_id === chapterId)
      .sort((a, b) => a.started_at - b.started_at);
  }
  /** Opens the section a lesson belongs to and scrolls to it, as a key point's link back to where it was taught. */
  showLesson(turnId: string) {
    const turn = course.turn(turnId);
    if (!turn) return;
    if (course.viewingChapter || this.reviewOpen || course.courseOpen || course.viewingId !== turn.section_id) {
      this.reviewOpen = false;
      course.view(turn.section_id);
    }
    void this.#scrollToLesson(turnId, null);
  }

  /** The chapter's quiz questions, oldest quiz first. */
  quizTasks(chapterId: string | null | undefined): Task[] {
    if (!chapterId) return [];
    const ids = new Set(this.#exercises.filter((e) => e.chapter_id === chapterId && !['replaced', 'retired'].includes(e.status)).map((e) => e.id));
    return [...this.tasks.values()]
      .filter((t) => ids.has(t.id) || (t.chapter_id === chapterId && t.origin === 'chapter_quiz'))
      .sort((a, b) => (a.created_at ?? 0) - (b.created_at ?? 0));
  }

  /** Opens the page an exercise or quiz question is on and scrolls to it, as a mistake's link back to it. */
  showTask(taskId: string) {
    const row = this.exercise(taskId);
    const task = this.tasks.get(taskId);
    const chapterId = row?.chapter_id ?? task?.chapter_id;
    const sectionId = row?.section_id ?? task?.concept_id;
    if (!sectionId && !chapterId) return;
    this.reviewOpen = false;
    if (chapterId) course.viewChapter(chapterId);
    else if (sectionId) course.view(sectionId);
    void this.#scrollToTask(taskId, null);
  }

  // ---- review, drills, sheets ----

  #scheduleReview() {
    if (this.#reviewScheduled) return;
    this.#reviewScheduled = true;
    queueMicrotask(() => {
      this.#reviewScheduled = false;
      void this.loadReview();
    });
  }

  /** Loads Review state once per course for views outside the Review place (warm-up offers on a section page). */
  ensureReview() {
    if (live.key && this.#reviewLoadedFor !== live.key && !this.#reviewLoading) void this.loadReview();
  }

  /** Loads Review state, mistakes, drill sessions and sheets from the server, coalescing concurrent reloads. */
  async loadReview() {
    const key = live.key;
    if (!key) return;
    if (this.#reviewLoading) {
      this.#reviewQueued = true;
      return;
    }
    this.#reviewLoading = true;
    const base = `/api/courses/${encodeURIComponent(key)}`;
    try {
      const [review, mistakes, drills, sheets] = await Promise.all([
        api.get<ReviewState>(`${base}/review`),
        api.get<{ entries: Mistake[] }>(`${base}/mistakes`),
        api.get<{ sessions: DrillSession[] }>(`${base}/drills`),
        api.get<{ sheets: Sheet[] }>(`${base}/sheets`),
      ]);
      if (live.key !== key) return;
      this.review = review;
      this.mistakes = mistakes.entries ?? [];
      this.drillSessions = drills.sessions ?? [];
      this.sheetList = sheets.sheets ?? [];
      this.#reviewLoadedFor = key;
      for (const task of review.tasks ?? []) this.tasks.set(task.id, task);
      if (this.#annotationsLoadedFor !== key) void this.loadAnnotations();
    } catch (e) {
      if (live.key === key) course.error = (e as Error).message;
    } finally {
      this.#reviewLoading = false;
      if (this.#reviewQueued) {
        this.#reviewQueued = false;
        void this.loadReview();
      }
    }
  }

  /** Makes sure a drill turn's text is loaded, fetching its stored text once complete even if section loading or an early fetch raced with completion. */
  async ensureTurnText(turnId: string) {
    const turn = course.turn(turnId);
    if (!turn || course.texts.get(turnId)) return;
    if (turn.status !== 'completed') {
      course.ensureText(turnId);
      return;
    }
    const key = live.key;
    if (!key || this.#fetchingTurnTexts.has(turnId)) return;
    this.#fetchingTurnTexts.add(turnId);
    try {
      const body = await api.get<{ text: string; source_refs?: Ref[] }>(`/api/courses/${encodeURIComponent(key)}/turns/${encodeURIComponent(turnId)}`);
      if (live.key === key) {
        course.texts.set(turnId, body.text);
        if (body.source_refs) course.refs.set(turnId, body.source_refs);
      }
    } catch {
      // Turn text may not be stored yet.
    } finally {
      this.#fetchingTurnTexts.delete(turnId);
    }
  }

  /** Opens the Review place on what was open there last in this course: its home the first time. */
  showReview() {
    this.reviewFor = course.id || null;
    this.reviewOpen = true;
    course.courseOpen = false;
    course.libraryOpen = false;
    course.routeOpen = false;
    scrollStage(0);
    void this.loadReview();
  }

  /** Shows one of the Review place's views, closing the session that was open. */
  showReviewView(tab: ReviewTab, sheet: string | null = null) {
    this.drillOpen = null;
    this.reviewTab = tab;
    this.sheetOpen = sheet;
    scrollStage(0);
  }

  /** Opens a review question where it was asked: its drill session, or the review sets from before. */
  showReviewTask(taskId: string) {
    const task = this.review?.tasks.find((t) => t.id === taskId) ?? this.tasks.get(taskId);
    this.drillOpen = task?.session_id ?? this.exercise(taskId)?.session_id ?? null;
    if (!this.drillOpen) this.reviewTab = 'sets';
    this.showReview();
  }

  /** Restores the Review sub-view saved in this browser (lib/screen.ts). */
  restoreReview(courseId: string, saved: { tab: string; drill: string | null; sheet: string | null }) {
    this.reviewTab = (REVIEW_TABS as readonly string[]).includes(saved.tab) ? (saved.tab as ReviewTab) : 'home';
    this.drillOpen = saved.drill ?? null;
    this.sheetOpen = saved.sheet ?? null;
    this.reviewFor = courseId;
  }

  get drills(): DrillSessionRow[] {
    return rows<DrillSessionRow>('drill_sessions').sort((a, b) => b.created_at - a.created_at);
  }
  get sheets(): SheetRow[] {
    return rows<SheetRow>('sheets').sort((a, b) => (b.updated_at ?? b.created_at) - (a.updated_at ?? a.created_at));
  }
  get reviewSets(): ReviewSetRow[] {
    return rows<ReviewSetRow>('review_sets').filter((s) => !s.prepared).sort((a, b) => b.created_at - a.created_at);
  }
  async startDrill(body: DrillStart = {}, inline = false) {
    const id = `drill-${newId()}`;
    const result = await this.#act<{ session?: DrillSession }>('/drills', { id, turn_id: `drill-turn-${newId()}`, ...body });
    if (result) {
      if (result.session) this.drillSessions = [result.session, ...this.drillSessions.filter((s) => s.id !== result.session!.id)];
      if (!inline) {
        this.drillOpen = result.session?.id ?? id;
        this.showReview();
      }
      void this.loadReview();
    }
    return result;
  }
  async sendDrill(sessionId: string, message = '') {
    const result = await this.#act<{ session?: DrillSession }>(`/drills/${encodeURIComponent(sessionId)}/messages`, { message, turn_id: `drill-turn-${newId()}` });
    if (result?.session) {
      this.drillSessions = [result.session, ...this.drillSessions.filter((s) => s.id !== result.session!.id)];
      void this.loadReview();
    }
    return result;
  }
  async answerRecall(taskId: string, choice: CheckChoice) {
    const result = await this.#act(`/review/tasks/${encodeURIComponent(taskId)}/answer`, { choice });
    if (result) void this.loadReview();
    return result;
  }
  async dismissWarmUp(conceptId: string) {
    const result = await this.#act(`/review/warm-ups/${encodeURIComponent(conceptId)}/dismiss`, {});
    if (result) await this.loadReview();
    return result;
  }
  deleteSheet(id: string) {
    return this.#act(`/sheets/${encodeURIComponent(id)}`, undefined, 'delete');
  }

  // ---- moving on, regenerating, preparation ----

  get preparation(): PreparationJobRow[] {
    return rows<PreparationJobRow>('preparation_jobs').sort((a, b) => a.created_at - b.created_at);
  }
  nextSection(conceptId: string) {
    return this.#act('/sections/next', { concept_id: conceptId, request_id: newId() });
  }
  async regenerate(turnId: string) {
    const result = await this.#act(`/turns/${encodeURIComponent(turnId)}/resume`, { request_id: newId() });
    if (result) void this.#fetchTurnAttempts(turnId);
    return result;
  }
  retryPreparation() {
    return this.#act('/preparation/retry', {});
  }

  /** Where a quoted passage is from, when that is not the lesson of the section `here`. */
  passageFrom(passage: AskedPassage, here?: string | null): { from?: string; at?: string } {
    if (!passage.source?.label && passage.task_id) return { from: t("From an exercise"), at: t("Exercise") };
    const section = course.turn(passage.turn_id)?.section_id;
    const at = passage.source?.label ?? (section && section !== here ? (course.section(section)?.title ?? section) : undefined);
    return at ? { from: t("From {source}", { source: at }), at } : {};
  }

  /** Goes to where a question's passage was selected, or undefined when there is no such place to go to. */
  goToPassage(question: Question, passage: AskedPassage): (() => void) | undefined {
    const { source, turn_id, task_id } = passage;
    if (source) return () => void reader.openSource({ source_id: source.source_id, revision: source.revision, unit_id: source.unit_id });
    if (!(turn_id && course.turn(turn_id)) && !(task_id && (this.exercise(task_id) || this.tasks.has(task_id)))) return undefined;
    return () => {
      if (panelCoversLesson()) reader.panelOpen = false;
      void this.returnTo(question, passage);
    };
  }

  /**
   * Brings the reading column back to the passage a question was about, on the page that shows it (its section, a
   * chapter page or the review page), and marks it; without one, back to where the learner was reading. The question's
   * first passage unless another is given.
   */
  returnTo(question: Question, passage?: AskedPassage) {
    if (passage) {
      const first = passagesOf(question)[0]?.text === passage.text;
      question = { ...question, selection: passage.text, selected_turn_id: passage.turn_id ?? null, selected_task_id: passage.task_id ?? null, anchor: first ? question.anchor : {} };
    }
    const taskRow = question.selected_task_id ? this.exercise(question.selected_task_id) : undefined;
    const taskBody = question.selected_task_id ? this.tasks.get(question.selected_task_id) : undefined;
    if ((taskRow || taskBody) && question.selection) {
      const id = question.selected_task_id!;
      const origin = taskRow?.origin ?? taskBody?.origin;
      const chapterId = taskRow?.chapter_id ?? taskBody?.chapter_id;
      const sectionId = taskRow?.section_id ?? taskBody?.concept_id;
      if (origin === 'review') this.showReviewTask(id);
      else {
        this.reviewOpen = false;
        if (chapterId) course.viewChapter(chapterId);
        else if (sectionId) course.view(sectionId);
      }
      return this.#scrollToTask(id, question.selection, { flash: true });
    }
    const turnId = question.selected_turn_id ?? question.main_turn_id;
    const turn = course.turn(turnId);
    const marked = !!question.selected_turn_id;
    this.reviewOpen = false;
    if (turn?.chapter_id) {
      course.viewChapter(turn.chapter_id);
      return this.#scrollToLesson(turnId, question.selection, { flash: marked });
    }
    // A passage from a section the learner was previewing is in that section's lesson, not the current one.
    const section = turn?.section_id ?? course.currentId;
    if (section) course.view(section);
    const sameSection = question.anchor?.concept_id === section && question.anchor.scroll_y != null;
    return this.#scrollToLesson(turnId, question.selection, {
      near: sameSection ? question.anchor.scroll_y! + stageHeight() / 2 : undefined,
      fallback: sameSection ? question.anchor.scroll_y! : undefined,
      flash: marked,
    });
  }
}

export const learning = new Learning();
