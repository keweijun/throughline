// Teaching widgets (ADR 0013), the part this page carries: plots, source figures, and chemistry in formulas (mhchem).
// Diagrams, highlighted code and Python cells stay plain code blocks until their lanes bring them over. A library
// loads on first use; when it is ready, subscribers render again.
import { site } from './base';
import { reader, type Ref } from './reader.svelte';
import { drawPlot } from './plot';

const listeners = new Set<() => void>();
let queued = 0;

/** Calls `listener` when drawings that were pending are ready, or the theme changes; returns an unsubscribe function. */
export function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function changed() {
  queued ||= requestAnimationFrame(() => {
    queued = 0;
    for (const listener of listeners) listener();
  });
}

let mhchemLoaded = false;
let mhchemStarted = false;

/** True once mhchem is ready for `tex`; until then a formula using \ce or \pu waits for it. */
export function chemistryReady(tex: string) {
  if (!/\\(ce|pu)\b/.test(tex)) return true;
  if (!mhchemStarted) {
    mhchemStarted = true;
    import('katex/contrib/mhchem').then(
      () => ((mhchemLoaded = true), changed()),
      (error) => console.error('A widget library failed to load', error),
    );
  }
  return mhchemLoaded;
}

if (typeof window !== 'undefined') {
  new MutationObserver(changed).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
}

function failed(kind: string, source: string, detail: string, note: string) {
  const box = document.createElement('div');
  box.className = `widget widget-${kind} widget-failed`;
  const message = document.createElement('p');
  message.className = 'widget-note';
  message.textContent = detail ? `${note} (${detail})` : note;
  const pre = document.createElement('pre');
  pre.textContent = source;
  box.append(message, pre);
  return box;
}

/** A figure from a source page (ADR 0019), as the host describes it. */
type Figure = { id: string; label: string; caption: string; description: string; page: number; ref: Ref; title: string; image_url: string | null };
const figures = new Map<string, Figure | { error: string }>();
const FIGURE = /^fig-[0-9a-f]{10}$/;

function sourceFigure(id: string): Figure | { error: string } | undefined {
  const known = figures.get(id);
  if (known) return known;
  figures.set(id, { error: '' }); // loading: shown as source until ready, never requested twice
  fetch(reader.url(`/figures/${id}`))
    .then(async (response) => {
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error?.message ?? `Request failed (${response.status})`);
      figures.set(id, data as Figure);
    })
    .catch((error) => figures.set(id, { error: String((error as Error)?.message ?? error) }))
    .then(changed);
  return undefined;
}

/** The figure cropped from its page, with its label, caption and a citation button that opens the page (wired by the caller). */
function drawFigure(figure: Figure, page: string) {
  const box = document.createElement('figure');
  box.className = 'widget widget-figure';
  if (figure.image_url) {
    const image = document.createElement('img');
    image.src = site(figure.image_url);
    image.alt = figure.description;
    image.loading = 'lazy';
    box.append(image);
  }
  const caption = document.createElement('figcaption');
  if (figure.label) {
    const label = document.createElement('strong');
    label.textContent = figure.label;
    caption.append(label, ' ');
  }
  // Without the crop, the description stands in for the picture.
  caption.append(figure.caption || (figure.image_url ? '' : figure.description), ' ');
  const cite = document.createElement('button');
  cite.type = 'button';
  cite.className = 'citation';
  cite.dataset.ref = JSON.stringify(figure.ref);
  cite.textContent = page;
  cite.title = figure.title;
  caption.append(cite);
  box.append(caption);
  return box;
}

export type Notes = { plot: string; figure: string; page: (n: number) => string };

/** Replaces each finished ```plot or ```figure block in `root` with its widget. `open`: the text ends inside a fence
 * still streaming. */
export function drawWidgets(root: DocumentFragment, open: boolean, notes: Notes) {
  const blocks = [...root.querySelectorAll('pre > code')];
  blocks.forEach((code, index) => {
    const language = [...code.classList].find((c) => c.startsWith('language-'))?.slice(9).toLowerCase() ?? '';
    const streaming = open && index === blocks.length - 1;
    const pre = code.parentElement!;
    const source = code.textContent ?? '';
    if (language === 'figure') {
      if (streaming) return;
      const id = source.trim();
      if (!FIGURE.test(id)) {
        pre.replaceWith(failed('figure', source, '', notes.figure));
        return;
      }
      const figure = sourceFigure(id);
      if (figure && 'id' in figure) pre.replaceWith(drawFigure(figure, notes.page(figure.page)));
      else if (figure?.error) pre.replaceWith(failed('figure', source, figure.error, notes.figure));
      return;
    }
    if (language !== 'plot' || streaming) return;
    try {
      const box = document.createElement('div');
      box.className = 'widget widget-plot';
      box.innerHTML = drawPlot(source);
      pre.replaceWith(box);
    } catch (error) {
      pre.replaceWith(failed('plot', source, (error as Error).message, notes.plot));
    }
  });
}

/** True when `text` ends inside an unclosed ``` or ~~~ fence. */
export function endsInFence(text: string) {
  let fence: string | null = null;
  for (const line of text.split('\n')) {
    const match = line.match(/^ {0,3}(`{3,}|~{3,})/);
    if (!match) continue;
    if (fence === null) fence = match[1];
    else if (match[1][0] === fence[0] && match[1].length >= fence.length && !line.slice(line.indexOf(match[1]) + match[1].length).trim()) fence = null;
  }
  return fence !== null;
}
