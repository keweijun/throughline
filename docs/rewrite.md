# The rewrite

Throughline 1.0 is a rewrite in TypeScript, on this `rewrite` branch, which replaces `main` at cut-over. This page is for
the sessions building it: where things are, how to run, test and measure them, the conventions the skeleton settled,
what changed from the research notes, and what is left. The spec and the research notes it refers to are kept outside
the repository (`throughline-rewrite/spec.md`, `notes/*.md`).

## Layout

The new app lives in `app/`, beside the Python app (`throughline/`) and today's page (`web/`), which stay untouched as
the reference for behaviour, prompts and design until cut-over. At cut-over `app/` moves to the repository root and the
old code goes.

```
app/
  core/              everything both deployments run
    platform/        the only modules that may use Bun-only APIs: db.ts (bun:sqlite), spawn.ts (child processes);
                     images and passwords join them when a lane needs them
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
bun run start -- <course folder>... [--port 8641] [--model <id>] [--tier <id>] [--fake-model]
```

`start` builds the page and serves the named course folders on loopback. A folder still in the old format is
converted first: the old file is kept as `backups/course-format-7.sqlite3` and the converted course replaces
`course.sqlite3`, so **serve a copy** of a real course, never the learner's live folder. `--fake-model` streams canned
replies (`tests/fixtures/lesson-replies.json`) instead of calling Codex. Without `--model`, the teacher model, effort and
tier come from the Python app's per-user `settings.json`, as today.

Converting alone: `bun local/main.ts convert <folder> [--dry-run]` (a dry run writes `course.sqlite3.converting` and
verifies it, leaving the course as it was).

Checks: `bun run check` (tsc, svelte-check) and `bun test`. The prompt comparison test runs the Python app, so it needs
the repository's `.venv` (`python -m venv .venv && .venv/bin/pip install -e .`); without it, that test is skipped.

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

**An operation** is a synchronous function of `(records, plan, request)` in `core/course` or `core/teach`, ported from
the Python operation of the same name with the same error codes. It is run through `course.write(op)`, which wraps it in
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

**The page reads its copy**: one `GET /api/courses/:c/live` (every live table as columns and rows, with the `seq` it
was read at), then one `EventSource` on `/events?after=seq`, which sends `rows` (each changed row, or null when deleted,
in seq order), `delta` (streamed text of a running turn) and `reset` (load again). Views are `$derived` from the
tables. Bodies are fetched when a section or turn opens (`/sections/:id`, `/turns/:id`). Changes made by another
process (Codex's `throughline` command) arrive the same way: the server polls `PRAGMA data_version` every 25 ms.

**An action** changes the page's copy at once (the optimistic change), POSTs, and is confirmed when its rows arrive on
the stream (the answer carries the `seq` to wait for) or undone when the server refuses it.

**Prompts**: `core/teach/wording.ts` is generated from `throughline/server/prompts.py` (`app/scripts/port-wording.py`);
never edit it by hand. JSON in prompts is written with `pyDumps`, Python's `json.dumps(..., ensure_ascii=False)`.
Every ported prompt path is compared with the Python app's on the fixture course in `bun test` and on real courses with
`scripts/compare-prompts.ts`.

**The seams** (`core/server/seams.ts`): who is asking (`People`), which courses exist (`Courses`), how the model is
reached (`Seams.models`, returning a `ModelAccess`), what the page offers (`Offers`). `local/seams.ts` answers them for
one learner's machine; a host with many accounts supplies its own and builds its server from `CourseServer`.
