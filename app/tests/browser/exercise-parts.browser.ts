import { test, expect } from './fixture';

test('the answer box says parts can be answered one at a time, and parts left open are not a miss', async ({ page, course }) => {
  await course('parts_browser_fixture');
  const practice = page.locator('#practice');
  const task = practice.locator('article').first();
  const box = task.getByRole('textbox', { name: 'Exercise answer' });
  const chip = task.locator('header .chip');
  await expect(box).toHaveAttribute('aria-placeholder', /^Answer one part at a time/);

  await box.fill('Part 1: the rule is linearity.');
  await task.getByRole('button', { name: 'Check answer' }).click();
  await expect(chip).toHaveText('1/2 parts correct');
  await expect(chip).toHaveClass(/chip-accent/);
  await expect(practice.locator('.tally')).not.toContainText('another try');
  // One part is left, so there is nothing to split up.
  await expect(box).toHaveAttribute('aria-placeholder', /^Your answer/);

  await box.fill('Part 2: I apply it.');
  await task.getByRole('button', { name: 'Check answer' }).click();
  await expect(chip).toHaveClass(/chip-caution/);
  await expect(practice.locator('.tally')).toContainText('1 needs another try');
});
