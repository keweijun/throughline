// Study activity (Settings → Activity): when the learner studied, read from what each course already records
// (throughline/activity.py). Nothing new is tracked; reads without locking or migrating.

import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { Hono } from 'hono';
import { Db } from '../core/platform/db';
import { needsConversion } from '../core/convert/convert';
import { listCourses, stamp, summary, type Summary } from './library/library';
import { MOVING } from './library/moving';
import type { LibraryCourses } from './library/routes';

// What a time records; the interface names them. Indexes into this tuple are what `readActivity` returns.
export const KINDS = ['step', 'answer', 'question', 'note', 'drill'] as const;
type Kind = (typeof KINDS)[number];

const NEW_QUERIES: [Kind, string][] = [
  // A lesson step the learner was taught; one written ahead joins the lesson when they reveal it.
  ['step', "SELECT COALESCE(revealed_at, started_at) AS t FROM turns WHERE channel = 'mainline'"],
  // Working on an exercise: an answer to assess, a hint, a solution, a check answer, or a recall answer.
  ['answer', "SELECT started_at AS t FROM turns WHERE channel = 'practice'"],
  ['answer', "SELECT COALESCE(answered_at, json_extract(answer, '$.answered_at')) AS t FROM lesson_steps"],
  ['answer', "SELECT json_extract(answer, '$.at') AS t FROM exercise_bodies"],
  // A side question and each follow-up are one turn each.
  ['question', "SELECT started_at AS t FROM turns WHERE channel = 'sidequestion'"],
  ['note', "SELECT created_at AS t FROM annotations WHERE json_extract(data, '$.from_sender') IS NULL"],
  ['drill', "SELECT started_at AS t FROM turns WHERE channel = 'drill'"],
];
const NEW_IMPORTED = "SELECT json_extract(value, '$.at') AS t FROM course_settings WHERE key = 'imported'";

const oldTurn = (time: string, channel: string) =>
  `SELECT ${time} AS t FROM documents WHERE namespace = 'streams' AND json_extract(value, '$.channel') = '${channel}'`;
const OLD_QUERIES: [Kind, string][] = [
  ['step', oldTurn("COALESCE(json_extract(value, '$.revealed_at'), json_extract(value, '$.started_at'))", 'mainline')],
  ['answer', oldTurn("json_extract(value, '$.started_at')", 'practice')],
  [
    'answer',
    "SELECT json_extract(s.value, '$.answer.answered_at') AS t FROM documents AS d, json_each(d.value, '$.steps') AS s WHERE d.namespace = 'lessons'",
  ],
  ['answer', "SELECT json_extract(value, '$.answer.at') AS t FROM documents WHERE namespace = 'practice_tasks'"],
  ['question', oldTurn("json_extract(value, '$.started_at')", 'sidequestion')],
  ['note', "SELECT json_extract(value, '$.created_at') AS t FROM documents WHERE namespace = 'annotations' AND json_extract(value, '$.from_sender') IS NULL"],
  ['drill', oldTurn("json_extract(value, '$.started_at')", 'drill')],
];
const OLD_IMPORTED = "SELECT json_extract(value, '$.at') AS t FROM documents WHERE namespace = 'course' AND key = 'imported'";

export type ActivityEvent = [number, number];

// Each course's times and the database stamp they were read at: most courses have not changed since the last visit.
const cache = new Map<string, { stamp: string | null; events: ActivityEvent[] }>();

/** The course's activity as [time, kind index] pairs, oldest first. Reads without locking or migrating. */
export function readActivity(folder: string): ActivityEvent[] {
  const path = resolve(folder);
  const taken = stamp(path);
  const cached = cache.get(path);
  if (cached && taken !== null && cached.stamp === taken) return cached.events;
  const events = eventsOf(path);
  cache.set(path, { stamp: taken, events });
  return events;
}

function eventsOf(path: string): ActivityEvent[] {
  if (existsSync(join(path, MOVING))) return [];
  const dbPath = join(path, 'course.sqlite3');
  if (!existsSync(dbPath)) return [];
  const old = needsConversion(dbPath);
  let db: Db;
  try {
    db = new Db(dbPath, { readonly: true });
  } catch {
    return [];
  }
  try {
    const imported = db.get<{ t: unknown }>(old ? OLD_IMPORTED : NEW_IMPORTED);
    const since = typeof imported?.t === 'number' ? imported.t : 0;
    const events: ActivityEvent[] = [];
    for (const [kind, query] of old ? OLD_QUERIES : NEW_QUERIES) {
      let rows: { t: unknown }[];
      try {
        rows = db.all<{ t: unknown }>(query);
      } catch {
        // a record in an older shape; the rest still count
        continue;
      }
      const index = KINDS.indexOf(kind);
      for (const row of rows) {
        if (typeof row.t === 'number' && Number.isFinite(row.t) && row.t > since) {
          events.push([Math.round(row.t * 10) / 10, index]);
        }
      }
    }
    return events.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  } catch {
    return [];
  } finally {
    db.close();
  }
}

/** Every course's activity, for courses given as library summaries (`name`, `path`, `title`, `archived`). */
export function activityView(courses: Summary[]) {
  return {
    kinds: [...KINDS],
    courses: courses
      .filter((c) => !c.error)
      .map((c) => ({
        name: c.name,
        title: (c.title as string) || c.name,
        archived: Boolean(c.archived),
        events: readActivity(c.path),
      })),
  };
}

export function activityRoutes(app: Hono<any>, courses: LibraryCourses): void {
  app.get('/api/activity', async (c) => {
    const listed: Summary[] = courses.root ? await listCourses(courses.root) : [];
    for (const folder of courses.folders()) {
      if (!listed.some((s) => s.path === folder)) {
        try {
          listed.unshift(await summary(folder));
        } catch {
          // unread courses are skipped in activity
        }
      }
    }
    return c.json(activityView(listed));
  });
}
