"""The prompts the Python app sends for a scripted stepped lesson, as JSON on stdout, for comparison with the port.

    .venv/bin/python app/scripts/python-prompts.py <course folder> <scenario>

The course folder holds an old-format course (it is changed: use a copy). Scenarios:
  new-lesson   a New lesson in the current section: step 1, its reply with a plan and a check, the prepared step 2, a
               wrong check answer (step 2 prepared again with a repair), Continue, the prepared step 3, Continue.
  first-lesson enter the section after the current one and start its first lesson.
  first-lesson-images  as first-lesson, on a course whose next section links a PDF page read with a figure and a
               problem: prints {prompts, images}, the image files sent with each prompt by name.
  continue     Continue the unfinished lesson at the position, after dropping any prepared step, so the step is written
               now (only lesson prompts are compared: practice is not ported yet).
Replies come from app/tests/fixtures/lesson-replies.json, by the step number the prompt asks for. The port runs the
same scenario (app/tests/lesson-prompts.test.ts, app/scripts/compare-prompts.ts) and must send identical prompts.
"""
import json
import re
import sys
import tempfile
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
from throughline.server import create_app  # noqa: E402
from throughline.server.settings import TeacherSettings  # noqa: E402

REPLIES = json.loads((ROOT / 'app/tests/fixtures/lesson-replies.json').read_text(encoding='utf-8'))
TEACHER = 'You are a Throughline teacher.'


class Scripted:
    def __init__(self):
        self.prompts = []
        self.images = []  # the image files sent with each prompt, by name

    def run(self, prompt, cwd, emit, cancel, images=()):
        text = str(prompt)
        if not text.startswith(TEACHER) or 'Practice service request' in text:
            return  # background work, practice: not ported yet; no reply, the turn fails quietly
        self.prompts.append(text)
        self.images.append([Path(p).name for p in images])
        step = re.search(r'This reply teaches step (\d+)', text)
        number = step.group(1) if step else '1'
        reply = REPLIES['first'] if 'first lesson for this section' in text or 'first lesson of the chapter' in text else REPLIES.get(number, REPLIES['3'])
        emit({'kind': 'delta', 'text': reply[:20]})
        emit({'kind': 'delta', 'text': reply[20:]})
        emit({'kind': 'final', 'text': reply})
        emit({'kind': 'complete'})


def settle(host):
    for _ in range(200):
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
        if scenario == 'new-lesson':
            host.start_lesson({'id': 'lesson-new', 'kind': 'new'})
            settle(host)
            lesson = host.operation({'op': 'lesson.read', 'id': 'lesson-new'})['lesson']
            check = lesson['steps'][0]['check']
            wrong = next(i for i in range(len(check['options'])) if i != check['correct'])
            host.navigation.answer_check('lesson-new', 'lesson-new', wrong)
            settle(host)
            host.navigation.continue_lesson('lesson-new', {'id': 'continue-1'})
            settle(host)
            host.navigation.continue_lesson('lesson-new', {'id': 'continue-2'})
            settle(host)
        elif scenario == 'first-lesson':
            position = host.operation({'op': 'course.status'})['position']['concept_id']
            following = host.operation({'op': 'curriculum.context', 'concept_id': position})['next_concept_id']
            host.practice.enter(following, 'enter-1')
            settle(host)
            host.start_lesson({'id': 'lesson-first'})
            settle(host)
        elif scenario == 'first-lesson-images':
            # The next section links page 1 of a PDF whose reading lists a figure and a problem (app/tests/scenarios.ts
            # prepares the course), so its first lesson, taught without preparation, sends their images (ADR 0019).
            position = host.operation({'op': 'course.status'})['position']['concept_id']
            following = host.operation({'op': 'curriculum.context', 'concept_id': position})['next_concept_id']
            host.practice.enter(following, 'enter-1')
            settle(host)
            host.start_lesson({'id': 'lesson-first'})
            settle(host)
        elif scenario == 'continue':
            position = host.operation({'op': 'course.status'})['position']['concept_id']
            lesson = next(l for l in host.operation({'op': 'lesson.list', 'concept_id': position})['lessons']
                          if not l.get('replaced_by') and any(not s.get('turn_id') for s in l['steps']))
            host.navigation.discard_prepared()
            host.navigation.continue_lesson(lesson['id'], {'id': 'continue-1'})
            settle(host)
        else:
            raise SystemExit(f'unknown scenario {scenario}')
    finally:
        host.close()
    json.dump(runner.prompts if scenario != 'first-lesson-images' else {'prompts': runner.prompts, 'images': runner.images},
              sys.stdout, ensure_ascii=False, indent=1)


if __name__ == '__main__':
    main(*sys.argv[1:3])
