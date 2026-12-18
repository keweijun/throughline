<script lang="ts">
  import { duration, fold, scrollBehavior } from '../lib/motion';
  import Icon from './Icon.svelte';
  import { ChevronDown, ChevronRight, Pencil } from 'lucide';
  import { panelCoversLesson } from '../lib/media';
  import { passage } from '../lib/passage.svelte';
  import { locale, t } from '../lib/i18n.svelte';

  import { course, type Turn } from '../lib/course.svelte';
  import { learning, type Question, type QuestionReply } from '../lib/learning.svelte';
  import { reader } from '../lib/reader.svelte';
  import { host } from '../lib/host.svelte';
  import { markdown } from '../lib/markdown';
  import { lessonStatus } from '../lib/format';
  import TurnControls from './TurnControls.svelte';
  import AttachedImages from './AttachedImages.svelte';
  import SuggestedChange from './SuggestedChange.svelte';
  import SuggestedMemory from './SuggestedMemory.svelte';

  let { question, open = $bindable(false) }: { question: Question; open?: boolean } = $props();

  const answer = $derived(course.turn(question.turn_id));
  const supplement = $derived(course.turn(question.supplement_turn_id));
  const decision = $derived(question.decision);
  const later = $derived(decision?.category === 'future' && decision.target_concept_id ? course.section(decision.target_concept_id) : undefined);
  const scheduled = $derived(learning.deferredExplanation(`web:${question.id}`));
  let node: HTMLElement | undefined = $state();
  let head: HTMLElement | undefined = $state();
  let flash = $state(false);
  // Whether the open thread's question has scrolled out of view above its answers, so a one-line strip stands in for it.
  let away = $state(false);
  let busy = $state(false);

  $effect(() => {
    if (!open) return;
    for (const id of learning.questionTurnIds(question)) course.ensureText(id);
  });

  async function retryMissing(item: QuestionReply) {
    busy = true;
    await learning.reply(question.id, {
      id: item.id, question: item.question, selection: item.selection,
    });
    busy = false;
  }

  $effect(() => {
    if (learning.focusThread !== question.id || !node || !reader.panelShown) return;
    open = true;
    // By the next frame the thread may have been drawn again, say for the section the learner went back to.
    requestAnimationFrame(() => node?.scrollIntoView({ block: 'center', behavior: scrollBehavior() }));
    flash = true;
    learning.focusThread = null;
    const timer = setTimeout(() => (flash = false), duration('highlight'));
    return () => clearTimeout(timer);
  });

  // The question scrolls away with the answers, leaving all the panel's height to them; the strip brings it back.
  $effect(() => {
    if (!open || !head) {
      away = false;
      return;
    }
    let root = head.parentElement;
    while (root && !/(auto|scroll)/.test(getComputedStyle(root).overflowY)) root = root.parentElement;
    const observer = new IntersectionObserver(
      ([entry]) => (away = !entry.isIntersecting && !!entry.rootBounds && entry.boundingClientRect.bottom <= entry.rootBounds.top),
      { root },
    );
    observer.observe(head);
    return () => observer.disconnect();
  });

  function backToQuestion() {
    node?.scrollIntoView({ block: 'start', behavior: scrollBehavior() });
  }

  async function choose(choice: 'accept' | 'decline') {
    if (busy) return;
    busy = true;
    await learning.choose(question.id, choice);
    busy = false;
  }

  function previewLater() {
    if (panelCoversLesson()) reader.panelOpen = false;
    course.view(later!.id);
  }

  // The learner's own highlights and notes on this thread's answers.
  const threadTurns = $derived(new Set(learning.questionTurnIds(question)));
  const mine = $derived(learning.annotations.filter((a) => a.turn_id && threadTurns.has(a.turn_id)));
  const noted = $derived(mine.filter((a) => a.note));

  // A long list stays scannable: each thread shows a one-line summary until it is opened.
  // While a reply is written the header shows it with its Pause instead (`writing`).
  const summary = $derived.by((): { label: string; tone: string } => {
    if (answer && answer.status !== 'completed') return { label: t(lessonStatus[answer.status].label), tone: lessonStatus[answer.status].tone };
    if (supplement && supplement.status !== 'completed') return { label: t(lessonStatus[supplement.status].label), tone: lessonStatus[supplement.status].tone };
    if (question.from_sender) return { label: t("From the shared course"), tone: 'plain' };
    if (question.status === 'suggested') return { label: t("Foundation suggested"), tone: 'caution' };
    if (scheduled?.status === 'pending') return { label: t("Explanation pending"), tone: 'accent' };
    if (scheduled?.status === 'resolved') return { label: t("Explained"), tone: 'good' };
    return { label: answer ? t("Answered") : t("Not started"), tone: 'plain' };
  });
  const followUps = $derived(question.replies?.length ?? 0);
  // The reply being written, the answer, a follow-up or the supplement: its Stop sits by the Answering chip.
  const writing = $derived(learning.questionTurnIds(question).map((id) => course.turn(id)).find((turn) => turn?.status === 'running'));
</script>

<!-- Every question the learner asks reads the same way, quote first, so a follow-up looks like the question that opened the thread. -->
{#snippet answered(turn: Turn)}
  {@const text = course.texts.get(turn.id)}
  {#if text}
    <div class="prose answer" data-turn-id={turn.id} use:passage={{ section: turn.section_id, anchor: { turn_id: turn.id } }} use:markdown={{ passage: true, language: locale.language, text, refs: course.refs.get(turn.id) ?? [], onSource: (r) => reader.openSource(r), streaming: turn.status === 'running' }}></div>
  {/if}
  {#if turn.status !== 'completed' && turn.status !== 'running'}
    <div class="state">
      <TurnControls {turn} chip={false} regenerateLabel={t("Regenerate answer")} />
    </div>
  {/if}
  <SuggestedMemory entries={learning.suggestedBy([turn.id])} />
  {#if host.offer.learn && host.offer.studio !== false}<SuggestedChange turnId={turn.id} />{/if}
{/snippet}

<!-- A question that came with a shared course (ADR 0020) takes no follow-ups: a passage asked about in it starts a new question. -->
<article class="thread" class:flash class:open id="thread-{question.id}" bind:this={node} data-question-id={question.from_sender ? undefined : question.id}>
  <div class="head" bind:this={head}>
    <button
      class="toggle btn btn-round btn-mini btn-quiet"
      aria-expanded={open}
      aria-controls="thread-body-{question.id}"
      aria-label={open ? t("Collapse question") : t("Expand question")}
      onclick={() => (open = !open)}
    ><Icon icon={open ? ChevronDown : ChevronRight} size={16} /></button>
    <!-- The whole summary opens the thread; the toggle button is the keyboard-accessible control. -->
    <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
    <div class="summary" onclick={(event) => (event.target as Element).closest('button') || (open = true)}>
      <div class="asked" class:card={open}>
        {#if open && question.selection}<blockquote class="prose asked-passage" use:markdown={{ passage: false, language: locale.language, text: question.selection }}></blockquote>{/if}
        <div class="prose title" role="heading" aria-level="4" aria-label={question.question} use:markdown={{ passage: false, language: locale.language, text: question.question }}></div>
        {#if open}<AttachedImages images={question.images ?? []} small />{/if}
      </div>
      <p class="meta">
        {#if writing}
          <TurnControls turn={writing} label={t("Answering")} stopLabel={writing.id === supplement?.id ? t("Stop supplement") : undefined} />
        {:else}
          <span class="chip chip-{summary.tone}">{summary.label}</span>
        {/if}
        {#if !open && question.images?.length}<span>{question.images.length === 1 ? t("1 image") : t("{count} images", { count: question.images.length })}</span>{/if}
        {#if followUps}<span>{followUps === 1 ? t("1 follow-up") : t("{count} follow-ups", { count: followUps })}</span>{/if}
        {#if noted.length}
          <button class="your-notes" onclick={(e) => (e.stopPropagation(), learning.showAnnotation(noted[0].id))}>
            <span aria-hidden="true"><Icon icon={Pencil} size={12} /></span> {noted.length === 1 ? t("1 note") : t("{count} notes", { count: noted.length })}
          </button>
        {/if}
      </p>
    </div>
  </div>

  {#if open}
  <div class="body" id="thread-body-{question.id}" transition:fold>
  <!-- Takes no room in the thread, so the answers never move when it appears. -->
  <div class="pin">
    {#if away}
      <button class="pin-bar" onclick={backToQuestion} title={t("Back to the question")}>
        <span class="pin-title" use:markdown={{ passage: false, language: locale.language, text: question.question }}></span>
      </button>
    {/if}
  </div>
  {#if answer}{@render answered(answer)}{/if}

  <!-- How the teacher placed the question on the route is its own reasoning; the learner sees only what it changes. -->
  {#if later}
    <p class="later">
      {#if scheduled?.status === 'resolved'}
        {t("Explained in full in {section}.", { section: later.title })}
      {:else}
        {t("The full explanation is saved for {section}.", { section: later.title })}
      {/if}
      {#if later.id !== course.viewingId}
        <button class="btn btn-quiet btn-small btn-flush" onclick={previewLater}>{t("Look at that section")}</button>
      {/if}
    </p>
  {/if}

  {#if question.status === 'suggested' && decision}
    {@const [before, after] = t("The teacher suggests studying a foundation first: {goal}. The lesson pauses while you do.").split('{goal}')}
    <div class="suggest">
      <p>{before}<strong>{decision.supplement_goal}</strong>{after}</p>
      {#if host.offer.learn}
        <div class="row">
          <button class="btn btn-small btn-primary" disabled={busy} onclick={() => choose('accept')}>{t("Study the foundations first")}</button>
          <button class="btn btn-small" disabled={busy} onclick={() => choose('decline')}>{t("Continue current topic")}</button>
        </div>
      {/if}
    </div>
  {/if}

  {#if supplement}
    {@const supplementText = course.texts.get(supplement.id)}
    <section class="supplement" aria-label={t("Foundation supplement")}>
      <p class="supplement-status">
        {t("Foundation:")} {decision?.supplement_goal}
      </p>
      {#if supplementText}
        <div class="prose" data-turn-id={supplement.id} use:passage={{ section: supplement.section_id, anchor: { turn_id: supplement.id } }} use:markdown={{ passage: true, language: locale.language, text: supplementText, refs: course.refs.get(supplement.id) ?? [], onSource: (r) => reader.openSource(r), streaming: supplement.status === 'running' }}></div>
      {/if}
      {#if supplement.status !== 'completed' && supplement.status !== 'running'}
        <div class="state">
          <TurnControls turn={supplement} regenerateLabel={t("Regenerate supplement")} />
        </div>
      {/if}
    </section>
  {/if}

  {#each question.replies ?? [] as item (item.id)}
    {@const turn = course.turn(item.turn_id)}
    <section class="reply">
      <div class="asked card">
        {#if item.selection}<blockquote class="prose asked-passage" use:markdown={{ passage: false, language: locale.language, text: item.selection }}></blockquote>{/if}
        <div class="prose title" use:markdown={{ passage: false, language: locale.language, text: item.question }}></div>
        <AttachedImages images={item.images ?? []} small />
      </div>
      {#if turn}
        {@render answered(turn)}
      {:else}
        <div class="state">
          <p class="decision">{t("This reply did not start. Try again.")}</p>
          {#if host.offer.learn}
            <button class="btn btn-small" disabled={busy} onclick={() => retryMissing(item)}>{t("Regenerate answer")}</button>
          {/if}
        </div>
      {/if}
    </section>
  {/each}

  </div>
  {/if}
</article>

<style>
  /* A plain arrow, as the panel's close button is plain: it says whether the question is open, with no wash. */
  .toggle.toggle {
    background: transparent;
    color: var(--pencil);
  }

  .toggle.toggle:hover {
    color: var(--ink);
  }

  .head {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    gap: 0.3rem;
    align-items: start;
  }

  .summary {
    display: grid;
    gap: 0.3rem;
    cursor: pointer;
  }

  /* Collapsed, a thread is one row of a list; open, its question reads like every follow-up below it. */
  .thread:not(.open) .asked {
    padding: 0;
    background: none;
  }

  .thread:not(.open) .title {
    display: -webkit-box;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }

  .meta {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.2rem 0.6rem;
    font-size: var(--step--1);
    color: var(--pencil);
  }

  /* Stop is no taller than the chip beside it, so the answer does not move up when it goes. */
  .meta :global(.turn-controls .btn) {
    min-height: 0;
    padding-block: 0.1rem;
  }

  .body {
    display: grid;
    gap: 0.6rem;
    padding-left: 1.7rem;
  }

  .your-notes { padding: 0; border: 0; background: none; color: var(--mine); font: inherit; font-weight: 600; cursor: pointer; }

  /* An open thread's question lines up with its follow-ups, clear of the panel's close button. */
  .thread.open .head {
    padding-right: 2.2rem;
  }

  /* Once an open thread's question scrolls away, one line of it stays at the top of the panel, clear of its close button. */
  .pin {
    position: sticky;
    top: 0;
    z-index: 1;
    height: 0;
    margin-bottom: -0.6rem;
  }

  .pin-bar {
    position: absolute;
    top: 0;
    left: -1.7rem;
    right: 0;
    display: block;
    padding: 0.4rem 2.2rem 0.45rem 0.75rem;
    border: 0;
    border-radius: 0 0 var(--radius) var(--radius);
    background: linear-gradient(var(--accent-wash), var(--accent-wash)), var(--sheet);
    box-shadow: 0 0 0 0.4rem var(--sheet);
    color: var(--ink);
    font: inherit;
    font-weight: 600;
    text-align: left;
    cursor: pointer;
    animation: enter-fade var(--quick) var(--ease-out);
  }

  .pin-title {
    display: block;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
  }

  .pin-title :global(p) {
    display: inline;
  }

  .reply {
    animation: enter-rise var(--settle) var(--ease-out);
    display: grid;
    gap: 0.6rem;
    margin-top: 1rem;
  }

  /* What the learner asked reads apart from the teacher's answers. */
  .asked {
    display: grid;
    gap: 0.4rem;
    padding: 0.55rem 0.75rem 0.6rem;
  }

  /* Follow-ups keep the open thread's inset for the panel's close button, so every question box lines up. */
  .reply .asked {
    margin-right: 2.2rem;
  }

  .thread {
    border-radius: 2px;
    display: grid;
    gap: 0.6rem;
    padding-bottom: 0.8rem;
    border-bottom: 1px solid var(--rule);
  }

  .title {
    font-family: var(--sans);
    font-size: var(--step-0);
    font-weight: 600;
    line-height: 1.45;
  }

  .answer,
  .supplement .prose {
    font-size: 1rem;
    line-height: 1.65;
  }

  /* An answer's headings organise it; they should not outrank the question it answers. */
  .answer :global(h1),
  .answer :global(h2),
  .supplement .prose :global(h1),
  .supplement .prose :global(h2) {
    font-size: var(--step-1);
  }

  .answer :global(h3),
  .answer :global(h4),
  .supplement .prose :global(h3),
  .supplement .prose :global(h4) {
    font-size: var(--step-0);
  }

  .state,
  .row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.4rem;
  }

  .decision {
    font-size: var(--step--1);
    color: var(--pencil);
  }

  .later {
    animation: enter-fade var(--settle) var(--ease-out);
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.2rem 0.5rem;
    font-size: var(--step--1);
    color: var(--accent);
  }

  .suggest {
    animation: enter-rise var(--settle) var(--ease-out);
    display: grid;
    gap: 0.5rem;
    padding: 0.7rem 0.8rem;
    border-radius: var(--radius);
    background: var(--accent-wash);
    font-size: var(--step-0);
  }

  .supplement {
    display: grid;
    gap: 0.5rem;
    padding-left: 0.8rem;
    border-left: 2px solid var(--accent);
  }

  .supplement-status {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.4rem;
    font-size: var(--step--1);
    font-weight: 600;
    color: var(--ink-soft);
  }
</style>
