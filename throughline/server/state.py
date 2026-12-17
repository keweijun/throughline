"""The interface's copy of a course: `/api/state`, projected to the fields the web interface reads (issue #62).

Domain operations keep every field; only this HTTP view leaves out build-time audit fields, frozen prompt snapshots and
text no view shows, so the state stays small on large courses.
"""
import hashlib
import json
import threading

from ..streaming import PREPARED_STEP
from .. import practice as practice_ops

# Channels whose text a view shows: lessons and side-question answers. Other turns only report their status.
SHOWN = ('mainline', 'sidequestion', 'drill')
REF = ('source_id', 'revision', 'unit_id')
CONCEPT = ('id', 'title', 'prerequisites', 'objective', 'goal')
COVERAGE = REF + ('concept_ids', 'disposition', 'verification')
JOB = ('id', 'concept_id', 'status', 'reason', 'created_at')
SOURCE = ('id', 'path', 'revision', 'status', 'converted_from', 'pages', 'pages_read', 'problem_pages')
INTERACTION = ('id', 'role', 'text', 'concept_id')


def _pick(item, keys):
    return {k: item[k] for k in keys if k in item}


def public_turn(summary):
    """A turn summary (`stream.summaries`) as the interface keeps it: `text` is the streamed text, and the final text
    once complete."""
    summary = {k: v for k, v in summary.items() if k not in ('final_text', 'metrics', 'prompt')}
    if summary['channel'] not in SHOWN:
        summary.update(text='', attempts=[], source_refs=[])
    return summary


def _exercise(exercise):
    projected = _pick(exercise, REF + ('question', 'part_of'))
    if 'other_parts' in exercise:
        projected['other_parts'] = [_pick(p, ('question', 'concept_id')) for p in exercise['other_parts']]
    return projected


def _concept(concept):
    projected = _pick(concept, CONCEPT)
    if 'links' in concept:
        projected['links'] = [_pick(r, REF) for r in concept['links']]
    if 'exercises' in concept:
        projected['exercises'] = [_exercise(e) for e in concept['exercises']]
    return projected


def curriculum(model):
    """The route, chapters and what views read of each section, with a version of the whole plan, which the section
    preview reads."""
    return {'version': hashlib.sha1(json.dumps(model, ensure_ascii=False).encode()).hexdigest(),
            'route': model['route'], 'chapters': model['chapters'],
            'concepts': [_concept(c) for c in model['concepts']],
            'coverage': [_pick(c, COVERAGE) for c in model.get('coverage', [])]}


def public_question(branch):
    selected = branch.get('selected_lecture')
    slim = {**branch, 'selected_lecture': {'id': selected['id']} if selected else None}
    # The interface already holds the exercise; only the host's prompt needs the frozen copy.
    slim.pop('selected_exercise', None)
    return slim


def _course(host):
    status = host.operation({'op': 'course.status'})
    # A course started fresh from someone else's package: the goal it was built for, until the learner gives their own.
    shared = {'imported': status.get('imported'), 'built_for': status.get('built_for') if not status.get('profile') else None}
    return {'course': {**status['course'], **shared, 'key': host.course_key}, 'position': status['position'], 'sources': [_pick(s, SOURCE) for s in status['sources']]}


def _practice(host):
    practice = host.practice.state()
    # Review questions and their requests live on the review page, not among a section's exercises (ADR 0008).
    # Chapter recaps and quiz questions carry chapter_id; the chapter page lists them, section views leave them out.
    # Replaced and retired exercises are kept for the record only (ADR 0011).
    return {'practice': {'tasks': [t for t in practice['tasks'] if t['origin'] != 'review' and t['status'] not in practice_ops.HIDDEN],
                         'jobs': [j for j in practice['jobs'] if j.get('purpose') != 'review']},
            'review': host.review.state(practice)}


def _preparation(host):
    view = host.operation({'op': 'preparation.view', 'brief': True})
    return {'jobs': [_pick(j, JOB) for j in view['jobs']], 'next_concept_id': view['next_concept_id']}


def _session(host):
    session = host.operation({'op': 'session.resume', 'recent_limit': 20})
    return {'recent_interactions': [_pick(i, INTERACTION) for i in session['recent_interactions']]}


# Each part is one or more top-level keys of the state; the interface reloads the parts a `changed` scope names alone.
PARTS = {
    'course': _course,
    'preferences': lambda host: host.operation({'op': 'preferences.view'}),
    'curriculum': lambda host: {'curriculum': curriculum(host.operation({'op': 'curriculum.view'}))},
    'session': lambda host: {'session': _session(host)},
    'deferred_explanations': lambda host: host.operation({'op': 'deferred.list'}),
    # A prepared step stays hidden until Continue reveals it.
    'turns': lambda host: {'turns': [public_turn(t) for t in host.operation({'op': 'stream.summaries'})['turns']
                                     if t['channel'] != PREPARED_STEP]},
    'questions': lambda host: {'questions': [public_question(b) for b in host.questions.list()]},
    'practice': _practice,
    'preparation': lambda host: {'preparation': _preparation(host)},
    'settings': lambda host: {'settings': host.settings.public()},
    'lessons': lambda host: host.operation({'op': 'lesson.list'}),
    'annotations': lambda host: host.operation({'op': 'annotations.list'}),
    'memory': lambda host: {'memory': host.operation({'op': 'memory.view'})['entries'],
                            'memory_requests': host.operation({'op': 'memory.requests'})['requests']},
    'course_changes': lambda host: host.operation({'op': 'course_change.list'}),
    'builds': lambda host: {'builds': host.builds.state()},
    'key_points': lambda host: host.operation({'op': 'key_points.view'}),
    # Worked out from exercises, review answers and check answers on every load; nothing of it is stored.
    'drills': lambda host: {'drills': host.drills.state()},
    'handoffs': lambda host: host.operation({'op': 'handoff.list'}),
    'sheets': lambda host: host.operation({'op': 'sheet.list'}),
    'mistakes': lambda host: {'mistakes': host.operation({'op': 'mistakes.list'})['entries']},
}
# Parts a `changed` event may reload without the rest of the state.
ALONE = ('preparation', 'settings', 'builds', 'memory', 'key_points')
# Parts that read something besides the course database, so a cached copy cannot tell when they change: the teacher
# settings file. Practice also carries review warm-ups, which come due as time passes on the review clock, so it is
# built again once that clock has moved on a minute.
UNCACHED = ('settings',)
CLOCKED = ('practice',)


def build(host, parts=None):
    state = {}
    for name in parts or PARTS:
        state.update(PARTS[name](host))
    return state


def _fragment(part):
    """A part's keys as the inside of a JSON object, so cached parts join into the state without encoding them again."""
    return json.dumps(part, ensure_ascii=False, separators=(',', ':'))[1:-1]


class Cache:
    """The state as JSON, each part built again only once the course database has changed (`Host.data_version`).

    A large course's state takes a few hundred milliseconds to build and is several megabytes, and the interface loads it
    after every action and every turn that starts or ends, so most loads would build the same state again. Reading the
    database version and building happen under one lock: two loads at once share one build."""

    def __init__(self):
        self.lock = threading.Lock()
        self.version = None
        self.cached = {}  # part -> (its JSON fragment, the review clock's minute it was built in), as built at `version`

    def json(self, host, parts=None):
        with self.lock:
            version = host.data_version()
            if version is None or version != self.version:
                self.cached, self.version = {}, version
            minute = int(host.review.clock() // 60)
            fragments = []
            for name in parts or PARTS:
                fragment, built = self.cached.get(name, (None, None))
                if fragment is None or (name in CLOCKED and built != minute):
                    fragment = _fragment(PARTS[name](host))
                    if name not in UNCACHED and version is not None:
                        self.cached[name] = (fragment, minute)
                if fragment:
                    fragments.append(fragment)
            # A part built just now may have stored something (practice records a job a crash left unrecorded); the
            # next load builds the parts again, and this one is still accurate.
            if host.data_version() != version:
                self.cached, self.version = {}, None
        return ('{' + ','.join(fragments) + '}').encode()
