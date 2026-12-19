import { test, expect } from './fixture';

test("a learner's browser data from before 1.1.3 moves under throughline: once, keeping what other applications may own", async ({ page, course }) => {
  const { errors } = await course('demo_course_fixture');
  // The keys a 1.1.2 page left, plus another application's key on the same origin.
  await page.evaluate(() => {
    localStorage.clear();
    sessionStorage.clear();
    localStorage.setItem('theme', 'dark');
    localStorage.setItem('palette', 'plum');
    localStorage.setItem('language', 'en');
    localStorage.setItem('panel-width', '420');
    localStorage.setItem('route-folded', 'yes');
    localStorage.setItem('drafts:abc', '{"question":"why?"}');
    localStorage.setItem('screen:abc', '{"place":"learn"}');
    localStorage.setItem('review-scope:abc', '{"chapter_ids":["c1"],"concept_ids":[]}');
    sessionStorage.setItem('updated-to', '1.1.2');
    localStorage.setItem('omnikg:token', 'theirs');
  });
  await page.reload();
  // Painted from the old theme before the move, and kept after it.
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(page.locator('html')).toHaveAttribute('data-palette', 'plum');
  const after = await page.evaluate(() => ({
    local: Object.fromEntries(Object.keys(localStorage).sort().map((k) => [k, localStorage.getItem(k)])),
    session: Object.fromEntries(Object.keys(sessionStorage).sort().map((k) => [k, sessionStorage.getItem(k)])),
  }));
  expect(after.local).toMatchObject({
    // Shared names: copied, and left where they were.
    theme: 'dark',
    palette: 'plum',
    language: 'en',
    'throughline:theme': 'dark',
    'throughline:palette': 'plum',
    'throughline:language': 'en',
    // Throughline's own preferences and the learner's data: moved.
    'throughline:panel-width': '420',
    'throughline:route-folded': 'yes',
    'throughline:account:drafts:abc': '{"question":"why?"}',
    'throughline:account:screen:abc': '{"place":"learn"}',
    'throughline:account:review-scope:abc': '{"chapter_ids":["c1"],"concept_ids":[]}',
    'throughline:moved-core': '1',
    // Another application's key is never touched.
    'omnikg:token': 'theirs',
  });
  for (const gone of ['panel-width', 'route-folded', 'drafts:abc', 'screen:abc', 'review-scope:abc']) expect(after.local).not.toHaveProperty(gone);
  // The update notice was read once on load, so it is gone from either name.
  expect(after.session).not.toHaveProperty('updated-to');

  // Moved once: an old key written later stays where it is, and a choice made now goes under throughline:.
  await page.evaluate(() => localStorage.setItem('panel-width', '999'));
  await page.reload();
  expect(await page.evaluate(() => [localStorage.getItem('panel-width'), localStorage.getItem('throughline:panel-width')])).toEqual(['999', '420']);

  expect(errors).toEqual([]);
});
