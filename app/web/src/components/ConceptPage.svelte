<script lang="ts">
  import { whenNear } from '../lib/inview';
  let practiceNear = $state(false);
  const near = (element: Element, onNear: () => void) => ({ destroy: whenNear(element, onNear) });
  import { Bookmark, BookmarkCheck, ChevronDown, X } from 'lucide';
  import Icon from './Icon.svelte';
  import { t } from '../lib/i18n.svelte';
  import { course as app } from '../lib/course.svelte';
  import UnitOverview from './UnitOverview.svelte';
  import Lesson from './Lesson.svelte';
  import LessonRequest from './LessonRequest.svelte';
  import Practice from './Practice.svelte';
  import NextSection from './NextSection.svelte';
  import DrillSession from './DrillSession.svelte';
  import KeyPoints from './KeyPoints.svelte';
  import StudioIntro from './StudioIntro.svelte';
  import CodexLink from './CodexLink.svelte';
  import InlineConfirm from './InlineConfirm.svelte';
  import { learning } from '../lib/learning.svelte';
  import { reader } from '../lib/reader.svelte';
  import { host } from '../lib/host.svelte';

  // Today's section page (web/src/components/ConceptPage.svelte), drawn at once from the live copy (title, position,
  // lessons and their steps) while the section's bodies (overview, lesson texts, checks) load. Bookmarks, key points,
  // saved questions, warm-ups, practice and Up next come with their lanes.
  let { conceptId }: { conceptId: string | null } = $props();

  // The overview is a reference the learner opens; the teacher's first lesson opens the chapter with its own.
  let overviewOpen = $state(false);

  const concept = $derived(app.section(conceptId));
  const index = $derived(app.routeIndex(conceptId));
  const total = $derived(app.route.length);
  const isCurrent = $derived(conceptId === app.currentId);
  const lessons = $derived(app.lessons(conceptId));
  // What a New lesson replaced stays to read, folded above the lesson that replaced it (ADR 0023).
  const earlier = $derived(lessons.filter((l) => app.replaced(l)));
  const current = $derived(lessons.filter((l) => !app.replaced(l)));
  // The warm-up on offer for this section (its stale prerequisites), or the one already taken while it is open.
  const warmUp = $derived(conceptId ? learning.review?.warm_ups[conceptId] : undefined);
  // A warm-up is a short drill session (ADR 0025), shown here until the lesson starts.
  const warmUpSession = $derived(learning.drillSessions.find((s) => s.kind === 'warm_up' && s.concept_id === conceptId));
  const position = $derived(app.position);
  // Key points (ADR 0024) end the lesson at the learner's position and open a finished section they come back to;
  // while a lesson is being taught, the points it will rewrite wait.
  const points = $derived(learning.sectionKeyPoints(conceptId));
  const teaching = $derived(!!app.openLesson(conceptId) || lessons.some((l) => l.status === 'running'));
  const explanations = $derived(learning.explanationsFor(conceptId));
  const chapter = $derived(app.chapterOf(conceptId));
  const bookmarked = $derived(!!learning.bookmark(conceptId));
  const overview = $derived(conceptId ? app.overviews.get(conceptId) : undefined);
  // Moving here while a lesson step is being written stops it, so the move is confirmed beside its button first.
  let confirmMove = $state(false);
  $effect(() => {
    void conceptId;
    confirmMove = false;
  });

  function study() {
    if (app.moveStops) confirmMove = true;
    else void app.enter(conceptId!);
  }

  function studyAnyway() {
    confirmMove = false;
    void app.enter(conceptId!);
  }

  $effect(() => {
    if (conceptId) void app.openSection(conceptId);
  });
  $effect(() => {
    if (isCurrent && !lessons.length) learning.ensureReview();
  });

  function openQuestion(id: string) {
    learning.focusThread = id.replace(/^web:/, '');
    reader.openPanel('questions');
  }

  // A prerequisite not studied yet is named before the learner moves here, so they choose knowingly; nothing blocks it.
  const missing = $derived((concept?.prerequisites ?? []).filter((id) => !app.studied(id)).map((id) => app.section(id)?.title ?? id));
  // The section's goal, shown inside About this section. One that only repeats the title, or the teacher's
  // "Afterwards you can" in the same card, says nothing, so it is left out.
  const goal = $derived.by(() => {
    const text = ((isCurrent ? position?.goal : '') || concept?.objective || concept?.goal || '').trim();
    const plain = (s: string) => s.toLocaleLowerCase().replace(/[\s.:;!?·…-]+/g, ' ').trim();
    const ability = overview?.origin === 'teacher' ? overview.target_ability : '';
    return text && plain(text) !== plain(concept?.title ?? '') && plain(text) !== plain(ability ?? '') ? text : '';
  });
  // The question the section answers, from the teacher's overview; it stands on the card itself.
  const question = $derived(overview?.origin === 'teacher' ? overview.core_problem : '');

  function toggleOverview(event: Event) {
    overviewOpen = (event.currentTarget as HTMLDetailsElement).open;
  }
</script>

{#snippet chevron()}
  <span class="chev"><Icon icon={ChevronDown} size={16} /></span>
{/snippet}

{#if !conceptId || !concept}
  <section class="empty empty-state">
    <h2>{t("No learning route yet")}</h2>
    <p>{t("Codex builds the route from your files. This page updates by itself when it is done.")}</p>
    {#if app.title && host.offer.learn && host.offer.studio !== false}
      <CodexLink class="btn btn-primary" prompt={t('$throughline build the route for the course {course}', { course: app.title })}>
        {t('Build the route in Studio')}
      </CodexLink>
    {/if}
  </section>
{:else}
  <article class="page" aria-labelledby="concept-title" data-section={conceptId}>
    {#if host.offer.learn && host.offer.studio !== false}<StudioIntro />{/if}
    {#if !isCurrent && host.offer.learn}
      <div class="previewing" role="note">
        <p>
          {t("You're previewing this section. Your learning position stays at")}
          <strong>{app.section(app.currentId)?.title}</strong>.
          {#if missing.length}{t("{section} builds on {titles}, which you have not studied yet.", { section: concept.title, titles: missing.join(', ') })}{/if}
        </p>
        <!-- Studying a section never marks the ones in between (ADR 0006). -->
        {#if confirmMove && app.moveStops}
          <InlineConfirm message={app.moveStops} confirmLabel={t("Study from here")} onconfirm={studyAnyway} oncancel={() => (confirmMove = false)} />
        {:else}
          <div class="previewing-actions">
            <button class="btn btn-small btn-primary" data-action="enter-section" onclick={study}>{t("Study from here")}</button>
            <button class="btn btn-small btn-quiet away" onclick={() => app.openFromRoute(app.currentId!)}>{t("Back to current section")}</button>
          </div>
        {/if}
      </div>
    {/if}

    <header class="head">
      <div class="eyebrow-row">
        {#if chapter && app.chapters.length > 1}
          <p class="eyebrow">
            <button class="chapter-link" onclick={() => app.viewChapter(chapter.id)}>{chapter.title}</button>
            · {t('Section {number} of {total}', { number: chapter.section_ids.indexOf(conceptId) + 1, total: chapter.section_ids.length })}
          </p>
        {:else}
          <p class="eyebrow">{t('Section {number} of {total}', { number: index + 1, total })}</p>
        {/if}
        {#if host.offer.learn}
          <button
            class="btn btn-quiet btn-small bookmark"
            aria-label={bookmarked ? t("Bookmarked") : t("Bookmark section")}
            aria-pressed={bookmarked}
            onclick={() => learning.toggleBookmark(concept.id)}
            title={t("Bookmarks are yours. The teacher does not see them.")}
          >
            <Icon icon={bookmarked ? BookmarkCheck : Bookmark} size={16} />
            <span>{bookmarked ? t("Bookmarked") : t("Bookmark section")}</span>
          </button>
        {/if}
      </div>
      <h1 id="concept-title">{concept.title}</h1>
      <!-- One card under the title: the question the section answers, opening to its overview and goal. -->
      {#if overview}
        <details class="overview" open={overviewOpen} ontoggle={toggleOverview}>
          <summary>
            {#if question}
              <span class="question">{question}</span>
              <span class="more">{t("About this section")} {@render chevron()}</span>
            {:else}
              <span class="label">{t("About this section")}</span>
              {@render chevron()}
            {/if}
          </summary>
          <div class="about-body"><UnitOverview sectionId={conceptId} {overview} {goal} asked={!!question} /></div>
        </details>
      {:else}
        <p class="overview loading opening-line" aria-busy="true">{t("Loading the section overview…")}</p>
      {/if}
      {#if isCurrent}
        {#if position?.progress}
          <details class="left-off">
            <summary>{t("Where you left off")}</summary>
            <p>{position.progress}</p>
          </details>
        {/if}
      {/if}
    </header>

    {#if points && !isCurrent && !teaching}
      <div class="points top"><KeyPoints value={points} /></div>
    {/if}

    {#if explanations.length}
      <section class="saved card" aria-labelledby="saved-title">
        <h2 id="saved-title">{t("Saved for this section")}</h2>
        <p class="note">
          {#if explanations.some((e) => e.status === 'pending')}
            {t("You asked these earlier and got a short answer. The full explanation is part of this section's lesson.")}
          {:else}
            {t("Questions from earlier sections that this section's lesson explained in full.")}
          {/if}
        </p>
        <ul>
          {#each explanations as item (item.id)}
            <li>
              <span class="chip chip-{item.status === 'pending' ? 'accent' : 'good'}">
                {item.status === 'pending' ? t("Explanation pending") : t("Explained")}
              </span>
              <span class="question">{item.question}</span>
              {#if item.id.startsWith('web:')}
                <button class="btn btn-quiet btn-small" onclick={() => openQuestion(item.id)}>{t("Open question")}</button>
              {/if}
            </li>
          {/each}
        </ul>
      </section>
    {/if}

    {#if lessons.length}
      <div class="lessons">
        {#if earlier.length}
          <details class="replaced">
            <summary>{t("Earlier lesson")} <span class="chip">{t("Replaced")}</span></summary>
            {#each earlier as lesson (lesson.id)}
              <Lesson turn={lesson} />
            {/each}
          </details>
        {/if}
        {#each current as lesson (lesson.id)}
          <Lesson turn={lesson} />
        {/each}
      </div>
    {:else if !isCurrent}
      {@const ahead = index - app.routeIndex(app.currentId)}
      <!-- A later section says how far off it is; the banner above offers to study it now (ADR 0006). -->
      <div class="ahead">
        <p>
          {#if ahead > 1}{t("No lesson yet. {count} sections come before it, starting with the one you're on.", { count: ahead })}
          {:else if ahead === 1}{t("No lesson yet. It comes right after the section you're on.")}
          {:else}{t("No lesson yet.")}{/if}
        </p>
        {#if chapter && chapter.id !== app.chapterOf(app.currentId)?.id}
          <div class="previewing-actions">
            <button class="btn btn-small" onclick={() => app.viewChapter(chapter.id)}>{t("Open its chapter")}</button>
          </div>
        {/if}
      </div>
    {/if}

    {#if points && isCurrent && !teaching}
      <div class="points end"><KeyPoints value={points} /></div>
    {/if}

    <!-- While a stepped lesson has steps left, Continue under its latest step is the way on. -->
    {#if isCurrent && !lessons.length}
      <!-- A warm-up on prerequisites studied a while ago, offered once and never in the way of the lesson (ADR 0014). -->
      {#if warmUpSession}
        <aside class="warm-up card session" aria-label={t("Warm-up")}>
          <h2 class="warm-title">{t("Warm-up")}</h2>
          <DrillSession session={warmUpSession} />
        </aside>
      {:else if warmUp && host.offer.learn}
        <!-- Title and dismissal on top, what it is and the choice to take it on one row below. -->
        <aside class="warm-up card" aria-label={t("Warm-up")}>
          <header class="warm-head">
            <h2 class="warm-title">{t("Warm-up")}</h2>
            <button class="btn btn-quiet btn-small btn-round dismiss" onclick={() => learning.dismissWarmUp(conceptId)} aria-label={t("No thanks")} title={t("No thanks")}>
              <Icon icon={X} size={16} />
            </button>
          </header>
          <div class="warm-offer">
            <p>{t("This section builds on {sections}, which you have not practised for a while.", { sections: warmUp.map((id) => app.section(id)?.title ?? id).join(', ') })}</p>
            <button class="btn btn-small" onclick={() => learning.startDrill({ kind: 'warm_up', concept_id: conceptId! }, true)}>{t("Warm up on what this builds on")}</button>
          </div>
        </aside>
      {/if}
    {/if}

    {#if isCurrent && host.offer.learn}
      <LessonRequest conceptId={conceptId} hasLesson={app.hasLesson(conceptId)} open={!!app.openLesson(conceptId)} />
    {/if}

    <!-- Exercises are drawn once they come within a screen of the view, as lessons are typeset (lib/inview): each
         carries Markdown, formulas and an editor, which would otherwise all be built in the frame after the click. -->
    <div class="practice-slot" use:near={() => (practiceNear = true)}>
      {#if practiceNear}<Practice conceptId={conceptId} {isCurrent} />{/if}
    </div>

    {#if isCurrent}
      <NextSection conceptId={conceptId} />
    {/if}
  </article>
{/if}

<style>
  .empty {
    max-width: var(--measure);
    margin: 4rem auto;
  }

  /* A preview is a choice, distinct from an empty panel. */
  .previewing {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.75rem;
    margin-bottom: 2rem;
    padding: 0.7rem 0.9rem;
    border: 0;
    border-radius: var(--radius);
    background: var(--ground);
    font-size: var(--step-0);
    color: var(--ink-soft);
  }

  .head {
    margin-bottom: 1.75rem;
  }

  .eyebrow-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem;
  }

  .bookmark {
    color: var(--pencil);
  }

  @media (max-width: 40rem) {
    .bookmark span {
      display: none;
    }
  }



  .chapter-link {
    text-align: left;
    padding: 0;
    border: 0;
    background: none;
    color: var(--accent);
    font: inherit;
    cursor: pointer;
  }

  .chapter-link:hover {
    text-decoration: underline;
  }

  .previewing-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
  }

  /* Leaving the preview is not one of the choices about this section: it keeps to the right. */
  .away {
    margin-left: auto;
  }

  .bookmark[aria-pressed='true'] {
    color: var(--mine);
    font-weight: 600;
  }


  .eyebrow {
    font-size: var(--step--1);
    color: var(--pencil);
    font-variant-numeric: tabular-nums;
  }

  h1 {
    margin-top: 0.35rem;
    font-family: var(--serif);
    font-size: clamp(var(--step-3), 4.2vw, 2.75rem);
    font-weight: 600;
    font-optical-sizing: auto;
    line-height: 1.16;
    letter-spacing: -0.032em;
    text-wrap: balance;
  }

  .left-off {
    margin-top: 0.9rem;
    font-size: var(--step-0);
    color: var(--ink-soft);
  }

  .left-off summary {
    cursor: pointer;
    color: var(--accent);
    font-weight: 500;
    font-size: var(--step-0);
  }

  .left-off p {
    margin-top: 0.4rem;
  }

  /* The card under the title: the section's question, and About this section, which opens it. */
  .overview {
    margin-top: 1.25rem;
    padding-block: 0.75rem;
    border-block: 1px solid var(--rule);
  }

  /* One line of the page's size, as the loading line is, so the card is the same height loaded or not. */
  .overview summary {
    display: flex;
    align-items: center;
    gap: 1rem;
    min-height: 1.5em;
    font-size: var(--step-0);
    line-height: 1.5;
    cursor: pointer;
    list-style: none;
  }

  .overview summary::-webkit-details-marker {
    display: none;
  }

  /* Its own chevron, on the right, replaces the page's ▸ before a summary. */
  .overview summary::before {
    content: none;
    display: none;
  }

  .overview .question {
    flex: 1;
    min-width: 0;
    font-family: var(--serif);
    font-style: italic;
    color: var(--ink-soft);
  }

  .overview .label {
    flex: 1;
    color: var(--ink);
  }

  .overview .more {
    display: inline-flex;
    flex: none;
    align-items: center;
    gap: 0.3rem;
    color: var(--accent);
    font-size: var(--step--1);
    font-weight: 600;
  }

  .overview .chev {
    flex: none;
    color: var(--accent);
    transition: rotate var(--quick) var(--ease-out);
  }

  .overview[open] .chev {
    rotate: 180deg;
  }

  .about-body {
    margin-top: 0.9rem;
    padding-top: 0.9rem;
    border-top: 1px solid var(--rule);
  }

  /* While the overview loads, the card keeps its place and size, so nothing below it moves when it arrives. */
  .overview.loading::before {
    position: absolute;
    inset: auto 0 0;
  }

  .overview.loading {
    position: relative;
    color: var(--pencil);
    font-size: var(--step-0);
    line-height: 1.5;
  }



  .points.top {
    margin-bottom: 2rem;
  }

  .points.end {
    margin-top: 2.5rem;
  }

  .saved {
    margin-bottom: 2rem;
    padding: 0.85rem 1.1rem;
    border-left: 3px solid var(--accent);
  }

  .saved h2 {
    font-size: var(--step-0);
    font-weight: 600;
  }

  .saved .note {
    margin-top: 0.2rem;
    font-size: var(--step--1);
    color: var(--pencil);
  }

  .saved ul {
    margin: 0.6rem 0 0;
    padding: 0;
    list-style: none;
    display: grid;
    gap: 0.4rem;
  }

  .saved li {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 0.5rem;
    font-size: var(--step-0);
  }

  .saved .question {
    flex: 1 1 14rem;
  }

  .lessons {
    display: grid;
    gap: 2.5rem;
  }

  /* A lesson a New lesson replaced, kept to read: one quiet line until opened. */
  .replaced {
    padding-bottom: 1rem;
    border-bottom: 1px solid var(--rule);
  }

  .replaced summary {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    cursor: pointer;
    color: var(--pencil);
    font-size: var(--step-0);
  }

  .replaced summary:hover {
    color: var(--ink);
  }

  .replaced[open] {
    display: grid;
    gap: 2.5rem;
  }

  .ahead {
    display: grid;
    gap: 0.75rem;
    justify-items: start;
    color: var(--ink-soft);
    font-size: var(--step-0);
  }

  .warm-up {
    display: grid;
    gap: 0.6rem;
    margin: 1.5rem 0 1rem;
    padding: 1rem 1rem 1.1rem 1.35rem;
    border-left: 3px solid var(--marker);
    font-size: var(--step-0);
    color: var(--ink-soft);
  }

  /* A warm-up under way holds question cards with accent borders of their own: no second one around them. */
  .warm-up.session {
    border-left-width: 1px;
  }

  .warm-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 1rem;
  }

  .warm-title {
    font-size: var(--step-0);
    font-weight: 600;
    color: var(--ink);
  }

  .dismiss {
    margin: -0.3rem -0.3rem -0.3rem 0;
    padding: 0.25rem;
    color: var(--pencil);
  }

  .warm-offer {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.6rem 1.25rem;
  }

  .warm-offer p {
    flex: 1 1 18rem;
    margin: 0;
  }
</style>
