<script lang="ts">
  import { locale, t, diagnostic } from '../lib/i18n.svelte';
  import { app } from '../lib/store.svelte';
  import { markdown, RENDERED } from '../lib/markdown';
  import { mark, clear, annotationPassage } from '../lib/highlight';
  import { fold } from '../lib/motion';
  import { scrollStage, stageHeight, stageOffset, stageScroll } from '../lib/stage';
  import { prefersReducedMotion } from 'svelte/motion';
  import type { Turn } from '../lib/types';
  import TurnControls from './TurnControls.svelte';
  import CheckQuestion from './CheckQuestion.svelte';
  import SuggestedChange from './SuggestedChange.svelte';
  import SuggestedMemory from './SuggestedMemory.svelte';
  import Hint from './Hint.svelte';

  let { turn }: { turn: Turn } = $props();

  let body: HTMLElement | undefined = $state();
  const lessons = $derived(app.lessons(turn.concept_id));
  // A stepped lesson (ADR 0009) counts once among the section's lessons, however many steps it has.
  const step = $derived(app.stepOf(turn.id));
  const units = $derived([...new Set(lessons.map((l) => app.stepOf(l.id)?.lesson.id ?? l.id))]);
  const number = $derived(units.indexOf(step?.lesson.id ?? turn.id) + 1);
  const planned = $derived(step ? step.lesson.steps.slice(step.number) : []);
  // The teacher plans the steps in the first step's reply; until it ends, the lesson holds one placeholder step named
  // after the section, so the first step is not given a count or a title that would change under the learner.
  const unplanned = $derived(!!step && step.number === 1 && step.lesson.steps.length === 1 && turn.status === 'running');
  const position = $derived(
    !step ? '' : unplanned ? t('Step {number}', { number: 1 }) : t('Step {number} of {total}', { number: step.number, total: step.lesson.steps.length }),
  );
  // A section's lesson goes on only at the learner's position; a section they are previewing shows it read-only, and so
  // does a chapter recap from before key points replaced them (ADR 0024). A lesson a New lesson replaced (ADR 0023) is
  // kept only to read.
  const replaced = $derived(app.replaced(turn));
  const here = $derived(!replaced && !turn.chapter_id && turn.concept_id === app.currentId);
  // Continue is offered under the latest step once it is complete and the plan has steps left.
  const continues = $derived(
    here && !!step && turn.status === 'completed' && planned.length > 0 && !planned.some((s) => s.turn_id),
  );
  let continuing = $state(false);
  // A check stays answerable until the next step starts; continuing without answering leaves it unanswered.
  const entry = $derived(step ? step.lesson.steps[step.number - 1] : null);
  const check = $derived(
    entry?.check && turn.status === 'completed' && (entry.answer || (!replaced && !planned.some((s) => s.turn_id))) ? entry.check : null,
  );

  // Continuing folds away what closes this step (the plan and Continue, an unanswered check), then brings the next
  // step up to where the reading starts.
  let revealing = false;

  async function next() {
    if (!step || continuing || !continues || app.runningLesson) return;
    continuing = revealing = true;
    if (!(await app.continueLesson(step.lesson.id))) revealing = false;
    continuing = false;
  }

  function reveal() {
    if (!revealing || !step) return;
    revealing = false;
    const id = step.lesson.steps[step.number]?.turn_id;
    const element = id ? document.getElementById(`turn-${id}`) : null;
    if (!element) return;
    // Scrolled no further than the page goes, and only down: a step already near the top of the view stays put.
    const top = stageOffset(element.getBoundingClientRect().top) - parseFloat(getComputedStyle(element).scrollMarginTop || '0');
    if (top - stageScroll() < stageHeight() / 3) return;
    scrollStage(top, prefersReducedMotion.current ? 'instant' : 'smooth');
  }
  const asked = $derived(
    (app.state?.questions ?? []).filter((q) => q.selection && (q.selected_turn_id ?? q.main_turn_id) === turn.id),
  );
  const mine = $derived((app.state?.annotations ?? []).filter((a) => a.turn_id === turn.id && a.passage));

  // Margin markers sit level with the passage: one for questions asked about it, one for the learner's notes on it.
  type Row = { top: number; questions: string[]; notes: string[] };
  let rows = $state<Row[]>([]);
  let width = $state(0);
  let fonts = $state(false);
  document.fonts?.ready.then(() => (fonts = true));
  // While streaming, the body is patched a frame after the text changes; re-place markers once it is.
  let renders = $state(0);
  $effect(() => {
    if (!body) return;
    const count = () => renders++;
    body.addEventListener(RENDERED, count);
    return () => body?.removeEventListener(RENDERED, count);
  });

  $effect(() => {
    if (!body) return;
    void renders;
    void width;
    void fonts;
    const origin = body.getBoundingClientRect().top;
    const found: Row[] = [];
    const place = (range: Range | null, add: (row: Row) => void) => {
      if (!range) return;
      const top = Math.round(range.getClientRects()[0]?.top - origin);
      let row = found.find((r) => Math.abs(r.top - top) < 24);
      if (!row) found.push((row = { top, questions: [], notes: [] }));
      add(row);
    };
    mark('asked', turn.id, body, asked.map((q) => q.selection)).forEach((range, i) => place(range, (row) => row.questions.push(asked[i].id)));
    mark('mine', turn.id, body, mine.map(annotationPassage)).forEach((range, i) => {
      if (mine[i].note) place(range, (row) => row.notes.push(mine[i].id));
    });
    rows = found;
    return () => {
      clear('asked', turn.id);
      clear('mine', turn.id);
    };
  });

  const noteText = (id: string) => app.state?.annotations.find((a) => a.id === id)?.note ?? '';
  const questionText = (id: string) => app.state?.questions.find((q) => q.id === id)?.question ?? '';

  function openThread(id: string) {
    app.focusThread = id;
    app.openPanel('questions');
  }
</script>

<section
  class="lesson"
  class:step={!!step}
  id="turn-{turn.id}"
  data-turn-id={turn.id}
  aria-label={turn.id.startsWith('recap:') ? t("Chapter recap")
    : step ? position
    : units.length > 1 ? t('Lesson {number}', { number }) : t('Lesson')}
>
  <div class="meta">
    {#if turn.id.startsWith('recap:')}<span class="number">{t("Chapter recap")}</span>
    {:else if units.length > 1}<span class="number">{t('Lesson {number}', { number })}</span>{/if}
    {#if step}
      {#if !unplanned}
        <span class="steps" aria-hidden="true">
          {#each step.lesson.steps as _, index}
            <i class:filled={index < step.number}></i>
          {/each}
        </span>
      {/if}
      <span class="number step-position">{position}</span>
      {#if !unplanned}<span class="step-title">{step.lesson.steps[step.number - 1].title}</span>{/if}
      {#if step.lesson.steps[step.number - 1].added}<span class="chip chip-accent">{t("Added step")}</span>{/if}
    {/if}
    <TurnControls {turn} controls={here || turn.status === 'running'} regenerateLabel={step ? t("Regenerate step") : t("Regenerate lesson")} />
  </div>

  {#if turn.error && turn.status !== 'completed'}
    <p class="error">{diagnostic(turn.error)}</p>
  {/if}

  {#if turn.text}
    <div class="notes" aria-label={t("Questions and notes on this lesson")}>
      {#each rows as row, r}
        <div class="markers" style:top="{row.top}px">
          {#if row.notes.length}
            <div class="marker">
              <button
                class="note mine"
                onclick={() => app.showAnnotation(row.notes[0])}
                aria-label={t("Open your note on this passage")}
                aria-describedby="peek-notes-{turn.id}-{r}"
              >
                <span aria-hidden="true">✎</span>{#if row.notes.length > 1}<sup>{row.notes.length}</sup>{/if}
              </button>
              <div class="peek" role="tooltip" id="peek-notes-{turn.id}-{r}">
                <p class="peek-title">{row.notes.length > 1 ? t('{count} notes on this passage', { count: row.notes.length }) : t("Your note on this passage")}</p>
                {#each row.notes as id (id)}<p class="peek-text">{noteText(id)}</p>{/each}
              </div>
            </div>
          {/if}
          {#if row.questions.length}
            <div class="marker">
              <button
                class="note"
                onclick={() => openThread(row.questions[0])}
                aria-label={t("Open your question about this passage")}
                aria-describedby="peek-questions-{turn.id}-{r}"
              >
                <span aria-hidden="true">?</span>{#if row.questions.length > 1}<sup>{row.questions.length}</sup>{/if}
              </button>
              <div class="peek" role="tooltip" id="peek-questions-{turn.id}-{r}">
                <p class="peek-title">{row.questions.length > 1 ? t('{count} questions about this passage', { count: row.questions.length }) : t('Your question about this passage')}</p>
                {#each row.questions as id (id)}<p class="peek-text">{questionText(id)}</p>{/each}
              </div>
            </div>
          {/if}
        </div>
      {/each}
    </div>
    <div
      class="prose lesson-body"
      bind:clientWidth={width}
      bind:this={body}
      use:markdown={{ passage: true, language: locale.language, text: turn.text, refs: turn.source_refs, onSource: (ref) => (app.markSeen('hint-citation'), app.openSource(ref)), streaming: turn.status === 'running' }}

    ></div>
  {:else if turn.status === 'running'}
    <p class="waiting">{t("The teacher is reading the goal and sources. Text appears here as it is written.")}</p>
  {/if}

  <SuggestedMemory entries={app.suggestedBy([turn.id])} />
  <SuggestedChange turnId={turn.id} />
  {#if turn.status === 'completed' && turn.text}
    <Hint id="select-passage">{t('Select any passage in the lesson to ask about it, highlight it or add a note.')}</Hint>
    {#if turn.source_refs?.length}
      <Hint id="citation">{t('Point at a citation to see the text it cites; click it to open the page beside the lesson.')}</Hint>
    {/if}
  {/if}

  {#if check && step && entry}
    <div class="check-slot" out:fold>
      <CheckQuestion lessonId={step.lesson.id} turnId={turn.id} {check} answer={entry.answer} more={planned.length > 0} oncorrect={next} />
    </div>
  {/if}

  {#if continues}
    <div class="next" role="group" aria-label={t("Next step")} out:fold onoutroend={reveal}>
      <ol class="plan" start={step!.number + 1}>
        {#each planned as item}
          <li>{item.title}{#if item.added} <span class="chip chip-accent">{t("Added step")}</span>{/if}</li>
        {/each}
      </ol>
      <div class="row">
        <button id="continue-step" class="btn btn-primary" onclick={next} disabled={continuing || !!app.runningLesson}>{t("Continue")}</button>
        {#if app.runningLesson}<span class="hint">{t("Another lesson is being written. Stop it first.")}</span>{/if}
      </div>
    </div>
  {/if}

  {#if turn.attempts.length}
    <details class="attempts">
      <summary>{t('Earlier unfinished attempts')}</summary>
      {#each turn.attempts as attempt}
        <div class="prose attempt" use:markdown={{ passage: false, language: locale.language, text: attempt.text || t("(No text was received.)") }}></div>
      {/each}
    </details>
  {/if}
</section>

<style>
  .lesson {
    animation: enter-rise var(--settle) var(--ease-out);
    position: relative;
    scroll-margin-top: 1rem;
  }

  .notes {
    position: relative;
    height: 0;
  }

  .markers {
    position: absolute;
    right: calc(100% + 1rem);
    display: flex;
    gap: 0.3rem;
    margin-top: 0.15rem;
  }

  .marker {
    position: relative;
  }

  /* Hovering a marker previews what it opens, after a short pause so passing over it stays quiet. */
  .peek {
    position: absolute;
    top: calc(100% + 0.4rem);
    left: 0;
    z-index: 20;
    display: grid;
    gap: 0.35rem;
    width: max-content;
    max-width: 20rem;
    padding: 0.55rem 0.7rem;
    border: 1px solid var(--rule-strong);
    border-radius: var(--radius);
    background: var(--raised);
    box-shadow: var(--shadow);
    font-family: var(--sans);
    font-size: var(--step--1);
    text-align: left;
    opacity: 0;
    visibility: hidden;
    pointer-events: none;
    transition: opacity var(--quick) ease, visibility 0s linear var(--quick);
  }

  .marker:hover .peek,
  .marker:has(:focus-visible) .peek {
    opacity: 1;
    visibility: visible;
    transition: opacity var(--quick) ease 0.25s, visibility 0s linear 0.25s;
  }

  .peek-title {
    font-weight: 600;
    color: var(--pencil);
  }

  .peek-text {
    display: -webkit-box;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 4;
    line-clamp: 4;
    overflow: hidden;
    color: var(--ink);
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }

  .peek-text + .peek-text {
    padding-top: 0.35rem;
    border-top: 1px solid var(--rule);
  }

  .note {
    position: relative;
    display: grid;
    place-items: center;
    width: 1.6rem;
    height: 1.6rem;
    padding: 0;
    border: 1px solid #c9a82b;
    border-radius: 50% 50% 50% 4px;
    background: var(--marker);
    color: #2a2208;
    font-family: var(--sans);
    font-size: 0.8rem;
    font-weight: 700;
    cursor: pointer;
    transition: transform var(--quick) var(--ease-out);
  }

  .note.mine {
    border-color: var(--mine);
    background: var(--mine-wash);
    color: var(--ink);
  }

  .note:hover,
  .note:focus-visible {
    transform: scale(1.12) rotate(-6deg);
  }

  .note sup {
    position: absolute;
    top: -0.45rem;
    right: -0.45rem;
    min-width: 1rem;
    border-radius: var(--radius-pill);
    background: var(--accent);
    color: var(--on-accent);
    font-size: 0.62rem;
    line-height: 1rem;
  }

  @media (max-width: 56rem) {
    .markers {
      right: -0.6rem;
      flex-direction: column;
    }

    .note {
      width: 1.3rem;
      height: 1.3rem;
      font-size: 0.7rem;
    }
  }

  .meta {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.6rem;
    /* As tall as the Stop button, so the text does not move up when the step finishes and the button goes. */
    min-height: 1.85rem;
    margin-bottom: 0.75rem;
    font-size: var(--step--1);
    color: var(--pencil);
  }

  .meta:not(:has(> *:not(:empty))) {
    display: none;
  }

  .number {
    font-weight: 600;
  }

  .step-position {
    color: var(--accent);
    font-weight: 650;
  }

  .steps {
    display: flex;
    width: 4rem;
    gap: 3px;
  }

  .steps i {
    height: 5px;
    flex: 1;
    background: var(--rule);
    border-radius: 2px;
  }

  .steps .filled {
    background: var(--accent);
  }

  .step-title {
    animation: enter-fade var(--settle) ease;
    color: var(--ink-soft);
  }

  /* Holds the check's own margin inside it, so folding it away starts from the height it has. */
  .check-slot {
    display: flow-root;
  }

  /* The steps still to come on the left, Continue at the bottom right, where the eye ends up after reading them. */
  .next {
    animation: enter-rise var(--settle) var(--ease-out);
    display: flex;
    flex-wrap: wrap;
    align-items: flex-end;
    justify-content: space-between;
    gap: 0.75rem 1.5rem;
    margin-top: 1.75rem;
    padding: 1rem 1.1rem;
    border: 1px solid var(--rule);
    border-radius: var(--radius);
    background: var(--sheet);
    font-size: var(--step-0);
  }

  .plan {
    flex: 1 1 18rem;
    margin: 0;
    padding-left: 1.4rem;
    color: var(--ink-soft);
  }

  .plan li:first-child {
    color: var(--ink);
    font-weight: 600;
  }

  .next .row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.75rem;
    margin-left: auto;
  }

  .next .hint {
    font-size: var(--step--1);
    color: var(--pencil);
  }

  .error {
    animation: enter-rise var(--settle) var(--ease-out);
    margin-bottom: 1rem;
    padding: 0.6rem 0.8rem;
    border-radius: var(--radius);
    background: var(--danger-wash);
    color: var(--danger);
    font-size: var(--step-0);
  }

  /* Set like the lesson's first line, which takes its place: the step does not change height when the text starts. */
  .waiting {
    animation: enter-fade var(--settle) ease;
    font-family: var(--serif);
    font-style: italic;
    color: var(--pencil);
    font-size: var(--reading);
    line-height: 1.72;
  }

  /* The first words fade in where the waiting line was rather than replacing it at once. */
  .lesson-body {
    animation: enter-fade var(--settle) ease;
  }

  .attempts {
    margin-top: 1.5rem;
    font-size: var(--step-0);
    color: var(--pencil);
  }

  .attempts summary {
    cursor: pointer;
  }

  .attempt {
    margin-top: 0.75rem;
    padding-left: 1rem;
    border-left: 2px solid var(--rule);
    font-size: var(--step-0);
    color: var(--ink-soft);
  }
</style>
