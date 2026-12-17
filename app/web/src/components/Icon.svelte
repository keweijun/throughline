<script lang="ts">
  import type { IconNode } from 'lucide';
  let { icon, size = 20 }: { icon: IconNode; size?: 12 | 16 | 20 | 24 } = $props();
</script>

<svg class="lucide" viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" stroke-width="1.8"
  stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
  {#each icon as [tag, attributes], index (index)}
    <svelte:element this={tag} {...attributes} />
  {/each}
</svg>

<style>
  .lucide {
    flex: none;
    vertical-align: middle;
  }
</style>
