"""A scripted `codex app-server` for Studio tests: `python fake_studio_server.py <log> [old]`.

It logs every message it receives to <log> as JSON lines. A turn's text picks its script: "approve" asks to run a
command and replies with the learner's decision, "ask" asks a question and replies with the answer, "wait" keeps
running until it is steered or interrupted, "busy" works through a long turn with lots of output until the test
ends it, "go silent" starts a turn and then stops answering anything, "ignore stop" keeps running and answers
`turn/interrupt` without ever ending the turn, "interview" asks two questions in its answer as newer Codex does, and a reply to them is read back; "links" answers with links to files
in the library folder, the Studio fixture's course, the web and the page; anything else replies "done". A
turn with an output schema writes a chat's title from the first words of its prompt. With `old` it lacks
`turn/steer`, as an older Codex would."""
import json
import sys
import time
from pathlib import Path

log = open(sys.argv[1], 'a', encoding='utf-8')
old = len(sys.argv) > 2 and sys.argv[2] == 'old'
# 'unsandboxed': Windows without Codex's sandbox until a setup; 'unsandboxed-fail': a setup that never works.
sandbox = sys.argv[2] if len(sys.argv) > 2 and sys.argv[2].startswith('unsandboxed') else 'ready'
threads, turns = {}, {}
stubborn = set()  # turns that ignore turn/interrupt
waiting = {}  # server request id -> (thread, turn, kind)
asked = iter(range(900, 10000))
LINE = chr(10)


def send(message):
    sys.stdout.write(json.dumps(message) + LINE)
    sys.stdout.flush()


def note(method, params):
    send({'method': method, 'params': params})


def thread(tid, **extra):
    return {'id': tid, 'name': None, 'preview': '', 'createdAt': 1, 'updatedAt': int(time.time()), 'status': {'type': 'idle'},
            'turns': [], **threads.get(tid, {}), **extra}


def message(tid, turn, text, item='m'):
    entry = {'type': 'agentMessage', 'id': f'{turn}-{item}', 'text': '', 'phase': 'final_answer'}
    note('item/started', {'threadId': tid, 'turnId': turn, 'item': entry})
    note('item/agentMessage/delta', {'threadId': tid, 'turnId': turn, 'itemId': entry['id'], 'delta': text})
    note('item/completed', {'threadId': tid, 'turnId': turn, 'item': {**entry, 'text': text}})
    turns[turn]['items'].append({**entry, 'text': text})


def busy(tid, turn, steps):
    """A long turn as Codex works through a big request: commentary, reasoning, reads, searches and commands with
    long output, streamed in small pieces; then a command that prints a line every 50 ms until the test creates
    `busy.release` beside the log, and the answer. A test reads the transcript while it runs however fast this computer
    is, and lets it end."""
    def item(entry, deltas=(), method=None, key='delta'):
        note('item/started', {'threadId': tid, 'turnId': turn, 'item': {**entry, 'status': 'inProgress'} if 'status' in entry else entry})
        for delta in deltas:
            note(method, {'threadId': tid, 'turnId': turn, 'itemId': entry['id'], key: delta})
        note('item/completed', {'threadId': tid, 'turnId': turn, 'item': entry})
        turns[turn]['items'].append(entry)

    for n in range(steps):
        item({'type': 'agentMessage', 'id': f'{turn}-c{n}', 'text': f'Looking at part {n}.', 'phase': 'commentary'})
        item({'type': 'reasoning', 'id': f'{turn}-r{n}', 'summary': [f'Part {n} needs a check.'], 'content': []})
        for k, (kind, extra) in enumerate([('read', {'name': f'notes{n}.md', 'path': f'inputs/notes{n}.md'}),
                                           ('search', {'query': f'term{n}', 'path': 'inputs'})]):
            item({'type': 'commandExecution', 'id': f'{turn}-x{n}-{k}', 'command': f"/bin/zsh -lc 'look {n} {k}'", 'cwd': '.',
                  'status': 'completed', 'commandActions': [{'type': kind, 'command': f'look {n} {k}', **extra}],
                  'aggregatedOutput': 'line\n' * 50, 'exitCode': 0})
        output = [f'output {n} line {i} ' + 'x' * 60 + LINE for i in range(400)]
        item({'type': 'commandExecution', 'id': f'{turn}-run{n}', 'command': f"/bin/zsh -lc 'python build.py {n}'", 'cwd': '.',
              'status': 'completed', 'commandActions': [{'type': 'unknown', 'command': f'python build.py {n}'}],
              'aggregatedOutput': ''.join(output), 'exitCode': 0},
             [''.join(output[i:i + 20]) for i in range(0, len(output), 20)], 'item/commandExecution/outputDelta')
    release = Path(sys.argv[1]).with_name('busy.release')
    watch = {'type': 'commandExecution', 'id': f'{turn}-watch', 'command': "/bin/zsh -lc 'python build.py --watch'", 'cwd': '.',
             'status': 'completed', 'commandActions': [{'type': 'unknown', 'command': 'python build.py --watch'}], 'exitCode': 0}
    note('item/started', {'threadId': tid, 'turnId': turn, 'item': {**watch, 'status': 'inProgress'}})
    printed = []
    while not release.exists():
        printed.append(f'watching line {len(printed)} ' + 'x' * 60 + LINE)
        note('item/commandExecution/outputDelta', {'threadId': tid, 'turnId': turn, 'itemId': watch['id'], 'delta': printed[-1]})
        time.sleep(0.05)
    watch['aggregatedOutput'] = ''.join(printed)
    note('item/completed', {'threadId': tid, 'turnId': turn, 'item': watch})
    turns[turn]['items'].append(watch)
    message(tid, turn, 'All parts are built.')
    finish(tid, turn)


def finish(tid, turn, status='completed'):
    turns[turn]['status'] = status
    turns[turn]['completedAt'] = time.time()
    turns[turn]['durationMs'] = int((turns[turn]['completedAt'] - turns[turn]['startedAt']) * 1000)
    note('turn/completed', {'threadId': tid, 'turn': turns[turn]})


for line in sys.stdin:
    request = json.loads(line)
    log.write(line if line.endswith(LINE) else line + LINE)
    log.flush()
    method, params, rid = request.get('method'), request.get('params') or {}, request.get('id')
    if method is None and rid in waiting:
        tid, turn, kind = waiting.pop(rid)
        result = request.get('result') or {}
        if kind == 'approve':
            message(tid, turn, 'decision: ' + str(result.get('decision')))
        else:
            message(tid, turn, 'answer: ' + json.dumps(result.get('answers'), sort_keys=True))
        finish(tid, turn)
        continue
    if rid is None:
        continue
    reply = {}
    if method in ('thread/turns/list', 'turn/steer') and params.get('threadId') == '00000000-0000-0000-0000-000000000000':
        if old and method == 'turn/steer':
            send({'id': rid, 'error': {'code': -32601, 'message': 'unknown method'}})
        else:
            send({'id': rid, 'error': {'code': -32600, 'message': 'thread not found'}})
        continue
    if method == 'thread/start':
        tid = f't{len(threads) + 1}'
        threads[tid] = {'cwd': params.get('cwd'), 'ephemeral': bool(params.get('ephemeral'))}
        reply = {'thread': thread(tid)}
        note('thread/started', {'thread': thread(tid)})
    elif method == 'thread/resume':
        reply = {'thread': thread(params['threadId'])}
    elif method == 'thread/list':
        reply = {'data': [thread(t, preview=threads[t].get('preview', '')) for t in threads
                         if not threads[t].get('archived') and not threads[t]['ephemeral']]}
    elif method == 'thread/turns/list':
        mine = [t for t in turns.values() if t['thread'] == params['threadId']]
        reply = {'data': [{k: v for k, v in t.items() if k != 'thread'} for t in reversed(mine)], 'nextCursor': None}
    elif method == 'thread/name/set':
        threads[params['threadId']]['name'] = params['name']
    elif method == 'thread/archive':
        threads[params['threadId']]['archived'] = True
    elif method == 'turn/start':
        tid = params['threadId']
        text = next((i.get('text', '') for i in params['input'] if i['type'] == 'text'), '')
        threads[tid].setdefault('preview', text)
        turn = f'u{len(turns) + 1}'
        turns[turn] = {'id': turn, 'thread': tid, 'items': [{'type': 'userMessage', 'id': turn + '-user', 'content': params['input']}],
                       'status': 'inProgress', 'error': None, 'startedAt': time.time()}
        send({'id': rid, 'result': {'turn': {'id': turn, 'items': [], 'status': 'inProgress'}}})
        note('turn/started', {'threadId': tid, 'turn': {'id': turn, 'items': [], 'status': 'inProgress'}})
        note('item/started', {'threadId': tid, 'turnId': turn, 'item': turns[turn]['items'][0]})
        note('item/completed', {'threadId': tid, 'turnId': turn, 'item': turns[turn]['items'][0]})
        if params.get('outputSchema'):
            # A title: the first words of the prompt the title turn quotes, after "User prompt:".
            words = text.split('User prompt:')[-1].replace('$throughline', '').split()
            message(tid, turn, json.dumps({'title': 'Title: ' + ' '.join(words[:3])}))
            finish(tid, turn)
        elif '<send_user_message_question_reply>' in text:
            replies = json.loads(text.split('\n')[1])
            message(tid, turn, 'answers: ' + '; '.join(f"{r['question']}={r['answer']}" for r in replies))
            finish(tid, turn)
        elif 'interview' in text:
            entry = {'type': 'agentMessage', 'id': f'{turn}-m', 'phase': 'final_answer', 'text': 'A few questions first.',
                     'questions': [{'title': 'What is the goal?', 'options': ['Exam (recommended)', 'Understand $E=mc^2$']},
                                   {'title': 'How deep?', 'options': None}]}
            note('item/started', {'threadId': tid, 'turnId': turn, 'item': {**entry, 'text': '', 'questions': None}})
            note('item/completed', {'threadId': tid, 'turnId': turn, 'item': entry})
            turns[turn]['items'].append(entry)
            finish(tid, turn)
        elif 'links' in text:
            message(tid, turn, 'Updated [outline.md](waves/outline.md) from [the reading](waves/inputs/reading.md:3); '
                               'see [Codex](https://example.com/codex) and [the top](#top).')
            finish(tid, turn)
        elif 'approve' in text:
            ask = next(asked)
            waiting[ask] = (tid, turn, 'approve')
            send({'id': ask, 'method': 'item/commandExecution/requestApproval',
                  'params': {'threadId': tid, 'turnId': turn, 'itemId': 'c1', 'command': 'touch ../outside', 'reason': 'write outside'}})
        elif 'ask' in text:
            ask = next(asked)
            waiting[ask] = (tid, turn, 'ask')
            send({'id': ask, 'method': 'item/tool/requestUserInput',
                  'params': {'threadId': tid, 'turnId': turn, 'itemId': 'q1', 'isBlocking': True,
                             'questions': [{'id': 'goal', 'header': 'Goal', 'question': 'What for?', 'isOther': True,
                                            'isSecret': False, 'options': [{'label': 'Exam', 'description': ''}]}]}})
        elif 'busy' in text:
            busy(tid, turn, 16)
        elif 'go silent' in text:
            time.sleep(3600)
        elif 'ignore stop' in text:
            stubborn.add(turn)
        elif 'wait' not in text:
            message(tid, turn, 'done')
            finish(tid, turn)
        continue
    elif method == 'turn/steer':
        turn = params['expectedTurnId']
        text = next((i.get('text', '') for i in params['input'] if i['type'] == 'text'), '')
        message(turns[turn]['thread'], turn, 'steered: ' + text, item='s')
        send({'id': rid, 'result': {'turnId': turn}})
        finish(turns[turn]['thread'], turn)
        continue
    elif method == 'turn/interrupt':
        send({'id': rid, 'result': {}})
        if params['turnId'] in stubborn:
            continue
        finish(params['threadId'], params['turnId'], 'interrupted')
        continue
    elif method == 'skills/list':
        reply = {'data': [{'cwd': params['cwds'][0], 'errors': [], 'skills': [
            {'name': 'throughline', 'path': '/skills/throughline/SKILL.md', 'description': 'Build or change a course',
             'interface': {'displayName': 'Throughline', 'shortDescription': 'Build a course'}, 'enabled': True, 'scope': 'user'},
            {'name': 'off', 'path': '/skills/off/SKILL.md', 'description': 'Disabled', 'enabled': False, 'scope': 'user'}]}]}
    elif method == 'fuzzyFileSearch':
        reply = {'files': [{'root': params['roots'][0], 'path': 'inputs/waves.md', 'file_name': 'waves.md', 'score': 9},
                           {'root': params['roots'][0], 'path': 'course.sqlite3', 'file_name': 'course.sqlite3', 'score': 1},
                           {'root': params['roots'][0], 'path': 'backups/course-format-6.sqlite3', 'file_name': 'course-format-6.sqlite3', 'score': 1},
                           {'root': params['roots'][0], 'path': 'inputs/waves.sqlite3', 'file_name': 'waves.sqlite3', 'score': 1}]}
    elif method == 'windowsSandbox/readiness':
        # 'ready' unless asked otherwise, so the tests see the same sandboxed turns on Windows
        reply = {'status': 'ready' if sandbox == 'ready' else 'notConfigured'}
    elif method == 'windowsSandbox/setupStart':
        send({'id': rid, 'result': {'started': True}})
        works = sandbox == 'unsandboxed'
        if works:
            sandbox = 'ready'
        note('windowsSandbox/setupCompleted', {'mode': params['mode'], 'success': works,
                                               'error': None if works else 'The learner declined'})
        continue
    send({'id': rid, 'result': reply})
