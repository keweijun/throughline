import { test, expect } from './fixture';

test('the last step to come stands level with Continue, whether one is left or several', async ({ page, course }) => {
  await course('steps_browser_fixture');
  await page.getByRole('button', { name: 'Start lesson' }).click();
  // How far the text of the last step is from the middle of the button.
  const off = (step: string) =>
    page.getByRole('region', { name: step }).getByRole('group', { name: 'Next step' }).evaluate((next) => {
      const range = document.createRange();
      range.selectNodeContents(next.querySelector('li:last-child')!);
      const text = range.getClientRects()[0];
      const button = next.querySelector('button')!.getBoundingClientRect();
      return Math.abs(text.top + text.height / 2 - (button.top + button.height / 2));
    });
  const first = page.getByRole('region', { name: 'Step 1 of 4' });
  await expect(first.getByRole('group', { name: 'Next step' }).locator('li')).toHaveCount(3);
  await expect.poll(() => off('Step 1 of 4')).toBeLessThan(2);
  await first.getByRole('button', { name: 'Continue' }).click();
  const second = page.getByRole('region', { name: 'Step 2 of 4' });
  await second.getByRole('button', { name: 'Stop' }).click();
  await second.getByRole('button', { name: 'Regenerate step' }).click();
  await expect(page.getByRole('region', { name: 'Step 2 of 3' }).getByRole('group', { name: 'Next step' }).locator('li')).toHaveCount(1);
  await expect.poll(() => off('Step 2 of 3')).toBeLessThan(2);
});
