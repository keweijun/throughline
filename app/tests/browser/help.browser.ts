import { test, expect, chooseLanguage, openAllCourses } from './fixture';

test('Help pairs each Show me action with the control it highlights', async ({ page, course }) => {
  await course('navigation_browser_fixture');
  const help = page.getByRole('dialog', { name: 'Help' });
  const targets = [
    ['Learn', '#main'],
    ['Questions', '#toggle-questions'],
    ['Source', '#toggle-source'],
    ['Notes', '#toggle-notes'],
    ['Course route', '#route'],
    ['Review', '#open-review'],
    ['Search', '#open-search'],
    ['All courses', '#switch-course'],
    ['Settings', '#open-settings'],
  ];
  for (const [label, selector] of targets) {
    await page.locator('#open-help').click();
    const action = help.getByRole('button', { name: 'Show me', description: new RegExp('^' + label) });
    await action.click();
    await expect(page.locator(selector)).toHaveClass(/spotlit/);
  }
});

test('Help shows only app tools in the library even after reading a course', async ({ page, course }) => {
  await course('studio_browser_fixture');
  await openAllCourses(page);
  await page.locator('#open-help').click();
  const help = page.getByRole('dialog', { name: 'Help' });
  await expect(help.getByRole('heading', { level: 3 })).toHaveText(['Throughline']);
  await expect(help.getByRole('listitem')).toHaveCount(3);
  await expect(help.getByRole('button', { name: 'Show me' })).toHaveAccessibleDescription('Settings');
  await expect(help.getByRole('button', { name: 'Open' })).toHaveAccessibleDescription('How Throughline works');
});

test('Help fits on a desktop in English and Chinese', async ({ page, course }) => {
  await course('navigation_browser_fixture');
  for (const language of ['en', 'zh-CN'] as const) {
    if (language === 'zh-CN') await chooseLanguage(page, language);
    await page.locator('#open-help').click();
    const help = page.getByRole('dialog', { name: language === 'en' ? 'Help' : '帮助' });
    await expect(help).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    for (const [width, height] of [[1440, 900], [1024, 768]]) {
      await page.setViewportSize({ width, height });
      expect(await help.evaluate((el) => el.scrollHeight <= el.clientHeight && el.scrollWidth <= el.clientWidth)).toBe(true);
    }
    await page.keyboard.press('Escape');
    await expect(help).toBeHidden();
  }
});
