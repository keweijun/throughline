# The rewrite

Throughline 1.0 is a rewrite in TypeScript, on this `rewrite` branch, which replaces `main` at cut-over. This page is for
the sessions building it: where things are, how to run, test and measure them, the conventions the skeleton settled,
what changed from the research notes, and what is left. The spec and the research notes it refers to are kept outside
the repository (`throughline-rewrite/spec.md`, `notes/*.md`).

## Layout

The new app lives in `app/`, beside the Python app (`throughline/`) and today's page (`web/`), which stay untouched as
the reference for behaviour, prompts and design. At cut-over `rewrite` is merged into `main` as it stands: `app/` stays
at `app/` and the Python source remains in the repository for now because the new app's tests compare against it, while
stopping being what is released. Moving `app/` to the repository root and removing the Python app is a later clean-up.

```
app/
  core/              everything both deployments run
    platform/        the only modules that may use Bun-only APIs: db.ts (bun:sqlite), spawn.ts (child processes),
                     pdf.ts (PDFium as WebAssembly); images and passwords join them when a lane needs them
    ops/             operation modules by their stable names: registry.ts (registering, stubs, execute/executeOn),
                     modules.ts (the one list of modules), stubs.ts, sources.ts (sources and readings), ...
    db/              schema.sql (format 1000), schema.ts (live tables, triggers), record.ts (document <-> row codec)
    convert/         the converter from the old single-table format: convert.ts (steps), mappings.ts (per namespace)
    live/            copy.ts: the first load, changed rows since a seq, the data_version watcher
    course/          course.ts (one open course: write path, live events), records.ts (old-format records over the new
                     tables), operations.ts (ported course operations), pyrandom.ts (Python's shuffle, exactly)
    teach/           prompts.ts (host.build_prompt for lessons), wording.ts (generated from the Python prompts),
                     teacher.ts (the turn engine and lesson flow)
    model/           runner.ts (the model seam's types), codex.ts (the Codex app-server transport)
    server/          server.ts (Hono routes, SSE), bodies.ts (on-demand texts), seams.ts (the four seams)
  local/             main.ts (the command: convert, serve), seams.ts (one learner, folders, Codex, everything offered)
  web/               the Svelte 5 page (index.html, src/), built into app/dist/web
  tests/             bun tests, fixtures.ts (loads tests/fixtures/courses/format-N.sql), a fake Codex app server
  scripts/           measure.ts, compare-prompts.ts, python-prompts.py, first-load-size.ts, port-wording.py
```

## Running

Install Bun 1.4.5 (`curl -fsSL https://bun.sh/install | bash -s bun-v1.4.5`), then from `app/`:

```
bun install
bun run start -- --copy-of <a real course folder> --into <new scratch folder> [--port 8641] [--model <id>] [--tier <id>]
bun run start -- <course folder>... [--port 8641] [--fake-model]
```

`start` builds the page and serves course folders on loopback. `--copy-of` copies a course's database and sources into
a new folder first and serves the copy, so the learner's own folder is only read. A folder still in the old format is
converted when served: the old file is kept as `backups/course-format-7.sqlite3` and the converted course replaces
`course.sqlite3`, so never name a learner's live folder directly. `--fake-model` streams canned
replies (`tests/fixtures/lesson-replies.json`) instead of calling Codex. Without `--model`, the teacher model, effort and
tier come from the Python app's per-user `settings.json`, as today.

Every old format converts: a course of format 1–6 is first brought to format 7 in memory by
`core/convert/upgrades.ts`, the six migrations of `throughline/migrations.py` as steps over the parsed documents, and
the converter then verifies against those upgraded documents. `tests/upgrades.test.ts` converts every fixture in
`tests/fixtures/courses/` and compares each document, key order included, with what the Python app's `upgrade` makes
of the same fixture. Review sets made from format-5 reviews are named by the local calendar day
(`migrated-review:<date>`, Python's `datetime.fromtimestamp`), so the test gives Python the same time zone as Bun.

Converting alone: `bun local/main.ts convert <folder> [--dry-run]` (a dry run writes `course.sqlite3.converting` and
verifies it, leaving the course as it was).

Checks: `bun run check` (tsc, svelte-check) and `bun test`. CI runs both on every pull request (the
`bun` job), and the browser specs below (the `bun-browser` job); a release waits for both. The Python app's own tests
and the old page's browser tests no longer run in CI. The release job runs only on pushes to `main`. The prompt comparison test runs the Python app, so it needs
the repository's `.venv` (`python -m venv .venv && .venv/bin/pip install -e ".[pdf,dev]"`); without it, that test is skipped.

## Operations and the command

**How an operation is written.** One module per Python operation module, `core/ops/<module>.ts` (the Python name:
`practice.ts`, `curriculum.ts`), exporting `OPERATIONS: Operations`, each entry `{ run(ctx, request), read?, pdf? }`:

- `run({ records, plan, folder }, request)` is synchronous and returns the Python operation's result, same fields,
  same key order, same error codes (`throw new OperationError(code, message)`). `records` reads and writes the old
  JSON shapes through the converter's mappings; `plan` is the course plan as the transaction began; `folder` is the
  course folder, for files (snapshots, rendered pages, answer images).
- `read: true` for the operations in Python's `api.READS`: they run in a read transaction, beside a writer.
- `pdf: true` when it needs PDFium: the entry points load it (asynchronously, once) before the transaction.

**How it is registered.** Add one import and one `register(...)` line to `core/ops/modules.ts`, the only list of
modules. Registering a name twice throws, so two lanes cannot silently both own an operation.

**How to stub one.** When your work needs an operation another lane has not ported, add a narrow stand-in to `STUBS`
in `core/ops/stubs.ts` with a comment saying what it leaves out and whose it is; `modules.ts` registers stubs last
with `stub()`, which never replaces a real registration, so the real module wins whenever it lands and the stub can
be deleted then. `stubbed()` lists what is still stubbed (now: `curriculum.save`, lane B's).

**How it runs** (`core/ops/registry.ts`, lane D's). Both entrances end in one function, `runIn`, which keeps what
`throughline/api.py` did: a read in a read transaction, a write in `BEGIN IMMEDIATE`; a deployment's guard under the
write lock (locally `writeGuard`, `local/library/moving.ts`: `.moving` refuses writes with `course_moved`, a leftover
marker is cleared); `course_not_initialized` before `course.init`; replay by `request_id` for `position.save`
(`mainline.enter` keeps its own receipt).

- `executeOn(course, request)`: the server and the teacher, on a course held open; writes go through `course.write`,
  so the live copy flushes before the answer.
- `execute(folder, request, { guard })`: the command and scripts; opens the folder, converting a course still in the
  old format first (backup kept), creating an empty one for `course.init`. A server holding that course open sees the
  change through `PRAGMA data_version`.

Both are async only for PDFium; nothing awaits inside the transaction.

**The command.** `throughline --workspace <folder> | --course <name> [--request <file>]` is `bun local/cli.ts ...` in a
checkout (the compiled binary later). Output is Python's: `{"ok": true, "result": ...}` /
`{"ok": false, "error": {code, message}}`, ASCII-escaped with `", "` and `": "` separators, exit 1 on error,
`internal_error` for a bug. The skeleton's lesson operations now live in lane A's `teaching.ts`, `streaming.ts` and
`lessons.ts` (`curriculum.context` in lane B's `curriculum.ts`). `tests/operations.test.ts` checks the entry point and the stub rules, and
`tests/stable-operations.test.ts` that every operation `docs/stability.md` promises is registered.

## Per-user files and settings (lane D)

Settings, dismissed tips and Studio's record live in the per-user folder (`configDir()`: `%APPDATA%\throughline` or
`$XDG_CONFIG_HOME/throughline`, `THROUGHLINE_CONFIG` for the settings file). Write them only with `writeJson` from
`local/userfiles.ts`: it merges onto what is on disk, so keys another version saved are kept (docs/stability.md), and
replaces the file atomically under `<file>.lock`, the same `flock` lock the Python app takes, so the two can run side
by side. A change that reads the file first holds `locked(path, ...)` around both. `local/settings.ts` holds
`TeacherSettings` (settings.json; command-line overrides for one run), `Seen` (seen.json) and the routes
`GET/PUT /api/settings`, `GET /api/models` (502 when Codex cannot list) and `GET/POST /api/seen`, mounted by both
local servers. `codexModels` in `local/seams.ts` reads the settings again for every turn.

## The library (lane D)

`local/library/`: `paths.ts` (library root: `THROUGHLINE_HOME`, `GUIDED_LEARNING_HOME`, `~/Throughline`; course
names), `library.ts` (listing with a summary per course cached by the database files' stamp, archive in
`.throughline/library.json`, trash in `.throughline/trash/<entry>/` with `deleted.json`, restore under a free name,
the `.learning-host.lock` lease), `moving.ts` (the move lock and `.moving` marker, the write guard), `opener.ts`
(file manager), `routes.ts` (`LibraryCourses`, the `Courses` seam over a library and named folders, and the
`/api/library` routes). `CourseServer.release(key)` lets go of an open course before it moves to the trash;
`writing(key)` refuses a delete while a lesson, answer or chapter is being written (not background work).

**Conversion on first open.** Listing never converts: a course still in the old format is listed from its old file,
read-only, with `convert: "needed"` (title, route length, current section, cover). `POST /api/library/open`, or any
`/api/courses/:key/...` request (`LibraryCourses.find`), converts it first, one conversion per course at a time; while
it runs, its card in `GET /api/library` carries `convert: {phase: 'converting', step}` (step: reading, writing,
verifying, switching), or `{phase: 'failed', error}`.

Changed from the Python app: `throughline courses` and the library listing no longer migrate a course to list it
(Python's `course.status` ran the migration); an old course reports `convert: "needed"` and `needs_review: 0` until it
is first opened, since counting coverage needs the converted tables.

## The host, `open` and `stop` (lane D)

`throughline open [course] [--port 8765] [--no-browser]` (`local/open.ts`) reuses the host recorded in
`<library>/.throughline/host.json` if it answers `/api/health` with its pid and gives the current key a sign-in code,
else starts one: this same program run detached as `throughline host --port N --record` (hidden from `--help`;
`selfCommand()` is the compiled binary or `bun local/cli.ts`), retried on a free port. `open <course>` asks the host to
open it (converting it first), then prints the address with a one-time sign-in code. `stop` asks for `/api/shutdown`; a
host that turns the key away is ended by pid. `local/host.ts` is the host's guard, as the Python app's: loopback
Host and Origin, `Sec-Fetch-Site`, bounded bodies (1 MiB JSON; larger for package, file and image uploads), and the
host key (`.throughline/host.key`, user-only) in `X-Throughline-Key` or the HttpOnly sign-in cookie
`throughline-<port>` that `/?code=` sets. `startServer({host})` mounts it on an outer app (Hono applies middleware only
to routes added after it); without `host` (tests, `bun local/main.ts serve`) nothing is guarded. The host logs to
`.throughline/host.log` (2 MiB × 3) and `host-output.log`. CI builds the page before `bun test`, since the open/stop
test starts a real host.

## Course packages (lane D)

`local/packages.ts` ports `throughline/packages.py`; the format is today's, unchanged (ADR 0020, docs/stability.md): a
zip of `manifest.json`, a `course.sqlite3` in the **old** single-table `documents` format at schema 7, `sources/<id>/<sha256>`
and, in an Everything package, the `answer_images/` the carried records name. Zips are read and written by
`core/platform/zip.ts` (node:zlib, ZIP64 included; no dependency).

- **Export** (`exportCourse(folder, out, level)`, `throughline export <course> [--out] [--level]`): `course.status`
  first (which converts an old-format course), then `VACUUM INTO` a snapshot beside writers, and `oldDocuments(db)`
  rebuilds every old document from it through the converter's mappings: raw namespaces (`stream_snapshots`,
  `preparation_payloads`) give back their stored text, unknown namespaces come from `legacy_documents` verbatim, and
  `course/schema` is written as `{"version": 7}`. Parsed documents are written with `pyDumps`, so the packaged values
  are the bytes the Python app stores. `share()` then keeps what the level carries, as Python's does, line for line;
  the source and image checks, the manifest and the `_fits` guard follow. `tests/packages.test.ts` exports the fixture
  course at every level through both apps and compares the export results, the entry list, the manifest (key order
  included, `throughline` aside) and every packaged document as text.
- **Import** (`importPackage(file, root, {name, mode})`, `throughline import <package> [--name] [--fresh | --keep-notes]`):
  the same checks and error codes (`ENTRY`, duplicates, zip bomb, manifest ≤ 1 MiB, `package_too_new`,
  `course_too_new`, `invalid_package`); staged in `<library>/.throughline/imports/<uuid>/`, the shared records go into an
  old-format `course.sqlite3` with a fresh `course/metadata.id` and, unless continued, `course/imported`; sources and
  used images are unpacked and hash-checked; then `convert()` turns it into format 1000 (any schema 1–7) and the
  folder is renamed to a free name. The routes of today's app (`/api/library/packages`, `/api/library/courses/:name/package[/:level]`)
  are in `local/library/package-routes.ts`.

Differences from the Python app, on purpose: an imported course of the current old format (7) leaves no
`backups/course-format-7.sqlite3` (the converter makes one; it is the file the import just wrote, and the Python
import kept no backup when nothing migrated); a package of an older schema keeps its backup, as Python's migration did.
A record the converter cannot place refuses the package with `invalid_package` rather than failing as a bug. `pyDumps`
now writes floats below 1e-4 in Python's exponent form (`9.6e-05`), which the export comparison found (turn metrics).

## setup, doctor, the launcher and the Codex checks (lane D)

`throughline setup [--no-launcher] [--no-open] [--language en|zh-CN]` (`local/setup.ts`) does what the Python command
does: installs the skill into `$THROUGHLINE_SKILLS_DIR` or `~/.agents/skills/throughline` (never over a folder that is
not ours; removes the pre-0.5 `guided-learning` skill), creates the library and its `AGENTS.md` (only when absent or
ours), moves courses from earlier default locations (`~/Documents/Throughline`, the old `guided-learning` data
folders) with their archive marks and trash, adds the launcher, remembers where Codex is (`codex_path` in
settings.json), opens the app and prints the welcome guide. The skill and icons are embedded in the program from
`throughline/skill` and `throughline/icons` (`local/assets.ts`, imports `with { type: 'text' | 'file' }`), the one copy
until cut-over; a test checks the embedded skill is every file there, byte for byte. The launcher
(`local/launcher.ts`) runs `<program> open`, where the program is the installed binary (`selfCommand()`): a Start menu
shortcut, `Throughline.app` (`THROUGHLINE_APPLICATIONS` overrides `/Applications` in tests) or a `.desktop` file;
on Windows, `installLauncher` also repairs copies of older Throughline shortcuts (0.x `-m throughline open` /
`-m guided_learning open` Python shortcuts or another `throughline.exe`) in per-user pinned taskbar, Quick Launch,
Start menu and top-level Desktop folders without touching unrelated shortcuts or failing `setup`.
`/api/launcher` and its desktop, dock and show actions are mounted on the local server. `doctor`
(`local/setup.ts`) prints the version, platform and runtime, the host log, the Codex checks with a live one-word probe,
the library, the launcher and whether a host runs; exit 1 on a failure. `local/checks.ts` is `checks.py`:
`GET/POST /api/checks`, cheap checks every time and the probe once per host in the background.

Never run `setup`, `doctor`'s probe or the launcher against the owner's real folders: set `HOME`, `XDG_CONFIG_HOME`,
`XDG_DATA_HOME`, `THROUGHLINE_HOME`, `THROUGHLINE_SKILLS_DIR`, `THROUGHLINE_APPLICATIONS` and `CODEX_CLI_PATH` to scratch
paths.

## Build, install and update (lane D)

Throughline 1.0 ships as one self-contained executable per platform (Proposed ADR 0032, superseding ADR 0021 for 1.0):

- **Build and release (`app/scripts/build.ts`, `scripts/release.py`)**: `bun run build` builds the Svelte page (`vite build` into `app/dist/web`), then compiles `local/cli.ts` with `bun build --compile --minify --bytecode --format=esm --asset=dist/web --no-compile-autoload-dotenv --no-compile-autoload-bunfig` and `--define=THROUGHLINE_BUILD_VERSION=...` for all six targets (`linux-x64`, `linux-arm64`, `darwin-x64`, `darwin-arm64`, `windows-x64`, `windows-arm64`), and writes `SHA256SUMS` beside them in `app/dist/bin/` (gitignored). `local/page.ts` serves the embedded page from `Bun.embeddedFiles` in compiled binaries and falls back to `app/dist/web` in a checkout. On `main` pushes after CI passes, `python scripts/release.py publish` builds all six targets + `SHA256SUMS`, verifies digests, host `--version` and `CHANGELOG.md` notes, publishes GitHub Release `v<version>` with all seven files attached (via a draft release verified before publishing), and only then fast-forwards `stable`. On PRs into `rewrite`, `release-dry-run` runs `python scripts/release.py publish --dry-run`.
- **Install (`install.sh`, `install.ps1`, `app/install/README.md`)**: one copy of each installer lives at the repository root. Both stop any running host, download `throughline-<os>-<arch>[.exe]` and `SHA256SUMS` from `THROUGHLINE_DOWNLOAD_URL` (default `https://github.com/keweijun/throughline/releases/latest/download`), verify SHA-256 and `--version`, remove any older `uv`/`pipx` Python install (`throughline` and `codex-guided-learning`, best effort), install into `~/.local/bin` (`$XDG_BIN_HOME`) or `%LOCALAPPDATA%\Programs\Throughline` (putting that folder first in the user `PATH` on Windows), and run `throughline setup`. `app/install/README.md` documents Windows SmartScreen/Defender unsigned-binary guidance and macOS quarantine notes.
- **Self-update (`app/local/updates.ts`, mounted by `updateRoutes` in `app/local/serve.ts`)**: `GET /api/about`, `GET /api/update[?fresh=1]` (reads `stable`'s `app/package.json`, 6-hour cache, numeric version compare, development checkouts never behind, `THROUGHLINE_UPDATE_URL` override, `update_check_failed` 502), and `GET`/`POST /api/update/install`. Updating no longer spawns Codex: the host downloads `SHA256SUMS` and the new platform binary, verifies SHA-256, stages it beside the running executable, renames the running executable to `<exe>.old`, moves the new executable into place, writes `.throughline/update.json` and `update-result.json`, releases its port and `host.json`, spawns `<exe> open --port <port> --no-browser` detached, and exits. Startup (`cli.ts`, `open.ts`) deletes leftover `<exe>.old`.

**Measurements (18 December 2026, Bun 1.4.5 on Linux x64 WSL2, `bun scripts/build.ts --measure`)**:

| Target | Size | Gzipped | Cross-compile time |
|---|---|---|---|
| `throughline-linux-x64` | 122.7 MB | 59.0 MB | 0.4 s |
| `throughline-linux-arm64` | 122.7 MB | 59.4 MB | 0.5 s |
| `throughline-darwin-x64` | 111.7 MB | 50.9 MB | 0.5 s |
| `throughline-darwin-arm64` | 102.7 MB | 48.5 MB | 0.7 s |
| `throughline-windows-x64.exe` | 128.8 MB | 62.3 MB | 0.6 s |
| `throughline-windows-arm64.exe` | 113.7 MB | 57.3 MB | 0.6 s |

- Full 6-target build including `vite build` (`0.9 s`), gzip measurements, and startup benchmark: 13 s.
- Start-up on `linux-x64` (median wall time): `throughline --version` 10 ms; `course.status` 11 ms.
- End-to-end local verification (port 8698, isolated scratch folders): `install.sh` downloaded, verified, installed, ran `setup --no-open`, and rejected a tampered `SHA256SUMS`; live compiled self-update swapped a running `1.0.0` host to `1.1.0` on the same port (verify + swap in ~160 ms on loopback), resumed with a new PID and version `1.1.0`, cleared `update.json`/`update-result.json`, and deleted `throughline.old` on startup.

## Lane D: changed from the Python app, and dropped

- **One open course per host, `course_changed`, `X-Throughline-Course`**: dropped. Python's host held one course at a
  time, so a page had to say which course it loaded and was refused (409 `course_changed`) after another tab switched.
  Every course URL here names its course by key (`/api/courses/:key/...`) and the server holds any number open, so a
  page can never write into another course; the library's `open` only converts and reports the key.
- **Listing never migrates**: `throughline courses` and the library read an old-format course without converting it
  (`convert: "needed"`); Python's listing migrated it as a side effect. A course from a newer Throughline is listed
  with its `course_too_new` error, in either format.
- **Updates without Codex** (ADR 0032, proposed): the host swaps in the new executable after checking its SHA-256; no
  `codex exec`. `LATEST_URL` reads `stable`'s `app/package.json` (which does not exist on `stable` until cut-over, so before cut-over the check shows nothing).
- **`doctor`** names Bun and the executable instead of Python.
- **Legacy host key** (`host-key`, 0.52–0.54) and stopping hosts from before sign-in codes by that key: dropped (the
  spec's "handling of older running hosts"). A host that refuses the current key is still stopped by its pid.
- **Keyboard shortcuts**: dropped, the owner's decision during the 1.0 test. The Python page's single-letter keys (`c`,
  `/`, `[`, `]`, `r`, `s`, `n`, `d`, `?`) and double Shift for search acted whenever focus was outside a text box, so a
  stray letter opened a panel or moved the lesson on. Kept: Ctrl/Cmd+K (search), Escape, and the keys that scroll the
  lesson. Help lost its keyboard list; the browser specs that pressed these keys click the controls instead
  (`tests/browser/adaptations.ts`).
- **Logs**: `host.log` is written by the host's own small rotating writer (2 MiB × 3), not Python's logging handler;
  what a crash prints before it goes to `host-output.log`, as before.

## Local navigation

In the local app, select the course title at the top left to search courses, open All courses or start a new course. The title uses the same text size as Studio, Learn and Review. The course route stays on the left in Learn. The right rail uses 20px icons in 44px buttons. Source, Questions, Notes and Search (Ctrl/Cmd+K) sit at the top of the rail in a course, while Help and Settings stay in the window's top-right corner, level with the top bar, in both courses and the library. The library list has no All courses label in the bar (its heading names it); New course and a course that failed to open keep it as the way back. In the library list, which has nothing to put in the bar, the courses scroll under it to the top of the window. The Settings gear shows an accent dot when an update is available, a progress ring while installing, a warning badge on failure, and a plain gear otherwise. A marked gear opens About directly. Throughline Online keeps its own grouped sidebar outside the course (ADR 0017).

## Browser tests

The browser runner stages the Python app’s Playwright specs from `web/tests/` with the adaptations listed below. Rewrite-specific specs live in `app/tests/browser/*.browser.ts` and run alongside them.

```
bun scripts/browser-tests.ts --list            which specs are ready, and which fixture hosts each still waits for
bun scripts/browser-tests.ts                   every ready spec (all its hosts ported)
bun scripts/browser-tests.ts steps reader      named specs; add `-- <playwright flags>` (e.g. `-- --grep "check"`)
```

It builds the page, copies the specs into `.browser-tests/tests/` (ignored) beside a `fixture.ts` that re-exports
`app/tests/browser/fixture.ts`, and runs Playwright under Node with the Python app's settings. The new fixture is the
old one with three changes: `course('<module>')` starts `bun app/tests/browser/hosts/<module>.ts`, `courseOperation`
runs `bun local/cli.ts --workspace`, and `samplePdf` is written in TypeScript.

**Porting a fixture host**: each `tests/<module>.py` becomes `app/tests/browser/hosts/<module>.ts`, line for line:
`execute(root, {...})` stays (from `tests/browser/host.ts`), the `Runner` class becomes `fakeModel(async (prompt,
turn) => ...)` with `turn.emit` and `await turn.cancel.wait(seconds)`, and `serve(...)` prints the port. The lane whose
area a spec covers ports its hosts; a spec runs once all the hosts it names exist. Ported so far:
`steps_browser_fixture`, `prepared_steps_browser_fixture` (`steps.spec.ts`: 4 of 9 pass; the rest wait for lane A's
page: starting a lesson before any section is entered, Regenerate, and the confirmation when moving during a step).
Hosts that use the library, the launcher, Codex checks or Studio wait for those servers (lane D's library, lane B's
Studio).

## Measuring

Re-run these on the real course after any change that touches the first load, a click's path or the converter.

1. **Conversion**: `bun local/main.ts convert <copy> --dry-run` prints per-namespace counts (`verified` must equal
   `documents`), the times of each phase and the sizes before and after.
2. **First load size**: `bun scripts/first-load-size.ts <converted course.sqlite3>` prints the bytes per live table, the
   total and the gzipped total.
3. **Clicks in a browser**: serve a fresh converted copy with `--fake-model` on a free port, then
   `bun scripts/measure.ts --url http://127.0.0.1:<port> --runs 5`. It drives Chromium through Playwright and reports,
   per action, the time from the click to the first frame painted after the page's optimistic change: the page marks
   `click:<action>` in the click handler and `effect:<action>` once the change is in the DOM, and the script waits two
   animation frames after the effect mark. `--cpu 4` throttles the CPU four times, a stand-in for a slow laptop. It also
   reports the first load's bytes on the wire and the time until the route is drawn.
4. **Prompts**: `bun scripts/compare-prompts.ts <old-format course folder> <new-lesson|first-lesson|continue>` runs the
   same scenario through the Python app and the port, each on its own copy, and says whether every prompt is identical.

## Conventions

**An operation** is a synchronous function ported from the Python operation of the same name with the same error codes
(registered as in "Operations and the command"; helpers shared by several live in `core/course` or `core/teach`). The
server runs it through `course.write(op)`, which wraps it in
one `BEGIN IMMEDIATE` transaction and then flushes the live copy, so the page sees the change before the POST answers.
Nothing awaits inside a write; a model turn's work happens outside, and each of its writes is a write of its own.
Operations still read and write records in the old JSON shapes (`Records.put('lessons', id, doc)`), through the
converter's mappings, so prompts and teaching logic stay byte-identical to the Python app's. A lane may move an
operation to plain column reads when it ports it; keep the shape the prompts dump.

**A table joins the live copy** by being listed in `LIVE` in `core/db/schema.ts` with its primary key: that creates its
triggers, and the first load and the stream send its rows. A live row is its typed columns; the `data` column (fields
kept from the old format that no column holds) never goes to the page, so a field the page needs gets a column. Large
text belongs in a body table keyed by its owner; code that changes a body also changes its owner's live row (a
`sequence`, `updated_at` or count), which tells a page holding the body to fetch it again.

**Trimming `changes`.** Each change row records when it was made (`changes.at`). Every ten minutes an open course
deletes changes older than a day that no connected page still needs (`Course.trim`, `LiveCopy.trim`): each event
stream reports the seq it has sent (`Course.reached`), and rows above the oldest of those are kept. The newest change
is always kept, so seqs never restart. A page whose `after` is older than what is left gets `reset` and loads again.

**The page reads its copy**: one `GET /api/courses/:c/live` (every live table as columns and rows, with the `seq` it
was read at), then one `EventSource` on `/events?after=seq`, which sends `rows` (each changed row, or null when deleted,
in seq order), `delta` (streamed text of a running turn) and `reset` (load again). Views are `$derived` from the
tables. Bodies are fetched when a section or turn opens (`/sections/:id`, `/turns/:id`). Changes made by another
process (Codex's `throughline` command) arrive the same way: the server polls `PRAGMA data_version` every 25 ms.

**Browser storage** goes through `web/src/lib/storage.ts` alone (the pre-paint script in `web/index.html` aside), since
web storage belongs to the origin and Throughline Online shares one with other applications. A preference of the browser
is `pref` (`throughline:<name>`: theme, palette, reading, language, panel-width, route-folded, sidebar-expanded, notify);
the learner's own data is `mine` (`throughline:account:<name>`, in local or session storage: `drafts:`, `screen:`,
`place:`, `review-scope:`, `studio-handoff`, `library-done`, `updated-to`). `clearAccount()` removes the account data for
a host whose account changes; the local app never clears anything. Keys from before 1.1.3 were moved once
(`throughline:moved-core`, apart from Online's own `throughline:moved`): Throughline's own moved, the bare `theme`, `palette`, `reading` and `language` copied and left.

**An action** changes the page's copy at once (the optimistic change), POSTs, and is confirmed when its rows arrive on
the stream (the answer carries the `seq` to wait for) or undone when the server refuses it.

**Prompts**: `core/teach/wording.ts` is generated from `throughline/server/prompts.py` (`app/scripts/port-wording.py`);
never edit it by hand. JSON in prompts is written with `pyDumps`, Python's `json.dumps(..., ensure_ascii=False)`.
Every ported prompt path is compared with the Python app's on the fixture course in `bun test` and on real courses with
`scripts/compare-prompts.ts`.

**The seams** (`core/server/seams.ts`): who is asking (`People`), which courses exist (`Courses`), how the model is
reached (`Seams.models`, returning a `ModelAccess`), what the page offers (`Offers`). `local/seams.ts` answers them for
one learner's machine; a host with many accounts supplies its own and builds its server from `CourseServer`.

**A host with many accounts** builds on the same server and page:

- *Server.* It mounts `CourseServer.app` behind its own guard (sign-in, its own routes). `Seams.studio` may return the core's `Studio`
  over the host's own `StudioAgent`, or any `StudioService` (`core/studio/studio.ts`) that keeps chats its own way;
  Studio's routes refuse messages, renames, archives and uploads with `read_only` where the offer is read-only. `GET /api/session?course=key`
  answers with the offer for that course; `offer.learn` false makes every action answer 409 `read_only`. `Seams.models`
  is asked once per open course, so a host charges the model to the course's owner. `ModelChoice.channel` is the
  turn's channel. `busy()` says whether any open course has a turn running (a restart waits for it), and
  `closeIdle(ms)` closes courses no page or request has used for `ms`.
- *Page.* Build it with the site's path prefix (`VITE_BASE=/prefix/ bun run build:web`), or with `VITE_BASE=./` and a
  `<base href="/prefix/">` the server writes into each page, so one build serves a site under a path and another at
  its root. Every request goes through `site()` (`web/src/lib/base.ts`). A host mounts `App` with `course` (the key to open) and sets `host`
  (`web/src/lib/host.svelte.ts`) first: `offer` arrives with the session (`learn` false hides every control that
  changes the course and opens no context menu; `library` false hides the course switcher; `studio` false hides
  Studio's place, hand-offs and introduction), `name` replaces the product's name in the sidebar's brand, `keepsLanguage` keeps the person's interface language across courses, `startAt` chooses where the page opens (a
  section, a chapter or Studio, given the route and the learner's latest lesson), `studio.hosted` says the host runs Studio's agent itself (no access or
  model to choose, no Codex chat to open instead, a hand-off in one click), `reword` gives its wording for a catalog
  message, `events.track` hears hand-offs and suggestions taken or dismissed, `slots` are its own components mounted in the rail,
  the course bar, above the sheet and in place of a failed turn's error, `events.screen` hears each place shown, and
  `openCourse` replaces switching by address. `App`'s `sidebar` false leaves the app sidebar to a host that draws it beside
  its own pages and the course alike. Locally nothing is set and the page is as before. A lane adding a
  writing control hides it when `host.offer.learn` is false. Background work a lane starts on its own (not after a learner's action) should
  wait while only readers have the course open, as the Python host's hold did: a host opens a learner's course to read it.

## Sources and the reader (lane B)

**Operations** follow "Operations and the command" above; the server runs them with `executeOn(course, request)`.
`sources.ts` holds `source.*` and
the readings operations; `core/server/sources.ts` the reader's routes (`/sources/:source/:revision/:unit[?format=image|pdf]`,
`/figures/:id[?format=image]`, `/search/sources?q=`). The PDF route answers single byte ranges, as Starlette's
FileResponse does.

**Comparing with Python**: `scripts/python-ops.py <old-format folder> <requests.json>` runs operation requests through
the Python app; `tests/ops.ts` `bothAt` runs the same requests through both apps at the same path (source ids are
hashes of the path) from the same old-format course. `tests/sources.test.ts` compares 31 requests (registering PDFs, text,
missing and Office files, readings saved three times with figures found again, refused, kept; units, search, renders
and their errors): identical results and error messages, except PDF unit texts, compared ignoring whitespace.
`tests/scenarios.ts` builds course states the fixture lacks with the Python app's own operations.

**PDFium** (`@embedpdf/pdfium` 2.15.1, MIT; PNGs by `fast-png`): `core/platform/pdf.ts`. A document is read through
PDFium's file-access callback, a range at a time, so a large PDF never sits in memory. Rendering copies pypdfium2's
arithmetic (bitmap size from the page size and crop margins, each rounded up), so a page or crop has the same pixel size
as today. All calls are synchronous, which serialises them as pages.py's lock did.

**PDF text: PDFium against pypdf** (29 PDFs, 994 pages, from the real course copy; `/tmp`-only script, not committed):
- PDFium's text equals pypdf's exactly on 113 pages and differs only in whitespace on 654 more: 77% of pages carry the
  same characters. On the other 227 the characters agree at a median similarity of 0.98 (lowest 0.80).
- The whitespace differences: PDFium breaks lines where pypdf put a space (3,900 times) or nothing (5,500), and drops
  spaces pypdf inserted, mostly between CJK characters (890 of 1,535). The character differences sit in formulas: the
  order of math-italic letters and combining accents (hats on operators) differs.
- PDFium takes 0.9 s for all 994 pages; pypdf 7.9 s.
- The course's stored text is pypdf's on 823 of 994 pages; the rest were registered with an older pypdf.
- **Search**: `source.search` matches each word of the query as a substring of a unit's text. Of 31,540 distinct
  pypdf words, 5,803 are not whitespace-separated words of PDFium's text and 3,578 are not substrings of it, nearly all
  because a line break now splits or joins them; ignoring whitespace, only 649 (2%) are missing, all formula fragments
  with combining accents. So a multi-word query that spans a line break can match a pypdf page and miss the same page
  read by PDFium, and vice versa.
- **Highlights** are not affected: the reader's text layer is pdf.js's, whatever the server extracted, and passages are
  matched in it ignoring whitespace (`web/src/lib/highlight.ts`). The teacher reads readings where pages have them.
- **Sub- and superscripts** (owner's 1.0 test): PDFium starts a new line at every raised or lowered glyph, so slide math
  came out as "N c_i" then "2" alone on the next line, where pypdf kept them together. `joinScripts` (`core/platform/pdf.ts`)
  joins a line to the one before when their heights overlap by more than a third of the shorter, from PDFium's own
  character boxes; the text and its order stay PDFium's. On four lecture PDFs of the real course (134 pages) it cut
  lines of one or two characters from 708 to 427 (pypdf: 299); what remains is mostly stacked display math (sums with
  limits, fractions), which pypdf also splits.
- **What the port does**: a revision already stored keeps its units, even when registered again (Python re-extracts the
  same bytes; the result was the same text, so this only matters across the pypdf/PDFium switch). New revisions get
  PDFium's text, `\r\n` made `\n`. If search across line breaks matters, the fix is in `source.search` (match words
  ignoring line breaks), not in the extractor; not done, since that would change Python's search behaviour.

**The reader in the page**: `web/src/lib/reader.svelte.ts` holds the side panel's and the reader's state (today's
`panel*`, `source*`, `openSource`, `sourceView`); `SidePanel`, `PanelRail`, `SourceViewer`, `SourceList`, `PdfReader`,
`MarkdownReader` and `CitationPeek` are today's components with the store calls changed, and `lib/highlight.ts`,
`lib/pdf.ts` (pdf.js 6.4.299, today's version) and `lib/media.ts` are today's files. Citations in lessons open the
reader: a section body now carries each lesson's `refs` (cited locations), and `/turns/:id` its `source_refs`. Figures
in lessons (` ```figure ` fences) draw their crops through `/figures/:id`. The source list's grouping by section needs
the coverage ledger and the sections' links, which are bodies: `GET /sources` returns, per source, the route's sections
that use it and the unit each opens at, and the list asks again when a section row or a source row changes.
`annotations` gained a `source` column (a bookmark's or highlight's place in a source), which the reader reads.
- Seams with lane A: the panel's Questions and Notes views are empty slots (`reader.tabs` lists the views on the page;
  the rail shows only those); `reader.bookmarks` (find/toggle) turns on the bookmark buttons once notes are ported;
  `reader.openQuestions` feeds the rail's badge; the page menu "Ask about this page" waits for Questions.
- Seam with Studio: "Check this location in Studio" shows once Studio sets `reader.studio`.
- `scripts/port-strings.ts` copies the Chinese strings of every `t('…')` the page's components use from today's
  `i18n.svelte.ts`; run it after porting a component.
- Not yet: restoring the open source and page after a reload (`screen:<course>`, lane A's screen restore), the panel's
  keyboard shortcut for Questions and Notes.

**Source images with a section's first lesson** (from the skeleton's list): done. `sendsImages` / `sourceImages` in
`core/teach/prompts.ts` port Preparation._sends_images / _source_images and prompts.source_images; the teacher draws the
figure crops and problem pages with `source.render` and passes them to the runner. `tests/lesson.test.ts` compares the
prompts and the image files (by name) with Python's on a course whose next section links a read page with a figure and
a problem. Preparation turns (lane A) can call the same two functions.

## Studio (lane B)

**The seam.** Studio's model access is the model seam's second half: `Seams.studio(who)` returns that person's
`Studio` (core/studio/studio.ts) or null (Studio unavailable). A `Studio` talks to a `StudioAgent` (core/studio/agent.ts),
an agent harness that speaks Codex's App Server thread/turn/item protocol: `start(scope, onMessage, onExit)` gives an
`AgentSession` with `call`, `notify`, `respond`, `refuse`, `close`. Locally the agent is `CodexAgent`
(core/studio/codex-agent.ts, the second App Server client), and `localStudio(library)` builds one Studio over the
library with studio.json beside settings.json. A host with many accounts builds one Studio per account over its own
agent (say Codex in a sandbox) and `StudioHost` (its folders, teacher settings, where studio.json lives); the routes
and the page don't change.

**Routes** (core/studio/routes.ts) are today's `/api/studio/...`, naming the course by `?course=<key>` (or
`?scope=library`) instead of the one-open-course host. Studio's notifications have their own SSE stream,
`/api/studio/events` (event `studio`, data `{method, params}`), separate from a course's live copy. Attached images:
`/api/images` (shared with lane A's answers). Files Codex links to: `/api/studio/files/open` (core/studio/files.ts).
`GET /api/models` is a stopgap in local/main.ts (Settings and models are lane D's).

**Tests**: `tests/fake-studio.ts` is tests/fake_studio_server.py ported to Bun; `tests/studio.test.ts` ports
tests/test_studio.py's cases over HTTP (19 tests). `serve --fake-studio` runs Studio on the fake.

**Its Codex session** (#270): the App Server Studio talks to is closed after `TIMEOUTS.idle` (10 minutes) without a
request or a notification, unless a turn runs or a question waits, and starts again on the next request (the page shows
nothing for an idle close: `studio/closed` with `idle`). Before reusing a session, Studio checks that the executable it
was started from still exists (`AgentSession.current`): the Codex desktop app deletes the old version's folder when it
updates, and a session from there kept answering chat but could not start any command ("failed to spawn code-mode
host"). Such a session is closed when idle and Codex is found again. Settings → About offers **Restart** (`POST
/api/restart`: the update's release, relaunch on the same port and exit, without a download) and **Quit**
(`/api/shutdown`), with a page saying Throughline has stopped.

**Changed from Python**: studio.json's cross-process lock is a `studio.json.lock.d` directory (re-entrant within the
process), not an OS file lock: Bun has no flock. Python's `studio.json.lock` file is not taken, so the old app and the
new one should not run Studio at the same time (they never do: one replaces the other).

## Building and changing a course (lane B)

`core/ops/curriculum.ts`, `chapter_builds.ts`, `course_changes.ts`, `handoffs.ts` (with `recordResult` for lane A's
sheet, drill and practice operations), `covers.ts`, `background.ts`: every operation compared with Python's results on
the fixture course (`tests/curriculum.test.ts`, `tests/course-ops.test.ts`), and the reads, the outline and build steps
on a copy of the real course. `core/ops/python.ts` holds Python's truthiness, equality and `repr` for messages.

**Plan writes**: `Records.put('curriculum', 'model', …)` now deletes the plan rows a new plan no longer has, and keeps
`sections.updated_at` on sections that did not change; the plan head stores a `~version` hash, which the plan cache key
(course.ts) includes, so a save that changes only coverage or a title is noticed.

**Chapter builds** (core/studio/builds.ts, ported from server/builds.py) run while a course is open: the server starts
one `ChapterBuilds` per open course; it wakes when a turn ends and every 2 s, starts a queued build when no learner
turn runs, and saves or retries the reply. Build turns run through the teacher's new channel hook
(`teacher.channel(name, {prompt, completed})`, which lane A's background channels can use too). The build prompt is
compared with Python's on the fixture course (`tests/builds.test.ts`) and on the real course (40 KB, identical).
Wording: `core/studio/build-wording.ts`, generated by `scripts/port-build-wording.py`.

**Routes** (core/studio/course-routes.ts): `POST /chapters/:id/build`, `POST /chapters/:id/skip`, `POST /handoffs`,
`PUT /course-changes/:id`, answering `{result, seq}`.

Dropped: none. `background.*` (the chat-era note queue) is ported as it is: the owner's decision 2 drops it only "if
nothing uses it", and the course format still holds its records; nothing in the app calls it.

## Lane B: what is left or dropped

Done and compared with Python: sources and readings, the reader, figures, search, coverage, Studio (server, page,
seam), hand-offs, course changes, covers, the curriculum operations, chapter builds in the background, source images
with a first lesson. One real Codex Studio turn ran on a copy of the real course (tools, reply in 31 s, title written).

Not finished in this lane:
- **The library page's Studio** (`?scope=library` works on the server; the library page is lane D's) and the "Codex made
  a course" offer there.
- **Bookmarks, "Ask about this page", Questions and Notes** in the side panel: seams in lib/reader.svelte.ts for lane A.
- **Restoring the open source after a reload** (`screen:<course>`, lane A's screen restore).
- **Chapter page**: exercise counts and source coverage counts are not in the live copy; the page leaves them out.
  A failed build shows "failed" without its message (`chapter_builds.error` is in `data`; give it a column).
- **Desktop notifications** are wired but nothing turns them on until Settings offers it (lane D).
- **Browser specs** of lane B's area run against the new app (fixture hosts in `app/tests/browser/hosts/`): figures 1/1,
  chapter-build 2/2, studio 23/27, chapters 6/10, reader 8/22, lists 1/2, context-menus 1/2. Every failure left stops at
  another lane's page: Questions, Notes, "Ask about this passage", practice citations, key points, Review (lane A);
  Settings, help, the library page and its Studio (lane D). `app/tests/browser/fixture.ts` maps the specs' old
  single-course URLs (`**/api/sources/...`, `**/api/sections/enter`) and their `GET /api/state` reads onto the new
  routes and the live copy, so the specs stay unchanged.

Dropped: `renderer_unavailable` (PDF support is always there); the Codex-too-old `codex://` fallback stays as today.

## Learning (lane A)

**Prompts.** `core/teach/wording.ts` now holds every string, number and table of `prompts.py` (and the widget library,
`WIDGET_LIBRARY`), generated by `scripts/port-wording.py`; nothing model-facing is typed by hand. The prompt functions
beyond a lesson's (side questions, practice, review sets, chapter quizzes, preparation, memory requests and
consolidation, key points jobs, chapter sheets, drills) are `core/teach/requests.ts`, each compared with Python's in
`tests/requests.test.ts`.

**One reply parser** (`core/teach/reply.ts`): `taggedJson`/`taggedObject` (Python's `tagged_json`), `parseJson`
(`parse_json`), `stripNotes` (`memory.strip`) and every block pattern. Changed from Python, as the spec decided: JSON that
fails only because a model left LaTeX backslashes unescaped (`\alpha`, `\sum`) is read again with each backslash that
starts no valid JSON escape doubled. Python dropped such a block (a step's plan, a check, a memory note, exercises). JSON
Python reads is read exactly as Python reads it (`tests/reply.test.ts` compares both).

**Operations so far**: every module of lane A is registered: `teaching`, `streaming`, `lessons` (these replaced the
skeleton's `lesson-skeleton.ts`), `branches`, `practice`, `evidence`, `review`, `drills`, `sheets`, `mistakes`,
`preparation`, `memory`, `key-points`, `annotations`, `preferences`, `widgets` (`core/ops/`), with the shared memory
logic in `core/course/memory.ts` and Python string semantics (`casefold`, `strip`, `split`, `==` of JSON values) in
`core/course/pystr.ts`. Each has a test that runs the same requests through both apps from fixture course 7 and reads
its namespaces on fixtures 1–7 (`tests/{memory,notes,teaching,branches,practice,evidence,review,preparation}.test.ts`).
Course changes and hand-offs are lane B's modules. `deferred.list` answers `{deferred_explanations}` as Python does (the
skeleton answered `{items}`).

**Exercise outcome columns**: `core/course/exercises.ts` ports `practice.part_count`, `practice.part_statuses` and
`review.outcome`; the converter's mapping stores them on the live `exercises` row (`part_count`, `part_statuses`,
`attempt_count`, `outcome`), so the page shows parts correct and solved / needs another try without bodies.
`tests/exercises.test.ts` compares them with Python's on every task of fixtures 1–7 and on made-up cases.

**The turn engine beyond lessons** (`core/teach/learning.ts`, `features.ts`). The `Teacher` keeps the turn lifecycle and
the lesson flow (Navigation); it constructs `teacher.learning`, which holds the host's other features: side questions
(`ask`, `reply`, `choose`, `returnToMainline`), practice (`generate`, `replace`, `act`, `stopPractice`, crash
reconciliation in `practiceState`), drills, review answers and warm-ups, memory requests and section-end consolidation,
key points from a lesson's last step and the idle key points and chapter sheet jobs, course changes, preparation
(`schedule`, retried explicitly), `setPreferences`, moving on (`enter` consolidates the section left, `nextSection`,
`skipChapter`), and the crash recovery of questions and memory. The Teacher calls into it through four hooks, in the
Python host's feature order: `beforeStart` (pauses background work, reconciles preparation), `afterComplete` (every
feature's `on_complete` after navigation's, each guarded so one failing hook leaves the others to run), `extraImages`
(a side question's or answer's attached images) and `fast` (a drill's turns and its assessments on the small model).
`teacher.resume` is `host.resume_turn`. The background loop (`learning.start()`, started by the server with lane B's
build loop) prepares the next section and writes missing key points while the learner's own work is idle; any turn
ending wakes it (`teacher.whenIdle`). Features call operations by name through `runOp`, each in its own transaction, as
Python's features call `self.operation`.

`buildPrompt` (`core/teach/prompts.ts`) dispatches every channel as `host.build_prompt` did. `tests/turns.test.ts`
runs four scenarios through `scripts/python-turns.py` and the port with the same canned replies
(`tests/fixtures/turn-replies.json`) and compares every prompt byte for byte, times and uuids aside: a side question
with its decision and a follow-up; exercises generated, an answer assessed by part, a hint and a question about an
exercise; a memory request, preparation of the next section, leaving a section (consolidation), the idle key points
and chapter sheet jobs; a drill and More questions. One real Codex side question (`scripts/real-question.ts`,
gpt-6.1-sol priority, on a copy of the real course): first words after 5.7 s, the reply complete in 13.5 s, its
decision (short, local) recorded.

**Routes** (`core/server/learning.ts`): Python's endpoints under `/api/courses/:course`: questions, annotations, memory,
practice, drills, review answers and warm-ups, sheets, preferences, `sections/next`, `turns/:id/resume`,
`preparation/retry`; `sections/:id/enter` now goes through `learning.enter`. An action's JSON body may be empty.

**The clock**: `now()` (`core/course/operations.ts`) is `time.time()` to the microsecond and never repeats. With
`Date.now()`, records written within one millisecond tied on `created_at`, and lists Python sorts by time came out in
another order (seen as a flaky annotations comparison).

**The page**: lessons are typeset only near the view (`web/src/lib/inview.ts`; see Measurements). The learning views
read `web/src/lib/learning.svelte.ts`: live rows (side questions with their routing columns, annotations, memory,
exercises with `part_statuses`/`outcome`/`history_count`, practice jobs with the request as sent, key points rows,
review sets, drills, sheets, preparation jobs) and per-section bodies (`GET /sections/:id` also returns the section's
tasks with their history, its side questions as stored, its key points and its course exercises; `sectionHooks` in
`course.svelte.ts` hands them over). A changed exercise or side question reloads its section's bodies. Ported so far
(today's markup and CSS): Questions, QuestionThread, Notes, SelectionAsk (with lib/passage, selection, notes),
Practice, Exercise, RememberPrompt, SuggestedMemory, AttachedImages, KeyPoints, ChapterSheet, NextSection,
Preparation, Hint, menu items, margin markers. Practice actions call `host.events.track('practice', …)`.

**Browser specs in lane A's area** (`bun scripts/browser-tests.ts <spec>`, 26 fixture hosts ported in
`tests/browser/hosts/`): every spec passes: steps 9/9, practice 20/20, questions 15/15, annotations 14/14, review
12/12, recovery 2/2, continuity 1/1, language 4/4, parts 3/3, homework-parts 1/1, answer-images 2/2, chapters 10/10,
reader 22/22, lists 2/2, hints 2/2, context-menus 2/2, preparation 1/1, memory 1/1, widgets 1/1, figures 1/1,
python 4/4, latex-input 2/2, search 1/1 (course search is ported: `Search.svelte`, `lib/search.ts`; it searches the
live copy, loaded section bodies and sources), reopen 3/3.

**Adapted or skipped browser tests** (`tests/browser/adaptations.ts`, applied when `scripts/browser-tests.ts` stages
`web/tests/`; each fails loudly if the spec it changes moves):
- Skipped, the behaviour is dropped: `reloads.spec.ts` (counts Python's whole-state `/api/state` reloads; the live copy
  applies changes row by row), `library.spec.ts` "a note from a page whose course was switched elsewhere…" and
  `library-care.spec.ts` "deleting the open course closes it…" (one open course per host, dropped by lane D).
- Adapted for Local navigation: the course switcher replaces the global sidebar in the staged specs. Search, theme and narrow Studio checks use the right rail and the space left beside it.
- Adapted: `load-errors.spec.ts` fails `/live` with a rewrite error instead of `/api/state` with a Python `KeyError`;
  `library.spec.ts` runs `course.init`/`cover.save` through `bun local/cli.ts` instead of `.venv/bin/python`;
  `latex-input.spec.ts` clears the box instead of pressing Enter mid-test (Enter sends the answer, as today; the live
  copy closes the box at once, where today's next keystrokes landed before the state reload).
- The whole browser suite: 208 pass, 3 skipped (the three above). Fixed on the way: `GET /api/studio` without `?course=`
  answers for the active course as today; a library chat that made a course moves into it when Codex finishes (filing
  the chat under it); the Studio fixture host passes a scratch launcher so the once-only launcher dialog never covers
  the library; a failed `/live` shows "This course could not be opened" with the server's message.
- `tests/browser/fixture.ts` answers the page-side legacy fetches of `/api/state` and `/api/annotations` the specs make.

The Review place (`ReviewPage`, `DrillSession`, `MistakesBook`, `SheetView`, `ReviewSet`, `ChapterDrill`,
`ReviewScope`) reads `GET /review` (Python's `Review.state`), `/mistakes`, `/drills`, `/sheets` and `/annotations`; it is
a place beside Studio and Learn and is kept in the saved screen with the open side question. Lesson widgets:
highlight.js, Mermaid (its ELK layout resolved to dagre at build, as today) and python-run cells. Exercises on the
section page are drawn once they come near the view, as lessons are.

**Lane A: dropped, and left** (19 December):
- Dropped, as the spec says: making new review sets, chapter recaps and chapter quizzes (old ones stay readable:
  `ReviewSet`, recaps on the chapter page, quiz questions); the deprecated `background.*` note queue is lane B's.
- Changed on purpose: reply blocks with unescaped LaTeX backslashes are kept (`core/teach/reply.ts`).
- Left: opening one of the heaviest sections with the CPU throttled 4× is 88–96 ms median but up to about 250 ms for its
  click frame; at normal speed every open is 16/32 ms (median/max). Keeping the last few section pages alive instead
  of tearing them down (`{#key app.viewingId}`) is the next step if a slow machine matters.

## Concept links (ADR 0033)

New in the rewrite, with the Python app as its reference: `core/ops/concept-graph.ts` (`concept_graph.save`, `concept_graph.view`;
`throughline/concept_graph.py` is the reference `tests/concept-graph.test.ts` compares against) keeps the graph as a
`records` row (`concept_graph/graph`). `linkable` gives a lesson's prompt its concepts (`conceptLinks` in
`core/teach/prompts.ts`, added only when the course has a graph, so prompt comparisons without one are unchanged). The
page reads it from `GET /api/courses/:course/concept-graph` (`web/src/lib/concepts.svelte.ts`, again when a section,
chapter or lesson step row changes, with the concepts lesson steps have taught, `taughtInSteps`), `markdown.ts` turns `concept:` links into buttons, and `ConceptCard.svelte` shows a known concept's
card on hover or click; others stay plain words.

## Measurements (18 December 2026, the owner's largest course)

Machine: the owner's WSL2 laptop, Chromium headless through Playwright, 1440 × 900. The course is format 7, 180.7 MB,
137 sections, 85 lessons, 1,085 turns.

**Conversion** (`convert --dry-run` on a copy): 8,030 documents read in 0.2 s, the new tables written in 1.1 s, every
document rebuilt and compared in 0.5 s: 2.1 s in all. Every namespace verified (`verified` = `documents` for all 33;
`course/schema` is replaced by the format marker). The file goes from 180.7 MB to 57.7 MB, almost all of the difference
being the frozen prompt snapshots, stored deflated (133 MB of JSON in 30 MB). Three namespaces Throughline does not know
(written by audit scripts in this one course) are kept verbatim in `legacy_documents`.

**First load**: 847 KB of JSON (229 KB gzipped on the wire), built in 8–16 ms on the server; the route is drawn 120–220
ms after navigation (860 ms with the CPU throttled 4×). Target: under 1 MB. Met. The largest tables are `turns` (183 KB),
`lesson_steps` (92 KB) and `memory_entries` (92 KB); notes/data.md 4.1 lists trims worth ~250 KB if ever needed.

**Clicks** (`scripts/measure.ts`, 7 runs per action, fake model; "event" is Chrome's Event Timing duration from the
input to the next paint after the handler, "marks" is the page's click mark to two frames after its effect mark):

| Action | event, median / max | marks, median / max | 4× CPU: event, median / max |
|---|---|---|---|
| Open a section | 24 / 56 ms | 50 / 99 ms | 104 / 224 ms |
| Study from here | ≤16 / 32 ms | 46 / 46 ms | 32 / 40 ms |
| Start a lesson | ≤16 / 32 ms | 45 / 50 ms | 32 / 64 ms |
| Continue | ≤16 / 16 ms | 45 / 47 ms | 24 / 32 ms |
| Answer a check | ≤16 / 16 ms | 45 / 48 ms | 16 / 32 ms |

Target: under 100 ms from click to its effect on screen. Met at normal speed for every action. With the CPU throttled
4× (a stand-in for a slow laptop), every action but opening a section stays under 100 ms. Opening a section is 104 ms
median there, up to 224–328 ms: the click handler takes 2–3 ms, but the frame after it removes the previous section's
typeset lessons (12,000–25,000 DOM nodes of Markdown and KaTeX on this course), and the new section's lessons are then
typeset. Typesetting now runs one lesson per frame (`typesetTurn` in `web/src/lib/course.svelte.ts`), which cut the
worst case after the click from 1.1 s to 0.36 s on the throttled run without changing the median. Today's app pays the
same DOM cost, on top of its 5.4 MB reload. See "Unfinished" for what would remove it.

**Lane A, opening a section on a slow machine** (19 December). `measure.ts` opens sections chosen by route position,
mostly ones without long lessons, so `scripts/open-heavy.ts` opens the 14 sections with the most lesson text (up to
37,000 characters), twice each, the way a learner does, with the CPU throttled 4×. Same server and course copy, baseline
build against this one:

| 4× CPU, 28 opens of the heaviest sections | median | p90 | max |
|---|---|---|---|
| Click to next paint (Event Timing), before → after | 200 → 104 ms | 328 → 176 ms | 376 → 256 ms |
| Longest frame in the 2.5 s after the click | 257 → 157 ms | 356 → 260 ms | 405 → 364 ms |
| Page busy (last long frame) after the click | 1,211 → 438 ms | 1,856 → 1,331 ms | 2,260 → 1,957 ms |

What changed (all in the page): a lesson is typeset only once it comes within a screen of the view (`lib/inview.ts`,
one shared IntersectionObserver on the stage), holding a placeholder about as tall as its text until then (lesson blocks were also
`content-visibility: auto` at first; that was taken out because heights then differed after a reload and the page
could not come back to the same scroll position, reopen.spec); the Markdown action no
longer reads the stage's scroll position around its first render into an empty node (that read forced a layout of the
whole page per lesson: most of the script time on a slow machine); and the motion tokens are read from CSS once
instead of on every transition (each read forced a style recalculation inside the click). At normal speed `measure.ts`
is unchanged. What remains in the click frame is removing the previous section's typeset lessons; see "Unfinished".

**The model**: a real Codex lesson (gpt-6.1-sol, priority tier) from the page: the running step appears at once; the
first words arrived 6.9 s after the click in the API run and streamed in from there; a step took 30–45 s; Continue
revealed the step written ahead while the learner read, streaming its rest. Server work per action on the real course:
enter 14 ms, start a lesson 55 ms (most of it freezing the prompt snapshot, ~100 KB), Continue 23 ms, building a step's
prompt 8 ms.

**Prompts**: for the same course state the port sends byte-identical prompts to the Python app's: on the fixture
course (two scenarios, six prompts, in `bun test`) and on a copy of the real course (`compare-prompts.ts`: new lesson
with a missed check and two Continues, four prompts of ~100 KB; first lesson of the next section, two; Continue of the
unfinished lesson, one).

**Re-measured by lane D** (18 December 2026, same machine, after the library, conversion of formats 1–6, the
operation registry and trimming `changes` landed): conversion 2.2 s, every document verified; first load 848 KB (229 KB
gzipped), built in 9 ms; clicks (5 runs, fake model), event median / max: open a section 16 / 32 ms, Study from here
16 / 32, start a lesson 16 / 32, Continue 16 / 16, answer a check 16 / 16; marks medians 45–46 ms. Targets met.

**Re-measured by lane D after its pages landed** (18 December 2026, `rewrite` at 5963d88d, fresh copy of the real
course): conversion 3.9 s (2.1 s writing), every document verified, 180.7 MB to 57.7 MB; first load 855 KB (231 KB
gzipped), built in 11 ms, route drawn 416 ms after navigation; clicks (5 runs, fake model), event median / max: open a
section 32 / 56 ms, Study from here 24 / 24, start a lesson 16 / 16, Continue 16 / 24, answer a check 16 / 16. Targets
met.

## Changed from the notes, and why

- **`data` columns everywhere**, and a codec (`core/db/record.ts`) that splits a document into columns and `data` and
  rebuilds it exactly, key order included. notes/data.md gave most tables a `data` column; the skeleton gives every
  converted table one, plus the key order (`~keys`) and the external fields a document lacked (`~absent`). This is what
  lets the converter verify every record by rebuilding it, and lets ported operations keep the old JSON shapes, so
  prompts stay byte-identical. Prompts dump records whole, so key order is behaviour.
- **`data` never goes to the page.** With it, the first load was 2.0 MB (turn metrics and key orders were 500 KB,
  evidence source refs 230 KB); without it, 847 KB. The rule: a field the page needs becomes a column.
- **Columns the notes did not have**: `sections.position` (the plan's concept order is not route order in the real
  course), `chapters.section_ids` (a chapter's list as stored), `page_readings.doc_key` and `figure_ids` (the old key has a
  zero-padded page; the figure list is stored as ids when it repeats the figures rows), `turn_attempts.position` and
  `side_question_replies.position` as keys (attempt numbers and reply ids are not guaranteed), `coverage.position` as the
  key (a unit may appear twice), `exercise_bodies.data`.
- **NOT NULL relaxed** on columns holding values old records may lack, with `fallback` values only where the schema
  needs one; a missing or oddly typed value stays in `data`.
- **Snapshots and preparation payloads** are stored as the original document text, deflated, one row per turn (slot
  -1), not one row per attempt: byte-identical on rebuild and never parsed during conversion. A lane that writes
  per-attempt snapshots for new turns can use slots 0, 1, ….
- **Server-only namespaces kept as documents** in `records` beyond the notes' list: `memory_notes`,
  `memory_consolidations`, `evidence_deferred`, `evidence_resolutions` (the notes gave them tables; nothing needed them
  yet).
- **Derived columns kept minimal**: `exercises.part_count` and `attempt_count` are first approximations; `outcome` and
  `part_statuses` are not there yet. Lane A ports `practice.part_count`, `part_statuses` and `review.outcome` and
  compares them with Python's on every fixture.
- **Live changes**: the server polls `data_version` every 25 ms and also flushes right after its own writes, so its own
  changes reach the page without the poll delay. An update that changes nothing is skipped, so it records no change.
- **Action answers carry the seq the server had sent when the action finished**, and the page counts the action
  confirmed once its copy reaches that seq: a row changed again later is sent once at its later seq, so waiting for one
  exact seq could wait forever.
- **Check options are shuffled exactly as Python does** (`core/course/pyrandom.ts`, CPython's Mersenne Twister and
  string seeding), so a converted course and a new one order options the same way.

## Unfinished, shaky, or for the lanes

- **Opening a section on a slow machine** (above): lessons are now typeset only near the view, which halved the click
  to paint on the heaviest sections with the CPU throttled 4× (to 104 ms median, 256 ms worst). The rest of that frame
  is removing the previous section's typeset lessons (`{#key app.viewingId}` in `App.svelte` tears the page down).
  Keeping the last few sections' pages alive, hidden, instead of tearing them down would remove it and make opening one
  again free; not done yet. At normal CPU speed every open is under the target.
- **Conversion on open of a library** is not wired: `serve` converts the folders it is given. Lane D owns the library,
  its listing and the conversion progress on the library card.
- **The turn engine** serves every channel (see "Learning (lane A)"); chapter builds are lane B's channel handler.
  Recaps stay readable and are refused for regeneration (`recap_retired`), as in Python.
- **`Records` reads whole small tables** for some lookups (`all('memory')`, `list('web_branches')`); fine at this size,
  worth plain queries when a lane touches them.
- **Streaming text is persisted every 250 ms** as `stream.events` batches, each one change of the turn row; a crash
  loses at most that interval, as today.
- **The page** covers the route, a section, lessons, checks, Study from here, Start, New lesson, Continue and Stop.
  Citations show as plain labels; chapter names fold their chapter instead of opening a chapter page; the lesson request
  box is a textarea (CodeMirror is not a dependency yet); practice, key points, side questions, notes, Studio, Review,
  settings and the library are the lanes'.
- **No compiled single binary yet** (lane D): the page is served from `app/dist/web`.

## Cut-over

Cutting over to Throughline 1.0 merges `rewrite` into `main` as it stands (`app/` stays at `app/`, and the Python source stays beside it for now as test reference while stopping being released). Do these steps in order:

### 1. Pre-flight on `rewrite`

1. Confirm every open `rewrite` PR that belongs in 1.0 is merged, and that the latest `rewrite` CI run is green across `bun`, `build-artefacts`, `install-walkthrough` (Linux, macOS arm64, macOS Intel, Windows, including Checks 5, 6 and 7), `python`, `web`, and `browser`.
2. Review and edit the `## 1.0.0` entry in `CHANGELOG.md` and `docs/adr/0032-single-file-install-and-update.md` (accepting ADR 0032 is the owner's choice).
3. Check whether `main` received any commits since `rewrite` branched (`git log origin/rewrite..origin/main --oneline`); port any needed fixes before proceeding.

### 2. Prepare and merge the cut-over pull request

1. From an up-to-date checkout of `origin/rewrite`, create a cut-over branch (e.g. `git switch -c release-1.0.0 origin/rewrite`).
2. Bump the version from `1.0.0-dev` to `1.0.0` in **both** `app/package.json` and `pyproject.toml`.
3. Run the local checks before pushing:
   ```sh
   python scripts/release.py version             # must print 1.0.0
   python scripts/release.py check origin/main   # must pass against main (0.76.1)
   python scripts/release.py notes 1.0.0         # review the release notes
   python scripts/release.py publish --dry-run   # builds all 6 binaries + SHA256SUMS, checks digests and notes
   (cd app && bun run check && bun run build:web && bun test)
   .venv/bin/python -m unittest discover -s tests
   ```
4. Push the branch and open one pull request targeting `main` (stating `1.0.0` in the PR description).
5. Wait for all CI jobs on the PR (`python`, `web`, `browser`, `bun`, `build-artefacts`, `install-walkthrough` on all 4 runners, and `version`) to pass, then merge the PR into `main`.

### 3. Watch the `Release` job on `main`

Once merged, CI runs on `main` and then starts the `Release` job (`python scripts/release.py publish --target "$GITHUB_SHA"`), which:
1. Builds all six executables and `SHA256SUMS`, verifies every SHA-256 digest and the Linux binary's `--version` (`1.0.0`), and reads `## 1.0.0` from `CHANGELOG.md`.
2. Creates a draft release `v1.0.0` with all seven files attached, verifies all seven assets are present and non-empty on GitHub, and publishes `v1.0.0` as Latest.
3. Fast-forwards `stable` to the `v1.0.0` tag commit.

Confirm on GitHub before testing as a learner:
```sh
gh release view v1.0.0 --json isDraft,isLatest,assets --jq '{draft:.isDraft,latest:.isLatest,assets:[.assets[].name]}'
curl -fsSL https://raw.githubusercontent.com/keweijun/throughline/stable/app/package.json
curl -fsSL https://raw.githubusercontent.com/keweijun/throughline/stable/pyproject.toml | grep '^version'
```
`isDraft` must be `false`, `isLatest` must be `true`, all 7 files (`throughline-{linux,darwin}-{x64,arm64}`, `throughline-windows-{x64,arm64}.exe`, `SHA256SUMS`) must be listed, and both `stable` version files must report `1.0.0`.

### 4. Confirm fresh install and 0.76.1 update afterwards

Run both checks in a throwaway environment (`HOME`, `XDG_CONFIG_HOME`, `XDG_DATA_HOME`, `THROUGHLINE_HOME`, `THROUGHLINE_INSTALL_DIR`, `THROUGHLINE_SKILLS_DIR`, `THROUGHLINE_APPLICATIONS` pointed at a temp directory — never against real courses):

1. **Fresh install** (macOS/Linux; repeat the PowerShell equivalent on Windows):
   ```sh
   scratch="$(mktemp -d)"
   HOME="$scratch/home" XDG_CONFIG_HOME="$scratch/cfg" XDG_DATA_HOME="$scratch/data" \
     THROUGHLINE_HOME="$scratch/Throughline" THROUGHLINE_INSTALL_DIR="$scratch/bin" \
     THROUGHLINE_SKILLS_DIR="$scratch/skills" THROUGHLINE_APPLICATIONS="$scratch/Apps" \
     sh -c 'curl -fsSL https://raw.githubusercontent.com/keweijun/throughline/stable/install.sh | sh -s -- --no-open'
   "$scratch/bin/throughline" --version   # must print 1.0.0
   ```
   Start `"$scratch/bin/throughline" open --no-browser --port 8791` in that same isolated environment and check `GET /api/about` returns `1.0.0` and `GET /api/update?fresh=1` returns `{"version":"1.0.0","latest":"1.0.0","available":false}`, then run `"$scratch/bin/throughline" stop`.

2. **Update from 0.76.1**: in a second throwaway `HOME`/`XDG_*` (or clean VM), install `v0.76.1` with `uv tool install "throughline[pdf] @ git+https://github.com/keweijun/throughline@v0.76.1"`, copy a disposable format-7 course into its library, and start `throughline open <course> --no-browser --port 8792`. Confirm `GET /api/update?fresh=1` returns `{"version":"0.76.1","latest":"1.0.0","available":true}`, then run either the steps in `README.md` ("For Codex: updating Throughline") / **Settings → About → Update** (with Codex available), or 0.76.1's installed `$throughline` skill steps (`throughline stop`, `uv tool install --reinstall-package throughline "throughline[pdf] @ git+https://github.com/keweijun/throughline@stable"`, `throughline setup`, which redirects through `throughline.redirect` to the single-file installer). Confirm `1.0.0` answers, no Python `throughline` command remains on PATH, the course converted to format 1000 with `backups/course-format-7.sqlite3` intact, and `throughline --version` in a fresh shell prints `1.0.0`.

### 5. If the `Release` job fails halfway

- **Failed before creating the release** (build error, missing changelog notes, or checksum failure): nothing changed on GitHub and `stable` did not move. Fix the cause on `main` (or re-run if transient).
- **Failed while uploading assets** (a draft `v1.0.0` exists on GitHub): `releases/latest/download` still points at the previous release and `stable` has not moved, so learners are unaffected. Re-run the failed `Release` workflow job — `scripts/release.py publish` detects the existing draft, re-uploads all seven files with `--clobber`, verifies them, publishes the draft, and moves `stable`. (Alternatively, delete the draft release with `gh release delete v1.0.0 --yes` and re-run.)
- **Failed after publishing `v1.0.0`, before `stable` moved** (e.g. a transient `git push` error): re-run the `Release` job. `scripts/release.py publish` sees the published release, verifies all seven assets are present, and fast-forwards `stable`.
- **A published release has a bug**: do **not** force-push `stable` backwards over a published release (learners who already opened courses have converted them to format 1000). Fix forward by merging a `1.0.1` patch PR to `main`.
