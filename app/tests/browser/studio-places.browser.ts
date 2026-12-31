import { test, expect, courseOperation } from './fixture';

const say = async (page: import('@playwright/test').Page, text: string) => {
  await page.locator('#studio-input').click();
  await page.keyboard.type(text);
  await page.keyboard.press('Control+Enter');
};
const newCourse = async (page: import('@playwright/test').Page) => {
  await page.locator('#switch-course').click();
  await page.getByRole('button', { name: 'New course', exact: true }).click();
  await expect(page.locator('.studio-part #studio-input')).toBeVisible();
};
const backToWaves = async (page: import('@playwright/test').Page) => {
  await page.locator('#open-courses').click();
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(page.locator('#switch-course')).toHaveAccessibleName('Waves');
};

test("a new course's chat that waits for an answer stays out of the course opened meanwhile", async ({ page, course }) => {
  const { errors } = await course('studio_browser_fixture');
  await newCourse(page);
  await say(page, 'ask me about the new course');
  await expect(page.locator('.studio-part .requests')).toContainText('?');
  await backToWaves(page);
  const tab = page.locator('#open-course');
  await expect(tab.locator('.dot')).toHaveCount(0);
  await tab.click();
  const panel = page.locator('#course-studio');
  await expect(panel.getByRole('heading', { name: 'What would you like to change in this course?' })).toBeVisible();
  await expect(panel.locator('.requests')).not.toContainText('?');
  await expect(panel.locator('.chats')).toHaveCount(0);
  // It waits where it was begun.
  await page.locator('#switch-course').click();
  await page.locator('#open-courses').click();
  await page.getByRole('button', { name: 'Open the chat' }).click();
  await expect(page.locator('.studio-part .requests')).toContainText('?');
  expect(errors).toEqual([]);
});

test('a first message still going out when the learner leaves New course does not follow them into a course', async ({ page, course }) => {
  await course('studio_browser_fixture');
  await newCourse(page);
  let release = () => {};
  const held = new Promise<void>((done) => (release = done));
  await page.route('**/api/studio/messages*', async (route) => {
    await held;
    await route.continue();
  });
  await say(page, 'wait for my files');
  await backToWaves(page);
  await page.locator('#open-course').click();
  const panel = page.locator('#course-studio');
  const heading = panel.getByRole('heading', { name: 'What would you like to change in this course?' });
  await expect(heading).toBeVisible();
  const answered = page.waitForResponse('**/api/studio/messages*');
  release();
  await answered;
  await page.waitForTimeout(500);
  await expect(heading).toBeVisible();
  await expect(panel.locator('.chats')).toHaveCount(0);
});

test('a course still being made has one card, which leads to its chat rather than starting another', async ({ page, course }) => {
  const { base, errors } = await course('studio_browser_fixture');
  await newCourse(page);
  await say(page, 'wait for my files');
  await expect(page.locator('.studio-part').getByRole('button', { name: 'Stop' })).toBeVisible();
  await page.locator('#open-courses').click();
  const cards = page.locator('.courses > li');
  // Nothing in the library yet: the chat has a card of its own.
  await expect(cards.filter({ hasText: 'Codex is making it.' }).getByRole('heading')).toHaveText('New course');
  const root = (await (await page.request.get(base + '/api/library')).json()).root;
  courseOperation(`${root}/optics`, { op: 'course.init', title: 'Optics' });
  const optics = cards.filter({ hasText: 'Optics' });
  await expect(optics).toContainText('Codex is making it.', { timeout: 8000 });
  await expect(cards.filter({ hasText: 'New course' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Build the route' })).toHaveCount(0);
  expect((await page.request.delete(base + '/api/library/courses/optics')).status()).toBe(409);
  await optics.getByRole('button', { name: 'Open the chat' }).click();
  await expect(page.locator('.studio-part .user').first()).toContainText('wait for my files');
  // Stopped before the route was built, it still leads back to the same chat.
  await page.locator('.studio-part').getByRole('button', { name: 'Stop' }).click();
  await expect(page.locator('.studio-part').getByRole('button', { name: 'Stop' })).toHaveCount(0);
  await page.locator('#open-courses').click();
  await expect(optics).toContainText('Route not built yet', { timeout: 8000 });
  await expect(optics.getByRole('button', { name: 'Open the chat' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Build the route' })).toHaveCount(0);
  expect(errors).toEqual([]);
});
