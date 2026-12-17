<script lang="ts">
  import { locale, t } from '../lib/i18n.svelte';
  import { reader, type Ref, type SourceView } from '../lib/reader.svelte';
  import { markdown, mathSpans } from '../lib/markdown';
  import { pop } from '../lib/motion';
  import type { MessageKey } from '../lib/i18n.svelte';

  const verification = (value: string | undefined): { label: MessageKey; tone: string } =>
    value === 'verified' ? { label: 'Checked', tone: 'good' } : { label: 'Not checked yet', tone: 'caution' };

  let view = $state<SourceView | null>(null);
  let failed = $state(false);
  let left = $state(0);
  let top = $state(0);
  let above = $state(false);
  let anchor: HTMLElement | null = null;
  let showTimer: ReturnType<typeof setTimeout> | undefined;
  let hideTimer: ReturnType<typeof setTimeout> | undefined;
  let open = $state(false);

  const v = $derived(verification(view?.verification));
  const excerpt = $derived.by(() => {
    const text = (view?.text ?? '').replace(/\s+/g, ' ').trim();
    if (text.length <= 320) return text;
    // A limit inside a formula cuts before it instead, so its TeX is not left open and shown raw.
    for (const { from, tex } of mathSpans(text)) {
      const delimiter = text[from - 1] === '$' && text[from - 2] !== '$' ? 1 : 2;
      if (from - delimiter < 320 && from + tex.length + delimiter > 320) return text.slice(0, from - delimiter).trimEnd() + '…';
    }
    return text.slice(0, 320).replace(/\s\S*$/, '') + '…';
  });

  function citation(target: EventTarget | null) {
    return target instanceof Element ? target.closest<HTMLElement>('.citation[data-ref]') : null;
  }

  function enter(event: Event) {
    const button = citation(event.target);
    if (!button) return;
    clearTimeout(hideTimer);
    clearTimeout(showTimer);
    showTimer = setTimeout(() => show(button), event.type === 'focusin' ? 0 : 280);
  }

  function leave(event: Event) {
    if (!citation(event.target) && !(event.target as Element)?.closest?.('.peek')) return;
    clearTimeout(showTimer);
    hideTimer = setTimeout(() => (open = false), 180);
  }

  async function show(button: HTMLElement) {
    anchor = button;
    const ref = JSON.parse(button.dataset.ref!) as Ref;
    const rect = button.getBoundingClientRect();
    above = rect.bottom + 220 > window.innerHeight;
    left = Math.max(12, Math.min(rect.left - 20, window.innerWidth - 352));
    top = above ? rect.top - 10 : rect.bottom + 10;
    view = null;
    failed = false;
    open = true;
    try {
      const result = await reader.sourceView(ref);
      if (anchor === button) view = result;
    } catch {
      if (anchor === button) failed = true;
    }
  }
</script>

<svelte:document
  onpointerover={enter}
  onpointerout={leave}
  onfocusin={enter}
  onfocusout={leave}
  onkeydown={(e) => e.key === 'Escape' && (open = false)}
/>
<svelte:window onscrollcapture={() => (open = false)} />

{#if open}
  <div
    class="peek popover"
    class:above
    transition:pop={{ from: above ? 'above' : 'below' }}
    style:left="{left}px"
    style:top="{top}px"
    role="tooltip"
    onpointerenter={() => clearTimeout(hideTimer)}
  >
    {#if failed}
      <p class="muted">{t("This source location could not be loaded.")}</p>
    {:else if !view}
      <p class="muted">{t("Looking up the source…")}</p>
    {:else}
      <p class="head">
        <span class="title">{view.title}</span>
        <span class="where">{view.locator?.page ? t('p. {page}', { page: view.locator.page }) : t('line {line}', { line: view.locator?.line ?? '' })}</span>
      </p>
      {#if excerpt}<blockquote class="prose" use:markdown={{ passage: false, language: locale.language, text: excerpt }}></blockquote>{:else}<p class="muted">{t("No text was extracted at this location.")}</p>{/if}
      <p class="foot">
        <span class="chip chip-{v.tone}">{t(v.label)}</span>
        <span class="muted">{t("Click to open in the reader")}</span>
      </p>
    {/if}
  </div>
{/if}

<style>
  .peek {
    position: fixed;
    z-index: 60;
    display: grid;
    /* A track sized by its content would widen to fit the unwrapped title and push everything past the card. */
    grid-template-columns: minmax(0, 1fr);
    gap: 0.5rem;
    width: min(21rem, calc(100vw - 24px));
    padding: 0.8rem 0.9rem;
    font-size: var(--step--1);
  }

  .peek.above {
    transform: translateY(-100%);
  }

  .head {
    display: flex;
    justify-content: space-between;
    gap: 0.75rem;
  }

  .title {
    min-width: 0;
    font-weight: 600;
    color: var(--ink);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .where {
    flex: none;
    color: var(--pencil);
    font-variant-numeric: tabular-nums;
  }

  blockquote {
    margin: 0;
    padding-left: 0.7rem;
    border-left: 3px solid var(--marker);
    font-family: var(--serif);
    font-size: var(--step-0);
    line-height: 1.55;
    color: var(--ink);
  }

  .foot {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem;
  }

  .muted {
    color: var(--pencil);
  }
</style>
