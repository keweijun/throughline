import { test, expect } from './fixture';

test('a concept an earlier step of the lesson taught says so before the lesson is finished', async ({ page, course }) => {
  const { errors } = await course('concept_links_browser_fixture');
  await page.getByRole('button', { name: 'Start lesson' }).click();
  await expect(page.locator('.lesson-body')).toHaveCount(1);
  await page.getByRole('button', { name: /^Continue/ }).click();
  await page.locator('button.concept-link.known').click();
  const card = page.getByRole('dialog', { name: 'Mean free path' });
  await expect(card.locator('.status')).toHaveText('Taught');
  // What a later step will teach is not taught yet.
  await card.getByRole('button', { name: 'Viscosity' }).click();
  await expect(page.getByRole('dialog', { name: 'Viscosity' }).locator('.status')).toHaveText('Not taught yet');
  expect(errors).toEqual([]);
});
