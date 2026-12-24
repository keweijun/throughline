// Teaching widgets (ADR 0013): fenced code blocks drawn as diagrams, plots, source figures or highlighted code,
// runnable Python cells, and chemistry in formulas. Every widget renders in every course; a course's add-on selection
// only changes what the teacher is told. Libraries load on first use, so a course that never draws a diagram never
// downloads Mermaid. Drawing is synchronous from caches: when a library or an asynchronous drawing becomes ready,
// subscribers render again.
import DOMPurify from 'dompurify';
import { site } from './base';
import { locale, t } from './i18n.svelte';
import { reader, type Ref } from './reader.svelte';
import { drawPlot } from './plot';
import './python-cell';

type HighlightJs = typeof import('highlight.js').default;
type Mermaid = typeof import('mermaid').default;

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

function loader<T>(load: () => Promise<T>) {
  let value: T | undefined;
  let started = false;
  return () => {
    if (!started) {
      started = true;
      load().then((loaded) => {
        value = loaded;
        changed();
      }, (error) => console.error('A widget library failed to load', error));
    }
    return value;
  };
}

const highlighter = loader<HighlightJs>(() => import('highlight.js/lib/common').then((m) => m.default));
const mermaidLibrary = loader<Mermaid>(() => import('mermaid').then((m) => m.default));
const mhchem = loader(() => import('katex/contrib/mhchem').then(() => true));

/** True once mhchem is ready for `tex`; until then a formula using \ce or \pu waits for it. */
export function chemistryReady(tex: string) {
  return !/\\(ce|pu)\b/.test(tex) || mhchem() === true;
}

export function scheme(): 'light' | 'dark' {
  const theme = document.documentElement.dataset.theme;
  return theme === 'dark' || (theme !== 'light' && matchMedia('(prefers-color-scheme: dark)').matches) ? 'dark' : 'light';
}

if (typeof window !== 'undefined') {
  new MutationObserver(changed).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', changed);
}

/** A theme color as the browser resolves it, so Mermaid can compute shades from it. */
function color(variable: string) {
  const probe = document.createElement('span');
  probe.style.color = `var(${variable})`;
  document.body.append(probe);
  const value = getComputedStyle(probe).color;
  probe.remove();
  return value;
}

type Drawing = { svg: string } | { error: string };
const diagrams = new Map<string, Drawing>();
const DIAGRAM_CACHE = 200;
let rendering = Promise.resolve();
let sequence = 0;

function diagram(source: string): Drawing | undefined {
  const mermaid = mermaidLibrary();
  const key = scheme() + '\u0000' + source;
  const known = diagrams.get(key);
  if (known || !mermaid) return known;
  diagrams.set(key, { error: '' }); // drawing: shown as source until ready, never queued twice
  rendering = rendering.then(async () => {
    let drawing: Drawing;
    try {
      mermaid.initialize({
        startOnLoad: false, securityLevel: 'strict', suppressErrorRendering: true, theme: 'base', htmlLabels: false,
        fontFamily: getComputedStyle(document.body).fontFamily,
        themeVariables: {
          darkMode: scheme() === 'dark', fontSize: '15px', background: color('--sheet'), primaryColor: color('--accent-wash'),
          primaryTextColor: color('--ink'), primaryBorderColor: color('--accent'), secondaryColor: color('--raised'),
          tertiaryColor: color('--ground'), lineColor: color('--pencil'), textColor: color('--ink'), noteBkgColor: color('--caution-wash'),
          noteTextColor: color('--ink'), noteBorderColor: color('--caution'), edgeLabelBackground: color('--sheet'),
        },
      });
      const { svg } = await mermaid.render(`diagram-${++sequence}`, source);
      drawing = { svg: DOMPurify.sanitize(svg, { USE_PROFILES: { svg: true, svgFilters: true }, ADD_TAGS: ['style'] }) };
    } catch (error) {
      drawing = { error: String((error as Error)?.message ?? error).split('\n')[0].replace(/:$/, '') };
    }
    if (diagrams.size >= DIAGRAM_CACHE) diagrams.delete(diagrams.keys().next().value!);
    diagrams.set(key, drawing);
    changed();
  });
  return undefined;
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
type Figure = { id: string; label: string; caption: string; description: string; page: number; ref: Ref; title: string; image_url: string | null; aspect?: number | null };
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
    // The picture keeps its place while it loads (its shape is known), so the lesson does not jump when it arrives;
    // a soft placeholder shows until then, and the description if it never loads.
    const frame = document.createElement('div');
    frame.className = 'figure-frame loading';
    // Another figure gets a frame of its own when the text is drawn again: this one follows its own picture's loading.
    frame.dataset.figure = figure.id;
    if (figure.aspect) frame.style.setProperty('--aspect', String(figure.aspect));
    const image = document.createElement('img');
    image.alt = figure.description;
    image.loading = 'lazy';
    image.decoding = 'async';
    image.addEventListener('load', () => frame.classList.remove('loading'), { once: true });
    image.addEventListener('error', () => {
      frame.classList.remove('loading');
      frame.classList.add('failed');
      frame.dataset.alt = figure.description;
    }, { once: true });
    image.src = site(figure.image_url);
    frame.append(image);
    box.append(frame);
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

function figure(kind: string, html: string) {
  const box = document.createElement('div');
  box.className = `widget widget-${kind}`;
  box.innerHTML = html;
  return box;
}

export type Notes = { diagram?: string; plot: string; figure: string; page: (n: number) => string };

/**
 * Replaces each finished fenced code block in `root` with its widget: a Mermaid diagram, a plot, a source figure, a
 * runnable Python cell, or highlighted code.
 * `open` is true when the text ends inside a fence that is still streaming; its block stays plain until it closes.
 */
export function drawWidgets(root: DocumentFragment, open: boolean, notes: Notes) {
  const blocks = [...root.querySelectorAll('pre > code')];
  blocks.forEach((code, index) => {
    const language = [...code.classList].find((c) => c.startsWith('language-'))?.slice(9).toLowerCase() ?? '';
    const streaming = open && index === blocks.length - 1;
    const pre = code.parentElement!;
    const source = code.textContent ?? '';
    if (language === 'mermaid') {
      if (streaming) return;
      const drawing = diagram(source.trim());
      if (drawing && 'svg' in drawing) pre.replaceWith(figure('diagram', drawing.svg));
      else if (drawing?.error) pre.replaceWith(failed('diagram', source, drawing.error, notes.diagram ?? t("Couldn't draw this diagram")));
    } else if (language === 'plot') {
      if (streaming) return;
      try {
        pre.replaceWith(figure('plot', drawPlot(source)));
      } catch (error) {
        pre.replaceWith(failed('plot', source, (error as Error).message, notes.plot));
      }
    } else if (language === 'figure') {
      if (streaming) return;
      const id = source.trim();
      if (!FIGURE.test(id)) {
        pre.replaceWith(failed('figure', source, '', notes.figure));
        return;
      }
      const fig = sourceFigure(id);
      if (fig && 'id' in fig) pre.replaceWith(drawFigure(fig, notes.page(fig.page)));
      else if (fig?.error) pre.replaceWith(failed('figure', source, fig.error, notes.figure));
    } else if (language === 'python-run') {
      if (streaming) return;
      // The cell keeps its editor in a shadow root; the language attribute redraws its labels when the language changes.
      const cell = document.createElement('python-cell');
      cell.setAttribute('source', source.replace(/\n$/, ''));
      cell.setAttribute('data-language', locale.language);
      pre.replaceWith(cell);
    } else if (language && language !== 'text' && language !== 'plaintext') {
      const hljs = highlighter();
      if (!hljs) return;
      if (!hljs.getLanguage(language)) return;
      // highlight.js escapes the source; its markup is only spans with token classes.
      code.innerHTML = hljs.highlight(source, { language, ignoreIllegals: true }).value;
      code.classList.add('hljs');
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
