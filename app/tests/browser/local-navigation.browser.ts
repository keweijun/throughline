import { test, expect } from './fixture';

test('the switcher can start a new library chat and return to the open course', async ({ page, course }) => {
  const { errors } = await course('studio_browser_fixture');
  const picker = page.locator('#switch-course');
  await picker.press('Enter');
  await expect(page.getByRole('searchbox', { name: 'Find a course' })).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await expect(page.getByRole('button', { name: 'New course', exact: true })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('.studio-part #studio-input')).toBeVisible();
  await page.locator('#open-courses').click();
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(picker).toHaveAccessibleName('Waves');
  expect(errors).toEqual([]);
});

test("the switcher's footer spans the menu, like its list", async ({ page, course }) => {
  await course('studio_browser_fixture');
  await page.locator('#switch-course').click();
  const picker = page.locator('#course-picker');
  await expect(picker.getByRole('button', { name: 'New course', exact: true })).toBeVisible();
  const width = (selector: string) => picker.locator(selector).evaluate((el) => (el as HTMLElement).offsetWidth);
  expect(await width('.actions')).toBe(await width('.course-list'));
});

test('course search preserves the open panel and its controls stay clear of tooltips', async ({ page, course }) => {
  await course('navigation_browser_fixture');
  const questions = page.locator('#toggle-questions');
  await questions.hover();
  const tip = () => questions.evaluate((el) => getComputedStyle(el, '::after').display);
  await expect.poll(tip).not.toBe('none');
  await questions.click();
  await expect.poll(tip).toBe('none');
  await page.locator('#panel-rail #open-search').click();
  await expect(page.getByRole('dialog', { name: 'Search this course' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(questions).toHaveAttribute('aria-pressed', 'true');
});

test('a compact Review shows the sheet scope and folds the list after navigation', async ({ page, course }) => {
  await page.setViewportSize({ width: 930, height: 760 });
  await course('studio_review_browser_fixture');
  await page.locator('#open-review').click();
  const sheet = page.getByRole('button', { name: /Formula sheet: States/ });
  await expect(sheet.locator('.glimpse')).toHaveText('States');
  await sheet.click();
  await expect(page.getByRole('article', { name: 'Formula sheet: States' })).toContainText('Probabilities');
  const ways = page.getByRole('button', { name: 'Ways to review' });
  await expect(ways).toHaveAttribute('aria-expanded', 'false');
  await ways.click();
  await page.getByRole('button', { name: 'Key points', exact: true }).click();
  await expect(ways).toHaveAttribute('aria-expanded', 'false');
  await expect(ways).toBeFocused();
});

test('Help and Settings stay in the top-right corner in a course and in the library', async ({ page, course }) => {
  await course('navigation_browser_fixture');
  const gear = page.locator('#open-settings');
  const help = page.locator('#open-help');
  const rail = page.locator('#panel-rail');
  await expect(rail.getByRole('button')).toHaveCount(6);
  const size = await page.locator('#open-study').evaluate((el) => getComputedStyle(el).fontSize);
  await expect(page.locator('#switch-course')).toHaveCSS('font-size', size);
  const inCourse = (await gear.boundingBox())!;
  expect(inCourse.y).toBeLessThan(56);
  expect(inCourse.x + inCourse.width).toBeGreaterThan(page.viewportSize()!.width - 24);
  expect((await help.boundingBox())!.x).toBeLessThan(inCourse.x);
  // Settings sits right above the rail's icons.
  expect(inCourse.x).toBe((await page.locator('#open-search').boundingBox())!.x);
  for (const tool of await rail.getByRole('button').all()) {
    await expect(tool).toHaveCSS('width', '44px');
    await expect(tool).toHaveCSS('height', '44px');
    await expect(tool.locator('svg.lucide')).toHaveAttribute('width', '20');
  }
  await page.locator('#switch-course').click();
  await page.locator('#open-courses').click();
  await expect(rail.getByRole('button')).toHaveCount(2);
  await expect(help).toBeVisible();
  expect(await gear.boundingBox()).toEqual(inCourse);
});

test('the library list scrolls to the top of the window, under Help and Settings', async ({ page, course }) => {
  await page.setViewportSize({ width: 1000, height: 420 });
  await course('library_browser_fixture');
  const title = page.getByRole('heading', { name: 'All courses', level: 1 });
  await expect(title).toBeVisible();
  const stage = page.locator('#stage');
  expect((await stage.boundingBox())!.y).toBe(0);
  // Unscrolled, the page still starts below the bar.
  expect((await title.boundingBox())!.y).toBeGreaterThan(56);
  await stage.evaluate((el) => el.scrollTo({ top: 150, behavior: 'instant' }));
  // What is drawn in the bar's height is the list itself, and it takes the pointer there.
  expect(await page.evaluate(() => !!document.elementFromPoint(300, 20)?.closest('#stage'))).toBe(true);
  await page.locator('#open-settings').click();
  await expect(page.getByRole('dialog')).toBeVisible();
});

test('a new course chat starts right under the top bar', async ({ page, course }) => {
  // A computer without Codex, as in CI, shows a warning above the chat.
  await page.route('**/api/checks', (route) => route.fulfill({ json: { checks: [], checking: false } }));
  const { errors } = await course('studio_browser_fixture');
  await page.locator('#switch-course').click();
  await page.getByRole('button', { name: 'New course', exact: true }).click();
  const importing = page.getByRole('button', { name: 'Import a course' });
  await expect(importing).toBeVisible();
  await page.locator('#studio-input').pressSequentially('hello');
  await page.keyboard.press('Control+Enter');
  await expect(page.locator('.studio-part .said-by-codex')).toHaveText('done');
  await expect(importing).toHaveCount(0);
  const top = async (selector: string) => (await page.locator(selector).boundingBox())!;
  const bar = await top('.topbar');
  expect((await top('.studio-part .frame')).y - (bar.y + bar.height)).toBeLessThan(16);
  expect(errors).toEqual([]);
});

test('a failed install takes precedence over an available update on the Settings gear', async ({ page, course }) => {
  await page.route('**/api/health', (route) => route.fulfill({ json: { pid: 1 } }));
  await page.route('**/api/update', (route) => route.fulfill({ json: { available: true, latest: '1.0.1' } }));
  await page.route('**/api/update/install', (route) => route.fulfill({
    json: { update: { state: 'failed', to: '1.0.1' } },
  }));
  await course('library_browser_fixture');
  const settings = page.getByRole('button', { name: 'Settings', exact: true });
  await expect(settings).toHaveAccessibleDescription('Update failed');
  await expect(settings.locator('.warning')).toBeVisible();
  await expect(settings.locator('.progress, .dot')).toHaveCount(0);
  await settings.click();
  await expect(page.getByRole('dialog').getByRole('button', { name: 'Try again' })).toBeVisible();
});
