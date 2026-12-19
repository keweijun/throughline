import { test, expect, dragSelect } from './fixture';

test('a note or question from another PDF page names the selected page, not the cited page', async ({ page, course }) => {
  const { errors } = await course('demo_course_fixture');

  // Open the PDF at its cited page (p. 2), then move to p. 3.
  await page.getByRole('button', { name: 'View source p. 2' }).first().click();
  await expect(page.locator('.pdf-page.cited canvas')).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Page number' })).toHaveValue('2');

  await page.getByRole('button', { name: 'Next page' }).click();
  await expect(page.getByRole('textbox', { name: 'Page number' })).toHaveValue('3');

  const pageThree = page.locator('.pdf-page[data-page="3"]');
  const line = pageThree.locator('.textLayer span').filter({ hasText: 'phases differ by pi' }).first();
  await expect(line).toBeAttached();

  // Taking a note on p. 3 labels the quote in the composer and in the saved note with p. 3.
  expect((await dragSelect(page, line, 400)).trim().length).toBeGreaterThan(5);
  await page.getByRole('button', { name: 'Note', exact: true }).click();
  const foot = page.locator('#panel-notes .panel-foot');
  await expect(foot.locator('#note-selection')).toContainText('phases differ by pi');
  await expect(foot).toContainText('From lecture-2.pdf, p. 3');
  await expect(foot).not.toContainText('lecture-2.pdf, p. 2');

  const box = page.getByRole('textbox', { name: 'Note on this passage' });
  await box.fill('Destructive interference at pi');
  await box.press('Control+Enter');
  const saved = page.locator('.notes-panel .item.highlight');
  await expect(saved).toContainText('lecture-2.pdf, p. 3');
  await expect(saved).not.toContainText('lecture-2.pdf, p. 2');

  // Asking about a selection on p. 3 also names p. 3.
  await page.locator('#toggle-source').click();
  await expect(line).toBeAttached();
  expect((await dragSelect(page, line, 400)).trim().length).toBeGreaterThan(5);
  await page.getByRole('button', { name: 'Ask about this passage' }).click();
  await expect(page.locator('#branch-selection')).toContainText('phases differ by pi');
  await expect(page.locator('#branch-panel')).toContainText('From lecture-2.pdf, p. 3');
  await expect(page.locator('#branch-panel')).not.toContainText('lecture-2.pdf, p. 2');

  // Markdown sources keep their line label as before.
  await page.getByRole('button', { name: 'View source line 2' }).first().click();
  const mdLine = page.locator('.source-view .line.cited .text');
  await expect(mdLine).toBeVisible();
  expect((await dragSelect(page, mdLine, 300)).trim().length).toBeGreaterThan(5);
  await page.getByRole('button', { name: 'Note', exact: true }).click();
  await expect(foot).toContainText('From notes.md, line 2');

  expect(errors).toEqual([]);
});
