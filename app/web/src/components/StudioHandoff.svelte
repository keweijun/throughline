<script lang="ts">
  import { host } from '../lib/host.svelte';
  import { ArrowUpRight } from 'lucide';
  import Icon from './Icon.svelte';
  import { t } from '../lib/i18n.svelte';
  import { course as app, type Handoff } from '../lib/course.svelte';
  import { newId } from '../lib/api';
  import { handOff, showResult, showStudio } from '../lib/places.svelte';
  import { studio, type StudioOrigin } from '../lib/studio.svelte';
  import InlineConfirm from './InlineConfirm.svelte';

  /**
   * A hand-off to Studio (issue #229), the one way a fast view sends Studio what it cannot do itself. As an `offer` it
   * is a card under what raised it ("Studio can do this: …"); as a `link` it reads like any link. With full access one
   * click sends it; without, it asks once, beside it. The learner stays here: the card follows the Studio chat, working,
   * waiting on them or done, and opens it.
   */
  let {
    id = null,
    place,
    label,
    request,
    context,
    variant = 'offer',
    onsent,
  }: {
    /** A fixed id names the one hand-off this card sends (a reply's offer); without one, the card follows the latest
        hand-off of its request from its place, and sending again makes a new one. */
    id?: string | null;
    place: Handoff['place'];
    label: string;
    request: string;
    context: StudioOrigin;
    /** offer: a card; link: reads as a link; button: a primary action; chip: a pill among other choices. */
    variant?: 'offer' | 'link' | 'button' | 'chip';
    onsent?: () => void;
  } = $props();

  let confirming = $state(false);
  let sending = $state(false);
  let problem = $state<string | null>(null);
  // Studio took the request but the course could not record it: the card cannot follow the chat, so it links to it.
  let unrecorded = $state<string | null>(null);

  const sent = $derived(id ? app.handoff(id) : app.handoffFor(place, request));
  const status = $derived.by(() => {
    if (!sent) return null;
    if (studio.waiting.some((r) => r.params.threadId === sent.thread_id)) return 'waiting';
    return studio.working.includes(sent.thread_id) ? 'working' : 'done';
  });

  $effect(() => {
    if (studio.access === null && !host.studio.hosted) void studio.loadAccess();
  });

  function start() {
    problem = null;
    if (studio.access?.full_access || host.studio.hosted) void send(); // a host's sandbox is the boundary: one click
    else confirming = true;
  }

  async function send() {
    confirming = false;
    if (sending) return;
    sending = true;
    const identifier = id ?? `${place.kind}:${newId()}`;
    const result = await handOff({ id: identifier, place, label, request }, context);
    problem = result.problem;
    unrecorded = result.problem && result.thread ? result.thread : null;
    if (result.thread) onsent?.();
    sending = false;
  }
</script>

{#snippet state()}
  {#if sent?.result && status === 'done'}
    <!-- What Studio made, where it lives: a session or sheet in Review, or the section it added exercises to. -->
    <span class="status" role="status">{t("Done: {what}", { what: sent.result.title ?? (sent.result.kind === 'exercises' ? t("exercises added") : label) })}</span>
    <button class="link" onclick={() => showResult(sent.result!, sent.thread_id)}>{t("Open it")}</button>
    <button class="link quiet" onclick={() => showStudio({ thread: sent.thread_id })}>{t("The chat")}</button>
  {:else if sent}
    <span class="status" role="status">
      {#if status === 'working'}<span class="live-dot"></span>{t("Studio is working on it")}
      {:else if status === 'waiting'}{t("Studio needs your answer")}
      {:else}{t("Done in Studio")}{/if}
    </span>
    <button class="link" onclick={() => showStudio({ thread: sent.thread_id })}>{t("Open")}</button>
  {:else if sending}
    <span class="status" role="status"><span class="live-dot"></span>{t("Sending to Studio")}</span>
  {/if}
{/snippet}

<!-- The variant's class is prefixed: a bare `chip` would take the global chip badge's look. -->
{#if host.offer.learn}
<div class="handoff as-{variant}" class:card={variant === 'offer'} class:card-accent={variant === 'offer'} role="group" aria-label={t("Studio: {label}", { label })}>
  {#if variant === 'offer'}
    <p class="what"><span class="badge">{t("Studio")}</span> {label}</p>
  {/if}
  {#if sent || sending}
    <p class="row actions">{@render state()}</p>
  {:else if confirming}
    <InlineConfirm
      message={t("Studio will work on your course with Codex, in its own chat: it may add files, exercises or sheets. Go ahead?")}
      confirmLabel={t("Go ahead")}
      cancelLabel={t("Not now")}
      onconfirm={send}
      oncancel={() => (confirming = false)}
    />
  {:else if variant === 'offer'}
    <button class="btn btn-small btn-primary actions" onclick={start}>{t("Do this in Studio")}</button>
  {:else if variant === 'button'}
    <button class="btn btn-small btn-primary" onclick={start}>{label}</button>
  {:else if variant === 'chip'}
    <button class="btn btn-small" onclick={start}><Icon icon={ArrowUpRight} size={16} /> {label}</button>
  {:else}
    <button class="link studio-link" onclick={start}><Icon icon={ArrowUpRight} size={16} /> {label}</button>
  {/if}
  {#if problem}
    <p class="problem error-message">
      {problem}
      {#if unrecorded}<button class="link" onclick={() => showStudio({ thread: unrecorded! })}>{t("Open")}</button>
      {:else if !host.studio.hosted}{t("The request is copied: paste it into a Codex chat.")}{/if}
    </p>
  {/if}
</div>
{/if}

<style>
  /* One row: what Studio will do on the left, the action or how it is going on the right; the confirmation and any
     problem take a row of their own below. */
  .handoff.as-offer {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem 1rem;
    padding: 0.6rem 0.6rem 0.6rem 0.9rem;
  }

  .handoff.as-link,
  .handoff.as-button,
  .handoff.as-chip {
    display: grid;
    justify-items: start;
    gap: 0.3rem;
  }

  .what {
    flex: 1 1 14rem;
    margin: 0;
    font-size: var(--step-0);
  }

  .as-offer .actions {
    flex: none;
    margin-left: auto;
  }

  .as-offer :global(.inline-confirm),
  .as-offer .problem {
    flex-basis: 100%;
  }

  .badge {
    margin-right: 0.3rem;
  }

  .row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.4rem 0.9rem;
    margin: 0;
    font-size: var(--step--1);
  }

  .status {
    display: inline-flex;
    align-items: center;
    gap: 0.4rem;
    color: var(--ink-soft);
  }

  .link {
    padding: 0;
    border: 0;
    background: none;
    color: var(--accent);
    font: inherit;
    font-size: var(--step--1);
    cursor: pointer;
    text-align: left;
  }

  .link:hover {
    text-decoration: underline;
  }

  .link.quiet {
    color: var(--pencil);
  }

  .problem {
    margin: 0;
  }
</style>
