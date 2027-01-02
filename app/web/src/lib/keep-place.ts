// Keeps the learner's place while the reading column changes width: the side panel opens, closes or is resized, or the
// route folds. Lines wrap anew then, so everything below them moves. The browser's own scroll anchoring makes up for
// that only some of the time (not once the column has been scrolled since the panel opened, and never in Safari).
import { stage } from './stage';

/** A point of the page and where it is held, in pixels below the stage's top edge. `measure` says where it is now, or
 * null once it has left the page. */
type Held = { measure: () => number | null; at: number };

/** Long enough for the panel's and the route's slide (`--move`) on a slow machine. */
const HOLD = 600;
const INPUTS = ['wheel', 'touchmove', 'keydown'];

let held: Held | null = null;
let stop: (() => void) | null = null;

const below = (clientY: number) => clientY - stage()!.getBoundingClientRect().top;

/** The learner was just brought to this passage: it is what stays put, for as long as it is where they left it. */
export function placeIs(range: Range) {
  const measure = () => (stage() && range.getClientRects().length ? below(range.getBoundingClientRect().top) : null);
  const at = measure();
  held = at === null ? null : { measure, at };
}

/** The innermost block a third of the way down the view, and how far through it that line is. */
function readingLine(): Held | null {
  const column = document.getElementById('main');
  const view = stage();
  if (!column || !view?.contains(column)) return null;
  const at = view.clientHeight / 3;
  let block: Element = column;
  for (;;) {
    let next: Element | null = null;
    for (const child of block.children) {
      const box = child.getBoundingClientRect();
      if (!box.height || below(box.top) > at || getComputedStyle(child).display.startsWith('inline')) continue;
      next = child;
      if (below(box.bottom) >= at) break;
    }
    if (!next) break;
    block = next;
  }
  const box = block.getBoundingClientRect();
  if (!box.height) return null;
  const into = at - below(box.top);
  const through = Math.min(1, Math.max(0, into / box.height));
  // In a gap between blocks the line is a few pixels past the end of the one above it.
  const past = into - through * box.height;
  const measure = () => {
    if (!block.isConnected) return null;
    const now = block.getBoundingClientRect();
    return now.height ? below(now.top) + through * now.height + past : null;
  };
  return { measure, at };
}

/** Call before the reading column changes width: holds the place until the change has played out, the learner scrolls,
 * or the page is sent elsewhere. */
export function keepPlace() {
  // One change can bring on another (the panel opens, so the route folds) before the page is back in place: what was
  // held stays held.
  const holding = !!stop;
  stop?.();
  const view = stage();
  if (!view) return;
  // Unless the learner has moved on, it is still the last place, so closing the panel undoes exactly what opening did.
  const now = held?.measure() ?? null;
  if (!held || now === null || (!holding && Math.abs(now - held.at) > 2)) held = readingLine();
  const place = held;
  if (!place) return;
  const observer = new ResizeObserver(() => {
    const now = place.measure();
    if (now === null) return letGo();
    if (Math.abs(now - place.at) > 0.5) view.scrollTo({ top: view.scrollTop + now - place.at, behavior: 'instant' });
  });
  observer.observe(view);
  const column = document.getElementById('main');
  if (column) observer.observe(column);
  const timer = setTimeout(letGo, HOLD);
  for (const input of INPUTS) addEventListener(input, letGo, { capture: true, passive: true });
  stop = () => {
    stop = null;
    observer.disconnect();
    clearTimeout(timer);
    for (const input of INPUTS) removeEventListener(input, letGo, true);
  };
}

/** The page is being scrolled somewhere else: stops holding the place. */
export function letGo() {
  stop?.();
}
