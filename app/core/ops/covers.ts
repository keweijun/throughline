// A course's cover on its library card (throughline/covers.py, ADR 0027).
//
// The cover is the subject's short name over a pattern of thin lines. Codex chooses both, since it has read the
// materials; the app draws the pattern, so a cover is two short strings and every cover is in the same hand.

import type { Doc } from '../db/record';
import { OperationError, type Records } from '../course/records';
import { pyLen, pySplit, pyStrip } from '../course/pystr';
import { get, pyRepr } from './python';
import type { OpContext, Operations } from './registry';

// id -> what Codex reads when choosing: what the pattern looks like and the subjects it suits. The app draws each one
// and draws `contours` for an id it does not know, so removing one never breaks a card.
export const PATTERNS: Record<string, { looks: string; subjects: string }> = {
  contours: { looks: 'closed curves nested like a contour map', subjects: 'thermodynamics, earth sciences, geography, optimisation, anything with surfaces and levels' },
  waves: { looks: 'stacked oscillating traces', subjects: 'signals, acoustics, optics, spectroscopy, analytical chemistry, oscillations' },
  lattice: { looks: 'a mesh of linked six-sided cells', subjects: 'chemistry, materials science, crystallography, molecular biology, networks' },
  grid: { looks: 'a ruled plane bent by a map', subjects: 'linear algebra, calculus, geometry, complex analysis, relativity' },
  orbits: { looks: 'nested ellipses, each turned a little further', subjects: 'mechanics, astronomy, atomic and quantum physics, physical chemistry' },
  field: { looks: 'lines flowing from one pole to another', subjects: 'electromagnetism, fluid dynamics, differential equations, vector calculus' },
  branches: { looks: 'a tree forking level by level', subjects: 'algorithms, data structures, programming, logic, evolution, linguistics' },
  scatter: { looks: 'a cloud of points around a trend line', subjects: 'statistics, probability, data science, economics, psychology, social sciences' },
  ruled: { looks: 'lines of writing on a page, one passage marked', subjects: 'history, literature, law, philosophy, languages, anything read rather than computed' },
};

// The name is set large on a small card.
const NAME_LENGTH = 16;

/** The course's cover, or null for a course that has none yet. */
export function cover(r: Records): Doc | null {
  return r.setting<Doc>('cover');
}

function listing(ctx: OpContext): Doc {
  return { patterns: Object.entries(PATTERNS).map(([id, item]) => ({ id, ...item })), cover: cover(ctx.records) };
}

/** Set the course's cover, replacing any earlier one. */
function save(ctx: OpContext, request: Doc): Doc {
  let name = get(request, 'name');
  const pattern = get(request, 'pattern');
  if (typeof name !== 'string' || !pyStrip(name) || pyStrip(name).includes('\n'))
    throw new OperationError('invalid_cover', 'name must be a short name for the subject, on one line');
  name = pySplit(name).join(' ');
  if (pyLen(name as string) > NAME_LENGTH)
    throw new OperationError('invalid_cover', `name must be at most ${NAME_LENGTH} characters; it is set large on a small card`);
  if (typeof pattern !== 'string' || !Object.hasOwn(PATTERNS, pattern))
    throw new OperationError('unknown_pattern', `Unknown pattern: ${pyRepr(pattern)}; cover.list shows the patterns`);
  ctx.records.putSetting('cover', { name, pattern });
  return { cover: cover(ctx.records) };
}

export const OPERATIONS: Operations = {
  'cover.list': { run: listing, read: true },
  'cover.save': { run: save },
};
