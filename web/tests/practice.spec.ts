import { test, expect, editorText } from './fixture';
import type { Locator } from '@playwright/test';

/** Another like this, Do later and Skip wait in the exercise's ⋯ menu. */
async function setAside(exercise: Locator, action: string) {
  await exercise.getByRole('button', { name: 'More actions' }).click();
  await exercise.page().getByRole('menuitem', { name: action, exact: true }).click();
}

test('deferred and unfinished exercises follow the learner into the next section of the chapter', async ({ page, course }) => {
  await course('practice_continuity_browser_fixture');
  const exercises = page.locator('#practice article');
  await expect(exercises).toHaveCount(4);
  await expect(exercises.nth(2)).toContainText('Needs another try');
  await expect(exercises.nth(3)).toContainText('Solved independently');
  // An exercise that needs another try is still open when moving on.
  await expect(page.getByRole('region', { name: 'Next section' })).toContainText('3 exercises stay open');

  await setAside(exercises.first(), 'Do later');
  await expect(exercises.first()).toContainText('Saved for later');
  await page.getByRole('button', { name: 'Enter next section' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Next section');

  await expect(page.getByText('Still open in this chapter')).toBeVisible();
  const open = page.locator('#practice article');
  await expect(open).toHaveCount(3);
  await expect(open.first()).not.toBeVisible();
  await page.getByText('Still open in this chapter').click();
  await expect(open.first()).toBeVisible();
  await expect(open.first()).toContainText('Original section');
  await expect(page.locator('#practice')).not.toContainText('Passed exercise');

  await page.getByRole('button', { name: /Original section/ }).click();
  await expect(page.locator('#practice article')).toHaveCount(4);
});

test('a skipped exercise is closed, folded under Skipped and does not follow the learner', async ({ page, course }) => {
  await course('practice_continuity_browser_fixture');
  const exercises = page.locator('#practice > article');
  const skipped = page.locator('#practice .skipped');
  await expect(page.getByRole('region', { name: 'Next section' })).toContainText('3 exercises stay open');
  await expect(page.locator('#practice .tally')).toContainText('1 of 4 solved');
  await expect(skipped).toHaveCount(0);
  await expect(exercises.nth(3).getByRole('button', { name: 'More actions' }), 'a solved exercise is not set aside').toHaveCount(0);

  const first = exercises.first();
  await setAside(first, 'Skip');
  const reasons = first.getByRole('group', { name: 'Skip this exercise' });
  await expect(reasons).toContainText('does not come back later');
  await reasons.getByRole('button', { name: 'Cancel' }).click();
  await expect(reasons).toHaveCount(0);

  await setAside(first, 'Skip');
  await reasons.getByRole('button', { name: 'Too easy' }).click();
  // It leaves the list, which is numbered again without it, and is not counted.
  await expect(exercises).toHaveCount(3);
  await expect(exercises.first().locator('header .label')).toContainText('Exercise 1');
  await expect(page.locator('#practice .tally')).toContainText('1 of 3 solved');
  await expect(page.getByRole('region', { name: 'Next section' })).toContainText('2 exercises stay open');
  await expect(skipped.locator('summary')).toHaveText('Skipped (1)');
  await expect(skipped.locator('article')).not.toBeVisible();
  await skipped.locator('summary').click();
  await expect(skipped.locator('article')).toContainText('Skipped · Too easy');
  await skipped.getByRole('button', { name: 'More actions' }).click();
  await expect(page.getByRole('menuitem', { name: 'Do later', exact: true })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Skip', exact: true })).toHaveCount(0);
  await page.keyboard.press('Escape');

  await setAside(exercises.first(), 'Skip');
  await exercises.first().getByRole('button', { name: 'Skip without a reason' }).click();
  await expect(skipped.locator('summary')).toHaveText('Skipped (2)');
  await expect(skipped.locator('article').nth(1).locator('header .chip')).toHaveText('Skipped');
  await expect(page.getByRole('region', { name: 'Next section' })).toContainText('1 exercise stays open');

  await page.getByRole('button', { name: 'Enter next section' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Next section');
  await expect(page.getByText('Still open in this chapter')).toContainText('(1)');
});

test('skipping two exercises for the same reason suggests a preference to confirm', async ({ page, course }) => {
  await course('practice_continuity_browser_fixture');
  const exercises = page.locator('#practice > article');
  // It is asked in Practice, where the skipped exercises were, not inside the folded list.
  const banner = page.locator('#practice').getByRole('group', { name: 'Suggested preference' }).filter({ hasText: 'Remember: Fewer long calculations?' });
  for (const count of [1, 2]) {
    await setAside(exercises.first(), 'Skip');
    await exercises.first().getByRole('button', { name: 'Too tedious' }).click();
    await expect(page.locator('#practice .skipped summary')).toHaveText(`Skipped (${count})`);
    if (count === 1) await expect(banner).toHaveCount(0);
  }
  await expect(banner).toBeVisible();
  await expect(page.locator('#open-course .dot')).toHaveCount(1);
  await banner.getByRole('button', { name: 'Remember', exact: true }).click();
  await expect(banner).toBeHidden();
  await page.locator('#open-course').click();
  await expect(page.locator('#course-preferences')).toContainText('Fewer long calculations');
});

test('a full solution asks for confirmation first', async ({ page, course }) => {
  await course('practice_continuity_browser_fixture');
  const first = page.locator('#practice article').first();
  await first.getByRole('button', { name: 'Full solution' }).click();
  await expect(first.getByRole('group', { name: 'Confirm full solution' })).toContainText('counts as solved with help');
  await first.getByRole('button', { name: 'Keep trying' }).click();
  await expect(first.getByRole('group', { name: 'Confirm full solution' })).toHaveCount(0);
});


test('learner answers render math in a distinct block', async ({ page, course }) => {
  await course('practice_continuity_browser_fixture');
  const answer = page.locator('.your-answer').first();
  await expect(answer.locator('.katex')).toHaveCount(1);
  await expect(answer.locator('.answer-label')).toHaveText('Your answer');
  await expect(page.locator('.feedback').first().locator('.katex')).toHaveCount(1);
});


test('failed assessment keeps the submitted answer recoverable even with older feedback', async ({ page, course }) => {
  await course('practice_continuity_browser_fixture');
  const task = page.locator('#practice article').nth(2);
  await task.getByRole('textbox', { name: 'Exercise answer' }).fill('First line\nSecond line');
  await task.getByRole('button', { name: 'Check answer' }).click();
  await expect(task.locator('.problem')).toBeVisible();
  await expect(task.locator('.submitted-answer')).toContainText('First line');
  await expect(task.locator('.submitted-answer br')).toHaveCount(1);
  await task.getByRole('button', { name: 'Restore submitted answer' }).click();
  await expect.poll(() => editorText(task.getByRole('textbox', { name: 'Exercise answer' }))).toBe('First line\nSecond line');
});

test('copying rendered teacher output gives the TeX source of its formulas', async ({ page, course }) => {
  await course('practice_continuity_browser_fixture');
  const feedback = page.locator('.feedback').first();
  await expect(feedback.locator('.katex')).toHaveCount(1);
  const tex = await feedback.locator('[data-tex]').first().getAttribute('data-tex');
  const copied = await feedback.evaluate((node) => {
    const selection = document.getSelection()!;
    selection.selectAllChildren(node);
    const event = new ClipboardEvent('copy', { clipboardData: new DataTransfer(), bubbles: true, cancelable: true });
    node.dispatchEvent(event);
    return event.clipboardData!.getData('text/plain');
  });
  expect(copied).toContain(`$${tex}$`);
  expect(copied).not.toContain('​');
});

test('an answer with math shows a live preview before it is submitted', async ({ page, course }) => {
  await course('practice_continuity_browser_fixture');
  const task = page.locator('#practice article').first();
  const box = task.getByRole('textbox', { name: 'Exercise answer' });
  const preview = task.getByRole('region', { name: 'Preview' });
  await box.fill('No math here, it costs $5');
  await expect(preview).toHaveCount(0);
  await box.fill('So $x^2 = \\frac{1}{2}$');
  await expect(preview.locator('.katex')).toHaveCount(1);
  await expect(preview.locator('[data-exercise]')).toHaveCount(0);
  await box.fill('');
  await expect(preview).toHaveCount(0);
});

test('a long formula scrolls inside the preview instead of widening the page', async ({ page, course }) => {
  await course('practice_continuity_browser_fixture');
  const task = page.locator('#practice article').first();
  const width = await task.evaluate((node) => node.getBoundingClientRect().width);
  const long = Array.from({ length: 60 }, (_, i) => `\\frac{x_{${i}}}{y_{${i}}}`).join('');
  for (const answer of [`Inline $${long}$`, `Display $$${long}$$`]) {
    await task.getByRole('textbox', { name: 'Exercise answer' }).fill(answer);
    await expect(task.getByRole('region', { name: 'Preview' }).locator('.katex')).toHaveCount(1);
    expect(await task.evaluate((node) => node.getBoundingClientRect().width)).toBeCloseTo(width, 0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  }
});

test('a wide formula in an earlier answer stays inside the exercise', async ({ page, course }) => {
  await course('practice_continuity_browser_fixture');
  const task = page.locator('#practice article').filter({ has: page.locator('.history .your-answer') }).first();
  const answer = task.locator('.history .your-answer .prose').first();
  await expect(answer).toBeVisible();
  const width = await task.evaluate((node) => node.getBoundingClientRect().width);
  // Stand-ins for a long display formula and a long inline one.
  for (const markup of ['<div class="katex-display"><span style="display:inline-block;width:3000px">x</span></div>', '<span style="display:inline-block;width:3000px">x</span>']) {
    const overflow = await answer.evaluate((node, html) => {
      node.innerHTML = html;
      const box = node.closest('.your-answer')!.getBoundingClientRect();
      const card = node.closest('article')!.getBoundingClientRect();
      return box.right - card.right;
    }, markup);
    expect(overflow).toBeLessThanOrEqual(0);
    expect(await task.evaluate((node) => node.getBoundingClientRect().width)).toBeCloseTo(width, 0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  }
});

test('Shift+Enter starts a new line in an answer and Ctrl+Enter checks it too', async ({ page, course }) => {
  await course('practice_continuity_browser_fixture');
  const task = page.locator('#practice article').nth(2);
  const box = task.getByRole('textbox', { name: 'Exercise answer' });
  await expect(task).toContainText('Enter to send, Shift+Enter for a new line');
  await box.fill('First line');
  await box.press('Shift+Enter');
  await box.pressSequentially('Second line');
  await expect.poll(() => editorText(box)).toBe('First line\nSecond line');
  await expect(task.locator('.submitted-answer')).toHaveCount(0);
  await box.press('Control+Enter');
  await expect(task.locator('.submitted-answer')).toContainText('Second line');
});

test('each part of a multi-part exercise shows on its own line', async ({ page, course }) => {
  await course('practice_continuity_browser_fixture');
  const question = page.locator('#practice article').nth(1).locator('.question');
  await expect(question.locator('li')).toHaveText(['State the rule.', /^Apply it to/]);
  await expect(question.locator('li .katex')).toHaveCount(1);
  // A single newline in the question is a line break.
  await expect(question.locator('p br')).toHaveCount(1);
  await expect(question.locator('p')).toContainText('Use the rule from the lesson.');
});

test('an unsent answer survives looking at another section',async ({ page, course }) => {
  await course('practice_continuity_browser_fixture');
  const box = page.locator('#practice article').first().getByRole('textbox', { name: 'Exercise answer' });
  await box.fill('Half-written reasoning');
  await page.locator('#route').getByRole('button', { name: /Next section/ }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Next section');
  await page.getByRole('button', { name: 'Back to current section' }).click();
  await expect.poll(() => editorText(page.locator('#practice article').first().getByRole('textbox', { name: 'Exercise answer' }))).toBe('Half-written reasoning');
  // It also survives a reload of the tab.
  await page.reload();
  await expect.poll(() => editorText(page.locator('#practice article').first().getByRole('textbox', { name: 'Exercise answer' }))).toBe('Half-written reasoning');
});

test('asking about a solved exercise shows the answer and keeps it solved', async ({ page, course }) => {
  await course('practice_continuity_browser_fixture');
  const task = page.locator('#practice article').nth(3);
  await expect(task).toContainText('Solved independently');
  // A solved exercise folds its answer box away until the learner answers again.
  await expect(task.getByRole('textbox', { name: 'Exercise answer' })).toHaveCount(0);
  await task.getByRole('button', { name: 'Answer again' }).click();
  await task.getByRole('textbox', { name: 'Exercise answer' }).fill('A draft answer');
  await task.getByRole('button', { name: 'Ask about this' }).click();
  await task.getByRole('textbox', { name: 'Question about this exercise' }).fill('What does it mean?');
  await task.getByRole('button', { name: 'Ask', exact: true }).click();
  const asked = task.locator('.history details').last();
  await expect(asked.locator('.your-answer')).toContainText('What does it mean?');
  await expect(asked.locator('.teacher-feedback')).toContainText("Teacher's answer");
  await expect(asked.locator('.teacher-feedback')).toContainText('apply the rule to a new case');
  await expect(task.locator('header .chip')).toHaveText('Solved independently');
  await expect(task).not.toContainText('solved with help');
  await expect(task.getByRole('textbox', { name: 'Question about this exercise' })).toHaveCount(0);
  await expect.poll(() => editorText(task.getByRole('textbox', { name: 'Exercise answer' }))).toBe('A draft answer');
});

test("feedback the learner folded stays folded when they answer again, and the new reply opens", async ({ page, course }) => {
  await course('practice_continuity_browser_fixture');
  const task = page.locator('#practice article').nth(3);
  const replies = task.locator('.history details');
  await expect(replies).toHaveCount(1);
  await expect(replies.first()).toHaveJSProperty('open', true);
  await replies.first().locator('summary').click();
  await expect(replies.first()).toHaveJSProperty('open', false);
  await task.getByRole('button', { name: 'Ask about this' }).click();
  const question = task.getByRole('textbox', { name: 'Question about this exercise' });
  await question.fill('What does it mean? wait for Stop');
  await task.getByRole('button', { name: 'Ask', exact: true }).click();
  await expect(task.getByText('The teacher is responding')).toBeVisible();
  await expect(replies.first()).toHaveJSProperty('open', false);
  await task.getByRole('button', { name: 'Stop' }).click();
  await expect.poll(() => editorText(question)).toBe('What does it mean? wait for Stop');
  await expect(replies.first()).toHaveJSProperty('open', false);
  await question.fill('What does it mean?');
  await task.getByRole('button', { name: 'Ask', exact: true }).click();
  await expect(replies).toHaveCount(2);
  await expect(replies.last().locator('.teacher-feedback')).toContainText("Teacher's answer");
  await expect(replies.first()).toHaveJSProperty('open', false);
  await expect(replies.last()).toHaveJSProperty('open', true);
  // The summary still unfolds a folded reply.
  await replies.first().locator('summary').click();
  await expect(replies.first()).toHaveJSProperty('open', true);
});

test('open exercises stay with their chapter and are listed on its page', async ({ page, course }) => {
  const { errors } = await course('chapter_exercises_browser_fixture');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Second section');
  await page.getByText('Still open in this chapter').click();
  await expect(page.locator('#practice .earlier article')).toContainText('First section exercise');
  await expect(page.getByRole('region', { name: 'Next section' })).toContainText("1 exercise stays open on this chapter's page.");

  await page.getByRole('button', { name: 'Enter next section' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Third section');
  await expect(page.getByText('Still open in this chapter')).toHaveCount(0);

  await page.locator('#route').getByRole('button', { name: /Chapter 1 · Chapter one/ }).click();
  const listed = page.getByRole('region', { name: /Open exercises/ }).locator('article');
  await expect(listed).toHaveCount(2);
  await expect(listed.first()).toContainText('First section exercise');
  await expect(listed.first()).toContainText('First section');
  await expect(listed.last()).toContainText('Second section exercise');
  expect(errors).toEqual([]);
});

test('asking for different exercises replaces only the untouched ones the teacher wrote', async ({ page, course }) => {
  const { errors } = await course('different_exercises_browser_fixture');
  const practice = page.locator('#practice');
  const exercises = practice.locator('article');
  await expect(exercises).toHaveCount(3);

  await practice.getByRole('button', { name: 'Ask for different exercises' }).click();
  await expect(practice).toContainText('replace the 2 written by the teacher that you have not started');
  await practice.getByRole('textbox', { name: 'What should be different' }).fill('Less arithmetic, please');
  await practice.getByRole('button', { name: 'Ask for different exercises' }).click();

  await expect(exercises).toHaveCount(2);
  await expect(exercises.first()).toContainText('Attempted exercise');
  await expect(exercises.last()).toContainText('Fresh exercise with little arithmetic');
  await expect(practice).not.toContainText('First exercise');
  await expect(practice).toContainText('0 of 2 solved');
  expect(errors).toEqual([]);
});

test('another like this adds one exercise right after the one it is like', async ({ page, course }) => {
  const { errors } = await course('different_exercises_browser_fixture');
  const exercises = page.locator('#practice article');
  await setAside(exercises.first(), 'Another like this');
  await expect(exercises).toHaveCount(4);
  await expect(exercises.nth(1)).toContainText('Another one like the first');
  await expect(exercises.nth(2)).toContainText('Second exercise');
  expect(errors).toEqual([]);
});

test('Enter sends an answer or a question, and Stop puts it back in the box to finish', async ({ page, course }) => {
  const { errors } = await course('practice_continuity_browser_fixture');
  const exercise = page.locator('#practice > article').first();
  const answer = exercise.getByRole('textbox', { name: 'Exercise answer' });
  const submitted = exercise.getByRole('region', { name: 'Submitted answer' });
  await answer.click();
  await page.keyboard.type('x = 1');
  await page.keyboard.press('Shift+Enter');
  await page.keyboard.type('so y = 2, wait for Stop');
  // Enter sends an answer too, as in every writing box.
  await page.keyboard.press('Enter');
  await expect(submitted).toContainText('so y = 2');
  await expect(exercise.getByText('The teacher is responding')).toBeVisible();

  // Sent too soon: Stop takes it back with nothing recorded, and the answer is in the box again to finish.
  await exercise.getByRole('button', { name: 'Stop' }).click();
  await expect.poll(() => editorText(answer)).toBe('x = 1\nso y = 2, wait for Stop');
  await expect(answer).toBeFocused();
  await expect(submitted).toHaveCount(0);
  await expect(exercise.locator('.problem')).toHaveCount(0);
  await expect(exercise.locator('.history')).toHaveCount(0);
  await page.reload();
  await expect.poll(() => editorText(page.locator('#practice > article').first().getByRole('textbox', { name: 'Exercise answer' }))).toBe('x = 1\nso y = 2, wait for Stop');
  await expect(page.locator('#practice > article').first().getByRole('region', { name: 'Submitted answer' })).toHaveCount(0);

  // A question about the exercise goes back to the question box.
  const again = page.locator('#practice > article').first();
  await again.getByRole('button', { name: 'Ask about this' }).first().click();
  const question = again.getByRole('textbox', { name: 'Question about this exercise' });
  await question.click();
  await page.keyboard.type('What does it ask? wait for Stop');
  await page.keyboard.press('Enter');
  await again.getByRole('button', { name: 'Stop' }).click();
  await expect.poll(() => editorText(question)).toBe('What does it ask? wait for Stop');
  await expect(again.getByRole('region', { name: 'Your question' })).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('bringing the last exercise into view scrolls only the reading column, never the window', async ({ page, course }) => {
  await course('practice_continuity_browser_fixture');
  const exercise = page.locator('#practice article').last();
  await expect(exercise).toBeAttached();
  // Folding sections clip their content only while they open; what reaches past the window shows once they have.
  await expect.poll(() => page.evaluate(() => document.getAnimations().length)).toBe(0);
  await page.locator('#stage').evaluate((stage) => stage.scrollTo({ top: 0, behavior: 'instant' }));
  // As the app brings an exercise or a thread into view: centred, which the column alone cannot do at its end.
  await exercise.evaluate((node) => node.scrollIntoView({ block: 'center', behavior: 'instant' }));
  await expect(exercise).toBeInViewport();
  expect(await page.evaluate(() => document.scrollingElement!.scrollTop)).toBe(0);
  await expect(page.locator('header').first()).toBeInViewport({ ratio: 1 });
});
