import { test, expect } from './fixture';

test('questions asked while Codex works on: one at a time, and Codex shows as working before and after the answers', async ({ page, course }) => {
  const { errors } = await course('studio_browser_fixture');
  await page.locator('#open-course').click();
  const panel = page.locator('#course-studio');
  await page.locator('#studio-input').click();
  await page.keyboard.type('start the intake');
  await page.keyboard.press('Enter');

  const card = panel.getByRole('form', { name: 'Codex has a question' });
  await expect(card.getByRole('group')).toHaveCount(1);
  await expect(card).toContainText('1 / 3');
  await expect(panel.locator('.working')).toBeVisible();
  await card.getByText('About a week (recommended)').click();
  await expect(card).toContainText('2 / 3');
  // With the keyboard, the arrows only pick; Enter moves on.
  await card.getByLabel('I know the basics (recommended)').focus();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowUp');
  await page.waitForTimeout(400);
  await expect(card).toContainText('2 / 3');
  await page.keyboard.press('Enter');
  await expect(card).toContainText('3 / 3');
  await card.getByText('Problems first').click();
  // The last question waits for Answer, which sends them all.
  await card.getByRole('button', { name: 'Answer' }).click();

  await expect(card).toHaveCount(0);
  await expect(panel.getByRole('button', { name: 'Stop' })).toBeVisible();
  await expect(panel.locator('.working')).toBeInViewport();
  const answers = panel.locator('.answered');
  await expect(answers.locator('summary')).toHaveText('Answered 3 questions');
  await expect(answers.locator('.replies')).toBeHidden();
  await answers.locator('summary').click();
  await expect(answers.locator('.replies')).toContainText('Problems first');
  await panel.getByRole('button', { name: 'Stop' }).click();
  await expect(panel.locator('.working')).toHaveCount(0);
  expect(errors).toEqual([]);
});
