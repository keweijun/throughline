// Studio's place in the page (today's store: showStudio, handOff, the notifications, menus.ts askStudio): where Studio
// is shown, how a request reaches it from elsewhere, and what the learner hears when it finishes in another tab.
import { t } from './i18n.svelte';
import { host } from './host.svelte';
import { course as app, type Handoff } from './course.svelte';
import { learning } from './learning.svelte';
import { drafts } from './drafts.svelte';
import { notify } from './notify.svelte';
import { reader } from './reader.svelte';
import { studio, studioProblem, studioRequest, type StudioOrigin } from './studio.svelte';

/** Whether Studio is on screen; with `showStudio`, the one place that knows where Studio is mounted (ADR 0016). */
export function studioShown() {
  return app.courseOpen && !app.libraryOpen;
}

/** Whether Review is on screen; the third of the course's three places (ADR 0017). */
export function reviewShown() {
  return learning.reviewOpen;
}

/** Shows Studio: a hand-off, the Studio notice and `d` all go through here, with `thread` opened if given and the box
 * focused when `focus`. */
export function showStudio({ thread = null, focus = false }: { thread?: string | null; focus?: boolean } = {}) {
  // Studio is course-level, the first of the course's three places (ADR 0017).
  learning.reviewOpen = false;
  studio.setScope('course');
  if (!studioShown()) app.showCourse();
  if (thread && studio.threadId !== thread) void studio.open(thread);
  if (focus) studio.focusRequest++;
}

/** Open the library's Studio with a new chat, from either the library or the course switcher. */
export function startCourse(prompt = '') {
  if (!app.libraryOpen) app.showLibrary();
  app.libraryView = 'new';
  studio.setScope('library');
  studio.newThread();
  drafts.set('studio:library:new', studioRequest(prompt));
  studio.focusRequest++;
}

/** Shows Review on what was open there last in this course (its home the first time). */
export function showReview() {
  learning.showReview();
}

/** Back to Learn, on whatever it showed. */
export function showLearn() {
  learning.reviewOpen = false;
  app.showLearn();
}

/** Opens Studio on a new chat about `origin`, its box focused with `prompt` typed in for the learner to finish. */
export function askStudio(origin: StudioOrigin | null, prompt = '') {
  studio.setScope('course');
  // Shown at once, while Codex may still be starting, so the click is seen to work; the box takes the request meanwhile.
  if (studio.available !== false) drafts.set('studio:new', studio.handoff(prompt, origin));
  showStudio({ focus: true });
}

/**
 * Hands a request to Studio (issue #229): a new Studio chat is sent the request with `context` saying where
 * it came from, and the course records it, so the card that sent it can follow the chat. The learner stays where they
 * are. Returns an error message when Studio cannot run here, after copying the request so it can be pasted into Codex,
 * and `thread` once Studio took the request, even when the course could not record it for the card to follow.
 */
export async function handOff(value: Omit<Handoff, 'thread_id' | 'created_at'>, context: StudioOrigin): Promise<{ problem: string | null; thread?: string }> {
  host.events.track?.('handoff', { via: 'card', id: value.id, place: value.place.kind });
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
    sent = await studio.send(studio.messageFor(value.request));
  } catch (e) {
    // Studio stays on the chat the learner had open.
    studio.origin = previous.origin;
    if (previous.thread) void studio.open(previous.thread);
    return { problem: studioProblem(e) };
  }
  void studio.loadActivity();
  // Studio has the request now; record it for the card, trying once more before saying it could not.
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      await app.recordHandoff({ ...value, thread_id: sent.thread });
      return { problem: null, thread: sent.thread };
    } catch {
      // tried again below
    }
  }
  return { problem: t('Studio is working on it, but this card could not keep track of it. Open the chat in Studio.'), thread: sent.thread };
}

/** Opens what Studio made for a hand-off (issue #229): a session or sheet in Review, or the section it added exercises to. */
export function showResult(result: NonNullable<Handoff['result']>, thread: string) {
  if (result.kind === 'session' && result.id) {
    learning.drillOpen = result.id;
    showReview();
  } else if (result.kind === 'sheet' && result.id) {
    showReview();
    learning.showReviewView('sheets', result.id);
  } else if (result.kind === 'exercises' && result.concept_id) {
    learning.reviewOpen = false;
    app.view(result.concept_id);
  } else showStudio({ thread });
}

// Studio's work can take minutes; a learner who turned on notifications hears when it ends or needs them.
studio.onNotice = async (kind, thread) => {
  const title = studio.scope === 'course' ? app.title : undefined;
  // A chat begun moments ago is named only once the list is read again.
  await studio.refreshThreads();
  const chat = studio.label(thread);
  const body = kind === 'waiting' ? t('Studio needs your answer in “{chat}”.', { chat }) : t('Studio finished in “{chat}”.', { chat });
  notify(title || t('Throughline'), body, `studio-${thread}`, () => {
    if (studio.scope === 'course') showStudio({ thread });
  });
};

/** Lets the reader's "Check this location in Studio" open a new chat with the request and where it came from. */
export function connectReader() {
  reader.studio = (request, origin) => askStudio(origin, request);
  reader.inStudio = () => app.courseOpen;
  reader.leaveStudio = () => (app.courseOpen = false);
}
