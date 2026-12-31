import { api, ApiError, scoped } from './api';
import { site } from './base';
import type { ChipRange, SentText } from './editor';
import { t } from './i18n.svelte';
import { live } from './live.svelte';
import type { Ref } from './reader.svelte';

/** A model Codex offers (GET /api/models), as Studio's model menu reads it. */
export type CodexModel = { id: string; name: string; description: string; default: boolean; efforts: string[] };

/**
 * Studio (ADR 0016): course work as a Codex chat. The host forwards the App Server's notifications for the threads it
 * has open on Studio's own event stream (`/api/studio/events`, opened on the first load and kept open); this keeps the
 * open thread's turns as Codex sends them and applies those notifications, then reads the thread again when a turn
 * ends, so a dropped event never leaves the transcript out of step. Every scoped endpoint names its scope by query:
 * `?course=<key>` for the open course, `?scope=library` for the library page.
 *
 * The shapes follow the App Server protocol of the Codex Studio is tested against (`codex app-server generate-ts`);
 * only the fields the interface reads are typed.
 */

export type StudioUserInput =
  | { type: 'text'; text: string; text_elements?: { byteRange: { start: number; end: number }; placeholder: string | null }[] }
  | { type: 'localImage'; path: string }
  | { type: 'image'; url?: string }
  | { type: 'skill'; name: string; path: string }
  | { type: 'mention'; name: string; path: string };

export type CommandAction =
  | { type: 'read'; command: string; name: string; path: string }
  | { type: 'listFiles'; command: string; path: string | null }
  | { type: 'search'; command: string; query: string | null; path: string | null }
  | { type: 'unknown'; command: string };

export type StudioItem =
  | { type: 'userMessage'; id: string; content: StudioUserInput[] }
  | { type: 'agentMessage'; id: string; text: string; phase: 'commentary' | 'partial_answer' | 'final_answer' | null; questions?: AsyncQuestion[] | null }
  | { type: 'reasoning'; id: string; summary: string[] }
  | { type: 'plan'; id: string; text: string }
  | { type: 'commandExecution'; id: string; command: string; status: string; commandActions: CommandAction[]; aggregatedOutput: string | null; exitCode: number | null }
  | { type: 'fileChange'; id: string; status: string; changes: { path: string; kind: { type: 'add' | 'delete' | 'update' }; diff: string }[] }
  | { type: 'mcpToolCall'; id: string; server: string; tool: string; status: string; error: { message: string } | null }
  | { type: 'webSearch'; id: string; query?: string }
  | { type: 'imageView'; id: string; path: string }
  | { type: 'contextCompaction'; id: string }
  | { type: string; id: string };

/** A question Codex asks in its message rather than by waiting on the learner (Codex's async user input). */
export type AsyncQuestion = { title: string; options: string[] | null };
/** An answer to one, sent back as Codex's own app sends it: in a user message, by the question's id. */
export type QuestionReply = { questionItemId: string; question: string; answer: string };

const REPLY_OPEN = '<send_user_message_question_reply>';
const REPLY_CLOSE = '</send_user_message_question_reply>';
/** The id Codex's app gives a message's question: the message and the question's place in it. */
export const questionId = (itemId: string, index: number) => JSON.stringify(['request_user_input_async', itemId, index]);
export const replyText = (replies: QuestionReply[]) => `${REPLY_OPEN}\n${JSON.stringify(replies)}\n${REPLY_CLOSE}`;
/** The answers a user message carries, if it is a reply to Codex's questions. */
export function parseReply(text: string): QuestionReply[] | null {
  const at = text.lastIndexOf(REPLY_OPEN);
  const end = text.lastIndexOf(REPLY_CLOSE);
  if (at < 0 || end < at) return null;
  try {
    const parsed = JSON.parse(text.slice(at + REPLY_OPEN.length, end));
    const list = (Array.isArray(parsed) ? parsed : [parsed]).filter(
      (r): r is QuestionReply => typeof r?.questionItemId === 'string' && typeof r?.answer === 'string',
    );
    return list.length ? list : null;
  } catch {
    return null;
  }
}

export type PlanStep = { step: string; status: 'pending' | 'inProgress' | 'completed' };
export type StudioTurn = {
  id: string;
  status: 'completed' | 'interrupted' | 'failed' | 'inProgress';
  items: StudioItem[];
  error: { message: string } | null;
  plan?: PlanStep[];
  /** When Codex started and finished it (seconds) and how long it took, for "Worked for". */
  startedAt?: number | null;
  completedAt?: number | null;
  durationMs?: number | null;
};

/** How much of a command's output is kept, from its end, as Codex keeps it. */
export const OUTPUT_KEPT = 20000;
export const TRUNCATED = '[output truncated]\n';
/** The end of a command's output, marked when its start was cut. */
export const outputTail = (text: string) => (text.length > OUTPUT_KEPT ? TRUNCATED + text.slice(-OUTPUT_KEPT) : text);

/** A chat's first message as a label until its title arrives, as Codex shows one: plain text, skills left out, one
 * line of at most 60 characters. */
export function provisionalTitle(text: string) {
  const plain = text
    .replace(/(^|\s)\$[\w:.-]+/g, '$1')
    .replace(/[*_`#>]+/g, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
  return plain.length <= 60 ? plain : `${plain.slice(0, 59).trimEnd()}…`;
}

export type ApprovalMethod = 'item/commandExecution/requestApproval' | 'item/fileChange/requestApproval' | 'item/permissions/requestApproval';
export type UserInputQuestion = { id: string; header: string; question: string; isOther: boolean; isSecret: boolean; options: { label: string; description: string }[] | null };
export type StudioRequest =
  | { id: string; method: ApprovalMethod; params: { threadId: string; turnId: string; reason?: string | null; command?: string | null; cwd?: string | null; grantRoot?: string | null } }
  | { id: string; method: 'item/tool/requestUserInput'; params: { threadId: string; turnId: string; questions: UserInputQuestion[] } };

export type StudioThread = { id: string; name: string; preview: string; updated_at: number | null; running: boolean };
export type StudioSkill = { name: string; path: string; title: string; description: string };
export type StudioFile = { name: string; path: string; absolute: string };
export type StudioAccess = {
  full_access: boolean;
  saved: boolean;
  /** Windows without Codex's sandbox: Library access cannot run until it is set up. */
  sandbox_missing: boolean;
  setting_up: boolean;
  setup_error: string | null;
};
/** Studio's own model and effort; empty follows the teacher's (ADR 0016). */
export type StudioChoice = { model: string; effort: string };
export type StudioEvent = { method: string; params: Record<string, any> };

/** What a message sends besides its text: the spans its chips cover (code-point offsets) and what they name. */
export type StudioMessage = {
  text: string;
  elements: { start: number; end: number }[];
  skills: { name: string; path: string }[];
  mentions: { name: string; path: string }[];
  images: string[];
  /** The chips as the box holds them, for bringing the message back; the host is not sent them. */
  chips?: ChipRange[];
};

/** What the learner's message will look like once Codex has it (the host's `messageInput`). */
function said(message: StudioMessage, context: string | undefined, id: string): StudioItem {
  const points = [...message.text];
  const byte = (offset: number) => new TextEncoder().encode(points.slice(0, offset).join('')).length;
  const content: StudioUserInput[] = [];
  if (message.text.trim())
    content.push({ type: 'text', text: message.text, text_elements: message.elements.map((e) => ({ byteRange: { start: byte(e.start), end: byte(e.end) }, placeholder: null })) });
  if (context?.trim()) content.push({ type: 'text', text: CONTEXT + context.trim() });
  for (const mention of message.mentions) content.push({ type: 'mention', ...mention });
  for (const path of message.images) content.push({ type: 'localImage', path });
  return { type: 'userMessage', id, content };
}
/** A message Codex was told of while it works, until its own copy comes: it reads one when it finishes a step. */
const added = (item: StudioItem) => item.type === 'userMessage' && item.id.startsWith('outgoing-');

/** The skill course work runs on. Studio attaches it to each new chat itself, so its messages need not name it. */
const SKILL = 'throughline';

/** A request written for a Codex chat (`$throughline add …`) as Studio's box shows it: without the skill's name. */
export function studioRequest(prompt: string) {
  const request = prompt.replace(/^\s*\$throughline\s+/, '');
  return request === prompt ? prompt : request.charAt(0).toUpperCase() + request.slice(1);
}

/** Where a hand-off came from: a chapter, section or source location. The chip shows `label`; Codex gets `text`. */
export type StudioOrigin = { label: string; text: string };

/** How Codex marks a hand-off's context in a message (`CONTEXT` in server/studio.py). */
export const CONTEXT = 'Context from Throughline: ';

type History = {
  id: string;
  turns: StudioTurn[];
  active_turn: string | null;
  pending: StudioRequest[];
  /** For a chat begun on the library page, the courses there were then, as the host recorded them. */
  courses_before?: string[] | null;
};
type Activity = { running: string[]; waiting: StudioRequest[]; chats?: number };

/** Where Studio works: the open course, or the library page before a course is open (#109). */
export type StudioScope = 'course' | 'library';

/** What to tell the learner about a request to Studio that failed. */
export function studioProblem(error: unknown): string {
  if (error instanceof ApiError && error.code === 'studio_chat_held')
    return t('This chat is open in another Codex, such as the Codex app. Quit it there to carry on here, or start a new chat.');
  return error instanceof Error ? error.message : String(error);
}

class StudioStore {
  /** Told when a turn ends or Codex asks the learner something, in any of the scope's chats, for a notification. */
  onNotice: ((kind: 'finished' | 'waiting', thread: string) => void) | null = null;
  /** The course whose Overview shows Studio, or the library page; switching starts from that place's chats. */
  scope = $state<StudioScope>('course');
  /** On the library page, the courses there were when this chat began, so a course Codex makes can be offered. The
   * host keeps them with the chat, so they survive a reload or reopening the chat later. */
  coursesBefore = $state<string[] | null>(null);
  /** Null until asked; false when this Codex cannot run Studio, which then hands off to a Codex chat instead. */
  available = $state<boolean | null>(null);
  error = $state('');
  access = $state<StudioAccess | null>(null);
  choice = $state<StudioChoice>({ model: '', effort: '' });
  /** The models Codex offers, so Studio's writing box can name its model; null until Codex has answered. */
  models = $state<CodexModel[] | null>(null);
  threads = $state<StudioThread[]>([]);
  /** The open thread, or null for a new one that starts with the next message. */
  threadId = $state<string | null>(null);
  /** How many chats the host knows of here, before Codex has listed them; null until it has said, -1 if it could not. */
  known = $state<number | null>(null);
  turns = $state<StudioTurn[]>([]);
  activeTurn = $state<string | null>(null);
  pending = $state<StudioRequest[]>([]);
  /** What Codex is doing in one course, as the host last said, for the Studio tab and hand-off cards. Kept with its
   * course, so it never shows in another. */
  #activity = $state.raw<{ key: string | null; running: string[]; waiting: StudioRequest[] }>({ key: null, running: [], waiting: [] });
  /** The hand-off the next message comes from, until it is sent or removed. */
  origin = $state<StudioOrigin | null>(null);
  skills = $state<StudioSkill[]>([]);
  loading = $state(false);
  /** Asks for the caret in Studio's box; Studio takes it once it is on screen, however late it mounts. */
  focusRequest = $state(0);
  /** The last request Studio answered; plain, so answering does not rerun what reads it. */
  focusAnswered = 0;
  /** Messages sent in this tab, newest last, which the arrows bring back into the box. */
  sent = $state<SentText[]>([]);
  #sends = 0;
  /** The chat Codex has been told to stop working in, until it has or could not be. */
  stopping = $state<string | null>(null);
  #loaded: Promise<void> | null = null;
  #reading = 0;
  /** Reads of a thread still on their way. */
  #readsOut = 0;
  /** Whether the learner chose a chat (sent, opened or started one), which the first load must then leave alone. */
  #chosen = false;
  /** The chat to open first instead of the latest, such as the one open before a reload, when it is still listed. */
  #preferred: string | null = null;

  #events: EventSource | null = null;
  #courseKey: string | null = null;
  /** Counts the places Studio has moved to (`setScope`): an answer asked for in an earlier one is not this one's. */
  #place = 0;
  /** Counts the chats the learner turned to, so a message's answer does not bring back a chat they have left. */
  #view = 0;

  /** Changes when Studio moves to another course or the library page, for work that must stay with the one it began in. */
  get place() {
    return this.#place;
  }

  /** The open course's threads Codex is working in. */
  get working() {
    return this.#activity.key === live.key ? this.#activity.running : [];
  }

  /** What Codex waits on in any of the open course's threads. */
  get waiting() {
    return this.#activity.key === live.key ? this.#activity.waiting : [];
  }

  /** An endpoint for this scope: `?course=<key>` for Studio's course, `?scope=library` for the library page's Studio. */
  url(path: string) {
    return scoped(path, this.scope, this.#courseKey ?? live.key);
  }

  /** Studio's notifications arrive on their own stream, opened when Studio is first needed and kept open. */
  listen() {
    if (this.#events || typeof EventSource === 'undefined') return;
    const events = new EventSource(site('/api/studio/events'));
    events.addEventListener('studio', (message) => this.apply(JSON.parse((message as MessageEvent).data) as StudioEvent));
    this.#events = events;
  }

  /** Moves Studio between the library page and a course's Overview, or to another course; each has its own chats, so
   * this starts afresh. */
  setScope(scope: StudioScope) {
    const key = scope === 'course' ? live.key : null;
    if (scope === this.scope && (scope === 'library' || key === this.#courseKey)) return;
    this.#place++;
    this.#view++;
    this.loading = false;
    this.scope = scope;
    if (scope === 'course') this.#courseKey = key;
    this.#loaded = null;
    this.#chosen = false;
    this.outgoing = null;
    this.#reading++;
    this.threads = [];
    this.threadId = null;
    this.turns = [];
    this.activeTurn = null;
    this.pending = [];
    this.origin = null;
    this.skills = [];
    this.coursesBefore = null;
    this.known = null;
    this.#clearError();
  }

  /** An error about one chat goes when another is shown; why Studio cannot run at all stays. */
  #clearError() {
    if (this.available !== false) this.error = '';
  }

  get running() {
    return !!this.activeTurn;
  }

  /** The answers already given to Codex's questions in this chat, by question id. */
  get replies() {
    const found = new Map<string, string>();
    for (const turn of this.turns) {
      for (const item of turn.items) {
        if (item.type !== 'userMessage') continue;
        for (const input of (item as Extract<StudioItem, { type: 'userMessage' }>).content) {
          if (input.type === 'text') for (const reply of parseReply(input.text) ?? []) found.set(reply.questionItemId, reply.answer);
        }
      }
    }
    return found;
  }

  get thread() {
    return this.threads.find((t) => t.id === this.threadId);
  }

  /** A chat's name: its title, else the start of its first message, which for a chat just begun the list may not
   * know yet. */
  label(id: string) {
    const thread = this.threads.find((x) => x.id === id);
    if (thread?.name) return thread.name;
    let first = thread?.preview ?? '';
    if (!first && id === this.threadId) {
      const said = this.turns[0]?.items.find((i) => i.type === 'userMessage') as Extract<StudioItem, { type: 'userMessage' }> | undefined;
      const text = said?.content.find((c) => c.type === 'text' && !c.text.startsWith(CONTEXT));
      first = text?.type === 'text' ? text.text : '';
    }
    return provisionalTitle(first.startsWith(CONTEXT) ? '' : first) || t('Untitled chat');
  }

  /** Loads availability and the course's threads once, opening the most recent thread. */
  load(fresh = false) {
    if (!this.#loaded || fresh) {
      this.listen();
      const place = this.#place;
      this.#loaded = (async () => {
        this.loading = true;
        try {
          const view = await api.get<{ available: boolean; error?: string; access: StudioAccess; choice: StudioChoice; threads: StudioThread[] }>(
            this.url('/api/studio'),
          );
          // Whether Codex runs, and how, is the same everywhere; the chats are only this place's.
          this.available = view.available;
          this.access = view.access;
          this.choice = view.choice;
          if (!view.available) this.error = view.error ?? '';
          if (!view.available || place !== this.#place) return;
          this.error = '';
          this.threads = view.threads;
          const first = view.threads.find((t) => t.id === this.#preferred) ?? view.threads[0];
          this.#preferred = null;
          if (!this.#chosen && this.threadId === null && this.turns.length === 0 && first) {
            // Opening the latest chat (or the preferred one) is a default; once the learner sent, opened or started one,
            // it is theirs.
            this.threadId = first.id;
            await this.read(first.id);
          }
          if (!this.skills.length) void this.loadSkills();
        } catch (e) {
          if (place !== this.#place) return;
          this.available = false;
          this.error = e instanceof Error ? e.message : String(e);
        } finally {
          if (place === this.#place) this.loading = false;
        }
      })();
    }
    return this.#loaded;
  }

  async loadSkills() {
    const place = this.#place;
    try {
      const { skills } = await api.get<{ skills: StudioSkill[] }>(this.url('/api/studio/skills'));
      if (place === this.#place) this.skills = skills;
    } catch {
      // Skills are a convenience of the box; Codex still reads `$name` in the text.
    }
  }

  /**
   * How many chats this scope has, asked of the host without starting Codex: it says, before Codex answers, whether
   * Studio will open on a chat or on an empty one, so the page is laid out once and nothing moves when Codex is ready.
   */
  async loadKnown() {
    const place = this.#place;
    try {
      const activity = await api.get<Activity>(this.url('/api/studio/activity'));
      if (place === this.#place) this.known = activity.chats ?? -1;
    } catch {
      // Unanswered: the page is laid out as a chat until Codex says.
      if (place === this.#place) this.known = -1;
    }
  }

  /** Whether it is known yet which way Studio opens, on an empty chat or on a chat; until then it shows neither. */
  get placed() {
    return this.available !== null || this.known !== null;
  }

  /**
   * Whether Studio is at the start of a new chat, with nothing said: the question, the writing box under it and
   * ways to begin (ADR 0027). While Codex is still starting, that is so when the host knows of no chat to open.
   */
  get starting() {
    if (this.available === false || this.outgoing || this.threadId || this.turns.length || this.pending.length) return false;
    return this.available === true || this.known === 0;
  }

  #asking: Promise<void> | null = null;
  #askAgain = false;

  /** What Codex is doing in the open course, for the Studio tab. Events come from every chat, the library's and other
   * courses' too, and do not say whose they are, so the host is asked, which files the chats; it does not start Codex.
   * One question at a time, and one more after it for whatever happened meanwhile. */
  loadActivity(): Promise<void> {
    this.listen();
    if (this.#asking) {
      this.#askAgain = true;
      return this.#asking;
    }
    this.#asking = (async () => {
      do {
        this.#askAgain = false;
        const key = live.key;
        if (!key) return;
        try {
          const { running, waiting } = await api.get<Activity>(scoped('/api/studio/activity', 'course', key));
          this.#activity = { key, running, waiting };
        } catch {
          // The next event asks again.
        }
      } while (this.#askAgain);
    })().finally(() => (this.#asking = null));
    return this.#asking;
  }

  /** Whose chat this is and its name: this place's, or the library page's; null for another course's. */
  async whose(id: string): Promise<{ scope: StudioScope; name: string } | null> {
    await this.refreshThreads();
    if (this.threads.some((x) => x.id === id)) return { scope: this.scope, name: this.label(id) };
    if (this.scope === 'library') return null;
    try {
      const { threads } = await api.get<{ threads: StudioThread[] }>(scoped('/api/studio', 'library'));
      const found = threads.find((x) => x.id === id);
      return found ? { scope: 'library', name: found.name || provisionalTitle(found.preview) || t('Untitled chat') } : null;
    } catch {
      return null; // a host without a library page
    }
  }

  /** A message as the composer would send it, for one sent from elsewhere: a `$name` names that skill, as typed. */
  messageFor(text: string): StudioMessage {
    const points = (index: number) => [...text.slice(0, index)].length;
    const found = [...text.matchAll(/(^|\s)\$([\w:.-]+)/g)]
      .map((match) => ({ from: (match.index ?? 0) + match[1].length, skill: this.skills.find((s) => s.name === match[2]) }))
      .filter((m) => !!m.skill);
    return {
      text,
      elements: found.map((m) => ({ start: points(m.from), end: points(m.from + m.skill!.name.length + 1) })),
      skills: found.map((m) => ({ name: m.skill!.name, path: m.skill!.path })).filter((s, i, all) => all.findIndex((x) => x.path === s.path) === i),
      mentions: [],
      images: [],
    };
  }

  /** A hand-off: a new chat with the request filled in and, when it points somewhere, a chip saying where. */
  handoff(prompt: string, origin: StudioOrigin | null = null) {
    this.newThread();
    this.origin = origin;
    return `${studioRequest(prompt).trim()} `;
  }

  /** The thread the Studio tab opens while Codex waits for the learner: the one it asks in. */
  get asking() {
    return this.waiting[0]?.params.threadId ?? null;
  }

  // One list read at a time, and one more after it for whatever asked meanwhile: a burst of events must not hold several
  // of the browser's six connections to this host (two are the course's and Studio's event streams), or Stop would
  // queue behind reads a hung Codex never answers.
  #listing: Promise<void> | null = null;
  #listAgain = false;

  async refreshThreads(): Promise<void> {
    if (this.#listing) {
      this.#listAgain = true;
      return this.#listing;
    }
    this.#listing = (async () => {
      do {
        this.#listAgain = false;
        const place = this.#place;
        try {
          const view = await api.get<{ threads: StudioThread[] }>(this.url('/api/studio'));
          if (place === this.#place) this.threads = view.threads;
        } catch {
          // The next event or visit tries again.
        }
      } while (this.#listAgain);
    })().finally(() => (this.#listing = null));
    return this.#listing;
  }

  // Counted, so a read that started before the learner switched access cannot put the old access back.
  #accessWrites = 0;

  async loadAccess() {
    const written = this.#accessWrites;
    try {
      const access = await api.get<StudioAccess>('/api/studio/access');
      if (written === this.#accessWrites) this.access = access;
    } catch {
      // The menu shows the choice without the Windows note.
    }
    return this.access;
  }

  async setFullAccess(on: boolean) {
    this.#accessWrites++;
    this.access = await api.put<StudioAccess>('/api/studio/access', { full_access: on });
    return this.access;
  }

  /** Asks Codex to set up its Windows sandbox; a `studio/access` event says how it went. */
  async setUpSandbox() {
    this.#accessWrites++;
    this.access = await api.post<StudioAccess>('/api/studio/sandbox');
    return this.access;
  }

  /** Studio's model and effort from the next turn on; empty strings follow the teacher's. */
  async setChoice(choice: StudioChoice) {
    this.choice = await api.put<StudioChoice>('/api/studio/model', choice);
    return this.choice;
  }

  #models: Promise<CodexModel[]> | null = null;

  /** Asks Codex once per visit, since each ask starts Codex; `retry` asks again after a failure. */
  loadModels(retry = false) {
    if (!this.#models || (retry && !this.models)) {
      this.#models = api.get<{ models: CodexModel[] }>('/api/models').then((r) => (this.models = r.models));
    }
    return this.#models;
  }

  /** Opens `id` on the first load rather than the latest chat, if it is still there by then. */
  prefer(id: string) {
    this.#preferred = id;
  }

  async open(id: string) {
    this.#chosen = true;
    if (id !== this.threadId) {
      this.#view++;
      this.coursesBefore = null;
      this.outgoing = null;
    }
    this.threadId = id;
    this.#clearError();
    await this.read(id);
  }

  /** Reads a thread's turns and what Codex is waiting on; a read that a later one (or a send) overtakes is dropped. */
  async read(id: string) {
    const reading = ++this.#reading;
    this.#readsOut++;
    try {
      const history = await api.get<History>(this.url(`/api/studio/threads/${encodeURIComponent(id)}`));
      if (reading !== this.#reading || this.threadId !== id) return;
      this.turns = history.turns;
      this.activeTurn = history.active_turn;
      this.pending = history.pending;
      if (this.scope === 'library' && history.courses_before) this.coursesBefore = history.courses_before;
    } catch (e) {
      // A read Codex's restart cut off: the restart already says so.
      if (e instanceof ApiError && e.code === 'studio_restarted') return;
      if (reading === this.#reading) this.error = studioProblem(e);
    } finally {
      this.#readsOut--;
    }
  }

  newThread() {
    this.#chosen = true;
    this.#view++;
    this.outgoing = null;
    this.coursesBefore = null;
    this.#reading++;
    this.threadId = null;
    this.turns = [];
    this.activeTurn = null;
    this.pending = [];
    this.#clearError();
  }

  /** A message on its way to Codex, the turns there were before it, and the running turn it is added to, if any. */
  outgoing = $state.raw<{ item: StudioItem; at: number; before: string[]; into: string | null } | null>(null);

  /** The turns with a message still being sent, which shows at once: Codex can take seconds to begin its turn. */
  get shownTurns(): StudioTurn[] {
    const out = this.outgoing;
    if (!out) return this.turns;
    const into = this.turns.find((turn) => turn.id === out.into && turn.status === 'inProgress');
    if (into) return this.turns.map((turn) => (turn === into ? { ...turn, items: [...turn.items, out.item] } : turn));
    const begun = this.turns.find((turn) => !out.before.includes(turn.id));
    if (begun && (begun.status !== 'inProgress' || begun.items.some((i) => i.type === 'userMessage'))) return this.turns;
    if (!begun) return [...this.turns, { id: 'outgoing', status: 'inProgress', items: [out.item], error: null, startedAt: out.at }];
    return this.turns.map((turn) => (turn === begun ? { ...turn, items: [out.item, ...turn.items], startedAt: turn.startedAt ?? out.at } : turn));
  }

  /** Sends a message: a new turn, or while Codex works, more for the running turn (Codex calls it steering). */
  async send({ chips = [], ...message }: StudioMessage) {
    this.#chosen = true;
    const out = {
      item: said(message, this.origin?.text, `outgoing-${++this.#sends}`),
      at: Date.now() / 1000,
      before: this.turns.map((turn) => turn.id),
      into: this.activeTurn,
    };
    this.outgoing = out;
    try {
      const result = await this.#send(message, chips);
      if (result.steered) {
        // It waits in the turn until Codex's copy comes, unless that came first (which cleared `outgoing`).
        const turn = this.turns.find((x) => x.id === result.turn);
        if (this.outgoing === out && turn?.status === 'inProgress') turn.items.push(out.item);
        if (this.outgoing === out) this.outgoing = null;
      }
      return result;
    } catch (e) {
      if (this.outgoing === out) this.outgoing = null;
      throw e;
    }
  }

  async #send(message: StudioMessage, chips: ChipRange[]) {
    const thread = this.threadId;
    const view = this.#view;
    const origin = this.origin;
    const url = this.url('/api/studio/messages');
    // A new chat starts with the skill, which then stays in the chat's context.
    let skills = message.skills;
    if (!thread) {
      if (!this.skills.length) await this.loadSkills();
      const skill = this.skills.find((s) => s.name === SKILL);
      if (skill && !skills.some((s) => s.name === SKILL)) skills = [{ name: skill.name, path: skill.path }, ...skills];
    }
    // A read already on its way may describe the thread from before this message: drop it, and read again after.
    const stale = this.#readsOut > 0;
    this.#reading++;
    const result = await api.post<{ thread: string; turn: string; steered: boolean }>(url, {
      thread_id: thread,
      ...message,
      skills,
      ...(origin ? { context: origin.text } : {}),
    });
    if (this.origin === origin) this.origin = null;
    // Answers to Codex's questions go out in a form only Codex reads, so they are not brought back.
    if (message.text.trim() && !parseReply(message.text)) this.sent = [...this.sent.filter((s) => s.text !== message.text), { text: message.text, chips }].slice(-50);
    // The learner has turned to another chat, course or the library page: the chat carries on where it was sent.
    if (view !== this.#view) return result;
    if (this.threadId !== result.thread || stale) {
      // A new thread's first events can arrive before this reply names it, and were not taken for this chat: read it.
      const fresh = this.threadId !== result.thread;
      this.threadId = result.thread;
      void this.read(result.thread);
      if (fresh) void this.refreshThreads();
    }
    if (!result.steered) this.activeTurn = result.turn;
    if (!this.turns.some((turn) => turn.id === result.turn)) {
      this.turns = [...this.turns, { id: result.turn, status: 'inProgress', items: [], error: null }];
    }
    return result;
  }

  /** Stops the open chat's turn. The host answers once the turn has ended, restarting a Codex that will not end it. */
  async stop() {
    const thread = this.threadId;
    if (!thread || this.stopping === thread) return;
    this.stopping = thread;
    try {
      await api.post(this.url(`/api/studio/threads/${encodeURIComponent(thread)}/interrupt`));
    } finally {
      if (this.stopping === thread) this.stopping = null;
    }
  }

  async answer(request: StudioRequest, body: { decision?: string; answers?: Record<string, string[]> }) {
    try {
      await api.post(`/api/studio/requests/${encodeURIComponent(request.id)}`, body);
    } catch (e) {
      // Codex stopped waiting (the turn was stopped, or answered elsewhere): show it as gone.
      if (!(e instanceof ApiError) || e.status !== 404) throw e;
    }
    this.pending = this.pending.filter((p) => p.id !== request.id);
    void this.loadActivity();
  }

  async rename(id: string, name: string) {
    await api.put(this.url(`/api/studio/threads/${encodeURIComponent(id)}`), { name });
    await this.refreshThreads();
  }

  async archive(id: string) {
    await api.delete(this.url(`/api/studio/threads/${encodeURIComponent(id)}`));
    if (this.threadId === id) this.newThread();
    await this.refreshThreads();
  }

  search(query: string) {
    return api.get<{ files: StudioFile[] }>(this.url(`/api/studio/search?q=${encodeURIComponent(query)}`)).then((r) => r.files);
  }

  upload(file: File) {
    return api.upload<StudioFile>(this.url(`/api/studio/files?name=${encodeURIComponent(file.name)}`), file);
  }

  /** Opens a file Codex linked: a course source comes back to open in the reader; the host opens anything else. */
  openFile(file: { path: string; line?: number }) {
    return api.post<{ source: Ref } | { opened: string; shown: boolean }>(this.url('/api/studio/files/open'), file);
  }

  #turn(id: string) {
    let turn = this.turns.find((x) => x.id === id);
    if (!turn) {
      this.turns.push({ id, status: 'inProgress', items: [], error: null });
      turn = this.turns[this.turns.length - 1];
    }
    return turn;
  }

  #item(turnId: string, itemId: string) {
    return this.turns.find((x) => x.id === turnId)?.items.find((i) => i.id === itemId) as Record<string, any> | undefined;
  }

  apply(event: StudioEvent) {
    const { method, params } = event;
    if (method === 'studio/closed') {
      // Closed because nobody used it for a while: nothing was running, and the next message starts it again unseen.
      if ((params as { idle?: boolean }).idle) return;
      this.activeTurn = null;
      this.outgoing = null;
      this.pending = [];
      this.#activity = { key: null, running: [], waiting: [] };
      // Its turns ended with it, whatever they last said.
      for (const turn of this.turns) if (turn.status === 'inProgress') turn.status = 'interrupted';
      this.error = (params as { restarted?: boolean }).restarted
        ? t('Codex stopped answering, so Throughline restarted it. Send a message to carry on.')
        : t('Codex stopped. Send a message to start it again.');
      return;
    }
    if (method === 'studio/threads') return void this.refreshThreads();
    if (method === 'studio/access') {
      this.#accessWrites++;
      this.access = params as StudioAccess;
      return;
    }
    if (method === 'studio/request') {
      const request = params as StudioRequest;
      void this.loadActivity();
      this.onNotice?.('waiting', request.params.threadId);
      if (request.params.threadId === this.threadId && !this.pending.some((p) => p.id === request.id)) this.pending.push(request);
      return;
    }
    if (method === 'studio/resolved') {
      this.pending = this.pending.filter((p) => p.id !== params.id);
      void this.loadActivity();
      return;
    }
    const thread = params.threadId ?? params.thread?.id;
    // The Studio tab's dot follows every thread of the course, not only the open one.
    if (method === 'turn/started' || method === 'turn/completed') void this.loadActivity();
    // A turn the learner stopped needs no telling.
    if (method === 'turn/completed' && params.turn.status !== 'interrupted') this.onNotice?.('finished', thread);
    if (thread !== this.threadId) {
      if (method === 'turn/started' || method === 'turn/completed') void this.refreshThreads();
      return;
    }
    switch (method) {
      case 'turn/started':
        this.#turn(params.turn.id).status = 'inProgress';
        this.#turn(params.turn.id).startedAt = params.turn.startedAt ?? Date.now() / 1000;
        this.activeTurn = params.turn.id;
        this.error = '';
        void this.refreshThreads();
        break;
      case 'turn/completed': {
        const turn = this.#turn(params.turn.id);
        turn.status = params.turn.status;
        turn.error = params.turn.error;
        turn.completedAt = params.turn.completedAt ?? Date.now() / 1000;
        turn.durationMs = params.turn.durationMs ?? null;
        if (this.activeTurn === params.turn.id) this.activeTurn = null;
        this.pending = this.pending.filter((p) => p.params.turnId !== params.turn.id);
        void this.read(thread);
        void this.refreshThreads();
        break;
      }
      case 'item/started':
      case 'item/completed': {
        const turn = this.#turn(params.turnId);
        const index = turn.items.findIndex((i) => i.id === params.item.id);
        if (index < 0 && params.item.type === 'userMessage') {
          // Codex's copy of a message added to its turn takes the place of the one shown until then.
          const shown = turn.items.findIndex(added);
          if (shown >= 0) turn.items.splice(shown, 1);
          else if (this.outgoing?.into === turn.id) this.outgoing = null;
        }
        if (index >= 0) {
          // A started message has no text yet; the deltas since then are kept until the completed item replaces them.
          const known = turn.items[index] as Record<string, any>;
          turn.items[index] = method === 'item/started' && known.text ? { ...params.item, text: known.text } : params.item;
        } else {
          turn.items.push(params.item);
        }
        break;
      }
      case 'item/agentMessage/delta':
      case 'item/plan/delta': {
        const item = this.#item(params.turnId, params.itemId);
        if (item) item.text = (item.text ?? '') + params.delta;
        break;
      }
      case 'item/reasoning/summaryPartAdded':
      case 'item/reasoning/summaryTextDelta': {
        const item = this.#item(params.turnId, params.itemId);
        if (!item) break;
        const summary: string[] = (item.summary ??= []);
        while (summary.length <= params.summaryIndex) summary.push('');
        if (params.delta) summary[params.summaryIndex] += params.delta;
        break;
      }
      case 'item/commandExecution/outputDelta': {
        const item = this.#item(params.turnId, params.itemId);
        if (item) item.aggregatedOutput = outputTail((item.aggregatedOutput ?? '') + params.delta);
        break;
      }
      case 'turn/plan/updated':
        this.#turn(params.turnId).plan = params.plan;
        break;
      case 'thread/name/updated':
        void this.refreshThreads();
        break;
      case 'error':
        if (!params.willRetry) this.#turn(params.turnId).error = params.error;
        break;
    }
  }
}

export const studio = new StudioStore();
