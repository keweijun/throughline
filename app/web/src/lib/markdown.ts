// Today's renderer (web/src/lib/markdown.ts), with the widgets this page carries (lib/widgets.ts): Markdown, KaTeX,
// callouts and citations, patched in place while a reply streams.
import { duration, easing } from './motion';
import { t, locale, type Language } from './i18n.svelte';
import DOMPurify from 'dompurify';
import katex from 'katex';
import { marked } from 'marked';
import { chemistryReady, drawWidgets, endsInFence, subscribe } from './widgets';
import { scrollStage, stageScroll } from './stage';

import type { Ref } from './reader.svelte';

const MATH = /(```[\s\S]*?```|`[^`\n]*`)|(\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\]|\\\(([\s\S]+?)\\\)|\$([^$\n]+?)\$)/g;
const CITATION = /\[(?:Source|来源)\s+([^\s/\]]+)\s*\/\s*([^\]\s]+)\]/g;
// Structured blocks a teacher reply ends with; the host reads them and the learner never sees them.
const DECISION = /<teaching-decision>[\s\S]*$|\s*<lesson-step>[\s\S]*$/;
// The lesson-step block written as a JSON code block without its tag, as the host reads it (core/teach/reply.ts).
const STEP_FENCE = /\s*^```(?:json|lesson-step)?[ \t]*\n\s*(\{\s*"(?:title|remaining|check|key_points|concepts)"\s*:(?:(?!\n[ \t]*```)[\s\S])*)\n[ \t]*```[ \t]*(?=\s*(?:<[a-z]+-[a-z]+>|$(?![\s\S])))/m;
// The code block a text being written ends in, while it could still become one.
const STEP_FENCE_OPEN = /\s*^```(?:[a-z-]*|(?:json|lesson-step)?[ \t]*\n\s*(?:\{\s*(?:"[a-z_]*|"(?:title|remaining|check|key_points|concepts)"(?:(?!\n[ \t]*```)[\s\S])*)?)?)$(?![\s\S])/m;
// The teacher's course memory note (ADR 0010), suggested course change, key points (ADR 0024) and a drill's questions
// and Studio offer (ADR 0025), wherever they are and while they are still streaming.
const MEMORY = /\s*<(course-memory|course-change|key-points|drill-questions|studio-request)>[\s\S]*?(<\/\1>|$)/g;
// DOMPurify's own rule for link targets, which also lets through the file links Codex writes (`file:` URLs and Windows
// drive paths); every link but a web link is taken apart after sanitizing, so none stays a link the browser follows.
const URI = /^(?:(?:(?:f|ht)tps?|mailto|tel|callto|sms|cid|xmpp|matrix|file|concept):|[a-z]:[\\/]|[^a-z]|[a-z+.\-]+(?:[^a-z+.\-:]|$))/i;
// A line after a file's path, as Codex writes one: `notes.md:12`, `notes.md:12:3-14` or `notes.md#L12`.
const FILE_LINE = [/^(.*?):(\d+)(?::\d+)?(?:[-–]\d+(?::\d+)?)?$/, /^(.*?)#L(\d+)(?:C\d+)?(?:-L\d+(?:C\d+)?)?$/];

// Delimiters, by the group of MATH that holds a formula's TeX: $$…$$, \[…\], \(…\) and $…$.
const DELIMITER = { 3: 2, 4: 2, 5: 2, 6: 1 } as const;

/** A file on this computer that a link names, as Codex links one in a reply. */
export type FileLink = { path: string; line?: number };

/** The file a link's target names, by Codex's own rules; null for a web link, an anchor or anything else. */
export function fileLink(href: string): FileLink | null {
  let path = href.trim();
  if (/^file:/i.test(path)) {
    try {
      const url = new URL(path);
      path = (url.host ? `//${url.host}` : '') + url.pathname.replace(/^\/(?=[a-z]:)/i, '');
    } catch {
      return null;
    }
  } else if (/^[a-z][a-z0-9+.-]+:|^(?:www\.|#|\?)/i.test(path)) return null;
  let line: number | undefined;
  for (const pattern of FILE_LINE) {
    const match = path.match(pattern);
    if (match?.[1]) {
      [path, line] = [match[1], Number(match[2])];
      break;
    }
  }
  try {
    path = decodeURIComponent(path);
  } catch {
    return null;
  }
  const absolute = /^\/(?!\/)|^[a-z]:[\\/]|^(?:\\\\|\/\/)[^\\/]+[\\/]|^~[\\/]/i.test(path);
  // Without a line or a full path, only a name with an extension reads as a file (not `Overview` or `v1.2`).
  if (!absolute && !line && !/(?:^|[\\/])[^\\/]+\.(?!\d+$)[^\\/.]+$/.test(path)) return null;
  return line ? { path, line } : { path };
}

/** What a teacher reply shows the learner: without the structured blocks the host reads, whole or still being written. */
export function shownText(text: string, streaming = false) {
  const shown = text.replace(MEMORY, '').replace(DECISION, '').replace(STEP_FENCE, (block, json: string) => (/"remaining"\s*:\s*\[/.test(json) ? '' : block));
  return streaming && endsInFence(shown) ? shown.replace(STEP_FENCE_OPEN, '') : shown;
}

/** The closed formulas in a text, as the renderer finds them: each one's TeX, where it sits, and whether it is display math. */
export function mathSpans(text: string) {
  const spans: { from: number; tex: string; display: boolean }[] = [];
  for (const m of text.matchAll(MATH)) {
    if (m[1] !== undefined) continue;
    const group = ([3, 4, 5, 6] as const).find((g) => m[g] !== undefined)!;
    spans.push({ from: m.index + DELIMITER[group], tex: m[group]!, display: group === 3 || group === 4 });
  }
  return spans;
}

/** Whether `pos` is inside a formula: a closed one, or one opened before it and not closed yet (as while it is typed). */
export function inMath(text: string, pos: number) {
  let last = 0;
  for (const m of text.matchAll(MATH)) {
    const end = m.index + m[0].length;
    if (m.index >= pos) break;
    if (end > pos) {
      if (m[1] !== undefined) return false;
      const group = ([3, 4, 5, 6] as const).find((g) => m[g] !== undefined)!;
      return pos >= m.index + DELIMITER[group] && pos <= end - DELIMITER[group];
    }
    last = end;
  }
  // Nothing after the last closed span is closed, so its first opener decides: code, or math still being written. An
  // inline $ only reaches to the end of its line.
  const tail = text.slice(last, pos);
  const opener = /`|\$\$|\\\[|\\\(|\$/.exec(tail);
  if (!opener || opener[0] === '`') return false;
  return opener[0] !== '$' || !tail.slice(opener.index).includes('\n');
}

/**
 * A formula's TeX without the quote markers of the blockquote (or callout) it sits in: a formula over several lines
 * repeats them on each line, and they belong to the Markdown, not to the TeX. Only as many as the formula's first line
 * has are taken off, so a `>` the TeX itself starts a line with stays.
 */
function unquoted(tex: string, text: string, offset: number) {
  if (!tex.includes('\n')) return tex;
  const prefix = /^[ \t]*((?:>[ \t]?)*)/.exec(text.slice(text.lastIndexOf('\n', offset - 1) + 1, offset))![1];
  const depth = prefix.split('>').length - 1;
  if (!depth) return tex;
  const marker = new RegExp(`\\n[ \\t]*(?:>[ \\t]?){0,${depth}}`, 'g');
  return tex.replace(marker, '\n');
}

function formula(item: { tex: string; display: boolean }) {
  const span = document.createElement('span');
  span.dataset.tex = item.tex;
  try {
    // A chemistry formula shows as TeX until mhchem has loaded, rather than as an error.
    if (chemistryReady(item.tex)) katex.render(item.tex, span, { displayMode: item.display, throwOnError: false, trust: false, maxExpand: 1000, maxSize: 20 });
    else span.textContent = item.tex;
  } catch {
    span.textContent = item.tex;
  }
  return span;
}

/** Studio's short question labels are plain text except for formulas. Never put Markdown links inside a radio label. */
export function questionText(node: HTMLElement, value: string) {
  function update(text: string) {
    node.replaceChildren();
    let start = 0;
    for (const m of text.matchAll(MATH)) {
      if (m[1] !== undefined) continue;
      node.append(text.slice(start, m.index), formula({ tex: m[3] ?? m[4] ?? m[5] ?? m[6], display: false }));
      start = m.index + m[0].length;
    }
    node.append(text.slice(start));
  }
  update(value);
  return { update };
}

function parse(text: string, breaks = false): DocumentFragment {
  const math: { tex: string; display: boolean }[] = [];
  const token = 'MATH' + crypto.randomUUID().replaceAll('-', '');
  const prepared = text.replace(MATH, (whole, code, _expr, a, b, c, d, offset: number) => {
    if (code) return code;
    math.push({ tex: unquoted(a ?? b ?? c ?? d, text, offset), display: a !== undefined || b !== undefined });
    return token + (math.length - 1) + 'END';
  });
  const fragment = DOMPurify.sanitize(marked.parse(prepared, { async: false, breaks }) as string, {
    RETURN_DOM_FRAGMENT: true,
    USE_PROFILES: { html: true },
    FORBID_TAGS: ['img', 'style', 'iframe', 'form', 'input', 'button', 'video', 'audio'],
    FORBID_ATTR: ['style', 'id'],
    ALLOW_DATA_ATTR: false,
    ALLOWED_URI_REGEXP: URI,
  })!;
  replaceText(fragment, new RegExp(token + '(\\d+)END', 'g'), (match) => {
    const item = math[Number(match[1])];
    return formula(item);
  });
  drawWidgets(fragment, endsInFence(text), { plot: t("Couldn't draw this plot"), figure: t("Couldn't show this figure"), page: (number) => t('p. {number}', { number }) });
  markCallouts(fragment);
  // Web links open in a new tab. A link to a file keeps its path for a view that can open it (`onFile`); any other link
  // (an in-page anchor, whose ids are stripped, or mail) has nowhere to go, so it reads as the plain text it is.
  for (const link of fragment.querySelectorAll('a')) {
    const href = link.getAttribute('href') ?? '';
    if (/^https?:\/\//i.test(href)) {
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      continue;
    }
    // A concept link (`[text](concept:<id>)`) becomes a button the concept's card opens from (ConceptCard).
    const concept = /^concept:([a-z0-9][a-z0-9-]*)$/.exec(href);
    if (concept) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'concept-link';
      button.dataset.concept = concept[1];
      button.append(...link.childNodes);
      link.replaceWith(button);
      continue;
    }
    const file = fileLink(href);
    if (!file) {
      link.replaceWith(...link.childNodes);
      continue;
    }
    const span = document.createElement('span');
    span.className = 'file-link';
    span.dataset.file = JSON.stringify(file);
    span.title = file.line ? t('{path}, line {line}', { path: file.path, line: file.line }) : file.path;
    span.append(...link.childNodes);
    link.replaceWith(span);
  }
  return fragment;
}

// Callout titles by language; "Note" alone would take the translation of a learner's note. Unlike GitHub, caution is
// milder than warning, as on safety signs (ADR 0013).
const CALLOUTS = {
  note: { en: 'Note', 'zh-CN': '说明' }, tip: { en: 'Tip', 'zh-CN': '提示' }, important: { en: 'Important', 'zh-CN': '重点' },
  caution: { en: 'Caution', 'zh-CN': '注意' }, warning: { en: 'Warning', 'zh-CN': '警告' },
} as const;

/** GitHub-style callouts: a blockquote whose first line is [!NOTE], [!TIP], [!IMPORTANT], [!WARNING] or [!CAUTION]. */
function markCallouts(fragment: DocumentFragment) {
  for (const quote of fragment.querySelectorAll('blockquote')) {
    const first = quote.firstElementChild;
    const marker = first?.tagName === 'P' ? first.firstChild : null;
    const match = marker?.nodeType === Node.TEXT_NODE ? marker.textContent!.match(/^\s*\[!(note|tip|important|warning|caution)\][ \t]*\n?/i) : null;
    if (!match) continue;
    const kind = match[1].toLowerCase() as keyof typeof CALLOUTS;
    marker!.textContent = marker!.textContent!.slice(match[0].length);
    if (marker!.nextSibling?.nodeName === 'BR') marker!.nextSibling.remove();
    if (!first!.textContent!.trim() && !first!.querySelector('*')) first!.remove();
    quote.classList.add('callout', `callout-${kind}`);
    const title = document.createElement('p');
    title.className = 'callout-title';
    title.textContent = CALLOUTS[kind][locale.language];
    quote.prepend(title);
  }
}

function replaceText(root: Node, pattern: RegExp, build: (match: RegExpExecArray) => Node, skip = 'code,pre,.katex,.widget') {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const texts: Text[] = [];
  while (walker.nextNode()) {
    const node = walker.currentNode as Text;
    if (!node.parentElement?.closest(skip)) texts.push(node);
  }
  for (const node of texts) {
    const value = node.textContent ?? '';
    const result = document.createDocumentFragment();
    let last = 0;
    let match: RegExpExecArray | null;
    pattern.lastIndex = 0;
    while ((match = pattern.exec(value))) {
      result.append(value.slice(last, match.index), build(match));
      last = pattern.lastIndex;
    }
    if (last) {
      result.append(value.slice(last));
      node.replaceWith(result);
    }
  }
}

/** A link to a file becomes a button that opens it, where the view can; elsewhere it stays text naming the file. */
function linkFiles(fragment: DocumentFragment, onFile?: (file: FileLink, button: HTMLElement) => void) {
  if (!onFile) return;
  for (const span of fragment.querySelectorAll<HTMLElement>('span.file-link')) {
    const file = JSON.parse(span.dataset.file!) as FileLink;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'file-link';
    button.title = span.title;
    button.append(...span.childNodes);
    button.addEventListener('click', () => onFile(file, button));
    span.replaceWith(button);
  }
}

/** A source figure's page opens in the reader; where nothing can open it, the page stays a plain label. */
function linkFigures(fragment: DocumentFragment, onSource?: (ref: Ref) => void) {
  for (const button of fragment.querySelectorAll<HTMLButtonElement>('.widget-figure button.citation')) {
    const ref = JSON.parse(button.dataset.ref!) as Ref;
    if (!onSource) {
      const label = document.createElement('span');
      label.className = 'figure-page';
      label.textContent = button.textContent;
      button.replaceWith(label);
      continue;
    }
    button.setAttribute('aria-label', t('View source {location}', { location: labelFor(ref) }));
    button.addEventListener('click', () => onSource(ref));
  }
}

function linkCitations(fragment: DocumentFragment, refs: Ref[], onSource?: (ref: Ref) => void) {
  replaceText(fragment, CITATION, (match) => {
    const ref = refs.find((r) => r.source_id === match[1] && r.unit_id === match[2]);
    if (!ref || !onSource) {
      const pending = document.createElement('span');
      pending.className = 'citation citation-missing';
      pending.title = t('This citation does not match a registered source location');
      pending.textContent = t('source unverified');
      return pending;
    }
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'citation';
    button.dataset.ref = JSON.stringify(ref);
    button.textContent = labelFor(ref);
    button.title = t('Open the cited source');
    button.setAttribute('aria-label', t('View source {location}', { location: labelFor(ref) }));
    button.addEventListener('click', () => onSource(ref));
    return button;
  });
}

export function labelFor(ref: Ref) {
  const page = ref.unit_id.match(/^page-(\d+)$/);
  const line = ref.unit_id.match(/^line-(\d+)$/);
  return page ? t('p. {number}', { number: page[1] }) : line ? t('line {number}', { number: line[1] }) : ref.unit_id;
}

/** True when the text contains math the renderer would typeset, ignoring code. */
export function hasMath(text: string) {
  return [...text.matchAll(MATH)].some((match) => match[2] !== undefined);
}

/** Which elements are passage areas (ADR 0029): one declared with `use:passage`, a lesson or a source page. */
export const PASSAGE_AREAS = '[data-passage], .lesson-body, [data-source-label]';

export type MarkdownOptions = {
  /**
   * Whether this is teaching text in a passage area, which the learner can select to ask about (and, where it has a place
   * to keep them, highlight and note), or text that offers none: their own writing, the app's, or a preview of text shown
   * in full elsewhere (ADR 0029). Required, so that new text says which it is.
   */
  passage: boolean;
  language?: Language;
  text: string;
  breaks?: boolean;
  refs?: Ref[];
  onSource?: (ref: Ref) => void;
  /** Opens a file the text links to; without it, file links read as text. */
  onFile?: (file: FileLink, button: HTMLElement) => void;
  /** The text is still streaming: re-render at most once per animation frame. */
  streaming?: boolean;
};

/** Fired on a block after the Markdown action has patched it, so overlays such as highlights can re-measure. */
export const RENDERED = 'markdown-rendered';

// An element's attributes as they were drawn. The page changes some afterwards (a picture that has loaded, a concept the
// graph knows, a highlighted formula), which must not make the element look like a different one.
const drawn = new WeakMap<Element, string>();
const attributes = (element: Element) => JSON.stringify([...element.attributes].map((a) => [a.name, a.value]));

function remember(node: Node) {
  if (!(node instanceof Element)) return;
  drawn.set(node, attributes(node));
  // Nothing changes the inside of a formula or a drawing, and they hold most of a lesson's elements.
  if (!node.matches('[data-tex], svg')) for (const child of node.children) remember(child);
}

/**
 * Makes `old` show what `next` does, keeping every element that is still the same one: a picture is not loaded again, a
 * card stays open on the link under the pointer, and selected text stays selected while the text after it is written.
 */
function patch(old: ChildNode, next: ChildNode) {
  if (old.isEqualNode(next)) return;
  if (old instanceof Text && next instanceof Text) {
    // Only what follows the common start is replaced, so a selection before it holds.
    let same = 0;
    while (same < old.length && old.data[same] === next.data[same]) same++;
    old.replaceData(same, old.length - same, next.data.slice(same));
  } else if (old instanceof Element && next instanceof Element && old.nodeName === next.nodeName && (drawn.get(old) ?? attributes(old)) === attributes(next)) {
    patchChildren(old, next);
  } else {
    remember(next);
    old.replaceWith(next);
  }
}

function patchChildren(node: Element, from: ParentNode & Node, added?: (child: ChildNode) => void) {
  const incoming = [...from.childNodes];
  incoming.forEach((child, index) => {
    const old = node.childNodes[index];
    if (old) return patch(old, child);
    remember(child);
    node.append(child);
    added?.(child);
  });
  while (node.childNodes.length > incoming.length) node.lastChild!.remove();
}

/** Renders sanitized Markdown, patching only what changed so streaming keeps pictures, open cards, selections and scroll. */
export function render(node: HTMLElement, { text, breaks = false, refs = [], onSource, onFile, streaming }: MarkdownOptions) {
  const shown = shownText(text, streaming);
  const key = locale.language + breaks + shown + '\u0000' + refs.map((r) => r.source_id + r.unit_id).join();
  if (node.dataset.key === key) return;
  const fragment = parse(shown, breaks);
  linkCitations(fragment, refs, onSource);
  linkFigures(fragment, onSource);
  linkFiles(fragment, onFile);
  // Patching blocks in place can move the reading column; the first render into an empty node patches nothing, and
  // reading the scroll position after it would force a layout of the whole page (most of a long lesson's cost on a
  // slow machine), so the browser's scroll anchoring keeps the place then.
  const first = !node.hasChildNodes();
  const scrollY = first ? 0 : stageScroll();
  patchChildren(node, fragment, (child) => {
    // Only soften the arrival of a new block. Replaying a fade on each token makes a sentence flicker.
    if (streaming && child instanceof HTMLElement && duration('quick')) {
      child.animate([{ opacity: 0.65 }, { opacity: 1 }], { duration: duration('quick'), easing: easing('out') });
    }
  });
  node.dataset.key = key;
  if (!first && stageScroll() !== scrollY) scrollStage(scrollY);
  node.dispatchEvent(new CustomEvent(RENDERED));
}

// Mounted Markdown and its latest options, rendered again when a widget finishes drawing or the theme changes.
const live = new Map<HTMLElement, MarkdownOptions>();
subscribe(() => {
  for (const [node, options] of live) {
    delete node.dataset.key;
    render(node, options);
  }
});

export function markdown(node: HTMLElement, options: MarkdownOptions) {
  let frame = 0;
  let latest = options;
  render(node, options);
  // Teaching text said to be in a passage area must be in one, or selecting it would offer nothing.
  if (options.passage) requestAnimationFrame(() => {
    if (node.isConnected && !node.closest(PASSAGE_AREAS)) throw new Error('Teaching text outside a passage area (ADR 0029): add use:passage around it');
  });
  live.set(node, options);
  return {
    update(next: MarkdownOptions) {
      latest = next;
      live.set(node, next);
      // Streaming text arrives in many small deltas; parsing and typesetting each one would block the page.
      if (next.streaming) {
        frame ||= requestAnimationFrame(() => {
          frame = 0;
          render(node, latest);
        });
        return;
      }
      cancelAnimationFrame(frame);
      frame = 0;
      render(node, next);
    },
    destroy() {
      live.delete(node);
      cancelAnimationFrame(frame);
    },
  };
}

