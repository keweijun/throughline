<script lang="ts">
  import { questionText } from '../lib/markdown';
  import { t } from '../lib/i18n.svelte';
  import { course as app } from '../lib/course.svelte';
  import { progressFor, type PagedQuestion } from '../lib/questionProgress.svelte';
  import { questionId, replyText, studio, type AsyncQuestion } from '../lib/studio.svelte';
  import QuestionPager from './QuestionPager.svelte';

  /**
   * Questions Codex asks in a message (its async user input), one at a time as Codex's app shows them. The answers go
   * back together as a message, which starts Codex's next turn, or joins the running one. Only the latest turn's can be
   * answered. Once they are, the learner's message says what was answered, so the card steps aside.
   */
  let { item, questions, current }: { item: string; questions: AsyncQuestion[]; current: boolean } = $props();

  const progress = $derived(progressFor(item));
  const paged = $derived(
    questions.map((question, i): PagedQuestion => ({ id: questionId(item, i), title: question.title, options: (question.options ?? []).map((label) => ({ label })), other: true })),
  );
  const answered = $derived(progress.sent || paged.some((q) => studio.replies.has(q.id)));
  let busy = $state(false);

  async function reply() {
    const replies = paged.map((q) => ({ questionItemId: q.id, question: q.title, answer: progress.answer(q) })).filter((r) => r.answer);
    if (busy || !replies.length) return;
    busy = true;
    try {
      await studio.send({ text: replyText(replies), elements: [], skills: [], mentions: [], images: [] });
      progress.sent = true;
    } catch (e) {
      app.error = e instanceof Error ? e.message : String(e);
    }
    busy = false;
  }
</script>

{#if current && !answered}
  <form class="questions" aria-label={t('Codex has a question')} onsubmit={(event) => event.preventDefault()}>
    <QuestionPager questions={paged} {progress} {busy} onsubmit={() => void reply()} />
  </form>
{:else if !answered}
  <details class="unanswered">
    <summary>{questions.length === 1 ? t('Question not answered') : t('{count} questions not answered', { count: questions.length })}</summary>
    <ul>
      {#each paged as question (question.id)}<li use:questionText={question.title}></li>{/each}
    </ul>
  </details>
{/if}

<style>
  /* Waiting for the learner: raised paper with an accent edge, noticed without the colour of a warning. */
  .questions {
    animation: enter-rise var(--settle) var(--ease-out);
    padding: 0.7rem 0.8rem;
    border: 1px solid var(--rule);
    border-left: 3px solid var(--accent);
    border-radius: var(--radius);
    background: var(--raised);
    box-shadow: var(--shadow-card);
    font-size: var(--step--1);
  }

  .unanswered {
    color: var(--pencil);
    font-size: var(--step--1);
  }

  .unanswered ul {
    margin: 0.35rem 0 0;
    padding-left: 1.4rem;
  }
</style>
