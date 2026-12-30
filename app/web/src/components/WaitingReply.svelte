<script lang="ts">
  import { clock } from '../lib/clock.svelte';
  import type { Turn } from '../lib/course.svelte';
  import { elapsed, NOTICEABLE_WAIT, waitingSince } from '../lib/format';
  import LiveDots from './LiveDots.svelte';

  /**
   * Holds the place of a reply that has no text to show yet, so a wait never looks like a page that stopped: moving
   * lines, and no words, since the sign above says what is happening and for how long. `label` says it here, where no
   * TurnControls is right above.
   */
  let { turn, label }: { turn: Turn; label?: string } = $props();

  const waited = $derived(clock.now - waitingSince(turn));
</script>

<div class="waiting-reply">
  {#if label}
    <p class="doing"><LiveDots />{label}{#if waited >= NOTICEABLE_WAIT}<span class="time" aria-hidden="true">{elapsed(waited)}</span>{/if}</p>
  {/if}
  <div class="lines" aria-hidden="true"><i></i><i></i><i></i></div>
</div>

<style>
  .waiting-reply {
    display: grid;
    gap: 0.7rem;
  }

  .doing {
    margin: 0;
    font-size: var(--step--1);
    display: flex;
    align-items: center;
    gap: 0.5rem;
    font-weight: 600;
    color: var(--accent);
  }

  .time {
    font-weight: 400;
    font-variant-numeric: tabular-nums;
    color: var(--ink-soft);
  }

  .lines {
    display: grid;
    gap: 0.55rem;
  }

  i {
    height: 0.7rem;
    border-radius: var(--radius-s);
    background: linear-gradient(100deg, var(--accent-wash) 30%, color-mix(in oklab, var(--accent) 38%, var(--accent-wash)) 50%, var(--accent-wash) 70%);
    background-size: 250% 100%;
    animation: placeholder-sweep 1.6s var(--ease-in-out) infinite;
  }

  i:nth-child(2) {
    width: 92%;
  }

  i:nth-child(3) {
    width: 60%;
  }
</style>
