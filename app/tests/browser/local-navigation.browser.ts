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
