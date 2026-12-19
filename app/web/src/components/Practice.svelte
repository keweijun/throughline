<script lang="ts">
  import { t, diagnostic } from '../lib/i18n.svelte';
  import { course } from '../lib/course.svelte';
  import { learning, type Task } from '../lib/learning.svelte';
  import { live } from '../lib/live.svelte';
  import { drafts } from '../lib/drafts.svelte';
  import { host } from '../lib/host.svelte';
  import { open, solved } from '../lib/format';
  import Exercise from './Exercise.svelte';
  import SuggestedMemory from './SuggestedMemory.svelte';
  import Composer from './Composer.svelte';
  import TurnControls from './TurnControls.svelte';

  let { conceptId, isCurrent = conceptId === course.currentId }: { conceptId: string; isCurrent?: boolean } = $props();

  let busy = $state(false);

  const isRunning = (id: string) => course.turn(id)?.status === 'running';
  // The chapter quiz anchored to a last section is listed on the chapter page, not here.
  const tasks = $derived(learning.sectionTasks(conceptId));
  // A skipped exercise is closed (ADR 0011), so it leaves the list and waits, folded, under Skipped.
  const shown = $derived(tasks.filter((t) => t.status !== 'skipped'));
  const skipped = $derived(tasks.filter((t) => t.status === 'skipped'));
  // A preference suggested from repeated skips is asked here, since the skip that suggested it is folded away.
  const skipSuggestions = $derived(
    learning.memory.filter(
      (e) => e.status === 'suggested' && e.id.startsWith('skip:') && e.section_id === conceptId && skipped.some((t) => t.skip_reason === e.id.slice(5)),
    ),
  );
  // One line says where the section's practice stands, so the cards need not be read to find out.
  const tally = $derived.by(() => {
    const again = shown.filter((t) => !solved(t) && t.history.some((h) => h.action === 'assess')).length;
    return { solved: shown.filter(solved).length, total: shown.length, again };
  });
  const standing = $derived(
    [
      t("{solved} of {total} solved", tally),
      ...(tally.again ? [tally.again === 1 ? t("1 needs another try") : t("{count} need another try", { count: tally.again })] : []),
    ].join(' · '),
  );
  // Open exercises from the chapter's other sections; an earlier chapter keeps its own on its chapter page.
  const earlierRows = $derived(isCurrent ? learning.earlierExercises(conceptId) : []);
  $effect(() => {
    for (const sectionId of new Set(earlierRows.map((e) => e.section_id))) {
      if (!course.overviews.has(sectionId)) void course.openSection(sectionId);
    }
  });
  const earlier = $derived(earlierRows.map((e) => learning.tasks.get(e.id)).filter((t): t is Task => !!t && open(t)));
  const generating = $derived(course.turn(learning.jobs.find((j) => j.section_id === conceptId && j.action === 'generate' && !j.purpose && isRunning(j.id))?.id));
  const writingVariant = $derived(
    learning.jobs.some((j) => j.section_id === conceptId && j.action === 'generate' && !!learning.jobMeta(j.id)?.variant_of && isRunning(j.id)),
  );

  const failed = $derived(learning.jobs.filter((j) => j.section_id === conceptId && j.action === 'generate' && !j.purpose && j.error).at(-1));
  // A request for different exercises, or another like one, that ended without them; the exercises shown are unchanged.
  const latestRequest = $derived(
    learning.jobs
      .filter((j) => j.section_id === conceptId && j.action === 'generate' && !j.purpose)
      .sort((a, b) => (course.turn(a.id)?.started_at ?? 0) - (course.turn(b.id)?.started_at ?? 0))
      .at(-1),
  );
  const requestFailed = $derived.by(() => {
    if (!tasks.length || !latestRequest?.error) return undefined;
    const meta = learning.jobMeta(latestRequest.id);
    const hasRequestNote = !!live.get('interactions', `practice-request:${latestRequest.id}`);
    const newestTask = Math.max(0, ...tasks.map((t) => t.created_at ?? 0));
    const startedAt = course.turn(latestRequest.id)?.started_at ?? 0;
    return meta?.replaces || meta?.variant_of || meta?.note || hasRequestNote || startedAt >= newestTask ? latestRequest : undefined;
  });
  const interrupted = $derived(
    learning.jobs.some((j) => {
      if (j.section_id !== conceptId || j.action !== 'generate' || j.purpose || j.processed) return false;
      const turn = course.turn(j.id);
      return turn && turn.status !== 'running' && turn.status !== 'completed';
    }),
  );
  // Exercises come after the lesson: a stepped lesson offers them once its last step is taught.
  const studied = $derived(course.studied(conceptId));

  async function generate() {
    busy = true;
    await learning.generate(conceptId);
    busy = false;
  }

  // Ask for different exercises (ADR 0011): new ones replace the exercises the teacher wrote that are not started yet.
  const noteKey = $derived(`different-exercises:${conceptId}`);
  const note = $derived(drafts.get(noteKey));
  let differing = $state(false);
  const replaceable = $derived(tasks.filter((t) => t.origin === 'self_created' && t.status === 'pending' && !t.history.length).length);

  async function askDifferent() {
    if (busy) return;
    busy = true;
    const sent = note;
    const result = await learning.replaceExercises(conceptId, sent.trim() ? sent : undefined);
    busy = false;
    if (!result) return;
    differing = false;
    if (drafts.get(noteKey) === sent) drafts.set(noteKey, '');
  }
</script>

{#if tasks.length || earlier.length || generating || (host.offer.learn && isCurrent && studied)}
  <section class="practice" id="practice" aria-labelledby="practice-title">
    <header>
      <h2 id="practice-title">{t("Practice")}</h2>
      <p>
        {#if tally.total}<strong class="tally">{standing}</strong>{' · '}{/if}{t("Practice is optional before moving on.")}
      </p>
    </header>

    {#if generating}
      <p class="status"><TurnControls turn={generating} label={writingVariant ? t("Writing another exercise") : t("Preparing exercises")} /></p>
    {:else if !tasks.length && isCurrent && host.offer.learn}
      {#if failed}
        <p class="problem error-message">{t("The exercises could not be prepared:")} {diagnostic(failed.error ?? "")}</p>
      {:else if interrupted}
        <p class="problem error-message">{t("Preparing exercises stopped before it finished.")}</p>
      {/if}
      <button class="btn" aria-busy={busy} disabled={busy} onclick={generate}>{failed || interrupted ? t("Try again") : t("Prepare exercises")}</button>
    {/if}

    {#each shown as task, i (task.id)}
      <Exercise {task} number={i + 1} />
    {/each}

    {#if skipped.length}
      <details class="folded skipped">
      <summary>{t("Skipped")} <span>({skipped.length})</span></summary>
      <div class="folded-tasks">
      {#each skipped as task (task.id)}
        <Exercise {task} />
      {/each}
      </div>
      </details>
    {/if}
    <SuggestedMemory entries={skipSuggestions} />

    {#if requestFailed && !generating}
      <p class="problem error-message">{t("The new exercises could not be written:")} {diagnostic(requestFailed.error ?? "")}</p>
    {/if}
    {#if tasks.length && !generating && host.offer.learn}
      {#if differing}
        {#snippet differentHeader()}{replaceable
            ? t("New exercises replace the {count} written by the teacher that you have not started; the rest stay", { count: replaceable })
            : t("New exercises are added; the ones you have started stay")}{/snippet}
        <Composer
          value={note}
          onvalue={(value) => drafts.set(noteKey, value)}
          label={t("What should be different")}
          placeholder={t("Optional: what should be different, such as less arithmetic or more on one idea")}
          submitLabel={t("Ask for different exercises")}
          allowEmpty
          disabled={busy}
          onsubmit={askDifferent}
          header={differentHeader}
          onclose={() => (differing = false)}
          closeLabel={t("Cancel")}
          preview={false}
        />
      {:else}
        <button class="btn btn-quiet btn-small btn-flush different" disabled={busy} onclick={() => (differing = true)}>{t("Ask for different exercises")}</button>
      {/if}
    {/if}

    {#if earlier.length}
      <details class="folded earlier">
      <summary>{t("Still open in this chapter")} <span>({earlier.length})</span></summary>
      <div class="folded-tasks">
      {#each earlier as task (task.id)}
        <Exercise {task} showSection />
      {/each}
      </div>
      </details>
    {/if}
  </section>
{/if}

<style>
  .practice {
    display: grid;
    gap: 1.25rem;
    margin-top: 3.5rem;
    padding-top: 2rem;
    border-top: 1px solid var(--rule-strong);
  }

  h2 {
    font-family: var(--serif);
    font-size: var(--step-3);
    font-weight: 600;
  }

  header p {
    margin-top: 0.35rem;
    color: var(--pencil);
    font-size: var(--step-0);
  }

  .tally {
    color: var(--ink-soft);
    font-weight: 600;
  }

  .folded-tasks { display: grid; gap: 1rem; margin-top: 1rem; }

  summary {
    cursor: pointer;
    margin-top: 1rem;
    font-size: var(--step-0);
    font-weight: 600;
    color: var(--ink-soft);
  }

  .practice > .btn {
    justify-self: start;
  }

  .status {
    animation: enter-fade var(--settle) var(--ease-out);
  }
</style>
