// Profiles opening one section: CPU profile of the 1.5 s after the click, top functions by self and total time.
//   bun scripts/profile-open.ts --url http://127.0.0.1:8661 --from <section id> --to <section id> [--cpu 1]
import { chromium } from 'playwright';

const args = process.argv.slice(2);
const option = (name: string, fallback = '') => (args.includes(name) ? args[args.indexOf(name) + 1] : fallback);
const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await context.newPage();
const cdp = await context.newCDPSession(page);
await cdp.send('Emulation.setCPUThrottlingRate', { rate: Number(option('--cpu', '1')) });
await page.goto(option('--url', 'http://127.0.0.1:8661'));
await page.waitForSelector('body[data-ready="1"]', { timeout: 60000 });
const show = async (id: string) => {
  for (let i = 0; i < 40 && !(await page.$(`[data-section-id="${id}"]`)); i++) {
    const badges = await page.$$('.route-badge[aria-expanded="false"]');
    if (!badges.length) break;
    await badges[0].click();
    await page.waitForTimeout(300);
  }
};
await show(option('--from'));
await page.click(`[data-section-id="${option('--from')}"]`);
await page.waitForTimeout(2500);
await show(option('--to'));
await page.waitForTimeout(500);
await cdp.send('Profiler.enable');
await cdp.send('Profiler.setSamplingInterval', { interval: 200 });
await cdp.send('Profiler.start');
await page.click(`[data-section-id="${option('--to')}"]`);
await page.waitForTimeout(1500);
const { profile } = (await cdp.send('Profiler.stop')) as { profile: { nodes: any[]; samples: number[]; timeDeltas: number[] } };
const byId = new Map(profile.nodes.map((n) => [n.id, n]));
const parent = new Map<number, number>();
for (const n of profile.nodes) for (const c of n.children ?? []) parent.set(c, n.id);
const self = new Map<string, number>();
const total = new Map<string, number>();
const name = (n: any) => `${n.callFrame.functionName || '(anon)'} ${n.callFrame.url.split('/').pop()}:${n.callFrame.lineNumber}`;
profile.samples.forEach((s, i) => {
  const t = profile.timeDeltas[i] ?? 0;
  self.set(name(byId.get(s)), (self.get(name(byId.get(s))) ?? 0) + t);
  const seen = new Set<string>();
  for (let cur: number | undefined = s; cur !== undefined; cur = parent.get(cur)) {
    const k = name(byId.get(cur));
    if (!seen.has(k)) total.set(k, (total.get(k) ?? 0) + t), seen.add(k);
  }
});
const top = (m: Map<string, number>) => [...m].filter(([k]) => !/^\((idle|root|program)\)/.test(k)).sort((a, b) => b[1] - a[1]).slice(0, 25).map(([k, v]) => `${(v / 1000).toFixed(1).padStart(7)} ms  ${k}`).join('\n');
console.log('TOTAL\n' + top(total) + '\nSELF\n' + top(self));
await browser.close();
