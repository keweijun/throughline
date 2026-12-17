<script lang="ts">
  import { t } from '../lib/i18n.svelte';
  import { course as app, type Overview } from '../lib/course.svelte';

  // Today's section overview, from the section body's overview and the copy's route. Sources and set-aside material
  // come with the sources lane.
  // `goal`: the section's goal, shown here when the header leaves it out; `asked`: the header already shows the core question.
  let { sectionId, overview: o, goal = '', asked = false }: { sectionId: string; overview: Overview; goal?: string; asked?: boolean } = $props();

  const next = $derived(app.section(app.route[app.routeIndex(sectionId) + 1]));
  const prerequisites = $derived((app.section(sectionId)?.prerequisites ?? []).map((id) => app.section(id)).filter((s) => !!s));
  const chapter = $derived(app.chapterOf(sectionId));
  const opensChapter = $derived(chapter?.section_ids[0] === sectionId);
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

</style>
