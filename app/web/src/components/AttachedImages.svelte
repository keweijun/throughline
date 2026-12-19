<script lang="ts">
  import { scoped } from '../lib/api';
  import { site } from '../lib/base';
  import { t } from '../lib/i18n.svelte';

  // Images attached to an answer, a question or a note, as they were sent; `small` for the side panel's lists. Each
  // sits in a box of fixed size, so text around it does not move while the photo loads.
  let { images, small = false }: { images: string[]; small?: boolean } = $props();
  let loaded = $state(new Set<string>());
  const url = (name: string) => site(scoped(`/api/images/${encodeURIComponent(name)}`, 'course'));
</script>

{#if images.length}
  <ul class="attached-images" class:small aria-label={t('Attached images')}>
    {#each images as name, i (name)}
      <li>
        <a href={url(name)} target="_blank" rel="noopener">
          <img class:loaded={loaded.has(name)} src={url(name)} alt={t('Attached image {number}', { number: i + 1 })} decoding="async" onload={() => (loaded = new Set(loaded).add(name))} />
        </a>
      </li>
    {/each}
  </ul>
{/if}

<style>
  .attached-images {
    display: flex;
    flex-wrap: wrap;
    gap: 0.6rem;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  img {
    display: block;
    width: 14rem;
    height: 10rem;
    object-fit: contain;
    border: 1px solid var(--rule);
    border-radius: var(--radius);
    background: var(--ground);
  }

  img.loaded {
    background: var(--sheet);
  }

  .small {
    gap: 0.4rem;
  }

  .small img {
    width: 4rem;
    height: 4rem;
    object-fit: cover;
  }
</style>
