<script lang="ts">
  import { t, type MessageKey } from '../lib/i18n.svelte';
  import { course as app, type Overview } from '../lib/course.svelte';
  import { learning } from '../lib/learning.svelte';
  import { reader } from '../lib/reader.svelte';
  import { labelFor } from '../lib/markdown';

  const verification = (value: string | undefined): { label: MessageKey; tone: 'good' | 'caution' } =>
    value === 'verified' ? { label: 'Checked', tone: 'good' } : { label: 'Not checked yet', tone: 'caution' };

  // `goal`: the section's goal, shown here when the header leaves it out; `asked`: the header already shows the core question.
  let { sectionId, overview: o, goal = '', asked = false }: { sectionId: string; overview: Overview; goal?: string; asked?: boolean } = $props();

  const next = $derived(app.section(app.route[app.routeIndex(sectionId) + 1]));
  const prerequisites = $derived((app.section(sectionId)?.prerequisites ?? []).map((id) => app.section(id)).filter((s) => !!s));
  const chapter = $derived(app.chapterOf(sectionId));
  const opensChapter = $derived(chapter?.section_ids[0] === sectionId);
  const sources = $derived(learning.sectionSources.get(sectionId) ?? []);
  const setAside = $derived(learning.sectionSetAside.get(sectionId) ?? []);
  const sourceTitle = (id: string) => reader.sources.find((s) => s.id === id)?.path.split(/[\\/]/).pop() ?? id;
</script>

<div class="overview">
  {#if goal}<dl><div><dt>{t("Goal")}</dt><dd>{goal}</dd></div></dl>{/if}
  {#if o.origin === 'teacher'}
    {#if !asked}<p class="problem">{o.core_problem}</p>{/if}
    <ol class="steps">
      {#each o.steps as step}
        <li>{step}</li>
      {/each}
    </ol>
    <dl>
      <div><dt>{t("Connections")}</dt><dd>{o.prior}; {o.next}</dd></div>
      <div><dt>{t("Afterwards you can")}</dt><dd>{o.target_ability}</dd></div>
    </dl>
  {:else}
    <p class="note">
      {#if chapter && !opensChapter}
        {t("Part of the chapter {chapter}. Its overview opens the chapter's first section.", { chapter: chapter.title })}
      {:else}
        {app.hasLesson(sectionId)
          ? t("The teacher's chapter overview is at the start of the first lesson below.")
          : t("The first lesson opens with an overview of the whole chapter, written by the teacher.")}
      {/if}
    </p>
    <!-- Only what the plan says; an empty row would tell the learner nothing. -->
    {#if prerequisites.length || next}
      <dl>
        {#if prerequisites.length}
          <div><dt>{t("Builds on")}</dt><dd>{prerequisites.map((p) => p.title).join(', ')}</dd></div>
        {/if}
        {#if next}<div><dt>{t("Up next")}</dt><dd>{next.title}</dd></div>{/if}
      </dl>
    {/if}
  {/if}

  <div class="sources">
    <h3>{t("Sources")}</h3>
    {#if sources.length}
      <ul>
        {#each sources as ref}
          {@const v = verification(ref.verification)}
          <li>
            <button class="btn btn-quiet btn-small btn-flush" onclick={() => reader.openSource(ref)}>
              {sourceTitle(ref.source_id)}, {labelFor(ref)}
            </button>
            <span class="chip chip-{v.tone}">{t(v.label)}</span>
          </li>
        {/each}
      </ul>
    {:else}
      <p class="note">{t("No source pages are linked to this section yet.")}</p>
    {/if}
  </div>

  {#if setAside.length}
    <div class="sources">
      <h3>{t("Set aside for now")}</h3>
      <p class="note">{t("Material for this section that the course plan left out of the lessons for now. It stays on the route for later review.")}</p>
      <ul>
        {#each setAside as ref}
          <li>
            <button class="btn btn-quiet btn-small btn-flush" onclick={() => reader.openSource(ref)}>
              {sourceTitle(ref.source_id)}, {labelFor(ref)}
            </button>
            <span class="chip chip-caution">{ref.disposition === 'deferred' ? t("Deferred") : t("Not checked yet")}</span>
            {#if ref.reason}<span class="reason">{ref.reason}</span>{/if}
          </li>
        {/each}
      </ul>
    </div>
  {/if}
</div>

<style>
  .overview {
    display: grid;
    gap: 1rem;
    font-size: var(--step-0);
  }

  .problem {
    font-family: var(--serif);
    font-size: var(--step-1);
    font-style: italic;
    line-height: 1.45;
    color: var(--ink);
  }

  .steps {
    margin: 0;
    padding-left: 1.3rem;
    display: grid;
    gap: 0.3rem;
  }

  dl {
    display: grid;
    gap: 0.6rem;
    margin: 0;
  }

  dt {
    font-size: var(--step--1);
    font-weight: 600;
    color: var(--pencil);
  }

  dd {
    margin: 0.1rem 0 0;
  }

  .note {
    color: var(--pencil);
  }

  .sources {
    padding-top: 0.8rem;
    border-top: 1px solid var(--rule);
  }

  h3 {
    font-size: var(--step--1);
    font-weight: 600;
    color: var(--pencil);
    margin-bottom: 0.35rem;
  }

  ul {
    margin: 0;
    padding: 0;
    list-style: none;
    display: grid;
    gap: 0.2rem;
  }

  li {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem;
  }

  li .btn {
    white-space: normal;
    text-align: left;
  }

  .reason {
    flex-basis: 100%;
    color: var(--pencil);
    font-size: var(--step--1);
  }
</style>
