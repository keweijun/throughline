# Right-click menus offer what can be done with the thing under the pointer

Learners asked for a right-click menu, for bookmarking a section without opening it, for instance. Throughline is a desktop app (Codex does not run on phones), so right-click is a gesture every learner has, and a menu on the thing they point at saves going to it first. Until now the app had no menus of its own beyond the course card's and the exercise's … buttons.

## Decision

- **A menu is a main way to act, not a hidden extra.** Each place offers what can be done with what is under the pointer. Most items also have a button where the thing is shown, but a small convenience may live only in a menu (renaming or archiving a Studio chat).
- **One menu at a time, the same everywhere.** `ContextMenu` shows it: at the pointer for a right-click, under the button for a … button, both built from one list of items per place (`lib/menu.svelte.ts`, `lib/menus.ts`). The Menu key and Shift+F10 open it from the keyboard with the first item focused; arrows, Home, End and a first letter move through it; Escape gives focus back. A click elsewhere, the wheel, resizing or leaving the window closes it. A menu is built again while open, so it follows what changes under it.
- **It is the app's menu.** `ContextMenu` is drawn with the shared menu and popover look (`.popover.action-menu`, ADR 0017): the same frame, corners, surface, shadow, rows and motion as every ⋯ menu, with one rule at most, above what removes or skips.
- **Every item has a line icon**, one per action, so the same action looks the same in every menu and where the app already shows it (`web/src/lib/menu-icons.ts`, drawn with `Icon`, Lucide at the shared stroke and 16px): a section's bookmark is the route's star, a page's bookmark the PDF toolbar's, removing a highlight the selection toolbar's ×, and Ask the circled question mark (a bare ? reads too faint among line icons). Grey line icons only: coloured marks, alone or on tiles, read as noisy in a menu. The selection toolbar keeps its marks, which match the marks a highlight, note or question leaves in the margin.
- **What each place offers:**
  - a section in the route, the folded route or a chapter page: Open, Bookmark (or Remove bookmark), Add a note…, New lesson… (the current section, once it has a lesson), Drill this section (once studied) and Ask Studio about this section;
  - a chapter in the route or the folded route: Open chapter page, Build this chapter (not built yet), Drill this chapter (once a section is studied) and Ask Studio about this chapter;
  - a course card in the library: the card's … menu, with Open on a right-click;
  - a Studio chat: Open, Rename (in place) and Archive;
  - selected text in a passage area (ADR 0029): what its toolbar offers there (Ask about this passage, and Highlight and Add note where it can be highlighted) and Copy; one of the learner's highlights: its note and Remove highlight;
  - an exercise: its … menu (Another like this, Do later, Skip);
  - a PDF source page: Bookmark page and Ask about this page;
  - a note, a question, a key point and a mistake in their lists: what their buttons and links do;
  - a sheet's heading in Review: Print, Change in Studio and Remove.
- **Reading keeps the browser's menu.** Teaching text with nothing selected, links, and writing boxes show the browser's own menu, so copying, looking up and spelling still work; so does selected text outside a passage area. The selected-text menu carries Copy for the same reason.
- **Nothing is removed from the menu itself.** Delete, Remove and Skip close the menu and ask beside the thing, as their buttons do (inline confirmations, not popups).
- **Moving the learner's position is not in a menu.** Studying another section can stop a lesson step being written, which is said beside Study from here before it happens; a menu has no room for that, so it stays on the section.

## Considered and rejected

- **Menus without icons, or icons only where an action leaves a mark.** Prototyped in the real app beside line icons on every item, a hybrid with the toolbar's marks, and coloured icons with and without tiles. Icons on every item read as the most consistent; the others as uneven or noisy.

- **Menus as a shortcut only, with everything also on a visible button.** It would keep the menus thin and leave out what has no room on screen, such as renaming a chat. Learners use Throughline on a desktop, where right-click is expected.
- **Our menu on every right-click.** It would take away the browser's own menu from reading text, where copying and looking up words matter most.
- **"One-page summary in Studio" on a chapter.** Ask Studio about this chapter opens Studio on the chapter, where the learner says what they want; the summary stays a one-click offer on the chapter page.
