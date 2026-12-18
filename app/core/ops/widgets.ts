// Teaching widget add-ons a course selects (throughline/widgets.py, ADR 0013).
//
// Basic widgets (LaTeX, highlighted code, callouts, Mermaid diagrams) are always available and described in the teacher
// instructions. Add-ons serve particular subjects: Codex selects a course's add-ons while building it, and only their
// guides enter the teacher's instructions. The app renders every add-on in the library whether or not a course selects
// it, so removing one never breaks lessons already written with it.

import type { Doc } from '../db/record';
import { OperationError, type Records } from '../course/records';
import type { OpContext, Operations } from './registry';
import { WIDGET_LIBRARY } from '../teach/wording';

export interface WidgetSpec {
  summary: string;
  subjects: string;
  guide: string;
}

/** id -> what Codex reads when choosing (`summary`, `subjects`) and what the teacher reads once selected (`guide`). */
export const LIBRARY: Record<string, WidgetSpec> = WIDGET_LIBRARY;
const LIBRARY_KEYS = Object.keys(LIBRARY);

/** The course's add-on ids in library order; a course saved before add-ons existed has none. */
export function selected(r: Records): string[] {
  const stored = r.setting<Doc>('widgets');
  const ids = stored && Array.isArray(stored.ids) ? (stored.ids as unknown[]) : [];
  const chosen = new Set(ids);
  return LIBRARY_KEYS.filter((name) => chosen.has(name));
}

/** Teacher instructions for the given add-ons; ids no longer in the library are ignored. */
export function guides(ids: Iterable<string>): string {
  const chosen = new Set(ids);
  return LIBRARY_KEYS.filter((name) => chosen.has(name))
    .map((name) => LIBRARY[name].guide)
    .join('\n');
}

function listing({ records: r }: OpContext): Doc {
  return {
    library: LIBRARY_KEYS.map((name) => ({ id: name, summary: LIBRARY[name].summary, subjects: LIBRARY[name].subjects })),
    selected: selected(r),
  };
}

/** Replace the course's add-on selection. */
function save(ctx: OpContext, request: Doc): Doc {
  const ids = request.ids;
  if (!Array.isArray(ids) || ids.some((name) => typeof name !== 'string')) throw new OperationError('invalid_request', 'ids must be a list of add-on ids');
  const unknown = (ids as string[]).filter((name) => !(name in LIBRARY));
  if (unknown.length) throw new OperationError('unknown_widget', `Unknown add-on: ${unknown.join(', ')}; widgets.list shows the library`);
  const chosen = new Set(ids as string[]);
  ctx.records.putSetting('widgets', { ids: LIBRARY_KEYS.filter((name) => chosen.has(name)) });
  return listing(ctx);
}

export const OPERATIONS: Operations = {
  'widgets.list': { read: true, run: listing },
  'widgets.save': { run: save },
};
