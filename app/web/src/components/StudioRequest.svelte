<script lang="ts">
  import { t } from '../lib/i18n.svelte';
  import { course as app } from '../lib/course.svelte';
  import { QuestionProgress, type PagedQuestion } from '../lib/questionProgress.svelte';
  import { studio, type StudioRequest } from '../lib/studio.svelte';
  import QuestionPager from './QuestionPager.svelte';

  /**
   * Something Codex is waiting on: an approval (a command, file changes, more access) or questions. As in Codex, Enter
   * approves and Escape declines; the approve button takes focus when the request arrives, so either key works at once.
   */
  let { request, focus = false }: { request: StudioRequest; focus?: boolean } = $props();

  type Decision = 'accept' | 'acceptForSession' | 'decline';
  let pending = $state<Decision | 'reply' | null>(null);
  const busy = $derived(pending !== null);
  let approve = $state<HTMLButtonElement>();
  const progress = new QuestionProgress();
  const questions = $derived(
    request.method === 'item/tool/requestUserInput'
      ? request.params.questions.map((q): PagedQuestion => ({ id: q.id, header: q.header, title: q.question, options: q.options ?? [], other: q.isOther, secret: q.isSecret }))
      : [],
  );

  $effect(() => {
    if (focus && approve) approve.focus();
  });

  const title = $derived(
    request.method === 'item/commandExecution/requestApproval'
      ? t('Codex wants to run a command')
      : request.method === 'item/fileChange/requestApproval'
        ? t('Codex wants to change files')
        : request.method === 'item/permissions/requestApproval'
          ? t('Codex asks for more access')
          : t('Codex has a question'),
  );

  async function decide(decision: Decision) {
    if (busy) return;
    pending = decision;
    try {
      await studio.answer(request, { decision });
    } catch (e) {
      app.error = e instanceof Error ? e.message : String(e);
    }
    pending = null;
  }

  async function reply() {
    if (busy) return;
    const answers: Record<string, string[]> = {};
    for (const question of questions) {
      const answer = progress.answer(question);
      answers[question.id] = answer ? [answer] : [];
    }
    pending = 'reply';
    try {
      await studio.answer(request, { answers });
    } catch (e) {
      app.error = e instanceof Error ? e.message : String(e);
    }
    pending = null;
  }

  function keys(event: KeyboardEvent) {
    if (event.key === 'Escape' && request.method !== 'item/tool/requestUserInput') {
      event.preventDefault();
      event.stopPropagation();
      void decide('decline');
    }
  }
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<section class="request studio-prompt" aria-label={title} onkeydown={keys} role="group">
  <h3>{title}</h3>
  {#if request.method === 'item/tool/requestUserInput'}
    <QuestionPager {questions} {progress} {busy} allowEmpty onsubmit={() => void reply()} />
  {:else}
    {#if request.params.reason}<p>{request.params.reason}</p>{/if}
    {#if request.method === 'item/commandExecution/requestApproval' && request.params.command}
      <pre><code>{request.params.command}</code></pre>
    {/if}
    {#if request.params.grantRoot}<p>{t("Write access to {folder}", { folder: request.params.grantRoot })}</p>{/if}
    <div class="actions">
      <button bind:this={approve} class="btn btn-small btn-primary" aria-busy={pending === 'accept'} disabled={busy} onclick={() => decide('accept')} title={t("Enter")}>{t("Approve")}</button>
      <button class="btn btn-small" aria-busy={pending === 'acceptForSession'} disabled={busy} onclick={() => decide('acceptForSession')}>{t("Approve for this chat")}</button>
      <button class="btn btn-small btn-quiet" aria-busy={pending === 'decline'} disabled={busy} onclick={() => decide('decline')} title={t("Esc")}>{t("Decline")}</button>
    </div>
  {/if}
</section>

<style>
  h3 {
    font-size: var(--step--1);
    font-weight: 600;
  }

  p {
    margin: 0;
    color: var(--ink-soft);
  }

  pre {
    margin: 0;
    padding: 0.45rem 0.6rem;
    border-radius: var(--radius);
    background: var(--raised);
    font-size: var(--step--2);
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }

  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: 0.4rem;
  }
</style>
