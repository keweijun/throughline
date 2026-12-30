import { test, expect } from './fixture';

const moving = (node: Element) => node.getAnimations({ subtree: true }).filter((a) => a.playState === 'running').length;

test('a wait for the teacher moves from the start, counts the seconds, and says what is happening once', async ({ page, course }) => {
  await page.clock.install();
  const { errors } = await course('practice_continuity_browser_fixture');
  const task = page.locator('#practice article').nth(3);
  const ask = async (question: string) => {
    await task.getByRole('textbox', { name: 'Question about this exercise' }).fill(question);
    await task.getByRole('button', { name: 'Ask', exact: true }).click();
  };
  await task.getByRole('button', { name: 'Ask about this' }).click();
  await ask('What does it mean? wait for Stop');
  await expect(task.getByText('The teacher is responding')).toBeVisible();
  const lines = task.locator('.waiting-reply .lines');
  await expect(lines).toBeVisible();
  expect(await lines.evaluate(moving)).toBe(3);
  expect(await task.locator('.live-dots').evaluate(moving)).toBe(3);
  const stop = task.getByRole('button', { name: 'Stop' });
  const left = (await stop.boundingBox())!.x;

  const waited = task.locator('.waited');
  await page.clock.fastForward(3000);
  await expect(waited).toHaveText(/^\d+s$/);
  expect((await stop.boundingBox())!.x, 'Stop stays where it was').toBe(left);
  await expect(task.locator('.waiting-reply'), 'the sign above says it all').toHaveText('');
  await page.clock.fastForward(60_000);
  await expect(waited).toHaveText(/^1m \d+s$/);
  await stop.click();
  await expect(task.locator('.waiting-reply')).toHaveCount(0);

  // The reply is not shown as it is written, so the sign says when it begins, and the time goes on.
  await ask('What does it mean? begin, then wait for Stop');
  await expect(task.getByText('The teacher is writing the reply')).toBeVisible();
  await page.clock.fastForward(100_000);
  await expect(waited).toBeVisible();
  await expect(lines).toBeVisible();
  await stop.click();
  expect(errors).toEqual([]);
});

test('a message to Studio shows at once with Working under it, before Codex has begun', async ({ page, course }) => {
  await page.clock.install();
  const { errors } = await course('studio_browser_fixture');
  await page.locator('#open-course').click();
  let release = () => {};
  const held = new Promise<void>((done) => (release = done));
  await page.route('**/api/studio/messages*', async (route) => {
    await held;
    await route.continue();
  });
  await page.locator('#studio-input').click();
  await page.keyboard.type('wait for me');
  await page.keyboard.press('Enter');
  const said = page.locator('#course-studio .user .said');
  const working = page.locator('#course-studio .working');
  await expect(said).toHaveText('wait for me');
  await expect(working).toContainText('Working…');
  await expect(page.locator('#course-studio .studio'), 'the start of a new chat gives way at once').not.toHaveClass(/starting/);
  expect(await working.locator('.live-dots').evaluate(moving)).toBe(3);
  await page.clock.fastForward(4000);
  await expect(working.locator('.waited')).toHaveText(/^\d+s$/);
  release();
  const stop = page.locator('#course-studio').getByRole('button', { name: 'Stop' });
  await expect(stop).toBeVisible();
  await expect(said, 'Codex\'s own copy takes its place').toHaveCount(1);
  await expect(working).toHaveCount(1);
  await stop.click();
  await expect(working).toHaveCount(0);
  await expect(said).toHaveCount(1);
  expect(errors).toEqual([]);
});

test('a message Studio could not send goes back to the box', async ({ page, course }) => {
  await course('studio_browser_fixture');
  await page.locator('#open-course').click();
  await page.route('**/api/studio/messages*', (route) => route.fulfill({ status: 500, contentType: 'application/json', body: '{"detail":"No"}' }));
  await page.locator('#studio-input').click();
  await page.keyboard.type('wait for me');
  await page.keyboard.press('Enter');
  await expect(page.locator('#studio-input')).toContainText('wait for me');
  await expect(page.locator('#course-studio .turn')).toHaveCount(0);
  await expect(page.locator('#course-studio .studio')).toHaveClass(/starting/);
});

test('a follow-up under a long answer comes into view when it is sent', async ({ page, course }) => {
  await page.setViewportSize({ width: 1440, height: 420 });
  await course('question_reply_browser_fixture');
  await page.getByRole('button', { name: 'Questions', exact: true }).click();
  const thread = page.locator('#branch-panel .thread').first();
  if (!(await thread.locator('.body').count())) await thread.getByRole('button', { name: 'Expand question' }).click();
  await thread.getByRole('button', { name: 'Regenerate answer' }).click();
  await expect(thread.getByText('Recovered answer')).toHaveCount(1);
  for (const n of [1, 2, 3]) {
    await page.locator('#question-input').fill(`Follow-up ${n}`);
    await page.getByRole('button', { name: 'Send follow-up' }).click();
    await expect(thread.locator('.reply').filter({ hasText: `Follow-up ${n}` })).toBeInViewport();
    await expect(thread.getByText('Recovered answer')).toHaveCount(n + 1);
  }
});
