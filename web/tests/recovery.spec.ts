import { test, expect, dragSelect } from './fixture';

test('questions about an older lesson name both the selected and the current lesson', async ({ page, course }) => {
  await course('branch_recovery_browser_fixture');
  await expect(page.locator('.lesson-body')).toContainText('Current lecture explains measurement.');
  await page.getByRole('button', { name: /Older lesson/ }).click();
  // The overview loads after the page opens and shifts the lesson down; select only once it is in place.
  await expect(page.locator('details.overview')).toBeVisible();
  const older = page.locator('.lesson-body p').filter({ hasText: 'Older selectable lecture' });
  expect((await dragSelect(page, older, 150)).trim().length).toBeGreaterThan(5);
  await page.getByRole('button', { name: 'Ask about this passage' }).click();
  await page.getByRole('textbox', { name: 'Side question' }).fill('Explain this older passage');
  const request = page.waitForRequest((r) => r.url().endsWith('/api/questions') && r.method() === 'POST');
  await page.locator('#branch-panel').getByRole('button', { name: 'Ask', exact: true }).click();
  const body = (await request).postDataJSON();
  expect(body.selected_turn_id).toBe('a');
  expect(body.main_turn_id).toBe('b');
});

test('an interrupted supplement regenerates, pauses and stays paused after reload', async ({ page, course }) => {
  const { base } = await course('branch_recovery_browser_fixture');
  await page.getByRole('button', { name: 'Questions' }).click();
  const supplement = page.getByRole('region', { name: 'Foundation supplement' });
  await expect(supplement).toContainText('Interrupted · unfinished');
  await expect(supplement).toContainText('Partial supplement before host crash.');
  await supplement.getByRole('button', { name: 'Regenerate supplement' }).click();
  await expect(supplement).toContainText('Regenerated supplement is still running.');
  // Stop sits by the thread's Answering chip, whichever reply in it is being written.
  await page.locator('#branch-panel .thread').getByRole('button', { name: 'Stop supplement' }).click();
  await expect(supplement).toContainText('Stopped · unfinished');
  // Questions is still open after the reload.
  await page.reload();
  await expect(page.getByRole('region', { name: 'Foundation supplement' })).toContainText('Stopped · unfinished');
  const state = await (await page.request.get(base + '/api/state')).json();
  const turn = state.turns.find((t: { id: string }) => t.id === 'supplement:recovery');
  expect([turn.attempt, turn.status]).toEqual([2, 'paused']);
  expect(state.session.recent_interactions.map((i: { id: string }) => i.id)).not.toContain('stream:supplement:recovery');
});
