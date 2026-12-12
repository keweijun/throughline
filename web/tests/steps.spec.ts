import { test, expect } from './fixture';

test('a lesson is taught in steps: continue, an added step, pause and regenerate, then practice', async ({ page, course }) => {
  const { errors } = await course('steps_browser_fixture');
  await page.getByRole('button', { name: 'Start lesson' }).click();

  const first = page.getByRole('region', { name: 'Step 1 of 4' });
  await expect(first).toContainText('Each path carries a complex amplitude.');
  await expect(first).not.toContainText('lesson-step');
  await expect(first.locator('.meta')).toContainText('Path amplitudes');
  const next = first.getByRole('group', { name: 'Next step' });
  await expect(next.locator('li').first()).toContainText('Complex numbers refresher');
  await expect(next.locator('li').first()).toContainText('Added step');
  await expect(page.getByRole('button', { name: 'Teach again' }), 'Continue is the way on while steps remain').toHaveCount(0);
  await expect(page.locator('#practice article')).toHaveCount(0);

  await next.getByRole('button', { name: 'Continue' }).click();
  const second = page.getByRole('region', { name: 'Step 2 of 4' });
  await expect(second).toContainText('A step that is still being written');
  await expect(second.locator('.meta')).toContainText('Added step');
  await expect(first.getByRole('group', { name: 'Next step' })).toHaveCount(0);
  await second.getByRole('button', { name: 'Pause' }).click();
  await second.getByRole('button', { name: 'Regenerate step' }).click();
  // Step 2 merged the last two planned steps into one, so the lesson now has three.
  const revised = page.getByRole('region', { name: 'Step 2 of 3' });
  await expect(revised).toContainText('Recall that');
  await expect(revised.locator('.katex').first()).toBeVisible();
  await expect(revised.getByText('Earlier unfinished attempts'), 'the paused attempt is kept').toBeVisible();

  const third = page.getByRole('region', { name: 'Step 3 of 3' });
  await revised.getByRole('group', { name: 'Next step' }).getByRole('button', { name: 'Continue' }).click();
  await expect(third).toContainText('then square');
  await expect(third.getByRole('group', { name: 'Next step' })).toHaveCount(0);
  await expect(page.locator('#practice article').first(), 'the last step leads to grouped practice').toContainText('Find');
  await expect(page.getByRole('button', { name: 'Teach again…' })).toBeVisible();
  // Over a taught section the request waits behind Teach again…: another pass by default, or a New lesson that
  // replaces this one (ADR 0023).
  await page.getByRole('button', { name: 'Teach again…' }).click();
  const kinds = page.getByRole('radiogroup', { name: 'What to ask for' });
  await expect(kinds.getByRole('radio', { name: 'Another pass' })).toBeChecked();
  await kinds.getByText('New lesson').click();
  await expect(page.getByRole('button', { name: 'Start new lesson' })).toBeVisible();
  await kinds.getByText('Another pass').click();

  await page.reload();
  await expect(page.getByRole('region', { name: 'Step 3 of 3' })).toContainText('then square');
  expect(errors).toEqual([]);
});

test('a lesson saved before steps still displays as one reply', async ({ page, course }) => {
  const { errors } = await course('steps_browser_fixture');
  await page.locator('#route').getByRole('button', { name: /Classical waves/ }).click();
  const lesson = page.getByRole('region', { name: 'Lesson' });
  await expect(lesson).toContainText('A long lesson saved as one reply.');
  await expect(lesson.locator('.step-position')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('a step\'s check question: instant feedback, a repair after a miss, and continuing without answering', async ({ page, course }) => {
  const { errors } = await course('steps_browser_fixture');
  await page.getByRole('button', { name: 'Start lesson' }).click();
  const first = page.getByRole('region', { name: 'Step 1 of 4' });
  const check = first.getByRole('group', { name: 'Check question' });
  await expect(check).toContainText('What does a path carry?');
  await check.getByRole('button', { name: 'A probability' }).click();
  const feedback = check.getByRole('status');
  await expect(feedback).toContainText('Not quite.');
  await expect(feedback).toContainText('Probabilities come only after the amplitudes are added.');
  await expect(feedback).toContainText('Each path contributes an amplitude, not a probability.');
  await expect(feedback).toContainText('The next step starts by going over this.');
  await expect(check.getByRole('button', { name: 'A complex amplitude' })).toBeDisabled();
  await expect(page.locator('section.lesson'), 'feedback needs no model turn').toHaveCount(1);

  await first.getByRole('group', { name: 'Next step' }).getByRole('button', { name: 'Continue' }).click();
  const second = page.getByRole('region', { name: 'Step 2 of 4' });
  await second.getByRole('button', { name: 'Pause' }).click();
  await second.getByRole('button', { name: 'Regenerate step' }).click();
  const revised = page.getByRole('region', { name: 'Step 2 of 3' });
  await expect(revised, 'the step after a miss opens with a repair').toContainText('First, a quick fix');
  await expect(page.getByRole('region', { name: 'Step 1 of 3' }).getByRole('group', { name: 'Check question' }), 'an answered check stays with its step').toContainText('Not quite.');

  // Continue without answering: the check closes unanswered.
  await expect(revised.getByRole('group', { name: 'Check question' })).toBeVisible();
  await revised.getByRole('group', { name: 'Next step' }).getByRole('button', { name: 'Continue' }).click();
  const third = page.getByRole('region', { name: 'Step 3 of 3' });
  await expect(third).toContainText('then square');
  await expect(third, 'no repair without a missed check').not.toContainText('quick fix');
  await expect(revised.getByRole('group', { name: 'Check question' })).toHaveCount(0);

  const last = third.getByRole('group', { name: 'Check question' });
  await last.getByRole('button', { name: 'The amplitudes' }).click();
  await expect(last.getByRole('status')).toContainText('Correct.');
  await expect(last.getByRole('status')).not.toContainText('next step');
  await page.reload();
  await expect(page.getByRole('region', { name: 'Step 3 of 3' }).getByRole('group', { name: 'Check question' }).getByRole('status')).toContainText('Correct.');
  expect(errors).toEqual([]);
});

test('a right answer to a check moves on to the next step by itself', async ({ page, course }) => {
  const { errors } = await course('steps_browser_fixture');
  await page.getByRole('button', { name: 'Start lesson' }).click();
  const first = page.getByRole('region', { name: 'Step 1 of 4' });
  const check = first.getByRole('group', { name: 'Check question' });
  await check.getByRole('button', { name: 'A complex amplitude' }).click();
  await expect(check.getByRole('status')).toContainText('Correct.');
  await expect(page.getByRole('region', { name: /Step 2 of/ }), 'no Continue needed after a right answer').toHaveCount(1);
  await expect(check.getByRole('status'), 'the explanation stays with its step').toContainText('Correct.');
  expect(errors).toEqual([]);
});

test('Continue shows the next step at once: it was written while the learner read the current one', async ({ page, course }) => {
  const { errors } = await course('prepared_steps_browser_fixture');
  await page.getByRole('button', { name: 'Start lesson' }).click();
  const first = page.getByRole('region', { name: 'Step 1 of 2' });
  await expect(first).toContainText('Each path carries a complex amplitude.');
  // The teacher takes 3 s over step 2; the learner reads step 1 for longer, and the step being written stays hidden.
  await page.waitForTimeout(3500);
  await expect(page.locator('section.lesson')).toHaveCount(1);
  await expect(page.getByText('Written while you read')).toHaveCount(0);

  await first.getByRole('group', { name: 'Next step' }).getByRole('button', { name: 'Continue' }).click();
  const second = page.getByRole('region', { name: 'Step 2 of 2' });
  await expect(second, 'shown complete, without waiting for the teacher').toContainText('Written while you read', { timeout: 1000 });
  await expect(second.getByRole('button', { name: 'Pause' })).toHaveCount(0);
  await expect(page.locator('#practice article').first(), 'the revealed last step leads to grouped practice').toContainText('Find');
  expect(errors).toEqual([]);
});

test('a lesson left with steps to go is read-only from elsewhere and goes on once the learner is back in its section', async ({ page, course }) => {
  const { errors } = await course('steps_browser_fixture');
  await page.getByRole('button', { name: 'Start lesson' }).click();
  const first = page.getByRole('region', { name: 'Step 1 of 4' });
  await expect(first.getByRole('group', { name: 'Next step' })).toBeVisible();

  const rail = page.locator('#route');
  await rail.getByRole('button', { name: /Quantum states/ }).click();
  const moved = page.waitForResponse('**/api/sections/enter');
  await page.getByRole('button', { name: 'Study from here' }).click();
  await moved;
  await expect(page.getByText("You're previewing this section")).toHaveCount(0);

  await rail.getByRole('button', { name: /Wave superposition/ }).click();
  await expect(page.getByText("You're previewing this section")).toBeVisible();
  await expect(first).toContainText('Each path carries a complex amplitude.');
  await expect(first.getByRole('button', { name: 'Continue' }), 'Continue goes on only in the current section').toHaveCount(0);
  await page.getByRole('button', { name: 'Study from here' }).click();
  await expect(page.getByText("You're previewing this section")).toHaveCount(0);
  await first.getByRole('group', { name: 'Next step' }).getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByRole('region', { name: 'Step 2 of 4' })).toContainText('A step that is still being written');
  expect(errors).toEqual([]);
});

test('moving while a step is being written says it stops the step, and moves only once confirmed', async ({ page, course }) => {
  const { errors } = await course('steps_browser_fixture');
  page.on('dialog', () => errors.push('native dialog'));
  await page.getByRole('button', { name: 'Start lesson' }).click();
  const first = page.getByRole('region', { name: 'Step 1 of 4' });
  await first.getByRole('group', { name: 'Next step' }).getByRole('button', { name: 'Continue' }).click();
  const second = page.getByRole('region', { name: 'Step 2 of 4' });
  await expect(second).toContainText('A step that is still being written');

  const rail = page.locator('#route');
  await rail.getByRole('button', { name: /Quantum states/ }).click();
  await page.getByRole('button', { name: 'Study from here' }).click();
  const confirmation = page.getByRole('group', { name: /A lesson in Wave superposition is still being written/ });
  await expect(confirmation).toContainText('Moving on stops it');
  await confirmation.getByRole('button', { name: 'Cancel' }).click();
  await expect(confirmation).toHaveCount(0);
  await expect(page.getByText("You're previewing this section"), 'nothing moved').toBeVisible();

  await page.getByRole('button', { name: 'Study from here' }).click();
  const moved = page.waitForResponse('**/api/sections/enter');
  await confirmation.getByRole('button', { name: 'Study from here' }).click();
  await moved;
  await expect(page.getByText("You're previewing this section")).toHaveCount(0);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Quantum states');

  // Back in its section, the stopped step can be regenerated.
  await rail.getByRole('button', { name: /Wave superposition/ }).click();
  await page.getByRole('button', { name: 'Study from here' }).click();
  await expect(page.getByText("You're previewing this section")).toHaveCount(0);
  await expect(second.getByRole('button', { name: 'Regenerate step' })).toBeVisible();
  expect(errors).toEqual([]);
});

test('an earlier section can be studied again, and its earlier lesson stays', async ({ page, course }) => {
  const { errors } = await course('steps_browser_fixture');
  await page.locator('#route').getByRole('button', { name: /Classical waves/ }).click();
  await expect(page.getByText('A long lesson saved as one reply.')).toBeVisible();
  await page.getByRole('button', { name: 'Study from here' }).click();
  await expect(page.getByText("You're previewing this section")).toHaveCount(0);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Classical waves');
  await expect(page.getByText('A long lesson saved as one reply.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Teach again…' })).toBeVisible();
  // A New lesson teaches it again in steps; the lesson saved as one reply folds above it (ADR 0023).
  await page.getByRole('button', { name: 'Teach again…' }).click();
  await page.getByRole('radiogroup', { name: 'What to ask for' }).getByText('New lesson').click();
  await page.getByRole('button', { name: 'Start new lesson' }).click();
  await expect(page.getByRole('region', { name: 'Step 1 of 4' })).toContainText('Each path carries a complex amplitude.');
  await expect(page.locator('details.replaced summary')).toContainText('Earlier lesson');
  await expect(page.getByText('A long lesson saved as one reply.'), 'the old lesson rests folded').toBeHidden();
  expect(errors).toEqual([]);
});

test('a new lesson restarts an unfinished one, which stays folded to read', async ({ page, course }) => {
  const { errors } = await course('steps_browser_fixture');
  await page.getByRole('button', { name: 'Start lesson' }).click();
  const first = page.getByRole('region', { name: 'Step 1 of 4' });
  await expect(first).toContainText('Each path carries a complex amplitude.');
  await expect(page.getByRole('button', { name: 'Teach again' })).toHaveCount(0);

  await page.getByRole('button', { name: 'Start a new lesson instead' }).click();
  await expect(page.getByText("The steps you have read stay above, folded; the rest of this lesson's plan is dropped.")).toBeVisible();
  await page.getByRole('button', { name: 'Start new lesson' }).click();

  const earlier = page.locator('details.replaced');
  await expect(earlier.locator('summary')).toContainText('Earlier lesson');
  await expect(earlier.locator('summary')).toContainText('Replaced');
  await expect(page.getByRole('region', { name: 'Step 1 of 4' }), 'the replaced lesson rests folded').toHaveCount(1);
  const current = page.locator('.lessons > section').getByRole('group', { name: 'Next step' });
  await expect(current, 'only the new lesson goes on').toHaveCount(1);
  await earlier.locator('summary').click();
  const replaced = earlier.getByRole('region', { name: 'Step 1 of 4' });
  await expect(replaced).toContainText('Each path carries a complex amplitude.');
  await expect(replaced.getByRole('group', { name: 'Next step' })).toHaveCount(0);
  await expect(replaced.getByRole('button', { name: 'Regenerate step' })).toHaveCount(0);
  await expect(replaced.getByRole('group', { name: 'Check question' }), 'an unanswered check of a replaced lesson is closed').toHaveCount(0);

  await page.reload();
  await expect(page.locator('details.replaced')).toHaveCount(1);
  expect(errors).toEqual([]);
});
