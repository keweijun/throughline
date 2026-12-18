import type { Library } from './types';

/** The rail and course bar offer the same courses, including an archived course only while it is open. */
export function courseList(library: Library | null, filter: string) {
  const query = filter.trim().toLocaleLowerCase();
  return (library?.courses ?? []).filter(c =>
    !c.error && c.concepts && (!c.archived || c.path === library?.active) &&
    [c.title, c.cover?.name, c.current, c.name].some(text => text?.toLocaleLowerCase().includes(query)),
  );
}
