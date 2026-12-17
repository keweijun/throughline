import { tick } from 'svelte';
import { locale, t, type Language } from './i18n.svelte';
import { api, ApiError, course, newId, signIn } from './api';
import { flash, locate, occurrences } from './highlight';
import type { Target } from './search';
import { readScreen, type ScrollSpot } from './screen';
import { scrollStage, stageHeight, stageOffset, stageScroll } from './stage';
import { studio, type StudioOrigin } from './studio.svelte';
import { notify } from './notify.svelte';
import type { Annotation, AnnotationSource, ChangeScope, Channel, Chapter, CheckChoice, ChapterBuild, DrillStart, Handoff, DeltaEvent, HostEvent, LessonKind, Library, Preferences, Question, Ref, Settings, SourceView, State, SteppedLesson, Task, Turn, UpdateCheck, UpdateInstall, UpdateProgress } from './types';

/** A passage waiting in the Notes box: saving the box highlights it with the note written there. */
export type NoteQuote = Pick<Annotation, 'passage' | 'concept_id'> & Partial<Pick<Annotation, 'occurrence' | 'turn_id' | 'task_id' | 'source' | 'key_points' | 'sheet_id'>>;

export type PanelTab = 'questions' | 'source' | 'notes';
/** A tab of the Course page. */
export type Connection = 'connecting' | 'live' | 'reconnecting';
export type Quote = {
  text: string;
  turnId: string | null;
  scrollY: number;
  source?: string;
  questionId?: string;
  /** The exercise or review question the passage was selected in, and its section. */
  taskId?: string;
  conceptId?: string;
};

const DEFAULT_PANEL = 400;
const PANEL_TABS: PanelTab[] = ['questions', 'source', 'notes'];
const REVIEW_TABS = ['home', 'points', 'mistakes', 'sheets', 'sets'] as const;

/** Parts of the state the host loads alone (`state.ALONE`), and the change scopes that need only that part. */
type StatePart = 'preparation' | 'settings' | 'builds' | 'memory';
const ALONE: Partial<Record<ChangeScope, StatePart>> = { preparation: 'preparation', settings: 'settings', builds: 'builds', memory: 'memory' };
/** Channels of work the host does on its own, as BACKGROUND in throughline/streaming.py. */
const BACKGROUND: Channel[] = ['preparation', 'build', 'consolidation'];

/** Each course owns its language; the last one used also labels the library before a course opens. */
function rememberLanguage(language?: Language): Language | null {
  try {
    if (language) localStorage.setItem('language', language);
    const stored = localStorage.getItem('language');
    return stored === 'en' || stored === 'zh-CN' ? stored : null;
  } catch {
    return null;
  }
}

// Setup opens the library with the language the learner installed in (`?language=zh-CN`): it labels the library and
// is picked in the first-run series. The address is cleaned so a reload does not set it again.
(function takeLanguageFromAddress() {
  try {
    const url = new URL(location.href);
    const given = url.searchParams.get('language');
    if (given === null) return;
    if (given === 'en' || given === 'zh-CN') rememberLanguage(given);
    url.searchParams.delete('language');
    history.replaceState(history.state, '', url.pathname + url.search + url.hash);
  } catch {
    // Without storage or history the library starts in English, and the first-run series asks.
  }
})();

/** Items by key; the first wins, as `find` would pick it. */
function firstBy<T>(items: readonly T[], key: (item: T) => string): Map<string, T> {
  const map = new Map<string, T>();
  for (const item of items) if (!map.has(key(item))) map.set(key(item), item);
  return map;
}

function drop(annotations: Annotation[], id: string) {
  const index = annotations.findIndex((a) => a.id === id);
  if (index >= 0) annotations.splice(index, 1);
}

function storedFold() {
  try {
    return localStorage.getItem('route-folded') === 'yes';
  } catch {
    return false;
  }
}

function storedWidth() {
  try {
    return Number(localStorage.getItem('panel-width')) || DEFAULT_PANEL;
  } catch {
    return DEFAULT_PANEL;
  }
}

/** The version an update installed, kept across the reload that shows it, and read once. */
function takeUpdated(): string | null {
  try {
    const version = sessionStorage.getItem('updated-to');
    sessionStorage.removeItem('updated-to');
    return version;
  } catch {
    return null;
  }
}

/**
 * The tab sees three steps of a background update: Codex starting while the host still answers, the host gone while
 * Codex installs, and a new host. Between them the bar eases toward the next step, so it moves without claiming one.
 */
const UPDATE_STEPS = { starting: [3, 22, 20], installing: [25, 92, 50], restarting: [95, 98, 5], done: [100, 100, 1] } as const;
// Longer than updates.GIVE_UP on the host, which reports the failure itself while it answers.
const UPDATE_WAIT = 22 * 60_000;
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Drafts of the library page, and of Studio before a course exists, kept apart from every course's. */
const LIBRARY_DRAFTS = 'library';
// Studio events after which a course may have started or stopped working, or begun or stopped waiting on the learner.
const STUDIO_ACTIVITY = ['turn/started', 'turn/completed', 'studio/request', 'studio/resolved', 'studio/closed'];

/**
 * Unsent text the learner typed (exercise answers, lesson requests, side questions, Studio messages), keyed by what it
 * belongs to. Each course keeps its own, so a question half-written in one course never shows in another, in local
 * storage, so they survive moving between sections, reloads and closing the browser.
 */
class Drafts {
  /** The open course's id; null on the library before a course is open. */
  #course = $state<string | null>(null);
  /** This tab's copy of each scope's drafts, read when the scope is opened. */
  #values = $state<Record<string, Record<string, string>>>({ [LIBRARY_DRAFTS]: readDrafts(LIBRARY_DRAFTS) });

  /** Shows the drafts of a course, or with null only the library's. A page holds one course: opening another reloads it. */
  open(course: string | null) {
    this.#course = course;
    const scope = this.#scope('');
    if (!(scope in this.#values)) this.#values[scope] = readDrafts(scope);
  }

  /** The library page's Studio keeps its drafts apart from every course's, whichever course is open. */
  #scope(key: string) {
    return key.replace(/^images:/, '').startsWith('studio:library:') || !this.#course ? LIBRARY_DRAFTS : `course:${this.#course}`;
  }

  get(key: string): string {
    return this.#values[this.#scope(key)]?.[key] ?? '';
  }

  /** The images attached to a draft, by name; kept beside its text under `images:<key>`. */
  images(key: string): string[] {
    try {
      const names = JSON.parse(this.get(`images:${key}`) || '[]');
      return Array.isArray(names) ? names : [];
    } catch {
      return [];
    }
  }

  setImages(key: string, names: string[]) {
    this.set(`images:${key}`, names.length ? JSON.stringify(names) : '');
  }

  set(key: string, value: string) {
    if (value === this.get(key)) return;
    const scope = this.#scope(key);
    const values = (this.#values[scope] ??= {});
    if (value) values[key] = value;
    else delete values[key];
    // Another tab may have saved drafts since this one read them, so change the stored drafts, not this tab's copy.
    const stored = readDrafts(scope);
    if (value) stored[key] = value;
    else delete stored[key];
    try {
      localStorage.setItem(`drafts:${scope}`, JSON.stringify(stored));
    } catch {
      // The draft still lives for this page.
    }
  }
}

function readDrafts(scope: string): Record<string, string> {
  try {
    const stored = JSON.parse(localStorage.getItem(`drafts:${scope}`) ?? '{}');
    return stored && typeof stored === 'object' ? stored : {};
  } catch {
    return {};
  }
}

class AppStore {
  state = $state<State | null>(null);
  connection = $state<Connection>('connecting');
  error = $state<string | null>(null);
  /** Why the course or the library could not be loaded at all: said in place of the page, with a way to try again. */
  stateError = $state<string | null>(null);
  libraryError = $state<string | null>(null);
  /** The host wants its key from this browser: the page says how to open Throughline instead of anything else. */
  signedOut = $state(false);
  library = $state<Library | null>(null);
  libraryOpen = $state(false);
  /** The library page shows the course list, or New course: the library's Studio across the page. */
  libraryView = $state<'list' | 'new'>('list');
  /** Teacher settings belong to the learner, so they are available before a course is open. */
  settings = $state<Settings | null>(null);
  /** The latest update check; stays null when GitHub cannot be reached, so a failed launch check shows nothing. */
  update = $state<UpdateCheck | null>(null);
  /** An update a background Codex is installing, followed by this tab; it keeps a failure until the next attempt. */
  updating = $state<UpdateProgress | null>(null);
  /** The version the update this tab waited for installed, shown once in About after the reload. */
  updated = $state<string | null>(takeUpdated());
  #settingsWrites = 0;

  /** Concept shown in the reading column; null follows the formal position. */
  viewing = $state<string | null>(null);
  /** Chapter whose page replaces the section in the reading column. */
  viewingChapter = $state<string | null>(null);
  /** The review page replaces the reading column (ADR 0008). */
  reviewOpen = $state(false);
  /** The drill session open in the Review place, if any (ADR 0025); it takes the place's main column. */
  drillOpen = $state<string | null>(null);
  /** What the Review place shows when no session is open: its home, key points, mistakes, a sheet (`sheetOpen`), or the
   * review sets written before drill sessions. */
  reviewTab = $state<(typeof REVIEW_TABS)[number]>('home');
  sheetOpen = $state<string | null>(null);
  /** The course those belong to: another course's Review opens on its home. */
  reviewFor = $state<string | null>(null);
  /** The course's Studio place replaces the reading column (ADR 0017): Codex working on the course, beside the course
   * and its chats. Of the side panel only Source shows there; Questions and Notes come back as they were in Learn. */
  courseOpen = $state(false);

  /** Whether the learner left the side panel open; `panelShown` says whether it is on screen. */
  panelOpen = $state(false);
  panelTab = $state<PanelTab>('questions');
  source = $state<SourceView | null>(null);
  /** The page of a PDF source the reader shows, which scrolling there changes; null for other sources. */
  sourcePage = $state<number | null>(null);
  sourceLoading = $state(false);
  /** The Source tab shows every course document instead of the open one. */
  sourceList = $state(false);
  quote = $state<Quote | null>(null);
  /** The question thread open in Questions; one is open at a time. */
  openQuestion = $state<string | null>(null);
  /** Where the reading column was scrolled when this course was last on screen, for `App` to scroll back to once the
   * page is drawn; taken once. */
  restoredScroll: ScrollSpot | null = null;
  #screenFor: string | null = null;
  noteQuote = $state<NoteQuote | null>(null);
  settingsOpen = $state(false);
  /** The Settings category to show when the dialog next opens, such as About from the update notice. */
  settingsPane = $state<string | null>(null);
  routeOpen = $state(false);
  /** The learner folded the route to its capsule; a stage too narrow for it folds it regardless. */
  routeFolded = $state(storedFold());
  /** Set by the app: the reading column has no room beside the full route, and the window is a phone's. */
  stageNarrow = $state(false);
  phone = $state(false);
  /** Help: what the learner can do by level, with the keyboard shortcuts (ADR 0017). */
  helpOpen = $state(false);
  /** Help asks for the first-run series' big picture again ("How Throughline works"). */
  welcomeAgain = $state(false);
  /** Search across the course (Shift Shift, Ctrl+K). */
  searchOpen = $state(false);
  /** One-time hints the learner has seen, saved per user (ADR 0017); null until loaded, so none flashes up. */
  seen = $state<string[] | null>(null);
  /** The hint on screen: hints show one at a time, and `owner` is the copy that claimed the place. */
  hint = $state.raw<{ key: string; owner: object } | null>(null);
  /** Question thread to scroll to and flash in the side panel. */
  focusThread = $state<string | null>(null);
  /** Annotation to scroll to and flash in the Notes tab, or with `editAnnotation` to open for editing there. */
  focusAnnotation = $state<string | null>(null);
  editAnnotation = $state(false);
  /** A section whose lesson box should open on a New lesson, asked for from its menu (ADR 0031). */
  lessonRequest = $state<string | null>(null);
  panelWidth = $state(storedWidth());
  #widthChosen = storedWidth() !== DEFAULT_PANEL;
  #sources = new Map<string, Promise<SourceView>>();
  /** Only the newest source request may update the reader. */
  #sourceRequest = 0;
  readonly drafts = new Drafts();

  #refreshTimer: ReturnType<typeof setTimeout> | null = null;
  #refreshing: Promise<void> | null = null;
  /** What the next load fetches: the whole state, some parts of it, or nothing (null). */
  #queued: Set<StatePart> | 'all' | null = null;
  /** Deltas that arrive while a state snapshot is in flight; replayed onto the snapshot so no text is lost. */
  #inflight: DeltaEvent[] | null = null;
  /** Annotation changes shown before the host confirms them; reapplied to any snapshot loaded meanwhile. */
  #pending = new Map<string, (annotations: Annotation[]) => void>();
  /** Chapters the learner opened or closed in the route, and the chapter in view when they did. */
  #chapterToggles = $state<{ at: string | null; open: Record<string, boolean> }>({ at: null, open: {} });

  // Lookups views make for every route row, lesson and thread, indexed once per change instead of scanned each call:
  // on a large course the scans made every state load re-render for seconds. Each index reads only the fields it keys
  // on, so streamed text does not rebuild it.
  #turns = $derived(firstBy(this.state?.turns ?? [], (t) => t.id));
  /** A section's own lessons (mainline turns without a chapter), in turn order. */
  #sectionLessons = $derived.by(() => {
    const index = new Map<string, Turn[]>();
    for (const t of this.state?.turns ?? []) {
      if (t.channel !== 'mainline' || t.chapter_id) continue;
      const list = index.get(t.concept_id);
      if (list) list.push(t);
      else index.set(t.concept_id, [t]);
    }
    return index;
  });
  #running = $derived((this.state?.turns ?? []).find((t) => t.channel === 'mainline' && t.status === 'running') ?? null);
  #steps = $derived.by(() => {
    const index = new Map<string, { lesson: SteppedLesson; number: number }>();
    for (const lesson of this.state?.lessons ?? []) {
      lesson.steps.forEach((s, i) => {
        if (s.turn_id && !index.has(s.turn_id)) index.set(s.turn_id, { lesson, number: i + 1 });
      });
    }
    return index;
  });
  #steppedLessons = $derived.by(() => {
    const index = new Map<string, SteppedLesson[]>();
    for (const lesson of this.state?.lessons ?? []) {
      const list = index.get(lesson.concept_id);
      if (list) list.push(lesson);
      else index.set(lesson.concept_id, [lesson]);
    }
    return index;
  });
  #concepts = $derived(firstBy(this.state?.curriculum.concepts ?? [], (c) => c.id));
  #route = $derived(new Map([...(this.state?.curriculum.route ?? []).entries()].reverse().map(([i, id]) => [id, i])));
  #chapterIndex = $derived.by(() => {
    const index = new Map<string, Chapter>();
    for (const chapter of this.chapters) for (const id of chapter.concept_ids) if (!index.has(id)) index.set(id, chapter);
    return index;
  });
  #tasks = $derived(firstBy(this.state?.practice.tasks ?? [], (t) => t.id));

  get currentId(): string | null {
    const s = this.state;
    return s?.position?.concept_id ?? s?.curriculum.route[0] ?? null;
  }

  /** The open course as the library lists it; its folder name is how Codex requests name the course. */
  get libraryCourse() {
    const library = this.library;
    return library?.root ? library.courses.find((c) => c.path === library.active) : undefined;
  }

  /** The review page or the Course page is in the reading column instead of a section or chapter. */
  get pageOpen() {
    return this.reviewOpen || this.courseOpen;
  }

  get viewingId(): string | null {
    return this.viewing ?? this.currentId;
  }

  concept(id: string | null | undefined) {
    return id ? this.#concepts.get(id) : undefined;
  }

  get chapters(): Chapter[] {
    return this.state?.curriculum.chapters ?? [];
  }

  /** A route saved without chapters is one chapter titled after the course (ADR 0006); it is not named as a chapter. */
  get wholeCourse(): boolean {
    return this.chapters.length === 1 && this.chapters[0].id === 'course';
  }

  /** How the route names a chapter: "Chapter 2 · Title", or "All sections" for a course without chapters. */
  chapterName(chapter: Chapter, index: number): string {
    return this.wholeCourse ? t('All sections') : t('Chapter {number}', { number: index + 1 }) + ' · ' + chapter.title;
  }

  chapterOf(conceptId: string | null | undefined): Chapter | undefined {
    return conceptId ? this.#chapterIndex.get(conceptId) : undefined;
  }

  /** The chapter of what the reading column shows: a chapter page, else the section in view. */
  get chapterInView(): string | null {
    return this.viewingChapter ?? this.chapterOf(this.viewingId)?.id ?? null;
  }

  /**
   * Whether a chapter shows its sections in the route, folded or not: the chapter in view, or the chapter being studied
   * while the one in view has no sections yet, unless the learner opened or closed chapters since. Their choice lasts
   * until the chapter in view changes or they pick something to read.
   */
  chapterOpen(chapterId: string) {
    const toggles = this.#chapterToggles.at === this.chapterInView ? this.#chapterToggles.open : {};
    const inView = this.chapters.find((c) => c.id === this.chapterInView);
    return toggles[chapterId] ?? chapterId === (inView?.concept_ids.length ? inView.id : this.chapterOf(this.currentId)?.id);
  }

  toggleChapter(chapterId: string) {
    const at = this.chapterInView;
    const open = this.#chapterToggles.at === at ? this.#chapterToggles.open : {};
    this.#chapterToggles = { at, open: { ...open, [chapterId]: !this.chapterOpen(chapterId) } };
  }

  buildOf(chapterId: string | null | undefined): ChapterBuild | undefined {
    return (this.state?.builds ?? []).find((b) => b.chapter_id === chapterId);
  }

  /** The chapter the app is building or about to build; only one builds at a time. */
  get activeBuild(): ChapterBuild | undefined {
    return (this.state?.builds ?? []).find((b) => b.status === 'queued' || b.status === 'building');
  }

  /** A section the learner has gone past without a lesson there, worked out from lessons rather than stored (ADR 0006). */
  notStudied(conceptId: string | null | undefined) {
    const index = this.routeIndex(conceptId);
    return index >= 0 && index < this.routeIndex(this.currentId) && !this.hasLesson(conceptId ?? null);
  }

  routeIndex(id: string | null | undefined) {
    return id ? (this.#route.get(id) ?? -1) : -1;
  }

  /** A section's own lessons; a chapter recap anchored to it belongs to the chapter page instead. Shared: don't mutate. */
  lessons(conceptId: string | null): readonly Turn[] {
    return (conceptId !== null && this.#sectionLessons.get(conceptId)) || [];
  }

  /** A section's key points (ADR 0024), once the teacher has written them. */
  keyPoints(conceptId: string | null | undefined) {
    return (this.state?.key_points ?? []).find((v) => v.concept_id === conceptId);
  }

  /** The paragraph opening a chapter's key points sheet, once two of its sections have points. */
  chapterSheet(chapterId: string | null | undefined) {
    return (this.state?.chapter_sheets ?? []).find((s) => s.chapter_id === chapterId);
  }

  /** Chapter recaps from before key points replaced them (ADR 0024); they stay readable on the chapter page. */
  recaps(chapterId: string | null | undefined): Turn[] {
    return (this.state?.turns ?? []).filter((t) => t.channel === 'mainline' && !!chapterId && t.chapter_id === chapterId);
  }

  /** Whether any section of the chapter has a completed lesson, which a recap and the chapter quiz need. */
  chapterStudied(chapterId: string | null | undefined) {
    const ids = this.chapters.find((c) => c.id === chapterId)?.concept_ids ?? [];
    return ids.some((id) => this.lessons(id).some((t) => t.status === 'completed'));
  }

  /** The chapter owning a lesson or exercise an annotation or question points at, when it is a recap or quiz question. */
  ownerChapter(item: { turn_id?: string | null; task_id?: string | null }): string | undefined {
    if (item.turn_id) return this.turn(item.turn_id)?.chapter_id;
    if (item.task_id) return this.#tasks.get(item.task_id)?.chapter_id;
    return undefined;
  }

  turn(id: string | null | undefined) {
    return id ? this.#turns.get(id) : undefined;
  }

  /** The stepped lesson a turn teaches a step of, with the step's number; null for a single-reply lesson. */
  stepOf(turnId: string) {
    return this.#steps.get(turnId) ?? null;
  }

  /** A section's stepped lessons, oldest first. */
  #lessonsIn(conceptId: string | null): readonly SteppedLesson[] {
    return (conceptId !== null && this.#steppedLessons.get(conceptId)) || [];
  }

  /** The section's stepped lesson that still has steps to teach, once its first step has started. A lesson a New lesson
   * replaced (ADR 0023) never goes on. */
  openLesson(conceptId: string | null) {
    return this.#lessonsIn(conceptId).find(
      (l) => !l.replaced_by && !!this.turn(l.steps[0]?.turn_id) && l.steps.some((s) => !s.turn_id),
    );
  }

  /** The section's current stepped lesson: the latest, which no New lesson has replaced. */
  currentLesson(conceptId: string | null) {
    return this.#lessonsIn(conceptId).filter((l) => !l.replaced_by).at(-1) ?? null;
  }

  /** Whether a section's lesson turn belongs to what a New lesson replaced: a step of a replaced lesson, or a reply
   * without steps written before the current lesson began (a lesson saved before steps, another pass over the old
   * lesson). Such turns are kept to read, folded above the current lesson. */
  replaced(turn: Turn) {
    const step = this.stepOf(turn.id);
    if (step) return !!step.lesson.replaced_by;
    const current = this.currentLesson(turn.concept_id);
    return !!current && turn.started_at < current.created_at;
  }

  hasLesson(conceptId: string | null) {
    return this.lessons(conceptId).some((t) => t.status === 'completed' || t.status === 'running');
  }

  /** Whether the section has a finished lesson: a reply without steps that completed, or a stepped lesson taught to its
   * last step. A New lesson under way does not undo it (ADR 0023). */
  studied(conceptId: string | null) {
    const done = this.lessons(conceptId).filter((t) => t.status === 'completed');
    if (done.some((t) => !this.stepOf(t.id))) return true;
    return this.#lessonsIn(conceptId).some(
      (l) =>
        l.steps.every((s) => s.turn_id) &&
        this.turn(l.steps.at(-1)?.turn_id)?.status !== 'running' &&
        l.steps.some((s) => done.some((t) => t.id === s.turn_id)),
    );
  }

  /** How far an unfinished stepped lesson has come: the steps taught so far, of those planned now. */
  stepProgress(conceptId: string | null) {
    const lesson = this.openLesson(conceptId);
    return lesson ? { number: lesson.steps.filter((s) => s.turn_id).length, total: lesson.steps.length } : null;
  }

  get runningLesson() {
    return this.#running;
  }

  isRunning(turnId: string | null | undefined) {
    return this.turn(turnId)?.status === 'running';
  }

  /** Loads the course state, or only `parts` of it; sync() is the entry point, so two loads never race. */
  async #load(parts: StatePart[] | null): Promise<void> {
    // Settings saved here while a load was in flight are newer than what it fetched; the next load brings them.
    const written = this.#settingsWrites;
    const take = (settings: Settings | undefined) => {
      if (settings && written === this.#settingsWrites) this.settings = settings;
    };
    if (parts && this.state) {
      try {
        const partial = await api.get<Partial<State>>(`/api/state?only=${parts.join(',')}`);
        if (this.state) Object.assign(this.state, partial);
        take(partial.settings);
      } catch (e) {
        // A course closed meanwhile needs the whole state, which also reports why.
        if (e instanceof ApiError && e.code === 'no_course') return this.#load(null);
        this.error = (e as Error).message;
      }
      return;
    }
    this.#inflight = [];
    try {
      const state = await api.get<State>('/api/state');
      const missed = this.#inflight;
      // The page belongs to this course from now on; the host refuses its requests once another one is open.
      course.key = state.course.key;
      this.drafts.open(state.course.id);
      // Set with the state, so the course is first drawn as the learner left it rather than at Learn.
      this.#restoreScreen(state);
      this.state = state;
      for (const delta of missed) this.#delta(delta);
      for (const change of this.#pending.values()) change(this.state.annotations);
      take(this.state.settings);
      locale.language = this.state.preferences.language;
      rememberLanguage(locale.language);
      this.error = null;
      this.stateError = null;
      if (!this.library) void this.loadLibrary(true);
    } catch (e) {
      if (e instanceof ApiError && e.code === 'no_course') {
        this.state = null;
        this.stateError = null;
        this.drafts.open(null);
        this.libraryOpen = true;
        locale.language = rememberLanguage() ?? locale.language;
        try {
          const [settings] = await Promise.all([api.get<Settings>('/api/settings'), this.loadLibrary()]);
          take(settings);
        } catch (error) {
          this.error = (error as Error).message;
        }
      } else if (this.state) this.error = (e as Error).message;
      else this.stateError = (e as Error).message;
    } finally {
      this.#inflight = null;
    }
  }

  /** Comes back to what was on screen when this course was last open in this browser (`lib/screen.ts`), once per page.
   * Whatever no longer fits the course falls back: Review checks its own views, and a missing chat or source is not
   * opened. */
  #restoreScreen(state: State) {
    if (this.#screenFor === state.course.id) return;
    this.#screenFor = state.course.id;
    const screen = readScreen(state.course.id);
    if (!screen || this.courseOpen || this.reviewOpen) return;
    // The section or chapter in Learn is restored in every place, so going back to Learn finds it.
    if (screen.chapter && (state.curriculum.chapters ?? []).some((c) => c.id === screen.chapter)) this.viewingChapter = screen.chapter;
    else if (screen.section && state.curriculum.route.includes(screen.section)) {
      this.viewing = screen.section === (state.position?.concept_id ?? state.curriculum.route[0]) ? null : screen.section;
    }
    const review = screen.review;
    if (review) {
      this.reviewTab = (REVIEW_TABS as readonly string[]).includes(review.tab) ? (review.tab as AppStore['reviewTab']) : 'home';
      this.drillOpen = review.drill ?? null;
      this.sheetOpen = review.sheet ?? null;
      this.reviewFor = state.course.id;
    }
    if (screen.place === 'studio') {
      this.courseOpen = true;
      if (screen.thread) studio.prefer(screen.thread);
    } else if (screen.place === 'review') {
      this.reviewFor = state.course.id;
      this.reviewOpen = true;
    }
    const panel = screen.panel;
    if (panel && (PANEL_TABS as string[]).includes(panel.tab)) {
      this.panelTab = panel.tab as PanelTab;
      this.panelOpen = !!panel.open;
      this.sourceList = !!panel.list;
      if (panel.source) void this.openSource(panel.source, { restoring: true });
    }
    this.openQuestion = screen.question ?? null;
    this.restoredScroll = screen.scroll ?? null;
  }

  /** While a course is open the library only feeds its Codex links, so a failure there stays quiet. */
  async loadLibrary(quiet = false) {
    try {
      this.library = await api.get<Library>('/api/library');
      this.libraryError = null;
    } catch (e) {
      if (quiet) return;
      // Without a listing the library page has nothing to show, so it says why there instead.
      if (this.library) this.error = (e as Error).message;
      else this.libraryError = (e as Error).message;
    }
  }

  /** Try again after the course, or the library, could not be loaded. */
  retryLoad() {
    if (this.libraryOpen) {
      this.libraryError = null;
      void this.loadLibrary();
    } else {
      this.stateError = null;
      void this.sync();
    }
  }

  async loadSeen() {
    try {
      this.seen = (await api.get<{ seen: string[] }>('/api/seen')).seen;
    } catch {
      // Without the list no hint shows; nothing else depends on it.
    }
  }

  /** Marks a hint seen, when it is dismissed or the learner does what it describes. */
  markSeen(key: string) {
    if (!this.seen || this.seen.includes(key)) return;
    this.seen = [...this.seen, key];
    if (this.hint?.key === key) this.hint = null;
    api.post('/api/seen', { id: key }).catch(() => {});
  }

  showLibrary() {
    this.libraryOpen = true;
    this.libraryView = 'list';
    void this.loadLibrary();
  }

  /** A request for one course's Studio, from the library: handed over at once when that course is open, or after
   * opening it, which reloads the page, so it waits in this tab's session storage until the course has loaded. */
  askCourseStudio(name: string, prompt: string, thread: string | null = null) {
    try {
      sessionStorage.setItem('studio-handoff', JSON.stringify({ course: name, prompt, thread }));
    } catch {
      // Without session storage the course still opens; the request is not filled in.
    }
    if (this.libraryCourse?.name === name) {
      this.libraryOpen = false;
      return true;
    }
    void this.openCourse(name);
    return false;
  }

  /** The request (or the chat, for a course a library chat made) stashed for this course, taken once. */
  takeStudioHandoff(): { prompt: string; thread: string | null } | null {
    try {
      const stashed = JSON.parse(sessionStorage.getItem('studio-handoff') ?? 'null') as
        | { course: string; prompt: string; thread?: string | null }
        | null;
      if (!stashed || stashed.course !== this.libraryCourse?.name) return null;
      sessionStorage.removeItem('studio-handoff');
      return { prompt: stashed.prompt, thread: stashed.thread ?? null };
    } catch {
      return null;
    }
  }

  async openCourse(name: string) {
    const opened = await this.act(() => api.post<Library>('/api/library/open', { name }));
    // Everything in the store belongs to one course, so start clean.
    if (opened) location.reload();
  }

  /** Reloads the state shortly, so a burst of changes costs one load; a load that starts meanwhile covers them. */
  refresh(parts: StatePart[] | 'all' = 'all') {
    this.#queue(parts);
    if (this.#refreshTimer) return;
    this.#refreshTimer = setTimeout(() => {
      this.#refreshTimer = null;
      if (this.#queued) void this.#drain();
    }, 120);
  }

  /**
   * Reloads the state (or `parts` of it), one load at a time. A request made while a load runs joins the one load
   * queued after it, and the returned promise settles once the state reflects everything requested so far.
   */
  sync(parts: StatePart[] | 'all' = 'all'): Promise<void> {
    this.#queue(parts);
    return this.#drain();
  }

  #queue(parts: StatePart[] | 'all') {
    this.#queued = parts === 'all' || this.#queued === 'all' ? 'all' : new Set([...(this.#queued ?? []), ...parts]);
  }

  #drain(): Promise<void> {
    if (this.#refreshing) return this.#refreshing;
    this.#refreshing = (async () => {
      try {
        while (this.#queued) {
          const parts = this.#queued;
          this.#queued = null;
          await this.#load(parts === 'all' ? null : [...parts]);
        }
      } catch (e) {
        this.error = (e as Error).message;
      } finally {
        this.#refreshing = null;
      }
    })();
    return this.#refreshing;
  }

  /** Asks the host whether a newer Throughline is out; `fresh` skips the version the host found earlier. */
  async checkForUpdate(fresh = false) {
    this.update = await api.get<UpdateCheck>(fresh ? '/api/update?fresh=1' : '/api/update');
    return this.update;
  }

  /** Has a background Codex install the latest version; Throughline closes and comes back by itself (ADR 0004). */
  async installUpdate(language: Language) {
    const { pid } = await api.get<{ pid: number }>('/api/health');
    const { update } = await api.post<{ update: UpdateInstall }>('/api/update/install', { language });
    void this.#follow(update, pid);
  }

  /** Picks up an update that is still running or has failed, after a reload or in another tab. */
  async resumeUpdate() {
    const [{ update }, { pid }] = await Promise.all([
      api.get<{ update: UpdateInstall | null }>('/api/update/install'),
      api.get<{ pid: number }>('/api/health'),
    ]);
    if (update?.state === 'failed') this.updating = { to: update.to, step: 'starting', progress: 0, failed: update.message ?? '' };
    // Which host started it is unknown here, so only a host that goes away counts as progress.
    else if (update) void this.#follow(update, pid);
  }

  async #follow(update: UpdateInstall, pid: number) {
    const began = Date.now();
    let step: UpdateProgress['step'] = 'starting';
    let since = began;
    const show = (failed: string | null = null) => {
      const [from, to, seconds] = UPDATE_STEPS[step];
      const progress = from + (to - from) * (1 - Math.exp(-(Date.now() - since) / (seconds * 1000)));
      this.updating = { to: update.to, step, progress, failed };
    };
    const move = (next: UpdateProgress['step']) => {
      if (next !== step) [step, since] = [next, Date.now()];
    };
    show();
    for (let tick = 0; ; tick++) {
      await pause(1000);
      const health = await api.get<{ pid: number }>('/api/health').catch(() => null);
      if (!health) move('installing');
      else if (health.pid !== pid || step !== 'starting') {
        // A new host: done when it runs another version, failed once it says so, and otherwise not answering yet.
        move('restarting');
        const about = await api.get<{ version: string }>('/api/about').catch(() => null);
        if (about && about.version !== update.from) {
          move('done');
          show();
          try {
            sessionStorage.setItem('updated-to', about.version);
          } catch {
            // Only the confirmation in About is lost.
          }
          await pause(400);
          location.reload();
          return;
        }
      }
      // The host that answers reports a failure itself: Codex exited early, answered, or ran out of time.
      if (health && tick % 2 === 1) {
        const state = await api.get<{ update: UpdateInstall | null }>('/api/update/install').catch(() => null);
        if (state?.update?.state === 'failed') return show(state.update.message ?? '');
      }
      if (Date.now() - began > UPDATE_WAIT) {
        return show(health ? t('The update did not finish; see {log}', { log: update.log }) : t('Throughline did not come back after the update. Open it from the launcher; the log is at {log}', { log: update.log }));
      }
      show();
    }
  }

  connect() {
    const events = new EventSource('/api/events');
    events.onopen = () => {
      // Anything may have changed while disconnected.
      if (this.connection !== 'connecting') void this.sync();
      this.connection = 'live';
    };
    events.onerror = () => {
      this.connection = 'reconnecting';
    };
    events.onmessage = (message) => this.#apply(JSON.parse(message.data) as HostEvent);
  }

  #libraryAgain: ReturnType<typeof setTimeout> | undefined;

  #apply(event: HostEvent) {
    // The library says what Studio is doing in every course, so it asks again when that may have changed in any of them.
    if (event.type === 'studio' && this.libraryOpen && STUDIO_ACTIVITY.includes(event.method)) {
      clearTimeout(this.#libraryAgain);
      this.#libraryAgain = setTimeout(() => void this.loadLibrary(true), 300);
    }
    // What another course's host published, before this page learned the course switched, is not for this page.
    if ('course' in event && event.course && course.key && event.course !== course.key) return;
    if (event.type === 'studio') {
      studio.apply(event);
      return;
    }
    if (event.type === 'changed' && event.scope === 'course') {
      location.reload();
      return;
    }
    if (event.type === 'changed' && event.scope === 'library') {
      if (this.libraryOpen || this.library) void this.loadLibrary(!this.libraryOpen);
      return;
    }
    if (event.type === 'delta') this.#inflight?.push(event);
    const turns = this.state?.turns;
    if (!turns) {
      if (event.type === 'changed') this.refresh();
      return;
    }
    if (event.type === 'delta') {
      this.#delta(event);
    } else if (event.type === 'turn') {
      const index = turns.findIndex((t) => t.id === event.turn.id);
      if (index >= 0) turns[index] = event.turn;
      // A new lesson step is published before the lesson that names it. Alone it would read as a finished lesson of its
      // own for a moment (Practice and Up next flashing under it), so it waits for the state that brings both.
      else if (event.turn.channel === 'mainline') this.refresh();
      else turns.push(event.turn);
      // A finished background turn is followed by a change event naming what else it changed.
      if (event.turn.status !== 'running' && !BACKGROUND.includes(event.turn.channel)) this.refresh();
    } else {
      const part = ALONE[event.scope];
      this.refresh(part ? [part] : 'all');
    }
  }

  /** Appends streamed text only when it is the turn's next event; anything else means this copy is out of step. */
  #delta(event: DeltaEvent) {
    const turn = this.#turns.get(event.id);
    if (turn && event.attempt < turn.attempt) return;
    if (!turn || turn.attempt !== event.attempt || turn.status !== 'running') return this.refresh();
    if (event.sequence <= turn.sequence) return; // already part of this copy
    if (event.sequence !== turn.sequence + 1) return this.refresh();
    turn.text += event.text;
    turn.sequence = event.sequence;
  }

  /**
   * Runs an action, reporting failures in the shared error banner. Returns undefined on failure. On success it
   * resolves once the state shows the action's effect, so a caller that stays busy until then cannot submit twice.
   */
  async act<T>(action: () => Promise<T>): Promise<T | undefined> {
    this.error = null;
    try {
      const result = await action();
      await this.sync();
      return result;
    } catch (e) {
      this.error = e instanceof ApiError && e.code === 'missing_mainline'
        ? t('Start a lesson before asking a side question.')
        : e instanceof Error ? e.message : String(e);
      return undefined;
    }
  }

  view(conceptId: string) {
    this.viewingChapter = null;
    this.reviewOpen = this.courseOpen = false;
    this.viewing = conceptId === this.currentId ? null : conceptId;
    this.routeOpen = false;
    this.#chapterToggles = { at: null, open: {} };
    scrollStage(0);
  }

  /**
   * Once the reading column has re-rendered, scrolls to a passage in a lesson, else to `fallback` (a page offset),
   * else to the lesson itself. `occurrence`, or else `near`, picks between repeats of the passage; `flash` marks it.
   */
  async #scrollToLesson(
    turnId: string | null | undefined,
    passage: string | null | undefined,
    options: { near?: number; fallback?: number; occurrence?: number; flash?: boolean } = {},
  ) {
    await tick();
    requestAnimationFrame(() => {
      const lesson = turnId ? document.getElementById(`turn-${turnId}`) : null;
      // A lesson a New lesson replaced rests folded (ADR 0023); unfold what holds it so the passage shows.
      for (let fold = lesson?.closest('details'); fold; fold = fold.parentElement?.closest('details')) fold.open = true;
      // A passage may be in the lesson's text or in the check question that ends it.
      const blocks = lesson ? [...lesson.querySelectorAll<HTMLElement>('.lesson-body, [data-check]')] : [];
      let range: Range | null = null;
      for (const block of passage ? blocks : []) {
        range = options.occurrence !== undefined ? (occurrences(block, passage!)[options.occurrence] ?? locate(block, passage!))
          : locate(block, passage!, options.near);
        if (range) break;
      }
      let top: number | null = null;
      if (range) top = stageOffset(range.getBoundingClientRect().top) - stageHeight() / 3;
      else if (options.fallback !== undefined) top = options.fallback;
      else if (lesson) top = stageOffset(lesson.getBoundingClientRect().top) - 24;
      if (top !== null) scrollStage(Math.max(0, top));
      if (range && options.flash) flash(range);
    });
  }

  /** Once the page has re-rendered, scrolls to a passage in an exercise's question or feedback, else to the exercise. */
  async #scrollToTask(taskId: string, passage: string | null | undefined, options: { occurrence?: number; flash?: boolean } = {}) {
    await tick();
    requestAnimationFrame(() => {
      const exercise = document.getElementById(`exercise-${taskId}`);
      if (!exercise) return;
      const range = passage
        ? [...exercise.querySelectorAll<HTMLElement>('[data-exercise], [data-check]')].map((block) => occurrences(block, passage)[options.occurrence ?? 0]).find(Boolean)
        : undefined;
      if (range) scrollStage(Math.max(0, stageOffset(range.getBoundingClientRect().top) - stageHeight() / 3));
      else exercise.scrollIntoView({ block: 'center', behavior: 'instant' });
      if (range && options.flash) flash(range);
    });
  }

  /** Brings the element a passage is in into view (key points, a drill reply or a sheet), at the passage when it is still there. */
  async #scrollToPassage(selector: string, passage: string | null | undefined, options: { occurrence?: number; flash?: boolean } = {}) {
    await tick();
    requestAnimationFrame(() => {
      const area = document.querySelector<HTMLElement>(selector);
      if (!area) return;
      const range = passage ? occurrences(area, passage)[options.occurrence ?? 0] : undefined;
      if (range) scrollStage(Math.max(0, stageOffset(range.getBoundingClientRect().top) - stageHeight() / 3));
      else area.scrollIntoView({ block: 'center', behavior: 'instant' });
      if (range && options.flash) flash(range);
    });
  }

  /**
   * Brings the reading column back to the passage a question was about, on the page that shows it (its section, a
   * chapter page or the review page), and marks it; without one, back to where the learner was reading.
   */
  returnTo(question: Question) {
    const task = question.selected_task_id ? this.state?.practice.tasks.find((t) => t.id === question.selected_task_id) : undefined;
    if (task && question.selection) {
      if (task.origin === 'review') this.showReviewTask(task.id);
      else if (task.chapter_id) this.viewChapter(task.chapter_id);
      else this.view(task.concept_id);
      return this.#scrollToTask(task.id, question.selection, { flash: true });
    }
    const turnId = question.selected_turn_id ?? question.main_turn_id;
    const turn = this.turn(turnId);
    const marked = !!question.selected_turn_id;
    if (turn?.chapter_id) {
      this.viewChapter(turn.chapter_id);
      return this.#scrollToLesson(turnId, question.selection, { flash: marked });
    }
    // A passage from a section the learner was previewing is in that section's lesson, not the current one.
    const section = turn?.concept_id ?? this.currentId;
    if (section) this.view(section);
    const sameSection = question.anchor?.concept_id === section && question.anchor.scroll_y != null;
    return this.#scrollToLesson(turnId, question.selection, {
      near: sameSection ? question.anchor.scroll_y! + stageHeight() / 2 : undefined,
      fallback: sameSection ? question.anchor.scroll_y! : undefined,
      flash: marked,
    });
  }

  explanationsFor(conceptId: string | null) {
    return (this.state?.deferred_explanations ?? []).filter((e) => e.target_concept_id === conceptId);
  }

  annotationsFor(conceptId: string | null): Annotation[] {
    return (this.state?.annotations ?? []).filter((a) => a.concept_id === conceptId);
  }

  bookmark(conceptId: string | null, source?: AnnotationSource | null): Annotation | undefined {
    return this.annotationsFor(conceptId).find(
      (a) =>
        a.kind === 'bookmark' &&
        (source ? a.source?.source_id === source.source_id && a.source.revision === source.revision && a.source.unit_id === source.unit_id : !a.source),
    );
  }

  /**
   * Shows an annotation change at once instead of after a full state reload, which grows with the course. The change
   * stays applied until the host answers; a failure takes it back and reports the error. The host's change event
   * reloads the state afterwards as usual.
   */
  async #annotation<T>(change: (annotations: Annotation[]) => void, request: () => Promise<T>, settle?: (result: T) => void): Promise<T | undefined> {
    const key = newId();
    this.error = null;
    this.#pending.set(key, change);
    if (this.state) change(this.state.annotations);
    try {
      const result = await request();
      this.#pending.delete(key);
      settle?.(result);
      return result;
    } catch (e) {
      this.#pending.delete(key);
      this.error = e instanceof Error ? e.message : String(e);
      await this.sync();
      return undefined;
    }
  }

  annotate(annotation: Pick<Annotation, 'kind' | 'concept_id'> & Partial<Pick<Annotation, 'passage' | 'occurrence' | 'note' | 'images' | 'turn_id' | 'task_id' | 'source' | 'key_points' | 'sheet_id'>>) {
    const now = Date.now() / 1000;
    // Choosing the ID here keeps the shown annotation the same item once the host has saved it.
    const draft: Annotation = {
      turn_id: null, task_id: null, source: null, passage: '', note: '', created_at: now, updated_at: now,
      ...annotation, id: newId(),
    };
    return this.#annotation(
      (list) => {
        if (!list.some((a) => a.id === draft.id)) list.push({ ...draft });
      },
      () => api.post<{ annotation: Annotation }>('/api/annotations', { ...annotation, id: draft.id }),
      ({ annotation: saved }) => {
        const list = this.state?.annotations;
        const index = list?.findIndex((a) => a.id === saved.id) ?? -1;
        if (index >= 0) list![index] = saved;
        else list?.push(saved);
      },
    );
  }

  /** Changes a note's text and, when `images` is given, its images. */
  editNote(id: string, note: string, images?: string[]) {
    const text = note.trim();
    return this.#annotation(
      (list) => {
        const item = list.find((a) => a.id === id);
        if (!item) return;
        item.note = text;
        if (images) item.images = images.length ? images : undefined;
      },
      () => api.put(`/api/annotations/${encodeURIComponent(id)}`, images ? { note, images } : { note }),
    );
  }

  removeAnnotation(id: string) {
    return this.#annotation(
      (list) => drop(list, id),
      () => api.delete(`/api/annotations/${encodeURIComponent(id)}`),
    );
  }

  /** Preferences the teacher suggested in these turns' memory notes, whose entries are named `<turn id>:<index>`. */
  suggestedBy(turnIds: string[]) {
    return (this.state?.memory ?? []).filter((e) => e.status === 'suggested' && turnIds.includes(e.id.slice(0, e.id.lastIndexOf(':'))));
  }

  /** The learner tells the teacher in their own words what to remember; a small-model turn answers. */
  askMemory(text: string, conceptId: string) {
    return this.act(() => api.post('/api/memory', { id: newId(), text, concept_id: conceptId }));
  }

  confirmMemory(id: string) {
    return this.act(() => api.post(`/api/memory/${encodeURIComponent(id)}/confirm`));
  }

  /** Deleting is final, and dismissing a suggested preference is a delete: the same evidence does not bring it back. */
  removeMemory(id: string) {
    return this.act(() => api.delete(`/api/memory/${encodeURIComponent(id)}`));
  }

  /** The course change a turn's reply suggested, while it is still open (ADR 0016). */
  changeBy(turnId: string) {
    return (this.state?.changes ?? []).find((c) => c.id === turnId) ?? null;
  }

  /** The learner opened a suggested course change in Studio or dismissed it; either way it is no longer shown. */
  resolveChange(id: string, status: 'opened' | 'dismissed') {
    return this.act(() => api.put(`/api/course-changes/${encodeURIComponent(id)}`, { status }));
  }

  toggleBookmark(conceptId: string, source?: AnnotationSource | null) {
    const existing = this.bookmark(conceptId, source);
    if (existing) return this.removeAnnotation(existing.id);
    return this.annotate({ kind: 'bookmark', concept_id: conceptId, ...(source ? { source } : {}) });
  }

  showAnnotation(id: string, { edit = false } = {}) {
    this.focusAnnotation = id;
    this.editAnnotation = edit;
    this.openPanel('notes');
  }

  /** Puts a selected passage in the Notes box, to be saved as a highlight with the note written there. */
  notePassage(quote: NoteQuote) {
    this.noteQuote = quote;
    this.openPanel('notes');
  }

  /** Brings an annotation's lesson passage or source back into view, or a passage a search found (`flash` marks it). */
  async goTo(
    annotation: Pick<Annotation, 'concept_id' | 'turn_id' | 'passage'> & Partial<Pick<Annotation, 'task_id' | 'occurrence' | 'source' | 'key_points' | 'sheet_id'>>,
    { flash: marked = false } = {},
  ) {
    if (annotation.source) {
      void this.openSource({ ...annotation.source });
      return;
    }
    const scrollOptions = { occurrence: annotation.occurrence ?? 0, flash: marked };
    // A sheet and a drill reply are read in Review.
    if (annotation.sheet_id) {
      this.showReview();
      this.showReviewView('sheets', annotation.sheet_id);
      await this.#scrollToPassage(`[data-sheet="${CSS.escape(annotation.sheet_id)}"] .body`, annotation.passage, scrollOptions);
      return;
    }
    const turn = this.turn(annotation.turn_id);
    if (turn?.channel === 'drill') {
      const session = this.state?.drills.find((s) => s.turn_ids.includes(turn.id));
      if (!session) return;
      this.drillOpen = session.id;
      this.showReview();
      await this.#scrollToPassage(`[data-turn-id="${CSS.escape(turn.id)}"]`, annotation.passage, scrollOptions);
      return;
    }
    if (turn?.channel === 'sidequestion') {
      const question = this.state?.questions.find(
        (q) => q.turn_id === turn.id || q.supplement_turn_id === turn.id || q.replies?.some((r) => r.turn_id === turn.id),
      );
      if (question) {
        this.focusThread = question.id;
        this.openPanel('questions');
      }
      return;
    }
    const chapter = this.ownerChapter(annotation);
    if (chapter) this.viewChapter(chapter);
    else this.view(annotation.concept_id);
    if (annotation.key_points) {
      await this.#scrollToPassage(`[data-key-points="${CSS.escape(annotation.concept_id)}"]`, annotation.passage, scrollOptions);
      return;
    }
    if (annotation.task_id) {
      await this.#scrollToTask(annotation.task_id, annotation.passage, { occurrence: annotation.occurrence ?? 0, flash: marked });
      return;
    }
    if (annotation.turn_id) await this.#scrollToLesson(annotation.turn_id, annotation.passage, { occurrence: annotation.occurrence ?? 0, flash: marked });
  }

  /** Opens what a search hit points to (`search.ts`). */
  async reveal(target: Target) {
    this.searchOpen = false;
    if (target.kind === 'chapter') this.viewChapter(target.id);
    else if (target.kind === 'section') this.view(target.id);
    else if (target.kind === 'passage') await this.goTo(target, { flash: true });
    else if (target.kind === 'question') {
      this.focusThread = target.id;
      this.openPanel('questions');
    } else if (target.kind === 'note') this.showAnnotation(target.id);
    else if (target.kind === 'source') await this.openSource(target.ref);
    else {
      this.showReviewTask(target.task_id);
      await tick();
      requestAnimationFrame(() => document.getElementById(`exercise-${target.task_id}`)?.scrollIntoView({ block: 'center', behavior: 'instant' }));
    }
  }

  /** A section's own exercises, oldest first, each variant right after the exercise it was written like; chapter quiz
   * questions anchored to the section are listed on the chapter page. */
  tasks(conceptId: string | null): Task[] {
    const own = (this.state?.practice.tasks ?? []).filter((t) => t.concept_id === conceptId && !t.chapter_id).sort((a, b) => (a.created_at ?? 0) - (b.created_at ?? 0));
    const ids = new Set(own.map((t) => t.id));
    const ordered: Task[] = [];
    const place = (task: Task) => {
      ordered.push(task);
      own.filter((t) => t.variant_of === task.id).forEach(place);
    };
    own.filter((t) => !t.variant_of || !ids.has(t.variant_of)).forEach(place);
    return ordered;
  }

  /** The chapter's quiz questions, oldest quiz first. */
  quizTasks(chapterId: string | null | undefined): Task[] {
    return (this.state?.practice.tasks ?? []).filter((t) => !!chapterId && t.chapter_id === chapterId).sort((a, b) => (a.created_at ?? 0) - (b.created_at ?? 0));
  }

  /** Opens a view of the side panel. In Studio a source opens beside it; questions and notes, which are about what is
   * being read, take the learner back to Learn with the panel open (ADR 0017). */
  openPanel(tab: PanelTab) {
    if (tab !== 'source') this.courseOpen = false;
    this.panelTab = tab;
    this.panelOpen = true;
  }

  get panelShown() {
    return this.panelOpen && (!this.courseOpen || this.panelTab === 'source');
  }

  /** Whether Studio is on screen; with `showStudio`, the one place that knows where Studio is mounted (ADR 0016). */
  get studioShown() {
    return this.courseOpen && !this.libraryOpen;
  }

  /** Shows Studio: a hand-off, the Studio notice and `d` all go through here, with `thread` opened if given and
   * the box focused when `focus`. */
  showStudio({ thread = null, focus = false }: { thread?: string | null; focus?: boolean } = {}) {
    // Studio is course-level, the first of the course's three places (ADR 0017).
    if (!this.studioShown) this.showCourse();
    if (thread && studio.threadId !== thread) void studio.open(thread);
    if (focus) studio.focusRequest++;
  }

  /** Sets the panel width; a width the learner chose is kept for later visits unless `save` defers that. */
  resizePanel(width: number, chosen = true, save = chosen) {
    this.panelWidth = Math.round(Math.min(Math.max(width, 320), window.innerWidth * 0.62));
    if (!chosen) return;
    this.#widthChosen = true;
    if (save) this.savePanelWidth();
  }

  /** The route shows as its folded capsule; on a phone it is a drawer instead. */
  get folded() {
    return !this.phone && (this.stageNarrow || this.routeFolded);
  }

  /** Fold or unfold the route; only possible when the stage has room for it unfolded. */
  toggleRoute() {
    if (this.stageNarrow || this.phone) return;
    this.routeFolded = !this.routeFolded;
    try {
      localStorage.setItem('route-folded', this.routeFolded ? 'yes' : '');
    } catch {
      // The choice still applies for this visit.
    }
  }

  savePanelWidth() {
    try {

      localStorage.setItem('panel-width', String(this.panelWidth));
    } catch {
      // The width still applies for this visit.
    }
  }

  /** Source revisions never change, so each location is fetched once. */
  sourceView(ref: Ref): Promise<SourceView> {
    const key = `${ref.source_id}/${ref.revision}/${ref.unit_id}`;
    let view = this.#sources.get(key);
    if (!view) {
      view = api.get<SourceView>(`/api/sources/${ref.source_id}/${ref.revision}/${encodeURIComponent(ref.unit_id)}`);
      view.catch(() => this.#sources.delete(key));
      this.#sources.set(key, view);
    }
    return view;
  }

  /** Opens a source location in the Source view; `restoring` loads it there as a reload found it, without opening the
   * panel or reporting a source that is gone. */
  async openSource(ref: Ref, { restoring = false } = {}) {
    const request = ++this.#sourceRequest;
    if (!restoring) {
      this.openPanel('source');
      this.sourceList = false;
    }
    this.sourceLoading = true;
    try {
      const view = await this.sourceView(ref);
      if (request !== this.#sourceRequest) return;
      this.source = view;
      // A page of a PDF needs room; widen once unless the learner has chosen a width.
      if (view.pdf_url && !this.#widthChosen) this.resizePanel(Math.max(this.panelWidth, window.innerWidth * 0.42), false);
    } catch (e) {
      if (request !== this.#sourceRequest) return;
      this.source = null;
      if (!restoring) this.error = (e as Error).message;
    } finally {
      if (request === this.#sourceRequest) this.sourceLoading = false;
    }
  }

  viewChapter(chapterId: string) {
    this.viewingChapter = chapterId;
    this.reviewOpen = this.courseOpen = false;
    this.routeOpen = false;
    this.#chapterToggles = { at: null, open: {} };
    scrollStage(0);
  }

  /** Moving the position lands on the new section, unless the learner has gone elsewhere while it was being made. */
  async #move(action: () => Promise<unknown>) {
    const before = [this.viewing, this.viewingChapter, this.reviewOpen, this.courseOpen];
    if (await this.act(action)) {
      const after = [this.viewing, this.viewingChapter, this.reviewOpen, this.courseOpen];
      if (after.some((value, i) => value !== before[i])) return;
      this.viewing = this.viewingChapter = null;
      this.reviewOpen = this.courseOpen = false;
      scrollStage(0);
    }
  }

  /** Opens the Review place on what was open there last in this course: its home the first time. */
  showReview() {
    this.reviewFor = this.state?.course.id ?? null;
    this.reviewOpen = true;
    this.courseOpen = false;
    this.libraryOpen = false;
    this.routeOpen = false;
    scrollStage(0);
  }

  /** Opens a review question where it was asked: its drill session, or the review sets from before. */
  showReviewTask(taskId: string) {
    const task = this.state?.review.tasks.find((t) => t.id === taskId);
    this.drillOpen = task?.session_id ?? null;
    if (!this.drillOpen) this.reviewTab = 'sets';
    this.showReview();
  }

  /** Shows one of the Review place's views, closing the session that was open. */
  showReviewView(tab: AppStore['reviewTab'], sheet: string | null = null) {
    this.drillOpen = null;
    this.reviewTab = tab;
    this.sheetOpen = sheet;
    scrollStage(0);
  }

  /** Opens the course's Studio place. */
  showCourse() {
    this.courseOpen = true;
    this.reviewOpen = false;
    this.libraryOpen = false;
    this.routeOpen = false;
    scrollStage(0);
  }

  /** Ask for a review set (ADR 0014): nothing for Review for me, or a request and scope, or the section a warm-up comes before. */
  /** Starts a drill session (ADR 0025) and opens it in the Review place, unless `inline` keeps it where it was asked for. */
  async startDrill(body: DrillStart = {}, inline = false) {
    const id = `drill-${newId()}`;
    const result = await this.act(() => api.post('/api/drills', { id, turn_id: `drill-turn-${newId()}`, ...body }));
    if (result && !inline) {
      this.drillOpen = id;
      this.showReview();
    }
    return result;
  }

  /** Opens what Studio made for a hand-off (issue #229): a session or sheet in Review, or the section it added exercises to. */
  showResult(result: NonNullable<Handoff['result']>) {
    if (result.kind === 'session' && result.id) {
      this.drillOpen = result.id;
      this.showReview();
    } else if (result.kind === 'sheet' && result.id) {
      this.showReview();
      this.showReviewView('sheets', result.id);
    } else if (result.kind === 'exercises' && result.concept_id) {
      this.view(result.concept_id);
    }
  }

  deleteSheet(id: string) {
    return this.act(() => api.delete(`/api/sheets/${encodeURIComponent(id)}`));
  }

  /** A hand-off sent to Studio from this place (issue #229), once it has been. */
  handoff(id: string) {
    return (this.state?.handoffs ?? []).find((h) => h.id === id);
  }

  /** The latest hand-off of this request from this place: a card without a fixed id finds what it sent after a reload. */
  handoffFor(place: Handoff['place'], request: string) {
    const key = JSON.stringify(place);
    return (this.state?.handoffs ?? [])
      .filter((h) => h.request === request && JSON.stringify(h.place) === key)
      .sort((a, b) => (b.created_at ?? 0) - (a.created_at ?? 0))[0];
  }

  /**
   * Hands a request to Studio (issue #229): a new Studio chat is sent `$throughline <request>` with `context` saying where
   * it came from, and the course records it, so the card that sent it can follow the chat. The learner stays where they
   * are. Returns an error message when Studio cannot run here, after copying the request so it can be pasted into Codex,
   * and `thread` once Studio took the request, even when the course could not record it for the card to follow.
   */
  async handOff(value: Omit<Handoff, 'thread_id' | 'created_at'>, context: StudioOrigin): Promise<{ problem: string | null; thread?: string }> {
    // A hand-off is course work: after the library's Studio, Studio may still be on the library's scope.
    studio.setScope('course');
    await studio.load();
    if (!studio.available) {
      try {
        await navigator.clipboard.writeText(`$throughline ${value.request}`);
      } catch {
        // The message says where the request is either way.
      }
      return { problem: studio.error || t('Studio cannot run here.') };
    }
    if (!studio.skills.length) await studio.loadSkills();
    const previous = { thread: studio.threadId, origin: studio.origin };
    // Codex names the hand-off when it saves what it made (`handoff_id`, as the skill says), so the card that asked can
    // link to it. The learner sees this note under their message, so it stays short.
    studio.handoff('', { ...context, text: `${context.text} · hand-off ${value.id}` });
    let sent: { thread: string };
    try {
      sent = await studio.send(studio.messageFor(`$throughline ${value.request}`));
    } catch (e) {
      // Studio stays on the chat the learner had open.
      studio.origin = previous.origin;
      if (previous.thread) void studio.open(previous.thread);
      return { problem: e instanceof Error ? e.message : String(e) };
    }
    void studio.loadActivity();
    // Studio has the request now; record it for the card, trying once more before saying it could not.
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        await api.post('/api/handoffs', { ...value, thread_id: sent.thread });
        await this.sync();
        return { problem: null, thread: sent.thread };
      } catch {
        // tried again below
      }
    }
    return { problem: t('Studio is working on it, but this card could not keep track of it. Open the chat in Studio.'), thread: sent.thread };
  }

  /** The learner's next message in a drill session, or More questions without one. */
  sendDrill(sessionId: string, message = '') {
    return this.act(() => api.post(`/api/drills/${encodeURIComponent(sessionId)}/messages`, { message, turn_id: `drill-turn-${newId()}` }));
  }

  answerRecall(taskId: string, choice: CheckChoice) {
    return this.act(() => api.post(`/api/review/tasks/${encodeURIComponent(taskId)}/answer`, { choice }));
  }

  dismissWarmUp(conceptId: string) {
    return this.act(() => api.post(`/api/review/warm-ups/${encodeURIComponent(conceptId)}/dismiss`, {}));
  }

  /** Revisit a missed review question: a new side question quoting it, ready to send (ADR 0014). */
  revisit(task: Task) {
    this.quote = { text: task.question, turnId: null, taskId: task.id, conceptId: task.concept_id, scrollY: stageScroll() };
    if (!this.drafts.get('question').trim()) this.drafts.set('question', t("I missed this in review. Can you go over the idea again?"));
    this.openPanel('questions');
    requestAnimationFrame(() => document.getElementById('question-input')?.focus());
  }

  /** Opens the page an exercise or quiz question is on and scrolls to it, as a mistake's link back to it. */
  showTask(taskId: string) {
    const task = this.state?.practice.tasks.find((t) => t.id === taskId);
    if (!task) return;
    if (task.chapter_id) this.viewChapter(task.chapter_id);
    else this.view(task.concept_id);
    void this.#scrollToTask(task.id, null);
  }

  /** Opens the section a lesson belongs to and scrolls to it, as a key point's link back to where it was taught. */
  showLesson(turnId: string) {
    const turn = this.turn(turnId);
    if (!turn) return;
    if (this.viewingChapter || this.reviewOpen || this.courseOpen || (this.viewing ?? this.currentId) !== turn.concept_id) this.view(turn.concept_id);
    void this.#scrollToLesson(turnId, null);
  }

  /** The chapter quiz stays on the chapter page and never moves the learner's position. */


  buildChapter(chapterId: string) {
    return this.act(() => api.post(`/api/chapters/${encodeURIComponent(chapterId)}/build`));
  }

  skipChapter(chapterId: string) {
    return this.#move(() => api.post(`/api/chapters/${encodeURIComponent(chapterId)}/skip`, { request_id: newId() }));
  }

  /** Study any section now, earlier or later, and go on from there (ADR 0006). */
  enter(conceptId: string) {
    return this.#move(() => api.post('/api/sections/enter', { concept_id: conceptId, request_id: newId() }));
  }

  /** What moving the position would stop: the lesson step being written in the current section, which the move pauses.
   * Said beside the move's button before it happens; null when nothing is being written. */
  get moveStops(): string | null {
    const turn = this.runningLesson;
    if (!turn) return null;
    return t("A lesson in {section} is still being written. Moving on stops it; you can regenerate it when you come back.", {
      section: this.concept(turn.concept_id)?.title ?? '',
    });
  }

  /** Over a section with a lesson, `kind` asks for a New lesson that replaces it or another pass (ADR 0023). */
  startLesson(prompt: string, kind?: LessonKind) {
    return this.act(() => api.post('/api/lessons', { id: newId(), prompt, ...(kind ? { kind } : {}) }));
  }

  /** Continue: teach the next planned step of a stepped lesson. */
  continueLesson(lessonId: string) {
    return this.act(() => api.post(`/api/lessons/${encodeURIComponent(lessonId)}/steps`, { id: newId() }));
  }

  /** Answers a step's check question; its explanation is already in the lesson, so no model turn follows. */
  answerCheck(lessonId: string, turnId: string, choice: CheckChoice) {
    return this.act(() =>
      api.post(`/api/lessons/${encodeURIComponent(lessonId)}/steps/${encodeURIComponent(turnId)}/check`, { choice }),
    );
  }

  async setLanguage(language: Language) {
    if (!this.state) {
      locale.language = rememberLanguage(language) ?? language;
      return;
    }
    const result = await this.savePreferences({ language });
    if (result) {
      locale.language = result.language;
      rememberLanguage(locale.language);
    }
  }

  /** Saves the learner's teacher settings; counted, so a state load that started earlier cannot put older ones back. */
  async saveSettings(changes: Omit<Settings, 'overridden' | 'path'>) {
    const result = await this.act(() => api.put<Settings>('/api/settings', changes));
    if (result) {
      this.#settingsWrites++;
      this.settings = result;
    }
    return result;
  }

  /** Saves some of the course's preferences; the others keep their value. */
  async savePreferences(changes: Partial<Preferences>) {
    const result = await this.act(() => api.put<{ preferences: Preferences }>('/api/preferences', changes));
    if (result && this.state) this.state.preferences = result.preferences;
    return result?.preferences ?? null;
  }

  pause(turnId: string) {
    return this.act(() => api.post(`/api/turns/${encodeURIComponent(turnId)}/pause`));
  }

  regenerate(turnId: string) {
    return this.act(() => api.post(`/api/turns/${encodeURIComponent(turnId)}/resume`, { request_id: newId() }));
  }
}

export const app = new AppStore();

// Studio's work can take minutes; a learner who turned on notifications hears when it ends or needs them.
studio.onNotice = async (kind, thread) => {
  const course = studio.scope === 'course' ? app.state?.course.title : undefined;
  // A chat begun moments ago is named only once the list is read again.
  await studio.refreshThreads();
  const chat = studio.label(thread);
  const body = kind === 'waiting' ? t('Studio needs your answer in “{chat}”.', { chat }) : t('Studio finished in “{chat}”.', { chat });
  notify(course ?? t('Throughline'), body, `studio-${thread}`, () => {
    if (studio.scope === 'course') app.showStudio({ thread });
  });
};
signIn.refused = () => (app.signedOut = true);
