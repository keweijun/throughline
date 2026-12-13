import { test, expect, dragSelect, editorText } from './fixture';
import type { Page } from '@playwright/test';

/** Test me from Review's home, which it opens on, sent empty, so the teacher picks what to ask. */
async function drillMe(page: Page) {
  await expect(page.getByRole('heading', { name: 'What shall we go over?' })).toBeVisible();
  await page.getByRole('radiogroup', { name: 'How to go over it' }).getByRole('radio', { name: 'Test me' }).click();
  await page.getByRole('button', { name: 'Start', exact: true }).click();
}

test('test me asks recall and apply questions across sections, goes on as long as wanted, and is kept to reopen', async ({ page, course }) => {
  const { errors } = await course('review_browser_fixture');
  const open = page.getByRole('button', { name: /^Review/ });
  await expect(open.locator('.count'), 'nothing comes due').toHaveCount(0);
  await open.click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Review');
  await drillMe(page);

  const session = page.getByRole('region', { name: 'Drill session' });
  await expect(session).toContainText('Two quick ones.');
  await expect(session).not.toContainText('drill-questions');
  const recall = session.getByRole('group', { name: /Question 1/ });
  await expect(recall).toContainText('multiplied by');
  await expect(recall).toContainText('tests What a state represents');
  await recall.getByRole('button', { name: 'No', exact: true }).click();
  await expect(recall).toContainText('Correct.');

  const written = session.getByRole('article', { name: 'Question 2' });
  await expect(written).toContainText('tests What a state represents, Superposition');
  await expect(written.getByRole('button', { name: 'Skip', exact: true }), 'a drill question is not skipped').toHaveCount(0);
  await written.getByRole('textbox', { name: 'Exercise answer' }).fill('Divide by the square root of two: each probability is 1/2.');
  await written.getByRole('button', { name: 'Check answer' }).click();
  await expect(written).toContainText('Remembered on your own');

  // No count and no Done: More questions goes on, and the session stays to reopen.
  await expect(session.getByRole('button', { name: /^Done/ })).toHaveCount(0);
  await session.getByRole('button', { name: 'More questions' }).click();
  await expect(session).toContainText('Two more.');
  await expect(session.getByRole('group', { name: /Question 3/ })).toContainText('Same probabilities?');
  await expect(page.locator('.view-head')).toContainText('4 questions');
  // Listed beside the page while it is open, and still there to reopen after reading something else.
  const earlier = page.getByRole('region', { name: 'Sessions' });
  await expect(earlier.getByRole('button', { name: /Drill · Everything studied/ })).toHaveAttribute('aria-current', 'page');
  await page.getByRole('button', { name: 'Key points', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Drill session' })).toHaveCount(0);
  await earlier.getByRole('button', { name: /Everything studied/ }).click();
  await expect(page.getByRole('region', { name: 'Drill session' }).getByRole('article', { name: 'Question 2' })).toContainText('Remembered on your own');
  // Review's home lists it too, with how many questions it has.
  await page.getByRole('button', { name: 'Review home' }).click();
  await expect(page.getByRole('region', { name: 'Sessions' }).getByRole('button', { name: /Drill · Everything studied/ })).toContainText('4 questions');

  // Drill questions are not a section's exercises.
  await page.locator('#open-study').click();
  await page.locator('#route').getByRole('button', { name: /What a state represents/ }).click();
  await expect(page.locator('#practice')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('a wrong answer offers Revisit and goes into the mistakes book', async ({ page, course }) => {
  const { errors } = await course('review_browser_fixture');
  await page.getByRole('button', { name: /^Review/ }).click();
  await drillMe(page);
  const recall = page.getByRole('group', { name: /Question 1/ });
  await recall.getByRole('button', { name: 'Yes, they all flip sign' }).click();
  await expect(recall).toContainText('Not quite.');
  await recall.getByRole('button', { name: 'Revisit' }).click();
  const panel = page.locator('#auxiliary');
  await expect(panel).toContainText('multiplied by');
  expect(await editorText(panel.getByRole('textbox').last())).toContain('I missed this in review');

  await page.getByRole('button', { name: 'Mistakes', exact: true }).click();
  const entry = page.getByRole('region', { name: 'Mistakes' }).getByRole('listitem').first();
  await expect(entry).toContainText('Review question');
  await expect(entry).toContainText('Yes, they all flip sign');
  expect(errors).toEqual([]);
});

test('a passage in a recall question or its explanation can be asked about, with the question', async ({ page, course }) => {
  const { errors } = await course('review_browser_fixture');
  await page.getByRole('button', { name: /^Review/ }).click();
  await drillMe(page);
  const recall = page.getByRole('group', { name: /Question 1/ });
  await recall.getByRole('button', { name: 'Yes, they all flip sign' }).click();
  await expect(recall).toContainText('Not quite.');
  const explanation = recall.locator('.feedback .prose').first();
  expect((await dragSelect(page, explanation)).trim().length).toBeGreaterThan(3);
  await expect(page.getByRole('button', { name: 'Highlight' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Ask about this passage' }).click();
  await page.getByRole('textbox', { name: 'Side question' }).fill('Why not?');
  const sent = page.waitForRequest((r) => r.url().endsWith('/api/questions') && r.method() === 'POST');
  await page.locator('#branch-panel').getByRole('button', { name: 'Ask', exact: true }).click();
  expect((await sent).postDataJSON().selected_task_id).toBeTruthy();
  expect(errors).toEqual([]);
});

test('saying what to drill starts a session with it, and the teacher answers in its reply', async ({ page, course }) => {
  const { errors } = await course('review_browser_fixture');
  await page.getByRole('button', { name: /^Review/ }).click();
  await page.getByRole('radio', { name: 'Test me' }).click();
  await page.getByRole('textbox', { name: 'What to review' }).fill('Phases, and measurement');
  await page.getByRole('button', { name: 'Start', exact: true }).click();
  const session = page.getByRole('region', { name: 'Drill session' });
  await expect(session.locator('.said')).toHaveText('Phases, and measurement');
  await expect(session).toContainText('Measurement is not studied yet');
  await expect(session.getByRole('group', { name: /Question 1/ })).toBeVisible();
  expect(errors).toEqual([]);
});

test('a warm-up is a short drill on what the section builds on, offered once', async ({ page, course }) => {
  const { errors } = await course('review_browser_fixture');
  const offer = page.getByRole('complementary', { name: 'Warm-up' });
  await expect(offer).toContainText('builds on What a state represents');
  await offer.getByRole('button', { name: 'Warm up on what this builds on' }).click();
  const warm = page.getByRole('complementary', { name: 'Warm-up' }).getByRole('region', { name: 'Drill session' });
  await expect(warm).toContainText('A quick warm-up.');
  await expect(warm.getByRole('group', { name: /Question 1/ })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Start lesson' }), 'never in the way of the lesson').toBeVisible();
  await expect(page.getByRole('button', { name: 'Warm up on what this builds on' }), 'offered once').toHaveCount(0);
  expect(errors).toEqual([]);
});

test('the chapter page drills the chapter in the Review place, starting from an earlier exercise', async ({ page, course }) => {
  const { base, errors } = await course('review_browser_fixture');
  await page.getByRole('complementary', { name: 'Warm-up' }).getByRole('button', { name: 'No thanks' }).click();
  await page.getByRole('button', { name: 'Start lesson' }).click();
  await expect(page.locator('#practice article')).toHaveCount(1);
  await page.getByRole('button', { name: 'End of chapter: key points and drill →' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('States');
  await expect(page.getByRole('button', { name: 'Take the chapter quiz' }), 'the quiz became a drill').toHaveCount(0);
  await page.getByRole('button', { name: 'Start a drill' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Review');
  await expect(page.getByRole('heading', { name: 'Chapter drill · States' })).toBeVisible();
  const session = page.getByRole('region', { name: 'Drill session' });
  await expect(session.getByRole('article', { name: 'Question 1' })).toContainText('Asked again from Superposition');
  const state = await (await page.request.get(base + '/api/state')).json();
  expect(state.position.concept_id, 'a drill never moves the learner').toBe('superposition');
  expect(state.drills[0].kind).toBe('chapter');
  expect(errors).toEqual([]);
});

test('before anything is studied the review page says so', async ({ page, course }) => {
  const { errors } = await course('chapters_browser_fixture');
  await page.getByRole('button', { name: /^Review/ }).click();
  await expect(page.getByRole('heading', { name: 'Nothing to review yet' })).toBeVisible();
  await expect(page.getByText('Once you have studied a section')).toBeVisible();
  expect(errors).toEqual([]);
});

test('Review opens on its home, which follows the scope it covers and remembers it, and a key point drills itself', async ({ page, course }) => {
  const { base, errors } = await course('review_browser_fixture');
  await page.getByRole('button', { name: /^Review/ }).click();
  await expect(page.getByRole('heading', { name: 'What shall we go over?' })).toBeVisible();
  const home = page.locator('.home');
  const keyPoints = home.getByRole('button', { name: /^Key points/ });
  await expect(keyPoints, 'the way in shows a glimpse of what it opens').toContainText('changes no probability');
  const covering = page.getByRole('button', { name: /^Covering/ });
  await expect(covering).toContainText('Everything studied');

  // The picker opens under the button, at its left edge in the box, and stays there while it pops in.
  const offsets = await page.evaluate(async () => {
    const button = document.querySelector<HTMLElement>('.home .composer .pick')!;
    button.click();
    const seen: number[] = [];
    for (let frame = 0; frame < 30; frame++) {
      await new Promise(requestAnimationFrame);
      const picker = document.querySelector('.home .composer .picker');
      if (picker) seen.push(Math.abs(picker.getBoundingClientRect().left - button.getBoundingClientRect().left));
    }
    button.click();
    return seen;
  });
  expect(offsets.length).toBeGreaterThan(0);
  expect(offsets.at(-1)).toBeLessThan(2);
  expect(Math.max(...offsets), 'only the pop\'s slight scale moves it').toBeLessThan(8);

  // Narrowed to a section without key points, and still narrowed after a reload.
  await covering.click();
  await page.getByRole('checkbox', { name: 'Superposition' }).check();
  await page.keyboard.press('Escape');
  await expect(covering).toContainText('Superposition');
  await expect(keyPoints).toContainText('Once you finish a lesson');
  await page.reload();
  if (!(await covering.isVisible())) await page.getByRole('button', { name: /^Review/ }).click();
  await expect(covering).toContainText('Superposition');
  await covering.click();
  await page.getByRole('radio', { name: 'Everything studied' }).check();
  await page.keyboard.press('Escape');
  await expect(keyPoints).toContainText('changes no probability');

  // The key points take the page, with the column beside them to move about and back home.
  await keyPoints.click();
  await expect(page.getByRole('navigation', { name: 'Ways to review' }).getByRole('button', { name: 'Key points', exact: true })).toHaveAttribute('aria-current', 'page');
  await expect(page.locator('.main')).toContainText('changes no probability');

  // A point starts a session on itself, in its section.
  await page.getByRole('button', { name: 'Test me on this' }).click();
  await expect(page.getByRole('region', { name: 'Drill session' }).locator('.said')).toContainText('Test me on this key point');
  const state = await (await page.request.get(base + '/api/state')).json();
  expect([state.drills[0].kind, state.drills[0].scope]).toEqual(['drill', { concept_ids: ['state'] }]);
  expect(errors).toEqual([]);
});

test('a reply offers Studio what a drill cannot do, asks once without full access, and says when Studio cannot run here', async ({ page, course }) => {
  // No real Codex in a test: Studio answers that it cannot run here.
  await page.route(/\/api\/studio(\?|$)/, (route) =>
    route.fulfill({ json: { available: false, error: 'Codex cannot run Studio here.', access: { full_access: false, saved: true, sandbox_missing: false, setting_up: false, setup_error: null }, choice: { model: '', effort: '' }, threads: [] } }),
  );
  await page.route(/\/api\/studio\/access/, (route) => route.fulfill({ json: { full_access: false, saved: true, sandbox_missing: false, setting_up: false, setup_error: null } }));
  const { errors } = await course('review_browser_fixture');
  await page.getByRole('button', { name: /^Review/ }).click();
  await drillMe(page);
  const session = page.getByRole('region', { name: 'Drill session' });
  await expect(session.getByRole('group', { name: /Question 1/ })).toBeVisible();
  await session.getByRole('textbox', { name: 'Message to the teacher' }).fill('Can you make me a cheat sheet?');
  await session.getByRole('button', { name: 'Send' }).click();
  const offer = session.getByRole('group', { name: 'Studio: A cheat sheet for States' });
  await expect(offer).toBeVisible();
  await expect(session).not.toContainText('studio-request');
  await offer.getByRole('button', { name: 'Do this in Studio' }).click();
  await offer.getByRole('button', { name: 'Go ahead' }).click();
  // This test course runs no Studio: the request is copied for a Codex chat instead, said beside it.
  await expect(offer).toContainText('Codex cannot run Studio here. The request is copied');
  expect(errors).toEqual([]);
});

test('going over it is the default: the teacher walks through what is covered, a section at a time, with no questions', async ({ page, course }) => {
  const { errors } = await course('review_browser_fixture');
  await page.getByRole('button', { name: /^Review/ }).click();
  // One request in the box: a point in words, the chapters under Covering, and whether to go over it or be tested.
  const box = page.locator('.home .composer');
  await expect(box.getByRole('button', { name: /^Covering/ })).toContainText('Everything studied');
  const ways = box.getByRole('radiogroup', { name: 'How to go over it' });
  await expect(ways.getByRole('radio')).toHaveText(['Go over it', 'Test me']);
  await expect(ways.getByRole('radio', { name: 'Go over it' })).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByRole('list', { name: 'With Studio' }).getByRole('button')).toHaveText(['a mock exam', 'a formula sheet']);
  await box.getByRole('button', { name: 'Start', exact: true }).click();

  const session = page.getByRole('region', { name: 'Drill session' });
  await expect(session).toContainText('A state is a unit vector');
  await expect(session.getByRole('group', { name: /Question/ })).toHaveCount(0);
  await session.getByRole('button', { name: 'Go on' }).click();
  await expect(session).toContainText('normalize the sum');
  await expect(page.getByRole('region', { name: 'Sessions' })).toContainText('Walkthrough · Everything studied');
  expect(errors).toEqual([]);
});

test('what Studio made for a hand-off opens from its card: a mock exam to answer, and a sheet to read and print', async ({ page, course }) => {
  // No real Codex: Studio reports nothing running, so the hand-off reads as done.
  await page.route(/\/api\/studio\/activity/, (route) => route.fulfill({ json: { running: [], waiting: [] } }));
  const { base, errors } = await course('studio_review_browser_fixture');
  await page.getByRole('button', { name: /^Review/ }).click();
  await page.getByRole('region', { name: 'Sessions' }).getByRole('button', { name: /Everything studied/ }).click();
  const card = page.getByRole('group', { name: 'Studio: A mock exam on States' });
  await expect(card).toContainText('Done: Mock exam: States');
  await card.getByRole('button', { name: 'Open it' }).click();

  await expect(page.getByRole('heading', { name: 'Mock exam: States' })).toBeVisible();
  const session = page.getByRole('region', { name: 'Drill session' });
  await expect(session).toContainText('An exam paper Studio wrote · 8 marks in all');
  await expect(session).toContainText('Two questions; about twenty minutes.');
  await expect(session.getByRole('article', { name: 'Question 1' })).toContainText('6 marks');
  await expect(session.getByRole('group', { name: /Question 2 · 2 marks/ })).toBeVisible();

  // The sheet is listed to read in Review, and the chapter page links to it.
  const listed = page.getByRole('navigation', { name: 'Ways to review' }).getByRole('button', { name: 'Formula sheet: States' });
  await listed.click();
  const sheet = page.getByRole('article', { name: 'Formula sheet: States' });
  await expect(sheet).toContainText('Probabilities');
  await expect(sheet).toContainText('States ·');
  await page.locator('#open-study').click();
  await page.locator('#route').getByRole('button', { name: /Chapter 1 · States|^States/ }).first().click();
  await page.getByRole('button', { name: 'Formula sheet: States' }).click();
  await expect(listed).toHaveAttribute('aria-current', 'page');
  await sheet.getByRole('button', { name: 'Remove' }).click();
  await sheet.getByRole('group').getByRole('button', { name: 'Remove' }).click();
  await expect(listed).toHaveCount(0);
  const state = await (await page.request.get(base + '/api/state')).json();
  expect(state.sheets).toEqual([]);
  expect(errors).toEqual([]);
});

test('in a long course the scope picker folds its chapters, finds a section by name, and the button stays short', async ({ page, course }) => {
  const { errors } = await course('long_course_browser_fixture');
  await page.getByRole('button', { name: /^Review/ }).click();
  const covering = page.getByRole('button', { name: /^Covering/ });
  await covering.click();
  const picker = page.getByRole('group', { name: 'What to review' });
  await expect(picker.getByRole('checkbox', { name: 'Complex numbers', exact: true })).toBeVisible();
  await expect(picker.getByRole('checkbox', { name: 'Complex numbers 3' }), 'chapters start folded').toHaveCount(0);

  await picker.getByRole('button', { name: 'Sections of Complex numbers' }).click();
  await picker.getByRole('checkbox', { name: 'Complex numbers 3' }).check();
  await picker.getByRole('checkbox', { name: 'Complex numbers 5' }).check();
  await expect(picker.getByRole('button', { name: 'Sections of Complex numbers' })).toContainText('2 of 9');
  await picker.getByRole('checkbox', { name: 'Vectors', exact: true }).check();
  // Two names, in the course's order, and the rest counted.
  await expect(covering).toContainText('Vectors, Complex numbers 3 and 1 more');

  await picker.getByRole('searchbox', { name: 'Find a chapter or section' }).fill('matrices 2');
  await expect(picker.locator('label')).toHaveText(['Everything studied', 'Matrices', 'Matrices 2']);
  // The picker sits in Review's box: Enter in its search starts nothing.
  await picker.getByRole('searchbox', { name: 'Find a chapter or section' }).press('Enter');
  await expect(picker).toBeVisible();
  await expect(page.getByRole('region', { name: 'Drill session' })).toHaveCount(0);
  expect(errors).toEqual([]);
});
