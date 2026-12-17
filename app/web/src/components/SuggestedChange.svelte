<script lang="ts">
  import Icon from './Icon.svelte';
  import { Pencil } from 'lucide';
  import { t } from '../lib/i18n.svelte';
  import { course as app } from '../lib/course.svelte';
  import StudioHandoff from './StudioHandoff.svelte';

  // A change to the course itself the teacher suggested in this reply (ADR 0016), asked right after it, where the
  // learner is reading. Sending it is a hand-off to Studio (issue #229): the card stays to say how Studio is getting on.
  let { turnId }: { turnId: string } = $props();

  const change = $derived(app.changeBy(turnId));
  const sent = $derived(app.handoff(`change:${turnId}`));
  const section = $derived(app.section(change?.section_id ?? app.turn(turnId)?.section_id));
  const request = $derived(change?.request ?? sent?.request ?? '');
  const context = $derived(section ? { label: t('Section: {section}', { section: section.title }), text: `section "${section.title}" (${section.id})` } : { label: t('Course change'), text: 'a lesson' });
</script>

{#if change || sent}
  <div class="suggested-change suggestion" role="group" aria-label={t('Suggested course change')}>
    <Icon icon={Pencil} size={16} />
    <p>{t('Change the course? {request}', { request })}</p>
    <div class="change-actions prompt-actions">
      {#if change && !sent}<button class="btn btn-quiet btn-small" onclick={() => app.resolveChange(change.id, 'dismissed')}>{t('Not now')}</button>{/if}
      <StudioHandoff
        id="change:{turnId}"
        variant="button"
        place={{ kind: 'section', concept: section?.id ?? '', turn: turnId }}
        label={t('Change it in Studio')}
        {request}
        {context}
        onsent={() => change && app.resolveChange(change.id, 'opened')}
      />
    </div>
  </div>
{/if}
