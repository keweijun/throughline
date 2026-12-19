import { test, expect } from './fixture';

test("a citation's card quotes a page's reading, and shows any other page as the page itself, in its place before it loads", async ({ page, course }) => {
  const { errors } = await course('demo_course_fixture');
  const citation = page.getByRole('button', { name: 'View source p. 2' }).first();
  const card = page.getByRole('tooltip');
  const open = async () =>
    expect(async () => {
      await page.mouse.move(0, 0);
      await citation.hover();
      await expect(card.locator('.hc-eyebrow')).toBeVisible({ timeout: 1000 });
    }).toPass();

  // The fixture's page has only text extracted from the PDF: the card shows the page, not that text.
  let release: () => void = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route('**/api/sources/**/page-2?format=image', async (route) => {
    await held;
    await route.continue();
  });
  await open();
  const picture = card.locator('.page-picture');
  await expect(picture).toBeVisible();
  await expect(card.locator('blockquote')).toHaveCount(0);
  // Its frame has the page's shape (a letter page, taller than wide) before the picture has arrived.
  await expect(picture).toHaveClass(/loading/);
  const frame = (await picture.boundingBox())!;
  expect(frame.height / frame.width).toBeGreaterThan(1.2);
  release();
  await expect(picture).not.toHaveClass(/loading/);
  await expect(picture.getByRole('img', { name: 'Page 2 of lecture-2.pdf' })).toBeVisible();

  // A page with a reading is quoted, as before (the page caches what it looked up, so it loads again).
  await page.route('**/api/sources/**/page-2', async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), reading: true } });
  });
  await page.reload();
  await open();
  await expect(card.locator('blockquote')).toContainText('The last term is the interference term.');
  await expect(card.locator('.page-picture')).toHaveCount(0);
  expect(errors).toEqual([]);
});
