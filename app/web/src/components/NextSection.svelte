<script lang="ts">
  import { t } from '../lib/i18n.svelte';
  import { course as app } from '../lib/course.svelte';
  import { exerciseOpen, learning } from '../lib/learning.svelte';
  import { host } from '../lib/host.svelte';
  import { scrollStage } from '../lib/stage';
  import Preparation from './Preparation.svelte';
  import ChapterBuild from './ChapterBuild.svelte';
  import InlineConfirm from './InlineConfirm.svelte';

  let { conceptId }: { conceptId: string } = $props();

  let busy = $state(false);

  const route = $derived(app.route);
  const next = $derived(app.section(route[route.indexOf(conceptId) + 1]));
  const pending = $derived(
    learning.sectionExercises(conceptId).filter(exerciseOpen).length,
  );
  const chapter = $derived(app.chapterOf(conceptId));
  const endsChapter = $derived(!!chapter && chapter.section_ids.at(-1) === conceptId);
  const nextChapter = $derived(next ? app.chapterOf(next.id) : undefined);
  // The chapter after this one when it has no sections yet: the app (or Codex) builds it on request.
  const unbuilt = $derived.by(() => {
    const chapters = app.chapters;
    const later = chapters.slice(chapters.findIndex((c) => c.id === chapter?.id) + 1);
    return endsChapter && !next ? later.find((c) => !c.section_ids.length) : undefined;
  });
  // Until the lesson is finished, moving on stays possible but is not the suggested next step.
  const studied = $derived(app.studied(conceptId));
  const activeSupplement = $derived(learning.questions.some((q) => q.choice === 'accept' && !q.returned));
  // Moving on while a lesson step is being written stops it, so the move is confirmed beside its button first.
  let confirmMove = $state(false);

  // Stays busy until the refreshed state shows the move, so a second click cannot repeat it.
  async function advance(confirmed = false) {
    if (busy) return;
    if (app.moveStops && !confirmed) {
      confirmMove = true;
      return;
    }
    confirmMove = false;
    busy = true;
    const moved = await learning.nextSection(conceptId);
    busy = false;
    if (moved) {
      app.viewing = null;
      scrollStage(0);
    }
  }
</script>

{#if endsChapter && chapter && studied}
  <p class="chapter-end">
    <button class="link" onclick={() => app.viewChapter(chapter.id)}>{t("End of chapter: key points and drill →")}</button>
  </p>
{/if}

{#if next && host.offer.learn}
  <section class="next" aria-label={t("Next section")}>
    <div>
      <p class="label">{nextChapter && nextChapter.id !== chapter?.id ? t("Next chapter: {chapter}", { chapter: nextChapter.title }) : t("Up next")}</p>
      <p class="title">{next.title}</p>
      {#if activeSupplement}
        <p class="note">{t("Finish or close the foundation supplement in Questions before moving on.")}</p>
      {:else if pending}
        <p class="note">
          {#if nextChapter?.id !== chapter?.id}
            {pending === 1 ? t("1 exercise stays open on this chapter's page.") : t("{count} exercises stay open on this chapter's page.", { count: pending })}
          {:else}
            {pending === 1 ? t('1 exercise stays open and will be waiting for you.') : t('{count} exercises stay open and will be waiting for you.', { count: pending })}
          {/if}
        </p>

      {/if}
      <Preparation />
    </div>
    {#if confirmMove && app.moveStops}
      <InlineConfirm message={app.moveStops} confirmLabel={t("Enter next section")} onconfirm={() => advance(true)} oncancel={() => (confirmMove = false)} />
    {:else}
      <button class="btn" class:btn-primary={studied} aria-busy={busy} disabled={busy || activeSupplement} onclick={() => advance()}>{t("Enter next section")}</button>
    {/if}
  </section>
{:else if unbuilt && host.offer.learn}
  <section class="next done" aria-label={t("Next chapter")}>
    <div>
      <p class="title">{t("The next chapter, {chapter}, is not built yet.", { chapter: unbuilt.title })}</p>
      <ChapterBuild chapter={unbuilt} compact />
    </div>
  </section>
{:else if !next && studied}
  <section class="next done" aria-label={t("End of route")}>
    <p class="title">{t("This is the last section on the route.")}</p>
  </section>
{/if}

<style>
  .next {
    animation: enter-rise var(--settle) var(--ease-out);
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 1rem;
    margin-top: 3rem;
    padding: 1.25rem 1.35rem;
    border-radius: var(--radius);
    background: var(--accent-wash);
  }

  .label {
    font-size: var(--step--1);
    font-weight: 600;
    color: var(--pencil);
  }

  .title {
    font-family: var(--serif);
    font-size: var(--step-1);
    font-weight: 600;
  }

  .note {
    margin-top: 0.2rem;
    font-size: var(--step--1);
    color: var(--ink-soft);
  }

  .chapter-end {
    animation: enter-fade var(--settle) var(--ease-out);
    margin-top: 3rem;
  }

  .link {
    padding: 0;
    border: 0;
    background: none;
    color: var(--accent);
    font: inherit;
    font-size: var(--step-0);
    font-weight: 500;
    cursor: pointer;
  }

  .link:hover {
    text-decoration: underline;
  }

  .chapter-end + .next {
    margin-top: 1rem;
  }

  .done {
    background: transparent;
    border: 1px dashed var(--rule-strong);
  }
</style>
