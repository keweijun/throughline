/**
 * Small floating things the learner opens (menus, the course list, the selection toolbar): where they go and how they
 * close, the same for each.
 */

const MARGIN = 8;

/**
 * The top-left corner of a floating box of `size` opened at `at` (a point, or the box's preferred corner), kept
 * `MARGIN` inside the window. Near the bottom it opens upward, ending at `above` (by default the same point).
 */
export function placeInWindow(at: { x: number; y: number; above?: number | null }, size: { width: number; height: number }) {
  let y = at.y;
  if (y + size.height > window.innerHeight - MARGIN) y = (at.above ?? at.y) - size.height;
  return {
    left: Math.max(MARGIN, Math.min(at.x, window.innerWidth - size.width - MARGIN)),
    top: Math.max(MARGIN, Math.min(y, window.innerHeight - size.height - MARGIN)),
  };
}

/** A horizontal position for a box of `width` centred on `centre`, kept inside the window. */
export function centreInWindow(centre: number, width: number) {
  return Math.max(MARGIN, Math.min(centre - width / 2, window.innerWidth - width - MARGIN));
}

/**
 * Closes something open when the learner presses outside it, moves the focus outside it (tabbing away), or presses
 * Escape, as every menu does. `root` is what counts as inside; returns the clean-up, for an `$effect`. `escape: false`
 * leaves Escape to the thing itself, for one that also gives the focus back on it.
 */
export function dismissOn(root: () => Element | null | undefined, close: () => void, { escape: onEscape = true } = {}) {
  const away = (event: Event) => {
    const inside = root();
    if (inside && !inside.contains(event.target as Node)) close();
  };
  const escape = (event: KeyboardEvent) => {
    if (event.key !== 'Escape') return;
    event.stopPropagation();
    close();
  };
  document.addEventListener('pointerdown', away);
  document.addEventListener('focusin', away);
  if (onEscape) document.addEventListener('keydown', escape, true);
  return () => {
    document.removeEventListener('pointerdown', away);
    document.removeEventListener('focusin', away);
    document.removeEventListener('keydown', escape, true);
  };
}
