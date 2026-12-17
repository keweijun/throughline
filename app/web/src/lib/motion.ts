import { prefersReducedMotion } from 'svelte/motion';
import type { TransitionConfig } from 'svelte/transition';

// CSS, Svelte transitions and Web Animations all read the same millisecond and cubic-bezier tokens.
// Read once each: reading a computed style while the page has changes not yet laid out makes the browser recalculate
// the style of the whole page first, which on a slow machine costs more than the change itself.
const tokens = getComputedStyle(document.documentElement);
const read = new Map<string, string>();
function token(name: string) {
  let value = read.get(name);
  if (value === undefined) read.set(name, (value = tokens.getPropertyValue(name).trim()));
  return value;
}

export function duration(name: 'quick' | 'settle' | 'leave' | 'move' | 'highlight') {
  if (prefersReducedMotion.current) return 0;
  // The production CSS optimizer can serialize 160ms as .16s. Both timers and Web Animations need ms.
  const value = token('--' + name);
  return parseFloat(value) * (value.endsWith('ms') ? 1 : 1000);
}

export function easing(name: 'out' | 'in' | 'in-out') {
  return token('--ease-' + name);
}

export function scrollBehavior(): ScrollBehavior {
  return prefersReducedMotion.current ? 'instant' : 'smooth';
}

/** A CSS cubic-bezier timing function, so a transition eases exactly as the matching CSS token does. */
function bezier(token: 'in' | 'out') {
  const [x1, y1, x2, y2] = easing(token).slice('cubic-bezier('.length, -1).split(',').map(Number);
  const at = (a: number, b: number, t: number) => 3 * a * t * (1 - t) ** 2 + 3 * b * t ** 2 * (1 - t) + t ** 3;
  return (x: number) => {
    if (x <= 0 || x >= 1) return x;
    let lo = 0;
    let hi = 1;
    let t = x;
    for (let i = 0; i < 24; i++) {
      if (at(x1, x2, t) < x) lo = t;
      else hi = t;
      t = (lo + hi) / 2;
    }
    return at(y1, y2, t);
  };
}

const easeOut = bezier('out');
const easeIn = bezier('in');

// Svelte calls a transition's returned function with the direction it plays in; its types do not say so.
type Direction = { direction?: 'in' | 'out' | 'both' };
type Motion = (options?: Direction) => TransitionConfig;

function timing({ direction }: Direction = {}) {
  return direction !== 'out' ? { duration: duration('settle'), easing: easeOut } : { duration: duration('leave'), easing: easeIn };
}

/**
 * A popup or menu: fades and grows a little from the edge it is anchored to. `from` is where it comes from:
 * 'below' for one that opens upward over what it belongs to, 'above' for one that drops down.
 */
export function pop(_node: Element, { from = 'below' }: { from?: 'below' | 'above' } = {}): Motion {
  const offset = from === 'below' ? 4 : -4;
  return (options) => ({
    ...timing(options),
    css: (t, u) => `opacity: ${t}; scale: ${0.97 + 0.03 * t}; translate: 0 ${offset * u}px;`,
  });
}

/** A block that opens out of the flow and folds back into it, such as a chapter's sections in the route. */
export function fold(node: Element): Motion {
  const sides = ['padding-top', 'padding-bottom', 'margin-top', 'margin-bottom'];
  return (options) => {
    // Measured each time it plays, since what the block holds may have changed since it opened.
    const style = getComputedStyle(node);
    const height = parseFloat(style.height);
    const sizes = sides.map((side) => parseFloat(style.getPropertyValue(side)));
    return {
      ...timing(options),
      css: (t) =>
        `overflow: hidden; opacity: ${Math.min(t * 1.5, 1)}; height: ${t * height}px;` +
        sides.map((side, i) => `${side}: ${t * sizes[i]}px;`).join(''),
    };
  };
}
