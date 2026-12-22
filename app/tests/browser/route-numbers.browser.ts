import { test, expect } from './fixture';

test('the route shows a chapter number once, in its badge, and still says it to a screen reader', async ({ page, course }) => {
  await course('chapters_browser_fixture');
  const chapter = page.locator('#route .chapter').first();
  await expect(chapter.locator('.route-badge')).toHaveText('1');
  await expect(chapter.getByRole('button', { name: /^Chapter 1 · States/ })).toBeVisible();
  const said = chapter.locator('.chapter-name .name .visually-hidden');
  await expect(said).toHaveText(/^Chapter 1 ·\s*$/);
  expect((await said.boundingBox())!.width).toBeLessThanOrEqual(1);
});
