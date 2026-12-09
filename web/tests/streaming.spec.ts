import { test, expect } from './fixture';

test('streamed text stays whole when the state reloads mid-stream', async ({ page, course }) => {
  await course('demo_course_fixture');
  // Hold each state snapshot back so streamed deltas arrive while it is in flight, then land on an older copy.
  await page.route('**/api/state', async (route) => {
    const response = await route.fetch();
    await new Promise((resolve) => setTimeout(resolve, 450));
    await route.fulfill({ response });
  });
  // Teach again… opens the request box; its own Teach again sends it.
  await page.getByRole('button', { name: 'Teach again…' }).click();
  await page.getByRole('button', { name: 'Teach again', exact: true }).click();
  const lesson = page.locator('.lesson').last();
  await expect(lesson).toContainText('Streaming paragraph 0');

  // Read the paragraphs while the lesson is still being written: the final text replaces everything afterwards.
  let seen: number[] = [];
  await expect
    .poll(async () => {
      const text = await lesson.locator('.lesson-body').innerText();
      seen = [...text.matchAll(/Streaming paragraph (\d+)/g)].map((m) => Number(m[1]));
      return seen.length;
    }, { intervals: [100] }) // the lesson takes under two seconds; the default backoff can miss it running
    .toBeGreaterThanOrEqual(6);
  expect(seen).toEqual(seen.map((_, i) => i));
  await expect(lesson.getByRole('button', { name: 'Pause' })).toBeVisible();
});

test('the lesson text stays where it is when the reply finishes and its Pause button goes', async ({ page, course }) => {
  const { errors } = await course('demo_course_fixture');
  await page.getByRole('button', { name: 'Teach again…' }).click();
  await page.getByRole('button', { name: 'Teach again', exact: true }).click();
  const lesson = page.locator('.lesson').last();
  await expect(lesson.getByRole('button', { name: 'Pause' })).toBeVisible();
  await expect(lesson).toContainText('Streaming paragraph 0');
  const top = async () => lesson.locator('.lesson-body').evaluate((body) => body.getBoundingClientRect().top - body.closest('.lesson')!.getBoundingClientRect().top);
  const writing = await top();
  await expect(lesson.getByRole('button', { name: 'Pause' })).toHaveCount(0);
  expect(await top()).toBe(writing);
  expect(errors).toEqual([]);
});
