import { test, expect, dragSelect } from './fixture';

test('right-click menus act on a section, a selected passage and a note', async ({ page, course }) => {
  const { errors } = await course('navigation_browser_fixture');
  await page.getByRole('button', { name: 'Start lesson' }).click();
  await expect(page.getByRole('button', { name: 'Teach again' })).toBeVisible();

  // A section in the route: bookmarked from its menu, which closes; the star shows in the route and on the section.
  const row = page.locator('#route .entry').filter({ hasText: 'Wave superposition' });
  await row.click({ button: 'right' });
  const sectionMenu = page.getByRole('menu', { name: 'Actions for Wave superposition' });
  await expect(sectionMenu.getByRole('menuitem')).toHaveText(['Open', 'Bookmark section', 'Add a note…', 'New lesson…', 'Drill this section', 'Ask Studio about this section']);
  await sectionMenu.getByRole('menuitem', { name: 'Bookmark section' }).click();
  await expect(sectionMenu).toHaveCount(0);
  await expect(page.locator('.head .bookmark')).toHaveAttribute('aria-pressed', 'true');
  await expect(row).toContainText('★');

  // From the keyboard, the first item has focus and the arrows move through the menu; Escape gives focus back.
  await row.focus();
  await page.keyboard.press('Shift+F10');
  await expect(sectionMenu.getByRole('menuitem', { name: 'Open' })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(sectionMenu.getByRole('menuitem', { name: 'Remove bookmark' })).toBeFocused();
  await page.keyboard.press('End');
  await expect(sectionMenu.getByRole('menuitem', { name: 'Ask Studio about this section' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(sectionMenu).toHaveCount(0);
  await expect(row).toBeFocused();

  // New lesson… opens the lesson box on a New lesson.
  await row.click({ button: 'right' });
  await sectionMenu.getByRole('menuitem', { name: 'New lesson…' }).click();
  await expect(page.locator('#lesson-prompt')).toBeFocused();
  await expect(page.getByRole('radio', { name: 'New lesson' })).toBeChecked();

  // Add a note… opens the section's note box in Notes, where the bookmark is listed; its menu deletes it. (The panel
  // folds the route, so the route's menus come first.)
  await row.click({ button: 'right' });
  await sectionMenu.getByRole('menuitem', { name: 'Add a note…' }).click();
  await expect(page.getByRole('textbox', { name: 'Add a note to this section' })).toBeFocused();
  const bookmark = page.locator('.notes-panel .item.bookmark');
  await bookmark.click({ button: 'right' });
  const noteMenu = page.getByRole('menu', { name: 'Bookmark' });
  await expect(noteMenu.getByRole('menuitem')).toHaveText(['Go to', 'Add note', 'Delete']);
  await noteMenu.getByRole('menuitem', { name: 'Delete' }).click();
  await expect(bookmark).toHaveCount(0);
  await expect(page.locator('.head .bookmark')).toHaveAttribute('aria-pressed', 'false');

  // Selected text: the menu offers what the toolbar does, and Copy, in place of the toolbar.
  const paragraph = page.locator('.lesson-body p').filter({ hasText: 'This is a complete lesson paragraph' }).nth(5);
  const excerpt = (await dragSelect(page, paragraph)).trim();
  await expect(page.getByRole('toolbar', { name: 'Selected passage' })).toBeVisible();
  const box = await page.evaluate(() => {
    const rect = window.getSelection()!.getRangeAt(0).getBoundingClientRect();
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  });
  await page.mouse.click(box.x, box.y, { button: 'right' });
  const passageMenu = page.getByRole('menu', { name: 'Selected passage' });
  await expect(passageMenu.getByRole('menuitem')).toHaveText(['Ask about this passage', 'Highlight', 'Add note', 'Copy']);
  await expect(page.getByRole('toolbar', { name: 'Selected passage' })).toHaveCount(0);
  await passageMenu.getByRole('menuitem', { name: 'Ask about this passage' }).click();
  await expect(page.locator('#branch-selection')).toContainText(excerpt.slice(0, 20));

  // Lesson text with nothing selected keeps the browser's own menu.
  expect(await paragraph.evaluate((node) => node.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 10, clientY: 10 })))).toBe(true);

  expect(errors).toEqual([]);
});

test('a Studio chat is renamed in place and archived from its menu, and the cover in Studio has the course menu', async ({ page, course }) => {
  const { errors } = await course('studio_browser_fixture');
  await page.locator('#open-course').click();
  const panel = page.locator('#course-studio');
  const chats = page.getByRole('region', { name: 'Chats' });
  const box = page.locator('#studio-input');
  for (const [index, text] of ['first', 'second'].entries()) {
    if (index) await chats.getByRole('button', { name: 'New chat' }).click();
    await box.click();
    await box.pressSequentially(text);
    await page.keyboard.press('Control+Enter');
    await expect(panel.locator('.said-by-codex')).toHaveText('done');
  }
  await expect(chats.locator('.chat')).toHaveCount(2);

  await chats.locator('.chat').filter({ hasText: 'first' }).click({ button: 'right' });
  await page.getByRole('menu', { name: /^Actions for .*first/ }).getByRole('menuitem', { name: 'Rename' }).click();
  const name = chats.getByRole('textbox', { name: 'Chat name' });
  await expect(name).toBeFocused();
  await name.fill('Exam plan');
  await name.press('Enter');
  await expect(chats.locator('.chat').filter({ hasText: 'Exam plan' })).toBeVisible();

  await chats.locator('.chat').filter({ hasText: 'Exam plan' }).click({ button: 'right' });
  await page.getByRole('menu', { name: 'Actions for Exam plan' }).getByRole('menuitem', { name: 'Archive' }).click();
  await expect(chats.locator('.chat')).toHaveCount(1);
  await expect(chats.locator('.chat')).toContainText('second');

  // The course's cover in Studio has the course's menu.
  await panel.locator('.head > .cover').click({ button: 'right' });
  await expect(page.getByRole('menu', { name: /^More actions for/ }).getByRole('menuitem')).toHaveText(['Share…', 'Rename']);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu')).toHaveCount(0);

  expect(errors).toEqual([]);
});
