// Opens the sections with the most lesson text one after another, as a learner would (unfolding a chapter first, then
// waiting), and reports per open: the click's Event Timing duration, the longest animation frame in the 2.5 s after it,
// and when the page last had a long frame (how long it stayed busy). Complements measure.ts, whose section opens are
// chosen by route position and so are mostly sections without long lessons.
//
//   bun scripts/open-heavy.ts --url http://127.0.0.1:8661 --sections ids.json [--cpu 4] [--rounds 2]
//
// ids.json is a JSON array of section ids, for example the heaviest by lesson text:
//   SELECT section_id FROM turns JOIN turn_texts ON turn_id = id WHERE channel = 'mainline' AND chapter_id IS NULL
//   GROUP BY section_id ORDER BY sum(length(text)) DESC LIMIT 14
import { chromium, type Page } from 'playwright';
import { readFileSync } from 'node:fs';

const args = process.argv.slice(2);
const option = (name: string, fallback: string) => (args.includes(name) ? args[args.indexOf(name) + 1] : fallback);
const url = option('--url', 'http://127.0.0.1:8661');
const cpu = Number(option('--cpu', '4'));
const rounds = Number(option('--rounds', '2'));
const ids: string[] = JSON.parse(readFileSync(option('--sections', ''), 'utf8'));

const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await context.newPage();
if (cpu > 1) await (await context.newCDPSession(page)).send('Emulation.setCPUThrottlingRate', { rate: cpu });
await page.goto(url);
await page.waitForSelector('body[data-ready="1"]', { timeout: 60000 });

/** Makes the section's row visible: its chapter is unfolded when it is folded. */
async function show(page: Page, id: string) {
  if (await page.$(`[data-section-id="${id}"]`)) return;
  for (const badge of await page.$$('.route-badge[aria-expanded="false"]')) {
    await badge.click();
    await page.waitForTimeout(400);
    if (await page.$(`[data-section-id="${id}"]`)) return;
    await badge.click();
    await page.waitForTimeout(400);
  }
  throw new Error(`Section ${id} not found in the route`);
}

const rows: { id: string; event: number; longest: number; busy: number }[] = [];
for (let round = 0; round < rounds; round++) {
  for (const id of ids) {
    await show(page, id);
    await page.waitForTimeout(800);
    await page.evaluate(() => {
      const w = window as unknown as { __events: PerformanceEntry[]; __frames: PerformanceEntry[]; __t0: number };
      w.__events = [];
      w.__frames = [];
      new PerformanceObserver((list) => w.__events.push(...list.getEntries())).observe({ type: 'event', durationThreshold: 16 } as PerformanceObserverInit);
      new PerformanceObserver((list) => w.__frames.push(...list.getEntries())).observe({ type: 'long-animation-frame' });
      w.__t0 = performance.now();
    });
    await page.click(`[data-section-id="${id}"]`);
    await page.waitForTimeout(2500);
    rows.push({
      id,
      ...(await page.evaluate(() => {
        const w = window as unknown as { __events: PerformanceEntry[]; __frames: PerformanceEntry[]; __t0: number };
        const events = w.__events.filter((e) => ['pointerdown', 'pointerup', 'click'].includes(e.name)).map((e) => e.duration);
        const frames = w.__frames.filter((f) => f.startTime > w.__t0 - 20);
        return {
          event: events.length ? Math.max(...events) : 16,
          longest: frames.length ? Math.max(...frames.map((f) => f.duration)) : 0,
          busy: frames.length ? Math.max(...frames.map((f) => f.startTime + f.duration - w.__t0)) : 0,
        };
      })),
    });
  }
}
await browser.close();

const summary = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  return { median: Math.round(sorted[Math.floor(sorted.length / 2)]), p90: Math.round(sorted[Math.floor(sorted.length * 0.9)]), max: Math.round(sorted.at(-1)!) };
};
console.log(
  JSON.stringify({
    cpu,
    n: rows.length,
    event: summary(rows.map((r) => r.event)),
    longestFrame: summary(rows.map((r) => r.longest)),
    busyUntil: summary(rows.map((r) => r.busy)),
  }),
);
