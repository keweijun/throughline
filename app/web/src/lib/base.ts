// The site's path prefix: where the page is served. Built in as Vite's `base` (`VITE_BASE`, default `/`), so a host that
// serves the app under a path (`/learn/`) builds the page with that base instead of patching requests at run time.
// Every address the page asks for goes through `site()`.

const BASE = import.meta.env.BASE_URL.replace(/\/+$/, '');

/** The site's address of one of the app's paths (`/api/session` → `/learn/api/session` under `/learn/`). */
export function site(path: string): string {
  return BASE && path.startsWith('/') && !path.startsWith('//') ? BASE + path : path;
}
