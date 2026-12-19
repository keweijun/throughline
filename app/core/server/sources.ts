// The reader's routes: a source location as the reader shows it, a PDF page drawn as an image, the PDF itself (with
// Range requests, so a large one opens page by page), figures a lesson shows, and search over the sources' text.
// Ported from Navigation.source / Navigation.figure (throughline/server/features.py) and their routes in app.py.
//
//   GET /api/courses/:c/sources/:source/:revision/:unit            the location: unit, title, kind, verification, links
//   GET /api/courses/:c/sources/:source/:revision/:unit?format=image  the page drawn as PNG
//   GET /api/courses/:c/sources/:source/:revision/:unit?format=pdf    the stored PDF (Range requests)
//   GET /api/courses/:c/figures/:id[?format=image]                 a figure's caption and page, or its crop as PNG
//   GET /api/courses/:c/search/sources?q=                          source.search (top 50)
//   GET /api/courses/:c/sources                                    which sections use each source, and where
//   GET /api/courses/:c/chapters/:id/coverage                      source coverage counts for one chapter

import { closeSync, openSync, readSync, statSync } from 'node:fs';
import { extname } from 'node:path';
import type { Hono } from 'hono';
import type { Doc } from '../db/record';
import type { Course } from '../course/course';
import { OperationError, type Records } from '../course/records';
import type { Plan } from '../course/operations';
import { executeOn } from '../ops/registry';
import { loadPdfium } from '../platform/pdf';
import { pageAspect, renderPage, snapshotPath } from '../ops/sources';

/** A stored path's file name, whichever system wrote it: a course built on Windows keeps backslashed paths. */
const basename = (path: string) => path.split(/[\\/]/).pop() ?? path;

const FIGURE_SIZE = 1400; // pixels on the long side of a figure drawn in a lesson

/** Where a section links a source unit: the URL the reader opens it at. */
export function sourceUrl(course: string, ref: { source_id: string; revision: string; unit_id: string }, format?: string): string {
  const url = `/api/courses/${encodeURIComponent(course)}/sources/${ref.source_id}/${ref.revision}/${encodeURIComponent(ref.unit_id)}`;
  return format ? `${url}?format=${format}` : url;
}

const matching = (item: Doc, ref: Doc) => ['source_id', 'revision', 'unit_id'].every((k) => item[k] === ref[k]);

function coverage(course: Course): Doc[] {
  return course.read((_r, plan) => plan.coverage);
}

/** Width over height of a PDF page, read with PDFium (loaded on first use). */
async function pdfAspect(folder: string, sourceId: string, revision: string, page: number): Promise<number | null> {
  await loadPdfium();
  return pageAspect(snapshotPath(folder, sourceId, revision), page);
}

/** A source location as the reader shows it (Navigation.source without a format). */
export async function sourceView(course: Course, key: string, sourceId: string, revision: string, unitId: string): Promise<Doc> {
  const ref = { source_id: sourceId, revision, unit_id: unitId };
  if (!/^src-[0-9a-f]{24}$/.test(sourceId) || !/^[0-9a-f]{64}$/.test(revision)) throw new OperationError('invalid_reference', 'Choose a registered source revision');
  const snapshot = (await executeOn(course, { op: 'source.read', ...ref })) as Doc;
  const units = snapshot.units as Doc[];
  const unit = units.find((u) => u.id === unitId);
  if (!unit) throw new OperationError('invalid_reference', 'Unknown source location');
  snapshotPath(course.folder, sourceId, revision);
  const kind = extname(snapshot.path as string).toLowerCase();
  const page = (unit.locator as Doc | undefined)?.page as number | undefined;
  const mapping = coverage(course).find((m) => matching(m, ref)) ?? {};
  const current = course.read((r) => r.db.get<{ revision: string | null }>('SELECT revision FROM sources WHERE id = ?', sourceId));
  const original = snapshot.converted_from as Doc | undefined;
  return {
    ...ref,
    ...unit,
    title: basename(snapshot.path as string),
    kind,
    converted_from: original ? basename(original.path as string) : null,
    verification: mapping.verification ?? 'pending',
    stale: (current?.revision ?? undefined) !== revision,
    image_url: kind === '.pdf' && page ? sourceUrl(key, ref, 'image') : null,
    aspect: kind === '.pdf' && page ? await pdfAspect(course.folder, sourceId, revision, page) : null,
    render_message: null,
    pdf_url: kind === '.pdf' && page ? sourceUrl(key, ref, 'pdf') + `#page=${page}` : null,
    pages: kind === '.pdf' ? units.length : null,
    document: kind === '.pdf' ? null : units.map((u) => ({ id: u.id, text: u.text ?? '' })),
  };
}

/** A file's bytes, whole or one byte range, as Starlette's FileResponse answers (a single range; others get 416). */
function fileResponse(path: string, type: string, range: string | undefined): Response {
  const size = statSync(path).size;
  const read = (start: number, end: number) => {
    const fd = openSync(path, 'r');
    try {
      const buffer = new Uint8Array(end - start + 1);
      let done = 0;
      while (done < buffer.length) {
        const n = readSync(fd, buffer, done, buffer.length - done, start + done);
        if (n <= 0) break;
        done += n;
      }
      return buffer;
    } finally {
      closeSync(fd);
    }
  };
  const headers = { 'content-type': type, 'accept-ranges': 'bytes' };
  const match = range && /^bytes=(\d*)-(\d*)$/.exec(range.trim());
  if (range && !match) return new Response(null, { status: 416, headers: { ...headers, 'content-range': `bytes */${size}` } });
  if (match) {
    let start: number;
    let end: number;
    if (match[1] === '') {
      start = Math.max(0, size - Number(match[2]));
      end = size - 1;
    } else {
      start = Number(match[1]);
      end = match[2] === '' ? size - 1 : Math.min(Number(match[2]), size - 1);
    }
    if (start > end || start >= size) return new Response(null, { status: 416, headers: { ...headers, 'content-range': `bytes */${size}` } });
    return new Response(read(start, end), { status: 206, headers: { ...headers, 'content-range': `bytes ${start}-${end}/${size}` } });
  }
  // Bun streams a file without reading it into memory.
  return new Response(Bun.file(path), { headers });
}

type Open = { course: Course; entry: { key: string } };

/** For each source: the route's sections that use it (its coverage at the current revision maps them there, or they
 * link to it or place exercises in it at any revision), where each opens it (a coverage unit at the current revision
 * mapped to the section, else the section's link at that revision), and where it opens otherwise (its first coverage
 * unit). As SourceList.svelte computed it from the whole state. */
export function sourceUses(r: Records, plan: Plan): { sources: Record<string, { sections: string[]; at: Record<string, string>; first: string | null }> } {
  const out: Record<string, { sections: string[]; at: Record<string, string>; first: string | null }> = {};
  const linked = new Map<string, Set<string>>();
  for (const concept of plan.concepts)
    for (const ref of [...((concept.links as Doc[] | undefined) ?? []), ...((concept.exercises as Doc[] | undefined) ?? [])]) {
      const set = linked.get(ref.source_id as string) ?? new Set<string>();
      set.add(concept.id as string);
      linked.set(ref.source_id as string, set);
    }
  for (const source of r.db.all<{ id: string; revision: string | null }>('SELECT id, revision FROM sources')) {
    const units = plan.coverage.filter((c) => c.source_id === source.id && c.revision === source.revision);
    const using = new Set(linked.get(source.id));
    for (const unit of units) for (const id of (unit.concept_ids as string[] | undefined) ?? []) using.add(id);
    const at: Record<string, string> = {};
    for (const concept of plan.concepts) {
      const id = concept.id as string;
      const unit = units.find((u) => ((u.concept_ids as string[] | undefined) ?? []).includes(id));
      const link = ((concept.links as Doc[] | undefined) ?? []).find((l) => l.source_id === source.id && l.revision === source.revision);
      const target = (unit ?? link)?.unit_id;
      if (typeof target === 'string') at[id] = target;
    }
    out[source.id] = { sections: plan.route.filter((id) => using.has(id)), at, first: (units[0]?.unit_id as string | undefined) ?? null };
  }
  return { sources: out };
}

/** Source coverage counts for one chapter, as ChapterPage.svelte computed them from the whole state. */
export function chapterCoverage(plan: Plan, chapterId: string): { linked: number; verified: number; deferred: number; review: number } {
  const chapter = plan.chapters.find((c) => c.id === chapterId);
  const ids = new Set((chapter?.concept_ids as string[] | undefined) ?? []);
  const entries = plan.coverage.filter((e) => ((e.concept_ids as string[] | undefined) ?? []).some((id) => ids.has(id)));
  const links = new Set(
    plan.concepts
      .filter((c) => ids.has(c.id as string))
      .flatMap((c) => ((c.links as Doc[] | undefined) ?? []).map((r) => `${r.source_id}/${r.revision}/${r.unit_id}`)),
  );
  const mapped = entries.filter((e) => e.disposition === 'mapped');
  return {
    linked: new Set([...links, ...mapped.map((e) => `${e.source_id}/${e.revision}/${e.unit_id}`)]).size,
    verified: mapped.filter((e) => e.verification === 'verified').length,
    deferred: entries.filter((e) => e.disposition === 'deferred').length,
    review: entries.filter((e) => e.disposition === 'needs_review').length,
  };
}

/** Adds the reader's routes. The server's course middleware has set `open` to the course a request names. */
export function sourceRoutes<E extends { Variables: { open: Open } }>(app: Hono<E>): void {
  app.get('/api/courses/:course/sources/:source/:revision/:unit', async (c) => {
    const { course, entry } = c.get('open');
    const { source, revision, unit } = c.req.param() as Record<string, string>;
    const format = c.req.query('format');
    if (!format) return c.json(await sourceView(course, entry.key, source, revision, unit));
    const view = await sourceView(course, entry.key, source, revision, unit);
    const path = snapshotPath(course.folder, source, revision);
    if (format === 'image') {
      if (view.kind !== '.pdf') throw new OperationError('invalid_reference', 'Only PDF pages have rendered previews');
      await loadPdfium();
      const png = renderPage(path, (view.locator as Doc | undefined)?.page);
      return new Response(png as Uint8Array<ArrayBuffer>, { headers: { 'content-type': 'image/png' } });
    }
    if (format === 'pdf') {
      if (view.kind !== '.pdf') throw new OperationError('invalid_reference', 'Only registered PDF snapshots can be opened directly');
      return fileResponse(path, 'application/pdf', c.req.header('range'));
    }
    throw new OperationError('invalid_reference', 'Unknown source format');
  });

  app.get('/api/courses/:course/figures/:id', async (c) => {
    const { course, entry } = c.get('open');
    const format = c.req.query('format');
    const found = ((await executeOn(course, { op: 'source.figure', id: c.req.param('id') })) as Doc).figure as Doc;
    const ref = { source_id: found.source_id as string, revision: found.revision as string, unit_id: found.unit_id as string };
    if (format === 'image') {
      const path = snapshotPath(course.folder, ref.source_id, ref.revision);
      await loadPdfium();
      return new Response(renderPage(path, found.page, found.box as number[], FIGURE_SIZE) as Uint8Array<ArrayBuffer>, { headers: { 'content-type': 'image/png' } });
    }
    if (format) throw new OperationError('invalid_reference', 'Unknown figure format');
    const snapshot = (await executeOn(course, { op: 'source.read', source_id: ref.source_id, revision: ref.revision })) as Doc;
    await loadPdfium();
    const aspect = pageAspect(snapshotPath(course.folder, ref.source_id, ref.revision), found.page, found.box as number[]);
    return c.json({
      id: found.id,
      label: found.label,
      caption: found.caption,
      description: found.description,
      page: found.page,
      ref,
      title: basename(snapshot.path as string),
      image_url: `/api/courses/${encodeURIComponent(entry.key)}/figures/${found.id}?format=image`,
      // Width over height of the drawn figure, so the lesson keeps its place while the picture loads.
      aspect,
    });
  });

  // The source list (SourceList.svelte) groups documents by the sections that use them and opens each where the section
  // being read uses it. That needs the coverage ledger and the sections' links, which are bodies, not part of the live
  // copy; the page asks for this index again when the plan or the sources change.
  app.get('/api/courses/:course/sources', (c) => c.json(c.get('open').course.read((r: Records, plan: Plan) => sourceUses(r, plan))));

  // Source coverage counts for a chapter page (coverage and section links are bodies, not in the live copy).
  app.get('/api/courses/:course/chapters/:id/coverage', (c) =>
    c.json(c.get('open').course.read((_r: Records, plan: Plan) => chapterCoverage(plan, c.req.param('id')!))),
  );

  // Search covers the course in the browser, from the live copy; source text is not part of it, so it is searched here.
  app.get('/api/courses/:course/search/sources', async (c) => c.json(await executeOn(c.get('open').course, { op: 'source.search', query: c.req.query('q') ?? '' })));
}
