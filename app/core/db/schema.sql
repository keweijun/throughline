-- Course schema, format 1000. Adapted from notes/data.md section 3; docs/rewrite.md lists what changed and why.
--
-- Three kinds of table:
--   live    part of the page's copy of the course. Triggers (core/db/schema.ts, LIVE) record every row change in
--           `changes`; the server sends whole rows.
--   body    large text keyed by the record it belongs to, fetched when that record opens. No triggers: code that changes
--           a body also touches its owner's live row, so a page holding the body refetches it.
--   server  read only by the server (prompts, idempotency, chat-era operations). No triggers.
--
-- Every record converted from a JSON document keeps the fields no column holds in its `data` column (core/db/record.ts
-- explains the encoding), so nothing Codex or an older version stored is lost. Ids are today's string ids. Times are
-- REAL Unix seconds. `section_id` is the column name for the code's `concept_id`; operations keep `concept_id`.

CREATE TABLE course_settings (           -- live: metadata, position, profile, preferences, widgets, cover, imported, built_for, active_branch
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL CHECK (json_valid(value))
) STRICT;

CREATE TABLE chapters (                  -- live
  id        TEXT PRIMARY KEY,
  position  INTEGER NOT NULL,
  title     TEXT NOT NULL,
  summary   TEXT,
  section_ids TEXT CHECK (json_valid(section_ids)),  -- the chapter's sections in order (concept_ids)
  data      TEXT CHECK (json_valid(data))
) STRICT;

-- A section (the code's concept). `position` is its index in the plan's concept list, which is not always route order;
-- `route_position` is its index on the route, NULL while off it.
CREATE TABLE sections (                  -- live
  id             TEXT PRIMARY KEY,
  position       INTEGER NOT NULL,
  chapter_id     TEXT,
  route_position INTEGER,
  title          TEXT NOT NULL,
  core_question  TEXT,
  objective      TEXT,
  goal           TEXT,
  prerequisites  TEXT CHECK (json_valid(prerequisites)),
  review_status  TEXT,
  updated_at     REAL NOT NULL,
  data           TEXT CHECK (json_valid(data))   -- only values of an unexpected type; the rest is in section_plans
) STRICT;
CREATE INDEX sections_chapter ON sections (chapter_id, route_position);

-- Everything else Codex stores on a section (overview, teaching_plan, coverage_checklist, ...), plus "~order", the
-- section document's key order.
CREATE TABLE section_plans (             -- body
  section_id TEXT PRIMARY KEY REFERENCES sections(id) ON DELETE CASCADE,
  data       TEXT NOT NULL CHECK (json_valid(data))
) STRICT;

CREATE TABLE section_refs (              -- body: links[] and notations[]
  section_id TEXT NOT NULL REFERENCES sections(id) ON DELETE CASCADE,
  kind       TEXT NOT NULL CHECK (kind IN ('link', 'notation')),
  position   INTEGER NOT NULL,
  source_id  TEXT,
  revision   TEXT,
  unit_id    TEXT,
  data       TEXT CHECK (json_valid(data)),
  PRIMARY KEY (section_id, kind, position)
) STRICT;
CREATE INDEX section_refs_unit ON section_refs (source_id, revision, unit_id);

CREATE TABLE section_exercises (         -- body: the plan's own exercises
  section_id TEXT NOT NULL REFERENCES sections(id) ON DELETE CASCADE,
  position   INTEGER NOT NULL,
  source_id  TEXT,
  revision   TEXT,
  unit_id    TEXT,
  question   TEXT,
  part_of    TEXT,
  data       TEXT CHECK (json_valid(data)),
  PRIMARY KEY (section_id, position)
) STRICT;

-- Coverage ledger, in plan order (`position`); a unit may in principle appear twice, so the key is the position.
CREATE TABLE coverage (                  -- body
  position     INTEGER PRIMARY KEY,
  source_id    TEXT,
  revision     TEXT,
  unit_id      TEXT,
  disposition  TEXT,
  verification TEXT,
  section_ids  TEXT CHECK (json_valid(section_ids)),
  data         TEXT CHECK (json_valid(data))
) STRICT;
CREATE INDEX coverage_unit ON coverage (source_id, revision, unit_id);

CREATE TABLE sources (                   -- live
  id             TEXT PRIMARY KEY,
  path           TEXT NOT NULL,
  revision       TEXT,
  status         TEXT NOT NULL,
  converted_from TEXT CHECK (json_valid(converted_from)),
  data           TEXT CHECK (json_valid(data))
) STRICT;

CREATE TABLE source_revisions (          -- live
  source_id     TEXT NOT NULL,
  revision      TEXT NOT NULL,
  path          TEXT NOT NULL,
  status        TEXT NOT NULL,
  pages         INTEGER NOT NULL DEFAULT 0,
  pages_read    INTEGER NOT NULL DEFAULT 0,
  problem_pages INTEGER NOT NULL DEFAULT 0,
  data          TEXT CHECK (json_valid(data)),
  PRIMARY KEY (source_id, revision)
) STRICT;

CREATE TABLE source_units (              -- body
  source_id TEXT NOT NULL,
  revision  TEXT NOT NULL,
  unit_id   TEXT NOT NULL,
  position  INTEGER NOT NULL,
  page      INTEGER,
  status    TEXT,
  text      TEXT,
  data      TEXT CHECK (json_valid(data)),
  PRIMARY KEY (source_id, revision, unit_id),
  FOREIGN KEY (source_id, revision) REFERENCES source_revisions ON DELETE CASCADE
) STRICT;

CREATE TABLE page_readings (             -- body
  source_id TEXT NOT NULL,
  revision  TEXT NOT NULL,
  page      INTEGER NOT NULL,
  text      TEXT NOT NULL,
  problems  TEXT CHECK (json_valid(problems)),
  read_at   REAL,
  figure_ids TEXT CHECK (json_valid(figure_ids)),  -- figures[] as ids, when each entry equals its figures row
  data      TEXT CHECK (json_valid(data)),
  doc_key   TEXT NOT NULL UNIQUE,         -- the old key, "<source>:<revision>:<page as 6 digits>"
  PRIMARY KEY (source_id, revision, page)
) STRICT;

CREATE TABLE figures (                   -- body
  id          TEXT PRIMARY KEY,
  source_id   TEXT NOT NULL,
  revision    TEXT NOT NULL,
  page        INTEGER NOT NULL,
  position    INTEGER,
  label       TEXT,
  caption     TEXT,
  description TEXT,
  box         TEXT CHECK (json_valid(box)),
  data        TEXT CHECK (json_valid(data))
) STRICT;
CREATE INDEX figures_page ON figures (source_id, revision, page);

CREATE TABLE turns (                     -- live
  id          TEXT PRIMARY KEY,
  channel     TEXT NOT NULL,
  status      TEXT NOT NULL,
  section_id  TEXT NOT NULL,
  chapter_id  TEXT,
  title       TEXT,
  language    TEXT,
  attempt     INTEGER NOT NULL DEFAULT 1,
  sequence    INTEGER NOT NULL DEFAULT 0,
  text_bytes  INTEGER NOT NULL DEFAULT 0,   -- derived: UTF-8 length of the text
  error       TEXT,
  record_user INTEGER,
  started_at  REAL NOT NULL,
  revealed_at REAL,
  data        TEXT CHECK (json_valid(data))  -- metrics, resume_requests, final_text when it differs from text
) STRICT;
CREATE INDEX turns_section ON turns (section_id, channel, started_at);
CREATE INDEX turns_running ON turns (status) WHERE status = 'running';

CREATE TABLE turn_texts (                -- body
  turn_id     TEXT PRIMARY KEY REFERENCES turns(id) ON DELETE CASCADE,
  text        TEXT NOT NULL,
  source_refs TEXT CHECK (json_valid(source_refs)),
  prompt      TEXT
) STRICT;

CREATE TABLE turn_attempts (             -- body
  turn_id  TEXT NOT NULL REFERENCES turns(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,                -- index in the old attempts[]
  attempt  INTEGER,
  status   TEXT,
  text     TEXT,
  error    TEXT,
  data     TEXT CHECK (json_valid(data)),
  PRIMARY KEY (turn_id, position)
) STRICT;

-- Frozen prompt input (ADR 0018), deflated JSON. `slot` -1 is the turn's own snapshot; 0, 1, ... are the earlier
-- attempts' snapshots in order (each may be null).
CREATE TABLE turn_snapshots (            -- server
  turn_id  TEXT NOT NULL,
  slot     INTEGER NOT NULL,
  snapshot BLOB NOT NULL,
  PRIMARY KEY (turn_id, slot)
) STRICT;

CREATE TABLE lessons (                   -- live
  id          TEXT PRIMARY KEY,
  section_id  TEXT NOT NULL,
  request     TEXT,
  outline     TEXT CHECK (json_valid(outline)),
  prepared    TEXT,
  replaced_by TEXT,
  replaced_at REAL,
  created_at  REAL NOT NULL,
  data        TEXT CHECK (json_valid(data))
) STRICT;
CREATE INDEX lessons_section ON lessons (section_id, created_at);

CREATE TABLE lesson_steps (              -- live
  lesson_id   TEXT NOT NULL REFERENCES lessons(id) ON DELETE CASCADE,
  position    INTEGER NOT NULL,
  title       TEXT NOT NULL,
  added       INTEGER,
  request_id  TEXT,
  turn_id     TEXT,
  replied     INTEGER,
  has_check   INTEGER NOT NULL DEFAULT 0,   -- derived
  answer      TEXT CHECK (json_valid(answer)),
  answered_at REAL,                         -- derived from answer
  data        TEXT CHECK (json_valid(data)),
  PRIMARY KEY (lesson_id, position)
) STRICT;
CREATE INDEX lesson_steps_turn ON lesson_steps (turn_id);

CREATE TABLE lesson_step_checks (        -- body
  lesson_id TEXT NOT NULL,
  position  INTEGER NOT NULL,
  check_q   TEXT NOT NULL CHECK (json_valid(check_q)),
  PRIMARY KEY (lesson_id, position),
  FOREIGN KEY (lesson_id, position) REFERENCES lesson_steps ON DELETE CASCADE
) STRICT;

CREATE TABLE interactions (              -- live (the page loads the most recent; text included)
  id         TEXT PRIMARY KEY,
  sequence   INTEGER NOT NULL,
  role       TEXT NOT NULL,
  kind       TEXT,
  section_id TEXT,
  turn_id    TEXT,                          -- derived from the id prefix
  text       TEXT NOT NULL,
  data       TEXT CHECK (json_valid(data))
) STRICT;
CREATE INDEX interactions_sequence ON interactions (sequence);
CREATE INDEX interactions_section ON interactions (section_id, sequence);

CREATE TABLE exercises (                 -- live (practice_tasks)
  id            TEXT PRIMARY KEY,
  section_id    TEXT NOT NULL,
  origin        TEXT,
  kind          TEXT,
  status        TEXT,
  set_id        TEXT,
  session_id    TEXT,
  chapter_id    TEXT,
  part_count    INTEGER NOT NULL DEFAULT 1,   -- derived: practice.part_count (core/course/exercises.ts)
  attempt_count INTEGER NOT NULL DEFAULT 0,   -- derived: the task's assessments
  history_count INTEGER NOT NULL DEFAULT 0,   -- derived: every entry of its history, so an ask or help changes the row the page watches
  part_statuses TEXT CHECK (json_valid(part_statuses)),  -- derived: practice.part_statuses
  outcome       TEXT,                          -- derived: review.outcome (right, missed, partly, unanswered)
  created_at    REAL,
  updated_at    REAL NOT NULL,
  data          TEXT CHECK (json_valid(data))
) STRICT;
CREATE INDEX exercises_section ON exercises (section_id, created_at);

CREATE TABLE exercise_bodies (           -- body
  exercise_id TEXT PRIMARY KEY REFERENCES exercises(id) ON DELETE CASCADE,
  question    TEXT,
  parts       TEXT CHECK (json_valid(parts)),
  options     TEXT CHECK (json_valid(options)),
  correct     INTEGER,
  answer      TEXT CHECK (json_valid(answer)),
  source_refs TEXT CHECK (json_valid(source_refs)),
  data        TEXT CHECK (json_valid(data))
) STRICT;

CREATE TABLE exercise_attempts (         -- body: the old history[]
  exercise_id TEXT NOT NULL REFERENCES exercises(id) ON DELETE CASCADE,
  position    INTEGER NOT NULL,
  action      TEXT,
  outcome     TEXT,
  kind        TEXT,
  evidence_id TEXT,
  data        TEXT CHECK (json_valid(data)),
  PRIMARY KEY (exercise_id, position)
) STRICT;

CREATE TABLE practice_jobs (             -- live
  id           TEXT PRIMARY KEY,
  action       TEXT,
  section_id   TEXT,
  exercise_id  TEXT,
  purpose      TEXT,
  set_id       TEXT,
  processed    INTEGER,
  error        TEXT,
  withdrawn_at REAL,
  answer       TEXT,
  question     TEXT,
  images       TEXT CHECK (json_valid(images)),
  variant_of   TEXT,
  note         TEXT,
  replaces     TEXT CHECK (json_valid(replaces)),
  data         TEXT CHECK (json_valid(data))
) STRICT;
CREATE INDEX practice_jobs_section ON practice_jobs (section_id, action);

CREATE TABLE evidence (                  -- live
  id             TEXT PRIMARY KEY,
  kind           TEXT,
  section_id     TEXT,
  exercise_id    TEXT,
  session_id     TEXT,
  outcome        TEXT,
  level          TEXT,
  retest_of      TEXT,
  interaction_id TEXT,
  assessed_at    REAL,
  data           TEXT CHECK (json_valid(data))
) STRICT;
CREATE INDEX evidence_section ON evidence (section_id);
CREATE INDEX evidence_exercise ON evidence (exercise_id);

CREATE TABLE side_questions (            -- live (web_branches)
  id               TEXT PRIMARY KEY,
  section_id       TEXT,                    -- derived: anchor.concept_id, else restore_point.concept_id
  status           TEXT,
  question         TEXT,
  selection        TEXT,
  turn_id          TEXT,
  main_turn_id     TEXT,
  selected_turn_id TEXT,
  selected_task_id TEXT,
  created_at       REAL,
  anchor           TEXT CHECK (json_valid(anchor)),
  restore_point    TEXT CHECK (json_valid(restore_point)),
  decision         TEXT CHECK (json_valid(decision)),
  choice           TEXT,
  supplement_turn_id TEXT,
  returned         INTEGER,
  from_sender      INTEGER,
  images           TEXT CHECK (json_valid(images)),
  data             TEXT CHECK (json_valid(data))
) STRICT;
CREATE INDEX side_questions_section ON side_questions (section_id, created_at);

CREATE TABLE side_question_replies (     -- live
  question_id TEXT NOT NULL REFERENCES side_questions(id) ON DELETE CASCADE,
  position    INTEGER NOT NULL,
  id          TEXT,
  question    TEXT,
  selection   TEXT,
  turn_id     TEXT,
  created_at  REAL,
  images      TEXT CHECK (json_valid(images)),
  data        TEXT CHECK (json_valid(data)),
  PRIMARY KEY (question_id, position)
) STRICT;

CREATE TABLE side_question_excerpts (    -- server: selected_lecture, selected_exercise
  question_id TEXT PRIMARY KEY REFERENCES side_questions(id) ON DELETE CASCADE,
  lecture     TEXT CHECK (json_valid(lecture)),
  exercise    TEXT CHECK (json_valid(exercise))
) STRICT;

CREATE TABLE annotations (               -- live
  id         TEXT PRIMARY KEY,
  kind       TEXT,
  section_id TEXT,
  turn_id    TEXT,
  task_id    TEXT,
  sheet_id   TEXT,
  passage    TEXT,
  occurrence INTEGER,
  note       TEXT,
  source     TEXT CHECK (json_valid(source)),  -- {source_id, revision, unit_id, label?, page?}: a bookmark or highlight in a source
  created_at REAL,
  updated_at REAL,
  data       TEXT CHECK (json_valid(data))
) STRICT;
CREATE INDEX annotations_section ON annotations (section_id);

CREATE TABLE memory_entries (            -- live
  id              TEXT PRIMARY KEY,
  kind            TEXT NOT NULL,
  status          TEXT NOT NULL,
  section_id      TEXT,
  text            TEXT NOT NULL,
  merged_into     TEXT,
  consolidated_by TEXT,
  created_at      REAL NOT NULL,
  updated_at      REAL,
  data            TEXT CHECK (json_valid(data))
) STRICT;

CREATE TABLE memory_requests (           -- live
  id         TEXT PRIMARY KEY,
  section_id TEXT,
  text       TEXT,
  turn_id    TEXT,
  created_at REAL,
  data       TEXT CHECK (json_valid(data))
) STRICT;

CREATE TABLE key_points (                -- live: one row per section; the points are the body
  section_id  TEXT PRIMARY KEY,
  origin      TEXT,
  turn_id     TEXT,
  point_count INTEGER NOT NULL DEFAULT 0,   -- derived
  written_at  REAL,
  requests    TEXT CHECK (json_valid(requests)),
  data        TEXT CHECK (json_valid(data))
) STRICT;
CREATE TABLE key_point_bodies (          -- body
  section_id TEXT PRIMARY KEY REFERENCES key_points(section_id) ON DELETE CASCADE,
  points     TEXT NOT NULL CHECK (json_valid(points))
) STRICT;

CREATE TABLE chapter_sheets (            -- live
  chapter_id TEXT PRIMARY KEY,
  connection TEXT,
  basis      TEXT CHECK (json_valid(basis)),
  turn_id    TEXT,
  written_at REAL,
  data       TEXT CHECK (json_valid(data))
) STRICT;

CREATE TABLE review_sets (               -- live
  id         TEXT PRIMARY KEY,
  kind       TEXT,
  section_id TEXT,
  chapter_id TEXT,
  prepared   INTEGER,
  closed_at  REAL,
  created_at REAL,
  data       TEXT CHECK (json_valid(data))
) STRICT;

CREATE TABLE review_warm_ups (           -- live
  section_id   TEXT PRIMARY KEY,
  dismissed_at REAL,
  data         TEXT CHECK (json_valid(data))
) STRICT;

CREATE TABLE drill_sessions (            -- live
  id         TEXT PRIMARY KEY,
  kind       TEXT,
  way        TEXT,
  section_id TEXT,
  chapter_id TEXT,
  created_at REAL,
  updated_at REAL,
  data       TEXT CHECK (json_valid(data))
) STRICT;
CREATE TABLE drill_turns (               -- live
  session_id TEXT NOT NULL REFERENCES drill_sessions(id) ON DELETE CASCADE,
  position   INTEGER NOT NULL,
  turn_id    TEXT NOT NULL,
  PRIMARY KEY (session_id, position)
) STRICT;

CREATE TABLE sheets (                    -- live; markdown is the body
  id TEXT PRIMARY KEY, title TEXT, scope TEXT CHECK (json_valid(scope)), created_at REAL, updated_at REAL,
  data TEXT CHECK (json_valid(data))
) STRICT;
CREATE TABLE sheet_bodies (sheet_id TEXT PRIMARY KEY REFERENCES sheets(id) ON DELETE CASCADE, markdown TEXT) STRICT;  -- body

CREATE TABLE handoffs (                  -- live
  id TEXT PRIMARY KEY, label TEXT, request TEXT, thread_id TEXT, created_at REAL,
  place  TEXT CHECK (json_valid(place)),
  result TEXT CHECK (json_valid(result)),
  data   TEXT CHECK (json_valid(data))
) STRICT;

CREATE TABLE course_changes (            -- live; id = the turn that suggested it
  id TEXT PRIMARY KEY, section_id TEXT, request TEXT, status TEXT, created_at REAL, updated_at REAL,
  data TEXT CHECK (json_valid(data))
) STRICT;

CREATE TABLE chapter_builds (            -- live
  chapter_id TEXT PRIMARY KEY, status TEXT, trigger TEXT, turn_id TEXT, attempt INTEGER,
  requested_at REAL, started_at REAL, finished_at REAL, discarded INTEGER,
  error TEXT,                                -- why a build failed, which the chapter page shows
  data TEXT CHECK (json_valid(data))
) STRICT;

CREATE TABLE preparation_jobs (          -- live
  id TEXT PRIMARY KEY, section_id TEXT, status TEXT, reason TEXT, fingerprint TEXT, language TEXT,
  used_by TEXT, used_at REAL, created_at REAL,
  data TEXT CHECK (json_valid(data))
) STRICT;
CREATE INDEX preparation_jobs_section ON preparation_jobs (section_id, status);
CREATE TABLE preparation_payloads (      -- server: the old document, deflated (snapshot and prepared content)
  job_id  TEXT PRIMARY KEY,
  payload BLOB NOT NULL
) STRICT;

CREATE TABLE deferred_explanations (     -- live
  id TEXT PRIMARY KEY, interaction_id TEXT, target_section_id TEXT, status TEXT,
  provisional_answer_interaction_id TEXT, answer_interaction_id TEXT,
  data TEXT CHECK (json_valid(data))
) STRICT;

-- Server-only records kept as documents: chat-era and idempotency records, memory notes and consolidations, deferrals
-- and their resolutions. Moving them into tables of their own buys nothing yet; a lane that needs one moves it.
CREATE TABLE records (                   -- server
  kind  TEXT NOT NULL,                      -- the old namespace
  id    TEXT NOT NULL,
  value TEXT NOT NULL CHECK (json_valid(value)),
  PRIMARY KEY (kind, id)
) STRICT;

-- Anything Throughline does not know (audit scripts' namespaces in one real course): kept verbatim, never read.
CREATE TABLE legacy_documents (          -- server
  namespace TEXT NOT NULL, key TEXT NOT NULL, value TEXT NOT NULL,
  PRIMARY KEY (namespace, key)
) STRICT;

-- The live copy's change log. Triggers record only the key and the operation; the server reads the current row when it
-- sends the change. AUTOINCREMENT, so a trimmed seq is never reused (Last-Event-ID resumes).
CREATE TABLE changes (
  seq  INTEGER PRIMARY KEY AUTOINCREMENT,
  tbl  TEXT NOT NULL,
  pk   TEXT NOT NULL,                       -- the row's key as a JSON array
  op   TEXT NOT NULL CHECK (op IN ('insert', 'update', 'delete')),
  at   REAL NOT NULL DEFAULT (unixepoch('subsec'))  -- when it was recorded, for trimming (core/live/copy.ts `trim`)
) STRICT;

-- An old Python Throughline opening a converted course finds format 1000 and asks the learner to update.
CREATE TABLE documents (namespace TEXT, key TEXT, value TEXT NOT NULL, PRIMARY KEY(namespace, key));
INSERT INTO documents VALUES ('course', 'schema', '{"version": 1000}');
