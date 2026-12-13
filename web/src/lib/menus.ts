import { t } from './i18n.svelte';
import { app } from './store.svelte';
import { studio, type StudioOrigin } from './studio.svelte';
import type { MenuItem, MenuSpec } from './menu.svelte';
import type { Chapter } from './types';

/**
 * The menus of the route's sections and chapters (ADR 0030), shared by the route, the folded route and the chapter
 * page, so a section offers the same things wherever it is listed.
 */

/** Opens Studio on a new chat about `origin`, its box focused with `prompt` typed in for the learner to finish. */
export async function askStudio(origin: StudioOrigin, prompt = '') {
  await studio.load();
  if (studio.available) app.drafts.set('studio:new', studio.handoff(prompt, origin));
  app.showStudio({ focus: true });
}

/** Opens the section and its note box in the Notes tab. */
function addNote(conceptId: string) {
  if (app.viewingId !== conceptId) app.view(conceptId);
  app.noteQuote = null;
  app.openPanel('notes');
  requestAnimationFrame(() => requestAnimationFrame(() => document.getElementById('section-note')?.focus()));
}

/** Opens the current section's lesson box on a New lesson (ADR 0023). */
function newLesson(conceptId: string) {
  if (app.viewingId !== conceptId) app.view(conceptId);
  app.lessonRequest = conceptId;
}

/** A group of items with a rule above its first. */
export function group(...items: (MenuItem | false | null | undefined)[]): MenuItem[] {
  return items.filter((item): item is MenuItem => !!item).map((item, index) => (index ? item : { ...item, divided: true }));
}

export function sectionMenu(conceptId: string): MenuSpec | null {
  const concept = app.concept(conceptId);
  if (!concept) return null;
  const marked = !!app.bookmark(conceptId);
  // A New lesson is asked for in the current section's lesson box; another section is studied by moving there first.
  const relearn = conceptId === app.currentId && app.hasLesson(conceptId);
  return {
    label: t('Actions for {section}', { section: concept.title }),
    items: [
      { label: t('Open'), run: () => app.view(conceptId) },
      ...group(
        { label: marked ? t('Remove bookmark') : t('Bookmark section'), run: () => app.toggleBookmark(conceptId) },
        { label: t('Add a note…'), run: () => addNote(conceptId) },
      ),
      ...group(
        relearn && { label: t('New lesson…'), run: () => newLesson(conceptId), disabled: !!app.runningLesson },
        app.studied(conceptId) && { label: t('Drill this section'), run: () => void app.startDrill({ scope: { concept_ids: [conceptId] } }) },
        {
          label: t('Ask Studio about this section'),
          run: () => void askStudio({ label: t('Section: {section}', { section: concept.title }), text: `section "${concept.title}" (${concept.id})` }),
        },
      ),
    ],
  };
}

export function chapterMenu(chapter: Chapter, number: number): MenuSpec {
  const name = app.chapterName(chapter, number);
  const build = app.buildOf(chapter.id)?.status;
  const building = build === 'queued' || build === 'building';
  const other = app.activeBuild && app.activeBuild.chapter_id !== chapter.id;
  return {
    label: t('Actions for {chapter}', { chapter: name }),
    items: [
      { label: t('Open chapter page'), run: () => app.viewChapter(chapter.id) },
      ...group(
        !chapter.concept_ids.length && !building && {
          label: build ? t('Try building again') : t('Build this chapter'),
          run: () => void app.buildChapter(chapter.id),
          disabled: !!other,
        },
      ),
      ...group(
        app.chapterStudied(chapter.id) && { label: t('Drill this chapter'), run: () => void app.startDrill({ kind: 'chapter', chapter_id: chapter.id }) },
        {
          label: t('Ask Studio about this chapter'),
          run: () => void askStudio({ label: t('Chapter: {chapter}', { chapter: chapter.title }), text: `chapter "${chapter.title}" (${chapter.id})` }),
        },
      ),
    ],
  };
}
