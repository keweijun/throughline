<script lang="ts">
  import { host } from '../lib/host.svelte';
  import { t } from '../lib/i18n.svelte';
  import { course as app } from '../lib/course.svelte';
  import { live } from '../lib/live.svelte';
  import { studio } from '../lib/studio.svelte';
  import CodexLink from './CodexLink.svelte';
  import Studio from './Studio.svelte';
  import StudioChats from './StudioChats.svelte';
  import TeachingPreferences from './TeachingPreferences.svelte';
  import CourseCover from './CourseCover.svelte';

  // The course's Studio place, the first of its three places (ADR 0017): Codex working on the course, as tall as the
  // window and no wider than a chat needs, with the course and its chats in a column beside it, as Codex lists its
  // threads. A source opens in the side panel on the right, as it does in Learn and Review.
  // Today's library entry for the open course, from the live copy: the cover's name and pattern, the learner's goal (the
  // profile), and how many source locations still need checking (the coverage ledger is a body, so that count is not
  // here: the away view's "Check n source locations" link waits for a field that carries it). The cover's pattern is
  // seeded with the course key where today used the folder name, and Codex requests name the course by its title, since
  // the copy has no folder name (today's library `name`).
  const course = $derived({
    name: live.key ?? '',
    title: app.title,
    cover: app.setting<{ name: string; pattern: string }>('cover') ?? null,
    goal: app.setting<{ goal?: string }>('profile')?.goal ?? null,
    needs_review: 0,
  });
  const route = $derived(app.route);
  const current = $derived(app.chapterOf(app.currentId));
  const currentNumber = $derived(app.chapters.findIndex((c) => c.id === current?.id) + 1);
  const currentDone = $derived(current ? current.section_ids.filter((id) => app.studied(id)).length : 0);

  // One segment per chapter, as wide as its sections, filled as they are studied. A course without chapters is one.
  const strip = $derived(
    (app.chapters.length ? app.chapters : [{ id: '', title: app.title, section_ids: route }]).map((chapter) => {
      const done = chapter.section_ids.filter((id) => app.studied(id)).length;
      return { id: chapter.id, title: chapter.title, total: chapter.section_ids.length, done };
    }),
  );

  // A course started fresh from someone else's package (ADR 0020): the route was built for their goal, so the page asks
  // for the learner's own until Studio records it.
  const imported = $derived(app.setting<object>('imported') ?? null);
  const builtFor = $derived(app.setting<{ goal?: string }>('built_for') ?? null);

</script>

<article class="page filling" aria-labelledby="course-title">
  <div class="place" id="course-studio">
    <!-- The course, its chats and how the learner is taught; it folds away when a source beside Studio needs the room,
         and Studio's own chats menu comes back. -->
    <aside class="studio-aside" aria-label={t('This course')}>
      <header class="head">
        {#if course}
          <div class="cover"><CourseCover {course} featured /></div>
        {/if}
        <h1 id="course-title" class="visually-hidden">{app.title}</h1>
        {#if course?.goal}<p class="goal" title={course.goal}>{course.goal}</p>{/if}
        {#if imported && host.offer.learn}
          <div class="shared">
            <p>
              <span class="chip chip-plain">{t('Shared course')}</span>
              {#if builtFor?.goal}{t('Built for someone else’s goal: {goal}', { goal: builtFor.goal })}{/if}
            </p>
            {#if builtFor}
              <CodexLink class="btn btn-small" prompt={t('$throughline this course was shared with me. Ask me about my goal and background, record them as my learner profile, and say whether the route fits me. ')}>
                {t('Tell Studio your goal')}
              </CodexLink>
            {/if}
          </div>
        {/if}

        <!-- The whole route at a glance; a segment opens its chapter. -->
        <ol class="strip" class:many={strip.length > 12} class:crowded={strip.length > 24} aria-label={t('Chapters')}>
          {#each strip as segment (segment.id || 'all')}
            <li style:flex-grow={Math.max(segment.total, 1)}>
              <button
                class="segment"
                class:current={current?.id === segment.id && !!segment.id && strip.length > 1}
                disabled={!segment.id}
                title={t('{title}: {studied} of {total} sections studied', { title: segment.title, studied: segment.done, total: segment.total })}
                aria-label={t('{title}: {studied} of {total} sections studied', { title: segment.title, studied: segment.done, total: segment.total })}
                onclick={() => app.viewChapter(segment.id)}
              >
                <span class="fill" style:width="{segment.total ? (segment.done / segment.total) * 100 : 0}%"></span>
              </button>
            </li>
          {/each}
        </ol>
        <!-- Which chapter the learner is in; a course of one chapter is the course itself, already named above. -->
        {#if current && strip.length > 1}
          <p class="now">
            {t('Chapter {number}', { number: currentNumber })} · {current.title}
            <span>{t('{studied} of {total} sections studied', { studied: currentDone, total: current.section_ids.length })}</span>
          </p>
        {:else if strip.length === 1}
          <!-- A course of one chapter: the bar is the course, so it says how far along it is. -->
          <p class="now"><span>{t('{studied} of {total} sections studied', { studied: strip[0].done, total: strip[0].total })}</span></p>
        {/if}
      </header>
      {#if studio.available}<StudioChats />{/if}
      {#if host.offer.learn}<TeachingPreferences />{/if}
    </aside>

    {#if studio.available === false}
      <!-- Where Codex cannot run Studio, its hand-offs open a Codex chat instead (ADR 0016). -->
      <section class="away" aria-labelledby="away-title">
        <h2 id="away-title">{t('Change this course')}</h2>
        <p class="lead">{t('Add files, rebuild the route, check pages or change how the course is taught. Each request opens a Codex chat with it typed in; this page updates when Codex is done.')}</p>
        {#if course && !host.studio.hosted}
          <div class="actions">
            <CodexLink class="btn btn-small" prompt={t('$throughline add these files to the course {course}: ', { course: course.title })}>{t('Add files in Codex')}</CodexLink>
            {#if course.needs_review}
              <CodexLink class="btn btn-small" prompt={t('$throughline review the pages that still need review in the course {course}', { course: course.title })}>
                {t('Check {count} source locations in Codex', { count: course.needs_review })}
              </CodexLink>
            {/if}
            <CodexLink class="btn btn-small" chat prompt={t('$throughline in the course {course}, ', { course: course.title })}>{t('Something else in Codex')}</CodexLink>
          </div>
        {/if}
      </section>
    {:else}
      <!-- Studio scrolls inside its own frame, so its writing box stays in view. -->
      <!-- An empty chat has no sheet: the question and the box stand on the page (ADR 0027). The sheet comes with the
           chat, opening out from the middle as the box goes to its foot. -->
      <div class="sheet" class:starting={studio.starting} class:unplaced={!studio.placed}>
        <div class="paper card" aria-hidden="true"></div>
        <div class="frame studio-frame" data-scroller>
          <Studio active={app.courseOpen} />
        </div>
      </div>
    {/if}
  </div>

</article>

<style>
  /* As tall as the window allows; the place keeps the frame and the column to it, so nothing scrolls the page. */
  .page {
    container-type: inline-size;
    height: max(24rem, calc(100dvh - var(--topbar)));
  }

  /* The course column lines up with the route. The chat centres in the rest of the workspace. */
  .place {
    display: grid;
    grid-template-columns: var(--rail) minmax(0, 1fr);
    height: 100%;
  }

  .studio-aside {
    display: grid;
    /* One column no wider than the aside: nothing in it can widen it, and it scrolls only up and down. */
    grid-template-columns: minmax(0, 1fr);
    overflow-x: hidden;
    gap: 1.75rem;
    align-content: start;
    min-width: 0;
    height: 100%;
    overflow-y: auto;
    overscroll-behavior: contain;
    padding: 1.5rem;
    background: var(--sheet);
    border-right: 1px solid var(--rule);
    scrollbar-width: thin;
  }

  .head {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 0.6rem;
  }

  /* A long goal stays four lines; the whole of it is in the tooltip. */
  .goal {
    display: -webkit-box;
    overflow: hidden;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 4;
    line-clamp: 4;
    font-family: var(--serif);
    font-size: var(--step-0);
    line-height: 1.5;
    color: var(--ink-soft);
  }

  .shared {
    display: grid;
    gap: 0.5rem;
    justify-items: start;
    font-size: var(--step--1);
    color: var(--pencil);
  }

  .shared p {
    display: flex;
    flex-wrap: wrap;
    gap: 0.3rem 0.5rem;
    align-items: baseline;
  }

  /* Always one line as wide as the column, however many chapters: the segments and the gaps between them give way,
     so a long course never widens the column or makes it scroll sideways. */
  .strip {
    display: flex;
    gap: 0.25rem;
    min-width: 0;
    margin: 0.15rem 0 0;
    padding: 0;
    list-style: none;
  }

  .strip li {
    flex-basis: 0;
    min-width: 0.5rem;
  }

  .strip.many {
    gap: 2px;
  }

  .strip.many li {
    min-width: 3px;
  }

  .strip.crowded {
    gap: 1px;
  }

  .strip.crowded li {
    min-width: 1px;
  }

  /* Thin segments are bars, not pills, so a part-studied one still reads as part filled. */
  .strip.many .segment {
    border-radius: 2px;
  }

  .segment {
    position: relative;
    display: block;
    width: 100%;
    height: 0.6rem;
    padding: 0;
    overflow: hidden;
    border: 0;
    border-radius: var(--radius-pill);
    background: var(--rule);
    cursor: pointer;
    transition: transform var(--quick) var(--ease-out);
  }

  .segment:disabled {
    cursor: default;
  }

  .segment:hover:not(:disabled) {
    transform: scaleY(1.5);
  }

  .segment.current {
    outline: 2px solid var(--marker);
    outline-offset: 1px;
  }

  .fill {
    position: absolute;
    inset: 0 auto 0 0;
    background: var(--accent);
    transition: width var(--move) var(--ease-out);
  }

  .now {
    display: grid;
    gap: 0.1rem;
    font-size: var(--step--1);
    font-weight: 600;
    color: var(--ink-soft);
  }

  .now span {
    font-weight: 400;
    color: var(--pencil);
  }

  /* Studio is built for the side panel: the same surface and padding here keep its raised writing box and its pinned
     strip (.panel-foot, painted in --sheet) on one ground. Its frame keeps one height, which Studio fills with its box
     at the bottom, so content loading inside it never moves the box from under the learner's pointer. */
  .sheet,
  .away {
    justify-self: center;
    width: min(46rem, 100% - 2rem);
    margin-block: 1.25rem;
  }

  .sheet {
    position: relative;
    min-width: 0;
    /* The frame inside scrolls, so the sheet is never taller than the place however long the chat is. */
    min-height: 0;
    /* Inside the sheet's edge, so what is pinned in the frame never paints over it. */
    padding: 1px;
  }

  /* The sheet itself, under the frame that scrolls: with an empty chat it is folded away below the question, and it
     rises to the frame's top as the chat begins. Its foot never moves, so the box always lands on it. */
  .paper {
    position: absolute;
    inset: 0;
    background: var(--sheet);
    transform-origin: bottom;
    transition: transform var(--move) var(--ease-out), opacity var(--settle) var(--ease-out);
  }

  .starting .paper {
    transform: scaleY(0.6);
    opacity: 0;
  }

  /* Until it is known whether there is a chat to open, no sheet, and none arriving in motion. */
  .unplaced .paper {
    opacity: 0;
    transition: none;
  }

  .frame {
    position: relative;
    display: flex;
    flex-direction: column;
    min-width: 0;
    height: 100%;
    overflow-y: auto;
    /* Scrolling past the transcript's ends never carries on into the page. */
    overscroll-behavior: contain;
    padding: 1.1rem 1.1rem 0;
  }

  /* The place names Studio and lists its chats beside it, so Studio's own heading and chats menu step aside. */
  .frame :global(.studio > .panel-head) {
    display: none;
  }

  .away {
    display: grid;
    gap: 0.75rem;
    align-content: start;
  }

  h2 {
    font-family: var(--serif);
    font-size: var(--step-1);
    font-weight: 600;
  }

  .lead {
    font-size: var(--step--1);
    color: var(--pencil);
  }

  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: 0.4rem;
  }

  /* No room for both (a source open beside Studio, a narrow window): the course column folds away, as Codex hides its
     list of threads, and Studio's own chats menu comes back. */
  @container (max-width: 54rem) {
    .place {
      grid-template-columns: minmax(0, 1fr);
    }

    .studio-aside {
      display: none;
    }

    .frame :global(.studio > .panel-head) {
      display: grid;
    }

    .frame :global(.studio > .panel-head > .panel-bar),
    .frame :global(.studio > .panel-head > .panel-intro) {
      display: none;
    }
  }

  /* The course's cover tops its column. */
  .cover {
    position: relative;
    height: 7.5rem;
    margin-bottom: 0.2rem;
    overflow: hidden;
    border: 1px solid var(--rule);
    border-radius: var(--radius-l);
  }

  .cover :global(.name) {
    font-size: 1.85rem;
  }

  /* Beside its list of chats the box need not name the chat again; it still says where a request came from. */
  .frame :global(.studio:not(.from-elsewhere) .composer .head) {
    display: none;
  }

  @media (prefers-reduced-motion: reduce) {
    .segment,
    .fill,
    .paper {
      transition: none;
    }
  }
</style>
