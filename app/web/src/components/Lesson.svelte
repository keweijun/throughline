<script lang="ts">
  import Icon from './Icon.svelte';
  import { Pencil, QuestionMark } from 'lucide';
  import { locale, t, diagnostic } from '../lib/i18n.svelte';
  import { onMount } from 'svelte';
  import { typesetTurn, course as app, type Turn } from '../lib/course.svelte';
  import { passagesOf } from '../lib/quotes';
  import { learning } from '../lib/learning.svelte';
  import { seen } from '../lib/seen.svelte';
  import { whenNear } from '../lib/inview';
  import { markdown, RENDERED, questionText as formulas } from '../lib/markdown';
  import { mark, clear, annotationPassage } from '../lib/highlight';
  import { reader } from '../lib/reader.svelte';
  import { fold } from '../lib/motion';
  import { scrollStage, stageHeight, stageOffset, stageScroll } from '../lib/stage';
  import { scrollBehavior } from '../lib/motion';
  import TurnControls from './TurnControls.svelte';
  import WaitingReply from './WaitingReply.svelte';
  import CheckQuestion from './CheckQuestion.svelte';
  import SuggestedChange from './SuggestedChange.svelte';
  import SuggestedMemory from './SuggestedMemory.svelte';
  import Hint from './Hint.svelte';
  import HoverCard, { HoverTimer } from './HoverCard.svelte';
  import { host } from '../lib/host.svelte';

  // Today's lesson turn (web/src/components/Lesson.svelte) over the live copy. Its text is a body: loaded with the
  // section, streamed in while it runs. A suggested course change is handed to Studio. Passage notes, suggested memory,
  // hints and earlier attempts come with their lanes.
  let { turn }: { turn: Turn } = $props();

  // A lesson is typeset once it comes within about a screen of the view, after the page's first frame and one lesson
  // per frame, so opening a section costs what is on screen rather than every lesson it holds. Until then it keeps the
  // height its text will take, so typesetting it does not move what the learner is reading.
  let element: HTMLElement;
  let body: HTMLElement | undefined = $state();
  let painted = $state(false);
  onMount(() => whenNear(element, () => void typesetTurn().then(() => (painted = true))));
  const stored = $derived(app.texts.get(turn.id));
  const text = $derived(painted ? stored : undefined);
  $effect(() => {
    if (painted && text === undefined) app.ensureText(turn.id);
  });
  // About 70 characters to a line of the reading measure, each line 1.72 of the reading size.
  const reserved = $derived(!painted && stored ? `calc(${Math.ceil(stored.length / 70)} * 1.72 * var(--reading))` : undefined);
  const lessons = $derived(app.lessons(turn.section_id));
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
  // A section's lesson goes on only at the learner's position; a section they are previewing shows it read-only. A
  // lesson a New lesson replaced (ADR 0023) is kept only to read.
  const replaced = $derived(app.replaced(turn));
  const here = $derived(host.offer.learn && !replaced && !turn.chapter_id && turn.section_id === app.currentId);
  // Continue is offered under the latest step once it is complete and the plan has steps left.
  const continues = $derived(here && !!step && turn.status === 'completed' && planned.length > 0 && !planned.some((s) => s.turn_id));
  let continuing = $state(false);
  // A check stays answerable until the next step starts; continuing without answering leaves it unanswered.
  const entry = $derived(step ? step.lesson.steps[step.number - 1] : null);
  const question = $derived(entry?.has_check ? app.check(entry.lesson_id, entry.position) : undefined);
  const check = $derived(
    question && turn.status === 'completed' && (entry!.answer || (host.offer.learn && !replaced && !planned.some((s) => s.turn_id))) ? question : null,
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
    scrollStage(top, scrollBehavior());
  }

  const asked = $derived(
    learning.questions.flatMap((q) => [
      ...passagesOf(q).filter((p) => (p.turn_id ?? (p.task_id || p.source || q.passages?.length ? null : q.main_turn_id)) === turn.id),
      ...(q.replies ?? []).flatMap((r) => passagesOf(r).filter((p) => p.turn_id === turn.id)),
    ].map((p) => ({ text: p.text, id: q.id }))),
  );
  const mine = $derived(learning.annotations.filter((a) => a.turn_id === turn.id && a.passage));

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
    void text;
    const origin = body.getBoundingClientRect().top;
    const found: Row[] = [];
    const place = (range: Range | null, add: (row: Row) => void) => {
      if (!range) return;
      const top = Math.round(range.getClientRects()[0]?.top - origin);
      let row = found.find((r) => Math.abs(r.top - top) < 24);
      if (!row) found.push((row = { top, questions: [], notes: [] }));
      add(row);
    };
    mark('asked', turn.id, body, asked).forEach((range, i) => place(range, (row) => row.questions.includes(asked[i].id) || row.questions.push(asked[i].id)));
    mark('mine', turn.id, body, mine.map(annotationPassage)).forEach((range, i) => {
      if (mine[i].note) place(range, (row) => row.notes.push(mine[i].id));
    });
    rows = found;
    return () => {
      clear('asked', turn.id);
      clear('mine', turn.id);
    };
  });

  const noteText = (id: string) => learning.annotations.find((a) => a.id === id)?.note ?? '';
  const questionText = (id: string) => learning.questions.find((q) => q.id === id)?.question ?? '';

  // A margin marker previews what it opens in a hover card, as a highlighted passage does.
  let peek = $state<{ kind: 'notes' | 'questions'; ids: string[]; rect: DOMRect } | null>(null);
  const peekTimer = new HoverTimer(() => (peek = null));
  function peekAt(event: Event, kind: 'notes' | 'questions', ids: string[]) {
    const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
    peekTimer.enter(!!peek, () => (peek = { kind, ids, rect }), event.type === 'focus');
  }

  function openThread(id: string) {
    learning.focusThread = id;
    reader.openPanel('questions');
  }
</script>

<section
  bind:this={element}
  class="lesson"
  class:step={!!step}
  id="turn-{turn.id}"
  data-turn-id={turn.id}
  data-streaming={turn.status === 'running' ? '' : undefined}
  aria-label={step ? position : units.length > 1 ? t('Lesson {number}', { number }) : t('Lesson')}
>
  <div class="meta">
    {#if units.length > 1}<span class="number">{t('Lesson {number}', { number })}</span>{/if}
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
    {#if host.slots.turnFailure}
      <host.slots.turnFailure {turn} />
    {:else}
      <p class="error error-message">{diagnostic(turn.error)}</p>
    {/if}
  {/if}

  {#if text}
    <div class="notes" aria-label={t("Questions and notes on this lesson")}>
      {#each rows as row}
        <div class="markers" style:top="{row.top}px">
          {#if row.notes.length}
            <div class="marker">
              <button
                class="note passage-mark mine"
                onclick={() => (peekTimer.close(), learning.showAnnotation(row.notes[0]))}
                onpointerenter={(e) => peekAt(e, 'notes', row.notes)}
                onpointerleave={() => peekTimer.leave()}
                onfocus={(e) => peekAt(e, 'notes', row.notes)}
                onblur={() => peekTimer.close()}
                aria-label={t("Open your note on this passage")}
              >
                <Icon icon={Pencil} size={12} />{#if row.notes.length > 1}<sup>{row.notes.length}</sup>{/if}
              </button>
            </div>
          {/if}
          {#if row.questions.length}
            <div class="marker">
              <button
                class="note passage-mark"
                onclick={() => (peekTimer.close(), openThread(row.questions[0]))}
                onpointerenter={(e) => peekAt(e, 'questions', row.questions)}
                onpointerleave={() => peekTimer.leave()}
                onfocus={(e) => peekAt(e, 'questions', row.questions)}
                onblur={() => peekTimer.close()}
                aria-label={t("Open your question about this passage")}
              >
                <Icon icon={QuestionMark} size={16} />{#if row.questions.length > 1}<sup>{row.questions.length}</sup>{/if}
              </button>
            </div>
          {/if}
        </div>
      {/each}
    </div>
    {#if peek}
      <HoverCard anchor={peek.rect}>
        <p class="hc-label">
          {peek.kind === 'notes'
            ? peek.ids.length > 1 ? t('{count} notes on this passage', { count: peek.ids.length }) : t("Your note on this passage")
            : peek.ids.length > 1 ? t('{count} questions about this passage', { count: peek.ids.length }) : t('Your question about this passage')}
        </p>
        {#each peek.ids as id (id)}<p class="hc-entry" use:formulas={peek.kind === 'notes' ? noteText(id) : questionText(id)}></p>{/each}
      </HoverCard>
    {/if}
    <div
      class="prose lesson-body"
      bind:clientWidth={width}
      bind:this={body}
      use:markdown={{ passage: true, language: locale.language, text, refs: app.refs.get(turn.id) ?? [], onSource: (ref) => (seen.mark('hint-citation'), reader.openSource(ref)), streaming: turn.status === 'running' }}
    ></div>
  {:else if turn.status === 'running'}
    <WaitingReply {turn} />
  {:else if text === undefined}
    <p class="waiting opening-line" aria-busy="true" style:min-height={reserved}></p>
  {/if}

  <SuggestedMemory entries={learning.suggestedBy([turn.id])} />
  {#if host.offer.learn && host.offer.studio !== false}<SuggestedChange turnId={turn.id} />{/if}
  {#if turn.status === 'completed' && text}
    <Hint id="select-passage">{t('Select any passage in the lesson to ask about it, highlight it or add a note.')}</Hint>
    {#if app.refs.get(turn.id)?.length}
      <Hint id="citation">{t('Point at a citation to preview what it cites; click it to open the page beside the lesson.')}</Hint>
    {/if}
  {/if}

  {#if check && step && entry}
    <div class="check-slot" out:fold>
      <CheckQuestion lessonId={step.lesson.id} turnId={turn.id} {check} answer={entry.answer ?? undefined} more={planned.length > 0} oncorrect={next} />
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
        <button id="continue-step" class="btn btn-primary" data-action="continue-lesson" onclick={next} disabled={continuing || !!app.runningLesson}>{t("Continue")}</button>
        {#if app.runningLesson}<span class="hint">{t("Another lesson is being written. Stop it first.")}</span>{/if}
      </div>
    </div>
  {/if}

  {#if (learning.attempts.get(turn.id) ?? []).length}
    <details class="attempts">
      <summary>{t('Earlier unfinished attempts')}</summary>
      {#each learning.attempts.get(turn.id) ?? [] as attempt}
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

  .note {
    position: relative;
    width: var(--control-mini);
    height: var(--control-mini);
    padding: 0;
    cursor: pointer;
    transition: transform var(--quick) var(--ease-out);
  }

  .note:hover,
  .note:focus-visible {
    transform: scale(1.05);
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
    }
  }

  .meta {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.6rem;
    /* As tall as the Stop button, so the text does not move up when the step finishes and the button goes. */
    min-height: var(--control-small);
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
    animation: enter-fade var(--settle) var(--ease-out);
    color: var(--ink-soft);
  }

  /* Holds the check's own margin inside it, so folding it away starts from the height it has. */
  .check-slot {
    display: flow-root;
  }

  /* The steps still to come on the left, Continue on the right, halfway down the box however many steps there are. */
  .next {
    animation: enter-rise var(--settle) var(--ease-out);
    display: flex;
    flex-wrap: wrap;
    align-items: center;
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
    margin-bottom: 1rem;
    padding: 0.6rem 0.8rem;
    border-radius: var(--radius);
    background: var(--danger-wash);
  }

  /* Set like the lesson's text, which takes its place. */
  .waiting {
    animation: enter-fade var(--settle) var(--ease-out);
    font-family: var(--serif);
    font-style: italic;
    color: var(--pencil);
    font-size: var(--reading);
    line-height: 1.72;
  }

  /* The first words fade in where the waiting lines were rather than replacing them at once. */
  .lesson-body {
    animation: enter-fade var(--settle) var(--ease-out);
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
