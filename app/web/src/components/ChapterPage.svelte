<script lang="ts">
  import { host } from '../lib/host.svelte';
  import InlineConfirm from './InlineConfirm.svelte';
  import { t } from '../lib/i18n.svelte';
  import { course as app } from '../lib/course.svelte';
  import { exerciseSolved, learning } from '../lib/learning.svelte';
  import { open as isOpen } from '../lib/format';
  import { live } from '../lib/live.svelte';
  import { contextMenu } from '../lib/menu.svelte';
  import { sectionMenu } from '../lib/menus';
  import { reader } from '../lib/reader.svelte';
  import CodexLink from './CodexLink.svelte';
  import ChapterBuild from './ChapterBuild.svelte';
  import ChapterSheet from './ChapterSheet.svelte';
  import ChapterDrill from './ChapterDrill.svelte';
  import Exercise from './Exercise.svelte';

  // Today's chapter page over the live copy. Not here yet, since their lane has not ported them: exercise counts and
  // open exercises (lane A's Exercise), and the key points sheet and drill (lane A).
  let { chapterId }: { chapterId: string } = $props();

  const chapters = $derived(app.chapters);
  const number = $derived(chapters.findIndex((c) => c.id === chapterId));
  const chapter = $derived(chapters[number]);
  const ids = $derived(chapter?.section_ids ?? []);
  const route = $derived(app.route);
  const isCurrent = $derived(!!app.currentId && ids.includes(app.currentId));
  const last = $derived(ids.at(-1));
  const following = $derived(last ? app.section(route[route.indexOf(last) + 1]) : undefined);
  const rowsOf = (table: string) => [...live.rows(table).values()] as Record<string, unknown>[];

  // A chapter's sections' key points are loaded with their sections.
  $effect(() => {
    for (const id of ids) void app.openSection(id);
  });

  function stateOf(id: string) {
    if (id === app.currentId) return { label: t("You are here"), tone: 'accent' };
    if (app.studied(id)) return { label: t("Studied"), tone: 'good' };
    if (app.hasLesson(id)) return { label: t("In progress"), tone: 'plain' };
    if (app.notStudied(id)) return { label: t("Not studied"), tone: 'caution' };
    // The same word the route uses for a lesson written ahead in the background.
    if (rowsOf('preparation_jobs').some((j) => j.section_id === id && j.status === 'ready')) return { label: t("Lesson ready"), tone: 'plain' };
    return { label: t("Not started"), tone: 'plain' };
  }

  const rows = $derived(
    ids.map((id) => {
      const tasks = learning.sectionExercises(id).filter((task) => task.status !== 'skipped');
      return {
        id,
        title: app.section(id)?.title ?? id,
        state: stateOf(id),
        exercises: { solved: tasks.filter(exerciseSolved).length, total: tasks.length },
        // side_questions.section_id is the anchor's section, else the restore point's (today counted restore points).
        questions: rowsOf('side_questions').filter((q) => q.section_id === id).length,
        saved: rowsOf('deferred_explanations').filter((e) => e.target_section_id === id && e.status === 'pending').length,
      };
    }),
  );

  // Unfinished exercises stay with their chapter rather than following the learner into the next one.
  const openTasks = $derived(ids.flatMap((id) => learning.sectionTasks(id).filter(isOpen)));

  // What the course plan links to this chapter: coverage and section links are bodies, fetched per chapter.
  type Coverage = { linked: number; verified: number; deferred: number; review: number };
  let coverage = $state<Coverage | null>(null);
  let coverageRequest = 0;
  $effect(() => {
    const id = chapterId;
    void reader.planVersion;
    if (!id || !live.key) return;
    const mine = ++coverageRequest;
    fetch(reader.url(`/chapters/${encodeURIComponent(id)}/coverage`))
      .then((r) => (r.ok ? (r.json() as Promise<Coverage>) : null))
      .then((data) => {
        if (mine === coverageRequest && data) coverage = data;
      })
      .catch(() => {});
  });

  // Later sections that list a prerequisite in this chapter; skipping leaves them without it.
  const dependents = $derived(
    route
      .slice(last ? route.indexOf(last) + 1 : route.length)
      .map((id) => app.section(id))
      .filter((c) => c?.prerequisites?.some((p) => ids.includes(p))),
  );

  // Skipping is confirmed beside its button, saying what later sections lose.
  let confirmSkip = $state(false);
  $effect(() => {
    void chapterId;
    confirmSkip = false;
  });
  const skipWarning = $derived(
    dependents.length
      ? t("Later sections build on this chapter: {titles}. Skip it anyway? Its sections stay on the route, and you can study them at any time.", {
          titles: dependents.map((c) => c!.title).join(', '),
        })
      : t("Skip to the next chapter? This chapter's remaining sections stay on the route, and you can study them at any time."),
  );
  // Skipping moves the position, which stops a lesson step being written; the confirmation says so.
  const skipMessage = $derived(app.moveStops ? `${skipWarning} ${app.moveStops}` : skipWarning);

  function skip() {
    confirmSkip = false;
    void app.skipChapter(chapterId);
  }
</script>

{#if chapter}
  <article class="page" aria-labelledby="chapter-title">
    <header class="head">
      <!-- The way back sits on the eyebrow's line, as Bookmark section does on a section. -->
      <div class="eyebrow-row">
        <p class="eyebrow">{t("Chapter {number} of {total}", { number: number + 1, total: chapters.length })}</p>
        {#if !isCurrent && app.currentId}
          <button class="btn btn-quiet btn-small back" onclick={() => app.view(app.currentId!)}>{t("Back to current section")}</button>
        {/if}
      </div>
      <h1 id="chapter-title">{chapter.title}</h1>
      {#if chapter.summary}<p class="summary">{chapter.summary}</p>{/if}
    </header>

    {#if !ids.length}
      <section class="unbuilt empty-state">
        <h2>{t("This chapter is not built yet")}</h2>
        {#if host.offer.learn}<ChapterBuild {chapter} />{/if}
      </section>
    {:else}
      <section aria-labelledby="sections-title">
        <h2 class="title-card" id="sections-title">{t("Sections")}</h2>
        <ol class="sections">
          {#each rows as row (row.id)}
            <li>
              <button class="open card" onclick={() => app.view(row.id)} use:contextMenu={() => sectionMenu(row.id)}>
                <span class="title">{row.title}</span>
                <span class="meta">
                  <span class="chip chip-{row.state.tone}">{row.state.label}</span>
                  {#if row.exercises.total}<span>{t("{solved}/{total} exercises solved", row.exercises)}</span>{/if}
                  {#if row.questions}<span>{row.questions === 1 ? t("1 side question") : t("{count} side questions", { count: row.questions })}</span>{/if}
                  {#if row.saved}<span class="saved">{row.saved === 1 ? t("1 saved question") : t("{count} saved questions", { count: row.saved })}</span>{/if}
                </span>
              </button>
            </li>
          {/each}
        </ol>
      </section>

      {#if openTasks.length}
        <section class="open-tasks" aria-labelledby="open-tasks-title">
          <h2 class="title-card" id="open-tasks-title">{t("Open exercises")} <span>({openTasks.length})</span></h2>
          {#each openTasks as task (task.id)}
            <Exercise {task} showSection />
          {/each}
        </section>
      {/if}

      {#if coverage}
        <section class="coverage" aria-labelledby="coverage-title">
          <h2 class="title-card" id="coverage-title">{t("Source coverage")}</h2>
          <p>
            {t("{verified} of {linked} linked source locations checked against the original.", coverage)}
            {#if coverage.deferred}{t("Set aside for later: {count}.", { count: coverage.deferred })}{/if}
            {#if coverage.review}<strong>{t("Still to check: {count}.", { count: coverage.review })}</strong>{/if}
          </p>
          <p class="note">{t("From the course plan. A linked location is not a promise that every formula on it was taught.")}</p>
          {#if coverage.review && app.title && host.offer.learn && host.offer.studio !== false}
            <CodexLink prompt={t('$throughline review the pages that still need review in the chapter "{chapter}" of the course {course}', { chapter: chapter.title, course: app.title })} origin={{ label: t('Chapter: {chapter}', { chapter: chapter.title }), text: `chapter "${chapter.title}" (${chapter.id})` }}>
              {t("Check this chapter's source locations in Studio")}
            </CodexLink>
          {/if}
        </section>
      {/if}

      {#if app.chapterStudied(chapterId)}
        <ChapterSheet {chapter} />
        <ChapterDrill {chapter} />
      {:else}
        <p class="note">{t("Key points and a drill on this chapter open once you have studied one of its sections.")}</p>
      {/if}

      {#if host.offer.learn && isCurrent && following && app.chapterOf(following.id)?.id !== chapterId}
        <section class="actions" class:asking={confirmSkip} aria-label={t("Chapter actions")}>
          {#if confirmSkip}
            <InlineConfirm message={skipMessage} confirmLabel={t("Skip this chapter")} cancelLabel={t("Keep studying it")} onconfirm={skip} oncancel={() => (confirmSkip = false)} />
          {:else}
            <!-- What skipping means on the left, the choice on the right. -->
            <p class="note">{t("Sections you skip stay on the route. You can come back and study them at any time.")}</p>
            <button class="btn" onclick={() => (confirmSkip = true)}>{t("Skip to the next chapter")}</button>
          {/if}
        </section>
      {/if}
    {/if}
  </article>
{/if}

<style>
  .page {
    display: grid;
    gap: 2rem;
  }

  .eyebrow {
    font-size: var(--step--1);
    color: var(--pencil);
  }

  h1 {
    margin-top: 0.35rem;
    font-family: var(--serif);
    font-size: clamp(var(--step-3), 4.2vw, 2.75rem);
    font-weight: 600;
    line-height: 1.1;
    text-wrap: balance;
  }

  .summary {
    margin-top: 0.9rem;
    font-family: var(--serif);
    font-size: var(--step-1);
    line-height: 1.45;
    color: var(--ink-soft);
  }

  .eyebrow-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 1rem;
  }

  .back {
    margin: -0.3rem 0;
  }

  h2 {
    margin-bottom: 0.6rem;
  }

  .sections {
    display: grid;
    gap: 0.4rem;
    margin: 0;
    padding: 0;
    list-style: none;
    counter-reset: section;
  }

  .open {
    display: grid;
    gap: 0.3rem;
    width: 100%;
    padding: 0.65rem 0.85rem;
  }

  .title {
    font-size: var(--step-0);
    font-weight: 600;
  }

  .title::before {
    counter-increment: section;
    content: counter(section) '. ';
    color: var(--pencil);
    font-weight: 400;
  }

  .meta {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.2rem 0.7rem;
    font-size: var(--step--1);
    color: var(--pencil);
  }

  .meta .saved {
    color: var(--accent);
  }

  .open-tasks {
    display: grid;
    gap: 1rem;
  }

  .open-tasks h2 {
    margin-bottom: 0;
  }

  .open-tasks h2 span {
    color: var(--pencil);
    font-weight: 400;
  }

  .coverage p {
    font-size: var(--step-0);
  }

  .coverage :global(a) {
    display: inline-block;
    margin-top: 0.5rem;
    font-size: var(--step--1);
  }

  .note {
    margin-top: 0.25rem;
    font-size: var(--step--1);
    color: var(--pencil);
  }

  .actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.75rem 1.5rem;
    padding: 1rem 1rem 1rem 1.35rem;
    border-radius: var(--radius);
    background: var(--accent-wash);
  }

  .actions .note {
    flex: 1 1 18rem;
    margin: 0;
  }

  .actions.asking {
    display: grid;
  }
</style>
