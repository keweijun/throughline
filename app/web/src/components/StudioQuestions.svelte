<script lang="ts">
  import { questionText } from '../lib/markdown';

  import { t } from '../lib/i18n.svelte';
  import { course as app } from '../lib/course.svelte';
  import { questionId, replyText, studio, type AsyncQuestion } from '../lib/studio.svelte';

  /**
   * Questions Codex asks in a message, as Codex's app shows them (its async user input): each with its options to
   * click and a line for an answer in the learner's own words. The answers go back as a message, which starts Codex's
   * next turn, or joins the running one. Answered questions show their answer; only the latest turn's can be answered.
   */
  let { item, questions, current }: { item: string; questions: AsyncQuestion[]; current: boolean } = $props();

  const ids = $derived(questions.map((_, i) => questionId(item, i)));
  const given = $derived(ids.map((id) => studio.replies.get(id)));
  const open = $derived(current && given.some((g) => g === undefined));
  const chosen: Record<number, string> = $state({});
  const other: Record<number, string> = $state({});
  let busy = $state(false);

  const answer = (i: number) => (chosen[i] === '__other' ? other[i]?.trim() : chosen[i]) ?? '';
  const ready = $derived(questions.some((_, i) => given[i] === undefined && answer(i)));

  async function reply(event: SubmitEvent) {
    event.preventDefault();
    if (busy || !ready) return;
    const replies = questions.flatMap((question, i) =>
      given[i] === undefined && answer(i) ? [{ questionItemId: ids[i], question: question.title, answer: answer(i) }] : [],
    );
    busy = true;
    try {
      await studio.send({ text: replyText(replies), elements: [], skills: [], mentions: [], images: [] });
    } catch (e) {
      app.error = e instanceof Error ? e.message : String(e);
    }
    busy = false;
  }
</script>

<form class="questions card" class:open aria-label={t('Codex has a question')} onsubmit={reply}>
  {#each questions as question, i (i)}
    <fieldset disabled={!open || given[i] !== undefined}>
      <legend use:questionText={question.title}></legend>
      {#if given[i] !== undefined}
        <p class="given" use:questionText={given[i] ?? ''}></p>
      {:else if open}
        {#each question.options ?? [] as option (option)}
          <label class="option">
            <input type="radio" name={`q-${item}-${i}`} value={option} bind:group={chosen[i]} />
            <span use:questionText={option}></span>
          </label>
        {/each}
        {#if question.options?.length}
          <label class="option">
            <input type="radio" name={`q-${item}-${i}`} value="__other" bind:group={chosen[i]} />
            <span>{t('Other')}</span>
          </label>
        {/if}
        {#if !question.options?.length || chosen[i] === '__other'}
          <input
            class="answer"
            type="text"
            aria-label={question.title}
            placeholder={question.options?.length ? t('Something else') : t('Your answer')}
            bind:value={other[i]}
            oninput={() => other[i]?.trim() && (chosen[i] = '__other')}
          />
        {/if}
      {:else}
        <p class="given">{t('Not answered')}</p>
      {/if}
    </fieldset>
  {/each}
  {#if open}
    <div class="actions"><button class="btn btn-small btn-primary" aria-busy={busy} disabled={busy || !ready}>{t('Answer')}</button></div>
  {/if}
</form>

<style>
  .questions {
    animation: enter-rise var(--settle) var(--ease-out);
    display: grid;
    gap: 0.6rem;
    padding: 0.7rem 0.8rem;
    font-size: var(--step--1);
    transition:
      border-color var(--settle) var(--ease-out),
      background-color var(--settle) var(--ease-out);
  }

  /* Waiting for the learner: raised paper with an accent edge, noticed without the colour of a warning. */
  .questions.open {
    border-color: var(--rule);
    border-left: 3px solid var(--accent);
    border-radius: var(--radius);
    background: var(--raised);
    box-shadow: var(--shadow-card);
  }

  fieldset {
    display: grid;
    gap: 0.35rem;
    min-width: 0;
    margin: 0;
    padding: 0;
    border: 0;
  }

  legend {
    padding: 0;
    margin-bottom: 0.35rem;
    font-weight: 600;
  }

  .option {
    display: flex;
    align-items: baseline;
    gap: 0.45rem;
    cursor: pointer;
  }

  .given {
    animation: enter-fade var(--settle) var(--ease-out);
    margin: 0;
    color: var(--ink-soft);
  }

  .answer {
    font-size: var(--step--1);
  }

  /* The answer button on the right, where the learner's eye ends after the last question. */
  .actions {
    display: flex;
    justify-content: flex-end;
  }
</style>
