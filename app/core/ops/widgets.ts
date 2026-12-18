// Teaching widget add-ons a course selects (throughline/widgets.py, ADR 0013).
//
// Basic widgets (LaTeX, highlighted code, callouts, Mermaid diagrams) are always available and described in the teacher
// instructions. Add-ons serve particular subjects: Codex selects a course's add-ons while building it, and only their
// guides enter the teacher's instructions. The app renders every add-on in the library whether or not a course selects
// it, so removing one never breaks lessons already written with it.

import type { Doc } from '../db/record';
import { OperationError, type Records } from '../course/records';
import type { OpContext, Operations } from './registry';

export interface WidgetSpec {
  summary: string;
  subjects: string;
  guide: string;
}

/** id -> what Codex reads when choosing (`summary`, `subjects`) and what the teacher reads once selected (`guide`). */
export const LIBRARY: Record<string, WidgetSpec> = {
  plot: {
    summary: 'Graphs of functions of one variable, with optional marked points',
    subjects: 'calculus, algebra, physics, economics, signal processing, statistics',
    guide: `Function plots: draw the graph of one or more functions of x in a fenced code block with the language "plot". Each line is \`key: value\`; give one or more \`f:\` lines, optional \`x:\` and \`y:\` ranges and optional \`point:\` lines:
\`\`\`plot
x: -3, 3
y: -2, 6
f: x^2 - 1
f: 2*sin(x)
point: 1, 0, root
\`\`\`
Expressions use x, numbers, + - * / ^, parentheses, pi, e and sin, cos, tan, asin, acos, atan, sinh, cosh, tanh, exp, ln, log10, sqrt, abs, floor, ceil and sign; write multiplication with *. Use a plot when the shape of a graph explains the idea, not for values the learner should compute.`,
  },
  chemistry: {
    summary: 'Chemical formulas, equations and physical units (mhchem)',
    subjects: 'chemistry, biochemistry, materials science',
    guide: `Chemistry: inside LaTeX math, write chemical formulas and equations with \\ce{...} and quantities with units with \\pu{...}, for example $\\ce{2H2 + O2 -> 2H2O}$, $\\ce{SO4^2-}$, $\\ce{A <=> B}$ and $\\pu{25 kJ mol-1}$.`,
  },
  python: {
    summary: 'Python code the learner runs and changes in the lesson or completes in an exercise',
    subjects: 'programming, numerical methods, data analysis, statistics, scientific computing, algorithms',
    guide: `Runnable Python: put code the learner should run, change or complete in a fenced code block with the language "python-run"; the app shows it as an editable cell with Run, and in an exercise the learner can add their code and its output to their answer. Use a plain \`\`\`python block for code that is only read.
\`\`\`python-run
import numpy as np
xs = np.linspace(0, 1, 5)
print(xs ** 2)
\`\`\`
The code runs in the learner's browser (Pyodide, Python 3.14) with the standard library and packages such as numpy, scipy, sympy and pandas, loaded from its imports. Output is text: print what matters; there are no plots, no input(), no files and no network. Keep a cell short and self-contained: cells do not share variables, and each run starts fresh. In an exercise, give starter code that marks what the learner completes with a comment such as \`# your code here\`, and assess the code and output they submit like any answer.`,
  },
  figure: {
    summary: 'Figures from the source pages, drawn in a lesson as crops of the page with their caption',
    subjects: 'any course whose sources have diagrams, charts, plots, photographs or schematics',
    guide: `Source figures: a source page read as an image lists its \`figures\`, each with an \`id\`, label, caption and description. To show one, put its id alone in a fenced code block with the language "figure":
\`\`\`figure
fig-3f2a9c01b7
\`\`\`
The app draws the figure cropped from its page, with its label, caption and page. Show a figure where the explanation refers to it and say what to look at in it; copy the id exactly, never invent one, and describe in words a figure that is not listed.`,
  },
};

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
