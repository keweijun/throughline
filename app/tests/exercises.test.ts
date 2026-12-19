// The rules for an exercise's parts, attempts and outcome, compared with the Python app's (practice.part_count,
// practice.part_statuses, review.outcome) on every practice task of every fixture course and on made-up tasks covering
// each case, as the converter stores them in the live `exercises` columns.
import { describe, expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { convert } from '../core/convert/convert';
import { Db } from '../core/platform/db';
import { Records } from '../core/course/records';
import { exerciseColumns } from '../core/course/exercises';
import { fixtureCourse, REPO } from './fixtures';
import { PYTHON, hasPython } from './ops';

const CASES = [
  { question: 'q' },
  { question: 'q', parts: [] },
  { question: 'q', parts: null },
  { question: 'q', parts: [{ label: '(a)', text: 'a' }, { label: '(b)', text: 'b' }] },
  { question: 'q', history: [{ action: 'hint' }] },
  { question: 'q', history: [{ action: 'assess', outcome: 'passed' }] },
  { question: 'q', history: [{ action: 'assess', outcome: 'needs_work' }] },
  { question: 'q', parts: ['a', 'b'], history: [{ action: 'assess', outcome: 'needs_work' }] },
  { question: 'q', parts: ['a', 'b'], history: [{ action: 'assess', outcome: 'needs_work', parts: ['correct', 'not_yet'] }] },
  { question: 'q', parts: ['a', 'b'], history: [{ action: 'assess', outcome: 'needs_work', parts: ['correct', 'not_attempted'] }] },
  { question: 'q', parts: ['a', 'b'], history: [{ action: 'assess', outcome: 'needs_work', parts: ['correct', 'partly_correct'] }, { action: 'ask' }] },
  { question: 'q', parts: ['a', 'b', 'c'], history: [{ action: 'assess', outcome: 'needs_work', parts: ['correct'] }] },
  { question: 'q', parts: ['a', 'b'], history: [{ action: 'assess', outcome: 'passed', parts: ['correct', 'correct'] }] },
  { question: 'q', answer: { correct: true } },
  { question: 'q', answer: { correct: false } },
  { question: 'q', answer: {}, history: [{ action: 'assess', outcome: 'passed' }] },
  { question: 'q', history: [{ action: 'assess', outcome: 'needs_work', parts: [] }] },
];

type Columns = ReturnType<typeof exerciseColumns>;

function python(tasks: unknown[]): Columns[] {
  const script = [
    'import json, sys',
    `sys.path.insert(0, ${JSON.stringify(REPO)})`,
    'from throughline import practice, review',
    'tasks = json.loads(sys.stdin.read())',
    "print(json.dumps([{'part_count': practice.part_count(t), 'part_statuses': json.dumps(practice.part_statuses(t), separators=(',', ':')), 'attempt_count': len([h for h in t.get('history', []) if h.get('action') == 'assess']), 'outcome': review.outcome(t)} for t in tasks]))",
  ].join('\n');
  const run = spawnSync(PYTHON, ['-c', script], { input: JSON.stringify(tasks), encoding: 'utf8' });
  if (run.status !== 0) throw new Error(run.stderr);
  return JSON.parse(run.stdout);
}

describe('exercise parts, attempts and outcome', () => {
  test.skipIf(!hasPython)('match Python on made-up tasks covering each case', () => {
    expect(CASES.map(exerciseColumns)).toEqual(python(CASES));
  });

  test.skipIf(!hasPython)('match Python on every fixture course, as the converter stores them', () => {
    let seen = 0;
    for (let format = 1; format <= 7; format++) {
      const folder = fixtureCourse(format);
      convert(folder);
      const db = new Db(join(folder, 'course.sqlite3'));
      // The tasks as the course now holds them (formats before 7 upgraded first), and the columns stored beside them.
      const tasks = [...new Records(db).all('practice_tasks').entries()].sort(([a], [b]) => (a < b ? -1 : 1));
      const stored = tasks.map(([id]) => db.get<Columns>('SELECT part_count, part_statuses, attempt_count, outcome FROM exercises WHERE id = ?', id)!);
      db.close();
      seen += tasks.length;
      expect([format, stored]).toEqual([format, python(tasks.map(([, t]) => t))]);
    }
    expect(seen).toBeGreaterThan(10);
  });
});
