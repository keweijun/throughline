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
  {
    spec: 'reader.spec.ts',
    title: 'keyboard shortcuts move between sections and open the panels',
    reason: "Single-letter shortcuts were dropped in 1.0 (the owner's decision)",
  },
];

/** Narrow replacements for specs that assume the earlier navigation, a Python-only endpoint, error name, or binary. */
export const REWRITES: SpecRewrite[] = [
  {
    spec: 'reopen.spec.ts',
    reason: 'Throughline keeps its browser data under throughline: (src/lib/storage.ts): a saved screen is account data.',
    find: '      `screen:${id}`,',
    replace: '      `throughline:account:screen:${id}`,',
  },
  {
    spec: 'reader.spec.ts',
    reason: 'Throughline keeps its browser preferences under throughline: (src/lib/storage.ts).',
    find: "localStorage.setItem('panel-width', '380')",
    replace: "localStorage.setItem('throughline:panel-width', '380')",
  },
  {
    spec: 'settings.spec.ts',
    reason: 'Throughline keeps its browser preferences under throughline: (src/lib/storage.ts).',
    find: "localStorage.getItem('reading')])).toEqual([undefined, null]);",
    replace: "localStorage.getItem('throughline:reading')])).toEqual([undefined, null]);",
  },
  {
    spec: 'launcher.spec.ts',
    reason: 'The product is Throughline in every language; the Chinese interface no longer calls it 贯学.',
    find: "toContainText('贯学在应用菜单中。')",
    replace: "toContainText('Throughline 在应用菜单中。')",
  },
  {
    spec: 'reader.spec.ts',
    reason: "A citation's card shows a PDF page as a picture; this test checks the excerpt, so its page has no picture, like a text source's.",
    find: "json: { ...(await response.json()), text } }",
    replace: "json: { ...(await response.json()), text, image_url: null } }",
  },
  {
    spec: 'reader.spec.ts',
    reason: "A citation's card shows a PDF page as a picture; this test checks the title against an excerpt, so its page has no picture.",
    find: "json: { ...(await response.json()), title } }",
    replace: "json: { ...(await response.json()), title, image_url: null } }",
  },
  {
    spec: 'reader.spec.ts',
    reason: "A citation's card shows a PDF page as a picture; this test checks the excerpt, so its page has no picture, like a text source's.",
    find: "  const peek = page.getByRole('tooltip');\n  // Background preparation can re-render the lesson under a still mouse; hover again until the peek opens.",
    replace: "  await page.route('**/api/sources/**/page-2', async (route) => {\n    const response = await route.fetch();\n    await route.fulfill({ response, json: { ...(await response.json()), image_url: null } });\n  });\n  const peek = page.getByRole('tooltip');\n  // Background preparation can re-render the lesson under a still mouse; hover again until the peek opens.",
  },
  {
    spec: 'studio.spec.ts',
    reason: 'What Studio is doing shows on its own tab, not in a notice at the right of the top bar.',
    find: "  const status = page.locator('.studio-status');",
    replace: "  const status = page.locator('#open-course');\n  const label = (await status.locator('.wide-only').boundingBox())!;",
  },
  {
    spec: 'studio.spec.ts',
    reason: 'The Studio tab has no dot while Studio is on screen.',
    find: '  await expect(status).toHaveCount(0);',
    replace: "  await expect(status.locator('.dot')).toHaveCount(0);",
  },
  {
    spec: 'studio.spec.ts',
    reason: "The Studio tab's dot pulses while Codex works, and the label stays where it was.",
    find: "  await expect(status).toHaveText('Studio working…');",
    replace: `  await expect(status.locator('.dot.live-dot')).toBeVisible();
  await expect(status).toHaveAttribute('title', 'Codex is working on your course in Studio');
  expect(await status.locator('.wide-only').boundingBox()).toEqual(label);`,
  },
  {
    spec: 'studio.spec.ts',
    reason: 'The whole Studio tab changes colour when Codex waits, and opens the chat it asks in from another one.',
    find: `  await page.locator('#open-study').click();
  await expect(status).toHaveText('Studio needs you');`,
    replace: `  await page.getByRole('button', { name: 'New chat' }).click();
  await expect(page.locator('#course-studio').getByRole('group', { name: 'Codex wants to run a command' })).toHaveCount(0);
  await page.locator('#open-study').click();
  await expect(status).toHaveClass(/needs/);
  await expect(status).toHaveAttribute('title', 'Codex is waiting for your answer in Studio');`,
  },
  {
    spec: 'studio.spec.ts',
    reason: 'A skill named in a message is a .token; .chip is kept for status pills.',
    find: "  await expect(panel.locator('.user .chip')).toHaveText('$throughline');",
    replace: "  await expect(panel.locator('.user .token')).toHaveText('$throughline');",
  },
  {
    spec: 'studio.spec.ts',
    reason: 'A request no longer takes the focus, which could approve it mid-sentence; Escape declines once in the card.',
    find: `  // The approve button takes focus, so Escape declines at once, as in Codex.
  await expect(request.getByRole('button', { name: 'Approve', exact: true })).toBeFocused();`,
    replace: `  await expect(box).toBeFocused();
  await request.getByRole('button', { name: 'Approve', exact: true }).focus();`,
  },
  {
    spec: 'studio.spec.ts',
    reason: 'Studio attaches the skill itself; its requests no longer name $throughline.',
    find: "toMatch(/^\\$throughline .*Waves/)",
    replace: "toMatch(/^[A-Z].*Waves/)",
  },
  {
    spec: 'studio.spec.ts',
    reason: 'Studio attaches the skill itself; its requests no longer name $throughline.',
    find: "toContainText('$throughline add these files to the course waves:')",
    replace: "toContainText('Add these files to the course waves:')",
  },
  {
    spec: 'studio.spec.ts',
    reason: 'Studio attaches the skill itself; its requests no longer name $throughline.',
    find: "toContainText('$throughline Make a course for my exam on 15 January')",
    replace: "toHaveText('Make a course for my exam on 15 January')",
  },
  {
    spec: 'studio.spec.ts',
    reason: "Codex's questions are asked one at a time, and the card goes once they are answered.",
    find: `  await expect(card.getByRole('group', { name: 'What is the goal?' })).toBeVisible();
  await expect(card.locator('.katex')).toBeVisible();
  const own = card.getByRole('textbox', { name: 'What is the goal?' });
  await expect(own).toHaveCount(0);
  await card.getByLabel('Other').check();
  await own.fill('For my lab');
  await card.getByLabel('Exam (recommended)').check();
  await expect(own).toHaveCount(0);
  await card.getByRole('textbox', { name: 'How deep?' }).fill('Rigorous');
  await card.getByRole('button', { name: 'Answer' }).click();
  // Codex reads the answers in the form its own app sends; the transcript shows them as answers, and the card closes.
  await expect(panel.locator('.said-by-codex').last()).toHaveText('answers: What is the goal?=Exam (recommended); How deep?=Rigorous');
  await expect(panel.locator('.replies')).toContainText('Rigorous');
  await expect(card.getByRole('button', { name: 'Answer' })).toHaveCount(0);
  await expect(card).toContainText('Exam (recommended)');
`,
    replace: `  await expect(card.getByRole('group', { name: 'What is the goal?' })).toBeVisible();
  await expect(card.getByRole('group')).toHaveCount(1);
  await expect(card.locator('.katex')).toBeVisible();
  const own = card.getByRole('textbox', { name: 'What is the goal?' });
  await expect(own).toHaveCount(0);
  await card.getByLabel('Other').check();
  await expect(own).toBeFocused();
  await own.fill('For my lab');
  // Clicking an option moves to the next question; the arrow comes back to it with what was picked.
  await card.getByText('Exam (recommended)').click();
  await expect(card.getByRole('group', { name: 'How deep?' })).toBeVisible();
  await card.getByRole('button', { name: 'Previous question' }).click();
  await expect(card.getByLabel('Exam (recommended)')).toBeChecked();
  await expect(own).toHaveCount(0);
  await card.getByRole('button', { name: 'Next', exact: true }).click();
  await card.getByRole('textbox', { name: 'How deep?' }).fill('Rigorous');
  await card.getByRole('button', { name: 'Answer' }).click();
  await expect(panel.locator('.said-by-codex').last()).toHaveText('answers: What is the goal?=Exam (recommended); How deep?=Rigorous');
  await expect(panel.locator('.replies')).toContainText('Rigorous');
  await expect(card).toHaveCount(0);
`,
  },
  {
    spec: 'welcome.spec.ts',
    reason: 'Help replays the introduction from a link under its list, not from a help row of its own.',
    find: "  await help.getByRole('listitem').filter({ hasText: 'How Throughline works' }).getByRole('button', { name: 'Open' }).click();",
    replace: "  await help.getByRole('button', { name: 'Replay the introduction' }).click();",
  },
  {
    spec: 'annotations.spec.ts',
    reason: 'The note box no longer adds "· only you see this" to its label (the owner found it odd).',
    find: ' · only you see this',
    replace: '',
  },
  {
    spec: 'lists.spec.ts',
    reason: 'The source list stays mounted behind the reader to keep its filters. Check the visible document heading.',
    find: "page.locator('.source-view h2')",
    replace: "page.locator('.source-view h2:visible')",
  },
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
  {
    spec: 'library.spec.ts',
    reason: 'The update dot on Settings opens About in both the library and a course.',
    find: "await page.getByRole('button', { name: 'Update available' }).click();",
    replace: "await page.locator('#open-settings:has(.dot)').click();",
  },
  {
    spec: 'library.spec.ts',
    reason: 'The gear shows installation progress as a ring and describes the percentage.',
    find: `  await expect(page.getByRole('button', { name: /Updating · \\d+%/ })).toBeVisible();`,
    replace: `  await expect(page.locator('#open-settings .progress')).toBeVisible();
  await expect(page.locator('#open-settings')).toHaveAccessibleDescription(/Updating · \\d+%/);`,
  },
  {
    spec: 'library.spec.ts',
    reason: 'The update notice stays on Settings when entering a course. The marked gear opens About directly.',
    find: `  const pill = page.getByRole('button', { name: 'Update available' });
  // The library marks Settings only; a course shows the pill beside its places.
  await expect(page.locator('#open-settings .dot')).toBeVisible();
  await expect(pill).toHaveCount(0);
  await page.locator('.courses > li').filter({ hasText: 'Linear Algebra' }).getByRole('heading').getByRole('button').click();
  await expect(pill).toBeVisible();
  await expect(pill).toHaveAttribute('title', 'Version 0.6.0 is available. Open About to update.');
  await expect(page.getByRole('dialog')).toHaveCount(0);

  // Settings opened the usual way marks About without switching to it.
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Settings' });
  await expect(dialog.getByRole('button', { name: 'About Update' })).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'About Update' })).not.toHaveAttribute('aria-current', 'page');
  await dialog.getByRole('button', { name: 'Close' }).click();

  await pill.click();`,
    replace: `  const settings = page.getByRole('button', { name: 'Settings', exact: true });
  await expect(settings.locator('.dot')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Update available' })).toHaveCount(0);
  await page.locator('.courses > li').filter({ hasText: 'Linear Algebra' }).getByRole('heading').getByRole('button').click();
  await expect(settings.locator('.dot')).toBeVisible();
  await expect(settings).toHaveAccessibleDescription('Version 0.6.0 is available. Open About to update.');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await settings.click();
  const dialog = page.getByRole('dialog', { name: 'Settings' });`,
  },
  {
    spec: 'reader.spec.ts',
    reason: 'Help starts with the section being read, then the course, then the app.',
    find: "['Throughline', 'This course', 'The section you are reading']",
    replace: "['This section', 'This course', 'Throughline']",
  },
  {
    spec: 'reader.spec.ts',
    reason: 'Find the Notes row by its label after shortening the Help text.',
    find: "filter({ hasText: 'Only you see them' })",
    replace: "filter({ has: page.getByText('Notes', { exact: true }) })",
  },
  {
    spec: 'reader.spec.ts',
    reason: 'Find the Studio row by its label after shortening the Help text.',
    find: "filter({ hasText: 'Codex itself, working on your course' })",
    replace: "filter({ has: page.getByText('Studio', { exact: true }) })",
  },
  {
    spec: 'chapters.spec.ts',
    reason: 'The course list names itself; the bar carries no All courses label there.',
    find: "  await expect(page.locator('#open-courses')).toHaveAttribute('aria-current', 'page');",
    replace: "  await expect(page.locator('#open-courses')).toHaveCount(0);",
  },
  {
    spec: 'library.spec.ts',
    reason: 'The course list names itself; the bar carries no All courses label there.',
    find: "  await expect(page.locator('#open-courses')).toHaveAccessibleName('全部课程');",
    replace: "  await expect(page.locator('#open-courses')).toHaveCount(0);",
  },
  {
    spec: 'library.spec.ts',
    reason: 'Name the launch check after the current indicator.',
    find: 'a newer version found at launch marks Settings, and in a course shows a small Update available pill that opens About',
    replace: 'a newer version marks Settings in the library and the course and opens About on click',
  },
  // The local course switcher is the only course list outside the library (ADR 0017).
  ...['chapters', 'drafts', 'library-care', 'library', 'navigation', 'studio'].flatMap((name) => {
    const spec = name + '.spec.ts';
    const reason = 'Reach All courses from a course, an already open switcher or the library.';
    return [
      { spec, reason, find: 'import { test, expect', replace: 'import { test, expect, openAllCourses' },
      { spec, reason, find: "await page.locator('#open-courses').click();", replace: 'await openAllCourses(page);' },
    ];
  }),
  {
    spec: 'library.spec.ts',
    reason: 'The course list is only mounted while the switcher is open.',
    find: '#app-sidebar .course-list',
    replace: '.course-list',
  },
  {
    spec: 'navigation.spec.ts',
    reason: 'Search is on the right rail. The course switcher respects reduced motion.',
    find: `  const rail = page.locator('#app-sidebar');
  const search = page.getByRole('button', { name: 'Search this course' });
  await expect(page.locator('.topbar').getByRole('button', { name: 'Search this course' })).toBeVisible();
  await expect(rail.getByRole('button', { name: 'Search this course' })).toHaveCount(0);
  await rail.getByRole('button', { name: 'Expand the sidebar' }).click();
  await expect(rail.getByRole('searchbox', { name: 'Find a course' })).toBeVisible();
  await expect(rail).toHaveCSS('transition-duration', '0s');
  await rail.getByRole('button', { name: 'Collapse the sidebar' }).click();`,
    replace: `  const search = page.locator('#panel-rail').getByRole('button', { name: 'Search this course' });
  await expect(page.locator('#app-sidebar')).toHaveCount(0);
  await expect(page.locator('#panel-rail #open-help')).toBeVisible();
  await expect(page.locator('#panel-rail #open-settings')).toBeVisible();
  await page.locator('#switch-course').click();
  await expect(page.getByRole('searchbox', { name: 'Find a course' })).toBeFocused();
  await expect(page.locator('#course-picker')).toHaveCSS('animation-name', 'none');
  await page.keyboard.press('Escape');`,
  },
  {
    spec: 'reader.spec.ts',
    reason: 'The right rail takes the theme colour in Local.',
    find: "const rail = page.locator('#app-sidebar');",
    replace: "const rail = page.locator('#panel-rail');",
  },
  {
    spec: 'studio.spec.ts',
    reason: 'Check the switcher for cover art while it is open.',
    find: "  await expect(page.locator('.sidebar').locator('svg.pattern, .cover')).toHaveCount(0);",
    replace: `  await page.locator('#switch-course').click();
  await expect(page.locator('#course-picker')).toBeVisible();
  await expect(page.locator('#course-picker svg.pattern, #course-picker .cover')).toHaveCount(0);`,
  },
  {
    spec: 'studio.spec.ts',
    reason: 'The library page names itself: no All courses label and no switcher in the bar.',
    find: `  // The open course is marked only after leaving the library.
  await page.locator('#toggle-sidebar').click();
  await expect(page.locator('.course-list')).toBeVisible();
  await expect(page.locator('.course-list [aria-current="page"]')).toHaveCount(0);`,
    replace: `  await expect(page.locator('.topbar #open-courses')).toHaveCount(0);
  await expect(page.locator('#switch-course')).toHaveCount(0);`,
  },
  {
    spec: 'studio.spec.ts',
    reason: 'Open the switcher to check the current course.',
    find: `  await expect(page.locator('.course-list [aria-current="page"]')).toHaveCount(1);`,
    replace: `  await page.locator('#switch-course').click();
  await expect(page.locator('.course-list [aria-current="page"]')).toHaveAccessibleName('Waves');`,
  },
  {
    spec: 'studio.spec.ts',
    reason: 'Keep the same narrow Studio column now that the left sidebar is gone.',
    find: `  // window is 860px of page plus the two sidebars.)
  await page.setViewportSize({ width: 968, height: 700 });`,
    replace: `  // window is 860px of page plus the right rail.)
  await page.setViewportSize({ width: 920, height: 700 });`,
  },
  ...['library', 'studio'].map((name) => ({
    spec: name + '.spec.ts',
    reason: 'The course title toggles the searchable course list.',
    find: '#toggle-sidebar',
    replace: '#switch-course',
  })),
  {
    spec: 'reader.spec.ts',
    reason: 'Single-letter shortcuts were dropped; click the Source button instead.',
    find: "await page.keyboard.press('s');",
    replace: "await page.locator('#toggle-source').click();",
  },
  {
    spec: 'reader.spec.ts',
    reason: 'Single-letter shortcuts were dropped; click the Notes button instead.',
    find: "await page.keyboard.press('n');",
    replace: "await page.locator('#toggle-notes').click();",
  },
  {
    spec: 'reader.spec.ts',
    reason: 'Help no longer has a Keyboard shortcuts section; Search keeps the only shortcut badge (Ctrl+K / ⌘K).',
    find: `  await help.getByText('Keyboard shortcuts').click();
  await expect(help.locator('kbd', { hasText: 'd' }).first()).toBeVisible();`,
    replace: `  await expect(help.locator('kbd', { hasText: /Ctrl\\+K|⌘K/ })).toBeVisible();`,
  },
  {
    spec: 'reader.spec.ts',
    reason: 'Single-letter shortcuts were dropped; click the Help button instead.',
    find: `  // Studio has no control of its own to point at; Help opens it on the Course page.
  await page.keyboard.press('?');`,
    replace: `  // Help opens Studio directly.
  await page.locator('#open-help').click();`,
  },
  {
    spec: 'studio.spec.ts',
    reason: 'Single-letter shortcuts were dropped; click the Studio button and focus the box instead.',
    find: "  await page.keyboard.press('d');",
    replace: "  await page.locator('#open-course').click();\n  await page.locator('#studio-input').click();",
  },
  {
    spec: 'chapters.spec.ts',
    reason: 'Single-letter shortcuts were dropped; click the route fold and unfold buttons instead.',
    find: `  await page.keyboard.press('r');
  await expect(page.locator('#route .mini')).toBeVisible();
  await page.keyboard.press('r');
  await expect(page.locator('#route .mini')).toHaveCount(0);`,
    replace: `  await page.getByRole('button', { name: 'Fold the route' }).click();
  await expect(page.locator('#route .mini')).toBeVisible();
  await page.mouse.move(900, 600);
  await page.locator('#route .mini').hover();
  await page.locator('#route .full').getByRole('button', { name: 'Unfold the route' }).click();
  await expect(page.locator('#route .mini')).toHaveCount(0);`,
  },
  {
    spec: 'chapters.spec.ts',
    reason: 'Single-letter shortcuts were dropped; click the route fold and unfold buttons instead.',
    find: `  await page.keyboard.press('r');
  await expect.poll(() => open('.mini .chapter')).toEqual([2, 9]);
  await page.keyboard.press('r');
  await expect.poll(() => open('.full .chapter')).toEqual([2, 9]);`,
    replace: `  await page.getByRole('button', { name: 'Fold the route' }).click();
  await expect.poll(() => open('.mini .chapter')).toEqual([2, 9]);
  await page.mouse.move(900, 300);
  await page.locator('#route .mini').hover();
  await page.locator('#route .full').getByRole('button', { name: 'Unfold the route' }).click();
  await expect.poll(() => open('.full .chapter')).toEqual([2, 9]);`,
  },
  {
    spec: 'navigation.spec.ts',
    reason: 'Single-letter shortcuts were dropped; drop the ? shortcut from the dialog-opening list.',
    find: "  const opens = [() => page.getByRole('button', { name: 'Settings' }).click(), () => page.keyboard.press('?')];",
    replace: "  const opens = [() => page.getByRole('button', { name: 'Settings' }).click()];",
  },
  {
    spec: 'reopen.spec.ts',
    reason: 'Single-letter shortcuts were dropped; click the next section in the route instead.',
    find: "  await page.keyboard.press(']');",
    replace: "  await page.locator('#route .entry[data-section-id]:not([aria-current=\"page\"])').first().click();",
  },
  {
    spec: 'search.spec.ts',
    reason: 'Double-Shift search was dropped; open search with Ctrl+K instead.',
    find: `  await page.keyboard.press('Shift');
  await page.keyboard.press('Shift');`,
    replace: "  await page.keyboard.press('Control+k');",
  },
  {
    spec: 'recovery.spec.ts',
    reason: 'A question can quote several passages, so each names its own lesson.',
    find: "expect(body.selected_turn_id).toBe('a');",
    replace: "expect(body.passages.map((p: { turn_id?: string }) => p.turn_id)).toEqual(['a']);",
  },
  {
    spec: 'review.spec.ts',
    reason: 'A question can quote several passages, so each names its own exercise.',
    find: 'expect((await sent).postDataJSON().selected_task_id).toBeTruthy();',
    replace: 'expect((await sent).postDataJSON().passages[0].task_id).toBeTruthy();',
  },
  {
    spec: 'questions.spec.ts',
    reason: 'A question can quote several passages, so each names its own exercise.',
    find: "expect(body.selected_task_id).toBe('questions:0');",
    replace: "expect(body.passages.map((p: { task_id?: string }) => p.task_id)).toEqual(['questions:0']);",
  },
  {
    spec: 'questions.spec.ts',
    reason: 'The side panel shows no title; click the open answer to leave the box.',
    find: "  await page.locator('#branch-panel h2').click();",
    replace: "  await thread.locator('.answer').first().click();",
  },
  {
    spec: 'questions.spec.ts',
    reason: 'Start shows a first step written ahead, complete at once (ADR 0009), so the lesson can end before its text has loaded; wait for the text.',
    find: "  await page.evaluate(() => {\n    const body = document.querySelector('.lesson-body')!;\n    const start =",
    replace: "  await expect(page.locator('.lesson-body [data-tex]').first()).toBeAttached();\n  await page.evaluate(() => {\n    const body = document.querySelector('.lesson-body')!;\n    const start =",
  },
  {
    spec: 'reader.spec.ts',
    reason: 'The lesson can still be loading at the first scroll, too short to reach 400; scroll again until it holds.',
    find: "  await stage.evaluate((node) => node.scrollTo({ top: 400, behavior: 'instant' }));\n  await expect.poll(() => stage.evaluate((node) => node.scrollTop)).toBe(400);",
    replace: "  await expect.poll(() => stage.evaluate((node) => (node.scrollTo({ top: 400, behavior: 'instant' }), node.scrollTop))).toBe(400);",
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
    out = out.replaceAll(rewrite.find, () => rewrite.replace);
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
