// The course as the page reads it: views derived from the live copy (lib/live), bodies loaded on demand (section
// overviews, turn texts, check questions, streamed text), and the learner's actions.
//
// Conventions:
// - A view reads the copy and derives: `live.rows(table)` is reactive, so a getter or $derived over it updates when a
//   row changes. Rows are typed here (Section, Turn, Lesson, Step) by casting; columns are the schema's
//   (app/core/db/schema.sql). Index once with $derived (by section, by turn) rather than scanning per call.
// - Bodies (texts too large for the copy) live in `texts`, `checks` and `overviews`, filled by `openSection` and
//   `ensureText`; streamed deltas append to `texts` while a turn runs, and the stored text replaces them once its row
//   says it stopped.
// - An action is clicks first: mark `click:<action>`, write the optimistic rows with an `Edit`, await tick() and mark
//   `effect:<action>`, then POST. The answer's `seq` is the change that confirms it: once the copy holds it, the
//   server's rows have replaced the guesses and `edit.settle()` drops whatever guess is left. An error settles at once
//   (the copy is as before) and shows the message in the error toast.
import { tick } from 'svelte';
import { SvelteMap, SvelteSet } from 'svelte/reactivity';
import { api, ApiError, signIn } from './api';
import { live, Edit, type Row } from './live.svelte';
import { locale, t, type Language } from './i18n.svelte';
import type { Ref } from './reader.svelte';
import { reader } from './reader.svelte';
import { scrollStage } from './stage';
import type { Library, Settings, UpdateCheck, UpdateInstall, UpdateProgress } from './types';
import { host, type Offer } from './host.svelte';
import { mine, pref } from './storage';

export type TurnStatus = 'running' | 'completed' | 'paused' | 'interrupted' | 'failed';
export type Section = {
  id: string;
  position: number;
  chapter_id: string | null;
  route_position: number | null;
  title: string;
  core_question: string | null;
  objective: string | null;
  goal: string | null;
  prerequisites: string[] | null;
};
export type Chapter = { id: string; position: number; title: string; summary: string | null; section_ids: string[] };
export type Turn = {
  id: string;
  channel: string;
  status: TurnStatus;
  section_id: string;
  chapter_id: string | null;
  title: string | null;
  attempt: number;
  sequence: number;
  error: string | null;
  started_at: number;
  revealed_at: number | null;
};
export type CheckChoice = number | 'unsure';
export type CheckAnswer = { choice: CheckChoice; unsure?: boolean; correct?: boolean; answered_at?: number };
export type Step = {
  lesson_id: string;
  position: number;
  title: string;
  added: number | null;
  request_id: string | null;
  turn_id: string | null;
  replied: number | null;
  has_check: number;
  answer: CheckAnswer | null;
  answered_at: number | null;
};
export type Lesson = {
  id: string;
  section_id: string;
  request: string | null;
  outline: string[] | null;
  prepared: string | null;
  replaced_by: string | null;
  replaced_at: number | null;
  created_at: number;
  steps: Step[];
};
export type Position = { concept_id?: string; goal?: string; next_step?: string; progress?: string };
export type CheckQuestion = { idea?: string; question: string; options: { text: string; explanation: string }[]; correct: number };
export type Overview = { core_problem: string; steps: string[]; prior: string; next: string; target_ability: string; origin: 'teacher' | 'route_summary' };
export type LessonKind = 'pass' | 'new';
export type ChapterBuild = {
  chapter_id: string;
  status: 'queued' | 'building' | 'failed' | 'interrupted' | 'done';
  trigger: 'learner' | 'auto';
  attempt: number;
  /** Not in the live copy yet (it is in the row's `data`): a failed build's message. */
  error?: string;
  discarded?: number | null;
};
/** A request handed to Studio (issue #229), and what Studio made for it once it says so. */
export type Handoff = {
  id: string;
  place: { kind: 'drill' | 'review' | 'chapter' | 'source' | 'section' | 'intro'; [key: string]: string };
  label: string;
  request: string;
  thread_id: string;
  created_at: number;
  result?: { kind: 'session' | 'sheet' | 'exercises'; id?: string; title?: string; concept_id?: string; task_ids?: string[]; at: number } | null;
};
export type CourseChange = { id: string; section_id: string | null; request: string; status: string; created_at: number | null; updated_at: number | null };
type SectionBody = { section_id: string; turns: Record<string, string>; refs?: Record<string, Ref[]>; checks: Record<string, CheckQuestion>; overview: Overview; tasks?: unknown[]; questions?: unknown[]; key_points?: unknown };
/** Lane A's views take a section's learning bodies (exercises, side questions, key points) as it opens (lib/learning). */
export const sectionHooks: { body: ((id: string, body: SectionBody) => void)[]; clear: (() => void)[] } = { body: [], clear: [] };
type TurnBody = { id: string; text: string; source_refs?: Ref[]; unstored: { attempt: number; sequence: number; text: string }[] };

const now = () => Date.now() / 1000;
/** Resolves after the next frame is painted: a body that arrives at once (typesetting its lessons takes a while) is
 * drawn after the copy's skeleton, not before it. */
export const afterPaint = () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve, 0))));

/** Typesetting a lesson (Markdown, KaTeX) takes several milliseconds per step, so a section's lessons take turns, one
 * per frame, after the first paint: the frames right after a click stay free for what the click changed. */
let typesetQueue = Promise.resolve();
export function typesetTurn(): Promise<void> {
  const mine = typesetQueue.then(afterPaint);
  typesetQueue = mine;
  return mine;
}
const byKey = <T>(rows: Iterable<Row>) => [...rows] as unknown as T[];

/** Each course owns its language; the last one used also labels the library before a course opens. */
export function rememberLanguage(language?: Language): Language | null {
  try {
    if (language) pref.set('language', language);
    const stored = pref.get('language');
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

/** The version an update installed, kept across the reload that shows it, and read once. */
function takeUpdated(): string | null {
  try {
    const version = mine.get('updated-to', 'session');
    mine.set('updated-to', null, 'session');
    return version;
  } catch {
    return null;
  }
}

const UPDATE_STEPS = { starting: [3, 22, 20], installing: [25, 92, 50], restarting: [95, 98, 5], done: [100, 100, 1] } as const;
const UPDATE_WAIT = 22 * 60_000;
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function request<T>(method: 'GET' | 'POST' | 'PUT', path: string, body?: unknown): Promise<T> {
  if (method === 'GET') return api.get<T>(path);
  if (method === 'PUT') return api.put<T>(path, body);
  return api.post<T>(path, body);
}

class Course {
  /** The courses this learner has, from GET /api/session. */
  courses = $state<{ key: string; title: string }[]>([]);
  /** The host wants its key from this browser: the page says how to open Throughline instead of anything else. */
  signedOut = $state(false);
  /** The learner quit Throughline from Settings: the page says so instead of reconnecting. */
  quit = $state(false);
  /** The course library (GET /api/library). */
  library = $state<Library | null>(null);
  libraryOpen = $state(false);
  libraryView = $state<'list' | 'new'>('list');
  libraryError = $state<string | null>(null);
  /** Teacher settings belong to the learner, so they are available before a course is open. */
  settings = $state<Settings | null>(null);
  settingsOpen = $state(false);
  settingsPane = $state<string | null>(null);
  helpOpen = $state(false);
  searchOpen = $state(false);
  welcomeAgain = $state(false);
  /** The latest update check; stays null when GitHub cannot be reached, so a failed launch check shows nothing. */
  update = $state<UpdateCheck | null>(null);
  /** This tab follows the host's update and keeps any failure until the next attempt. */
  updating = $state<UpdateProgress | null>(null);
  /** The version the update this tab waited for installed, shown once in About after the reload. */
  updated = $state<string | null>(takeUpdated());
  #settingsWrites = 0;

  /** The section the reading column shows; null shows the current one. */
  viewing = $state<string | null>(null);
  /** Chapter whose page replaces the section in the reading column. */
  viewingChapter = $state<string | null>(null);
  /** The course's Studio place replaces the reading column (ADR 0017). */
  courseOpen = $state(false);
  error = $state<string | null>(null);
  openError = $state<string | null>(null);

  /** Bodies: lesson texts by turn, check questions by "lessonId/position", overviews by section. */
  texts = new SvelteMap<string, string>();
  checks = new SvelteMap<string, CheckQuestion>();
  overviews = new SvelteMap<string, Overview>();
  /** Each lesson turn's cited source locations, which its citations open (lib/reader). */
  refs = new SvelteMap<string, Ref[]>();
  /** Where each tracked turn's text has reached: its attempt and the last delta's sequence. */
  #reached = new Map<string, { attempt: number; sequence: number }>();
  #loadingSections = new Map<string, Promise<void>>();
  #loadingTurns = new Set<string>();
  /** Deltas for a turn whose text is still loading, applied once it has. */
  #held = new Map<string, { attempt: number; sequence: number; text: string }[]>();

  // ---- route and layout (the page's own state) ----
  routeFolded = $state(storedFold());
  stageNarrow = $state(false);
  phone = $state(false);
  routeOpen = $state(false);
  #chapterToggles = $state<{ at: string | null; open: Record<string, boolean> }>({ at: null, open: {} });

  constructor() {
    signIn.refused = () => {
      this.signedOut = true;
    };
    live.onDelta((delta) => this.#delta(delta));
    live.onRow((table, row, before) => this.#changed(table, row, before));
  }

  // ---- opening, library, settings, updates ----

  get libraryCourse() {
    return this.library?.courses.find((c) => c.path === this.library?.active) ?? null;
  }

  #clearCourse() {
    this.viewing = null;
    this.viewingChapter = null;
    this.courseOpen = false;
    this.searchOpen = false;
    this.openError = null;
    this.texts.clear();
    this.checks.clear();
    this.overviews.clear();
    this.refs.clear();
    this.#reached.clear();
    this.#loadingSections.clear();
    this.#loadingTurns.clear();
    this.#held.clear();
    this.#chapterToggles = { at: null, open: {} };
    for (const hook of sectionHooks.clear) hook();
    reader.panelOpen = false;
    reader.source = null;
    reader.sourcePage = null;
    reader.sourceList = false;
  }

  /** Opens a course: the one a host names (`key`), else the one the address names, else the library's active course. */
  async open(key?: string) {
    this.openError = null;
    const wanted = key ?? new URLSearchParams(location.search).get('course');
    if (wanted || !host.offer.library) {
      try {
        const session = await api.get<{ courses: { key: string; title: string }[]; offer: Offer }>(
          '/api/session' + (key ? '?course=' + encodeURIComponent(key) : ''),
        );
        this.courses = session.courses;
        host.offer = { ...host.offer, ...session.offer };
        const found = key ?? session.courses.find((c) => c.key === wanted)?.key ?? session.courses[0]?.key;
        if (!found) throw new ApiError('No course to open');
        await live.open(found);
        this.#startAt();
        if (host.offer.library) {
          void this.loadLibrary(true);
          void this.loadSettings(true);
        }
      } catch (e) {
        if (!this.signedOut) this.openError = (e as Error).message;
      }
      return;
    }
    let lib: Library;
    try {
      lib = await api.get<Library>('/api/library');
    } catch (e) {
      if (this.signedOut) return;
      if (e instanceof ApiError && e.status === 404) {
        // Server without local library routes (pure CourseServer).
        try {
          const session = await api.get<{ courses: { key: string; title: string }[]; offer: Offer }>('/api/session');
          this.courses = session.courses;
          host.offer = { ...host.offer, ...session.offer };
          const found = session.courses[0]?.key;
          if (!found) throw new ApiError('No course to open');
          await live.open(found);
          this.#startAt();
        } catch (err) {
          if (!this.signedOut) this.openError = (err as Error).message;
        }
        return;
      }
      // /api/library failed (e.g. 500): show the library load-error state with Try again.
      this.libraryOpen = true;
      this.libraryError = (e as Error).message;
      locale.language = rememberLanguage() ?? locale.language;
      return;
    }
    this.library = lib;
    this.libraryError = null;
    this.courses = lib.courses.filter((c) => c.key).map((c) => ({ key: c.key!, title: c.title ?? c.name }));
    try {
      if (lib.active) {
        const active = lib.courses.find((c) => c.path === lib.active);
        const activeKey = active?.key;
        if (activeKey) {
          this.libraryOpen = false;
          await live.open(activeKey);
          this.#startAt();
          void this.loadSettings(true);
          return;
        }
      }
      if (lib.root !== null) {
        this.libraryOpen = true;
        locale.language = rememberLanguage() ?? locale.language;
        void this.loadSettings(true);
        return;
      }
      // Single-course server without a library root: fall back to /api/session.
      const session = await api.get<{ courses: { key: string; title: string }[]; offer: Offer }>('/api/session');
      this.courses = session.courses;
      host.offer = { ...host.offer, ...session.offer };
      const found = session.courses[0]?.key;
      if (!found) {
        this.libraryOpen = true;
        return;
      }
      await live.open(found);
      this.#startAt();
      void this.loadSettings(true);
    } catch (e) {
      if (!this.signedOut) this.openError = (e as Error).message;
    }
  }

  /** While a course is open the library only feeds its Codex links and course switcher, so a failure stays quiet. */
  async loadLibrary(quiet = false) {
    try {
      const lib = await api.get<Library>('/api/library');
      this.library = lib;
      this.libraryError = null;
      this.courses = lib.courses.filter((c) => c.key).map((c) => ({ key: c.key!, title: c.title ?? c.name }));
    } catch (e) {
      if (quiet || this.signedOut) return;
      if (this.library) this.error = (e as Error).message;
      else this.libraryError = (e as Error).message;
    }
  }

  async loadSettings(quiet = false) {
    const written = this.#settingsWrites;
    try {
      const settings = await api.get<Settings>('/api/settings');
      if (written === this.#settingsWrites) this.settings = settings;
    } catch (e) {
      if (!quiet && !this.signedOut) this.error = (e as Error).message;
    }
  }

  async saveSettings(values: Pick<Settings, 'model' | 'small_model' | 'effort' | 'small_effort' | 'service_tier'>) {
    this.#settingsWrites++;
    try {
      this.settings = await api.put<Settings>('/api/settings', values);
      return this.settings;
    } catch (e) {
      this.error = (e as Error).message;
      return null;
    }
  }

  async setLanguage(language: Language) {
    locale.language = language;
    rememberLanguage(language);
    if (!live.loaded) return;
    const edit = new Edit(live);
    const current = this.setting<Record<string, unknown>>('preferences') ?? {};
    edit.put('course_settings', { key: 'preferences', value: { ...current, language } });
    await this.#act('/preferences', { language }, edit, 'PUT');
  }

  /** The library's list of courses is on screen, rather than New course or a course. */
  get listShown() {
    return this.libraryOpen && this.libraryView === 'list';
  }

  showLibrary() {
    // A host whose people have no library (host.offer.library false) never shows it.
    if (!host.offer.library) return;
    this.libraryOpen = true;
    this.libraryView = 'list';
    void this.loadLibrary();
  }

  /** Closes the open course in-place (used after deleting the active course from the library). */
  closeCourse() {
    live.reset();
    this.#clearCourse();
    this.libraryOpen = true;
  }

  /** Opens a course via POST /api/library/open (polling conversion progress while it runs), then loads its live copy. */
  async openCourse(name: string): Promise<boolean> {
    this.error = null;
    const poller = setInterval(() => void this.loadLibrary(true), 400);
    let opened: { active: string; key: string };
    try {
      opened = await api.post<{ active: string; key: string }>('/api/library/open', { name });
    } catch (e) {
      this.error = (e as Error).message;
      void this.loadLibrary(true);
      return false;
    } finally {
      clearInterval(poller);
    }
    const previousActive = this.library?.active ?? null;
    try {
      this.#clearCourse();
      if (new URLSearchParams(location.search).has('course')) {
        const url = new URL(location.href);
        url.searchParams.delete('course');
        history.replaceState(history.state, '', url.pathname + url.search + url.hash);
      }
      if (this.library) this.library = { ...this.library, active: opened.active };
      await live.open(opened.key);
      this.libraryOpen = false;
      void this.loadLibrary(true);
      void this.loadSettings(true);
      return true;
    } catch (e) {
      if (this.library) this.library = { ...this.library, active: previousActive };
      this.error = (e as Error).message;
      return false;
    }
  }

  retryLoad() {
    if (this.libraryOpen) {
      this.libraryError = null;
      void this.loadLibrary();
    } else {
      this.openError = null;
      void this.open();
    }
  }

  /** A request for one course's Studio, from the library: handed over at once when that course is open, or after
   * opening it, where it waits in session storage until the course has loaded. */
  askCourseStudio(name: string, prompt: string, thread: string | null = null) {
    try {
      mine.set('studio-handoff', JSON.stringify({ course: name, prompt, thread }), 'session');
    } catch {
      // Without session storage the course still opens; the request is not filled in.
    }
    if (this.libraryCourse?.name === name && live.loaded) {
      this.libraryOpen = false;
      return true;
    }
    void this.openCourse(name);
    return false;
  }

  /** The request (or the chat, for a course a library chat made) stashed for this course, taken once. */
  takeStudioHandoff(): { prompt: string; thread: string | null } | null {
    try {
      const stashed = JSON.parse(mine.get('studio-handoff', 'session') ?? 'null') as
        | { course: string; prompt: string; thread?: string | null }
        | null;
      if (!stashed || stashed.course !== this.libraryCourse?.name) return null;
      mine.set('studio-handoff', null, 'session');
      return { prompt: stashed.prompt, thread: stashed.thread ?? null };
    } catch {
      return null;
    }
  }

  /** Asks the host whether a newer Throughline is out; `fresh` skips the version the host found earlier. */
  async checkForUpdate(fresh = false) {
    this.update = await api.get<UpdateCheck>(fresh ? '/api/update?fresh=1' : '/api/update');
    return this.update;
  }

  /** Starts Throughline again (Settings → About): the host relaunches itself on the same port, and the page reloads once
   * the new one answers. For when something seems stuck, such as a Codex updated underneath it. */
  async restart() {
    const { pid } = await api.get<{ pid: number }>('/api/health');
    await api.post('/api/restart', {});
    const began = Date.now();
    while (Date.now() - began < 60_000) {
      await pause(500);
      const health = await api.get<{ pid: number }>('/api/health').catch(() => null);
      if (health && health.pid !== pid) return location.reload();
    }
    throw new Error(t('Throughline did not start again. Open it from the launcher.'));
  }

  /** Stops Throughline (Settings → About): Codex and the host end, and this page says how to open it again. */
  async quitApp() {
    await api.post('/api/shutdown', {});
    this.settingsOpen = false;
    this.quit = true;
  }

  /** Ask the local host to install the latest version and restart (ADR 0032). */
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
    if (update?.state === 'failed') this.updating = { to: update.to, step: 'starting', progress: 0, failed: update.message || t('Update failed') };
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
    for (let tickCount = 0; ; tickCount++) {
      await pause(1000);
      const health = await api.get<{ pid: number }>('/api/health').catch(() => null);
      if (!health) move('installing');
      else if (health.pid !== pid || step !== 'starting') {
        move('restarting');
        const about = await api.get<{ version: string }>('/api/about').catch(() => null);
        if (about && about.version !== update.from) {
          move('done');
          show();
          try {
            mine.set('updated-to', about.version, 'session');
          } catch {
            // Only the confirmation in About is lost.
          }
          await pause(400);
          location.reload();
          return;
        }
      }
      if (health && tickCount % 2 === 1) {
        const state = await api.get<{ update: UpdateInstall | null }>('/api/update/install').catch(() => null);
        if (state?.update?.state === 'failed') return show(state.update.message || t('Update failed'));
      }
      if (Date.now() - began > UPDATE_WAIT) {
        return show(
          health
            ? t('The update did not finish; see {log}', { log: update.log })
            : t('Throughline did not come back after the update. Open it from the launcher; the log is at {log}', { log: update.log }),
        );
      }
      show();
    }
  }

  #api(path: string) {
    return `/api/courses/${encodeURIComponent(live.key ?? '')}${path}`;
  }

  /** Opens where a host's link points, once the copy is here (host.startAt). */
  #startAt() {
    if (!host.startAt) return;
    const latest = [...this.#turns.values()]
      .filter((t) => t.channel === 'mainline' && t.status === 'completed' && !t.chapter_id && t.section_id)
      .sort((a, b) => b.started_at - a.started_at)[0];
    const titles = Object.fromEntries(this.route.map((id) => [id, this.section(id)?.title ?? '']));
    const target = host.startAt({ route: this.route, chapters: this.chapters.map((c) => c.id), titles, latestLesson: latest?.section_id ?? null });
    if (target?.studio) this.showCourse();
    else if (target?.chapter) this.viewChapter(target.chapter);
    else if (target?.section) this.view(target.section);
  }

  // ---- views over the copy ----

  setting<T>(key: string): T | undefined {
    return live.get('course_settings', key)?.value as T | undefined;
  }

  get id(): string {
    return this.setting<{ id?: string }>('metadata')?.id ?? live.key ?? '';
  }

  get title(): string {
    return this.setting<{ title?: string }>('metadata')?.title ?? '';
  }

  get position(): Position {
    return this.setting<Position>('position') ?? {};
  }

  /** The section being studied: the position, or the route's first section before any (today's store). */
  get currentId(): string | null {
    return this.position.concept_id ?? this.route[0] ?? null;
  }

  get viewingId(): string | null {
    return this.viewing ?? this.currentId;
  }

  #sections = $derived(new Map(byKey<Section>(live.rows('sections').values()).map((s) => [s.id, s])));
  /** Section ids in route order. */
  #route = $derived(
    byKey<Section>(live.rows('sections').values())
      .filter((s) => s.route_position !== null)
      .sort((a, b) => a.route_position! - b.route_position!)
      .map((s) => s.id),
  );
  #routeIndex = $derived(new Map(this.#route.map((id, i) => [id, i])));
  /** Chapters in order, each with its sections on the route in route order. */
  #chapters = $derived(
    byKey<Chapter>(live.rows('chapters').values())
      .sort((a, b) => a.position - b.position)
      .map((c) => ({
        ...c,
        section_ids: (c.section_ids ?? []).filter((id) => this.#routeIndex.has(id)).sort((a, b) => this.#routeIndex.get(a)! - this.#routeIndex.get(b)!),
      })),
  );
  #chapterOf = $derived(new Map(this.#chapters.flatMap((c) => c.section_ids.map((id) => [id, c] as const))));

  get route(): string[] {
    return this.#route;
  }

  get chapters(): Chapter[] {
    return this.#chapters;
  }

  section(id: string | null | undefined): Section | undefined {
    return id ? this.#sections.get(id) : undefined;
  }

  routeIndex(id: string | null | undefined): number {
    return id ? (this.#routeIndex.get(id) ?? -1) : -1;
  }

  chapterOf(id: string | null | undefined): Chapter | undefined {
    return id ? this.#chapterOf.get(id) : undefined;
  }

  /** A route saved without chapters is one chapter titled after the course (ADR 0006); it is not named as a chapter. */
  get wholeCourse(): boolean {
    return this.#chapters.length === 1 && this.#chapters[0].id === 'course';
  }

  chapterName(chapter: Chapter, index: number): string {
    return this.wholeCourse ? t('All sections') : t('Chapter {number}', { number: index + 1 }) + ' · ' + chapter.title;
  }

  /** The chapter of what the reading column shows: a chapter page, else the section in view. */
  get chapterInView(): string | null {
    return this.viewingChapter ?? this.chapterOf(this.viewingId)?.id ?? null;
  }

  /** The Studio place is in the reading column instead of a section or chapter. */
  get pageOpen() {
    return this.courseOpen;
  }

  /** As today: the chapter in view shows its sections, unless the learner opened or closed chapters since. */
  chapterOpen(chapterId: string) {
    const toggles = this.#chapterToggles.at === this.chapterInView ? this.#chapterToggles.open : {};
    const inView = this.#chapters.find((c) => c.id === this.chapterInView);
    return toggles[chapterId] ?? chapterId === (inView?.section_ids.length ? inView.id : this.chapterOf(this.currentId)?.id);
  }

  toggleChapter(chapterId: string) {
    const at = this.chapterInView;
    const open = this.#chapterToggles.at === at ? this.#chapterToggles.open : {};
    this.#chapterToggles = { at, open: { ...open, [chapterId]: !this.chapterOpen(chapterId) } };
  }

  get folded() {
    return !this.phone && (this.stageNarrow || this.routeFolded);
  }

  toggleRoute() {
    if (this.stageNarrow || this.phone) return;
    this.routeFolded = !this.routeFolded;
    try {
      pref.set('route-folded', this.routeFolded ? 'yes' : '');
    } catch {
      // The choice still applies for this visit.
    }
  }

  view(id: string) {
    const elsewhere = this.viewingChapter !== null || this.courseOpen;
    this.viewingChapter = null;
    this.courseOpen = false;
    this.viewing = id === this.currentId ? null : id;
    this.routeOpen = false;
    if (elsewhere) {
      this.#chapterToggles = { at: null, open: {} };
      scrollStage(0);
    }
  }

  viewChapter(chapterId: string) {
    this.viewingChapter = chapterId;
    this.courseOpen = false;
    this.routeOpen = false;
    this.#chapterToggles = { at: null, open: {} };
    scrollStage(0);
  }

  /** Opens the course's Studio place. */
  showCourse() {
    this.courseOpen = true;
    this.routeOpen = false;
    scrollStage(0);
  }

  /** Back to Learn, on whatever it showed. */
  showLearn() {
    this.courseOpen = false;
  }

  // ---- chapter builds, hand-offs and course changes ----

  #builds = $derived(byKey<ChapterBuild>(live.rows('chapter_builds').values()));

  buildOf(chapterId: string | null | undefined): ChapterBuild | undefined {
    return this.#builds.find((b) => b.chapter_id === chapterId);
  }

  /** The chapter the app is building or about to build; only one builds at a time. */
  get activeBuild(): ChapterBuild | undefined {
    return this.#builds.find((b) => b.status === 'queued' || b.status === 'building');
  }

  /** Whether any section of the chapter has a completed lesson. */
  chapterStudied(chapterId: string | null | undefined) {
    const ids = this.#chapters.find((c) => c.id === chapterId)?.section_ids ?? [];
    return ids.some((id) => this.lessons(id).some((t) => t.status === 'completed'));
  }

  buildChapter(chapterId: string) {
    return this.#act(`/chapters/${encodeURIComponent(chapterId)}/build`, {}, new Edit(live));
  }

  /** Skipping moves the position, landing on the next chapter unless the learner has gone elsewhere meanwhile. */
  async skipChapter(chapterId: string) {
    const before = [this.viewing, this.viewingChapter, this.courseOpen];
    const result = await this.#act(`/chapters/${encodeURIComponent(chapterId)}/skip`, { request_id: crypto.randomUUID() }, new Edit(live));
    if (result === null) return null;
    const after = [this.viewing, this.viewingChapter, this.courseOpen];
    if (after.some((value, i) => value !== before[i])) return result;
    this.viewing = this.viewingChapter = null;
    this.courseOpen = false;
    scrollStage(0);
    return result;
  }

  get handoffs(): Handoff[] {
    return byKey<Handoff>(live.rows('handoffs').values());
  }

  /** A hand-off sent to Studio (issue #229), once it has been. */
  handoff(id: string) {
    return live.get('handoffs', id) as Handoff | undefined;
  }

  /** The latest hand-off of this request from this place: a card without a fixed id finds what it sent after a reload. */
  handoffFor(place: Handoff['place'], request: string) {
    const key = JSON.stringify(place);
    return this.handoffs
      .filter((h) => h.request === request && JSON.stringify(h.place) === key)
      .sort((a, b) => (b.created_at ?? 0) - (a.created_at ?? 0))[0];
  }

  /** Records a hand-off Studio took, so the card that sent it can follow its chat, in the course it was sent from
   * (`key`), which may no longer be the open one. Throws when it could not. */
  async recordHandoff(value: Omit<Handoff, 'created_at'>, key: string | null) {
    const answer = await request<{ result: unknown; seq: number }>('POST', `/api/courses/${encodeURIComponent(key ?? '')}/handoffs`, value);
    if (key === live.key) await live.waitFor(answer.seq);
  }

  /** A course change the teacher suggested in this reply, while it waits for the learner. */
  changeBy(turnId: string): CourseChange | null {
    const change = live.get('course_changes', turnId) as CourseChange | undefined;
    return change && change.status === 'suggested' ? change : null;
  }

  /** The learner opened a suggested course change in Studio or dismissed it; either way it is no longer shown. */
  resolveChange(id: string, status: 'opened' | 'dismissed') {
    host.events.track?.('suggestion', { change: id, action: status });
    const edit = new Edit(live);
    edit.update('course_changes', live.get('course_changes', id), { status });
    return this.#act(`/course-changes/${encodeURIComponent(id)}`, { status }, edit, 'PUT');
  }

  // ---- turns and lessons ----

  #turns = $derived(new Map(byKey<Turn>(live.rows('turns').values()).map((t) => [t.id, t])));
  /** A section's own lessons: its mainline turns without a chapter, oldest first. */
  #sectionTurns = $derived.by(() => {
    const index = new Map<string, Turn[]>();
    for (const turn of this.#turns.values()) {
      if (turn.channel !== 'mainline' || turn.chapter_id) continue;
      const list = index.get(turn.section_id);
      if (list) list.push(turn);
      else index.set(turn.section_id, [turn]);
    }
    for (const list of index.values()) list.sort((a, b) => a.started_at - b.started_at);
    return index;
  });
  #steps = $derived.by(() => {
    const index = new Map<string, Step[]>();
    for (const step of byKey<Step>(live.rows('lesson_steps').values())) {
      const list = index.get(step.lesson_id);
      if (list) list.push(step);
      else index.set(step.lesson_id, [step]);
    }
    for (const list of index.values()) list.sort((a, b) => a.position - b.position);
    return index;
  });
  #lessons = $derived.by(() => {
    const index = new Map<string, Lesson[]>();
    for (const row of byKey<Omit<Lesson, 'steps'>>(live.rows('lessons').values())) {
      const lesson = { ...row, steps: this.#steps.get(row.id) ?? [] };
      const list = index.get(lesson.section_id);
      if (list) list.push(lesson);
      else index.set(lesson.section_id, [lesson]);
    }
    for (const list of index.values()) list.sort((a, b) => a.created_at - b.created_at);
    return index;
  });
  /** The stepped lesson each turn teaches a step of, with the step's number. */
  #stepOf = $derived.by(() => {
    const index = new Map<string, { lesson: Lesson; number: number }>();
    for (const list of this.#lessons.values())
      for (const lesson of list)
        lesson.steps.forEach((s, i) => {
          if (s.turn_id && !index.has(s.turn_id)) index.set(s.turn_id, { lesson, number: i + 1 });
        });
    return index;
  });
  #running = $derived([...this.#turns.values()].find((t) => t.channel === 'mainline' && t.status === 'running') ?? null);

  turn(id: string | null | undefined): Turn | undefined {
    return id ? this.#turns.get(id) : undefined;
  }

  lessons(sectionId: string | null): Turn[] {
    return (sectionId && this.#sectionTurns.get(sectionId)) || [];
  }

  steppedLessons(sectionId: string | null): Lesson[] {
    return (sectionId && this.#lessons.get(sectionId)) || [];
  }

  stepOf(turnId: string) {
    return this.#stepOf.get(turnId) ?? null;
  }

  get runningLesson(): Turn | null {
    return this.#running;
  }

  /** The section's stepped lesson that still has steps to teach, once its first step has started. */
  openLesson(sectionId: string | null) {
    return this.steppedLessons(sectionId).find((l) => !l.replaced_by && !!this.turn(l.steps[0]?.turn_id) && l.steps.some((s) => !s.turn_id));
  }

  /** The section's lesson whose first step is written but not shown yet: Start lesson reveals it. */
  unstartedLesson(sectionId: string | null) {
    return this.steppedLessons(sectionId).find((l) => !l.replaced_by && l.steps.length > 0 && !l.steps[0].turn_id);
  }

  /** The section's lesson as the learner knows it, so not one whose first step is still hidden. */
  currentLesson(sectionId: string | null) {
    return this.steppedLessons(sectionId).filter((l) => !l.replaced_by && !!l.steps[0]?.turn_id).at(-1) ?? null;
  }

  /** A step of a replaced lesson, or a single reply from before the current lesson began (ADR 0023). */
  replaced(turn: Turn) {
    const step = this.stepOf(turn.id);
    if (step) return !!step.lesson.replaced_by;
    const current = this.currentLesson(turn.section_id);
    return !!current && turn.started_at < current.created_at;
  }

  hasLesson(sectionId: string | null) {
    return this.lessons(sectionId).some((t) => t.status === 'completed' || t.status === 'running');
  }

  /** A completed reply without steps, or a stepped lesson taught to its last step. */
  studied(sectionId: string | null) {
    const done = this.lessons(sectionId).filter((t) => t.status === 'completed');
    if (done.some((t) => !this.stepOf(t.id))) return true;
    return this.steppedLessons(sectionId).some(
      (l) => l.steps.every((s) => s.turn_id) && this.turn(l.steps.at(-1)?.turn_id)?.status !== 'running' && l.steps.some((s) => done.some((t) => t.id === s.turn_id)),
    );
  }

  notStudied(sectionId: string | null | undefined) {
    const index = this.routeIndex(sectionId);
    return index >= 0 && index < this.routeIndex(this.currentId) && !this.hasLesson(sectionId ?? null);
  }

  /** Optimistic placeholder turns before the server confirms them, so moveStops does not warn on a click that already finished. */
  #optimistic = new SvelteSet<string>();

  /** What moving the position would stop: the lesson step being written in the current section, which the move pauses.
   * Said beside the move's button before it happens; null when nothing is being written. */
  get moveStops(): string | null {
    const turn = this.runningLesson;
    if (!turn || this.#optimistic.has(turn.id)) return null;
    return t("A lesson in {section} is still being written. Moving on stops it; you can regenerate it when you come back.", {
      section: this.section(turn.section_id)?.title ?? '',
    });
  }

  stepProgress(sectionId: string | null) {
    const lesson = this.openLesson(sectionId);
    return lesson ? { number: lesson.steps.filter((s) => s.turn_id).length, total: lesson.steps.length } : null;
  }

  check(lessonId: string, position: number): CheckQuestion | undefined {
    return this.checks.get(`${lessonId}/${position}`);
  }

  // ---- bodies ----

  /** Loads a section's bodies: its lesson texts, checks and overview. */
  /** Loads a section's bodies again, after a change they reflect (an exercise answered, a question asked). */
  reloadSection(id: string): Promise<void> {
    const loading = this.#loadingSections.get(id);
    return (loading ?? Promise.resolve()).then(() => this.openSection(id));
  }

  openSection(id: string): Promise<void> {
    const loading = this.#loadingSections.get(id);
    if (loading) return loading;
    const done = Promise.all([request<SectionBody>('GET', this.#api(`/sections/${encodeURIComponent(id)}`)), afterPaint()])
      .then(([body]) => {
        this.overviews.set(id, body.overview);
        for (const hook of sectionHooks.body) hook(id, body);
        for (const [turnId, refs] of Object.entries(body.refs ?? {})) this.refs.set(turnId, refs);
        for (const [key, check] of Object.entries(body.checks)) this.checks.set(key, check);
        for (const [turnId, text] of Object.entries(body.turns)) {
          const turn = this.turn(turnId);
          // A turn still streaming keeps the deltas it has; its stored text is behind them.
          if (turn?.status === 'running' && this.texts.has(turnId)) continue;
          this.texts.set(turnId, text);
          if (turn) this.#reached.set(turnId, { attempt: turn.attempt, sequence: turn.sequence });
          this.#release(turnId);
        }
        // A step revealed since the bodies were read is not in them, and was not fetched while they loaded.
        this.#loadingSections.delete(id);
        for (const turn of this.lessons(id)) this.ensureText(turn.id);
      })
      .catch((e) => {
        this.error = (e as Error).message;
      })
      .finally(() => {
        if (this.#loadingSections.get(id) === done) this.#loadingSections.delete(id);
      });
    this.#loadingSections.set(id, done);
    return done;
  }

  sectionLoading(id: string | null) {
    return !!id && this.#loadingSections.has(id);
  }

  /** Makes sure a lesson turn's text is here, fetching it when the section's bodies did not bring it. */
  ensureText(turnId: string) {
    const turn = this.turn(turnId);
    if (!turn || this.texts.has(turnId) || this.#loadingTurns.has(turnId) || this.#loadingSections.has(turn.section_id)) return;
    void this.#fetchTurn(turnId);
  }

  async #fetchTurn(turnId: string) {
    this.#loadingTurns.add(turnId);
    try {
      const body = await request<TurnBody>('GET', this.#api(`/turns/${encodeURIComponent(turnId)}`));
      const turn = this.turn(turnId);
      const attempt = turn?.attempt ?? 1;
      const unstored = body.unstored.filter((d) => d.attempt === attempt).sort((a, b) => a.sequence - b.sequence);
      this.texts.set(turnId, body.text + unstored.map((d) => d.text).join(''));
      if (body.source_refs) this.refs.set(turnId, body.source_refs);
      this.#reached.set(turnId, { attempt, sequence: unstored.at(-1)?.sequence ?? turn?.sequence ?? 0 });
      this.#release(turnId);
    } catch (e) {
      this.error = (e as Error).message;
    } finally {
      this.#loadingTurns.delete(turnId);
    }
  }

  /** Streamed text: appended when it is the next delta of the attempt the page follows. */
  #delta(delta: { turn: string; attempt: number; sequence: number; text: string }) {
    const reached = this.#reached.get(delta.turn);
    if (!reached || !this.texts.has(delta.turn)) {
      const held = this.#held.get(delta.turn) ?? [];
      if (held.length < 2000) held.push(delta);
      this.#held.set(delta.turn, held);
      // Text shown while a gap in it is filled is fetched again if that failed.
      if (!this.texts.has(delta.turn)) this.ensureText(delta.turn);
      else if (!this.#loadingTurns.has(delta.turn)) void this.#fetchTurn(delta.turn);
      return;
    }
    if (delta.attempt !== reached.attempt || delta.sequence <= reached.sequence) return;
    if (delta.sequence === reached.sequence + 1) {
      this.texts.set(delta.turn, (this.texts.get(delta.turn) ?? '') + delta.text);
      reached.sequence = delta.sequence;
    } else {
      // A gap: some deltas never arrived. The stored text and unstored deltas fill it; the text so far stays on the page.
      this.#reached.delete(delta.turn);
      void this.#fetchTurn(delta.turn);
    }
  }

  #release(turnId: string) {
    const held = this.#held.get(turnId);
    this.#held.delete(turnId);
    for (const delta of (held ?? []).sort((a, b) => a.sequence - b.sequence)) this.#delta({ turn: turnId, ...delta });
  }

  /** Server rows: a turn that stopped gets its stored text; a step whose check is new gets its section's checks. */
  #changed(table: string, row: Row | null, before: Row | undefined) {
    if (!row) return;
    if (table === 'turns') {
      const turn = row as unknown as Turn;
      if (!this.texts.has(turn.id) && !this.#reached.has(turn.id)) return;
      const reached = this.#reached.get(turn.id);
      const stopped = turn.status !== 'running' && (before as Turn | undefined)?.status !== turn.status;
      const missed = turn.status === 'running' && reached && (turn.attempt !== reached.attempt || turn.sequence > reached.sequence);
      if (stopped || missed) void this.#fetchTurn(turn.id);
    } else if (table === 'lesson_steps') {
      const step = row as unknown as Step;
      // The request revealed a step written earlier, whose turn takes the placeholder's place.
      if (step.request_id && step.turn_id !== step.request_id && this.#optimistic.delete(step.request_id)) live.rows('turns').delete(JSON.stringify([step.request_id]));
      if (!step.has_check || this.checks.has(`${step.lesson_id}/${step.position}`)) return;
      const lesson = live.get('lessons', step.lesson_id) as Lesson | undefined;
      // A load already under way may have been answered before the check was stored.
      if (lesson) void this.reloadSection(lesson.section_id);
    }
  }

  // ---- actions ----

  /** Sends an action; the optimistic `edit` is confirmed by the change the answer names, or undone on an error. */
  async #act<T>(path: string, body: unknown, edit: Edit, method: 'POST' | 'PUT' = 'POST'): Promise<T | null> {
    try {
      const answer = await request<{ result: T; seq: number }>(method, this.#api(path), body);
      await live.waitFor(answer.seq);
      edit.settle();
      return answer.result;
    } catch (e) {
      edit.settle();
      this.error = (e as Error).message;
      return null;
    }
  }

  /** Opens a section in the reading column: drawn at once from the copy while its bodies load. */
  async openFromRoute(id: string) {
    performance.mark('click:open-section');
    this.view(id);
    void this.openSection(id);
    await tick();
    performance.mark('effect:open-section');
  }

  /** Study from here: the position mark moves at once. */
  async enter(sectionId: string) {
    performance.mark('click:enter-section');
    const edit = new Edit(live);
    const section = this.section(sectionId);
    const chinese = locale.language === 'zh-CN';
    edit.put('course_settings', {
      key: 'position',
      value: {
        concept_id: sectionId,
        goal: section?.objective || section?.goal || (chinese ? '理解' : 'Understand ') + (section?.title ?? ''),
        next_step: chinese ? '开始本小节讲解' : 'Begin teaching this section',
        progress: '',
      },
    });
    this.viewing = null;
    await tick();
    performance.mark('effect:enter-section');
    const result = await this.#act('/sections/' + encodeURIComponent(sectionId) + '/enter', { request_id: crypto.randomUUID() }, edit);
    // Undone: the learner is back to previewing the section.
    if (result === null && this.currentId !== sectionId) this.viewing = sectionId;
    return result;
  }

  /** Starts a lesson at the position: the first lesson of a section is stepped, a New lesson replaces the one there,
   * another pass is one more reply. The running step shows at once. A lesson whose first step is already written takes a
   * plain Start (ADR 0009, ADR 0020), so its placeholder stands on that step, as Continue's does. */
  async startLesson(prompt: string, kind?: LessonKind) {
    performance.mark('click:start-lesson');
    const sectionId = this.currentId;
    if (!sectionId) return null;
    const id = crypto.randomUUID();
    const edit = new Edit(live);
    const section = this.section(sectionId);
    const stepped = !this.hasLesson(sectionId) || kind === 'new';
    const at = now();
    const waiting = this.hasLesson(sectionId) || prompt.trim() ? undefined : this.unstartedLesson(sectionId);
    if (waiting) edit.update('lesson_steps', live.get('lesson_steps', waiting.id, 0), { turn_id: id, request_id: id });
    else if (stepped) {
      if (kind === 'new')
        for (const lesson of this.steppedLessons(sectionId))
          if (!lesson.replaced_by) edit.update('lessons', live.get('lessons', lesson.id), { replaced_by: id, replaced_at: at });
      edit.put('lessons', { id, section_id: sectionId, request: prompt, outline: null, prepared: null, replaced_by: null, replaced_at: null, created_at: at });
      edit.put('lesson_steps', { lesson_id: id, position: 0, title: section?.title ?? '', added: 0, request_id: null, turn_id: id, replied: null, has_check: 0, answer: null, answered_at: null });
    }
    this.#placeholder(edit, id, sectionId, at);
    await tick();
    performance.mark('effect:start-lesson');
    try {
      return await this.#act('/lessons', { id, prompt, ...(kind === 'new' ? { kind } : {}) }, edit);
    } finally {
      this.#optimistic.delete(id);
    }
  }

  /** Continue: the next step's placeholder shows at once. A step written ahead takes its place when its rows arrive. */
  async continueLesson(lessonId: string) {
    performance.mark('click:continue-lesson');
    const lesson = live.get('lessons', lessonId) as Lesson | undefined;
    const next = (this.#steps.get(lessonId) ?? []).find((s) => !s.turn_id);
    if (!lesson || !next) return null;
    const id = crypto.randomUUID();
    const edit = new Edit(live);
    edit.update('lesson_steps', live.get('lesson_steps', lessonId, next.position), { turn_id: id, request_id: id });
    this.#placeholder(edit, id, lesson.section_id, now());
    await tick();
    performance.mark('effect:continue-lesson');
    try {
      return await this.#act(`/lessons/${encodeURIComponent(lessonId)}/steps`, { id }, edit);
    } finally {
      this.#optimistic.delete(id);
    }
  }

  /** A running turn with no text yet, as the server writes one when it starts. */
  #placeholder(edit: Edit, id: string, sectionId: string, at: number) {
    this.#optimistic.add(id);
    edit.put('turns', {
      id, channel: 'mainline', status: 'running', section_id: sectionId, chapter_id: null, title: this.section(sectionId)?.title ?? null,
      language: locale.language, attempt: 1, sequence: 0, text_bytes: 0, error: null, record_user: 1, started_at: at, revealed_at: null,
    });
    this.texts.set(id, '');
    this.#reached.set(id, { attempt: 1, sequence: 0 });
  }

  /** Answering a check shows its explanation at once. */
  async answerCheck(lessonId: string, turnId: string, choice: CheckChoice) {
    performance.mark('click:answer-check');
    const step = (this.#steps.get(lessonId) ?? []).find((s) => s.turn_id === turnId);
    if (!step) return null;
    const question = this.check(lessonId, step.position);
    const edit = new Edit(live);
    const at = now();
    edit.update('lesson_steps', live.get('lesson_steps', lessonId, step.position), {
      answer: { choice, unsure: choice === 'unsure', correct: choice === question?.correct, answered_at: at },
      answered_at: at,
    });
    await tick();
    performance.mark('effect:answer-check');
    return this.#act(`/lessons/${encodeURIComponent(lessonId)}/steps/${encodeURIComponent(turnId)}/check`, { choice }, edit);
  }

  async pause(turnId: string) {
    const edit = new Edit(live);
    edit.update('turns', live.get('turns', turnId), { status: 'paused' });
    return this.#act(`/turns/${encodeURIComponent(turnId)}/pause`, {}, edit);
  }
}

function storedFold() {
  try {
    return pref.get('route-folded') === 'yes';
  } catch {
    return false;
  }
}

export const course = new Course();

/** The interface language follows the course's preference. */
export function courseLanguage(): Language {
  return course.setting<{ language?: string }>('preferences')?.language === 'zh-CN' ? 'zh-CN' : 'en';
}
