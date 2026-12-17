// The site's path prefix: where the page is served. Every address the page asks for goes through `site()`.
//
// Built with an absolute base (`VITE_BASE=/learn/`, default `/`), that is the prefix. Built with a relative base
// (`VITE_BASE=./`), the server decides per request: it writes `<base href="/learn/">` into the page, and the prefix is
// that element's path. That lets one build serve one site under a path and another at its root.

function prefix(): string {
  const built = import.meta.env.BASE_URL;
  if (built.startsWith('/')) return built;
  const element = typeof document === 'undefined' ? null : document.querySelector('base');
  return element ? new URL(element.href).pathname : '/';
}

const BASE = prefix().replace(/\/+$/, '');

/** The site's address of one of the app's paths (`/api/session` → `/learn/api/session` under `/learn/`). */
export function site(path: string): string {
  return BASE && path.startsWith('/') && !path.startsWith('//') ? BASE + path : path;
}

/** The app's path for a site path (`/learn/courses` → `/courses`): the page's own by default. */
export function here(pathname = location.pathname): string {
  return BASE && (pathname === BASE || pathname.startsWith(BASE + '/')) ? pathname.slice(BASE.length) || '/' : pathname;
}
