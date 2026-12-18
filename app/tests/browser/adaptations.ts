// Per-spec adaptations applied by app/scripts/browser-tests.ts when staging web/tests/*.spec.ts into
// .browser-tests/tests/. The Python app's specs under web/tests/ stay untouched as reference; every skip or rewrite
// here records a one-line reason and fails loudly if the upstream spec changes.

export interface SpecSkip {
  spec: string;
  title: string;
  reason: string;
}

export interface SpecRewrite {
  spec: string;
  find: string;
  replace: string;
  reason: string;
}

/** Tests whose assumptions the rewrite dropped; staged as `test.skip(...)`. */
export const SKIPS: SpecSkip[] = [
  {
    spec: 'library.spec.ts',
    title: 'a note from a page whose course was switched elsewhere is not saved into the open course',
    reason: 'Dropped in the rewrite: the host serves several courses at once by key, so there is no single open course per host to switch elsewhere.',
  },
  {
    spec: 'library-care.spec.ts',
    title: 'deleting the open course closes it and leaves the library showing what happened',
    reason: 'Dropped in the rewrite: the host serves several courses at once by key, so there is no single open course per host or no_course state.',
  },
  {
    spec: 'reloads.spec.ts',
    title: 'a burst of changes reloads the state once more at most, and a preparation change reloads only preparation',
    reason: 'Dropped in the rewrite: it counts Python whole-state /api/state reloads; the live copy applies changes row by row and has no state reload to coalesce.',
  },
];

/** Narrow replacements for specs that assume a Python-only endpoint, error name, or .venv/bin/python binary. */
export const REWRITES: SpecRewrite[] = [
  {
    spec: 'latex-input.spec.ts',
    reason: 'Enter sends the answer; the live copy shows the teacher working at once, so keys typed straight after land nowhere (today they land in the box before the state reload hides it). The test clears the box instead.',
    find: "  await page.keyboard.press('Enter');\n  await page.keyboard.type('$$\\\\begin{pmat');",
    replace: "  await page.keyboard.press('ControlOrMeta+a');\n  await page.keyboard.press('Backspace');\n  await page.keyboard.type('$$\\\\begin{pmat');",
  },
  {
    spec: 'load-errors.spec.ts',
    reason: 'The rewrite opens a course via GET /api/courses/:key/live with {error: {code, message}}, not Python /api/state and KeyError.',
    find: [
      "  await page.route('**/api/state', (route) => route.fulfill({ status: 500, json: { error: 'Internal error (KeyError); see the host log' } }));",
      "  await course('navigation_browser_fixture');",
      "  const failed = page.getByRole('alert').filter({ hasText: 'This course could not be opened' });",
      "  await expect(failed).toContainText('KeyError');",
      '',
      "  await page.unroute('**/api/state');",
    ].join('\n'),
    replace: [
      "  // Adapted: the rewrite opens a course via GET /api/courses/:key/live with {error: {code, message}}, not Python /api/state and KeyError.",
      "  await page.route('**/api/courses/*/live', (route) =>",
      "    route.fulfill({ status: 500, json: { error: { code: 'internal', message: 'SQLITE_CORRUPT: database disk image is malformed' } } }));",
      "  await course('navigation_browser_fixture');",
      "  const failed = page.getByRole('alert').filter({ hasText: 'This course could not be opened' });",
      "  await expect(failed).toContainText('SQLITE_CORRUPT');",
      '',
      "  await page.unroute('**/api/courses/*/live');",
    ].join('\n'),
  },
  {
    spec: 'library.spec.ts',
    reason: 'Import courseOperation from ./fixture to run operations via bun local/cli.ts --workspace instead of .venv/bin/python.',
    find: "import { test, expect, chooseLanguage } from './fixture';",
    replace: "import { test, expect, chooseLanguage, courseOperation } from './fixture';",
  },
  {
    spec: 'library.spec.ts',
    reason: 'Run course.init via bun local/cli.ts --workspace (courseOperation) instead of .venv/bin/python, which is absent in CI.',
    find: [
      "  execFileSync(python, ['-c', 'import sys; from throughline.api import execute; execute(sys.argv[1], {\"op\": \"course.init\", \"title\": \"Organic Chemistry\"})',",
      "    path.join(library.root, 'organic')], { cwd: root });",
    ].join('\n'),
    replace: [
      '  // Adapted: run course.init via bun local/cli.ts --workspace instead of .venv/bin/python (absent in CI).',
      "  courseOperation(path.join(library.root, 'organic'), { op: 'course.init', title: 'Organic Chemistry' });",
    ].join('\n'),
  },
  {
    spec: 'library.spec.ts',
    reason: 'Run cover.save via bun local/cli.ts --workspace (courseOperation) instead of .venv/bin/python, which is absent in CI and cannot read format 1000.',
    find: [
      "  execFileSync(python, ['-c', 'import sys; from throughline.api import execute; execute(sys.argv[1], {\"op\": \"cover.save\", \"name\": \"QM\", \"pattern\": \"orbits\"})',",
      "    path.join(library.root, 'quantum-v1')], { cwd: root });",
    ].join('\n'),
    replace: [
      '  // Adapted: run cover.save via bun local/cli.ts --workspace instead of .venv/bin/python (absent in CI and cannot read format 1000).',
      "  courseOperation(path.join(library.root, 'quantum-v1'), { op: 'cover.save', name: 'QM', pattern: 'orbits' });",
    ].join('\n'),
  },
];

/** Applies every rewrite and skip registered for `spec` to its source text, throwing if any target no longer matches. */
export function adaptSpec(spec: string, source: string): string {
  let out = source;
  for (const rewrite of REWRITES) {
    if (rewrite.spec !== spec) continue;
    if (!out.includes(rewrite.find)) {
      throw new Error(`Browser test rewrite for ${spec} no longer matches (${rewrite.reason})`);
    }
    // A function, so `$$` in the replacement stays as written rather than reading as a replacement pattern.
    out = out.replace(rewrite.find, () => rewrite.replace);
  }
  for (const skip of SKIPS) {
    if (skip.spec !== spec) continue;
    const single = `test('${skip.title}',`;
    const double = `test(${JSON.stringify(skip.title)},`;
    const target = out.includes(single) ? single : out.includes(double) ? double : null;
    if (!target) {
      throw new Error(`Browser test skip for ${spec} did not find test "${skip.title}" (${skip.reason})`);
    }
    out = out.replace(target, () => `// Skipped: ${skip.reason}\n${target.replace('test(', 'test.skip(')}`);
  }
  return out;
}
