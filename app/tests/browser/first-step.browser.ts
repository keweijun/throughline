import { test, expect } from './fixture';
import type { Page } from '@playwright/test';

/** The hidden first step's status, as the course stores it. */
async function ahead(page: Page) {
  return page.evaluate(async () => {
    const session = await (await fetch('/api/session')).json();
    const live = await (await fetch(`/api/courses/${session.courses[0].key}/live`)).json();
    const { columns, rows } = live.tables.turns;
    return rows.filter((r: unknown[]) => r[columns.indexOf('channel')] === 'prepared_step').map((r: unknown[]) => r[columns.indexOf('status')]);
  });
}

/** How many lesson steps have a check question, as the course stores them. */
async function checks(page: Page) {
  return page.evaluate(async () => {
    const session = await (await fetch('/api/session')).json();
    const live = await (await fetch(`/api/courses/${session.courses[0].key}/live`)).json();
    const { columns, rows } = live.tables.lesson_steps;
    return rows.filter((r: unknown[]) => r[columns.indexOf('has_check')]).length;
  });
}

test('a new course has its first step ready when the learner starts', async ({ page, course }) => {
  const { errors } = await course('first_step_browser_fixture');
  const start = page.getByRole('button', { name: 'Start lesson' });
  await expect(start).toBeVisible();
  await expect.poll(() => ahead(page), { timeout: 10_000 }).toEqual(['completed']);
  // Nothing of it shows before Start: the section reads as not started.
  await expect(start).toBeVisible();
  await expect(page.locator('[data-section-id="wave"]')).toHaveAttribute('data-has-lesson', '0');
  await expect(page.locator('[data-turn-id]')).toHaveCount(0);
  await start.click();
  const step = page.getByRole('region', { name: 'Step 1 of 2' });
  await expect(step).toContainText('Written to the end.', { timeout: 1500 });
  await expect(page.locator('[data-turn-id]')).toHaveCount(1);
  await step.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByRole('region', { name: 'Step 2 of 2' })).toContainText('Add the amplitudes.');
  expect(errors).toEqual([]);
});

test('starting early shows what is written so far, and the rest streams in', async ({ page, course }) => {
  const { errors } = await course('first_step_browser_fixture');
  await expect.poll(() => ahead(page)).toEqual(['running']);
  await page.getByRole('button', { name: 'Start lesson' }).click();
  const lesson = page.locator('[data-turn-id]');
  await expect(lesson).toContainText('Each path carries a complex amplitude.', { timeout: 1500 });
  await expect(lesson).toHaveAttribute('data-streaming', '');
  await expect(lesson).toHaveCount(1);
  await expect(page.getByRole('region', { name: 'Step 1 of 2' })).toContainText('Written to the end.');
  await expect(lesson).toHaveCount(1);
  expect(errors).toEqual([]);
});

test('a focus of the learner’s own gets its own lesson', async ({ page, course }) => {
  await course('first_step_browser_fixture');
  await expect.poll(() => ahead(page), { timeout: 10_000 }).toEqual(['completed']);
  await page.getByRole('button', { name: 'Choose a focus' }).click();
  await page.locator('#lesson-prompt').click();
  await page.keyboard.type('Only the phase');
  await page.getByRole('button', { name: 'Start lesson' }).click();
  await expect(page.locator('[data-turn-id]').first()).toContainText('A lesson on the phase.');
  await expect(page.getByText('Each path carries a complex amplitude.')).toHaveCount(0);
  await expect(page.getByText('Earlier lesson')).toHaveCount(0);
});

test('starting before the section has loaded still shows what is written so far', async ({ page, course }) => {
  // The section's texts, read before Start, arrive after it: they do not hold the step, which was hidden then.
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  let first = true;
  await page.route('**/api/courses/*/sections/wave', async (route) => {
    const response = await route.fetch();
    if (first) {
      first = false;
      await held;
    }
    await route.fulfill({ response });
  });
  await course('first_step_browser_fixture');
  await expect.poll(() => ahead(page)).toEqual(['running']);
  await page.getByRole('button', { name: 'Start lesson' }).click();
  const lesson = page.locator('[data-turn-id]');
  await expect(lesson).toHaveAttribute('data-turn-id', /^step:/);
  release();
  await expect(lesson).toContainText('Each path carries a complex amplitude.', { timeout: 1000 });
  await expect(lesson).toHaveAttribute('data-streaming', '');
});

test('a check question stored while the section loads is shown', async ({ page, course }) => {
  // The section's texts, read before the step ended, arrive after it: its check is not in them.
  await course('first_step_browser_fixture');
  await expect.poll(() => ahead(page), { timeout: 10_000 }).toEqual(['completed']);
  await page.getByRole('button', { name: 'Start lesson' }).click();
  await page.getByRole('region', { name: 'Step 1 of 2' }).getByRole('button', { name: 'Continue' }).waitFor();
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  let holding = false;
  await page.route('**/api/courses/*/sections/wave', async (route) => {
    const response = await route.fetch();
    if (!holding) {
      holding = true;
      await held;
    }
    await route.fulfill({ response });
  });
  await page.reload();
  await expect.poll(() => holding).toBe(true);
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect.poll(() => checks(page)).toBe(1);
  release();
  await expect(page.getByRole('group', { name: 'Check question' })).toContainText('What is added?');
});
