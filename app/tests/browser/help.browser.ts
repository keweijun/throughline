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
  await expect(help.getByRole('listitem')).toHaveCount(2);
  await expect(help.getByRole('button', { name: 'Show me' })).toHaveAccessibleDescription('Settings');
  // Replaying the introduction is not a tool to find, so it stands under the list.
  await help.getByRole('button', { name: 'Replay the introduction' }).click();
  await expect(help).toBeHidden();
  await expect(page.getByRole('dialog').getByRole('heading', { level: 2 })).toHaveText('How Throughline works');
});

test('Help fits on a desktop in English and Chinese', async ({ page, course }) => {
  await course('navigation_browser_fixture');
  for (const language of ['en', 'zh-CN'] as const) {
    if (language === 'zh-CN') await chooseLanguage(page, language);
    await page.locator('#open-help').click();
    const help = page.getByRole('dialog', { name: language === 'en' ? 'Help' : '帮助' });
    await expect(help).toBeVisible();
    await expect(help).not.toContainText(/only you|只有你|仅你可见/i);
    await page.evaluate(() => document.fonts.ready);
    for (const [width, height] of [[1440, 900], [1024, 768]]) {
      await page.setViewportSize({ width, height });
      expect(await help.evaluate((el) => el.scrollHeight <= el.clientHeight && el.scrollWidth <= el.clientWidth)).toBe(true);
    }
    await page.keyboard.press('Escape');
    await expect(help).toBeHidden();
  }
});

test('Not checked yet opens a pop-up over the source, which stays where it is', async ({ page, course }) => {
  await course('studio_browser_fixture');
  await page.locator('#toggle-source').click();
  await page.locator('.source-view').getByRole('button', { name: /reading/ }).first().click();
  const status = page.locator('.source-view .headline').getByRole('button', { name: 'Not checked yet' });
  const about = page.getByRole('dialog', { name: 'Not checked yet' });
  await expect(status).toBeVisible();
  const line = page.locator('.source-view .line').first();
  const before = await line.boundingBox();
  await status.click();
  await expect(about).toContainText('Not yet checked against the original');
  expect(await line.boundingBox()).toEqual(before);
  const box = (await about.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize()!.width);
  // Escape closes the pop-up only, and a click elsewhere closes it too.
  await page.keyboard.press('Escape');
  await expect(about).toBeHidden();
  await expect(status).toBeVisible();
  await status.click();
  await page.locator('.source-view .headline h2').click();
  await expect(about).toBeHidden();
  await status.click();
  await about.getByRole('button', { name: 'Check this location in Studio' }).click();
  await expect(page.locator('#studio-input')).toContainText('Review ');
  await expect(page.locator('#course-studio .origin')).toBeVisible();
});

test('Notes and bookmark tips explain how to use them in both languages', async ({ page, course }) => {
  await course('navigation_browser_fixture');
  for (const language of ['en', 'zh-CN'] as const) {
    if (language === 'zh-CN') await chooseLanguage(page, language);
    await expect(page.locator('#main [title="Find bookmarks in Notes."], #main [title="在“笔记”中查看书签。"]')).toBeVisible();
    await page.locator('#toggle-notes').click();
    await expect(page.locator('#panel-notes .panel-intro')).toHaveText(language === 'en'
      ? 'Select text in a lesson or source to highlight it or add a note.'
      : '在讲解或来源中选中文字，即可高亮或添加笔记。');
    await page.locator('#toggle-notes').click();
  }
});
