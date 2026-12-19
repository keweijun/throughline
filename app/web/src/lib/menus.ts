import { t } from './i18n.svelte';
import { course as app, type Chapter } from './course.svelte';
import { learning } from './learning.svelte';
import { reader } from './reader.svelte';
import { host } from './host.svelte';
import type { MenuSpec } from './menu.svelte';
import { BookmarkIcon, BuildIcon, DrillIcon, GoIcon, LessonIcon, NoteIcon, StudioIcon, UnbookmarkIcon } from './menu-icons';
import { askStudio } from './places.svelte';

/**
 * The menus of the route's sections and chapters (ADR 0031), shared by the route, the folded route and the chapter
 * page, so a section offers the same things wherever it is listed.
 */

/** Opens the section and its note box in the Notes tab. */
function addNote(sectionId: string) {
  if (app.viewingId !== sectionId) app.view(sectionId);
  learning.noteQuote = null;
  reader.openPanel('notes');
  requestAnimationFrame(() => requestAnimationFrame(() => document.getElementById('section-note')?.focus()));
}

/** Opens the current section's lesson box on a New lesson (ADR 0023). */
function newLesson(sectionId: string) {
  if (app.viewingId !== sectionId) app.view(sectionId);
  learning.lessonRequest = sectionId;
}

export function sectionMenu(sectionId: string): MenuSpec | null {
  const section = app.section(sectionId);
  if (!section) return null;
  const marked = !!learning.bookmark(sectionId);
  // A New lesson is asked for in the current section's lesson box; another section is studied by moving there first.
  const relearn = sectionId === app.currentId && app.hasLesson(sectionId);
  return {
    label: t('Actions for {section}', { section: section.title }),
    items: [
      { label: t('Open'), icon: GoIcon, run: () => app.openFromRoute(sectionId) },
      host.offer.learn && { label: marked ? t('Remove bookmark') : t('Bookmark section'), icon: marked ? UnbookmarkIcon : BookmarkIcon, run: () => void learning.toggleBookmark(sectionId) },
      host.offer.learn && { label: t('Add a note…'), icon: NoteIcon, run: () => addNote(sectionId) },
      host.offer.learn && relearn && { label: t('New lesson…'), icon: LessonIcon, run: () => newLesson(sectionId), disabled: !!app.runningLesson },
      host.offer.learn && app.studied(sectionId) && { label: t('Drill this section'), icon: DrillIcon, run: () => void learning.startDrill({ kind: 'drill', scope: { concept_ids: [sectionId] } }) },
      host.offer.learn && host.offer.studio !== false && {
        label: t('Ask Studio about this section'),
        icon: StudioIcon,
        run: () => void askStudio({ label: t('Section: {section}', { section: section.title }), text: `section "${section.title}" (${section.id})` }),
      },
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
      { label: t('Open chapter page'), icon: GoIcon, run: () => app.viewChapter(chapter.id) },
      host.offer.learn && !chapter.section_ids.length && !building && {
        label: build ? t('Try building again') : t('Build this chapter'),
        icon: BuildIcon,
        run: () => void app.buildChapter(chapter.id),
        disabled: !!other,
      },
      host.offer.learn && app.chapterStudied(chapter.id) && { label: t('Drill this chapter'), icon: DrillIcon, run: () => void learning.startDrill({ kind: 'chapter', chapter_id: chapter.id }) },
      host.offer.learn && host.offer.studio !== false && {
        label: t('Ask Studio about this chapter'),
        icon: StudioIcon,
        run: () => void askStudio({ label: t('Chapter: {chapter}', { chapter: chapter.title }), text: `chapter "${chapter.title}" (${chapter.id})` }),
      },
    ],
  };
}
