<script lang="ts">
  import { t } from '../lib/i18n.svelte';
  import { course as app } from '../lib/course.svelte';
  import { learning } from '../lib/learning.svelte';
  import { host } from '../lib/host.svelte';

  // The section to prepare: the next one on the route, once a lesson has started in the current one, and only while it
  // has no lesson of its own (core/ops/preparation.ts target).
  const nextId = $derived.by(() => {
    const current = app.position.concept_id ?? null;
    if (!current || !app.lessons(current).length) return null;
    const index = app.routeIndex(current);
    const upcoming = index >= 0 ? app.route[index + 1] ?? null : null;
    return upcoming && !app.lessons(upcoming).length ? upcoming : null;
  });
  const job = $derived(nextId ? learning.preparation.filter((j) => j.section_id === nextId).at(-1) : undefined);
  const next = $derived(app.section(nextId));

  const text = $derived.by(() => {
    switch (job?.status) {
      case 'running':
        return t("Preparing in the background while you read.");
      case 'ready':
        return t("Prepared by the teacher in the background.");
      case 'deferred':
        return t("Preparation paused so your own requests go first.");
      case 'failed':
        return t("Preparation failed. The teacher will prepare when you start that section.");
      case 'stale':
        return t("The route or sources changed, so the teacher will prepare when you start that section.");
      default:
        return t("Will be prepared in the background when nothing else is running.");
    }
  });
</script>

{#if next}
  <p class="prep" role="status" id="preparation-status">
    <span>{text}</span>
    {#if job?.status === 'failed' && host.offer.learn}
      <button class="btn btn-quiet btn-small" onclick={() => learning.retryPreparation()}>{t("Retry preparation")}</button>
    {/if}
  </p>
{/if}

<style>
  .prep {
    animation: enter-fade var(--settle) var(--ease-out);
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.25rem 0.75rem;
    margin-top: 0.35rem;
    font-size: var(--step--1);
    color: var(--pencil);
  }
</style>
