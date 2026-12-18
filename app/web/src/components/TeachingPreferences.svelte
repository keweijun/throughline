<script lang="ts">
  import Icon from './Icon.svelte';
  import { CircleHelp, X } from 'lucide';
  import { markdown } from '../lib/markdown';
  import { locale, t } from '../lib/i18n.svelte';
  import { learning, type MemoryEntry } from '../lib/learning.svelte';
  import { host } from '../lib/host.svelte';
  import InlineConfirm from './InlineConfirm.svelte';

  /**
   * How the learner likes to be taught in this course: the confirmed preferences in course memory (ADR 0010), which
   * the teacher follows in every lesson. They are added where they come up (a preference the teacher suggests in a
   * lesson, or a lasting requirement told to Studio) and deleted here; changing one is asked of Studio, as adding one
   * is. Taught terms and difficulties stay the teacher's working notes.
   */
  const preferences = $derived(learning.memory.filter((e) => e.kind === 'preference' && e.status === 'confirmed'));

  // Deleting is confirmed beside the entry, since the teacher does not add a deleted preference back.
  let confirming = $state<string | null>(null);
  // How preferences come and go waits behind a ? beside the heading, so the column stays a list.
  let explaining = $state(false);

  function remove(entry: MemoryEntry) {
    confirming = null;
    void learning.removeMemory(entry.id);
  }
</script>

<section class="preferences" id="course-preferences" aria-labelledby="preferences-title">
  <!-- While the list is empty the explanation is the content; once there are preferences it waits behind a ?. -->
  <div class="title-row">
    <h2 id="preferences-title">{t("How you're taught")}</h2>
    {#if preferences.length}
      <button class="why btn btn-quiet btn-round btn-mini" aria-expanded={explaining} aria-controls="preferences-about" aria-label={t('About how you are taught')} title={t('About how you are taught')} onclick={() => (explaining = !explaining)}><Icon icon={CircleHelp} size={16} /></button>
    {/if}
  </div>
  {#if !preferences.length || explaining}
    <p class="intro" id="preferences-about">{t('The teacher follows these in every lesson. Tell Studio how you like to be taught, or confirm a preference the teacher suggests in a lesson.')}</p>
  {/if}
  {#if preferences.length}
    <ul>
      {#each preferences as entry (entry.id)}
        <li class="item">
          <div class="text prose" use:markdown={{ passage: false, language: locale.language, text: entry.text }}></div>
          {#if host.offer.learn}
            {#if confirming !== entry.id}
              <button class="remove btn btn-round btn-mini btn-quiet" aria-label={t('Delete')} title={t('Delete')} onclick={() => (confirming = entry.id)}>
                <Icon icon={X} size={16} />
              </button>
            {:else}
              <div class="confirm">
                <InlineConfirm
                  danger
                  message={t('Delete this from the course memory? The teacher will not add it back.')}
                  confirmLabel={t('Delete')}
                  onconfirm={() => remove(entry)}
                  oncancel={() => (confirming = null)}
                />
              </div>
            {/if}
          {/if}
        </li>
      {/each}
    </ul>
  {/if}
</section>

<style>
  .preferences {
    display: grid;
    gap: 0.6rem;
    align-content: start;
  }

  /* A label for the list, not a heading that competes with the course's title. */
  h2 {
    font-size: var(--step--1);
    font-weight: 600;
    letter-spacing: 0.02em;
    color: var(--pencil);
  }

  .intro {
    font-size: var(--step--1);
    color: var(--pencil);
  }

  .title-row {
    display: flex;
    align-items: center;
    gap: 0.4rem;
  }

  ul {
    display: grid;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  /* Each preference is a line of the list, with a × beside it, shown when the line is pointed at, to delete it. */
  .item {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: start;
    gap: 0.25rem 0.4rem;
    padding: 0.45rem 0;
    border-top: 1px solid var(--rule);
  }

  /* In the aside's narrow column, at the size of the chats above it, so a long list stays a list to scan. */
  .text {
    font-family: var(--sans);
    font-size: var(--step--1);
    line-height: 1.45;
    overflow-wrap: anywhere;
  }

  .text :global(p) {
    margin: 0;
  }

  .remove {
    opacity: 0;
    transition: opacity var(--quick) var(--ease-out);
  }

  .item:hover .remove,
  .remove:focus-visible {
    opacity: 1;
  }

  .remove:hover,
  .remove:focus-visible {
    background: var(--accent-wash);
    color: var(--danger);
  }

  .confirm {
    grid-column: 1 / -1;
  }
</style>
