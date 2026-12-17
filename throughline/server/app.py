"""HTTP surface of the learning host. Loopback only; course operations stay the state authority."""
import asyncio
import contextvars
import hashlib
import hmac
import json
import logging
import os
import re
import secrets
import shutil
import socket
import tempfile
import threading
import time
import uuid
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any, Literal, Optional, Union

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, JSONResponse, RedirectResponse, Response, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, ConfigDict, Field
from starlette.background import BackgroundTask

from .. import activity, checks as codex_checks, files, images as attached, library, packages, updates
from ..api import execute
from ..launcher import Launcher
from ..preferences import LANGUAGES
from ..commands import version
from ..store import OperationError
from . import state as public_state
from .host import EventBus, Host, turn_summary
from .settings import Seen, TeacherSettings
from .studio import LIBRARY, MAX_UPLOAD, Studio, message_input

log = logging.getLogger(__name__)
DIST = Path(__file__).resolve().parent.parent / 'web_dist'
MAX_BODY = 1024 * 1024
# An attached image is uploaded as its own raw body, so a phone photo fits; JSON bodies keep the small limit.
IMAGE_UPLOAD = '/api/images'
MAX_IMAGE = 25 * 1024 * 1024
# A file attached in Studio is uploaded as its own raw body of any type, like an image.
FILE_UPLOAD = '/api/studio/files'
# A course package to import is uploaded the same way (ADR 0020); it holds the course's sources, so it may be large.
PACKAGE_UPLOAD = '/api/library/packages'
MAX_PACKAGE = 4 * 1024 * 1024 * 1024
PACKAGE_TOKEN = re.compile(r'[0-9a-f]{32}')

# Routes for the library, Studio as a whole or this computer; every other /api/ route acts on the open course
# (`course_scoped`). A prefix covers the routes below it.
LIBRARY_ROUTES = ('/api/events', '/api/seen', '/api/settings', '/api/models', '/api/about', '/api/update', '/api/launcher',
                  '/api/checks', '/api/health', '/api/library', '/api/activity', '/api/shutdown', '/api/studio/access',
                  '/api/studio/sandbox', '/api/studio/model', '/api/studio/requests', '/api/sign-in')
COURSE_HEADER = 'x-throughline-course'
# The host a course-scoped request was checked against, for its whole duration; unset outside one (`ActiveHost`).
PINNED = contextvars.ContextVar('pinned_host')


def course_scoped(request):
    """Whether a request acts on the open course, so it must be for the course the page loaded (docs/architecture.md)."""
    path = request.url.path
    if not path.startswith('/api/') or request.query_params.get('scope') == 'library':
        return False
    if path.startswith('/api/studio/threads/') and path.endswith('/course'):  # moves a library chat to a course
        return False
    return not any(path == route or path.startswith(route + '/') for route in LIBRARY_ROUTES)


class Body(BaseModel):
    model_config = ConfigDict(extra='forbid')


class LessonRequest(Body):
    id: Optional[str] = None
    prompt: Optional[str] = None
    kind: Optional[Literal['new', 'pass']] = None  # over a section with a lesson: a New lesson, or another pass (ADR 0023)


class PreferencesRequest(Body):
    language: Optional[Literal['en', 'zh-CN']] = None


class ResumeRequest(Body):
    request_id: str


class QuestionRequest(Body):
    id: Optional[str] = None
    question: str
    selection: Optional[str] = None
    selected_turn_id: Optional[str] = None
    selected_task_id: Optional[str] = None
    main_turn_id: Optional[str] = None
    anchor: Optional[dict] = None
    pause: bool = False
    images: Optional[list[str]] = None


class AnnotationRequest(Body):
    # The interface may choose the ID, so it can show the annotation before the host answers.
    id: Optional[uuid.UUID] = None
    kind: Literal['highlight', 'note', 'bookmark']
    concept_id: Optional[str] = None
    passage: Optional[str] = None
    occurrence: Optional[int] = None
    note: Optional[str] = None
    images: Optional[list[str]] = None
    turn_id: Optional[str] = None
    task_id: Optional[str] = None
    source: Optional[dict] = None
    key_points: Optional[bool] = None
    sheet_id: Optional[str] = None


class NoteRequest(Body):
    note: str
    # Omitted, the note keeps its images; an empty list removes them.
    images: Optional[list[str]] = None


class MemoryRequest(Body):
    text: str


class MemoryAskRequest(Body):
    id: Optional[uuid.UUID] = None
    text: str
    # The section in view; the request turn is anchored there, while the preferences belong to the whole course.
    concept_id: str


class CourseChangeRequest(Body):
    status: Literal['dismissed', 'opened']


class ChoiceRequest(Body):
    choice: Literal['accept', 'decline']


class GenerateRequest(Body):
    concept_id: str


class ReplaceRequest(Body):
    concept_id: str
    note: Optional[str] = None


class PracticeRequest(Body):
    answer: Optional[str] = None
    images: Optional[list[str]] = None
    question: Optional[str] = None
    reason: Optional[str] = None
    note: Optional[str] = None


class NextSectionRequest(Body):
    concept_id: str
    request_id: str


class EnterSectionRequest(Body):
    concept_id: str
    request_id: str


class SkipChapterRequest(Body):
    request_id: str


class ReviewScope(Body):
    chapter_ids: list[str] = []
    concept_ids: list[str] = []


class DrillRequest(Body):
    id: Optional[str] = None
    kind: Optional[Literal['drill', 'chapter', 'warm_up']] = None
    way: Optional[Literal['questions', 'walkthrough', 'explain', 'oral', 'confusable']] = None
    scope: Optional[ReviewScope] = None
    chapter_id: Optional[str] = None
    concept_id: Optional[str] = None
    message: Optional[str] = None
    turn_id: Optional[str] = None


class DrillMessage(Body):
    message: Optional[str] = None
    turn_id: Optional[str] = None


class Handoff(Body):
    id: str
    place: dict[str, str]
    label: str
    request: str
    thread_id: str


class RecallAnswer(Body):
    choice: Union[int, Literal['unsure']]


class StepRequest(Body):
    id: Optional[str] = None


class CheckAnswer(Body):
    choice: Any = None  # an option index or "unsure"; lesson.answer validates it


class SettingsRequest(Body):
    model: str = ''
    small_model: str = ''
    service_tier: str = ''
    small_effort: str = ''
    effort: str = 'medium'


class SeenRequest(Body):
    id: str = Field(pattern=r'^[a-z0-9-]{1,64}$')


class OpenCourseRequest(Body):
    name: str


class RenameCourseRequest(Body):
    title: str


class ArchiveCourseRequest(Body):
    archived: bool


class ImportRequest(Body):
    mode: Literal['continue', 'fresh', 'fresh-with-notes']
    name: Optional[str] = None


class UpdateRequest(Body):
    # The language Codex reports the result in.
    language: Literal['en', 'zh-CN'] = 'en'


class StudioSpan(Body):
    start: int
    end: int


class StudioReference(Body):
    name: str
    path: str


class StudioMessage(Body):
    thread_id: Optional[str] = None
    text: str = ''
    elements: list[StudioSpan] = []
    skills: list[StudioReference] = []
    mentions: list[StudioReference] = []
    images: list[str] = []
    # Where a hand-off came from (a chapter, section or source location), sent to Codex with the message.
    context: Optional[str] = None


class StudioAnswer(Body):
    decision: Optional[str] = None
    answers: Optional[dict[str, list[str]]] = None


class StudioRename(Body):
    name: str


class StudioAccess(Body):
    full_access: bool


class StudioChoice(Body):
    model: str = ''
    effort: str = ''


class StudioRefile(Body):
    name: str


class StudioFile(Body):
    path: str = Field(min_length=1, max_length=4096)
    line: Optional[int] = Field(default=None, ge=1)


class Courses:
    """The course library this host serves and the one course it owns at a time."""

    def __init__(self, root, runner, settings, watch_interval=1.5, studio_command=None):
        self.root = Path(root).resolve() if root else None
        self.runner = runner
        self.settings = settings
        self.events = EventBus()
        self.studio = Studio(self.root, self.events, settings, command=studio_command,
                             path=Path(settings.path).with_name('studio.json'))
        self.lock = threading.Lock()
        self.host = None
        self.watch_interval = watch_interval
        self.stopping = threading.Event()
        self.watcher = None  # the thread running `watch`, once the app has started
        self._stamps = {}  # path -> (file stamp, fingerprint) from the last poll

    def _fingerprints(self):
        paths = [p for p in self.root.iterdir() if p.is_dir() and library.is_course(p)] if self.root and self.root.is_dir() else []
        host = self.host
        if host and host.workspace not in paths:
            paths.append(host.workspace)
        stamps = {}
        for path in paths:
            stamp = library.stamp(path)  # taken before reading, so a write during the read shows at the next poll
            known = self._stamps.get(path)
            stamps[path] = known if known and stamp is not None and known[0] == stamp else (stamp, library.fingerprint(path))
        self._stamps = stamps
        return {path: fingerprint for path, (_, fingerprint) in stamps.items()}

    def watch(self, seen):
        """Tell open tabs when Codex changes a course or the library from outside the app."""
        while not self.stopping.wait(self.watch_interval):
            host = self.host
            current = self._fingerprints()
            if current != seen:
                self.events.publish({'type': 'changed', 'scope': 'library'})
            # The host announces its own writes; any write made outside it, by Codex say, reloads the open course,
            # whatever it changed: exercises, review sets, memory and readings are not in the library's fingerprint.
            if host and host.outside_change():
                self.events.publish({'type': 'changed', 'scope': 'state'})
                host._wake_background()
            seen = current

    def open(self, path):
        path = Path(path).resolve()
        with self.lock:
            if self.host and self.host.workspace == path:
                return self.host
            if self.host:
                self.host.close()
                self.host = None
            self.host = Host(path, runner=self.runner, settings=self.settings, events=self.events)
        self.events.publish({'type': 'changed', 'scope': 'course'})
        return self.host

    def open_named(self, name):
        if self.root is None:
            raise OperationError('no_library', 'This host was started for a single course')
        path = library.course_path(self.root, name)
        if not library.is_course(path):
            raise OperationError('unknown_course', f'No course named {name} in {self.root}')
        return self.open(path)

    # Looking after the library's courses (ADR 0022). Renaming and archiving are safe while a course is open: a rename
    # is one operation through the course's own host, and archiving writes only to the library's own folder. Deleting
    # moves the folder, so it waits for anything being written in the course.

    def named(self, name):
        if self.root is None:
            raise OperationError('no_library', 'This host was started for a single course')
        path = library.course_path(self.root, name)
        if not library.is_course(path):
            raise OperationError('unknown_course', f'No course named {name} in {self.root}')
        return path

    def rename(self, name, title):
        path = self.named(name)
        host = self.host
        if host and host.workspace == path:
            result = host.operation({'op': 'course.rename', 'title': title})
            self.events.publish({'type': 'changed', 'scope': 'state'})
        else:
            result = execute(path, {'op': 'course.rename', 'title': title})
        self.events.publish({'type': 'changed', 'scope': 'library'})
        return {'name': name, 'title': result['course']['title']}

    def archive(self, name, value):
        self.named(name)
        result = library.set_archived(self.root, name, value)
        self.events.publish({'type': 'changed', 'scope': 'library'})
        return result

    def delete(self, name):
        path = self.named(name)
        activity = self.studio.activity(path)
        if activity['running'] or activity['waiting']:
            raise OperationError('course_busy', 'Studio is working in this course. Wait for it to finish, or stop it, then delete the course.')
        closed = False
        with self.lock:
            host = self.host
            if host and host.workspace == path:
                if host.writing():
                    raise OperationError('course_busy', 'Something is being written in this course. Wait for it to finish, then delete the course.')
                host.close()  # pauses background work and lets the course go; open tabs reload to the library
                self.host = None
                closed = True
            entry = library.trash(self.root, name)
        self.studio.move(path, entry['path'])
        self.events.publish({'type': 'changed', 'scope': 'course' if closed else 'library'})
        return {k: entry[k] for k in ('id', 'name', 'title', 'deleted')}

    def restore(self, entry):
        if self.root is None:
            raise OperationError('no_library', 'This host was started for a single course')
        with self.lock:
            restored = library.restore(self.root, entry)
        self.studio.move(restored['trash_path'], restored['path'])
        self.events.publish({'type': 'changed', 'scope': 'library'})
        return {k: restored[k] for k in ('name', 'title')}

    def current(self):
        """The open course's host, or during a course-scoped request the one it was checked against."""
        pinned = PINNED.get(None)
        return pinned[0] if pinned else self.host

    def require(self):
        host = self.current()
        if host is None:
            raise OperationError('no_course', 'Choose a course from the library')
        return host

    def view(self):
        courses = library.list_courses(self.root) if self.root else []
        active = str(self.host.workspace) if self.host else None
        if active and not any(c['path'] == active for c in courses):
            courses.insert(0, library.summary(active))
        for course in courses:  # what Studio is doing in each course, from what this host saw; never starts Codex
            activity = self.studio.activity(Path(course['path']))
            course['studio'] = 'waiting' if activity['waiting'] else 'working' if activity['running'] else None
        return {'root': str(self.root) if self.root else None, 'active': active, 'courses': courses,
                'trash': [{k: e[k] for k in ('id', 'name', 'title', 'deleted')} for e in library.trashed(self.root)] if self.root else [],
                'trash_folder': str(library.trash_dir(self.root)) if self.root else None}

    def close(self):
        self.stopping.set()
        if self.watcher:  # a poll in progress still reads the courses' databases, and may wake the host
            self.watcher.join(5)
        self.studio.close()
        with self.lock:
            if self.host:
                self.host.close()


class ActiveHost:
    """Forwards to the course a request was checked against (`Courses.current`), so routes need not track course
    switches, and a switch while a request runs leaves it on the course it began with."""

    def __init__(self, courses):
        self._courses = courses

    def __getattr__(self, name):
        return getattr(self._courses.require(), name)


class SignIn:
    """Who may use the host's API: a command that sends the host key in `X-Throughline-Key`, or a browser holding the
    sign-in cookie. A browser gets the cookie by opening `/?code=…` with a one-time code, which a command asks for
    (`POST /api/sign-in`), so the key itself never goes in an address, a browser's history or a log. The cookie holds
    a token derived from the key, not the key."""
    LIFETIME = 300  # seconds a code waits for the browser to open it

    def __init__(self, key):
        self.key = key
        self.codes = {}
        self.lock = threading.Lock()
        self.token = hmac.new(key.encode(), b'throughline-browser', hashlib.sha256).hexdigest()

    def issue(self):
        code = secrets.token_hex(16)
        now = time.monotonic()
        with self.lock:
            self.codes = {c: until for c, until in self.codes.items() if until > now}
            self.codes[code] = now + self.LIFETIME
        return code

    def redeem(self, code):
        with self.lock:
            until = self.codes.pop(code, None)
        return until is not None and until > time.monotonic()

    def allows(self, request, cookie):
        command = request.headers.get('x-throughline-key')
        if command is not None:
            return hmac.compare_digest(command.encode(), self.key.encode())
        return hmac.compare_digest((request.cookies.get(cookie) or '').encode(), self.token.encode())


def create_app(workspace=None, port=8765, runner=None, settings=None, library_root=None, watch_interval=1.5, studio_command=None,
               launcher=None, checks=None, opener=None, key=None, sign_in=None):
    """`launcher`, `checks` (a `CodexStatus`) and `opener` (a `files.Opener`) stand in for this computer's launcher,
    Codex and file manager in tests. With a `key` (`library.host_key()`) or a `SignIn` made from it, the API answers
    only a command that sends the key or a browser signed in with a one-time code (`SignIn`)."""
    sign_in = sign_in or (SignIn(key) if key else None)
    courses = Courses(library_root, runner, settings or TeacherSettings(), watch_interval, studio_command)
    seen = Seen(courses.settings.path.with_name('seen.json'))
    launcher = launcher or Launcher()
    opener = opener or files.Opener()
    checks = checks or codex_checks.CodexStatus(courses.settings)
    if workspace:
        courses.open(workspace)
    host = ActiveHost(courses)
    allowed = {f'127.0.0.1:{port}', f'localhost:{port}'}
    origins = {'http://' + h for h in allowed}
    cookie = f'throughline-{port}'  # cookies ignore the port, and another library's host has its own key

    def signed_in(request):
        return sign_in.allows(request, cookie)

    @asynccontextmanager
    async def lifespan(app):
        courses.watcher = threading.Thread(target=courses.watch, args=(courses._fingerprints(),), name='library-watch', daemon=True)
        courses.watcher.start()
        try:
            yield
        finally:
            await asyncio.to_thread(courses.close)

    app = FastAPI(title='Throughline', lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)
    app.state.courses = courses
    app.state.host = courses.host
    app.state.stop = None

    @app.middleware('http')
    async def guard(request: Request, call_next):
        has_body = request.method in ('POST', 'PUT', 'PATCH', 'DELETE')
        image = request.method == 'POST' and request.url.path == IMAGE_UPLOAD
        package = request.method == 'POST' and request.url.path == PACKAGE_UPLOAD
        upload = package or request.method == 'POST' and request.url.path == FILE_UPLOAD
        if has_body:
            try:
                size = int(request.headers.get('content-length', '0'))
            except ValueError:
                size = -1
            limit = MAX_PACKAGE if package else MAX_UPLOAD if upload else MAX_IMAGE if image else MAX_BODY
            if request.headers.get('transfer-encoding') or size < 0 or size > limit:
                return JSONResponse({'error': 'Request body must have a bounded Content-Length'}, 413)
        origin = request.headers.get('origin')
        if request.headers.get('host') not in allowed or (origin is not None and origin not in origins):
            return JSONResponse({'error': 'Invalid local origin'}, 403)
        # A cross-site page can still send a GET without Origin (an <img>, say); browsers label it with Sec-Fetch-Site.
        site = request.headers.get('sec-fetch-site')
        if request.url.path.startswith('/api/') and site is not None and site not in ('same-origin', 'none'):
            return JSONResponse({'error': 'Invalid local origin'}, 403)
        # Any program on this computer can reach loopback; the key keeps out other people's on a shared one.
        if sign_in and request.url.path.startswith('/api/') and request.url.path != '/api/health' and not signed_in(request):
            return JSONResponse({'error': 'This browser is not signed in to Throughline. Open Throughline from its launcher, '
                                          'or run "throughline open".', 'code': 'not_signed_in'}, 401)
        content_type = request.headers.get('content-type', '').split(';')[0].strip()
        if has_body and size and not upload and not (content_type.startswith('image/') if image else content_type == 'application/json'):
            return JSONResponse({'error': 'An image is required' if image else 'JSON required'}, 415)
        pinned = None
        if course_scoped(request):
            # A page names the course it loaded; another course opened since (in another tab, say) must not take
            # what the page sends, nor hand it that course's records. Nothing is read or written before this check.
            current = courses.host
            wanted = request.headers.get(COURSE_HEADER) or request.query_params.get('course')
            if wanted and (current is None or current.course_key != wanted):
                return JSONResponse({'error': 'Another course was opened since this page loaded; reload to continue',
                                     'code': 'course_changed'}, 409)
            pinned = PINNED.set((current,))
        try:
            response = await call_next(request)
        finally:
            if pinned:
                PINNED.reset(pinned)
        response.headers['Cache-Control'] = 'no-store'
        response.headers['X-Content-Type-Options'] = 'nosniff'
        return response

    @app.exception_handler(OperationError)
    async def operation_error(request, exc):
        status = 415 if exc.code == 'unsupported_image' else 404 if exc.code.startswith('unknown_') else 409
        return JSONResponse({'error': str(exc), 'code': exc.code}, status)

    @app.exception_handler(RequestValidationError)
    async def validation_error(request, exc):
        first = exc.errors()[0] if exc.errors() else {}
        field = '.'.join(str(p) for p in first.get('loc', [])[1:])
        return JSONResponse({'error': f"{field}: {first.get('msg', 'invalid request')}" if field else 'Invalid request'}, 400)

    @app.exception_handler(Exception)
    async def internal_error(request, exc):
        # Anything but an OperationError is a bug: log it, and answer in the shape the interface reads.
        log.error('Unhandled error in %s %s', request.method, request.url.path, exc_info=exc)
        return JSONResponse({'error': f'Internal error ({exc.__class__.__name__}); see the host log', 'code': 'internal_error'}, 500)

    @app.get('/api/state')
    def state(only: Optional[str] = None):
        """The whole state, or with `only` the comma-separated parts a `changed` event names (`public_state.ALONE`)."""
        parts = only.split(',') if only else None
        if parts and not set(parts) <= set(public_state.ALONE):
            return JSONResponse({'error': 'only: parts that load alone are ' + ', '.join(public_state.ALONE)}, 400)
        # Plain JSON throughout, so skip FastAPI's encoder, which walks every value; unchanged parts come from the cache.
        host = courses.require()
        return Response(host.state_cache.json(host, parts), media_type='application/json')

    @app.get('/api/events')
    async def events(request: Request):
        subscriber = courses.events.subscribe()

        async def stream():
            try:
                yield 'retry: 1500\n\n'
                while not await request.is_disconnected():
                    try:
                        event = await asyncio.wait_for(subscriber[1].get(), 15)
                    except asyncio.TimeoutError:
                        yield ': keepalive\n\n'
                        continue
                    yield 'data: ' + json.dumps(event, ensure_ascii=False) + '\n\n'
            finally:
                courses.events.unsubscribe(subscriber)
        return StreamingResponse(stream(), media_type='text/event-stream')

    @app.post('/api/lessons')
    def start_lesson(body: LessonRequest):
        return host.start_lesson(body.model_dump())

    @app.post('/api/lessons/{lesson_id}/steps')
    def continue_lesson(lesson_id: str, body: StepRequest):
        result = host.navigation.continue_lesson(lesson_id, body.model_dump())
        return {**result, 'turn': turn_summary(result['turn'])}

    @app.post('/api/lessons/{lesson_id}/steps/{turn_id}/check')
    def answer_check(lesson_id: str, turn_id: str, body: CheckAnswer):
        return host.navigation.answer_check(lesson_id, turn_id, body.choice)

    @app.put('/api/preferences')
    def preferences(body: PreferencesRequest):
        return host.set_preferences(body.model_dump(exclude_none=True))

    @app.post('/api/turns/{identifier}/pause')
    def pause(identifier: str):
        return {'turn': turn_summary(host.pause_turn(identifier)['turn'])}

    @app.post('/api/turns/{identifier}/resume')
    def resume(identifier: str, body: ResumeRequest):
        result = host.resume_turn(identifier, body.request_id)
        return {**result, 'turn': turn_summary(result['turn'])}

    @app.get('/api/concepts/{concept_id}/preview')
    def preview(concept_id: str):
        return host.navigation.preview(concept_id)

    @app.get('/api/sources/{source_id}/{revision}/{unit_id}')
    def source(source_id: str, revision: str, unit_id: str, format: Optional[str] = None):
        result = host.navigation.source(source_id, revision, unit_id, format)
        if isinstance(result, tuple):
            content, media_type = result
            # A file answers Range requests, so a PDF too large for one response still opens.
            return FileResponse(content, media_type=media_type) if isinstance(content, Path) else Response(content, media_type=media_type)
        return result

    @app.get('/api/figures/{figure_id}')
    def figure(figure_id: str, format: Optional[str] = None):
        result = host.navigation.figure(figure_id, format)
        if isinstance(result, tuple):
            return Response(result[0], media_type=result[1])
        return result

    @app.get('/api/search/sources')
    def search_sources(q: str):
        """Search covers the course in the browser, from the state; source text is not part of it, so it is searched here."""
        return host.operation({'op': 'source.search', 'query': q})

    @app.post('/api/questions')
    def ask(body: QuestionRequest):
        result = host.questions.ask(body.model_dump(exclude_none=True))
        return {**result, 'turn': turn_summary(result['turn'])}

    @app.post('/api/questions/{identifier}/replies')
    def reply(identifier: str, body: QuestionRequest):
        result = host.questions.reply(identifier, body.model_dump(exclude_none=True))
        return {**result, 'turn': turn_summary(result['turn'])}

    @app.post('/api/questions/{identifier}/choice')
    def choose(identifier: str, body: ChoiceRequest):
        return host.questions.choose(identifier, body.choice)

    @app.post('/api/questions/{identifier}/return')
    def return_to_mainline(identifier: str):
        return host.questions.return_to_mainline(identifier)

    @app.post('/api/annotations')
    def annotate(body: AnnotationRequest):
        identifier = str(body.id or uuid.uuid4())
        # annotations.save with a known ID edits that note, which creating must never do.
        if any(a['id'] == identifier for a in host.operation({'op': 'annotations.list'})['annotations']):
            raise OperationError('annotation_exists', identifier)
        result = host.operation({'op': 'annotations.save', **body.model_dump(exclude_none=True), 'id': identifier})
        host.changed()
        return result

    @app.put('/api/annotations/{identifier}')
    def edit_annotation(identifier: str, body: NoteRequest):
        result = host.operation({'op': 'annotations.save', 'id': identifier, **body.model_dump(exclude_none=True)})
        host.changed()
        return result

    @app.delete('/api/annotations/{identifier}')
    def remove_annotation(identifier: str):
        result = host.operation({'op': 'annotations.delete', 'id': identifier})
        host.changed()
        return result

    @app.post('/api/memory')
    def ask_memory(body: MemoryAskRequest):
        # The learner tells the teacher in their own words what to remember (ADR 0010).
        result = host.memory.ask(str(body.id or uuid.uuid4()), body.text, body.concept_id)
        host.changed()
        return {'request': result}

    @app.put('/api/memory/{identifier}')
    def edit_memory(identifier: str, body: MemoryRequest):
        result = host.operation({'op': 'memory.save', 'id': identifier, 'text': body.text})
        host.changed()
        return result

    @app.post('/api/memory/{identifier}/confirm')
    def confirm_memory(identifier: str):
        result = host.operation({'op': 'memory.confirm', 'id': identifier})
        host.changed()
        return result

    @app.delete('/api/memory/{identifier}')
    def remove_memory(identifier: str):
        result = host.operation({'op': 'memory.delete', 'id': identifier})
        host.changed()
        return result

    @app.put('/api/course-changes/{identifier}')
    def resolve_course_change(identifier: str, body: CourseChangeRequest):
        # The learner opened a suggested course change in Studio or dismissed it (ADR 0016).
        result = host.operation({'op': 'course_change.resolve', 'id': identifier, 'status': body.status})
        host.changed()
        return result

    @app.post('/api/practice/generate')
    def generate(body: GenerateRequest):
        result = host.practice.generate(body.concept_id)
        return {'tasks': result['tasks']} if 'tasks' in result else {**result, 'turn': turn_summary(result['turn'])}

    @app.post('/api/practice/replace')
    def replace_exercises(body: ReplaceRequest):
        result = host.practice.replace(body.concept_id, body.note)
        return {**result, 'turn': turn_summary(result['turn'])}

    @app.post(IMAGE_UPLOAD)
    async def upload_image(request: Request, scope: str = ''):
        data = await request.body()
        folder = image_folder(scope)
        folder.mkdir(parents=True, exist_ok=True)
        return {'image': await asyncio.to_thread(attached.save, folder, data)}

    @app.get(IMAGE_UPLOAD + '/{name}')
    def image(name: str, scope: str = ''):
        path = attached.path(image_folder(scope), name)
        return FileResponse(path, media_type=attached.TYPES[path.suffix[1:]])

    @app.post('/api/practice/tasks/{task_id}/{action}')
    def practice_action(task_id: str, action: str, body: PracticeRequest):
        result = host.practice.act(task_id, action, body.answer, body.question, body.reason, body.images, body.note)
        return {**result, 'turn': turn_summary(result['turn'])} if 'turn' in result else result

    @app.post('/api/practice/jobs/{job_id}/stop')
    def stop_practice(job_id: str):
        return host.practice.stop(job_id)

    @app.get('/api/review')
    def review_state():
        return host.review.state()

    @app.post('/api/drills')
    def start_drill(body: DrillRequest):
        request = body.model_dump(exclude_none=True)
        if body.scope:
            request['scope'] = {k: v for k, v in body.scope.model_dump().items() if v}
        return host.drills.start(request)

    @app.post('/api/drills/{session_id}/messages')
    def drill_message(session_id: str, body: DrillMessage):
        return host.drills.send(session_id, body.message, body.turn_id)

    @app.delete('/api/sheets/{sheet_id}')
    def delete_sheet(sheet_id: str):
        result = host.operation({'op': 'sheet.delete', 'id': sheet_id})
        host.changed()
        return result

    @app.post('/api/handoffs')
    def save_handoff(body: Handoff):
        result = host.operation({'op': 'handoff.save', **body.model_dump()})
        host.changed()
        return result

    @app.post('/api/review/tasks/{task_id}/answer')
    def answer_recall(task_id: str, body: RecallAnswer):
        return host.review.answer(task_id, body.choice)

    @app.post('/api/review/warm-ups/{concept_id}/dismiss')
    def dismiss_warm_up(concept_id: str):
        return host.review.dismiss_warm_up(concept_id)

    @app.post('/api/sections/next')
    def next_section(body: NextSectionRequest):
        return host.practice.next_section(body.concept_id, body.request_id)

    @app.post('/api/sections/enter')
    def enter_section(body: EnterSectionRequest):
        return host.practice.enter(body.concept_id, body.request_id)

    @app.post('/api/chapters/{chapter_id}/skip')
    def skip_chapter(chapter_id: str, body: SkipChapterRequest):
        return host.practice.skip_chapter(chapter_id, body.request_id)

    @app.post('/api/chapters/{chapter_id}/build')
    def build_chapter(chapter_id: str):
        return host.builds.request(chapter_id)

    @app.post('/api/preparation/retry')
    def retry_preparation():
        result = host.preparation.schedule(retry=True)
        host.changed('preparation')
        return {k: v for k, v in result.items() if k != 'turn'}

    @app.get('/api/seen')
    def seen_view():
        """What this learner has seen once, such as one-time hints (ADR 0017)."""
        return {'seen': seen.all()}

    @app.post('/api/seen')
    def mark_seen(body: SeenRequest):
        return {'seen': seen.add(body.id)}

    @app.get('/api/settings')
    def settings_view():
        return courses.settings.public()

    @app.put('/api/settings')
    def save_settings(body: SettingsRequest):
        result = courses.settings.save(body.model, body.effort, body.small_model, body.service_tier, body.small_effort)
        courses.events.publish({'type': 'changed', 'scope': 'settings'})
        return result

    @app.get('/api/models')
    def models_view():
        try:
            return courses.settings.models()
        except (OSError, RuntimeError) as exc:
            return JSONResponse({'error': str(exc)}, 502)

    @app.get('/api/about')
    def about():
        return {'version': version()}

    @app.get('/api/update')
    def update_view(fresh: bool = False):
        try:
            return updates.check(fresh)
        except OperationError as exc:
            return JSONResponse({'error': str(exc), 'code': exc.code}, 502)

    @app.get('/api/update/install')
    def update_progress():
        return {'update': updates.progress(library.state_dir())}

    @app.post('/api/update/install')
    def update_install(body: UpdateRequest):
        # Stopping the host pauses teaching turns, but a Studio turn writing the course would be cut off.
        if courses.studio.active:
            return JSONResponse({'error': 'Codex is working in Studio; update when it is done', 'code': 'studio_running'}, 409)
        # Codex opens the same course on the same port again, so the waiting tab finds it; `open` names library courses only.
        open_now = courses.host.workspace if courses.host else None
        active = open_now.name if open_now and open_now.parent == courses.root else None
        try:
            return {'update': updates.install(library.state_dir(), port, active, body.language)}
        except OperationError as exc:
            return JSONResponse({'error': str(exc), 'code': exc.code}, 502 if exc.code == 'update_check_failed' else 409)

    @app.get('/api/launcher')
    def launcher_view():
        return {**launcher.status(), 'dismissed': 'launcher' in seen.all()}

    @app.post('/api/launcher/desktop')
    def launcher_to_desktop():
        return launcher.add_to_desktop()

    @app.post('/api/launcher/dock')
    def launcher_to_dock():
        return launcher.add_to_dock()

    @app.post('/api/launcher/show')
    def show_launcher():
        return launcher.show()

    @app.get('/api/checks')
    def checks_view():
        """Whether Codex can run Throughline; the library shows the ones that fail (ADR 0017). Never waits for the
        probe of whether Codex answers: it starts once per host, and `checking` says it is still running."""
        return checks.view()

    @app.post('/api/checks')
    def check_again():
        """Check again, the probe included; the answer arrives through GET."""
        return checks.again()

    @app.get('/api/health')
    def health():
        """A cheap liveness probe for `throughline open` and `stop`."""
        return {'pid': os.getpid(), 'launch_id': os.environ.get('THROUGHLINE_LAUNCH_ID')}

    # Studio (ADR 0016): course work as a Codex chat, for the open course.
    studio = courses.studio

    def course_folder():
        return courses.require().workspace

    def scoped(scope=''):
        """The open course, or with `scope=library` the library page's Studio, which works before a course is open."""
        if scope == 'library':
            if courses.root is None:
                raise OperationError('no_library', 'This host was started for a single course')
            return LIBRARY
        return course_folder()

    def intake_today():
        return studio.intake() / time.strftime('%Y-%m-%d')

    def image_folder(scope=''):
        """Where attached images are kept: the open course, or the library's intake before a course exists."""
        return studio.intake() if scope == 'library' else host.workspace

    @app.get('/api/studio')
    def studio_view(scope: str = ''):
        course = scoped(scope)
        try:
            studio.ready()
            return {'available': True, 'access': studio.access(), 'choice': studio.choice(), 'threads': studio.threads(course)}
        except OperationError as exc:
            if exc.code != 'studio_unavailable':
                raise
            return {'available': False, 'error': str(exc), 'access': studio.access(), 'choice': studio.choice(), 'threads': []}

    @app.get('/api/studio/activity')
    def studio_activity(scope: str = ''):
        return studio.activity(scoped(scope))

    @app.get('/api/studio/skills')
    def studio_skills(scope: str = ''):
        return {'skills': studio.skills(scoped(scope))}

    @app.get('/api/studio/search')
    def studio_search(q: str = '', scope: str = ''):
        return {'files': studio.search(scoped(scope), q) if q.strip() else []}

    @app.get('/api/studio/threads/{thread_id}')
    def studio_thread(thread_id: str, scope: str = ''):
        return studio.history(scoped(scope), thread_id)

    @app.put('/api/studio/threads/{thread_id}')
    def studio_rename(thread_id: str, body: StudioRename, scope: str = ''):
        return studio.rename(scoped(scope), thread_id, body.name)

    @app.delete('/api/studio/threads/{thread_id}')
    def studio_archive(thread_id: str, scope: str = ''):
        return studio.archive(scoped(scope), thread_id)

    @app.post('/api/studio/threads/{thread_id}/interrupt')
    def studio_interrupt(thread_id: str, scope: str = ''):
        return studio.interrupt(scoped(scope), thread_id)

    @app.post('/api/studio/threads/{thread_id}/course')
    def studio_refile(thread_id: str, body: StudioRefile):
        """A library chat that made a course moves to it, so the course's Overview lists it from then on."""
        path = library.course_path(courses.root, body.name) if courses.root else None
        if path is None or not library.is_course(path):
            raise OperationError('unknown_course', f'No course named {body.name} in the library')
        return studio.refile(thread_id, path.resolve())

    @app.post('/api/studio/files/open')
    def studio_open_file(body: StudioFile, scope: str = ''):
        """A file Codex linked in a reply: a source of the open course opens in its reader, anything else on this computer."""
        path = files.resolve(body.path, courses.root or course_folder())
        course = courses.current() if scope != 'library' else None
        if course is not None:
            ref = files.source_location(course.operation({'op': 'course.status'})['sources'], path, body.line)
            if ref and ref['unit_id'] not in ('page-1', 'line-1'):
                units = course.operation({'op': 'source.read', **ref})['units']
                if not any(u['id'] == ref['unit_id'] for u in units):
                    ref['unit_id'] = 'line-1'
            if ref:
                return {'source': ref}
        return opener.open(path)

    @app.post('/api/studio/messages')
    def studio_send(body: StudioMessage, scope: str = ''):
        course = scoped(scope)
        images = [attached.path(image_folder(scope), name) for name in body.images]
        items = message_input(body.text, [e.model_dump() for e in body.elements], [s.model_dump() for s in body.skills],
                              [m.model_dump() for m in body.mentions], images, body.context)
        if not items:
            raise OperationError('empty_studio_message', 'Write a message or attach something')
        return studio.send(course, body.thread_id, items)

    @app.post('/api/studio/requests/{request_id}')
    def studio_answer(request_id: str, body: StudioAnswer):
        return studio.answer(request_id, body.model_dump(exclude_none=True))

    @app.get('/api/studio/access')
    def studio_access_view():
        return studio.checked_access()

    @app.put('/api/studio/access')
    def studio_access(body: StudioAccess):
        result = studio.set_full_access(body.full_access)
        courses.events.publish({'type': 'changed', 'scope': 'settings'})
        return result

    @app.post('/api/studio/sandbox')
    def studio_sandbox():
        """Set up Codex's Windows sandbox, so Studio can run with Library access."""
        return studio.set_up_sandbox()

    @app.put('/api/studio/model')
    def studio_choice(body: StudioChoice):
        """Studio's own model and effort, from the next turn on; empty follows the teacher's."""
        result = studio.set_choice(body.model, body.effort)
        courses.events.publish({'type': 'changed', 'scope': 'settings'})
        return result

    @app.post(FILE_UPLOAD)
    async def studio_upload(request: Request, name: str, scope: str = ''):
        course = scoped(scope)
        # Before a course exists, files wait in the library's intake; the path returned is the library's.
        folder = intake_today() if course == LIBRARY else None
        course = courses.root if course == LIBRARY else course
        # Spooled to disk past a few megabytes, so a large PDF never sits in memory.
        with tempfile.SpooledTemporaryFile(max_size=8 * 1024 * 1024) as spool:
            async for chunk in request.stream():
                spool.write(chunk)
            spool.seek(0)
            return await asyncio.to_thread(studio.upload, course, name, iter(lambda: spool.read(1024 * 1024), b''), folder)

    @app.get('/api/library')
    def library_view():
        return courses.view()

    @app.post('/api/library/open')
    def open_course(body: OpenCourseRequest):
        # The interface reloads after opening a course, so the library listing is left for it to ask for.
        return {'active': str(courses.open_named(body.name).workspace)}

    @app.put('/api/library/courses/{name}/title')
    def rename_course(name: str, body: RenameCourseRequest):
        return courses.rename(name, body.title)

    @app.put('/api/library/courses/{name}/archived')
    def archive_course(name: str, body: ArchiveCourseRequest):
        return courses.archive(name, body.archived)

    @app.delete('/api/library/courses/{name}')
    def delete_course(name: str):
        return courses.delete(name)

    @app.post('/api/library/trash/{entry}/restore')
    def restore_course(entry: str):
        return courses.restore(entry)

    @app.get('/api/activity')
    def study_activity():
        """When the learner studied, in every course of the library (Settings → Activity)."""
        listed = library.list_courses(courses.root) if courses.root else []
        active = str(courses.host.workspace) if courses.host else None
        if active and not any(c['path'] == active for c in listed):
            listed.insert(0, library.summary(active))
        return activity.view(listed)

    @app.post('/api/library/show')
    def show_library():
        """Opens the Throughline folder in the file manager, from Settings → About."""
        if courses.root is None:
            raise OperationError('no_library', 'This host was started for a single course')
        return opener.open(courses.root)

    @app.post('/api/library/trash/show')
    def show_trash():
        if courses.root is None:
            raise OperationError('no_library', 'This host was started for a single course')
        folder = library.trash_dir(courses.root)
        folder.mkdir(parents=True, exist_ok=True)
        return opener.open(folder)

    # Course packages (ADR 0020). A package to import is uploaded first, so the learner can see what it holds and
    # choose how to take it; it waits in the library's own folder until imported or dropped.
    def package_folder():
        if courses.root is None:
            raise OperationError('no_library', 'This host was started for a single course')
        return courses.root / '.throughline' / 'packages'

    def waiting_package(token):
        if not PACKAGE_TOKEN.fullmatch(token) or not (package_folder() / (token + packages.SUFFIX)).is_file():
            raise OperationError('unknown_package', 'This package is no longer waiting; choose it again')
        return package_folder() / (token + packages.SUFFIX)

    @app.post(PACKAGE_UPLOAD)
    async def package_upload(request: Request):
        folder = package_folder()
        folder.mkdir(parents=True, exist_ok=True)
        token = uuid.uuid4().hex
        path = folder / (token + packages.SUFFIX)
        try:
            with path.open('wb') as out:
                async for chunk in request.stream():
                    out.write(chunk)
            view = await asyncio.to_thread(packages.inspect, path)
        except BaseException:
            path.unlink(missing_ok=True)
            raise
        return {'token': token, **view, 'name': packages.suggested_name(courses.root, view.get('name'))}

    @app.post('/api/library/packages/{token}')
    def package_import(token: str, body: ImportRequest):
        path = waiting_package(token)
        result = packages.import_package(path, courses.root, body.name or None, body.mode)
        path.unlink(missing_ok=True)
        courses.events.publish({'type': 'changed', 'scope': 'library'})
        return {'name': result['name'], 'title': result['title']}

    @app.delete('/api/library/packages/{token}')
    def package_drop(token: str):
        waiting_package(token).unlink(missing_ok=True)
        return {'dropped': True}

    # Sharing is done from a course's card in the library (ADR 0020), so it names the course rather than acting on the
    # open one; the package is written from the folder whether or not the course is open.
    @app.get('/api/library/courses/{name}/package')
    def package_summary(name: str):
        workspace = courses.named(name)
        return {'name': workspace.name, 'levels': packages.summary(workspace)}

    @app.get('/api/library/courses/{name}/package/{level}')
    def package_export(name: str, level: Literal['route', 'lessons', 'everything']):
        workspace = courses.named(name)
        name = workspace.name + packages.SUFFIX
        folder = Path(tempfile.mkdtemp(prefix='throughline-export-'))
        packages.export(workspace, folder / name, level)
        return FileResponse(folder / name, media_type='application/zip', filename=name,
                            background=BackgroundTask(shutil.rmtree, folder, ignore_errors=True))

    @app.post('/api/sign-in')
    def sign_in_code():
        """A one-time code for the address a command opens in the browser (`throughline open`)."""
        return {'code': sign_in.issue() if sign_in else None}

    @app.post('/api/shutdown')
    def shutdown():
        if app.state.stop is None:
            return JSONResponse({'error': 'This host cannot be stopped from the interface'}, 409)
        app.state.stop()
        return {'stopping': True}

    if (DIST / 'assets').is_dir():
        app.mount('/assets', StaticFiles(directory=DIST / 'assets'), name='assets')

    @app.get('/')
    def index(request: Request):
        given = request.query_params.get('code')
        if sign_in and given is not None:
            # Sign this browser in and take the code out of the address bar. The language setup was run in stays, for
            # the page to take (ADR 0017's first-run series).
            language = request.query_params.get('language')
            response = RedirectResponse(f'/?language={language}' if language in LANGUAGES else '/', 303)
            if sign_in.redeem(given):
                response.set_cookie(cookie, sign_in.token, max_age=400 * 24 * 3600, httponly=True, samesite='strict')
            return response
        if not (DIST / 'index.html').is_file():
            return JSONResponse({'error': 'The interface is not built. Run npm run build in web/.'}, 503)
        return FileResponse(DIST / 'index.html')

    @app.get('/favicon.svg')
    def favicon():
        return FileResponse(DIST / 'favicon.svg')

    return app


def serve(workspace=None, port=8765, runner=None, settings=None, on_ready=None, library_root=None, studio_command=None,
          launcher=None, checks=None, opener=None, key=None, sign_in=None):
    """Bind loopback first so port 0 resolves before the host checks Host headers."""
    import uvicorn
    sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    if os.name == 'nt':
        # Windows' SO_REUSEADDR would let another program bind the same port and take the learner's requests.
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
    else:
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)  # rebinding right after a restart
    sock.bind(('127.0.0.1', port))
    sock.listen(128)  # connections made right after on_ready wait in the backlog
    actual = sock.getsockname()[1]
    app = create_app(workspace, port=actual, runner=runner, settings=settings, library_root=library_root,
                     studio_command=studio_command, launcher=launcher, checks=checks, opener=opener, key=key, sign_in=sign_in)
    # log_config=None: uvicorn's own warnings reach the host log rather than a console nobody sees.
    server = uvicorn.Server(uvicorn.Config(app, log_level='warning', log_config=None, timeout_graceful_shutdown=3))
    app.state.stop = lambda: setattr(server, 'should_exit', True)
    if on_ready:
        on_ready(actual)
    server.run(sockets=[sock])
