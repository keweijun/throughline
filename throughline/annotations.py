"""Learner annotations: highlights, notes and bookmarks. The learner's own records, never teaching data or evidence."""
import time
from . import images as attached
from .store import OperationError
from .teaching import require_text, validate_concept

KINDS = ('highlight', 'note', 'bookmark')
MAX_NOTE = 4000
MAX_PASSAGE = 4000


def _text(request, key, limit):
    value = request.get(key, '')
    if not isinstance(value, str):
        raise OperationError('invalid_request', key + ' must be a string')
    value = value.strip()
    if len(value) > limit:
        raise OperationError('invalid_request', f'{key} is longer than {limit} characters')
    return value


def _source(request):
    source = request.get('source')
    if source is None:
        return None
    if not isinstance(source, dict):
        raise OperationError('invalid_request', 'source must be an object')
    ref = {key: require_text(source, key) for key in ('source_id', 'revision', 'unit_id')}
    if isinstance(source.get('label'), str):
        ref['label'] = source['label']
    if isinstance(source.get('page'), int) and source['page'] > 0:
        ref['page'] = source['page']
    return ref


def _images(store, request, previous=None):
    """Images attached to the note: those in the request, an empty list removing them all, or else the ones it had."""
    if request.get('images') == []:
        return []
    if 'images' in request:
        return attached.validate(store.workspace, request)
    return (previous or {}).get('images', [])


def _with_images(annotation, images):
    """Only an annotation with images carries the field, so older records and image-free ones look the same."""
    annotation = {key: value for key, value in annotation.items() if key != 'images'}
    return {**annotation, 'images': images} if images else annotation


def list_annotations(store, request):
    items = sorted(store.list('annotations'), key=lambda a: a['created_at'])
    if request.get('concept_id'):
        items = [a for a in items if a['concept_id'] == request['concept_id']]
    return {'annotations': items}


def save(store, request):
    identifier = require_text(request, 'id')
    previous = store.get('annotations', identifier)
    if previous and previous.get('from_sender'):
        raise OperationError('read_only', "A note that came with a shared course is the sender's; it can be deleted but not changed")
    note = _text(request, 'note', MAX_NOTE)
    images = _images(store, request, previous)
    if previous:
        # Only the note and its images change after creation; where an annotation points is fixed.
        updated = _with_images({**previous, 'note': note, 'updated_at': time.time()}, images)
        if updated['kind'] == 'note' and not note and not images:
            raise OperationError('invalid_request', 'A note needs text or an image')
        return {'annotation': store.put('annotations', identifier, updated)}
    kind = request.get('kind')
    if kind not in KINDS:
        raise OperationError('invalid_request', 'kind must be highlight, note or bookmark')
    passage = _text(request, 'passage', MAX_PASSAGE)
    turn_id, task_id = request.get('turn_id'), request.get('task_id')
    source = _source(request)
    # A section's key points have no lesson of their own; a passage in them is found in the section's current points.
    key_points = request.get('key_points')
    if key_points not in (None, False, True):
        raise OperationError('invalid_request', 'key_points must be true or false')
    key_points = key_points or None
    sheet_id = request.get('sheet_id')
    if sheet_id is not None and (not isinstance(sheet_id, str) or store.get('sheets', sheet_id) is None):
        raise OperationError('invalid_request', 'sheet_id must be a sheet')
    concept_id = request.get('concept_id')
    # A lesson, side-question answer or exercise already belongs to a section, so that section wins. A drill reply and a
    # sheet can cover several; the interface names the one to file them under.
    if turn_id is not None:
        turn = store.get('streams', turn_id) if isinstance(turn_id, str) else None
        if not turn or turn['channel'] not in ('mainline', 'sidequestion', 'drill'):
            raise OperationError('invalid_request', 'turn_id must be a lesson, a side-question answer or a drill reply')
        concept_id = turn.get('concept_id') or concept_id
    if task_id is not None:
        task = store.get('practice_tasks', task_id) if isinstance(task_id, str) else None
        if not task:
            raise OperationError('invalid_request', 'task_id must be an exercise')
        concept_id = task['concept_id']
    concept_id = require_text({'concept_id': concept_id}, 'concept_id')
    validate_concept(store, concept_id)
    if key_points and store.get('key_points', concept_id) is None:
        raise OperationError('invalid_request', 'key_points needs a section that has key points')
    anchors = sum(anchor is not None for anchor in (turn_id, task_id, source, key_points, sheet_id))
    if kind == 'highlight' and (not passage or anchors != 1):
        raise OperationError('invalid_request', 'A highlight needs a passage in one lesson, answer, drill reply, exercise, source, key points or sheet')
    if anchors > 1:
        raise OperationError('invalid_request', 'An annotation points to at most one place')
    if kind == 'note' and not note and not images:
        raise OperationError('invalid_request', 'A note needs text or an image')
    if kind == 'bookmark' and images:
        raise OperationError('invalid_request', 'A bookmark has no images; add a note instead')
    if kind == 'bookmark' and passage:
        raise OperationError('invalid_request', 'A bookmark has no passage; highlight it instead')
    # A passage can repeat in its text; this says which repeat was marked. Records without it mean the first.
    occurrence = request.get('occurrence', 0)
    if not isinstance(occurrence, int) or isinstance(occurrence, bool) or occurrence < 0 or (occurrence and not passage):
        raise OperationError('invalid_request', 'occurrence must be a non-negative integer, for a passage')
    now = time.time()
    annotation = _with_images({'id': identifier, 'kind': kind, 'concept_id': concept_id, 'turn_id': turn_id, 'task_id': task_id, 'source': source,
                               'passage': passage, 'occurrence': occurrence, 'note': note, 'created_at': now, 'updated_at': now}, images)
    if key_points:
        annotation['key_points'] = True
    if sheet_id:
        annotation['sheet_id'] = sheet_id
    return {'annotation': store.put('annotations', identifier, annotation)}


def delete(store, request):
    identifier = require_text(request, 'id')
    if store.get('annotations', identifier) is None:
        raise OperationError('unknown_annotation', identifier)
    store.delete('annotations', identifier)
    return {'deleted': identifier}


OPERATIONS = {'annotations.list': list_annotations, 'annotations.save': save, 'annotations.delete': delete}
