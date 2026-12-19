/**
 * Menus (ADR 0031): one menu at a time, opened by a right-click (or the Menu key, or Shift+F10) on something the learner
 * points at, or by its … button. Each place says what its menu holds; `ContextMenu` shows it at the pointer or under
 * the button.
 */

import { host } from './host.svelte';
import type { IconNode } from 'lucide';

export type MenuItem = {
  label: string;
  /** Its icon from `menu-icons`: every item has one, the same for the same action in every menu. */
  icon?: IconNode;
  run: () => void;
  disabled?: boolean;
  /** Removes or skips something: shown last, in red, below the menu's one rule. It asks beside the thing itself. */
  danger?: boolean;
  /** A link the item follows, such as a new Codex chat, after `run`. */
  href?: string;
};

/** What a place offers; `false`, `null` and `undefined` entries are left out, so an item can be written `cond && {…}`. */
export type MenuSpec = { label: string; items: (MenuItem | false | null | undefined)[] };

/** A menu is built again while it is open, so it follows what changes under it (Studio becoming available, say). */
export type MenuBuild = () => MenuSpec | null;

/** The items a menu shows. */
export const itemsOf = (spec: MenuSpec | null) => (spec?.items ?? []).filter((item): item is MenuItem => !!item);

type Open = {
  build: MenuBuild;
  x: number;
  y: number;
  /** Under a button the menu lines up with its end; at a pointer it opens from the point. */
  align: 'start' | 'end';
  /** The edge of what opened it, to flip above when the menu does not fit below. */
  above: number | null;
  keyboard: boolean;
  /** What had focus, given back when the menu closes without the learner clicking elsewhere. */
  from: HTMLElement | null;
  key: string | null;
};

class Menu {
  current = $state<Open | null>(null);

  /**
   * Opens a menu at a point or under an element. `key` names what opened it, so its … button can show it is expanded.
   * Returns false, opening nothing, when the menu would have no items.
   */
  show(
    menu: MenuSpec | MenuBuild | null,
    at: { x: number; y: number } | Element,
    { keyboard = false, align = 'start', key = null }: { keyboard?: boolean; align?: 'start' | 'end'; key?: string | null } = {},
  ): boolean {
    const build = typeof menu === 'function' ? menu : () => menu;
    if (!itemsOf(build()).length) return false;
    const from = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null;
    let x: number, y: number, above: number | null = null;
    if (at instanceof Element) {
      const box = at.getBoundingClientRect();
      x = align === 'end' ? box.right : box.left;
      y = box.bottom + 4;
      above = box.top - 4;
    } else {
      ({ x, y } = at);
    }
    this.current = { build, x, y, align, above, keyboard, from: at instanceof HTMLElement && keyboard ? at : from, key };
    return true;
  }

  /** Opens a … button's menu under it, or closes it when it is already open. */
  toggle(build: MenuBuild, button: HTMLElement, key: string, event?: MouseEvent) {
    if (this.current?.key === key) return this.close();
    // A click from the keyboard (Enter or Space) focuses the first item, as menus do.
    this.show(build, button, { align: 'end', key, keyboard: event?.detail === 0 });
  }

  isOpen(key: string) {
    return this.current?.key === key;
  }

  /** Closes the menu, giving focus back to what had it unless the learner clicked elsewhere. */
  close(restore = true) {
    const open = this.current;
    if (!open) return;
    this.current = null;
    if (restore && open.from?.isConnected) open.from.focus({ preventScroll: true });
  }
}

export const menu = new Menu();

/** A right-click from the keyboard (the Menu key, Shift+F10) has no pointer: the menu then opens under the element. */
export function fromKeyboard(event: MouseEvent) {
  // Chromium marks it with no button; others with no pointer type or no position.
  return event.button === -1 || (event as PointerEvent).pointerType === '' || (event.clientX === 0 && event.clientY === 0);
}

/**
 * Opens `build`'s menu on a right-click over the element. Where it offers nothing, and in writing boxes, links and
 * selected text inside it, the browser's own menu shows. An element inside another with a menu wins.
 */
export function contextMenu(node: HTMLElement, build: (event: MouseEvent) => MenuSpec | null) {
  let current = build;
  function open(event: MouseEvent) {
    if (event.defaultPrevented || !host.offer.learn) return; // a reader's menus open nothing
    const target = event.target instanceof Element ? event.target : null;
    if (target?.closest('input, textarea, select, [contenteditable="true"], .cm-editor, a[href]')) return;
    // Selected text has its own menu (SelectionAsk), or the browser's.
    const selection = window.getSelection();
    if (selection?.toString().trim() && selection.anchorNode && node.contains(selection.anchorNode)) return;
    const keyboard = fromKeyboard(event);
    const at = keyboard ? (target?.closest<HTMLElement>('button, [tabindex]') ?? node) : { x: event.clientX, y: event.clientY };
    if (menu.show(() => current(event), at, { keyboard })) event.preventDefault();
  }
  node.addEventListener('contextmenu', open);
  return {
    update(next: (event: MouseEvent) => MenuSpec | null) {
      current = next;
    },
    destroy() {
      node.removeEventListener('contextmenu', open);
    },
  };
}
