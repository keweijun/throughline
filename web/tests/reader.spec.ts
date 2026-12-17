import { test, expect, dragSelect, samplePdf } from './fixture';

test('a PDF citation opens the reader at the cited page, and its text can be quoted', async ({ page, course }) => {
  const { errors } = await course('demo_course_fixture');
  const citation = page.getByRole('button', { name: 'View source p. 2' }).first();

  const peek = page.getByRole('tooltip');
  // Background preparation can re-render the lesson under a still mouse; hover again until the peek opens.
  await expect(async () => {
    await page.mouse.move(0, 0);
    await citation.hover();
    await expect(peek).toBeVisible({ timeout: 1000 });
  }).toPass();
  await expect(peek).toContainText('lecture-2.pdf');
  await expect(peek).toContainText('The last term is the interference term.');
  await expect(peek).toContainText('Not checked yet');

  await citation.click();
  const cited = page.locator('.pdf-page.cited');
  await expect(cited.locator('canvas')).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Page number' })).toHaveValue('2');
  await expect(page.locator('.pdf-page')).toHaveCount(3);

  const line = cited.locator('.textLayer span').filter({ hasText: 'interference term' }).first();
  await expect(line).toBeAttached();
  expect((await dragSelect(page, line, 400)).trim().length).toBeGreaterThan(5);
  await page.getByRole('button', { name: 'Ask about this passage' }).click();
  await expect(page.locator('#branch-selection')).toContainText('interference term');
  await expect(page.locator('#branch-panel')).toContainText('From lecture-2.pdf, p. 2');

  await page.locator('#toggle-source').click();
  await page.getByRole('button', { name: 'Next page' }).click();
  await expect(page.getByRole('textbox', { name: 'Page number' })).toHaveValue('3');
  await page.getByRole('button', { name: 'Back to cited page' }).click();
  await expect(page.getByRole('textbox', { name: 'Page number' })).toHaveValue('2');
  await page.getByRole('button', { name: 'Zoom in' }).click();
  await expect(page.getByRole('button', { name: 'Fit width' })).toHaveAttribute('aria-pressed', 'false');
  expect(errors).toEqual([]);
});

test('a PDF the browser cannot open, such as one of 2 GB or more, shows the pages the host renders', async ({ page, course }) => {
  const { errors } = await course('demo_course_fixture');
  await page.route('**/api/sources/**format=pdf', (route) => route.fulfill({ contentType: 'application/pdf', body: 'not a pdf' }));
  await page.getByRole('button', { name: 'View source p. 2' }).first().click();

  const cited = page.locator('.pdf-page.cited');
  await expect(cited.locator('img')).toHaveJSProperty('complete', true);
  expect(await cited.locator('img').evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
  await expect(page.getByText('its pages are shown as pictures')).toBeVisible();
  await expect(page.getByText('could not be displayed')).toHaveCount(0);
  await expect(page.getByRole('textbox', { name: 'Page number' })).toHaveValue('2');
  await expect(page.locator('.pdf-page')).toHaveCount(3);
  await page.getByRole('button', { name: 'Next page' }).click();
  await expect(page.locator('.pdf-page[data-page="3"] img')).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Page number' })).toHaveValue('3');
  expect(errors).toEqual([]);
});

test('a citation preview typesets the formulas in its excerpt and keeps long ones inside the card', async ({ page, course }) => {
  const { errors } = await course('demo_course_fixture');
  // Text extracted from a PDF keeps its formulas as TeX, delimited \( \) and \[ \].
  const text = 'Vibrations in molecules follow the harmonic oscillator. Two masses \\(m_1,m_2\\) joined by a spring of constant \\(k_f\\): '
    + '\\[\\hat H=-\\frac{\\hbar^2}{2m_1}\\frac{\\partial^2}{\\partial x_1^2}-\\frac{\\hbar^2}{2m_2}\\frac{\\partial^2}{\\partial x_2^2}+\\frac12k_f(x_1-x_2-x_0)^2.\\] '
    + 'With reduced-mass coordinates \\[M=m_1+m_2,\\quad\\frac1\\mu=\\frac1{m_1}+\\frac1{m_2},\\quad X=\\frac{m_1x_1+m_2x_2}{M},\\quad x=x_1-x_2-x_0\\] the problem separates.';
  await page.route('**/api/sources/**/page-2', async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), text } });
  });
  const citation = page.getByRole('button', { name: 'View source p. 2' }).first();
  const excerpt = page.getByRole('tooltip').locator('blockquote');
  await expect(async () => {
    await page.mouse.move(0, 0);
    await citation.hover();
    await expect(excerpt).toBeVisible({ timeout: 1000 });
  }).toPass();
  await expect(excerpt.locator('.katex').first()).toBeVisible();
  // The limit falls inside the second display formula, so the excerpt stops before it and no raw TeX is left over.
  await expect(excerpt).toContainText('With reduced-mass coordinates');
  await expect(excerpt).not.toContainText('\\[');
  await expect(excerpt).not.toContainText('\\quad');
  expect(await excerpt.evaluate((node) => node.scrollWidth <= node.clientWidth
    && node.getBoundingClientRect().right <= node.closest('[role=tooltip]')!.getBoundingClientRect().right)).toBe(true);
  expect(errors).toEqual([]);
});

test('a citation preview keeps a long source title inside the card and shortens it', async ({ page, course }) => {
  const { errors } = await course('demo_course_fixture');
  const title = 'Physical-Chemistry-H1-20261208-with-the-summary-before-the-second-in-class-quiz-and-all-the-worked-examples.pdf';
  await page.route('**/api/sources/**/page-2', async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), title } });
  });
  const citation = page.getByRole('button', { name: 'View source p. 2' }).first();
  const peek = page.getByRole('tooltip');
  await expect(async () => {
    await page.mouse.move(0, 0);
    await citation.hover();
    await expect(peek.locator('blockquote')).toBeVisible({ timeout: 1000 });
  }).toPass();
  const overflow = await peek.evaluate((card) => {
    const right = card.getBoundingClientRect().right;
    const parts = card.querySelectorAll('.title, .where, blockquote, .foot > *');
    return [...parts].filter((part) => part.getBoundingClientRect().right > right).map((part) => part.className);
  });
  expect(overflow).toEqual([]);
  expect(await peek.locator('.title').evaluate((node) => node.scrollWidth > node.clientWidth)).toBe(true);
  expect(errors).toEqual([]);
});

test('another citation into the same PDF moves the open reader and keeps its zoom',async ({ page, course }) => {
  const { errors } = await course('demo_course_fixture');
  await page.getByRole('button', { name: 'View source p. 2' }).first().click();
  await expect(page.locator('.pdf-page.cited canvas')).toBeVisible();
  const pageNumber = page.getByRole('textbox', { name: 'Page number' });
  await expect(pageNumber).toHaveValue('2');
  await page.getByRole('button', { name: 'Zoom in' }).click();
  const zoom = await page.locator('.reader .zoom').innerText();

  // The exercise cites page 3 of the same PDF.
  await page.locator('#practice article').first().getByRole('button', { name: 'View source' }).click();
  await expect(pageNumber).toHaveValue('3');
  await expect(page.locator('.pdf-page.cited')).toHaveAttribute('data-page', '3');
  await expect(page.getByRole('button', { name: 'Fit width' })).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('.reader .zoom')).toHaveText(zoom);

  // A page number that is not a number leaves the reader where it is.
  await pageNumber.fill('abc');
  await pageNumber.press('Enter');
  await expect(pageNumber).toHaveValue('3');
  expect(errors).toEqual([]);
});

test('the top bar is the only navigation for the side panel and focus returns to the toggle on close', async ({ page, course }) => {
  await course('demo_course_fixture');
  await page.locator('#toggle-questions').click();
  const panel = page.getByRole('complementary', { name: 'Questions' });
  await expect(panel).toBeFocused();
  await expect(page.locator('#auxiliary [role="tab"]')).toHaveCount(0);
  await page.locator('#toggle-notes').click();
  await expect(page.getByRole('complementary', { name: 'Notes' })).toBeVisible();
  await expect(page.locator('#toggle-notes')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#toggle-questions')).toHaveAttribute('aria-pressed', 'false');
  await page.getByRole('button', { name: 'Close panel' }).focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#toggle-notes')).toBeFocused();
});

test('in Studio only Source opens beside it; Questions and Notes go back to Learn', async ({ page, course }) => {
  const { errors } = await course('demo_course_fixture');
  const panel = page.locator('#auxiliary');
  await page.locator('#toggle-notes').click();
  await expect(panel).toBeVisible();

  // Notes are about what is being read: Studio sets them aside, and Learn gives the panel back as it was.
  await page.locator('#open-course').click();
  await expect(panel).toBeHidden();
  await expect(page.locator('#toggle-notes')).toHaveAttribute('aria-pressed', 'false');
  await page.locator('#open-study').click();
  await expect(page.getByRole('complementary', { name: 'Notes' })).toBeVisible();

  // Source opens beside Studio, as it does beside a lesson (ADR 0017).
  await page.locator('#open-course').click();
  await page.keyboard.press('s');
  await expect(page.getByRole('complementary', { name: 'Source' })).toBeVisible();
  await expect(page.locator('#toggle-source')).toHaveAttribute('aria-pressed', 'true');
  // Still in Studio; its column may fold away beside a wide document, so the frame is what shows it.
  await expect(page.locator('#course-studio')).toBeVisible();
  await page.keyboard.press('s');
  await expect(panel).toBeHidden();

  // Questions and notes take the learner back to Learn with the panel open.
  await page.locator('#toggle-questions').click();
  await expect(page.locator('#course-title')).toHaveCount(0);
  await expect(page.getByRole('complementary', { name: 'Questions' })).toBeVisible();
  await page.locator('#open-course').click();
  await expect(panel).toBeHidden();
  await page.keyboard.press('n');
  await expect(page.getByRole('complementary', { name: 'Notes' })).toBeVisible();
  await expect(page.locator('#course-title')).toHaveCount(0);

  // Review keeps the panel: a missed question is checked against its source or asked about.
  await page.locator('#open-review').click();
  await expect(page.getByRole('complementary', { name: 'Notes' })).toBeVisible();
  expect(errors).toEqual([]);
});

test('Studio is as tall as the window, and the course column folds away when a document beside it needs the room', async ({ page, course }) => {
  const { errors } = await course('demo_course_fixture');
  await page.locator('#open-course').click();
  const stage = page.locator('#stage');
  await expect(page.locator('#course-title')).toBeVisible();

  // Studio's frame ends just above the window's foot, and the page itself never scrolls.
  const foot = () => page.evaluate(() => document.getElementById('stage')!.getBoundingClientRect().bottom - document.querySelector('.place .frame')!.getBoundingClientRect().bottom);
  await expect.poll(foot).toBeLessThan(32);
  expect(await foot()).toBeGreaterThan(8);
  expect(await stage.evaluate((node) => node.scrollHeight - node.clientHeight)).toBeLessThanOrEqual(1);

  // A document opens in the side panel; where Studio and the column no longer both fit, the column folds away.
  await page.keyboard.press('s');
  const side = page.getByRole('complementary', { name: 'Source' });
  await side.getByRole('button', { name: /lecture-2\.pdf/ }).click();
  await expect(side.locator('.pdf-page.cited canvas')).toBeVisible();
  await expect(page.locator('#open-course')).toHaveAttribute('aria-current', 'page');
  await page.setViewportSize({ width: 1280, height: 900 });
  await expect(page.locator('#course-title')).toBeHidden();
  await expect.poll(foot).toBeLessThan(32);

  // Closing it gives the column back.
  await page.getByRole('button', { name: 'Close panel' }).click();
  await expect(page.locator('#course-title')).toBeVisible();
  expect(errors).toEqual([]);
});

test('the reading column scrolls beside the open panel, not past it', async ({ page, course }) => {
  await course('navigation_browser_fixture');
  await page.getByRole('button', { name: 'Start lesson' }).click();
  await expect(page.locator('.lesson-body p').first()).toBeVisible();
  await page.locator('#toggle-notes').click();
  // Once the panel has slid in, the stage (and so its scrollbar) ends exactly where the panel begins.
  await expect
    .poll(async () => {
      const stage = (await page.locator('#stage').boundingBox())!;
      const panel = (await page.locator('#auxiliary').boundingBox())!;
      return Math.abs(stage.x + stage.width - panel.x);
    })
    .toBeLessThan(2);
  expect(await page.evaluate(() => document.documentElement.scrollHeight <= window.innerHeight)).toBe(true);

  await page.locator('main').click({ position: { x: 5, y: 5 } });
  await page.keyboard.press('PageDown');
  await expect.poll(() => page.locator('#stage').evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
});

test('a PDF keeps its place when the panel is resized or the page zoomed', async ({ page, course }) => {
  const { errors } = await course('demo_course_fixture');
  await page.getByRole('button', { name: 'View source p. 2' }).first().click();
  const cited = page.locator('.pdf-page.cited');
  await expect(cited.locator('canvas')).toBeVisible();
  const pages = page.locator('.source-view .pages');
  // How far down the cited page the top of the view is, as a share of the page's height.
  const within = () => pages.evaluate((node) => {
    const element = node.querySelector<HTMLElement>('.pdf-page.cited')!;
    return (node.scrollTop - element.offsetTop) / element.offsetHeight;
  });
  await pages.evaluate((node) => node.scrollBy({ top: node.querySelector<HTMLElement>('.pdf-page.cited')!.offsetHeight / 3, behavior: 'instant' }));
  const before = await within();
  expect(before).toBeGreaterThan(0.2);

  // In Fit width the page grows with the panel, and the view stays on the same line of it.
  const handle = page.getByRole('separator');
  await handle.focus();
  for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowLeft');
  await expect.poll(within).toBeCloseTo(before, 1);
  await expect(page.getByRole('textbox', { name: 'Page number' })).toHaveValue('2');

  await page.getByRole('button', { name: 'Zoom in' }).click();
  await expect.poll(within).toBeCloseTo(before, 1);
  await page.getByRole('button', { name: 'Fit width' }).click();
  await expect.poll(within).toBeCloseTo(before, 1);
  expect(errors).toEqual([]);
});

test('every page in view is drawn again at the new zoom', async ({ page, course }) => {
  const { errors } = await course('demo_course_fixture');
  // A long document, so pages far from the view are freed and drawn again as the reader nears them.
  const pdf = samplePdf(Array.from({ length: 40 }, (_, i) => [`Page ${i + 1}`]));
  await page.route('**/api/sources/**format=pdf', (route) => route.fulfill({ contentType: 'application/pdf', body: pdf }));
  await page.getByRole('button', { name: 'View source p. 2' }).first().click();
  await expect(page.locator('.pdf-page.cited canvas')).toBeVisible();
  await page.getByRole('textbox', { name: 'Page number' }).fill('20');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('textbox', { name: 'Page number' })).toHaveValue('20');
  const pages = page.locator('.source-view .pages');
  // Pages that show in the reader and have no canvas drawn at their current size.
  const blank = () => pages.evaluate((node) => {
    const view = node.getBoundingClientRect();
    return [...node.querySelectorAll<HTMLElement>('.pdf-page')]
      .filter((element) => {
        const box = element.getBoundingClientRect();
        if (box.bottom <= view.top || box.top >= view.bottom) return false;
        const canvas = element.querySelector('canvas');
        return !canvas || Math.abs(canvas.width / devicePixelRatio - element.clientWidth) > 2;
      })
      .map((element) => element.dataset.page);
  });
  const zoomIn = page.getByRole('button', { name: 'Zoom in' });
  const zoomOut = page.getByRole('button', { name: 'Zoom out' });
  for (const button of [zoomIn, zoomIn, zoomIn, zoomOut, zoomOut, zoomOut, zoomOut, zoomOut]) {
    await button.click();
    await expect.poll(blank).toEqual([]);
  }
  await pages.evaluate((node) => node.scrollTo({ top: node.scrollHeight, behavior: 'instant' }));
  await zoomIn.click();
  await expect.poll(blank).toEqual([]);

  // Hidden behind another view, the reader draws nothing, and it comes back where it was.
  await page.getByRole('button', { name: 'Fit width' }).click();
  await page.getByRole('textbox', { name: 'Page number' }).fill('20');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('textbox', { name: 'Page number' })).toHaveValue('20');
  await page.locator('#toggle-notes').click();
  await page.waitForTimeout(500);
  expect(await page.locator('.source-view .pdf-page canvas').count()).toBeLessThan(10);
  await page.locator('#toggle-source').click();
  await expect(page.getByRole('textbox', { name: 'Page number' })).toHaveValue('20');
  await expect.poll(blank).toEqual([]);
  expect(errors).toEqual([]);
});

test('the last pages, which cannot scroll to the top of the reader, still count as the page you are on', async ({ page, course }) => {
  const { errors } = await course('demo_course_fixture');
  // A narrow panel in a tall window makes each page much shorter than the reader, so the last ones stop short of its top.
  await page.setViewportSize({ width: 1440, height: 1200 });
  await page.evaluate(() => localStorage.setItem('panel-width', '380'));
  await page.reload();
  const pdf = samplePdf(Array.from({ length: 40 }, (_, i) => [`Page ${i + 1}`]));
  await page.route('**/api/sources/**format=pdf', (route) => route.fulfill({ contentType: 'application/pdf', body: pdf }));
  await page.getByRole('button', { name: 'View source p. 2' }).first().click();
  await expect(page.locator('.pdf-page.cited canvas')).toBeVisible();
  const pageNumber = page.getByRole('textbox', { name: 'Page number' });
  const pages = page.locator('.source-view .pages');
  const reaches = (n: number) => pages.evaluate((node, n) => node.querySelector<HTMLElement>(`[data-page="${n}"]`)!.offsetTop - 12 <= node.scrollHeight - node.clientHeight, n);
  expect(await reaches(39)).toBe(false);
  expect(await reaches(40)).toBe(false);

  // Waits for a jump to end: the view stops moving, and the reader's check of where it landed (a second at most) is done.
  const settled = async () => {
    const top = () => pages.evaluate((node) => node.scrollTop);
    await expect.poll(async () => { const a = await top(); await page.waitForTimeout(200); return Math.abs((await top()) - a); }).toBeLessThan(1);
    await page.waitForTimeout(1100);
  };

  // A jump to one of them stays on it once the view has settled.
  for (const n of ['40', '39']) {
    await pageNumber.fill(n);
    await page.keyboard.press('Enter');
    await settled();
    await expect(pageNumber).toHaveValue(n);
  }
  await page.getByRole('button', { name: 'Next page' }).click();
  await settled();
  await expect(pageNumber).toHaveValue('40');

  // Scrolled by hand, the end of the document is its last page, and scrolling away follows the view again.
  await pageNumber.fill('20');
  await page.keyboard.press('Enter');
  await settled();
  await expect(pageNumber).toHaveValue('20');
  await page.mouse.move(...(await pages.boundingBox().then((b) => [b!.x + b!.width / 2, b!.y + b!.height / 2] as const)));
  for (let i = 0; i < 40; i++) await page.mouse.wheel(0, 400);
  await expect(pageNumber).toHaveValue('40');
  await page.mouse.wheel(0, -3000);
  await expect(pageNumber).not.toHaveValue('40');
  await expect(pageNumber).not.toHaveValue('39');
  expect(errors).toEqual([]);
});

test('a Markdown citation opens the whole note at the cited line', async ({ page, course }) => {
  await course('demo_course_fixture');
  await page.getByRole('button', { name: 'View source line 2' }).first().click();
  const cited = page.locator('.source-view .line.cited');
  await expect(cited).toHaveText(/The wavefunction must satisfy the normalization condition\./);
  await expect(page.locator('.source-view .line')).toHaveCount(3);
});

test('a margin note opens the question asked about that passage', async ({ page, course }) => {
  await course('demo_course_fixture');
  await page.getByRole('button', { name: 'Open your question about this passage' }).click();
  const thread = page.locator('#thread-br1');
  await expect(thread).toBeVisible();
  await expect(thread).toHaveClass(/flash/);
  expect(await page.evaluate(() => CSS.highlights.get('asked')?.size)).toBe(1);
});

test('keyboard shortcuts move between sections and open the panels', async ({ page, course }) => {
  await course('demo_course_fixture');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Wave superposition');
  await page.keyboard.press(']');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Quantum states and measurement');
  await page.keyboard.press('[');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Wave superposition');
  await page.keyboard.press('/');
  await expect(page.getByRole('textbox', { name: 'Side question' })).toBeFocused();
  await page.keyboard.type(']');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Wave superposition');
  await page.locator('h1').click();
  await page.keyboard.press('?');
  await expect(page.getByRole('heading', { name: 'Help' })).toBeVisible();
});

test('help maps what the learner can do by level and shows where each thing is', async ({ page, course }) => {
  await course('demo_course_fixture');
  await page.locator('#open-help').click();
  const help = page.getByRole('dialog', { name: 'Help' });
  await expect(help.getByRole('heading', { level: 3 })).toHaveText(['Throughline', 'This course', 'The section you are reading']);
  await help.getByText('Keyboard shortcuts').click();
  await expect(help.locator('kbd', { hasText: 'd' }).first()).toBeVisible();

  // "Show me" closes Help and rings the real control where it is, without opening it.
  const notes = help.getByRole('listitem').filter({ hasText: 'Only you see them' });
  await notes.getByRole('button', { name: 'Show me' }).click();
  await expect(help).toBeHidden();
  await expect(page.locator('#toggle-notes')).toHaveClass(/spotlit/);
  await expect(page.locator('#auxiliary')).toBeHidden();
  await expect(page.locator('#toggle-notes')).not.toHaveClass(/spotlit/, { timeout: 5000 });

  // Studio has no control of its own to point at; Help opens it on the Course page.
  await page.keyboard.press('?');
  await help.getByRole('listitem').filter({ hasText: 'Codex itself, working on your course' }).getByRole('button', { name: 'Open' }).click();
  await expect(page.locator('#course-studio')).toBeVisible();
});

test('teacher settings save the Codex model and effort as they change', async ({ page, course }) => {
  const { base } = await course('demo_course_fixture');
  // Without a model list from Codex, models are typed.
  await page.route('**/api/models', (route) => route.fulfill({ status: 502, json: { error: 'Codex CLI not found' } }));
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('button', { name: 'Teacher', exact: true }).click();
  await expect(page.getByText('Codex CLI not found')).toBeVisible();
  await page.getByRole('textbox', { name: 'Model', exact: true }).fill('gpt-6.1-sol');
  await page.getByRole('textbox', { name: 'Model', exact: true }).press('Tab');
  await page.getByRole('radiogroup', { name: 'Reasoning effort', exact: true }).getByRole('radio', { name: 'High', exact: true }).check();
  await expect(page.getByRole('status').filter({ hasText: 'Saved' })).toBeVisible();
  await expect.poll(async () => {
    const settings = await (await page.request.get(base + '/api/settings')).json();
    return [settings.model, settings.effort];
  }).toEqual(['gpt-6.1-sol', 'high']);
  await page.getByRole('button', { name: 'Close' }).click();
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  // The dialog reopens on the category last shown.
  await expect(page.getByRole('textbox', { name: 'Model', exact: true })).toHaveValue('gpt-6.1-sol');
});

test('reasoning effort offers the levels the model lists up to max, never ultra', async ({ page, course }) => {
  const { base } = await course('demo_course_fixture');
  const models = [{ id: 'gpt-6.1-sol', name: 'GPT-6.1-Sol', description: '', default: true,
    efforts: ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'], tiers: [] }];
  await page.route('**/api/models', (route) => route.fulfill({ json: { models } }));
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('button', { name: 'Teacher', exact: true }).click();
  const effort = page.getByRole('radiogroup', { name: 'Reasoning effort', exact: true });
  await expect(effort.getByRole('radio')).toHaveCount(5);
  await expect(effort.locator('label')).toHaveText(['Low', 'Medium', 'High', 'Extra high', 'Max']);
  await effort.getByRole('radio', { name: 'Max' }).check();
  await expect.poll(async () => (await (await page.request.get(base + '/api/settings')).json()).effort).toBe('max');
});

test('teacher settings offer the models Codex lists, a small model and fast mode', async ({ page, course }) => {
  const { base } = await course('demo_course_fixture');
  const fast = [{ id: 'priority', name: 'Fast', description: '2x speed, increased usage' }];
  const models = [
    { id: 'gpt-6.1-sol', name: 'GPT-6.1-Sol', description: '', default: true, efforts: ['low', 'high'], tiers: fast },
    { id: 'gpt-6-luna', name: 'GPT-6-Luna', description: '', default: false, efforts: ['low'], tiers: [] },
  ];
  await page.route('**/api/models', (route) => route.fulfill({ json: { models } }));
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('button', { name: 'Teacher', exact: true }).click();
  const model = page.getByRole('combobox', { name: 'Model', exact: true });
  await expect(model.locator('option')).toHaveText(['Codex default', 'GPT-6.1-Sol', 'GPT-6-Luna']);
  // The Codex default model offers Fast; a model without a Fast tier hides the choice.
  const fastMode = page.getByRole('switch', { name: 'Fast mode' });
  await expect(fastMode).toBeVisible();
  // Reasoning efforts follow what the chosen model supports.
  const effort = page.getByRole('radiogroup', { name: 'Reasoning effort', exact: true }).getByRole('radio');
  await expect(effort).toHaveCount(2);
  await model.selectOption('gpt-6-luna');
  await expect(effort).toHaveCount(1);
  await expect(effort.and(page.getByRole('radio', { name: 'Low' }))).toBeChecked();
  await expect(fastMode).toHaveCount(0);
  await model.selectOption('gpt-6.1-sol');
  await fastMode.check();
  await page.getByRole('combobox', { name: 'Small model', exact: true }).selectOption('gpt-6-luna');
  // The small model's effort is chosen the same way as the teacher's, and follows the teacher's until chosen.
  const smallEffort = page.getByRole('radiogroup', { name: 'Small model reasoning effort' });
  await expect(smallEffort.locator('label')).toHaveText(['Same as the teacher', 'Low']);
  await expect(smallEffort.getByRole('radio', { name: 'Same as the teacher' })).toBeChecked();
  await smallEffort.getByRole('radio', { name: 'Low' }).check();
  // Saved shows beside the group that was changed, not at the foot of the pane.
  const dialog = page.getByRole('dialog', { name: 'Settings' });
  await expect(dialog.getByRole('region', { name: 'Background work' }).getByRole('status')).toHaveText('Saved');
  await expect(dialog.getByRole('region', { name: 'Lessons and answers' }).getByRole('status')).toHaveCount(0);
  await expect.poll(async () => {
    const settings = await (await page.request.get(base + '/api/settings')).json();
    return [settings.model, settings.small_model, settings.small_effort, settings.service_tier];
  }).toEqual(['gpt-6.1-sol', 'gpt-6-luna', 'low', 'priority']);
  await page.getByRole('button', { name: 'Close' }).click();
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await expect(page.getByRole('combobox', { name: 'Small model', exact: true })).toHaveValue('gpt-6-luna');
});

test('Settings hold only what applies to every course; Studio holds the course', async ({ page, course }) => {
  await course('demo_course_fixture');
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const categories = page.getByRole('navigation', { name: 'Settings' }).getByRole('button');
  await expect(categories).toHaveText(['Appearance', 'Teacher', 'Activity', 'About']);
  await expect(page.getByRole('spinbutton', { name: 'Daily reviews' })).toHaveCount(0);
  // Language also sets the interface, so it stays in Settings, first, even though the course keeps it.
  await expect(page.getByRole('radiogroup', { name: 'Language' })).toBeVisible();
  await page.getByRole('button', { name: 'Close' }).click();

  // Studio has no tabs: the course, its chats and how the learner is taught stand beside it.
  await expect(page.locator('#toggle-memory')).toHaveCount(0);
  await page.locator('#open-course').click();
  const studioPage = page.locator('main article[aria-labelledby="course-title"]');
  await expect(studioPage.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(studioPage.getByRole('tab')).toHaveCount(0);
  await expect(studioPage.getByRole('region', { name: "How you're taught" })).toContainText('Tell Studio');
  await page.locator('#open-study').click();
  await expect(studioPage).toHaveCount(0);
  await expect(page.locator('main article[aria-labelledby="concept-title"]')).toBeVisible();
});

test('appearance offers the theme as cards and applies the choice at once', async ({ page, course }) => {
  await course('demo_course_fixture');
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('button', { name: 'Appearance', exact: true }).click();
  await page.getByRole('radio', { name: 'Dark' }).check();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.getByRole('radio', { name: 'Match the system' }).check();
  await expect(page.locator('html')).not.toHaveAttribute('data-theme');

  // The colour theme is a choice of its own, kept in the browser. It recolours the interface, but a course's own mark
  // keeps the course's colour: switching themes or courses never mixes the two.
  const rail = page.locator('#app-sidebar');
  const place = page.locator('.place[aria-current="page"]');
  const mark = () => page.locator('#switch-course').evaluate((node) => getComputedStyle(node, '::before').backgroundColor);
  const [navyRail, navyPlace, navyMark] = [await rail.evaluate((node) => getComputedStyle(node).backgroundColor), await place.evaluate((node) => getComputedStyle(node).color), await mark()];
  await page.getByRole('radio', { name: 'Folio' }).check();
  await expect(page.locator('html')).toHaveAttribute('data-palette', 'folio');
  await expect(rail).not.toHaveCSS('background-color', navyRail);
  await expect(place).not.toHaveCSS('color', navyPlace);
  expect(await mark()).toBe(navyMark);
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-palette', 'folio');
  await expect(rail).not.toHaveCSS('background-color', navyRail);
});

test('Learn keeps its place while the learner goes to Studio and back', async ({ page, course }) => {
  await course('demo_course_fixture');
  await page.setViewportSize({ width: 1108, height: 800 });
  const stage = page.locator('#stage');
  await stage.evaluate((node) => node.scrollTo({ top: 400, behavior: 'instant' }));
  await expect.poll(() => stage.evaluate((node) => node.scrollTop)).toBe(400);

  await page.locator('#open-course').click();
  await expect(page.locator('#course-title')).toBeVisible();
  await expect.poll(() => stage.evaluate((node) => node.scrollTop)).toBe(0);

  await page.locator('#open-study').click();
  await expect.poll(() => stage.evaluate((node) => node.scrollTop)).toBe(400);
});
