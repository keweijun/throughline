import { test, expect } from './fixture';

test('Continue stands halfway down the steps to come, and level with the title when one is left', async ({ page, course }) => {
  await course('steps_browser_fixture');
  await page.getByRole('button', { name: 'Start lesson' }).click();
  // How far the middle of the button is from the middle of the box, and of the steps' text.
  const off = (step: string) =>
    page.getByRole('region', { name: step }).getByRole('group', { name: 'Next step' }).evaluate((next) => {
      const range = document.createRange();
      range.selectNodeContents(next.querySelector('ol')!);
      const middle = (r: DOMRect) => r.top + r.height / 2;
      const button = middle(next.querySelector('button')!.getBoundingClientRect());
      return Math.max(Math.abs(middle(next.getBoundingClientRect()) - button), Math.abs(middle(range.getBoundingClientRect()) - button));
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
