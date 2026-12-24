import { test, expect } from './fixture';

test("a citation's card shows a PDF page as the page itself, read or not, in its place before it loads, and quotes a source without a picture", async ({ page, course }) => {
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

  // The whole card stays inside the window.
  const box = (await card.boundingBox())!;
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.y + box.height).toBeLessThanOrEqual(page.viewportSize()!.height);

  // A page Codex has read is shown the same way (the page caches what it looked up, so it loads again).
  await page.route('**/api/sources/**/page-2', async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), reading: true } });
  });
  await page.reload();
  await open();
  await expect(picture).not.toHaveClass(/loading/);
  await expect(card.locator('blockquote')).toHaveCount(0);

  // A page whose picture cannot be drawn is quoted instead, as a text source is.
  await page.route('**/api/sources/**/page-2?format=image', (route) => route.fulfill({ status: 500 }));
  await page.reload();
  await open();
  await expect(card.locator('blockquote')).toContainText('The last term is the interference term.');
  await expect(picture).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("the pointer can move onto a citation's card, and a click there opens the page in the reader", async ({ page, course }) => {
  const { errors } = await course('demo_course_fixture');
  const citation = page.getByRole('button', { name: 'View source p. 2' }).first();
  const card = page.getByRole('tooltip');
  const picture = card.locator('.page-picture');
  const open = async () =>
    expect(async () => {
      await page.mouse.move(0, 0);
      await citation.hover();
      await expect(picture).toBeVisible({ timeout: 1000 });
    }).toPass();
  const onto = async () => {
    const box = (await picture.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 5 });
  };

  // It stays while the pointer is on it, well past the delay it closes after, and closes once the pointer leaves.
  await open();
  await onto();
  await page.waitForTimeout(600);
  await expect(picture).toBeVisible();
  await page.mouse.move(0, 0);
  await expect(card).toHaveCount(0);

  await open();
  await onto();
  await page.mouse.down();
  await page.mouse.up();
  await expect(page.locator('.pdf-page.cited canvas')).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Page number' })).toHaveValue('2');
  await expect(card).toHaveCount(0);
  expect(errors).toEqual([]);
});
