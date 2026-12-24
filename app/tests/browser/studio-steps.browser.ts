import { test, expect, chooseLanguage } from './fixture';

test('only the step that failed is marked, and commands show without the shell that runs them', async ({ page, course }) => {
  const { errors } = await course('studio_browser_fixture');
  await page.locator('#open-course').click();
  await page.locator('#studio-input').click();
  await page.keyboard.type('one step fails');
  await page.keyboard.press('Enter');

  const run = page.locator('#course-studio .tool.group');
  await expect(run.locator('.count')).toHaveText('3');
  await expect(run.locator(':scope > summary .what')).toHaveText('Ran python build.py');
  await run.locator(':scope > summary').click();
  const steps = run.locator('.calls > .tool');
  await expect(steps.locator('.what')).toHaveText(['Ran python check.py', 'Looked at page.png', 'Ran python build.py']);
  const colour = (dot: ReturnType<typeof page.locator>) => dot.evaluate((node) => getComputedStyle(node).backgroundColor);
  const dots = steps.locator('.dot');
  const plain = await colour(dots.nth(2));
  await expect.poll(() => colour(dots.nth(0))).not.toBe(plain);
  expect(await colour(dots.nth(1))).toBe(plain);
  expect(await colour(run.locator(':scope > summary .dot'))).toBe(plain);
  const lefts = await dots.evaluateAll((nodes) => nodes.map((node) => Math.round(node.getBoundingClientRect().left)));
  expect(new Set(lefts).size).toBe(1);
  await page.locator('#course-studio').getByRole('button', { name: 'Stop' }).click();
  expect(errors).toEqual([]);
});

test('the Studio tab keeps its label on one line in Chinese while a preference waits', async ({ page, course }) => {
  const { errors } = await course('memory_browser_fixture');
  await page.getByRole('button', { name: 'Start lesson' }).click();
  const tab = page.locator('#open-course');
  await expect(tab.locator('.dot')).toHaveCount(1);
  await chooseLanguage(page, 'zh-CN');
  await expect(tab).toContainText('课程工坊');
  const height = async (id: string) => (await page.locator(`${id} .wide-only`).boundingBox())!.height;
  expect(await height('#open-course')).toBe(await height('#open-study'));
  expect((await tab.boundingBox())!.height).toBe((await page.locator('#open-study').boundingBox())!.height);
  expect(errors).toEqual([]);
});
