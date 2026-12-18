import { test, expect, dragSelect, editorText, untilStill } from './fixture';

test('highlight and note a lesson passage, bookmark the section, and find them in Notes', async ({ page, course }) => {
  const { errors } = await course('navigation_browser_fixture');
  await page.getByRole('button', { name: 'Start lesson' }).click();
  await expect(page.getByRole('button', { name: 'Teach again' })).toBeVisible();
  const paragraph = page.locator('.lesson-body p').filter({ hasText: 'This is a complete lesson paragraph' }).nth(5);

  // Note puts the passage in the Notes box, as Ask puts it in Questions; the note is written there like any other.
  const excerpt = (await dragSelect(page, paragraph)).trim();
  expect(excerpt.length).toBeGreaterThan(5);
  await page.getByRole('button', { name: 'Note', exact: true }).click();
  const foot = page.locator('#panel-notes .panel-foot');
  await expect(foot.locator('#note-selection')).toContainText(excerpt.slice(0, 20));
  await expect(foot.locator('.composer')).toContainText('Note on this passage · only you see this');
  const passageNote = page.getByRole('textbox', { name: 'Note on this passage' });
  await expect(passageNote).toBeFocused();
  await passageNote.fill('Check this against $E = mc^2$');
  await passageNote.press('Control+Enter');
  await expect(page.getByRole('button', { name: 'Open your note on this passage' })).toBeVisible();
  expect(await page.evaluate(() => CSS.highlights.get('mine')?.size)).toBe(1);
  await expect(page.locator('.notes-panel .item.highlight .text .katex')).toHaveCount(1);
  // Once saved, the box is the section's again.
  await expect(foot.locator('#note-selection')).toHaveCount(0);
  await expect(foot.locator('.composer')).toContainText('Note on Wave superposition · only you see this');

  // Removing the quote leaves a section note, and saves no highlight.
  await dragSelect(page, page.locator('.lesson-body p').filter({ hasText: 'This is a complete lesson paragraph' }).nth(8));
  await page.getByRole('button', { name: 'Note', exact: true }).click();
  await foot.getByRole('button', { name: 'Remove quote' }).click();
  await expect(foot.locator('#note-selection')).toHaveCount(0);
  await expect(foot.locator('.composer')).toContainText('Note on Wave superposition · only you see this');
  expect(await page.evaluate(() => CSS.highlights.get('mine')?.size)).toBe(1);

  expect((await dragSelect(page, page.locator('.lesson-body p').filter({ hasText: 'This is a complete lesson paragraph' }).nth(12))).trim().length).toBeGreaterThan(5);
  await page.getByRole('button', { name: 'Highlight', exact: true }).click();
  await expect.poll(() => page.evaluate(() => CSS.highlights.get('mine')?.size)).toBe(2);

  await page.locator('.head .bookmark').click();
  await expect(page.locator('.head .bookmark')).toHaveAttribute('aria-pressed', 'true');

  // Everything survives a reload, because it lives in the course workspace.
  await page.reload();
  await page.getByRole('button', { name: 'Open your note on this passage' }).click();
  const notes = page.locator('.notes-panel');
  await expect(notes.getByText('Check this against')).toBeVisible();
  await expect(page.locator('.notes-panel .item')).toHaveCount(3);

  await page.locator('.notes-panel .item.highlight').filter({ hasText: 'Check this' }).getByRole('button', { name: 'Edit' }).click();
  await page.locator('.notes-panel .item').getByRole('textbox', { name: 'Note' }).fill('Edited note');
  await page.locator('.notes-panel .item').getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.locator('.notes-panel')).toContainText('Edited note');

  const sectionNote = page.getByRole('textbox', { name: 'Add a note to this section' });
  // Shift+Enter starts a new line; Enter sends.
  await sectionNote.fill('Overall:');
  await sectionNote.press('Shift+Enter');
  await sectionNote.pressSequentially('revisit');
  await sectionNote.press('Shift+Enter');
  await sectionNote.pressSequentially('interference');
  await expect.poll(() => editorText(sectionNote)).toBe('Overall:\nrevisit\ninterference');
  await sectionNote.press('Control+Enter');
  await expect.poll(() => editorText(sectionNote)).toBe('');
  const added = page.locator('.notes-panel .item.note');
  await expect(added).toContainText('revisit');
  // Once saved, the box empties and the list scrolls smoothly to the new note in the next frame.
  await untilStill(added, (item) => item.getBoundingClientRect().top);

  // A note is deleted after an inline confirmation beside it; a bookmark without a note goes at once.
  page.on('dialog', () => errors.push('native dialog'));
  const written = page.locator('.notes-panel .item.note').filter({ hasText: 'revisit' });
  // The emptied section-note box folds to one line once it loses focus, which moves the list; let it settle first.
  const deleteButton = written.getByRole('button', { name: 'Delete' });
  await sectionNote.blur();
  await expect.poll(async () => {
    const before = await deleteButton.boundingBox();
    await page.waitForTimeout(80);
    return JSON.stringify(before) === JSON.stringify(await deleteButton.boundingBox());
  }).toBe(true);
  await deleteButton.click();
  await written.getByRole('group', { name: 'Delete this note?' }).getByRole('button', { name: 'Cancel' }).click();
  await expect(written.getByRole('button', { name: 'Edit' })).toBeVisible();
  await written.getByRole('button', { name: 'Delete' }).click();
  await written.getByRole('group', { name: 'Delete this note?' }).getByRole('button', { name: 'Delete' }).click();
  await expect(page.locator('.notes-panel .item.note').filter({ hasText: 'revisit' })).toHaveCount(0);

  await page.locator('.notes-panel .item.bookmark').getByRole('button', { name: 'Delete' }).click();
  await expect(page.locator('.head .bookmark')).toHaveAttribute('aria-pressed', 'false');
  expect(errors).toEqual([]);
});

test('a highlight of a couple of characters is painted', async ({ page, course }) => {
  const { errors } = await course('navigation_browser_fixture');
  await page.getByRole('button', { name: 'Start lesson' }).click();
  await expect(page.getByRole('button', { name: 'Teach again' })).toBeVisible();
  const paragraph = page.locator('.lesson-body p').filter({ hasText: 'This is a complete lesson paragraph' }).nth(5);

  expect((await dragSelect(page, paragraph, 14)).trim().length).toBeLessThan(3);
  await page.getByRole('button', { name: 'Highlight', exact: true }).click();
  await expect.poll(() => page.evaluate(() => CSS.highlights.get('mine')?.size ?? 0)).toBe(1);
  await page.reload();
  await expect.poll(() => page.evaluate(() => CSS.highlights.get('mine')?.size ?? 0)).toBe(1);
  expect(errors).toEqual([]);
});

test('highlight text in the PDF reader and bookmark the page', async ({ page, course }) => {
  const { errors } = await course('demo_course_fixture');
  await page.getByRole('button', { name: 'View source p. 2' }).first().click();
  const cited = page.locator('.pdf-page.cited');
  const line = cited.locator('.textLayer span').filter({ hasText: 'interference term' }).first();
  await expect(line).toBeAttached();
  expect((await dragSelect(page, line, 400)).trim().length).toBeGreaterThan(5);
  await page.getByRole('button', { name: 'Highlight', exact: true }).click();
  await expect.poll(() => page.evaluate(() => CSS.highlights.get('mine')?.size)).toBe(1);

  await page.getByRole('button', { name: 'Bookmark page' }).click();
  await expect(page.getByRole('button', { name: 'Bookmarked' })).toBeVisible();

  await page.locator('#toggle-notes').click();
  await expect(page.locator('.notes-panel .item.highlight')).toContainText('lecture-2.pdf, p. 2');
  await expect(page.locator('.notes-panel .item.bookmark')).toContainText('lecture-2.pdf, p. 2');
  expect(errors).toEqual([]);
});

test('highlight and note a side-question answer', async ({ page, course }) => {
  const { base, errors } = await course('navigation_browser_fixture');
  await page.getByRole('button', { name: 'Start lesson' }).click();
  await expect(page.getByRole('button', { name: 'Teach again' })).toBeVisible();
  await page.request.post(base + '/api/questions', { data: { id: 'q1', question: 'Why?' } });
  await page.reload();
  await page.getByRole('button', { name: /^Questions(?: \d+)?$/ }).click();
  const thread = page.locator('#thread-q1');
  await thread.getByRole('button', { name: 'Expand question' }).click();
  const paragraph = thread.locator('.answer p').filter({ hasText: 'This is a complete lesson paragraph' }).first();
  await expect(paragraph).toBeVisible();

  const excerpt = await paragraph.evaluate((node) => {
    const range = document.createRange();
    range.selectNodeContents(node);
    window.getSelection()!.removeAllRanges();
    window.getSelection()!.addRange(range);
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    return window.getSelection()!.toString();
  });
  expect(excerpt.trim().length).toBeGreaterThan(5);
  // Asking still works from an answer; it becomes a follow-up in the same thread.
  await expect(page.getByRole('button', { name: 'Ask about this passage' })).toBeVisible();
  await page.getByRole('button', { name: 'Note', exact: true }).click();
  const box = page.getByRole('textbox', { name: 'Note on this passage' });
  await box.fill('Good intuition here');
  await box.press('Control+Enter');
  await expect.poll(() => page.evaluate(() => CSS.highlights.get('mine')?.size ?? 0)).toBeGreaterThan(0);

  const item = page.locator('.notes-panel .item.highlight');
  await expect(item).toContainText('Answer to a side question');
  await expect(item).toContainText('Good intuition here');
  await item.getByRole('button', { name: 'Go to' }).click();
  await expect(thread).toBeInViewport();
  await thread.getByRole('button', { name: '1 note' }).click();
  await expect(item).toBeVisible();
  expect(errors).toEqual([]);
});

test('highlight and note an exercise', async ({ page, course }) => {
  const { errors } = await course('practice_continuity_browser_fixture');
  const question = page.locator('#practice article').first().locator('.question');
  await expect(question).toBeVisible();
  expect((await dragSelect(page, question, 120)).trim().length).toBeGreaterThan(3);
  await expect(page.getByRole('button', { name: 'Ask about this passage' })).toBeVisible();
  await page.getByRole('button', { name: 'Note', exact: true }).click();
  const box = page.getByRole('textbox', { name: 'Note on this passage' });
  await box.fill('Watch the sign');
  await box.press('Control+Enter');
  await expect.poll(() => page.evaluate(() => CSS.highlights.get('mine')?.size ?? 0)).toBe(1);

  await page.reload();
  await expect.poll(() => page.evaluate(() => CSS.highlights.get('mine')?.size ?? 0)).toBe(1);
  await page.locator('#practice article').first().getByRole('button', { name: '1 note' }).click();
  await expect(page.locator('.notes-panel .item.highlight')).toContainText('Exercise');
  await expect(page.locator('.notes-panel .item.highlight')).toContainText('Watch the sign');
  expect(errors).toEqual([]);
});

test('a highlight running into a formula is still painted', async ({ page, course }) => {
  const { errors } = await course('navigation_browser_fixture');
  await page.getByRole('button', { name: 'Start lesson' }).click();
  await expect(page.getByRole('button', { name: 'Teach again' })).toBeVisible();
  const excerpt = await page.locator('.lesson-body').first().evaluate((body) => {
    const start = [...body.querySelectorAll('p')].find((p) => p.textContent?.includes('squared magnitude'))!;
    const range = document.createRange();
    range.setStart(start.firstChild!, 0);
    range.setEndAfter(body.querySelector('[data-tex]')!);
    window.getSelection()!.removeAllRanges();
    window.getSelection()!.addRange(range);
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    return window.getSelection()!.toString();
  });
  expect(excerpt).toContain('squared magnitude');
  await page.getByRole('button', { name: 'Highlight', exact: true }).click();
  await expect.poll(() => page.evaluate(() => CSS.highlights.get('mine')?.size ?? 0)).toBe(1);
  expect(errors).toEqual([]);
});

test('a highlight running across a citation chip is still painted, without the chip label', async ({ page, course }) => {
  const { errors } = await course('demo_course_fixture');
  const excerpt = await page.locator('.lesson-body').first().evaluate((body) => {
    const chip = body.querySelector('.citation')!;
    const range = document.createRange();
    range.setStart(chip.closest('p')!.firstChild!, 0);
    range.setEndAfter(chip);
    window.getSelection()!.removeAllRanges();
    window.getSelection()!.addRange(range);
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    return window.getSelection()!.toString();
  });
  expect(excerpt).toContain('p. 2');
  await page.getByRole('button', { name: 'Highlight', exact: true }).click();
  await expect.poll(() => page.evaluate(() => CSS.highlights.get('mine')?.size ?? 0)).toBe(1);
  await page.getByRole('button', { name: 'Notes', exact: true }).click();
  // With one highlight, Section, Chapter and All would list the same, so no choice is offered.
  await expect(page.locator('#panel-notes').getByRole('radio', { name: /^All/ })).toHaveCount(0);
  await expect(page.locator('#panel-notes .item.highlight')).toContainText('probability amplitudes');
  await expect(page.locator('#panel-notes .item.highlight')).not.toContainText('p. 2');
  expect(errors).toEqual([]);
});

test('a formula on its own is highlighted whole, and Go to lands on it from another section', async ({ page, course }) => {
  const { errors } = await course('demo_course_fixture');
  const formula = page.locator('.lesson-body [data-tex]').filter({ has: page.locator('.katex-display') }).first();
  await formula.evaluate((node) => {
    const range = document.createRange();
    range.selectNode(node);
    window.getSelection()!.removeAllRanges();
    window.getSelection()!.addRange(range);
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
  });
  await page.getByRole('button', { name: 'Highlight', exact: true }).click();
  // The whole formula carries the mark instead of KaTeX's glyph boxes being painted one by one.
  await expect(formula).toHaveAttribute('data-highlight-mine', '');
  await expect.poll(() => page.evaluate(() => CSS.highlights.get('mine')?.size ?? 0)).toBe(0);

  await page.locator('#route').getByRole('button', { name: /Operators and observables/ }).click();
  await page.getByRole('button', { name: 'Notes', exact: true }).click();
  await page.locator('#panel-notes').getByRole('radio', { name: /^All/ }).check();
  await page.locator('#panel-notes').getByRole('button', { name: 'Go to' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Wave superposition');
  // Before formulas were matched, a formula-only passage was never found and Go to stopped at the top of the lesson.
  await expect.poll(async () => {
    const box = (await formula.boundingBox())!;
    const stage = (await page.locator('#stage').boundingBox())!;
    return box.y > stage.y && box.y + box.height < stage.y + stage.height / 2;
  }).toBe(true);
  expect(errors).toEqual([]);
});

test('highlights show before the host answers, preview on hover and can be noted or removed in place', async ({ page, course }) => {
  const { errors } = await course('navigation_browser_fixture');
  await page.getByRole('button', { name: 'Start lesson' }).click();
  await expect(page.getByRole('button', { name: 'Teach again' })).toBeVisible();
  const paragraph = page.locator('.lesson-body p').filter({ hasText: 'This is a complete lesson paragraph' }).nth(5);
  const painted = () => page.evaluate(() => CSS.highlights.get('mine')?.size ?? 0);

  // The highlight is painted at once, not after the save and a full state reload.
  let release!: () => void;
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route('**/api/annotations', async (route) => (await held, route.continue()));
  await dragSelect(page, paragraph);
  await page.getByRole('button', { name: 'Highlight', exact: true }).click();
  await expect.poll(painted, { timeout: 1000 }).toBe(1);
  const saved = page.waitForResponse('**/api/annotations');
  release();
  await saved;
  await page.unroute('**/api/annotations');

  // Clicking the highlight offers a note; the note then previews on hover over its margin marker.
  // The fixture repeats its paragraphs; the highlight is painted on the repeat that was selected, not the first.
  const spot = () => page.evaluate(() => {
    const rect = ([...CSS.highlights.get('mine')!][0] as Range).getClientRects()[0];
    return { x: rect.left + 10, y: rect.top + rect.height / 2 };
  });
  let { x, y } = await spot();
  const box = (await paragraph.boundingBox())!;
  expect(y).toBeGreaterThan(box.y);
  expect(y).toBeLessThan(box.y + box.height);
  await page.mouse.click(x, y);
  const toolbar = page.getByRole('toolbar', { name: 'Your highlight' });
  // Its note is written in Notes, in the highlight's own edit box.
  await toolbar.getByRole('button', { name: 'Add note' }).click();
  const edit = page.locator('.notes-panel .item.highlight').getByRole('textbox', { name: 'Note' });
  await expect(edit).toBeFocused();
  await edit.fill('Compare with the slit width');
  await page.locator('.notes-panel .item.highlight').getByRole('button', { name: 'Save', exact: true }).click();
  // In Notes, a highlight carrying a note is called a note.
  await expect(page.locator('.notes-panel .item.highlight .kind')).toHaveText('Note');
  const marker = page.getByRole('button', { name: 'Open your note on this passage' });
  await marker.hover();
  await expect(page.getByRole('tooltip').filter({ hasText: 'Compare with the slit width' })).toBeVisible();
  await page.locator('#toggle-notes').click();

  // Closing the panel unfolds the route and slides the lesson back; aim at the highlight once it has settled.
  await expect.poll(async () => {
    const before = await spot();
    await page.waitForTimeout(80);
    const after = await spot();
    return before.x === after.x && before.y === after.y;
  }).toBe(true);

  // Removing it from the page asks first, in the toolbar, since the note goes with it; never in a popup.
  page.on('dialog', () => errors.push('native dialog'));
  ({ x, y } = await spot());
  await page.mouse.click(x, y);
  await toolbar.getByRole('button', { name: 'Remove highlight' }).click();
  await expect(toolbar).toContainText('Delete this note?');
  await toolbar.getByRole('button', { name: 'Cancel' }).click();
  await expect(toolbar.getByRole('button', { name: 'Remove highlight' })).toBeVisible();
  expect(await painted()).toBe(1);
  await toolbar.getByRole('button', { name: 'Remove highlight' }).click();
  await toolbar.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect.poll(painted).toBe(0);
  await expect(marker).toHaveCount(0);
  await page.reload();
  await expect(page.locator('.lesson-body').first()).toBeVisible();
  expect(await painted()).toBe(0);
  expect(errors).toEqual([]);
});

test('a section note is written in the box at the bottom and lands at the end of the list', async ({ page, course }) => {
  await course('navigation_browser_fixture');
  await page.getByRole('button', { name: 'Notes', exact: true }).click();
  const box = page.getByRole('textbox', { name: 'Add a note to this section' });
  await expect(page.locator('#panel-notes .composer')).toContainText('Note on Wave superposition · only you see this');
  for (const note of ['First note', 'Second note']) {
    await box.fill(note);
    await box.press('Control+Enter');
    await expect.poll(() => editorText(box)).toBe('');
  }
  await expect(page.locator('.notes-panel .item .text')).toHaveText(['First note', 'Second note']);
  const list = (await page.locator('.notes-panel .item').last().boundingBox())!;
  const composer = (await page.locator('#panel-notes .composer').boundingBox())!;
  expect(list.y).toBeLessThan(composer.y);
});

test('key points can be highlighted, noted and asked about like a lesson', async ({ page, course }) => {
  const { base, errors } = await course('chapters_browser_fixture');
  await page.getByRole('button', { name: 'Start lesson' }).click();
  const points = page.getByRole('region', { name: 'Key points' });
  const statement = points.locator('.statement').first();
  await expect(statement).toContainText('A state assigns an amplitude');

  expect((await dragSelect(page, statement, 160)).trim().length).toBeGreaterThan(5);
  // Highlights paint optimistically. Wait for the write before checking the host's copy.
  const save = page.waitForResponse('**/api/annotations');
  await page.getByRole('button', { name: 'Highlight', exact: true }).click();
  await expect.poll(() => page.evaluate(() => CSS.highlights.get('mine')?.size)).toBe(1);
  expect((await save).ok()).toBe(true);
  const saved = (await (await page.request.get(base + '/api/state')).json()).annotations;
  expect(saved.map((a: { kind: string; concept_id: string; key_points?: boolean; turn_id: string | null }) => [a.kind, a.concept_id, a.key_points, a.turn_id]))
    .toEqual([['highlight', 'state', true, null]]);

  // The chapter sheet paints it too; in the Notes tab it says where it is, and Go to opens the section's points.
  await page.reload();
  await page.locator('#route').getByRole('button', { name: /Chapter 1 · States/ }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('States');
  await expect.poll(() => page.evaluate(() => CSS.highlights.get('mine')?.size), 'painted on the chapter sheet after a reload').toBe(1);
  await page.getByRole('button', { name: 'Notes', exact: true }).click();
  const item = page.locator('.notes-panel .item.highlight');
  await expect(item).toContainText('Key points');
  await item.getByRole('button', { name: 'Go to' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('What a state represents');
  await expect(statement).toBeInViewport();
  await expect.poll(() => page.evaluate(() => CSS.highlights.get('mine')?.size)).toBe(1);

  const excerpt = (await dragSelect(page, points.locator('dd').first(), 120)).trim();
  await page.getByRole('button', { name: 'Ask about this passage' }).click();
  await expect(page.locator('#branch-selection')).toHaveText(excerpt);
  await expect(page.getByRole('textbox', { name: 'Side question' })).toBeFocused();
  expect(errors).toEqual([]);
});

test('a drill reply takes highlights, and Go to opens its session in Review', async ({ page, course }) => {
  const { base, errors } = await course('review_browser_fixture');
  await page.getByRole('button', { name: /^Review/ }).click();
  await page.getByRole('radio', { name: 'Test me' }).click();
  await page.getByRole('button', { name: 'Start', exact: true }).click();
  const reply = page.getByRole('region', { name: 'Drill session' }).locator('.reply').first();
  await expect(reply).toContainText('Two quick ones.');
  expect((await dragSelect(page, reply, 400)).trim()).toContain('quick');
  const save = page.waitForResponse('**/api/annotations');
  await page.getByRole('button', { name: 'Highlight', exact: true }).click();
  await expect.poll(() => page.evaluate(() => CSS.highlights.get('mine')?.size)).toBe(1);
  expect((await save).ok()).toBe(true);
  const [saved] = (await (await page.request.get(base + '/api/state')).json()).annotations;
  expect(saved.turn_id).toBeTruthy();

  await page.getByRole('button', { name: 'Review home' }).click();
  await expect(reply).toHaveCount(0);
  await page.getByRole('button', { name: 'Notes', exact: true }).click();
  const item = page.locator('.notes-panel .item.highlight');
  await expect(item).toContainText('Drill session');
  await item.getByRole('button', { name: 'Go to' }).click();
  await expect(reply).toBeVisible();
  await expect.poll(() => page.evaluate(() => CSS.highlights.get('mine')?.size)).toBe(1);
  expect(errors).toEqual([]);
});

test('a sheet in Review takes highlights and notes, filed under the section it covers', async ({ page, course }) => {
  await page.route(/\/api\/studio\/activity/, (route) => route.fulfill({ json: { running: [], waiting: [] } }));
  const { base, errors } = await course('studio_review_browser_fixture');
  await page.getByRole('button', { name: /^Review/ }).click();
  await page.getByRole('region', { name: 'Sessions' }).getByRole('button', { name: /Everything studied/ }).click();
  await page.getByRole('navigation', { name: 'Ways to review' }).getByRole('button', { name: 'Formula sheet: States' }).click();
  const body = page.getByRole('article', { name: 'Formula sheet: States' }).locator('.body');
  const line = body.locator('p').filter({ hasText: 'unchanged by a global phase' });
  expect((await dragSelect(page, line, 400)).trim()).toContain('unchanged');
  await page.getByRole('button', { name: 'Note', exact: true }).click();
  const box = page.getByRole('textbox', { name: 'Note on this passage' });
  await box.fill('On the exam sheet');
  const save = page.waitForResponse('**/api/annotations');
  await box.press('Control+Enter');
  await expect.poll(() => page.evaluate(() => CSS.highlights.get('mine')?.size)).toBe(1);
  expect((await save).ok()).toBe(true);
  const [saved] = (await (await page.request.get(base + '/api/state')).json()).annotations;
  // A sheet on a chapter files its highlights under the chapter's first section.
  expect([saved.sheet_id, saved.concept_id]).toEqual(['formulas-states', 'state']);
  await expect(page.locator('.notes-panel .item.highlight')).toContainText('Formula sheet: States');
  expect(errors).toEqual([]);
});

test("the chapter sheet's paragraph can be asked about but not highlighted", async ({ page, course }) => {
  const { errors } = await course('chapters_browser_fixture');
  await page.getByRole('button', { name: 'Start lesson' }).click();
  await page.getByRole('button', { name: 'Enter next section' }).click();
  await page.getByRole('button', { name: 'Start lesson' }).click();
  await page.getByRole('button', { name: 'End of chapter: key points and drill →' }).click();
  const paragraph = page.locator('.connection');
  await expect(paragraph).toContainText('superposition combines states into new ones', { timeout: 10_000 });
  await dragSelect(page, paragraph, 160);
  await expect(page.getByRole('button', { name: 'Ask about this passage' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Highlight', exact: true })).toHaveCount(0);
  expect(errors).toEqual([]);
});
