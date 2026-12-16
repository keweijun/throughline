<script lang="ts">
  import Icon from './Icon.svelte';
  import { Bookmark } from 'lucide';
  import { t } from '../lib/i18n.svelte';
  import type { MemoryEntry } from '../lib/types';
  import RememberPrompt from './RememberPrompt.svelte';

  // A preference the teacher suggested takes effect only once the learner confirms it (ADR 0010). It is asked right
  // after the reply or exercise it came from, where the learner is already reading.
  let { entries }: { entries: MemoryEntry[] } = $props();
</script>

{#each entries as entry (entry.id)}
  <div class="suggested-memory suggestion" role="group" aria-label={t('Suggested preference')}>
    <Icon icon={Bookmark} size={16} />
    <RememberPrompt {entry} />
  </div>
{/each}
