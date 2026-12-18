import type { Page } from '@playwright/test';
import { test, expect, dragSelect } from './fixture';

/** The middle of the first line box of a marked passage of one layer, once the panel beside it has finished moving. */
async function passagePoint(page: Page, layer: 'asked' | 'mine') {
  await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => {}))));
  await page.waitForTimeout(300);
  return page.evaluate((layer) => {
    const range = [...(CSS.highlights.get(layer) ?? [])][0] as Range;
    const box = range.getClientRects()[0];
    return { x: box.left + Math.min(20, box.width / 2), y: box.top + box.height / 2 };
  }, layer);
}

test('a marked passage answers the pointer: its note or question shows on hover, and a question opens on click', async ({ page, course }) => {
  const { errors } = await course('navigation_browser_fixture');
  await page.getByRole('button', { name: 'Start lesson' }).click();
  await expect(page.getByRole('button', { name: 'Teach again' })).toBeVisible();
  const paragraphs = page.locator('.lesson-body p').filter({ hasText: 'This is a complete lesson paragraph' });

  // A note on a passage shows when the pointer rests on it.
  await dragSelect(page, paragraphs.nth(5));
  await page.getByRole('button', { name: 'Note', exact: true }).click();
  const box = page.getByRole('textbox', { name: 'Note on this passage' });
  await box.fill('Compare with the phase example');
  await box.press('Control+Enter');
  await expect.poll(() => page.evaluate(() => CSS.highlights.get('mine')?.size)).toBe(1);
  await page.locator('#toggle-notes').click();
  let point = await passagePoint(page, 'mine');
  await page.mouse.move(point.x, point.y, { steps: 3 });
  const peek = page.locator('.passage-peek');
  await expect(peek).toContainText('Your note on this passage');
  await expect(peek).toContainText('Compare with the phase example');
  expect(await page.evaluate(() => CSS.highlights.get('hover-mine')?.size)).toBe(1);
  await page.mouse.move(5, 300);
  await expect(peek).toHaveCount(0);

  // A passage asked about shows its question, and a click opens that question beside the lesson.
  await dragSelect(page, paragraphs.nth(8));
  await page.getByRole('button', { name: 'Ask about this passage' }).click();
  await page.getByRole('textbox', { name: 'Side question' }).fill('Why does the phase matter here?');
  await page.locator('#branch-panel').getByRole('button', { name: 'Ask', exact: true }).click();
  await expect.poll(() => page.evaluate(() => CSS.highlights.get('asked')?.size)).toBe(1);
  await page.locator('#toggle-questions').click();
  await expect(page.locator('#toggle-questions')).toHaveAttribute('aria-pressed', 'false');
  point = await passagePoint(page, 'asked');
  await page.mouse.move(point.x, point.y, { steps: 3 });
  await expect(peek).toContainText('Why does the phase matter here?');
  await page.mouse.click(point.x, point.y);
  await expect(page.locator('#toggle-questions')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#branch-panel article').filter({ hasText: 'Why does the phase matter here?' })).toBeVisible();
  expect(errors).toEqual([]);
});
