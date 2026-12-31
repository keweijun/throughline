<script lang="ts">
  import { host } from '../lib/host.svelte';
  import Icon from './Icon.svelte';
  import { ArrowDown, X } from 'lucide';
  import type { Completion, CompletionContext, CompletionSource } from '@codemirror/autocomplete';
  import type { EditorView } from '@codemirror/view';
  import { chipsIn, insertChip } from '../lib/editor';
  import { t } from '../lib/i18n.svelte';
  import { api, ApiError } from '../lib/api';
  import { course as app } from '../lib/course.svelte';
  import { drafts } from '../lib/drafts.svelte';
  import { live } from '../lib/live.svelte';
  import { untrack } from 'svelte';
  import { progressFor } from '../lib/questionProgress.svelte';
  import { questionId, studio, studioProblem, type AsyncQuestion, type StudioMessage, type StudioScope } from '../lib/studio.svelte';
  import { ADD_FILES, COURSE_IDEAS, COURSE_STARTS } from '../lib/starts';
  import { duration, easing } from '../lib/motion';
  import type { Snippet } from 'svelte';
  import Composer from './Composer.svelte';
  import StudioTurn from './StudioTurn.svelte';
  import StudioRequest from './StudioRequest.svelte';
  import StudioSandbox from './StudioSandbox.svelte';
  import CodexLink from './CodexLink.svelte';
  import StudioControls from './StudioControls.svelte';

  /**
   * Studio (ADR 0016): course work as a Codex chat. `$` suggests skills and `@` the course's files, both left in the
   * text as chips; images and files can be pasted, dropped or chosen; a message sent while Codex works steers it.
   * It is self-contained, so it can sit wherever it is mounted: `active` says it is on screen, and it scrolls whatever
   * scrolls it, keeping its writing box at that container's bottom.
   */
  // `scope` is where Studio is mounted: a course's Overview, or the library page before a course is open (#109).
  // `after` is shown under the suggestions of an empty chat, for what the page Studio is on adds to them.
  let { active = true, scope = 'course', after }: { active?: boolean; scope?: StudioScope; after?: Snippet } = $props();

  let busy = $state(false);
  let attaching = $state(0);
  let view = $state.raw<EditorView>();
  // A request for the caret (`d`, a hand-off) is answered once Studio is on screen with its editor, even when it
  // mounts later than the request, say while the course is still loading.
  $effect(() => {
    const request = studio.focusRequest;
    if (!active || !view || request === studio.focusAnswered) return;
    studio.focusAnswered = request;
    const editor = view;
    requestAnimationFrame(() => editor.focus());
  });
  let recalled = 0;
  let list = $state<HTMLElement>();

  $effect(() => {
    const where = scope;
    // Moving the store is not something this effect reads, so two mounts never hand it back and forth.
    untrack(() => studio.setScope(where));
    if (!active) return;
    // Asked first and answered at once, so the page is laid out for an empty chat or a chat before Codex has started.
    if (untrack(() => studio.known) === null) void studio.loadKnown();
    void studio.load();
  });
  const library = $derived(scope === 'library');

  // `course` is the folder, as the skill addresses courses; what the learner reads (suggestions, the box) uses the title.
  // The live copy has no folder name (today's libraryCourse.name), so the title stands for both.
  const course = $derived(library ? '' : app.title);
  const title = $derived(library ? '' : app.title);
  const draftKey = $derived(`studio:${library ? 'library:' : ''}${studio.threadId ?? 'new'}`);
  const draft = $derived(drafts.get(draftKey));
  const images = $derived(drafts.images(draftKey));
  const chips = $derived(drafts.chips(draftKey));
  // While Codex works and nothing is written, the button by the box stops it; with something written, it adds that.
  const stopping = $derived(studio.running && !draft.trim() && !images.length);
  const halting = $derived(!!studio.stopping && studio.stopping === studio.threadId);

  // What Studio suggests in an empty chat (`lib/starts.ts`); each fills the box rather than sending. In a course,
  // adding files always shows and three more are drawn from the rest each time Studio opens, so the learner sees its
  // range over time; on the library page Studio is how a course begins.
  const drawn = COURSE_IDEAS.map((_, i) => i);
  for (let i = drawn.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [drawn[i], drawn[j]] = [drawn[j], drawn[i]];
  }
  const shown = [ADD_FILES, ...drawn.slice(0, 3).sort((a, b) => a - b).map((i) => COURSE_IDEAS[i])];
  // A request that ends in a full stop is complete; the others leave the caret after a space for the learner to finish.
  const examples = $derived((library ? COURSE_STARTS : shown).map((idea) => {
    // The suggestion names the course by its title, as the learner knows it; the chat's own instructions already say
    // which folder the course is in, so Codex is never unsure which course is meant.
    const request = t(idea.request, { course: title || course });
    return { label: t(idea.label), icon: idea.icon, text: `${request}${/[.。]$/.test(request) ? '' : ' '}` };
  }));

  const atWordStart = (context: CompletionContext, from: number) => from === 0 || /\s/.test(context.state.sliceDoc(from - 1, from));

  const skillSource: CompletionSource = (context) => {
    const word = context.matchBefore(/\$[\w:.-]*/);
    if (!word || !atWordStart(context, word.from) || !studio.skills.length) return null;
    return {
      from: word.from,
      validFor: /^\$[\w:.-]*$/,
      options: studio.skills.map((skill): Completion => ({
        label: `$${skill.name}`,
        detail: skill.title !== skill.name ? skill.title : undefined,
        info: skill.description || undefined,
        boost: skill.name === 'throughline' ? 2 : 0,
        apply: (v, _c, from, to) => insertChip(v, { kind: 'skill', name: skill.name, path: skill.path }, `$${skill.name}`, from, to),
      })),
    };
  };

  const fileSource: CompletionSource = async (context) => {
    const word = context.matchBefore(/@[^\s@]*/);
    if (!word || !atWordStart(context, word.from) || word.text.length < 2) return null;
    const files = await studio.search(word.text.slice(1)).catch(() => []);
    return {
      from: word.from,
      filter: false,
      options: files.map((file): Completion => ({
        label: `@${file.path}`,
        apply: (v, _c, from, to) => insertChip(v, { kind: 'mention', name: file.name, path: file.absolute }, `@${file.path}`, from, to),
      })),
    };
  };
  const completions = [skillSource, fileSource];

  /** The message as Codex's composer sends it: chips as spans (in code points) and what they name. A `$name` typed
   * without picking it, as in a request filled in from elsewhere, still names that skill. */
  function message(text: string): Omit<StudioMessage, 'images'> {
    const points = (index: number) => [...text.slice(0, index)].length;
    const found = chipsIn(text, chips);
    for (const match of text.matchAll(/(^|\s)\$([\w:.-]+)/g)) {
      const from = (match.index ?? 0) + match[1].length;
      const skill = studio.skills.find((s) => s.name === match[2]);
      if (skill && !found.some((c) => c.from === from)) found.push({ from, to: from + match[2].length + 1, chip: { kind: 'skill', name: skill.name, path: skill.path } });
    }
    found.sort((a, b) => a.from - b.from);
    const unique = <T extends { path: string }>(items: T[]) => items.filter((item, i) => items.findIndex((x) => x.path === item.path) === i);
    return {
      text,
      chips: [...found],
      elements: found.map((c) => ({ start: points(c.from), end: points(c.to) })),
      skills: unique(found.filter((c) => c.chip.kind === 'skill').map((c) => ({ name: c.chip.name, path: c.chip.path }))),
      mentions: unique(found.filter((c) => c.chip.kind === 'mention').map((c) => ({ name: c.chip.name, path: c.chip.path }))),
    };
  }

  async function send() {
    if (busy) return;
    // The box takes a message while Codex is still starting; it goes out once Studio knows Codex can run it, and stays
    // in the box when Codex cannot.
    if (studio.available !== true) {
      busy = true;
      const place = studio.place;
      const ready = await studio.load().then(() => studio.available);
      busy = false;
      // Left for another course or the library page meanwhile: the message stays in the box it was written in.
      if (!ready || place !== studio.place) return;
    }
    const key = draftKey;
    const from = live.key;
    const text = draft;
    const attached = images;
    const sent = message(text);
    // The box empties at once, as Codex's does, so the learner can write the next message while this one goes out;
    // a message that fails comes back if the box is still empty.
    busy = true;
    drafts.set(key, '');
    drafts.setImages(key, []);
    // On the library page, a chat remembers the courses there were when it began, to offer the one Codex makes.
    if (library && studio.coursesBefore === null) studio.coursesBefore = (app.library?.courses ?? []).map((c) => c.name);
    try {
      const { thread } = await studio.send({ ...sent, images: attached });
      // What was written while a new chat began goes with it, rather than waiting in the next new chat.
      if (studio.threadId === thread && draftKey !== key && !drafts.get(draftKey) && drafts.get(key)) {
        drafts.setChips(draftKey, drafts.chips(key));
        drafts.set(draftKey, drafts.get(key));
        drafts.setChips(key, []);
        drafts.set(key, '');
      }
    } catch (e) {
      // Without Windows' sandbox, the choice to make shows in the transcript rather than as an error.
      if (e instanceof ApiError && e.code === 'studio_needs_sandbox') void studio.loadAccess();
      else app.error = studioProblem(e);
      drafts.of(from, () => {
        if (!drafts.get(key)) {
          drafts.setChips(key, sent.chips ?? []);
          drafts.set(key, text);
        }
        if (!drafts.images(key).length) drafts.setImages(key, attached);
      });
    }
    busy = false;
    recalled = 0;
  }

  /** Files are copied into the course's `inputs/` folder and named in the message, so Codex registers them there. */
  async function attachFiles(files: File[]) {
    const place = studio.place;
    for (const file of files) {
      if (place !== studio.place) return;
      attaching += 1;
      try {
        const saved = await studio.upload(file);
        if (view && place === studio.place) insertChip(view, { kind: 'mention', name: saved.name, path: saved.absolute }, `@${saved.path}`);
      } catch (e) {
        app.error = e instanceof Error ? e.message : String(e);
      }
      attaching -= 1;
    }
  }

  // Courses that appeared in the library since this chat began, offered once Codex has finished with them. The host
  // knows which of them are another chat's, or were imported.
  const made = $derived(
    library && studio.coursesBefore && !studio.running
      ? (app.library?.courses ?? []).filter((c) => !c.error && c.concepts && !studio.coursesBefore!.includes(c.name) && (!c.makers || c.makers.includes(studio.threadId ?? '')))
      : [],
  );

  // Opening the course files this chat under it and opens the course at its Studio, where the same chat carries on.
  let moving = false;
  async function openMade(name: string) {
    if (moving) return;
    moving = true;
    const place = studio.place;
    const thread = studio.threadId;
    try {
      if (thread) await api.post(`/api/studio/threads/${encodeURIComponent(thread)}/course`, { name });
    } catch (e) {
      app.error = e instanceof Error ? e.message : String(e);
      moving = false;
      return;
    }
    if (place !== studio.place) return; // the learner went elsewhere; the chat waits in its course
    app.askCourseStudio(name, '', thread);
  }

  // Once Codex has finished and the course it made has a route, the chat moves into that course by itself.
  $effect(() => {
    if (library && active && made.length === 1 && (made[0].makers?.length ?? 1) === 1) void openMade(made[0].name);
  });

  async function stop() {
    try {
      await studio.stop();
    } catch (e) {
      app.error = t('Codex could not be stopped: {error}', { error: e instanceof Error ? e.message : String(e) });
    }
  }

  /** The message before or after the one recalled, while it is as it was recalled; past the newest, an empty box. */
  function recall(older: boolean, text: string) {
    const sent = studio.sent;
    if (text && (!recalled || sent.at(-recalled)?.text !== text)) return null;
    const at = text ? recalled : 0;
    if (older ? !sent.length : !at) return null;
    recalled = older ? Math.min(at + 1, sent.length) : at - 1;
    return recalled ? sent[sent.length - recalled] : { text: '', chips: [] };
  }

  // An empty chat has its box under the question; the first message, or a chat opened, puts it at the frame's foot.
  // The box travels there rather than jumping: where it was is measured before the page changes and where it is after.
  let box = $state<HTMLElement>();
  let boxWas: DOMRect | undefined;
  // Only a change the learner sees both sides of: Studio settling into its first layout is not one.
  let placedBefore = false;
  $effect.pre(() => {
    void [studio.starting, studio.placed];
    boxWas = placedBefore ? box?.getBoundingClientRect() : undefined;
  });
  $effect(() => {
    void studio.starting;
    const was = boxWas;
    boxWas = undefined;
    placedBefore = studio.placed;
    if (!was || !box || !duration('move')) return;
    const now = box.getBoundingClientRect();
    const [dx, dy] = [was.left - now.left, was.top - now.top];
    if (Math.abs(dx) < 2 && Math.abs(dy) < 2) return;
    box.animate([{ translate: `${dx}px ${dy}px` }, { translate: '0 0' }], { duration: duration('move'), easing: easing('out') });
  });

  function fill(text: string) {
    drafts.set(draftKey, text);
    requestAnimationFrame(() => view?.focus());
  }

  /** What scrolls Studio: the frame its mount marks with `data-scroller`, else the nearest ancestor that scrolls now.
   * The mark matters while a chat is too short to scroll: otherwise the search would pass the frame and scroll the page. */
  function scrollParent(node: HTMLElement | undefined) {
    const marked = node?.closest<HTMLElement>('[data-scroller]');
    if (marked) return marked;
    for (let at = node?.parentElement; at; at = at.parentElement) {
      if (/(auto|scroll)/.test(getComputedStyle(at).overflowY) && at.scrollHeight > at.clientHeight) return at;
    }
    return null;
  }

  // The transcript follows new output, as a chat does, until the learner scrolls up; reaching its end again, or
  // sending, follows it once more. Growth is watched rather than the events behind it, so output that renders late
  // (Markdown, an opened fold) is followed too, and scrolling up is never undone by the next piece of output.
  let following = $state(true);
  let scroller = $state<HTMLElement | null>(null);
  /** Far enough from the end that a way back to it helps. */
  let away = $state(false);
  let foot = $state<HTMLElement>();
  const atEnd = (node: HTMLElement) => node.scrollHeight - node.scrollTop - node.clientHeight < 8;
  function toEnd() {
    if (scroller) scroller.scrollTop = scroller.scrollHeight;
    away = false;
  }
  function follow() {
    following = true;
    toEnd();
  }
  // Questions asked in a message wait at the end of the transcript, so the way back says so.
  const asked = $derived(
    (studio.turns.at(-1)?.items ?? []).some((item) => {
      const questions = (item as { questions?: AsyncQuestion[] | null }).questions;
      return !!questions?.length && !progressFor(item.id).sent && !questions.some((_, i) => studio.replies.has(questionId(item.id, i)));
    }),
  );
  $effect(() => {
    const node = scrollParent(list);
    scroller = node;
    if (!node || !list) return;
    let last = node.scrollTop;
    const look = () => (away = !following && node.scrollHeight - node.scrollTop - node.clientHeight > 80);
    const onScroll = () => {
      if (node.scrollTop < last - 2) following = atEnd(node);
      else if (atEnd(node)) following = true;
      last = node.scrollTop;
      look();
    };
    // A wheel or touch upward means the learner wants to read back, even while output keeps the end moving.
    const onWheel = (event: WheelEvent) => {
      if (event.deltaY < 0) following = false;
    };
    const onTouch = () => (following = false);
    const grew = new ResizeObserver(() => {
      if (following) toEnd();
      last = node.scrollTop;
      look();
    });
    grew.observe(list);
    // What Codex waits on opens above the box and takes its room from the transcript.
    if (foot) grew.observe(foot);
    node.addEventListener('scroll', onScroll, { passive: true });
    node.addEventListener('wheel', onWheel, { passive: true });
    node.addEventListener('touchmove', onTouch, { passive: true });
    return () => {
      grew.disconnect();
      node.removeEventListener('scroll', onScroll);
      node.removeEventListener('wheel', onWheel);
      node.removeEventListener('touchmove', onTouch);
    };
  });
  // A message the learner sends, or another chat opened, brings the end back into view.
  let seen: { thread: string | null; out: unknown } | undefined;
  $effect(() => {
    const now = { thread: studio.threadId, out: studio.outgoing };
    const was = seen;
    seen = now;
    // A message that has gone out, and the chat it began, are no reason to move a learner who has scrolled up since.
    if (was && (now.out ? now.out === was.out : now.thread === was.thread)) return;
    following = true;
    requestAnimationFrame(toEnd);
  });

</script>

<section class="panel-view studio" class:starting={studio.starting} class:unplaced={!studio.placed} class:from-elsewhere={!!studio.origin} aria-labelledby="studio-title">
  <header class="panel-head pinned">
    <div class="panel-bar">
      <h2 id="studio-title">{t("Studio")}</h2>
    </div>
    <p class="panel-intro">{t("Create and change courses with Codex")}</p>
    {#if studio.available && (studio.threads.length || studio.threadId)}
      <div class="panel-tools">
        <select
          aria-label={t("Studio chats")}
          value={studio.threadId ?? ''}
          onchange={(event) => {
            const id = event.currentTarget.value;
            if (id) void studio.open(id);
            else studio.newThread();
          }}
        >
          {#if host.offer.learn}<option value="">{t("New chat")}</option>{/if}
          <!-- A chat just begun, until the list knows it. -->
          {#if studio.threadId && !studio.thread}<option value={studio.threadId}>{studio.label(studio.threadId)}</option>{/if}
          {#each studio.threads as thread (thread.id)}
            <option value={thread.id}>{thread.running ? '● ' : ''}{studio.label(thread.id)}</option>
          {/each}
        </select>
        {#if host.offer.learn}<button class="btn btn-quiet btn-small" disabled={!studio.threadId} onclick={() => studio.newThread()}>{t("New chat")}</button>{/if}
      </div>
    {/if}
  </header>

  <div class="panel-list transcript" bind:this={list} aria-live="polite" aria-busy={studio.running}>
    {#if studio.available === false}
      <div class="unavailable">
        <p class="error-message">{studio.error || t("Studio could not start Codex.")}</p>
        {#if !host.studio.hosted}<CodexLink chat prompt={`$throughline ${course ? t('Open {course}', { course }) : ''}`} class="btn btn-small">{t("Open a Codex chat instead")}</CodexLink>{/if}
      </div>
    {:else if studio.available === null && studio.loading && !studio.starting}
      <p class="panel-empty opening-line" aria-busy="true" role="status">{t("Starting Codex…")}</p>
    {:else if !studio.shownTurns.length && !host.offer.learn}
      <!-- A reader sees the learner's chats; none means none. -->
      {#if !studio.threadId && !studio.loading}<p class="panel-empty">{t("No Studio chats in this course yet.")}</p>{/if}
    {:else if !studio.shownTurns.length}
      <div class="welcome">
        {#if library}
          <h3 class="welcome-title">{t("What would you like to learn?")}</h3>
          <p class="panel-empty">{t("Bring your PDFs, slides or notes. Codex reads every page, asks you a few questions and builds the course.")}</p>
        {:else}
          <h3 class="welcome-title">{t("What would you like to change in this course?")}</h3>
          <!-- One line: the suggestions under the box show the range of what Studio does. -->
          <p class="panel-empty">{t("Codex itself, working on this course: ask for any change you can describe.")}</p>
        {/if}
      </div>
    {:else}
      {#each studio.shownTurns as turn, i (turn.id)}
        <StudioTurn {turn} last={i === studio.shownTurns.length - 1} />
      {/each}
    {/if}
    {#if studio.available && !host.studio.hosted}<StudioSandbox />{/if}
    {#if studio.error && studio.available}<p class="error error-message" role="alert">{studio.error}</p>{/if}
  </div>

  {#snippet target()}
    <span class="target">
      {studio.threadId ? studio.label(studio.threadId) : t("New chat")}{#if title}{' · '}{title}{/if}
      {#if studio.origin}
        <span class="origin" title={studio.origin.text}>
          <span class="origin-label">{studio.origin.label}</span>
          <button type="button" class="btn btn-mini btn-round btn-quiet" onclick={() => (studio.origin = null)} aria-label={t("Remove where this came from")} title={t("Remove where this came from")}><Icon icon={X} size={16} /></button>
        </span>
      {/if}
    </span>
  {/snippet}
  {#snippet tools()}
    {#if !host.studio.hosted}<StudioControls part="access" />{/if}
    {#if attaching}<span class="attaching" role="status">{t("Attaching…")}</span>{/if}
  {/snippet}
  <!-- The model beside Send, as in Codex. While Codex works, one button stands there: Stop, until something is
       written to add to what it is doing. -->
  {#snippet actions()}
    {#if !host.studio.hosted}<StudioControls part="model" />{/if}
    {#if stopping}
      <button type="button" class="btn btn-small btn-round btn-danger" aria-busy={halting} onclick={() => void stop()} aria-label={halting ? t("Stopping…") : t("Stop")} title={halting ? t("Stopping…") : t("Stop Codex")}>
        <span class="square" aria-hidden="true"></span>
      </button>
    {/if}
  {/snippet}
  <div class="panel-foot" bind:this={foot}>
    {#if away}
      <div class="to-end">
        <button type="button" class="btn btn-small" class:btn-round={!asked} onclick={follow} aria-label={asked ? undefined : t("Scroll to the end")} title={t("Scroll to the end")}>
          <Icon icon={ArrowDown} size={16} />{#if asked}{t("Codex has a question")}{/if}
        </button>
      </div>
    {/if}
    <!-- What Codex waits on stays in view here however far back the learner is reading. -->
    {#if host.offer.learn}
      <div class="requests" aria-live="polite">
        {#each studio.pending as request (request.id)}
          <StudioRequest {request} />
        {/each}
      </div>
    {/if}
    {#each made as item (item.name)}
      <div class="made card" role="status">
        <span>{t("Codex made the course {course}.", { course: item.title ?? item.name })}</span>
        <button class="btn btn-primary btn-small" onclick={() => openMade(item.name)}>{t("Open {course}", { course: item.title ?? item.name })}</button>
      </div>
    {/each}
    {#if studio.available !== false && host.offer.learn}
      <div class="box" bind:this={box}>
      <Composer
        id="studio-input"
        value={draft}
        onvalue={(value) => drafts.set(draftKey, value)}
        label={t("Message to Codex")}
        placeholder={studio.running ? t("Add to what Codex is doing…") : library && !studio.turns.length ? t("Say what you want to learn, and drop your files here…") : t("Ask Codex for course work · $ for skills, @ for files")}
        submitLabel={studio.running ? t("Add") : t("Send")}
        submit={!stopping}
        disabled={busy || attaching > 0}
        onsubmit={send}
        header={target}
        imagesKey={draftKey}
        imageScope={library ? 'library' : ''}
        imagesAlone
        preview={false}
        {completions}
        {chips}
        onchips={(found) => drafts.setChips(draftKey, found)}
        onrecall={recall}
        onview={(editor) => (view = editor)}
        onfiles={attachFiles}
        {tools}
        {actions}
      />
      </div>
      {#if studio.starting}
        <!-- Suggestions under the box: each begins a request in it. They are chips, like nothing else on the page. -->
        <ul class="starts" class:long={!library}>
          {#each examples as example (example.label)}
            <li>
              <button class="btn btn-small" onclick={() => fill(example.text)}>
                <Icon icon={example.icon} size={16} />
                {example.label}
              </button>
            </li>
          {/each}
        </ul>
        {@render after?.()}
      {/if}
    {/if}
  </div>
</section>

<style>
  /* Studio fills the frame it is mounted in, with its writing box at the bottom, so what loads above it (the welcome,
     a reopened chat) never moves the box from under the learner's pointer or caret. */
  .studio {
    display: flex;
    flex: 1 0 auto;
    flex-direction: column;
    min-height: 100%;
  }

  .transcript {
    display: flex;
    flex: 1 0 auto;
    flex-direction: column;
    gap: 1rem;
  }

  /* An empty chat asks its question in the middle of the frame, as a chat app does, with the ideas under it. */
  .welcome {
    animation: enter-fade var(--settle) var(--ease-out);
    display: grid;
    justify-items: center;
    gap: 0.75rem;
    max-width: 40rem;
    margin: auto;
    padding: 1.5rem 0;
    text-align: center;
  }

  .made {
    animation: enter-rise var(--settle) var(--ease-out);
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem 1rem;
    padding: 0.6rem 0.8rem;
    border: 1px solid var(--accent);
    background: var(--accent-wash);
    font-weight: 600;
  }

  .welcome-title {
    font-family: var(--serif);
    font-size: var(--step-1);
    font-weight: 600;
    color: var(--ink);
  }

  /* An empty chat (ADR 0027): the question, the writing box under it and the suggestions under that, gathered in the
     middle of the frame. The first message, or a chat opened, makes it the chat, with the box at the frame's foot. */
  .studio.starting {
    justify-content: center;
    padding-bottom: 6vh;
  }

  .studio {
    position: relative;
  }

  /* For the moment before the host has said whether there is a chat to open, Studio shows neither layout, so the
     box is first seen where it will stay. It still takes the caret. */
  .studio.unplaced > * {
    opacity: 0;
  }

  /* The chat picker, when there are chats to pick, keeps to the frame's top, out of what is gathered in the middle. */
  .starting > .pinned {
    position: absolute;
    inset: 0 0 auto;
    margin: 0;
    padding-top: 0;
    background: none;
  }

  .starting > .pinned::after {
    content: none;
  }

  .starting > .transcript {
    flex: 0 0 auto;
  }

  .starting .welcome {
    gap: 0.6rem;
    margin: 0 auto;
    padding: 0 0 1.25rem;
  }

  .starting .welcome-title {
    font-size: var(--studio-question, var(--step-3));
    line-height: 1.2;
    text-wrap: balance;
  }

  .starting .welcome :global(.panel-empty) {
    max-width: 34rem;
    font-size: var(--step-0);
    text-wrap: pretty;
  }

  .starting > .panel-foot {
    position: static;
    gap: 1.1rem;
    margin-top: 0;
    padding: 0;
    background: none;
  }

  .starting > .panel-foot::before {
    content: none;
  }

  /* The box names its chat and where a request came from; a new chat with neither needs no heading. */
  .starting:not(.from-elsewhere) .box :global(.composer .head) {
    display: none;
  }

  /* Each part arrives a moment after the one above it. */
  .starting .welcome,
  .starting .box,
  .starting .starts {
    animation: enter-rise var(--move) var(--ease-out) backwards;
  }

  .starting .box {
    animation-delay: calc(var(--quick) / 2);
  }

  .starting .starts {
    animation-delay: var(--quick);
  }

  .starts {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 0.5rem;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  /* A course's suggestions are longer: two to a row, each pair the same width, so their edges line up. */
  .starts.long {
    display: grid;
    grid-template-columns: repeat(2, max-content);
  }

  .starts.long button {
    width: 100%;
  }

  @container (max-width: 34rem) {
    .starts.long {
      grid-template-columns: minmax(0, max-content);
    }
  }

  .starts button {
    padding: 0.35rem 0.8rem 0.35rem 0.65rem;
  }

  .starts button:hover,
  .starts button:focus-visible {
    border-color: var(--pencil);
    background: var(--raised);
  }

  .starts :global(.lucide) {
    color: var(--pencil);
  }

  .unavailable {
    display: grid;
    justify-items: start;
    gap: 0.6rem;
    font-size: var(--step--1);
    color: var(--ink-soft);
  }

  .error {
    margin: 0;
  }

  /* Over the transcript's end, taking no room, so nothing moves when it comes and goes. */
  .to-end {
    position: absolute;
    inset: auto 0 100%;
    display: flex;
    justify-content: center;
    padding-bottom: 0.5rem;
    pointer-events: none;
  }

  .to-end .btn {
    animation: enter-fade var(--quick) var(--ease-out);
    background: var(--raised);
    box-shadow: var(--shadow-card);
    pointer-events: auto;
  }

  .requests {
    display: grid;
    gap: 0.5rem;
    max-height: 50vh;
    overflow-y: auto;
  }

  .requests:empty {
    display: none;
  }

  .square {
    width: 0.6rem;
    height: 0.6rem;
    border-radius: 2px;
    background: currentColor;
  }

  .attaching {
    flex: none;
    font-size: var(--step--2);
    color: var(--pencil);
    white-space: nowrap;
  }

  /* The chat picker and New chat on one row, pinned to the top of the frame as the writing box is to its bottom, so
     the transcript scrolls between them. The frame's top padding is taken in, so nothing shows above the bar. */
  .pinned {
    position: sticky;
    top: -1.1rem;
    z-index: 2;
    margin-top: -1.1rem;
    padding-top: 1.1rem;
    background: var(--sheet);
  }

  .pinned::after {
    content: '';
    position: absolute;
    inset: 100% 0 -1.1rem;
    background: linear-gradient(to top, transparent, var(--sheet));
    pointer-events: none;
  }

  .pinned .panel-tools {
    flex-wrap: nowrap;
    padding-bottom: 0.25rem;
  }

  .pinned select {
    flex: 1;
    width: auto;
    min-width: 0;
    font-size: var(--step--1);
  }

  .pinned .panel-tools .btn {
    flex: none;
  }

  /* One row of tools however much Studio shows in it; its chips give way first (StudioControls). */
  .studio :global(.composer .bar) {
    flex-wrap: nowrap;
  }

  .studio :global(.composer .bar > *) {
    flex-shrink: 0;
  }

  .studio :global(.composer .bar > .controls) {
    flex-shrink: 1;
  }

  /* Where a hand-off came from, a chip in the box's header that the learner can take off before sending. */
  .origin {
    display: inline-flex;
    align-items: center;
    gap: 0.2rem;
    max-width: 14rem;
    margin-left: 0.4rem;
    padding: 0 0.15rem 0 0.45rem;
    border-radius: var(--radius-pill);
    background: var(--accent-wash);
    color: var(--accent);
    vertical-align: middle;
  }

  .origin-label {
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
  }
</style>
