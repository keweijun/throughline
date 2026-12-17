import { t } from './i18n.svelte';
import { course as app, type Chapter } from './course.svelte';
import type { MenuSpec } from './menu.svelte';
import { BuildIcon, GoIcon, StudioIcon } from './menu-icons';
import { askStudio } from './places.svelte';

/**
 * The menus of the route's sections and chapters (ADR 0031), shared by the route, the folded route and the chapter
 * page, so a section offers the same things wherever it is listed. Today's items that belong to other lanes (bookmark,
 * Add a note…, New lesson…, Drill) join these when those lanes port them.
 */

export function sectionMenu(sectionId: string): MenuSpec | null {
  const section = app.section(sectionId);
  if (!section) return null;
  return {
    label: t('Actions for {section}', { section: section.title }),
    items: [
      { label: t('Open'), icon: GoIcon, run: () => app.openFromRoute(sectionId) },
      {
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
      !chapter.section_ids.length && !building && {
        label: build ? t('Try building again') : t('Build this chapter'),
        icon: BuildIcon,
        run: () => void app.buildChapter(chapter.id),
        disabled: !!other,
      },
      {
        label: t('Ask Studio about this chapter'),
        icon: StudioIcon,
        run: () => void askStudio({ label: t('Chapter: {chapter}', { chapter: chapter.title }), text: `chapter "${chapter.title}" (${chapter.id})` }),
      },
    ],
  };
}
