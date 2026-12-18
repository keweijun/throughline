<script lang="ts" module>
  // The hint on screen: hints show one at a time, and `owner` is the copy that claimed the place.
  let active = $state.raw<{ key: string; owner: object } | null>(null);
</script>

<script lang="ts">
  import type { Snippet } from 'svelte';
  import { t } from '../lib/i18n.svelte';
  import { seen } from '../lib/seen.svelte';

  // A one-time hint (ADR 0017) for a gesture nothing on screen reveals. It sits next to what it explains, shows the
  // first time that thing appears, one hint at a time, and is gone for good once dismissed or acted on.
  let { id, children }: { id: string; children: Snippet } = $props();

  const key = $derived(`hint-${id}`);
  // Every copy of a hint (one per lesson step, say) competes for one slot, so it appears once on the page.
  const me = {};
  const unseen = $derived(!!seen.list && !seen.list.includes(key));

  $effect(() => {
    if (unseen && !active) active = { key, owner: me };
    else if (!unseen && active?.owner === me) active = null;
  });

  $effect(() => () => {
    if (active?.owner === me) active = null;
  });

  const showing = $derived(unseen && active?.owner === me);
</script>

{#if showing}
  <aside class="hint" aria-label={t('Tip')}>
    <span class="label">{t('Tip')}</span>
    <p>{@render children()}</p>
    <button class="btn btn-quiet btn-small" onclick={() => seen.mark(key)}>{t('Got it')}</button>
  </aside>
{/if}

<style>
  .hint {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) auto;
    align-items: center;
    gap: 0.6rem;
    margin: var(--hint-margin, .75rem 0);
    padding: .625rem .75rem .625rem 1rem;
    /* Quiet paper with a thin marker edge: a tip sits in the lesson's flow, so it must not outshout it. */
    border: 1px solid var(--rule);
    border-left: 2px solid var(--marker);
    border-radius: var(--radius);
    background: var(--sheet);
    font-size: var(--step--1);
    animation: enter-drop var(--settle) var(--ease-out);
  }

  .label {
    font-weight: 700;
    color: var(--ink);
  }

  p {
    margin: 0;
    line-height: 1.5;
    color: var(--ink-soft);
  }
</style>
