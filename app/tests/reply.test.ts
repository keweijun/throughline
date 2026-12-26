import { describe, expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { parseJson, stripNotes, taggedJson, MEMORY_NOTE, STEP_REPLY, DECISION, stepReply, withoutStep } from '../core/teach/reply';
import { PYTHON, hasPython } from './ops';
import { REPO } from './fixtures';

const REPLIES = [
  'Text <lesson-step>{"title": "a", "remaining": []}</lesson-step>',
  'Text <lesson-step>{"title": "\\u00e9 \\"q\\" \\t", "n": 1.5e3}</lesson-step>',
  'No block',
  '<lesson-step>{"broken": }</lesson-step>',
  '<lesson-step>[1, 2]</lesson-step>',
  'One <lesson-step>{"a": 1}</lesson-step> two <lesson-step>{"b": 2}</lesson-step>',
  'Answer.\n<teaching-decision>{"depth": "short"}</teaching-decision>\n',
  'Answer. <teaching-decision>{"depth": "short"}</teaching-decision> more text',
  'Memo <course-memory>{"entries": [], "cleared": []}</course-memory>',
  'Text <course-memory>{"entries": [',
  'Text <key-points>{"points": []}</key-points> tail <course-change>{"request": "x"}</course-change>',
];
const WHOLE = ['{"a": 1}', '```json\n{"a": [1, 2]}\n```', '  \n```\n{"b": "c"}\n```  ', 'not json', '```\n{"x": 1}', '"text"'];

describe('reply parsing', () => {
  test.skipIf(!hasPython)('reads every block and reply Python reads, as Python reads it', () => {
    const script = [
      'import json, re, sys',
      `sys.path.insert(0, ${JSON.stringify(REPO)})`,
      'from throughline.server.features import tagged_json, parse_json, STEP_REPLY, DECISION',
      'from throughline import memory',
      `replies = json.loads(sys.argv[1]); whole = json.loads(sys.argv[2])`,
      'def pj(t):',
      '    try: return {"ok": parse_json(t)}',
      '    except ValueError: return {"error": True}',
      'print(json.dumps({"step": [tagged_json(STEP_REPLY, r) for r in replies], "decision": [tagged_json(DECISION, memory.strip(r)) for r in replies],',
      '  "memory": [tagged_json(memory.NOTE, r) for r in replies], "strip": [memory.strip(r) for r in replies], "whole": [pj(t) for t in whole]}))',
    ].join('\n');
    const run = spawnSync(PYTHON, ['-c', script, JSON.stringify(REPLIES), JSON.stringify(WHOLE)], { encoding: 'utf8' });
    expect(run.stderr).toBe('');
    const python = JSON.parse(run.stdout);
    expect(REPLIES.map((r) => taggedJson(STEP_REPLY, r))).toEqual(python.step);
    expect(REPLIES.map((r) => taggedJson(DECISION, stripNotes(r)))).toEqual(python.decision);
    expect(REPLIES.map((r) => taggedJson(MEMORY_NOTE, r))).toEqual(python.memory);
    expect(REPLIES.map(stripNotes)).toEqual(python.strip);
    const port = WHOLE.map((t) => {
      try {
        return { ok: parseJson(t) };
      } catch {
        return { error: true };
      }
    });
    expect(port).toEqual(python.whole);
  });

  test('keeps a block whose LaTeX backslashes were not escaped, which Python dropped', () => {
    const reply = 'Step. <lesson-step>{"title": "Phase $e^{i\\alpha}$", "check": {"question": "Is $\\sum_k |c_k|^2 = 1$?"}}</lesson-step>';
    expect(taggedJson(STEP_REPLY, reply)).toEqual({ title: 'Phase $e^{i\\alpha}$', check: { question: 'Is $\\sum_k |c_k|^2 = 1$?' } });
    // Valid escapes keep their JSON meaning, as in Python.
    expect(taggedJson(STEP_REPLY, '<lesson-step>{"a": "x\\ny \\\\ \\alpha"}</lesson-step>')).toEqual({ a: 'x\ny \\ \\alpha' });
    expect(parseJson('```json\n{"feedback": "Use $\\vec{F}$"}\n```')).toEqual({ feedback: 'Use $\\vec{F}$' });
  });

  test('reads a step block written as a JSON code block without its tag, and only that', () => {
    const plan = { title: 'Stages', remaining: [{ title: 'The mesh', added: false }], check: { question: 'Is $\\alpha > 0$?' } };
    const fenced = (value: unknown, info = 'json') => '```' + info + '\n' + JSON.stringify(value, null, 2) + '\n```';
    for (const reply of [`Text.\n\n${fenced(plan)}`, `Text.\n${fenced(plan, '')}\n\n<course-memory>{"entries": []}</course-memory>`]) {
      expect(stepReply(reply)).toEqual(plan);
      expect(withoutStep(reply)).toStartWith('Text.');
      expect(withoutStep(reply)).not.toContain('remaining');
    }
    // An earlier code block of the lesson stays.
    expect(withoutStep(`Text.\n\n${fenced({ title: 'Example' })}\n\n${fenced(plan)}`)).toBe(`Text.\n\n${fenced({ title: 'Example' })}`);
    // A lesson's own JSON is teaching text: without a plan, or not at the end.
    for (const reply of [`Text.\n\n${fenced({ title: 'Example', pages: 3 })}`, `${fenced(plan)}\n\nThat is a plan.`]) {
      expect(stepReply(reply)).toBeNull();
      expect(withoutStep(reply)).toBe(reply);
    }
    // A tagged block comes first.
    expect(stepReply(`${fenced(plan)}\n<lesson-step>{"remaining": []}</lesson-step>`)).toEqual({ remaining: [] });
  });
});
