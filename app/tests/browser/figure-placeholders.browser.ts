import { test, expect } from './fixture';

test('a source figure keeps its place while its picture loads, and keeps it when the picture fails', async ({ page, course }) => {
  const { errors } = await course('figures_browser_fixture');
  // Hold every figure picture back until the test lets it through.
  let release: () => void = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route('**/figures/*?format=image', async (route) => {
    await held;
    await route.continue();
  });
  await page.getByRole('button', { name: 'Start lesson' }).click();
  const lesson = page.locator('.prose').filter({ hasText: 'Parallel rays meet' }).first();
  const frame = lesson.locator('figure.widget-figure .figure-frame');
  await expect(frame).toHaveCount(1);
  await expect(frame).toHaveClass(/loading/);
  // The crop is the top three tenths of a letter page, so its frame is about 2.75 times as wide as tall before any
  // pixel has arrived.
  const before = await frame.boundingBox();
  expect(before!.height).toBeGreaterThan(50);
  expect(before!.width / before!.height).toBeGreaterThan(2);
  const below = lesson.locator('figcaption').first();
  const captionBefore = (await below.boundingBox())!.y;

  release();
  await expect(frame).not.toHaveClass(/loading/);
  await expect.poll(() => frame.locator('img').evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0)).toBe(true);
  // The text under the figure did not move when the picture came in.
  expect(Math.abs((await below.boundingBox())!.y - captionBefore)).toBeLessThan(2);
  expect(errors).toEqual([]);
});

test('a figure whose picture cannot be drawn keeps its frame and says what it shows', async ({ page, course }) => {
  await course('figures_browser_fixture');
  await page.route('**/figures/*?format=image', (route) => route.fulfill({ status: 500, body: 'no' }));
  await page.getByRole('button', { name: 'Start lesson' }).click();
  const frame = page.locator('.prose figure.widget-figure .figure-frame').first();
  await expect(frame).toHaveClass(/failed/);
  await expect(frame).toHaveAttribute('data-alt', 'Parallel rays bend through a convex lens and meet at its focus.');
  expect((await frame.boundingBox())!.height).toBeGreaterThan(50);
});
