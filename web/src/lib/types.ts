import type { StudioEvent } from './studio.svelte';

export type Ref = { source_id: string; revision: string; unit_id: string; detail?: string };

export type Concept = {
  id: string;
  title: string;
  prerequisites?: string[];
  links?: Ref[];
  exercises?: CourseExercise[];
  objective?: string;
  goal?: string;
};

/**
 * An original exercise mapped to a section. A part split from a homework question names the question (`part_of`) and
 * its other parts, with the section teaching each; a part without `concept_id` waits for a chapter not built yet (ADR 0012).
 */
export type CourseExercise = Ref & { question?: string; part_of?: string; other_parts?: { question: string; concept_id?: string }[] };

export type Coverage = Ref & {
  concept_ids?: string[];
  disposition: 'mapped' | 'deferred' | 'needs_review';
  verification?: 'pending' | 'verified';
};

/** A table-of-contents grouping of route sections; a chapter with no sections is not built yet. */
export type Chapter = { id: string; title: string; summary?: string; concept_ids: string[] };

export type Position = {
  concept_id?: string;
  goal?: string;
  next_step?: string;
  progress?: string;
};

export type TurnStatus = 'running' | 'completed' | 'paused' | 'interrupted' | 'failed';

/** A turn's channel, as `CHANNELS` in throughline/streaming.py: the learner's own requests, then background work. */
export type Channel = 'mainline' | 'sidequestion' | 'practice' | 'prepared_step' | 'preparation' | 'build' | 'consolidation' | 'memory' | 'drill';

/** Why an exercise was skipped, as practice.SKIP_REASONS (ADR 0011). */
export type SkipReason = 'too_easy' | 'too_tedious' | 'not_relevant';

export type Turn = {
  id: string;
  concept_id: string;
  /**
   * Set on a chapter recap: it belongs to the chapter page, and `concept_id` (the chapter's last section) is only the
   * anchor for section-scoped records.
   */
  chapter_id?: string;
  channel: Channel;
  status: TurnStatus;
  attempt: number;
  /** The last stream event applied to `text`; streamed deltas carry the next one. */
  sequence: number;
  /** The streamed text, and the final text once complete; empty for background channels, which no view shows. */
  text: string;
  error?: string;
  started_at: number;
  source_refs?: Ref[];
  attempts: { attempt: number; text: string; status: TurnStatus }[];
  title?: string | null;
};

/** One step of a stepped lesson (ADR 0009); `turn_id` is set once the step is taught, `replied` once its plan block is read. */
/** A step's check question (ADR 0009): never assessed and never evidence. `correct` indexes `options`. */
export type CheckQuestion = { idea: string; question: string; options: { text: string; explanation: string }[]; correct: number };

/** The learner's choice on a check question: an option's index or "unsure". */
export type CheckChoice = number | 'unsure';

export type CheckAnswer = { choice: CheckChoice; unsure: boolean; correct: boolean; interaction_id: string; answered_at: number };

export type LessonStep = { title: string; added: boolean; turn_id?: string; replied?: boolean; check?: CheckQuestion; answer?: CheckAnswer };

/** A section's lesson taught in steps, one mainline turn each. Lessons saved before steps have no record. A New lesson
 * replaces the section's lesson (ADR 0023), which is then kept only to read, with `replaced_by` naming the new one. */
export type SteppedLesson = {
  id: string;
  concept_id: string;
  request: string;
  created_at: number;
  steps: LessonStep[];
  replaced_by?: string;
  replaced_at?: number;
};

/** What a lesson request over a section that already has a lesson asks for: a New lesson or another pass (ADR 0023). */
export type LessonKind = 'new' | 'pass';

export type Decision = {
  depth: 'short' | 'long';
  category: string;
  rationale: string;
  suggest_supplement: boolean;
  supplement_goal?: string;
  target_concept_id?: string;
};

/** `images` are attached images (served from /api/images/{name}), sent to the teacher with the question. */
export type QuestionReply = { id: string; question: string; selection: string; images?: string[]; turn_id: string; created_at: number };

export type Question = {
  created_at?: number;
  replies?: QuestionReply[];
  id: string;
  question: string;
  selection: string;
  images?: string[];
  anchor: { scroll_y?: number; concept_id?: string | null };
  restore_point: Position;
  main_turn_id: string | null;
  selected_turn_id: string | null;
  /** The exercise or review question the passage was selected in. */
  selected_task_id?: string | null;
  turn_id: string;
  status: 'unanswered' | 'answered' | 'suggested' | 'supplement';
  decision: Decision | null;
  choice: 'accept' | 'decline' | null;
  supplement_turn_id?: string;
  returned?: boolean;
  /** Asked by whoever shared the course, kept to read (ADR 0020): no follow-ups, and never sent to the teacher. */
  from_sender?: boolean;
};

export type EvidenceKind = 'independent' | 'retest_passed' | 'hinted' | 'needs_work';

/** The status of an exercise part after an assessment (ADR 0011). */
export type PartStatus = 'correct' | 'partly_correct' | 'not_yet' | 'not_attempted';

export type PracticeHistory = {
  action: PracticeAction;
  feedback: string;
  /** `passed` exactly when every part is correct. */
  outcome?: 'passed' | 'needs_work';
  /** Each part's status after this assessment; an assessment from before parts has none. */
  parts?: PartStatus[];
  kind?: EvidenceKind;
  answer?: string;
  /** Names of images attached to the answer or question, served from /api/images/{name}. */
  images?: string[];
  /** An ask: the learner's question, answered and never assessed (ADR 0011). */
  question?: string;
};

export type Task = {
  id: string;
  concept_id: string;
  question: string;
  /** What each exercise part asks, in order, optionally with a short label such as "(a)" and, in a review question, the
   * sections the part tests; a task without parts is a single part (ADR 0011). */
  parts?: (string | { label?: string; text: string; concept_ids?: string[] })[];
  /**
   * `review` and `chapter_quiz` are retrieval questions in a review set (`set_id`, ADR 0014). A chapter quiz question
   * belongs to its chapter (`chapter_id`, anchored to the last section), names the sections it tests and, when it asks
   * an earlier exercise again, the exercise it came from.
   */
  origin: 'source' | 'self_created' | 'review' | 'chapter_quiz';
  tests_concept_ids?: string[];
  set_id?: string;
  /** A drill session's question: the session and the teacher turn that asked it (ADR 0025). */
  session_id?: string;
  drill_turn_id?: string;
  /** A paper's marks for this question (`drill.write`). */
  marks?: number;
  /** A review question is answered in writing (`apply`) or by choosing one of `options` (`recall`), recorded in `answer`. */
  kind?: 'apply' | 'recall';
  idea?: string;
  options?: CheckQuestion['options'];
  correct?: number;
  answer?: { choice: CheckChoice; correct: boolean; at: number };
  chapter_id?: string;
  quiz_id?: string;
  from_task_id?: string;
  /** The `question` of the section's course exercise the task uses, when it uses one. */
  exercise?: string;
  /** The exercise this one was written like, through Another like this (ADR 0011). */
  variant_of?: string;
  created_at?: number;
  source_refs: Ref[];
  status: 'pending' | 'attempted' | 'deferred' | 'skipped';
  skip_reason?: SkipReason;
  history: PracticeHistory[];
};

export type PracticeAction = 'hint' | 'steps' | 'solution' | 'assess' | 'ask';

export type PracticeJob = {
  answer?: string;
  images?: string[];
  question?: string;
  id: string;
  concept_id: string;
  action: 'generate' | PracticeAction;
  task_id?: string;
  purpose?: 'review' | 'chapter_quiz';
  chapter_id?: string;
  /** The review set a review job writes the questions of (ADR 0014). */
  set_id?: string;
  /** Asking for different exercises: what the learner said should change, and the exercises the new ones replace (ADR 0011). */
  note?: string;
  replaces?: string[];
  /** Another like this: the exercise the new one is written like. */
  variant_of?: string;
  processed?: boolean;
  error?: string;
  /** The learner stopped it before the teacher's reply was recorded: nothing was recorded, and what was sent went back to the box. */
  withdrawn_at?: number;
};

export type PreparationJob = {
  id: string;
  concept_id: string;
  status: 'running' | 'ready' | 'deferred' | 'failed' | 'stale';
  reason?: string;
};

/** The app building an outlined chapter in the background; `interrupted` means the host stopped mid-build. */
export type ChapterBuild = {
  chapter_id: string;
  status: 'queued' | 'building' | 'failed' | 'interrupted' | 'done';
  trigger: 'learner' | 'auto';
  attempt: number;
  error?: string;
  discarded?: boolean;
};

/** The reasoning efforts Throughline offers, lowest first (Codex's `ultra` is left out); each model offers its own subset. */
export type Effort = 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max';

export type Settings = {
  model: string;
  small_model: string;
  effort: Effort;
  small_effort: '' | Effort;
  service_tier: string;
  overridden: boolean;
  path: string;
};

export type UpdateCheck = { version: string; latest: string; available: boolean };
/** An update the host asked a background Codex to install (`updates.progress`). */
export type UpdateInstall = { state: 'running' | 'failed'; from: string; to: string; started: number; log: string; message?: string };
/** What the tab knows while it waits: the steps it can see, and a progress estimate between them. */
export type UpdateProgress = { to: string; step: 'starting' | 'installing' | 'restarting' | 'done'; progress: number; failed: string | null };

export type ServiceTier = { id: string; name: string; description: string };

export type CodexModel = {
  id: string;
  name: string;
  description: string;
  default: boolean;
  efforts: string[];
  tiers: ServiceTier[];
};

export type DeferredExplanation = {
  id: string;
  target_concept_id: string;
  status: 'pending' | 'resolved';
  question: string;
  provisional_answer: string;
  answer_interaction_id?: string;
};

export type Interaction = { id: string; role: 'user' | 'assistant'; text: string; concept_id?: string };

/** A course's own presentation preferences. */
export type Preferences = { language: 'en' | 'zh-CN' };

export type State = {
  preferences: Preferences;
  course: { id: string; key: string; title: string; imported?: ImportedFrom | null; built_for?: BuiltFor | null };
  position: Position | null;
  sources: {
    id: string; path: string; revision: string; status: string; converted_from?: { path: string; revision: string };
    /** A PDF's pages, how many Codex has read as images and how many readings list problems (ADR 0019). */
    pages?: number; pages_read?: number; problem_pages?: number;
  }[];
  /** `version` changes with any part of the course plan, including fields left out here. */
  curriculum: { version: string; concepts: Concept[]; route: string[]; coverage?: Coverage[]; chapters?: Chapter[] };
  session: { recent_interactions: Interaction[] };
  deferred_explanations: DeferredExplanation[];
  turns: Turn[];
  lessons: SteppedLesson[];
  questions: Question[];
  practice: { tasks: Task[]; jobs: PracticeJob[] };
  preparation: { jobs: PreparationJob[]; next_concept_id: string | null };
  settings: Settings;
  annotations: Annotation[];
  memory: MemoryEntry[];
  memory_requests: MemoryRequest[];
  /** The open course change the teacher suggested, if any (ADR 0016). */
  changes: CourseChange[];
  builds: ChapterBuild[];
  review: ReviewState;
  key_points: SectionKeyPoints[];
  chapter_sheets: ChapterSheet[];
  mistakes: Mistake[];
  drills: DrillSession[];
  handoffs: Handoff[];
  sheets: Sheet[];
};

/** A page Codex wrote in Studio for review (issue #229): a cheat sheet, formula sheet, mistakes on one page. */
export type Sheet = {
  id: string;
  title: string;
  markdown: string;
  /** The chapters and sections it covers; empty for the whole course. */
  scope: { chapter_ids?: string[]; concept_ids?: string[] };
  created_at: number;
  updated_at: number;
};

/** A request handed to Studio from a fast view (issue #229), and the Studio chat it started. */
export type Handoff = {
  id: string;
  place: { kind: 'drill' | 'review' | 'chapter' | 'source' | 'section' | 'intro'; [key: string]: string };
  label: string;
  request: string;
  thread_id: string;
  created_at: number;
  /** What Studio made for it, once it says so. */
  result?: { kind: 'session' | 'sheet' | 'exercises'; id?: string; title?: string; concept_id?: string; task_ids?: string[]; at: number };
};

/**
 * A drill session (ADR 0025): a back-and-forth with the fast teacher over a scope, kept and reopened at will. Its
 * questions are review tasks with `session_id`; nothing in it is ever finished or due.
 */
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
  /** Written by Codex in Studio (`drill.write`): its title, a note on what it covers, and whether it is an exam paper. */
  origin?: 'studio';
  title?: string;
  note?: string;
  exam?: boolean;
  /** What a reply offered to hand to Studio, by turn: once sent, the chat it started. */
  handoffs?: Record<string, { label: string; request: string }>;
  sections: string[];
  task_ids: string[];
};

export type DrillWay = 'questions' | 'walkthrough' | 'explain' | 'oral' | 'confusable';

export type DrillStart = {
  kind?: DrillSession['kind'];
  way?: DrillWay;
  scope?: { chapter_ids?: string[]; concept_ids?: string[] };
  chapter_id?: string;
  concept_id?: string;
  message?: string;
};

/**
 * An entry of the mistakes book, worked out from what the course records: a missed exercise, quiz or review part, a
 * wrong recall answer, or an idea whose check questions were missed more than once. `right_at` is when the learner
 * later got it right; the entry stays.
 */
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

/** One key point of a section (ADR 0024): what to hold from it, when it holds, the mistake to avoid, and where it was taught. */
export type KeyPoint = {
  statement: string;
  holds_when?: string;
  common_mistake?: string;
  /** The lesson turn (a step, or a single-reply lesson) that taught it. */
  turn_id?: string;
  source_refs: Ref[];
};

/** A studied section's key points, written by the teacher; the learner asks Codex to change them. */
export type SectionKeyPoints = {
  concept_id: string;
  points: KeyPoint[];
  origin: 'lesson' | 'backfill' | 'codex';
  written_at: number;
  requests: { text: string; at: number }[];
};

/** The paragraph that opens a chapter's key points sheet; `current` while it was written from the points shown. */
export type ChapterSheet = {
  chapter_id: string;
  connection: string;
  written_at: number;
  current: boolean;
};

/** A change to the course itself that a lesson or side-question reply suggests making in Studio; `id` is its turn. */
export type CourseChange = {
  id: string;
  concept_id: string;
  request: string;
  status: 'suggested';
};

/** A review set (ADR 0014): the questions written for one request, with how many are answered and right. */
export type ReviewSet = {
  id: string;
  kind: 'for_me' | 'request' | 'warm_up' | 'chapter_quiz';
  request?: string;
  scope?: { chapter_ids?: string[]; concept_ids?: string[] };
  /** The section a warm-up comes before, or the chapter a quiz is scoped to. */
  concept_id?: string;
  chapter_id?: string;
  /** What the teacher left out of the request, and why. */
  note?: string;
  created_at: number;
  closed_at?: number;
  task_ids: string[];
  answered: number;
  right: number;
  /** Not closed and some question still unanswered. */
  open: boolean;
};

/** Review sets newest first, review questions and the requests writing them, warm-ups on offer (section id → its stale
 * prerequisites) and how many sections can be reviewed. Chapter quiz questions stay in `practice`. */
export type ReviewState = {
  sets: ReviewSet[];
  reviewable: number;
  /** The studied sections a review may cover, in route order. */
  sections: string[];
  warm_ups: Record<string, string[]>;
  tasks: Task[];
  jobs: PracticeJob[];
};

export type AnnotationSource = Ref & { label?: string; page?: number };

/** A course memory entry (ADR 0010); a preference takes effect only once `confirmed`, a difficulty while `active`. */
/** What the learner asked the teacher to remember, and the reply once its `memory` turn has answered (ADR 0010). */
export type MemoryRequest = {
  id: string;
  text: string;
  concept_id: string;
  turn_id: string;
  created_at: number;
  reply?: string;
  remembered?: string[];
  forgotten?: string[];
  /** Why the reply was refused; no entry changed. */
  error?: string;
};

export type MemoryEntry = {
  id: string;
  kind: 'preference' | 'taught_term' | 'difficulty';
  text: string;
  status: 'suggested' | 'confirmed' | 'active' | 'cleared';
  concept_id: string;
  interaction_ids: string[];
  /** Exercises skipped with the same reason, cited by a preference suggested from them (a skip has no interaction). */
  skip_ids?: string[];
  skip_reason?: SkipReason;
  created_at: number;
  updated_at: number;
};

/** The learner's own highlight, note or bookmark. Never sent to the teacher. */
export type Annotation = {
  id: string;
  kind: 'highlight' | 'note' | 'bookmark';
  concept_id: string;
  turn_id: string | null;
  task_id?: string | null;
  source: AnnotationSource | null;
  /** In the section's key points, which have no lesson of their own; the passage is found in its current points. */
  key_points?: boolean;
  /** In a sheet Studio wrote for Review. */
  sheet_id?: string;
  passage: string;
  /** Which repeat of the passage in its lesson, answer or exercise; missing means the first. */
  occurrence?: number;
  note: string;
  /** Images on a note; private like the note. */
  images?: string[];
  created_at: number;
  updated_at: number;
  /** Made by whoever shared the course, kept to read (ADR 0020): it can be deleted but not changed. */
  from_sender?: boolean;
};

export type Overview = {
  core_problem: string;
  steps: string[];
  prior: string;
  next: string;
  target_ability: string;
  origin: 'teacher' | 'route_summary';
};

export type Preview = {
  concept: Concept;
  prerequisites: Concept[];
  next_concept_id: string | null;
  overview: Overview;
  sources: (Ref & { verification: string; stale?: boolean; locator?: { page?: number; line?: number } })[];
  set_aside: (Ref & { disposition: 'deferred' | 'needs_review'; reason: string })[];
};

export type SourceView = Ref & {
  title: string;
  kind: string;
  /** The file name of the document this one was converted from, such as a slide deck exported to PDF. */
  converted_from: string | null;
  text?: string;
  locator?: { page?: number; line?: number };
  verification: string;
  stale: boolean;
  image_url: string | null;
  pdf_url: string | null;
  /** A PDF's page count. */
  pages: number | null;
  render_message: string | null;
  document: { id: string; text: string }[] | null;
};

/** Streamed text for a running turn; `sequence` is the turn's stream event it came from. */
export type DeltaEvent = { type: 'delta'; id: string; attempt: number; sequence: number; text: string };

export type ChangeScope = 'state' | 'course' | 'library' | 'settings' | 'preferences' | 'preparation' | 'builds' | 'memory';

/** `course` names the course whose host published the event; events about the library or Studio name none. */
export type HostEvent = ((DeltaEvent | { type: 'turn'; turn: Turn } | { type: 'changed'; scope: ChangeScope }) & { course?: string }) | StudioEvent;


export type LibraryCourse = {
  name: string;
  path: string;
  title?: string;
  sources?: number;
  concepts?: number;
  needs_review?: number;
  current?: string | null;
  /** The current section's place on the route, from 1. */
  position?: number | null;
  goal?: string | null;
  updated?: number;
  error?: string;
  /** Left out of the library's list, under Archived courses (ADR 0022). */
  archived?: boolean;
  /** The subject's short name and the pattern behind it, once Codex has chosen them (ADR 0027). */
  cover?: { name: string; pattern: string } | null;
  /** What Studio is doing in the course, as far as this host saw. */
  studio?: 'working' | 'waiting' | null;
};

/** A course waiting in the library's trash (ADR 0022). */
export type DeletedCourse = { id: string; name: string; title: string | null; deleted: number | null };

/** A course started fresh from someone else's package (ADR 0020). */
export type ImportedFrom = { title: string; level: ShareLevel; notes: boolean; at: number };
/** What the sender's learner profile said the course was built for, shown until the learner gives their own goal. */
export type BuiltFor = { goal: string; depth?: string; focus?: string };
export type ShareLevel = 'route' | 'lessons' | 'everything';
export type ImportMode = 'continue' | 'fresh' | 'fresh-with-notes';
export type PackageContents = { lessons: number; exercises: number; notes: number; questions: number; evidence: number };
/** A package uploaded to import, waiting for the learner to choose how to take it. */
export type WaitingPackage = {
  token: string; level: ShareLevel; title: string; name: string; language?: string; contents?: PackageContents;
  built_for?: BuiltFor; sources: number; modes: ImportMode[];
};

export type Library = { root: string | null; active: string | null; courses: LibraryCourse[]; trash?: DeletedCourse[]; trash_folder?: string | null };

/** This computer's launcher, as the library card and Settings → About describe it; `darwin-home` is ~/Applications. */
/** `dock`: Throughline can add itself to the Dock (macOS) or GNOME's dock; `docked`: it is there already. */
export type LauncherStatus = {
  platform: 'nt' | 'darwin' | 'darwin-home' | 'linux';
  path: string;
  exists: boolean;
  dock?: boolean;
  docked?: boolean;
  dismissed: boolean;
};

/** One check that Codex can run Throughline; `label` and `fix` are English, so known ids are worded in the interface. */
export type CodexCheck = { id: string; ok: boolean; label: string; detail: string; fix: string };

/** The checks so far; `checking` while the once-per-host probe of whether Codex answers runs. */
export type CodexChecks = { checks: CodexCheck[]; checking: boolean };
