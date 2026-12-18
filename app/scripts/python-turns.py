"""The prompts the Python app sends for the turns beyond a lesson, as JSON on stdout, for comparison with the port.

    .venv/bin/python app/scripts/python-turns.py <course folder> <scenario>

The course folder holds an old-format course (it is changed: use a copy). Scenarios:
  questions    a side question about the current lesson (with its decision), a follow-up, then a second question
               that suggests a supplement, accepted.
  practice     exercises after a lesson: generate, an answer assessed by part, a hint, a question about the exercise.
  background   preparation of the next section, a memory request, leaving a section (consolidation), and the idle key
               points and chapter sheet jobs.
  drill        a drill session over everything studied, then More questions.
Replies come from app/tests/fixtures/turn-replies.json, chosen by what the prompt asks (`reply_for`); the port runs the
same scenario (app/tests/turns.ts) and must send identical prompts.
"""
import json
import sys
import tempfile
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
from throughline.server import create_app  # noqa: E402
from throughline.server.settings import TeacherSettings  # noqa: E402

REPLIES = json.loads((ROOT / 'app/tests/fixtures/turn-replies.json').read_text(encoding='utf-8'))
LESSONS = json.loads((ROOT / 'app/tests/fixtures/lesson-replies.json').read_text(encoding='utf-8'))


def reply_for(text):
    """The canned reply for a prompt, by what it asks; the same rule as app/tests/turns.ts."""
    if 'Branch decision protocol' in text:
        return REPLIES['sidequestion']
    if 'Continue this same side-question conversation' in text or 'The learner accepted the supplement' in text:
        return REPLIES['followup']
    if 'Practice only' in text:
        if 'Practice only: return JSON {"questions"' in text:
            return REPLIES['practice-generate']
        if '"parts":["correct, partly_correct' in text:
            return REPLIES['practice-assess']
        return REPLIES['practice-help']
    if 'Internal preparation task (not a learner question' in text:
        return REPLIES['preparation']
    if 'telling their teacher how they like to be taught' in text:
        return REPLIES['memory']
    if 'Consolidate the course memory' in text:
        return REPLIES['consolidation']
    if 'Write its key points from the lessons taught' in text:
        return REPLIES['key_points']
    if 'opens with one short paragraph on how its sections connect' in text:
        return REPLIES['chapter_sheet']
    if 'You are drilling the learner' in text:
        return REPLIES['drill']
    if 'This reply teaches step' in text:
        import re
        return LESSONS.get(re.search(r'This reply teaches step (\d+)', text).group(1), LESSONS['3'])
    return LESSONS['3']


class Scripted:
    def __init__(self):
        self.prompts = []

    def run(self, prompt, cwd, emit, cancel, images=()):
        text = str(prompt)
        self.prompts.append(text)
        reply = reply_for(text)
        emit({'kind': 'delta', 'text': reply[:20]})
        emit({'kind': 'delta', 'text': reply[20:]})
        emit({'kind': 'final', 'text': reply})
        emit({'kind': 'complete'})


def settle(host):
    for _ in range(400):
        with host.lock:
            workers = [thread for thread, _ in list(host.workers.values())]
        if not workers and not any(t['status'] == 'running' for t in host.brief_turns()):
            return
        for thread in workers:
            thread.join(10)
        time.sleep(0.02)
    raise AssertionError('turns kept running')


def main(folder, scenario):
    runner = Scripted()
    app = create_app(Path(folder), port=8799, runner=runner, settings=TeacherSettings(Path(tempfile.mkdtemp()) / 'settings.json'))
    host = app.state.host
    host.preparation.stop()
    host.builds.stop()
    host.key_points.ahead = False
    try:
        position = host.operation({'op': 'course.status'})['position']['concept_id']
        main_turn = [t for t in host.brief_turns() if t['channel'] == 'mainline' and t['concept_id'] == position and not t.get('chapter_id')][-1]
        if scenario == 'questions':
            host.questions.ask({'id': 'q1', 'question': 'Why does the phase not matter?', 'selection': 'global phase', 'selected_turn_id': main_turn['id'],
                                'main_turn_id': main_turn['id'], 'anchor': {'concept_id': position}})
            settle(host)
            host.questions.reply('q1', {'id': 'r1', 'question': 'Any unit number?'})
            settle(host)
        elif scenario == 'practice':
            host.practice.replace(position)
            settle(host)
            task = [t for t in host.practice.state()['tasks'] if t['concept_id'] == position and t['status'] == 'pending'][-1]
            host.practice.act(task['id'], 'assess', answer='Probabilities are squared magnitudes.')
            settle(host)
            host.practice.act(task['id'], 'hint')
            settle(host)
            host.practice.act(task['id'], 'ask', question='What does (b) ask?')
            settle(host)
        elif scenario == 'background':
            host.memory.ask('m1', 'Keep examples short', position)
            settle(host)
            following = host.operation({'op': 'curriculum.context', 'concept_id': position})['next_concept_id']
            host.preparation.schedule()
            settle(host)
            host.practice.enter(following, 'enter-1')
            settle(host)
            host.key_points.ahead = True
            for _ in range(6):
                if not host.key_points.idle():
                    break
                settle(host)
        elif scenario == 'drill':
            host.drills.start({'id': 'd1'})
            settle(host)
            host.drills.send('d1')
            settle(host)
        else:
            raise SystemExit(f'unknown scenario {scenario}')
    finally:
        host.close()
    json.dump(runner.prompts, sys.stdout, ensure_ascii=False, indent=1)


if __name__ == '__main__':
    main(*sys.argv[1:3])
