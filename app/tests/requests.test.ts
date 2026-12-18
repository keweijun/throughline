// Unit tests for the prompt functions ported from throughline/server/prompts.py (core/teach/requests.ts): each one is
// called with the same arguments in Python and in the port, and the texts must be identical.
import { describe, expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import * as R from '../core/teach/requests';
import { PYTHON, hasPython } from './ops';
import { REPO } from './fixtures';

const task = {
  id: 't1',
  concept_id: 'states',
  origin: 'self_created',
  question: 'Show that $|\\psi|^2$ is unchanged by a global phase.\n- (a) one\n- (b) two',
  parts: [{ label: '(a)', text: 'one' }, { label: '(b)', text: 'two' }],
  history: [{ action: 'assess', answer: 'x', parts: ['correct'] }],
  source_refs: [],
};
const sources = [{ source_id: 's', revision: 'r', unit_id: 'line-1', unit: { text: 'Ψ — “quoted” 中文' } }];

// [python expression, port call]
const CASES: [string, () => string][] = [
  ["p.question_context({'id': 'b', 'q': '中'}, None, False)", () => R.questionContext({ id: 'b', q: '中' }, null, false)],
  ["p.question_context({'id': 'b'}, 'lesson text', True)", () => R.questionContext({ id: 'b' }, 'lesson text', true)],
  ["p.supplement_request('goal')", () => R.supplementRequest('goal')],
  ["p.question_protocol('zh-CN')", () => R.questionProtocol('zh-CN')],
  ["p.question_protocol('en')", () => R.questionProtocol('en')],
  ["images.described(1, 'this question')", () => R.described(1, 'this question')],
  ["images.described(3, 'this follow-up')", () => R.described(3, 'this follow-up')],
  ["images.described(0, 'x')", () => R.described(0, 'x')],
  ['p.practice_generate(SOURCES)', () => R.practiceGenerate(sources)],
  ["p.different_exercises(SOURCES, 'shorter', ['q1'], ['k1'])", () => R.differentExercises(sources, 'shorter', ['q1'], ['k1'])],
  ['p.different_exercises(SOURCES, None, [], [], None)', () => R.differentExercises(sources, null, [], [], null)],
  ["p.different_exercises(SOURCES, None, [], ['k'], 'like this')", () => R.differentExercises(sources, null, [], ['k'], 'like this')],
  [
    "p.review_set({'kind': 'request', 'request': 'phases'}, {'sections': [{'id': 'a'}], 'earlier': []}, [{'section': 'a', 'text': 't'}])",
    () => R.reviewSet({ kind: 'request', request: 'phases' }, { sections: [{ id: 'a' }], earlier: [] }, [{ section: 'a', text: 't' }]),
  ],
  ["p.review_set({}, {'sections': [], 'earlier': []}, [])", () => R.reviewSet({}, { sections: [], earlier: [] }, [])],
  ["p.chapter_quiz({'title': 'Ch'}, [{'id': 'a'}], ['s'], [{'q': 1}])", () => R.chapterQuiz({ title: 'Ch' }, [{ id: 'a' }], ['s'], [{ q: 1 }])],
  ["p.practice_feedback('assess', TASK, SOURCES, 'my answer', 2)", () => R.practiceFeedback('assess', task, sources, 'my answer', 2)],
  ["p.practice_feedback('assess', {**TASK, 'parts': None}, SOURCES, None)", () => R.practiceFeedback('assess', { ...task, parts: null }, sources, null)],
  ["p.practice_feedback('hint', TASK, SOURCES, None, 0)", () => R.practiceFeedback('hint', task, sources, null, 0)],
  ["p.practice_feedback('solution', TASK, SOURCES, '')", () => R.practiceFeedback('solution', task, sources, '')],
  ["p.practice_ask(TASK, SOURCES, 'what is (a)?', 1)", () => R.practiceAsk(task, sources, 'what is (a)?', 1)],
  ["p.preparation_task({'concept': {'id': 'a'}})", () => R.preparationTask({ concept: { id: 'a' } })],
  ["p.memory_request('slower', [{'id': 'm', 'text': 't'}], 'zh-CN')", () => R.memoryRequest('slower', [{ id: 'm', text: 't' }], 'zh-CN')],
  ["p.memory_consolidation('Sec', [{'id': 'm'}])", () => R.memoryConsolidation('Sec', [{ id: 'm' }])],
  ["p.key_points_backfill('Title', [{'lesson': 1}], 12, ['shorter'])", () => R.keyPointsBackfill('Title', [{ lesson: 1 }], 12, ['shorter'])],
  ["p.key_points_backfill('Title', [], 12)", () => R.keyPointsBackfill('Title', [], 12)],
  ["p.chapter_sheet({'title': 'Ch'}, [{'title': 'a', 'points': []}])", () => R.chapterSheet({ title: 'Ch' }, [{ title: 'a', points: [] }])],
  ["p.drill_start('walkthrough')", () => R.drillStart('walkthrough')],
  ['p.drill_start()', () => R.drillStart()],
  ["p.drill_instructions('en', [{'id': 'a'}], 'chapter', None, 'walkthrough')", () => R.drillInstructions('en', [{ id: 'a' }], 'chapter', null, 'walkthrough')],
  ["p.drill_instructions('zh-CN', [], 'warm_up', 'Phases', 'oral')", () => R.drillInstructions('zh-CN', [], 'warm_up', 'Phases', 'oral')],
  ["p.drill_instructions('en', [], None, None, None)", () => R.drillInstructions('en', [], null, null, null)],
  ["p.drill_request({'s': 1}, [{'role': 'teacher'}], 'more')", () => R.drillRequest({ s: 1 }, [{ role: 'teacher' }], 'more')],
];

describe('prompt functions', () => {
  test.skipIf(!hasPython)('are identical to the Python app\'s', () => {
    const script = [
      'import json, sys',
      `sys.path.insert(0, ${JSON.stringify(REPO)})`,
      'from throughline.server import prompts as p',
      'from throughline import images',
      `TASK = json.loads(${JSON.stringify(JSON.stringify(task))})`,
      `SOURCES = json.loads(${JSON.stringify(JSON.stringify(sources))})`,
      `print(json.dumps([${CASES.map(([py]) => py).join(', ')}]))`,
    ].join('\n');
    const run = spawnSync(PYTHON, ['-c', script], { encoding: 'utf8', cwd: join(REPO) });
    expect(run.stderr).toBe('');
    const expected = JSON.parse(run.stdout) as string[];
    CASES.forEach(([py, port], i) => expect([py, port()]).toEqual([py, expected[i]]));
  });
});
