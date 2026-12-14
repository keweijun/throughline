import { test, expect, untilStill } from './fixture';

test('a reload comes back to the section, the scroll, the side panel, the source page and the open question', async ({ page, course }) => {
  await page.setViewportSize({ width: 1280, height: 640 });
  const { errors } = await course('demo_course_fixture');
  const stage = page.locator('#stage');
  const pageNumber = page.getByRole('textbox', { name: 'Page number' });

  // The source opened from a citation, moved on a page in the reader.
  await page.getByRole('button', { name: 'View source p. 2' }).first().click();
  await expect(page.locator('.pdf-page.cited canvas')).toBeVisible();
  await page.getByRole('button', { name: 'Next page' }).click();
  await expect(pageNumber).toHaveValue('3');

  // A question thread open in Questions.
  await page.getByRole('button', { name: 'Open your question about this passage' }).click();
  const thread = page.locator('#thread-br1');
  await expect(thread).toHaveClass(/open/);

  // The lesson read down to its exercises.
  await page.locator('#practice').evaluate((practice) => {
    const stage = document.getElementById('stage')!;
    stage.scrollTo({ top: stage.scrollTop + practice.getBoundingClientRect().top - stage.getBoundingClientRect().top + 40, behavior: 'instant' });
  });
  const before = await untilStill(stage, (node) => node.scrollTop);
  expect(before).toBeGreaterThan(100);
  await page.waitForTimeout(400);

  await page.reload();
  await expect(page.locator('#thread-br1')).toHaveClass(/open/);
  await expect.poll(() => stage.evaluate((node) => node.scrollTop), 'the lesson is scrolled where it was').toBeGreaterThan(before - 4);
  expect(Math.abs((await untilStill(stage, (node) => node.scrollTop)) - before)).toBeLessThan(4);
  await page.locator('#toggle-source').click();
  await expect(pageNumber, 'the reader opens on the page it was on').toHaveValue('3');

  // A section opened from the route, rather than the learner's position, stays open; its page starts at the top.
  await page.locator('#close-aux').click();
  const heading = page.getByRole('heading', { level: 1 });
  const current = await heading.innerText();
  await page.keyboard.press(']');
  await expect(heading).not.toHaveText(current);
  const other = await heading.innerText();
  await page.waitForTimeout(400);
  await page.reload();
  await expect(heading).toHaveText(other);
  await expect(page.locator('#auxiliary')).toBeHidden();
  expect(await stage.evaluate((node) => node.scrollTop)).toBe(0);

  // Review comes back on the view it showed.
  await page.locator('#open-review').click();
  await page.getByRole('button', { name: /Mistakes/ }).first().click();
  await expect(page.locator('#mistakes-title')).toBeVisible();
  await page.reload();
  await expect(page.locator('#mistakes-title')).toBeVisible();
  expect(errors).toEqual([]);
});

test('a stored screen that no longer fits the course falls back quietly', async ({ page, course }) => {
  const { errors } = await course('demo_course_fixture');
  const heading = page.getByRole('heading', { level: 1 });
  const current = await heading.innerText();
  const id = await page.evaluate(() => fetch('/api/state').then((r) => r.json()).then((s) => s.course.id as string));
  // Stored as the page loads: the page saves its own screen as it goes away.
  await page.addInitScript((id) => {
    if (sessionStorage.getItem('planted')) return;
    sessionStorage.setItem('planted', 'yes');
    localStorage.setItem(
      `screen:${id}`,
      JSON.stringify({
        place: 'learn',
        section: 'gone',
        review: { tab: 'nonsense', drill: 'gone', sheet: null },
        panel: { open: true, tab: 'source', list: false, source: { source_id: 'gone', revision: 'gone', unit_id: 'page-1' } },
        question: 'gone',
        scroll: { view: 'learn:gone', top: 900 },
      }),
    );
  }, id);
  await page.reload();
  await expect(heading).toHaveText(current);
  await expect(page.locator('#auxiliary')).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('a reload in Studio reopens the chat that was open, not the latest', async ({ page, course }) => {
  const { errors } = await course('studio_browser_fixture');
  await page.locator('#open-course').click();
  const panel = page.locator('#course-studio');
  const chats = page.getByRole('region', { name: 'Chats' });
  const box = page.locator('#studio-input');
  for (const message of ['first', 'second']) {
    if (message === 'second') await chats.getByRole('button', { name: 'New chat' }).click();
    await box.click();
    await box.pressSequentially(message);
    await page.keyboard.press('Control+Enter');
    await expect(panel.locator('.user')).toHaveText(message);
    await expect(panel.locator('.said-by-codex')).toHaveText('done');
  }
  await chats.locator('.chat').filter({ hasText: 'first' }).click();
  await expect(panel.locator('.user')).toHaveText('first');
  await page.reload();
  await expect(panel.locator('.user')).toHaveText('first');
  await expect(chats.locator('[aria-current="true"]')).toContainText('first');
  expect(errors).toEqual([]);
});
