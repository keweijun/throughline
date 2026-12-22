import { test, expect, editorText } from './fixture';

test('a new chat takes the Throughline skill without naming it, and later messages do not repeat it', async ({ page, course }) => {
  const { errors } = await course('studio_browser_fixture');
  await page.locator('#open-course').click();
  const panel = page.locator('#course-studio');
  const box = page.locator('#studio-input');
  await panel.locator('.starts button').first().click();
  expect(await editorText(box)).toMatch(/^Add these files to Waves:/);
  const send = async (text: string) => {
    const request = page.waitForRequest((r) => r.method() === 'POST' && r.url().includes('/api/studio/messages'));
    await box.pressSequentially(text);
    await page.keyboard.press('Control+Enter');
    return (await request).postDataJSON() as { text: string; skills: { name: string; path: string }[] };
  };
  const first = await send('my notes');
  expect(first.text).not.toContain('$throughline');
  expect(first.skills).toEqual([{ name: 'throughline', path: '/skills/throughline/SKILL.md' }]);
  await expect(panel.locator('.said-by-codex')).toHaveText('done');
  await expect(panel.locator('.user .token')).toHaveCount(0);
  expect((await send('and the slides')).skills).toEqual([]);
  await expect(panel.locator('.user')).toHaveCount(2);
  expect(errors).toEqual([]);
});
