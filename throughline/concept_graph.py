"""The concept graph, for concept links: the ideas a course teaches and how they connect, so a word a lesson links can
show what the idea is, where it is taught, what it builds on and what uses it. Codex saves it in Studio, a chapter at a
time or whole; lessons link its concepts as `[words](concept:<id>)`. It is the data behind the links, never drawn.

This is the reference for the TypeScript app's `app/core/ops/concept-graph.ts`, which the Python app does not otherwise
use. A concept belongs to the learning section that first teaches it (a section is stored as a "concept" for historical
reasons). Edges: `builds_on` (from needs to first), `part_of` (from is a part of to), `contrasts` (easily confused)."""
import re
import time

from . import curriculum, handoffs
from .store import OperationError

GRAPH = 'concept_graph'
ID = re.compile(r'^[a-z0-9][a-z0-9-]{0,79}$')
LEVELS = ('core', 'supporting')
KINDS = ('builds_on', 'part_of', 'contrasts')
MAX_NODES = 1000
MAX_EDGES = 4000
MAX_NAME = 80
MAX_SUMMARY = 400
MAX_ALIASES = 6


def graph(store):
    return store.get(GRAPH, 'graph') or {'nodes': [], 'edges': []}


def _text(value, field, limit, required=False):
    if value in (None, '') and not required:
        return None
    if not isinstance(value, str) or not value.strip() or len(value.strip()) > limit:
        raise OperationError('invalid_graph', f'{field} is nonempty text of at most {limit} characters')
    return value.strip()


def _node(value, route):
    if not isinstance(value, dict):
        raise OperationError('invalid_graph', 'Each concept is {id, name, section, level, summary?, aliases?}')
    identifier = value.get('id')
    if not isinstance(identifier, str) or not ID.match(identifier):
        raise OperationError('invalid_graph', f'Concept id {identifier!r} uses lowercase letters, digits and hyphens')
    section = value.get('section')
    if section not in route:
        raise OperationError('unknown_concept', f'Concept {identifier}: section {section!r} is not on the route')
    level = value.get('level', 'supporting')
    if level not in LEVELS:
        raise OperationError('invalid_graph', f'Concept {identifier}: level is core or supporting')
    node = {'id': identifier, 'name': _text(value.get('name'), 'name', MAX_NAME, True), 'section': section, 'level': level}
    summary = _text(value.get('summary'), 'summary', MAX_SUMMARY)
    if summary:
        node['summary'] = summary
    aliases = value.get('aliases') or []
    if not isinstance(aliases, list) or len(aliases) > MAX_ALIASES:
        raise OperationError('invalid_graph', f'Concept {identifier}: aliases is a list of at most {MAX_ALIASES} names')
    names = list(dict.fromkeys(_text(a, 'alias', MAX_NAME, True) for a in aliases))
    if names:
        node['aliases'] = names
    return node


def _edge(value, known):
    if not isinstance(value, dict):
        raise OperationError('invalid_graph', 'Each edge is {from, to, kind}')
    start, end, kind = value.get('from'), value.get('to'), value.get('kind')
    if kind not in KINDS:
        raise OperationError('invalid_graph', 'An edge kind is builds_on, part_of or contrasts')
    for item in (start, end):
        if item not in known:
            raise OperationError('unknown_node', f'Edge {start} -> {end}: no concept {item!r} in the graph')
    if start == end:
        raise OperationError('invalid_graph', f'Edge {start} -> {end} joins a concept to itself')
    return {'from': start, 'to': end, 'kind': kind}


def _key(edge):
    ends = sorted((edge['from'], edge['to'])) if edge['kind'] == 'contrasts' else [edge['from'], edge['to']]
    return (edge['kind'], *ends)


def save(store, request):
    """Save the graph: `nodes` and `edges`. With `chapter_id` they replace that chapter's concepts and the edges leaving
    them, and the rest stays (edges into a concept the save removed are dropped); without it they replace the whole
    graph. `handoff_id` links the save to the hand-off that asked for it."""
    model = curriculum.model(store)
    route = set(model['route'])
    nodes, edges = request.get('nodes'), request.get('edges', [])
    if not isinstance(nodes, list) or not isinstance(edges, list):
        raise OperationError('invalid_graph', 'nodes and edges are lists')
    chapter_id = request.get('chapter_id')
    sections = route
    if chapter_id is not None:
        chapter = next((c for c in model['chapters'] if c['id'] == chapter_id), None)
        if chapter is None:
            raise OperationError('unknown_chapter', str(chapter_id))
        sections = set(chapter['concept_ids'])
    fresh = [_node(n, route) for n in nodes]
    outside = next((n for n in fresh if n['section'] not in sections), None)
    if outside:
        raise OperationError('invalid_graph', f"Concept {outside['id']} belongs to a section outside chapter {chapter_id}")
    old = graph(store)
    kept = [n for n in old['nodes'] if chapter_id and n['section'] not in sections]
    ids = [n['id'] for n in kept + fresh]
    twice = next((i for k, i in enumerate(ids) if i in ids[:k]), None)
    if twice:
        raise OperationError('invalid_graph', f'Concept id {twice} is used twice')
    if len(ids) > MAX_NODES:
        raise OperationError('invalid_graph', f'A course graph has at most {MAX_NODES} concepts')
    known = set(ids)
    replaced = {n['id'] for n in old['nodes'] if n['section'] in sections}
    merged, dropped = {}, 0
    if chapter_id:
        for edge in old['edges']:
            if edge['from'] in replaced:
                continue
            if edge['from'] in known and edge['to'] in known:
                merged[_key(edge)] = edge
            else:
                dropped += 1
    own = {n['id'] for n in fresh}
    for value in edges:
        edge = _edge(value, known)
        if chapter_id and edge['from'] not in own:
            raise OperationError('invalid_graph', f"Edge {edge['from']} -> {edge['to']}: a chapter's save sends only edges from its own concepts")
        merged[_key(edge)] = edge
    if len(merged) > MAX_EDGES:
        raise OperationError('invalid_graph', f'A course graph has at most {MAX_EDGES} edges')
    order = {cid: i for i, cid in enumerate(model['route'])}
    value = {'nodes': sorted(kept + fresh, key=lambda n: order.get(n['section'], 10 ** 9)), 'edges': list(merged.values()), 'updated_at': time.time()}
    store.put(GRAPH, 'graph', value)
    handoffs.record_result(store, request.get('handoff_id'), {'kind': 'concept_graph', 'chapter_id': chapter_id})
    return {'graph': value, 'dropped_edges': dropped}


def view(store, _request):
    """The course's concept graph."""
    return {'graph': graph(store)}


OPERATIONS = {'concept_graph.save': save, 'concept_graph.view': view}
