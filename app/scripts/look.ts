// A look at the learning views on a served course (no assertions): opens the current section, the Questions and Notes
// tabs, and prints what is on the page and any page errors. For checking a port by eye.
//   bun scripts/look.ts --url http://127.0.0.1:8661 [--shot /tmp/x.png]
import { chromium } from 'playwright';

const args = process.argv.slice(2);
const option = (name: string, fallback = '') => (args.includes(name) ? args[args.indexOf(name) + 1] : fallback);
const url = option('--url', 'http://127.0.0.1:8661');
const shot = option('--shot');
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const errors: string[] = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
await page.goto(url);
await page.waitForSelector('body[data-ready="1"]', { timeout: 60000 });
await page.waitForTimeout(1500);
const practice = await page.$$eval('#practice article, .practice article', (n) => n.length).catch(() => -1);
const practiceHead = await page.$eval('#practice, .practice', (n) => n.textContent?.slice(0, 120) ?? '').catch(() => '(none)');
await page.click('#toggle-questions').catch(() => errors.push('no #toggle-questions'));
await page.waitForTimeout(800);
const threads = await page.$$eval('[id^="thread-"]', (n) => n.length);
if (shot) await page.screenshot({ path: shot });
await page.click('#toggle-notes').catch(() => errors.push('no #toggle-notes'));
await page.waitForTimeout(500);
console.log(JSON.stringify({ practice, practiceHead: practiceHead.replace(/\s+/g, ' ').slice(0, 60), threads, errors: errors.slice(0, 10) }, null, 1));
await browser.close();
