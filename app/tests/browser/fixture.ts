// The browser specs' fixture, ported for the new app (the Python app's web/tests/fixture.ts). The specs in web/tests
// stay as they are: scripts/browser-tests.ts copies them beside a fixture.ts that re-exports this file, and runs them.
//
// What changed from the Python fixture:
// - `course(module)` starts `bun tests/browser/hosts/<module>.ts` instead of `python -m tests.<module>`; a host prints
//   its port on its first line, as before.
// - `courseOperation` runs `bun local/cli.ts --workspace <folder>` (the new `throughline` command) instead of Python's.
// - `samplePdf` writes the same text PDF in TypeScript (tests/sample_pdf.py's `write_pdf`).
// - `/api/seen` may not exist yet in the new server: the intro tips are then answered as seen without asking it.
// - `page.route('**/api/sources/...')`, `page.waitForResponse('**/api/sections/enter')`, and `page.request.get(... + '/api/state')`
//   adapt the old single-course URLs to the new `/api/courses/<key>/...` routes and live copy.
// The rest is the Python fixture's, unchanged.

import { test as base, expect, type Page } from '@playwright/test';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const app = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const bun = process.env.BUN ?? 'bun';

/** Runs one course operation on a course folder, as the skill does, for a test that stands in for Codex's work. */
export function courseOperation(folder: string, request: Record<string, unknown>) {
  const result = spawnSync(bun, ['local/cli.ts', '--workspace', folder], { cwd: app, input: JSON.stringify(request), encoding: 'utf-8' });
  if (result.status !== 0) throw new Error(result.stderr || result.stdout);
  return JSON.parse(result.stdout);
}

/** A text PDF with one page per list of lines (tests/sample_pdf.py's write_pdf, without third-party libraries). */
export function samplePdf(pages: string[][]) {
  const escape = (text: string) => text.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
  const objects: (string | null)[] = ['<< /Type /Catalog /Pages 2 0 R >>', null, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  const kids: string[] = [];
  for (const lines of pages) {
    const stream = 'BT /F1 13 Tf 16 TL 56 740 Td ' + lines.map((line) => `(${escape(line)}) ' `).join(' ') + 'ET';
    objects.push(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${objects.length} 0 R >>`);
    kids.push(`${objects.length} 0 R`);
  }
  objects[1] = `<< /Type /Pages /Kids [${kids.join(' ')}] /Count ${kids.length} >>`;
  let out = '%PDF-1.4\n';
  const offsets: number[] = [];
  objects.forEach((body, i) => {
    offsets.push(Buffer.byteLength(out, 'latin1'));
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = Buffer.byteLength(out, 'latin1');
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  out += offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('');
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

/** The host file for a fixture module, or null when no lane has ported it yet. */
export function hostFile(module: string): string | null {
  const file = path.join(app, 'tests/browser/hosts', `${module}.ts`);
  return existsSync(file) ? file : null;
}

/** Starts a disposable course host from a fixture module and opens it. */
async function open(page: Page, module: string, children: ChildProcess[], options: { intro?: boolean } = {}) {
  const file = hostFile(module);
  if (!file) throw new Error(`The fixture host ${module} is not ported yet (app/tests/browser/hosts/${module}.ts)`);
  // The launch update check never reaches GitHub from a test; tests that need an answer route /api/update themselves.
  const env = { ...process.env, THROUGHLINE_UPDATE_URL: 'file:///nonexistent/pyproject.toml' };
  const child = spawn(bun, [file], { cwd: app, env, stdio: ['ignore', 'pipe', 'inherit'] });
  children.push(child);
  const [out] = (await once(child.stdout!, 'data')) as [Buffer];
  const base = `http://127.0.0.1:${out.toString().trim()}`;
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  // The reader's, annotation and section routes name the course now (/api/courses/<key>/...): adapt the old spec globs to them.
  const adaptGlob = (url: unknown) =>
    typeof url !== 'string'
      ? url
      : url === '**/api/sections/enter'
        ? '**/api/courses/*/sections/*/enter'
        : url === '**/api/annotations'
          ? '**/api/courses/*/annotations'
          : url.replace('**/api/sources/', '**/api/courses/*/sources/');
  const route = page.route.bind(page);
  page.route = ((url: Parameters<Page['route']>[0], ...rest: unknown[]) =>
    (route as (...args: unknown[]) => ReturnType<Page['route']>)(adaptGlob(url), ...rest)) as Page['route'];
  const unroute = page.unroute.bind(page);
  page.unroute = ((url: Parameters<Page['unroute']>[0], ...rest: unknown[]) =>
    (unroute as (...args: unknown[]) => ReturnType<Page['unroute']>)(adaptGlob(url), ...rest)) as Page['unroute'];
  const waitForResponse = page.waitForResponse.bind(page);
  page.waitForResponse = ((url: Parameters<Page['waitForResponse']>[0], ...rest: unknown[]) =>
    (waitForResponse as (...args: unknown[]) => ReturnType<Page['waitForResponse']>)(adaptGlob(url), ...rest)) as Page['waitForResponse'];
  const waitForRequest = page.waitForRequest.bind(page);
  page.waitForRequest = ((url: Parameters<Page['waitForRequest']>[0], ...rest: unknown[]) => {
    if (typeof url === 'function') {
      const match = url as (req: Parameters<Extract<Parameters<Page['waitForRequest']>[0], (...a: never[]) => unknown>>[0]) => boolean | Promise<boolean>;
      return (waitForRequest as (...args: unknown[]) => ReturnType<Page['waitForRequest']>)(
        async (req: Parameters<typeof match>[0]) => {
          if (await match(req)) return true;
          const adapted = new Proxy(req, {
            get(target, prop, receiver) {
              if (prop === 'url') return () => target.url().replace(/\/api\/courses\/[^/]+\//, '/api/');
              const value = Reflect.get(target, prop, receiver);
              return typeof value === 'function' ? value.bind(target) : value;
            },
          });
          return await match(adapted);
        },
        ...rest,
      );
    }
    return (waitForRequest as (...args: unknown[]) => ReturnType<Page['waitForRequest']>)(url, ...rest);
  }) as Page['waitForRequest'];
  // Specs that read GET /api/state or POST /api/questions adapt to the new /api/courses/<key>/... routes and live copy.
  const request = page.request;
  const get = request.get.bind(request);
  const courseKey = async () => {
    const session = (await (await get(`${base}/api/session`)).json()) as { courses: { key: string }[] };
    return session.courses[0]?.key;
  };
  const post = request.post.bind(request);
  request.post = (async (url: string, ...rest: unknown[]) => {
    if (url.startsWith(`${base}/api/questions`)) {
      const key = await courseKey();
      url = `${base}/api/courses/${encodeURIComponent(key)}${url.slice(`${base}/api`.length)}`;
    }
    return (post as (...args: unknown[]) => ReturnType<typeof post>)(url, ...rest);
  }) as typeof request.post;
  const legacyState = async () => {
    const key = await courseKey();
    const courseBase = `${base}/api/courses/${encodeURIComponent(key)}`;
    const [liveResponse, annotationsResponse, drillsResponse] = await Promise.all([
      get(`${courseBase}/live`),
      get(`${courseBase}/annotations`),
      get(`${courseBase}/drills`),
    ]);
    const live = (await liveResponse.json()) as { tables: Record<string, { columns: string[]; rows: unknown[][] }> };
    const annotationsBody = annotationsResponse.ok() ? ((await annotationsResponse.json()) as { annotations?: Record<string, unknown>[] }) : null;
    const drillsBody = drillsResponse.ok() ? ((await drillsResponse.json()) as { sessions?: Record<string, unknown>[] }) : null;
    const rows = (name: string) =>
      (live.tables[name]?.rows ?? []).map((r) => Object.fromEntries(live.tables[name].columns.map((c, i) => [c, r[i]])));
    const settings = Object.fromEntries(rows('course_settings').map((r) => [String(r.key), r.value]));
    const state = {
      course: settings.metadata ?? {},
      position: settings.position ?? {},
      turns: rows('turns'),
      annotations: annotationsBody?.annotations ?? rows('annotations').map((a) => ({ ...a, concept_id: a.concept_id ?? a.section_id })),
      key_points: rows('key_points').map((k) => ({ ...k, concept_id: k.concept_id ?? k.section_id })),
      drills: drillsBody?.sessions ?? rows('drill_sessions'),
      sheets: rows('sheets'),
      session: { recent_interactions: rows('interactions') },
    };
    return { liveResponse, state };
  };
  request.get = (async (url: string, ...rest: unknown[]) => {
    if (url !== `${base}/api/state`) return (get as (...args: unknown[]) => ReturnType<typeof get>)(url, ...rest);
    const { liveResponse, state } = await legacyState();
    return Object.assign(Object.create(Object.getPrototypeOf(liveResponse)), liveResponse, { json: async () => state });
  }) as typeof request.get;
  // The same for specs that fetch the old addresses from inside the page: GET /api/state answers the shape above, and
  // POST /api/annotations goes to the course's route (the rewrite names the course in the path). Leave cross-site /
  // opaque-origin requests (e.g. a sandboxed Python cell probing the host) to the real server so CORS still blocks them.
  const isCrossOrigin = (headers: Record<string, string>) => headers['sec-fetch-site'] === 'cross-site' || headers.origin === 'null';
  await route(`${base}/api/state`, async (r) =>
    isCrossOrigin(r.request().headers()) ? r.fallback() : r.fulfill({ json: (await legacyState()).state }),
  );
  await route(`${base}/api/annotations`, async (r) => {
    if (isCrossOrigin(r.request().headers())) return r.fallback();
    const key = await courseKey();
    const response = await r.fetch({ url: `${base}/api/courses/${encodeURIComponent(key)}/annotations` });
    const body = await response.json().catch(() => ({}));
    await r.fulfill({ response, json: body.result ?? body });
  });
  // Codex is never asked for its models from a test; tests that need a list route /api/models themselves.
  await page.route('**/api/models', (route) => route.fulfill({ json: { models: [] } }));
  // The first-run series and the once-per-learner Studio introduction (ADR 0017, issue #229) are taken as seen, unless
  // a test asks to see them.
  if (!options.intro) {
    await page.route('**/api/seen', async (route) => {
      if (route.request().method() !== 'GET') return route.fallback();
      try {
        const response = await route.fetch();
        const body = response.ok() ? await response.json() : {};
        await route.fulfill({ response, status: 200, json: { ...body, seen: [...(body.seen ?? []), 'studio-intro', 'welcome'] } });
      } catch {
        // The page reloaded or the test ended while this was on its way, so nobody waits for the answer.
        await route.abort().catch(() => {});
      }
    });
  }
  await page.goto(base);
  return { base, errors };
}

export const test = base.extend<{ course: (module: string, options?: { intro?: boolean }) => Promise<{ base: string; errors: string[] }> }>({
  course: async ({ page }, use) => {
    const children: ChildProcess[] = [];
    await use((module, options) => open(page, module, children, options));
    // A request still being answered as the test ends must not fail the whole run.
    await page.unrouteAll({ behavior: 'ignoreErrors' });
    for (const child of children) child.kill();
  },
});

export { expect };

export async function dragSelect(page: Page, locator: ReturnType<Page['locator']>, width = 240) {
  await locator.scrollIntoViewIfNeeded();
  // A drag at the window's bottom edge makes the browser scroll the page under the pointer, so bring it up first.
  const viewport = page.viewportSize()!;
  const near = (await locator.boundingBox())!;
  if (near.y + near.height > viewport.height - 48) await locator.evaluate((node) => node.scrollIntoView({ block: 'center', behavior: 'instant' }));
  const box = (await locator.boundingBox())!;
  await page.mouse.move(box.x + 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + Math.min(width, box.width - 2), box.y + box.height / 2, { steps: 10 });
  await page.mouse.up();
  return page.evaluate(() => window.getSelection()!.toString());
}

/**
 * Waits until `measure` gives the same value on the element for three frames in a row, and returns it: a smooth
 * scroll, or one the wheel started, has come to rest. A click while something scrolls lands on whatever passes under
 * the pointer.
 */
export function untilStill<T extends Element>(locator: ReturnType<Page['locator']>, measure: (element: T) => number) {
  return locator.evaluate(
    (element, source) =>
      new Promise<number>((done) => {
        const read = new Function(`return (${source})`)() as (element: Element) => number;
        let last = NaN;
        let still = 0;
        const frame = () => {
          const value = read(element);
          still = value === last ? still + 1 : 0;
          last = value;
          if (still >= 3) done(value);
          else requestAnimationFrame(frame);
        };
        requestAnimationFrame(frame);
      }),
    measure.toString(),
  );
}

/** Language lives in the Settings dialog, under Appearance, its first pane; choose it there and close the dialog again. */
export async function chooseLanguage(page: Page, language: 'en' | 'zh-CN') {
  await page.getByRole('button', { name: /^(Settings|设置)$/ }).click();
  await page.getByRole('radio', { name: language === 'en' ? 'English' : '简体中文' }).check();
  await page.getByRole('button', { name: /^(Close|关闭)$/ }).click();
}

/**
 * Navigates to All courses from a course (opening #course-picker if closed), an open picker, New course, or the list
 * itself (which has no All courses button: the page names itself).
 */
export async function openAllCourses(page: Page) {
  const allCourses = page.locator('#open-courses');
  const switcher = page.locator('#switch-course');
  const list = page.getByRole('heading', { level: 1, name: /^(All courses|全部课程)$/ });
  await expect(allCourses.or(switcher).or(list).first()).toBeVisible();
  if (await allCourses.isVisible()) return allCourses.click();
  if (await switcher.isVisible()) {
    await switcher.click();
    return allCourses.click();
  }
}

/**
 * The text in a writing box. The composer is a CodeMirror editor, not a text area, so it has no value: its lines are
 * read from the page, leaving out the placeholder shown while it is empty.
 */
export function editorText(box: ReturnType<Page['locator']>) {
  return box.evaluate((node) =>
    [...node.querySelectorAll('.cm-line')]
      .map((line) => {
        const copy = line.cloneNode(true) as HTMLElement;
        copy.querySelectorAll('.cm-placeholder').forEach((p) => p.remove());
        return copy.textContent ?? '';
      })
      .join('\n'),
  );
}
