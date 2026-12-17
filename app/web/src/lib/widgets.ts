// Teaching widgets (ADR 0013), the part this page carries: plots, and chemistry in formulas (mhchem). Diagrams,
// highlighted code, Python cells and source figures stay plain code blocks until their lanes bring them over. A library
// loads on first use; when it is ready, subscribers render again.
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

export type Notes = { plot: string };

/** Replaces each finished ```plot block in `root` with its plot. `open`: the text ends inside a fence still streaming. */
export function drawWidgets(root: DocumentFragment, open: boolean, notes: Notes) {
  const blocks = [...root.querySelectorAll('pre > code')];
  blocks.forEach((code, index) => {
    const language = [...code.classList].find((c) => c.startsWith('language-'))?.slice(9).toLowerCase() ?? '';
    if (language !== 'plot' || (open && index === blocks.length - 1)) return;
    const pre = code.parentElement!;
    const source = code.textContent ?? '';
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
