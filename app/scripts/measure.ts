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

type Sample = { action: string; ms: number };

/** Clicks `selector` and resolves with the time from the click to the paint after `effect:<action>`. */
async function timed(page: Page, action: string, click: () => Promise<void>): Promise<number> {
  await page.evaluate((a) => {
    performance.clearMarks(`click:${a}`);
    performance.clearMarks(`effect:${a}`);
    (window as unknown as { __painted: Promise<number> }).__painted = new Promise((resolve) => {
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
    const painted = await (window as unknown as { __painted: Promise<number> }).__painted;
    const clicked = performance.getEntriesByName(`click:${a}`)[0];
    return painted - clicked.startTime;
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
  const ms = await timed(page, 'open-section', () => page.click(`[data-section-id="${id}"]`));
  samples.push({ action: 'open-section', ms });
  await page.waitForTimeout(300);
}

// Enter a section without a lesson, start its lesson, continue it, answer a check: one round per run, each on the
// next section (the fake model plans three steps, with a check on the first).
for (let i = 0; i < runs; i++) {
  const id = others[(i * 11 + 3) % others.length];
  await page.click(`[data-section-id="${id}"]`);
  await page.waitForTimeout(300);
  samples.push({ action: 'enter-section', ms: await timed(page, 'enter-section', () => page.click('[data-action="enter-section"]')) });
  await page.waitForSelector('[data-action="start-lesson"]', { timeout: 10000 });
  samples.push({ action: 'start-lesson', ms: await timed(page, 'start-lesson', () => page.click('[data-action="start-lesson"]')) });
  await page.waitForSelector('[data-action="answer-check"]', { timeout: 30000 });
  samples.push({ action: 'answer-check', ms: await timed(page, 'answer-check', () => page.click('[data-action="answer-check"] >> nth=1')) });
  await page.waitForSelector('[data-action="continue-lesson"]', { timeout: 30000 });
  samples.push({ action: 'continue-lesson', ms: await timed(page, 'continue-lesson', () => page.click('[data-action="continue-lesson"]')) });
  await page.waitForTimeout(1500);
}
await browser.close();

const summary: Record<string, { median: number; max: number; n: number }> = {};
for (const action of [...new Set(samples.map((s) => s.action))]) {
  const values = samples.filter((s) => s.action === action).map((s) => s.ms).sort((a, b) => a - b);
  summary[action] = { median: +values[Math.floor(values.length / 2)].toFixed(1), max: +values[values.length - 1].toFixed(1), n: values.length };
}
const sorted = [...loads].sort((a, b) => a - b);
const result = { url, cpu, firstLoad: { ...liveBytes, msToRoute: sorted[Math.floor(sorted.length / 2)] }, clicks: summary, samples };
console.log(JSON.stringify({ ...result, samples: undefined }, null, 1));
if (out) writeFileSync(out, JSON.stringify(result, null, 1));
