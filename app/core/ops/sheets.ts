// Sheets (throughline/sheets.py, issue #229): a page Codex writes in Studio for review, such as a cheat sheet, a
// formula sheet or "my mistakes on one page", in Markdown with LaTeX and the course's widgets. A sheet covers chapters
// or sections; the Review place shows it when its scope meets the learner's, and so does the chapter page of a chapter
// it covers. Codex rewrites a sheet by saving it again under its id.

import type { Doc } from '../db/record';
import { OperationError } from '../course/records';
import type { Plan } from '../course/operations';
import { pyLen, pyStrip } from '../course/pystr';
import { recordResult } from './handoffs';
import { get, isDoc, now, requireText, truthy } from './python';
import type { OpContext, Operations } from './registry';

const SHEETS = 'sheets';
const MAX_TITLE = 200;
const MAX_MARKDOWN = 60000;

function parseScope(plan: Plan, value: unknown): Doc {
  if (value === null || value === undefined) return {};
  if (
    !isDoc(value) ||
    Object.keys(value).some((k) => k !== 'chapter_ids' && k !== 'concept_ids') ||
    !['chapter_ids', 'concept_ids'].every((k) => {
      const list = get(value, k, []);
      return Array.isArray(list) && list.every((i) => typeof i === 'string');
    })
  ) {
    throw new OperationError('invalid_request', 'scope lists chapter_ids and concept_ids');
  }
  const chapters = new Set(plan.chapters.map((c) => c.id as string));
  const route = new Set(plan.route);
  const unknown = [
    ...(get(value, 'chapter_ids', []) as string[]).filter((i) => !chapters.has(i)),
    ...(get(value, 'concept_ids', []) as string[]).filter((i) => !route.has(i)),
  ];
  if (unknown.length) throw new OperationError('unknown_concept', 'Not in this course: ' + unknown.join(', '));
  const out: Doc = {};
  for (const k of ['chapter_ids', 'concept_ids']) {
    if (truthy(get(value, k))) out[k] = [...new Set(value[k] as string[])];
  }
  return out;
}

/** Save a sheet, or replace the one with this id: `title`, `markdown` and the `scope` it covers (chapters or
 * sections; none means the whole course). `handoff_id` links it to the hand-off that asked for it. */
function save({ records: r, plan }: OpContext, request: Doc): Doc {
  const identifier = requireText(request, 'id');
  const title = get(request, 'title');
  if (typeof title !== 'string' || !pyStrip(title) || pyLen(pyStrip(title)) > MAX_TITLE)
    throw new OperationError('invalid_request', `title is text of at most ${MAX_TITLE} characters`);
  const markdown = get(request, 'markdown');
  if (typeof markdown !== 'string' || !pyStrip(markdown) || pyLen(markdown) > MAX_MARKDOWN)
    throw new OperationError('invalid_request', `markdown is text of at most ${MAX_MARKDOWN} characters`);
  const previous = (r.all(SHEETS).get(identifier) as Doc | undefined) ?? {};
  const t = now();
  const value: Doc = {
    id: identifier,
    title: pyStrip(title),
    markdown: pyStrip(markdown),
    scope: parseScope(plan, get(request, 'scope')),
    created_at: get(previous, 'created_at', t),
    updated_at: t,
  };
  r.put(SHEETS, identifier, value);
  recordResult(r, get(request, 'handoff_id'), { kind: 'sheet', id: identifier, title: value.title });
  return { sheet: value };
}

/** Every sheet, most recently written first. */
function listing({ records: r }: OpContext): Doc {
  return {
    sheets: r.list<Doc>(SHEETS).sort((a, b) => (b.updated_at as number) - (a.updated_at as number)),
  };
}

/** The learner removes a sheet they no longer want; Codex can write it again. */
function remove({ records: r }: OpContext, request: Doc): Doc {
  const identifier = requireText(request, 'id');
  if (!r.db.get('SELECT 1 FROM sheets WHERE id = ?', identifier)) throw new OperationError('unknown_sheet', identifier);
  r.db.run('DELETE FROM sheets WHERE id = ?', identifier);
  return { deleted: identifier };
}

export const OPERATIONS: Operations = {
  'sheet.save': { run: save },
  'sheet.list': { run: listing, read: true },
  'sheet.delete': { run: remove },
};
