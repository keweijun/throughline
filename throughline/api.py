import sqlite3
import uuid
from importlib import import_module
from pathlib import Path
from . import migrations, moving
from .moving import MOVING
from .store import Store, OperationError

# Add operation modules here; each exports OPERATIONS: name -> (store, request).
MODULES = ('core', 'sources', 'curriculum', 'teaching', 'evidence', 'background', 'streaming', 'branches', 'practice', 'preparation', 'preferences', 'annotations', 'chapter_builds', 'review', 'memory', 'lessons', 'widgets', 'course_changes', 'readings', 'key_points', 'mistakes', 'drills', 'handoffs', 'sheets', 'covers', 'concept_graph')

# Operations that only read run without the write lock, beside a writer. One that writes after all is run again as a write.
READS = {'annotations.list', 'background.view', 'branch.list', 'branch.read', 'chapter_build.list', 'concept_graph.view', 'course.status', 'cover.list',
         'course_change.history', 'course_change.list', 'curriculum.chapter.view', 'curriculum.check', 'curriculum.context', 'curriculum.coverage', 'curriculum.view',
         'deferred.list', 'drill.list', 'handoff.list', 'evidence.unresolved', 'evidence.view', 'interaction.read', 'key_points.pending', 'key_points.view', 'lesson.list', 'lesson.read',
         'memory.consolidations', 'mistakes.list', 'memory.prompt', 'memory.requests', 'memory.view', 'practice.list', 'preferences.view', 'preparation.view', 'review.context',
         'review.sets', 'review.warm_ups', 'session.resume', 'sheet.list', 'source.figure', 'source.read', 'source.render', 'source.search', 'source.units', 'stream.list', 'stream.read', 'stream.summaries',
         'widgets.list'}


class _NeedsWrite(Exception):
    pass


# Every write made outside the open course's host, by Codex through the command say, leaves a new token here; the app
# reloads the open course when it changes. The host passes announce=False, since it announces its own changes.
CHANGED = '.learning-changed'


def execute(workspace, request, announce=True):
    if not isinstance(request, dict) or not isinstance(request.get('op'), str):
        raise OperationError('invalid_request', 'Request must be an object with an op string')
    operations = {}
    for name in MODULES:
        operations.update(import_module(f'.{name}', __package__).OPERATIONS)
    handler = operations.get(request['op'])
    if handler is None:
        raise OperationError('unknown_operation', request['op'])
    store = Store(workspace, create=request['op'] == 'course.init')
    try:
        if request['op'] in READS:
            try:
                return _read(store, handler, request)
            except _NeedsWrite:
                pass
        result = _write(store, handler, request)
    finally:
        store.db.close()
    if announce:
        try:
            (Path(workspace) / CHANGED).write_text(uuid.uuid4().hex, encoding='utf-8')
        except OSError:
            pass  # the change is stored; the app shows it with the next one
    return result


def _read(store, handler, request):
    store.db.execute('PRAGMA query_only=1')
    try:
        with store.db:
            store.db.execute('BEGIN')
            if store.get('course', 'metadata') is None:
                raise OperationError('course_not_initialized', 'Run course.init first')
            if migrations.version(store) != migrations.VERSION:
                raise _NeedsWrite  # to migrate, or to refuse a newer course
            try:
                return handler(store, request)
            except sqlite3.OperationalError as exc:
                if 'readonly' in str(exc):
                    raise _NeedsWrite
                raise
    finally:
        store.db.execute('PRAGMA query_only=0')


def _write(store, handler, request):
    with store.db:
        store.db.execute('BEGIN IMMEDIATE')
        # Checked under the write lock: the course was moved (or is being moved) since this connection opened it, and
        # what this write saves, a source's snapshot say, would land outside it. A marker that a move left behind when
        # it died before moving the course is cleared (`moving.leftover`).
        marked = (store.workspace / MOVING).exists()
        if marked and (store.workspace / 'course.sqlite3').is_file() and moving.leftover(store.workspace):
            (store.workspace / MOVING).unlink(missing_ok=True)
            marked = False
        if marked or not (store.workspace / 'course.sqlite3').is_file():
            raise OperationError('course_moved', 'This course was moved to the trash, or is being moved; restore it, '
                                                 'or try again, to change it')
        if store.get('course', 'metadata') is None:
            if request['op'] != 'course.init':
                raise OperationError('course_not_initialized', 'Run course.init first')
            result = handler(store, request)
            migrations.mark_current(store)
            return result
        migrations.upgrade(store)
        if request['op'] in ('position.save', 'mainline.enter'):
            request_id = request.get('request_id')
            if not isinstance(request_id, str) or not request_id.strip():
                raise OperationError('invalid_request', 'Checkpoint mutations require request_id')
            receipt = store.get('checkpoint_receipts', request_id)
            if receipt:
                if receipt['request'] != request:
                    raise OperationError('id_conflict', request_id)
                return {'replayed': True, 'position': store.get('course', 'position'), 'original_result': receipt['result']}
            result = handler(store, request)
            store.put('checkpoint_receipts', request_id, {'request': request, 'result': result})
            return {**result, 'replayed': False}
        return handler(store, request)
