import { test, expect, editorText } from './fixture';

const HELD = 'This chat is open in another Codex, such as the Codex app. Quit it there to carry on here, or start a new chat.';

test('Ask Studio opens Studio with the request at once, while Codex is still starting', async ({ page, course }) => {
  const { errors } = await course('studio_browser_fixture');
  // Codex takes its time: Studio's first answer is held back until the learner has seen the click work.
  let release = () => {};
  const held = new Promise<void>((done) => (release = done));
  await page.route(/\/api\/studio\?/, async (route) => {
    await held;
    await route.continue();
  });
  await page.locator('.rail').getByRole('button', { name: /Wave superposition/ }).first().click({ button: 'right' });
  await page.getByRole('menuitem', { name: /Studio/ }).click();
  await expect(page.locator('#open-course')).toHaveAttribute('aria-current', 'page');
  const panel = page.locator('#course-studio');
  await expect(panel.locator('.origin-label')).toContainText('Wave superposition');
  await expect(page.locator('#studio-input')).toBeFocused();
  release();
  await expect(panel.getByRole('heading', { name: 'What would you like to change in this course?' })).toBeVisible();
  await expect(panel.locator('.origin-label')).toContainText('Wave superposition');
  expect(errors).toEqual([]);
});

test('a chat open in the Codex app says so, keeps the message, and a new chat starts clean', async ({ page, course }) => {
  await course('studio_browser_fixture');
  await page.locator('#open-course').click();
  const panel = page.locator('#course-studio');
  const box = page.locator('#studio-input');
  await box.click();
  await box.pressSequentially('hello');
  await page.keyboard.press('Control+Enter');
  await expect(panel.locator('.said-by-codex')).toHaveText('done');
  const refuse = { status: 409, json: { error: { code: 'studio_chat_held', message: 'held' } } };
  await page.route('**/api/studio/messages*', (route) => route.fulfill(refuse));
  await box.click();
  await box.pressSequentially('more');
  await page.keyboard.press('Control+Enter');
  await expect(page.getByText(HELD)).toBeVisible();
  expect(await editorText(box)).toBe('more');
  // A chat that cannot even be read says so in its place, and the words go with it when another chat is opened.
  await page.route('**/api/studio/threads/*', (route) => route.fulfill(refuse));
  await page.reload();
  await expect(panel.getByRole('alert')).toHaveText(HELD);
  await panel.getByRole('button', { name: 'New chat' }).click();
  await expect(panel.getByRole('alert')).toHaveCount(0);
});
