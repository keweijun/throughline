<script lang="ts">
  import { ChevronLeft, ChevronRight } from 'lucide';
  import Icon from './Icon.svelte';
  import { t } from '../lib/i18n.svelte';
  import { questionText } from '../lib/markdown';
  import { OTHER, type PagedQuestion, type QuestionProgress } from '../lib/questionProgress.svelte';

  /**
   * Codex's questions one at a time, as its own app asks them: clicking an option moves to the next question, the
   * arrows go back and forth, and any question can be skipped. The last one sends them all.
   */
  let {
    questions,
    progress,
    busy = false,
    allowEmpty = false,
    onsubmit,
  }: { questions: PagedQuestion[]; progress: QuestionProgress; busy?: boolean; allowEmpty?: boolean; onsubmit: () => void } = $props();

  const uid = $props.id();
  const at = $derived(Math.min(progress.at, questions.length - 1));
  const question = $derived(questions[at]);
  const last = $derived(at === questions.length - 1);
  const answered = $derived(!!progress.answer(question));
  const ready = $derived(allowEmpty || questions.some((q) => progress.answer(q)));

  let body = $state<HTMLElement>();
  let advancing: ReturnType<typeof setTimeout> | undefined;
  $effect(() => () => clearTimeout(advancing));

  function go(to: number) {
    clearTimeout(advancing);
    if (busy || to < 0 || to >= questions.length) return;
    progress.at = to;
    // The question just left took the focus with it: carry on in the new one, at its answer if it has one.
    requestAnimationFrame(() => {
      const field = body?.querySelector<HTMLElement>('input[type="text"], input[type="password"], input:checked') ?? body?.querySelector<HTMLElement>('input');
      field?.focus({ preventScroll: true });
    });
  }

  // Only a pointer moves on by itself, after a moment to see what was picked: the arrow keys pick each option they
  // pass, so with the keyboard Enter moves on.
  function picked(event: MouseEvent) {
    if (!event.detail || last) return;
    clearTimeout(advancing);
    const from = at;
    advancing = setTimeout(() => progress.at === from && go(from + 1), 220);
  }

  function next() {
    clearTimeout(advancing);
    if (busy) return;
    if (!last) go(at + 1);
    else if (ready) onsubmit();
  }

  function enter(event: KeyboardEvent) {
    if (event.key !== 'Enter' || event.isComposing) return;
    event.preventDefault();
    next();
  }

  function own() {
    clearTimeout(advancing);
    requestAnimationFrame(() => body?.querySelector<HTMLElement>('.answer')?.focus({ preventScroll: true }));
  }
</script>

<div class="pager" bind:this={body}>
  {#key question.id}
    <div class="question" role="group" aria-labelledby="{uid}-title">
      <div class="top">
        <div class="asked">
          {#if question.header}<p class="header" use:questionText={question.header}></p>{/if}
          <p class="title" id="{uid}-title" use:questionText={question.title}></p>
        </div>
        {#if questions.length > 1}
          <div class="places">
            <button type="button" class="btn btn-quiet btn-mini btn-round" disabled={busy || at === 0} onclick={() => go(at - 1)} aria-label={t('Previous question')} title={t('Previous question')}><Icon icon={ChevronLeft} size={16} /></button>
            <span aria-label={t('Question {number} of {total}', { number: at + 1, total: questions.length })}>{at + 1} / {questions.length}</span>
            <button type="button" class="btn btn-quiet btn-mini btn-round" disabled={busy || last} onclick={() => go(at + 1)} aria-label={t('Next question')} title={t('Next question')}><Icon icon={ChevronRight} size={16} /></button>
          </div>
        {/if}
      </div>
      {#if question.options.length}
        <div class="options">
          {#each question.options as option (option.label)}
            <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
            <label class="option" onclick={picked}>
              <input type="radio" name="{uid}-{question.id}" value={option.label} disabled={busy} bind:group={progress.chosen[question.id]} onkeydown={enter} />
              <span><span use:questionText={option.label}></span>{#if option.description}<small use:questionText={option.description}></small>{/if}</span>
            </label>
          {/each}
          {#if question.other}
            <label class="option">
              <input type="radio" name="{uid}-{question.id}" value={OTHER} disabled={busy} bind:group={progress.chosen[question.id]} onchange={own} onkeydown={enter} />
              <span>{t('Other')}</span>
            </label>
          {/if}
        </div>
      {/if}
      {#if !question.options.length || progress.chosen[question.id] === OTHER}
        <input
          class="answer"
          type={question.secret ? 'password' : 'text'}
          aria-labelledby="{uid}-title"
          placeholder={question.options.length ? t('Something else') : t('Your answer')}
          disabled={busy}
          bind:value={progress.own[question.id]}
          onkeydown={enter}
        />
      {/if}
    </div>
  {/key}
  <div class="actions">
    <button type="button" class="btn btn-small" class:btn-primary={last || answered} aria-busy={busy} disabled={busy || (last && !ready)} onclick={next}>
      {last ? t('Answer') : answered ? t('Next') : t('Skip')}
    </button>
  </div>
</div>

<style>
  .pager,
  .question {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 0.6rem;
  }

  .question {
    animation: enter-fade var(--settle) var(--ease-out);
  }

  .top {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 0.75rem;
  }

  .asked {
    min-width: 0;
  }

  .header,
  .title {
    margin: 0;
  }

  .header {
    color: var(--pencil);
    font-size: var(--step--2);
  }

  .title {
    color: var(--ink);
    font-weight: 600;
    line-height: 1.5rem;
  }

  .places {
    flex: none;
    display: flex;
    align-items: center;
    gap: 0.15rem;
    color: var(--pencil);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }

  .options {
    display: grid;
    gap: 0.1rem;
    margin-inline: -0.45rem;
  }

  .option {
    display: flex;
    align-items: flex-start;
    gap: 0.5rem;
    padding: 0.3rem 0.45rem;
    border-radius: var(--radius);
    line-height: 1.25rem;
    cursor: pointer;
    transition: background-color var(--quick) var(--ease-out);
  }

  .option:hover,
  .option:has(input:checked) {
    background: var(--accent-wash);
  }

  /* Level with the first line of its label. */
  .option input {
    flex: none;
    margin-top: 0.125rem;
  }

  .option small {
    display: block;
    color: var(--pencil);
  }

  .answer {
    font-size: var(--step--1);
  }

  .actions {
    display: flex;
    justify-content: flex-end;
  }
</style>
