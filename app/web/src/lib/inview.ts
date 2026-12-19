// Whether an element is near the reading column's view: lessons are typeset only once they come within about a screen
// of it, so opening a section with many long lessons costs what is on screen, not the whole section.
import { stage } from './stage';

let observer: IntersectionObserver | null = null;
let root: Element | null = null;
const waiting = new Map<Element, () => void>();
let drawAll = false;

/** Draws everything now and from here on until `false`: while a reload's scroll spot is restored. */
export function drawEverything(on: boolean) {
  drawAll = on;
  if (!on) return;
  for (const [element, near] of [...waiting]) {
    waiting.delete(element);
    observer?.unobserve(element);
    near();
  }
}

function shared(): IntersectionObserver {
  const current = stage();
  if (observer && root === current) return observer;
  observer?.disconnect();
  root = current;
  observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        const near = waiting.get(entry.target);
        waiting.delete(entry.target);
        observer!.unobserve(entry.target);
        near?.();
      }
    },
    // A screen above and below: what a scroll of a page or two will show is ready before it arrives.
    { root: current, rootMargin: '100% 0px 100% 0px' },
  );
  for (const element of waiting.keys()) observer.observe(element);
  return observer;
}

/** Calls `near` once, when `element` first comes within about a screen of the view. Returns a function that stops
 * watching. */
export function whenNear(element: Element, near: () => void): () => void {
  // A reload that returns to a scroll spot draws the page at once, so the spot's anchor (a lesson, the exercises) is
  // there and has its height when the page scrolls to it.
  if (drawAll) {
    near();
    return () => {};
  }
  waiting.set(element, near);
  shared().observe(element);
  return () => {
    waiting.delete(element);
    observer?.unobserve(element);
  };
}
