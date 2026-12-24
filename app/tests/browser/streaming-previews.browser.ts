import { test, expect } from './fixture';

test('what the learner looks at in a lesson stays put while more of it is written', async ({ page, course }) => {
  const { errors } = await course('streaming_previews_browser_fixture');
  await page.getByRole('button', { name: 'Start lesson' }).click();
  const lesson = page.locator('.lesson-body');
  const frame = lesson.locator('.figure-frame');
  const concept = lesson.locator('button.concept-link.known');
  const citation = lesson.locator('p .citation');
  await expect(frame.locator('img')).toHaveCount(1);
  await expect(frame).not.toHaveClass(/loading/);
  await expect(concept).toHaveText('focus');
  await expect(citation).toHaveCount(1);

  // Waits for the lesson to grow by a good many updates; the text goes on until the test ends.
  const grow = async () => {
    const length = (await lesson.textContent())!.length;
    await expect.poll(async () => (await lesson.textContent())!.length).toBeGreaterThan(length + 60);
  };
  // Counts what is added to or taken from the page, other than text.
  const watch = () =>
    page.evaluate(() => {
      const w = window as unknown as { changes: string[]; watcher?: MutationObserver };
      w.watcher?.disconnect();
      w.changes = [];
      w.watcher = new MutationObserver((records) => {
        for (const r of records)
          for (const node of [...r.addedNodes, ...r.removedNodes]) if (node instanceof Element) w.changes.push(node.outerHTML.slice(0, 120));
      });
      for (const root of document.querySelectorAll('.lesson-body, .hover-card')) w.watcher.observe(root, { childList: true, subtree: true });
    });
  const changes = () => page.evaluate(() => (window as unknown as { changes: string[] }).changes);

  // The picture, the concept link and the citation are the same elements throughout.
  await watch();
  await grow();
  expect(await changes()).toEqual([]);

  // So are the cards opened from them, and what the cards say.
  await concept.hover();
  const conceptCard = page.getByRole('dialog', { name: 'Focus' });
  await expect(conceptCard).toContainText('Where parallel rays meet.');
  await watch();
  await grow();
  expect(await changes()).toEqual([]);
  await expect(conceptCard).toBeVisible();

  await page.mouse.move(0, 0);
  await expect(conceptCard).toHaveCount(0);
  await citation.hover();
  const pageCard = page.getByRole('tooltip');
  await expect(pageCard.locator('.page-picture')).not.toHaveClass(/loading/);
  await watch();
  await grow();
  expect(await changes()).toEqual([]);
  await expect(pageCard.locator('.page-picture img')).toBeVisible();

  // Text selected in the paragraph being written stays selected.
  await page.mouse.move(0, 0);
  await lesson.locator('p').last().evaluate((p) => getSelection()!.setBaseAndExtent(p.lastChild!, 2, p.lastChild!, 10));
  const selected = await page.evaluate(() => getSelection()!.toString());
  await grow();
  expect(await page.evaluate(() => getSelection()!.toString())).toBe(selected);
  expect(errors).toEqual([]);
});

test('a lesson stays on the page while an update that never arrived is fetched', async ({ page, course }) => {
  // The connection loses one update once the lesson is under way.
  await page.addInitScript(() => {
    const w = window as unknown as { lost: number };
    w.lost = 0;
    const listen = EventSource.prototype.addEventListener;
    let seen = 0;
    EventSource.prototype.addEventListener = function (this: EventSource, type: string, listener: (event: Event) => void) {
      const lossy = (event: Event) => {
        if (type === 'delta' && document.querySelector('.lesson-body') && ++seen === 20) return void w.lost++;
        listener(event);
      };
      listen.call(this, type, lossy);
    } as typeof listen;
  });
  const { errors } = await course('streaming_previews_browser_fixture');
  await page.getByRole('button', { name: 'Start lesson' }).click();
  const lesson = page.locator('.lesson-body');
  await expect(lesson).toContainText('ray5');
  await lesson.evaluate((node) => ((window as unknown as { first: Element }).first = node));
  await expect.poll(() => page.evaluate(() => (window as unknown as { lost: number }).lost)).toBe(1);
  await expect(lesson).toContainText('ray60');
  expect(await lesson.evaluate((node) => (window as unknown as { first: Element }).first === node)).toBe(true);
  // Nothing is missing from the text.
  const rays = [...(await lesson.textContent())!.matchAll(/ray(\d+)/g)].map((m) => Number(m[1]));
  expect(rays).toEqual(rays.map((_, i) => i + 1));
  expect(errors).toEqual([]);
});
