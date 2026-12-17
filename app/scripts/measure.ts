// Measures the page on a served course in a real browser (Chromium, through Playwright):
//   - the first load: bytes on the wire and uncompressed for GET /live, and the time until the route is drawn;
//   - click to visible effect for opening a section, entering it, starting a lesson, continuing it and answering a
//     check: from the click to the next frame painted after the page's optimistic change (the page marks
//     `click:<action>` in the handler and `effect:<action>` when the change is in the DOM; this script adds the
//     paint with a double requestAnimationFrame);
//   - with a real model, the time to the model's first words.
//
//   bun scripts/measure.ts --url http://127.0.0.1:8645 [--runs 5] [--out measurements.json]
//
// Serve the course first, for example a fresh converted copy with the fake model, so lessons start and finish fast:
//   bun local/main.ts serve <copy of the course> --port 8645 --fake-model
import { chromium, type Page } from 'playwright';
import { writeFileSync } from 'node:fs';

const args = process.argv.slice(2);
const option = (name: string, fallback: string) => {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : fallback;
};
const url = option('--url', 'http://127.0.0.1:8645');
const runs = Number(option('--runs', '5'));
const out = option('--out', '');
const cpu = Number(option('--cpu', '1'));

type Sample = { action: string; ms: number; event: number | null };

/** Clicks and measures two ways:
 *  - `event`: Chrome's Event Timing duration of the click's interaction, from the input to the next frame painted after
 *    its handlers (how INP is measured; 8 ms granularity, null under 16 ms). The page's optimistic change is made inside
 *    the handler, so this is the time until the learner sees it.
 *  - `ms`: from the page's `click:<action>` mark to two animation frames after its `effect:<action>` mark. This also
 *    counts any work the page starts right after painting (typesetting a section's lessons), so it is an upper bound. */
async function timed(page: Page, action: string, click: () => Promise<void>): Promise<{ ms: number; event: number | null }> {
  await page.evaluate((a) => {
    performance.clearMarks(`click:${a}`);
    performance.clearMarks(`effect:${a}`);
    const w = window as unknown as { __painted: Promise<number>; __events: PerformanceEventTiming[] };
    w.__events = [];
    new PerformanceObserver((list) => w.__events.push(...(list.getEntries() as PerformanceEventTiming[]))).observe({ type: 'event', durationThreshold: 16 } as PerformanceObserverInit);
    w.__painted = new Promise((resolve) => {
      const observer = new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          if (entry.name !== `effect:${a}`) continue;
          observer.disconnect();
          requestAnimationFrame(() => requestAnimationFrame(() => resolve(performance.now())));
        }
      });
      observer.observe({ type: 'mark', buffered: false });
    });
  }, action);
  await click();
  return page.evaluate(async (a) => {
    const w = window as unknown as { __painted: Promise<number>; __events: PerformanceEventTiming[] };
    const painted = await w.__painted;
    await new Promise((resolve) => setTimeout(resolve, 100)); // event entries are reported after the paint
    const clicked = performance.getEntriesByName(`click:${a}`)[0];
    const events = w.__events.filter((e) => ['pointerdown', 'pointerup', 'click', 'mousedown', 'mouseup'].includes(e.name) && e.startTime <= clicked.startTime + 1);
    return { ms: painted - clicked.startTime, event: events.length ? Math.max(...events.map((e) => e.duration)) : null };
  }, action);
}

const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await context.newPage();
if (cpu > 1) {
  const cdp = await context.newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: cpu });
}
let liveBytes = { wire: 0, body: 0 };
page.on('response', async (response) => {
  if (!/\/api\/courses\/[^/]+\/live$/.test(new URL(response.url()).pathname)) return;
  const body = await response.body();
  const sizes = await response.request().sizes();
  liveBytes = { wire: sizes.responseBodySize, body: body.length };
});

const loads: number[] = [];
for (let i = 0; i < runs; i++) {
  const started = Date.now();
  await page.goto(url);
  await page.waitForSelector('body[data-ready="1"]', { timeout: 60000 });
  loads.push(Date.now() - started);
}

const samples: Sample[] = [];
const sections = await page.$$eval('[data-section-id]', (nodes) => nodes.map((n) => (n as HTMLElement).dataset.sectionId!));
const current = await page.evaluate(() => document.body.dataset.position ?? '');
const others = sections.filter((id) => id !== current);
for (let i = 0; i < runs; i++) {
  const id = others[(i * 7) % others.length];
  samples.push({ action: 'open-section', ...(await timed(page, 'open-section', () => page.click(`[data-section-id="${id}"]`))) });
  await page.waitForTimeout(300);
}

// Enter a section without a lesson, start its lesson, continue it, then answer a check: one round per run, each on
// another section. The fake model (tests/scripted.ts) writes no check in a section's first lesson, but does in the
// first step of a New lesson, so the check is answered in a New lesson started over the one just taught.
const used = new Set<string>([current]);
for (let i = 0; i < runs; i++) {
  // A section without a lesson, read again each round (a round teaches one): every chapter unfolded first, since rows
  // of a folded chapter are not in the page.
  await page.$$eval('.route-badge[aria-expanded="false"]', (badges) => badges.forEach((b) => (b as HTMLElement).click()));
  await page.waitForTimeout(200);
  const untaught = (await page.$$eval('[data-section-id][data-has-lesson="0"]', (nodes) => nodes.map((n) => (n as HTMLElement).dataset.sectionId!))).filter((s) => !used.has(s));
  if (!untaught.length) throw new Error('No section without a lesson left to measure in');
  const id = untaught[(i * 11 + 3) % untaught.length];
  used.add(id);
  await page.click(`[data-section-id="${id}"]`);
  await page.waitForTimeout(300);
  samples.push({ action: 'enter-section', ...(await timed(page, 'enter-section', () => page.click('[data-action="enter-section"]'))) });
  try {
    await page.waitForSelector('[data-action="start-lesson"]', { timeout: 10000 });
  } catch (error) {
    await page.screenshot({ path: '/tmp/measure-stuck.png' });
    console.error('stuck after entering', id, 'position', await page.evaluate(() => document.body.dataset.position), 'actions', await page.$$eval('[data-action]', (ns) => ns.map((n) => (n as HTMLElement).dataset.action)));
    throw error;
  }
  samples.push({ action: 'start-lesson', ...(await timed(page, 'start-lesson', () => page.click('[data-action="start-lesson"]'))) });
  await page.waitForSelector('[data-action="continue-lesson"]:not([disabled])', { timeout: 30000 });
  samples.push({ action: 'continue-lesson', ...(await timed(page, 'continue-lesson', () => page.click('[data-action="continue-lesson"]'))) });
  // Step 2 done (Continue again), then a New lesson, whose first step asks a check question.
  await page.waitForSelector('[data-action="continue-lesson"]:not([disabled])', { timeout: 30000 });
  await page.click('[data-action="new-lesson"]');
  await page.click('form.composer button[type="submit"]');
  await page.waitForSelector('[data-action="answer-check"]', { timeout: 30000 });
  samples.push({ action: 'answer-check', ...(await timed(page, 'answer-check', () => page.click('[data-action="answer-check"] >> nth=1'))) });
  await page.waitForTimeout(1500);
}
await browser.close();

const median = (values: number[]) => values.sort((a, b) => a - b)[Math.floor(values.length / 2)];
const summary: Record<string, { event: { median: number; max: number }; marks: { median: number; max: number }; n: number }> = {};
for (const action of [...new Set(samples.map((s) => s.action))]) {
  const mine = samples.filter((s) => s.action === action);
  const marks = mine.map((s) => s.ms);
  // An interaction under 16 ms reports no entry: count it as 16.
  const events = mine.map((s) => s.event ?? 16);
  summary[action] = {
    event: { median: median(events), max: Math.max(...events) },
    marks: { median: +median(marks).toFixed(1), max: +Math.max(...marks).toFixed(1) },
    n: mine.length,
  };
}
const sorted = [...loads].sort((a, b) => a - b);
const result = { url, cpu, firstLoad: { ...liveBytes, msToRoute: sorted[Math.floor(sorted.length / 2)] }, clicks: summary, samples };
console.log(JSON.stringify({ ...result, samples: undefined }, null, 1));
if (out) writeFileSync(out, JSON.stringify(result, null, 1));
