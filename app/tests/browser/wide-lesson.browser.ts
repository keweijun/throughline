import { test, expect } from './fixture';

test('a wide code block and table scroll inside the lesson, and a plan written as JSON is read, not shown', async ({ page, course }) => {
  // Notes whether the plan was ever on the page, also while it was being written.
  await page.addInitScript(() => {
    const w = window as unknown as { leaked: boolean };
    w.leaked = false;
    new MutationObserver(() => {
      if (document.querySelector('.lesson-body')?.textContent?.includes('"remaining"')) w.leaked = true;
    }).observe(document, { childList: true, subtree: true, characterData: true });
  });
  const { errors } = await course('wide_lesson_browser_fixture');
  await page.getByRole('button', { name: 'Start lesson' }).click();
  const lesson = page.locator('.lesson-body').first();
  await expect(lesson).toContainText('Only the boundary tensor crosses machines.');

  // The plan and the check are used.
  await expect(page.getByRole('group', { name: 'Check question' })).toContainText('Which cut crosses the slow link?');
  await expect(page.getByRole('region', { name: 'Step 1 of 2' })).toBeVisible();
  await expect(lesson.locator('pre')).toHaveCount(1);
  expect(await page.evaluate(() => (window as unknown as { leaked: boolean }).leaked)).toBe(false);

  for (const wide of ['pre', 'table']) {
    const size = await lesson.locator(wide).evaluate((node) => {
      const sheet = node.closest('.page')!;
      return { scrolls: node.scrollWidth > node.clientWidth, right: node.getBoundingClientRect().right, sheet: sheet.getBoundingClientRect().right, lesson: node.closest('.lesson')!.getBoundingClientRect().right };
    });
    expect(size.scrolls, `${wide} scrolls`).toBe(true);
    expect(size.right, `${wide} ends inside the sheet`).toBeLessThan(size.sheet);
    expect(size.lesson, `the lesson with a ${wide} ends inside the sheet`).toBeLessThan(size.sheet);
  }
  expect(errors).toEqual([]);
});
